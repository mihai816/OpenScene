import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { expect, it, vi } from 'vitest';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { AGENT_EDIT_FOCUSES, agentFocusPrompt, agentFocusRefusal, agentFocusResultViolation, toolsForAgentEditFocus, type AgentEditFocus } from '../src/shared/agentEditFocus';
import type { AgentChatApprovalMode } from '../src/shared/agentChat';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { projectEditInput } from '../src/shared/projectEditBatch';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, type TimelineDocument } from '../src/shared/timelineTypes';

const clip = (id: string, timelineStartMs: number) => ({ id, assetId: 'asset', timelineStartMs, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 4000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] });
const timeline = parseTimelineDocument({ schemaVersion: 3, transitions: [], titles: [], tracks: [
  { id: 'v1', kind: 'video', name: 'Video', clips: [clip('a', 0), clip('b', 4000)] },
  { id: 'a1', kind: 'audio', name: 'Music', mix: { ...DEFAULT_AUDIO_TRACK_MIX }, clips: [clip('music', 0)] }
] }) as TimelineDocument;
const refusal = (focus: AgentEditFocus, ...operations: object[]) => agentFocusRefusal(focus, 'createProjectEdit', { projectId: 'current', operations });
const violation = (focus: AgentEditFocus, ...operations: object[]) => {
  expect(refusal(focus, ...operations)).toBeNull();
  const result = applyEditorOperations(timeline, operations);
  if (!result.success) throw new Error(result.error);
  return agentFocusResultViolation(timeline, result.timeline, focus);
};

it('every focused brief shows an example that its own focus accepts', () => {
  for (const focus of AGENT_EDIT_FOCUSES) {
    if (focus === 'everything') continue;
    const prompt = agentFocusPrompt(focus);
    const example = JSON.parse(/^Example operations: (.+)$/m.exec(prompt)![1]!) as object[];
    expect(refusal(focus, ...example)).toBeNull();
    // The full editor manual is about four times this long.
    expect(prompt.length).toBeLessThan(4500);
  }
});

it('refuses operations, effect fields, animated properties and tools that belong to another aspect', () => {
  expect(refusal('framing', { action: 'clip.effects', clipId: 'a', effects: { scale: 2, speed: 2 } })).toContain('operation 1 (clip.effects with speed)');
  expect(refusal('framing', { action: 'clip.fit', mode: 'cover' }, { action: 'clip.delete', clipId: 'a' })).toContain('operation 2 (clip.delete)');
  expect(refusal('sound', { action: 'clip.keyframe.add', clipId: 'a', keyframe: { property: 'scale' } })).toContain('scale');
  expect(refusal('sound', { action: 'clip.keyframe.update', clipId: 'a', property: 'volume', keyframe: { property: 'opacity' } })).toContain('opacity');
  expect(refusal('colour', { action: 'canvas.apply', id: 'x' })).toContain('canvas.apply');
  expect(agentFocusRefusal('titles', 'createProjectEdit', { ranges: [{ startMs: 0, endMs: 1 }] })).toContain('ranges');
  expect(agentFocusRefusal('cuts', 'createProjectEdit', { ranges: [{ startMs: 0, endMs: 1 }] })).toBeNull();
  expect(refusal('framing', { action: 'panel.reframe', row: 2, moveX: -0.1 }, { action: 'clip.panel', clipId: 'a', focusX: 0.4 })).toBeNull();
  expect(refusal('colour', { action: 'panel.reframe', row: 2, moveX: -0.1 })).toContain('panel.reframe');
  expect(agentFocusRefusal('framing', 'planReel', {})).toContain('planReel');
  expect(agentFocusRefusal('cuts', 'findFootageMoments', {})).toBeNull();
  expect(agentFocusRefusal('framing', 'createAutoClipShorts', {})).toContain('createAutoClipShorts');
  expect(refusal('everything', { action: 'canvas.apply', id: 'x' })).toBeNull();
  const tools = ['getProjectTimeline', 'createProjectEdit', 'createAutoClipShorts', 'generateProjectSpeech'].map(name => ({ name }));
  expect(toolsForAgentEditFocus(tools, 'framing').map(entry => entry.name)).toEqual(['getProjectTimeline', 'createProjectEdit']);
  expect(toolsForAgentEditFocus(tools, 'sound').map(entry => entry.name)).toContain('generateProjectSpeech');
  expect(toolsForAgentEditFocus(tools, 'everything')).toHaveLength(4);
});

it('speed may close a gap but not reorder or change tracks', () => {
  expect(violation('speed', { action: 'clip.effects', clipId: 'a', effects: { speed: 2 } }, { action: 'clip.move', clipId: 'b', trackId: 'v1', startMs: 2000 })).toBeNull();
  expect(violation('speed', { action: 'clip.move', clipId: 'a', trackId: 'v1', startMs: 9000 })).toContain('same order');
});

it('sound edits audio clips freely but only the volume of video clips', () => {
  expect(violation('sound', { action: 'clip.effects', clipId: 'a', effects: { volume: 0.2 } }, { action: 'clip.effects', clipId: 'music', effects: { fadeOutMs: 500 } }, { action: 'clip.trim', clipId: 'music', edge: 'right', atMs: 3000 })).toBeNull();
  expect(violation('sound', { action: 'clip.keyframe.add', clipId: 'a', keyframe: { property: 'volume', timelineTimeMs: 1000, value: 0.5, interpolation: 'linear' } })).toBeNull();
  expect(violation('sound', { action: 'clip.effects', clipId: 'a', effects: { fadeInMs: 500 } })).toContain('only the volume');
  expect(violation('sound', { action: 'clip.delete', clipId: 'b' })).toContain('only the volume');
});

function chat(responses: AIMessage[]) {
  const runs = vi.fn(async (_args: unknown, _config: { configurable?: Record<string, unknown> }) => '{"success":true}');
  const prompts: BaseMessage[][] = [], models: unknown[] = [];
  let index = 0;
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [tool(runs as never, { name: 'createProjectEdit', description: 'edit', schema: projectEditInput })] as never,
    mutatingToolNames: new Set(['createProjectEdit']),
    createModel: config => { models.push(config.editFocus); return { invoke: async messages => { prompts.push(messages); return responses[index++] ?? new AIMessage('Done'); } }; }
  }));
  const send = (editFocus?: AgentEditFocus, approvalMode?: AgentChatApprovalMode) => session.sendMessage({ ...(approvalMode ? { approvalMode } : {}), conversationId: 'c', text: 'Improve it', modelId: 'qwen2.5-coder',
    ...(editFocus ? { editFocus } : {}), activeProject: { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 } });
  return { runs, prompts, models, session, send };
}
const edit = (id: string, operation: object) => new AIMessage({ content: '', tool_calls: [{ id, name: 'createProjectEdit', args: { projectId: 'current', operations: [operation] } }] });

it('refuses an out-of-focus edit before asking, lets the model correct it, and keeps the focus through approval', async () => {
  const { runs, prompts, models, session, send } = chat([edit('bad', { action: 'clip.delete', clipId: 'a' }), edit('good', { action: 'clip.fit', mode: 'cover' })]);
  const first = await send('framing');
  expect(first.pendingApproval?.toolCallId).toBe('good');
  expect(String(prompts[1]!.at(-1)!.content)).toContain('outside the "Framing" focus');
  expect(String(prompts[0]![0]!.content)).toContain('Focus to "Framing"');
  expect((await session.respondToApproval({ conversationId: 'c', toolCallId: 'good', decision: 'approve' })).status).toBe('idle');
  expect(runs).toHaveBeenCalledTimes(1);
  expect(runs.mock.calls[0]![1].configurable?.editFocus).toBe('framing');
  expect(models.every(focus => focus === 'framing')).toBe(true);
  await send();
  expect(String(prompts.at(-1)![0]!.content)).not.toContain('Focus to "');
});

it('stops after repeated refusals and rejects an unknown focus', async () => {
  const bad = (id: string) => edit(id, { action: 'clip.delete', clipId: 'a' });
  const { runs, prompts, send } = chat([bad('1'), bad('2'), bad('3'), new AIMessage('Focus is set to Framing.'), bad('5')]);
  expect(await send('framing')).toMatchObject({ status: 'idle', pendingApproval: null });
  expect(prompts).toHaveLength(4);
  expect(await send('camera' as AgentEditFocus)).toMatchObject({ status: 'error' });
  expect(prompts).toHaveLength(4);
  expect(runs).not.toHaveBeenCalled();
});

it('lets an edit be corrected after the editor rejects it, but never repeats one that may have been saved', async () => {
  const fit = (id: string) => edit(id, { action: 'clip.fit', mode: 'cover' });
  for (const [focus, beforeWriting, calls] of [['framing', true, 2], ['everything', true, 2], ['framing', false, 1], ['everything', false, 1]] as const) {
    const { runs, session, send } = chat([fit('1'), fit('2')]);
    runs.mockImplementationOnce(async (_args, config) => {
      if (beforeWriting) (config.configurable?.onProjectEditPreWriteRejection as () => void)();
      return '{"success":false,"error":"Operation 1: Unknown operation."}';
    });
    let turn = await send(focus);
    while (turn.pendingApproval) turn = await session.respondToApproval({ conversationId: 'c', toolCallId: turn.pendingApproval.toolCallId, decision: 'approve' });
    expect(turn.status).toBe('idle');
    expect(runs).toHaveBeenCalledTimes(calls);
  }
});

it('full access skips the question but not the focus', async () => {
  const { runs, prompts, send } = chat([edit('bad', { action: 'clip.delete', clipId: 'a' }), edit('good', { action: 'clip.fit', mode: 'cover' })]);
  expect(await send('framing', 'full-access')).toMatchObject({ status: 'idle', pendingApproval: null });
  expect(String(prompts[1]!.at(-1)!.content)).toContain('outside the "Framing" focus');
  expect(runs.mock.calls.map(([args]) => (args as { operations: { action: string }[] }).operations[0]!.action)).toEqual(['clip.fit']);
});

it('asks again when a focused model answers with nothing or only describes the edit', async () => {
  const empty = () => new AIMessage('');
  const recovered = chat([empty(), edit('1', { action: 'clip.fit', mode: 'cover' })]);
  expect((await recovered.send('framing')).pendingApproval?.toolCallId).toBe('1');
  const described = chat([new AIMessage('I will fill the frame with every clip.'), edit('2', { action: 'clip.fit', mode: 'cover' }), new AIMessage('Filled.')]);
  expect((await described.send('framing')).pendingApproval?.toolCallId).toBe('2');
  // Its report after the edit is not mistaken for another description.
  await described.session.respondToApproval({ conversationId: 'c', toolCallId: '2', decision: 'approve' });
  expect(described.prompts).toHaveLength(3);
  const asking = chat([new AIMessage('Fill or fit?'), new AIMessage('unused')]);
  expect((await asking.send('framing')).messages.at(-1)?.text).toBe('Fill or fit?');
  const silent = chat([empty(), empty(), new AIMessage('Fill or fit?'), new AIMessage('unused')]);
  expect(await silent.send('framing')).toMatchObject({ status: 'idle' });
  expect(silent.prompts).toHaveLength(3);
});

it('does not offer a proposal that leaves the focus, and applies an accepted one under that focus', async () => {
  const createProjectEdit = vi.fn(async (..._args: unknown[]) => ({ success: true, name: 'Edit 2' }));
  const draftFor = (operation: object) => new AIMessage('```openscene-edit-draft\n' + JSON.stringify({ projectId: 'current', operations: [operation] }) + '\n```');
  const replies = [draftFor({ action: 'clip.delete', clipId: 'a' }), draftFor({ action: 'clip.fit', mode: 'cover' })];
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [], mutatingToolNames: new Set(), createModel: () => ({ invoke: async () => replies.shift()! })
  }), { getProjectEditDraftRevision: async () => 'r1', getSavedTimelineDurationMs: async () => 8000, validateProjectEditDraft: async () => true, createProjectEdit } as never);
  const input = { conversationId: 'p', modelId: 'qwen2.5-coder', editFocus: 'framing' as const, activeProject: { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 } };
  const propose = () => session.sendMessage({ ...input, text: 'Fill the frame', interactionMode: 'proposal-only' });
  expect((await propose()).editDraft).toBeUndefined();
  const { editDraft } = await propose();
  // Widening the focus afterwards does not widen what was proposed.
  await session.sendMessage({ ...input, text: 'Apply', editFocus: 'everything', hasUnsavedTimeline: false, applyEditDraftId: editDraft!.id });
  expect(createProjectEdit.mock.calls[0]!.at(-1)).toBe('framing');
});
