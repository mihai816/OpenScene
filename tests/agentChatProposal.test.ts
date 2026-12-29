import { repairProjectId } from '../src/shared/projectEditBatch';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { agentFocusRefusal } from '../src/shared/agentEditFocus';
import { buildAgentChatGraph, type AgentChatModelOptions } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { agentChatMutatingToolNames, createAgentChatTools } from '../src/main/agentChatTools';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { discoverOllama, LocalThinkingLimitError } from '../src/main/ollamaDiscovery';
import { INITIAL_VIDEO_TRACK_ID, placeClip, timelineDurationMs } from '../src/shared/timelineLogic';

const request = 'Show me the proposed trim payload only. Do not apply it.';
const modelId = 'qwen2.5-coder';

function replyWithDraft(payload: unknown, language = 'openscene-edit-draft'): AIMessage {
  return new AIMessage('The edit is ready for review.\n\n```' + language + '\n' + JSON.stringify(payload) + '\n```');
}

it('keeps earlier approval scopes from running actions in a proposal-only turn', async () => {
  const projectId = 'source';
  const activeProject = { projectId, name: 'Source', assetCount: 1, trackCount: 1 };
  const read = vi.fn(async () => 'saved-timeline');
  const write = vi.fn(async () => 'created');
  const startJob = vi.fn(async () => 'started');
  const accountRead = vi.fn(async () => 'account');
  const schema = z.object({ projectId: z.string() });
  const tools = [
    tool(read, { name: 'getProjectTimeline', description: 'Read timeline', schema }),
    tool(write, { name: 'createProjectEdit', description: 'Create edit', schema }),
    tool(startJob, { name: 'startShortsSelection', description: 'Start a job', schema }),
    tool(accountRead, { name: 'getGoogleFlowStatus', description: 'Check provider status', schema }),
    tool(accountRead, { name: 'getSpeechGenerationOptions', description: 'List voices', schema })
  ];
  const call = (id: string, name: string) => ({ id, name, args: { projectId } });
  const responses = [
    new AIMessage({ content: '', tool_calls: [call('approved', 'createProjectEdit')] }),
    new AIMessage('Original approved action completed.'),
    new AIMessage({ content: '', tool_calls: [
      call('inspect', 'getProjectTimeline'), call('approve-replay', 'createProjectEdit'), call('job', 'startShortsSelection'),
      call('account', 'getGoogleFlowStatus'), call('voice', 'getSpeechGenerationOptions'), call('unknown', 'inventedTool')
    ] }),
    new AIMessage('Draft only.'),
    new AIMessage({ content: '', tool_calls: [call('next-edit', 'createProjectEdit')] }),
    new AIMessage('Later edit completed.')
  ];
  const invoke = vi.fn(async () => responses.shift()!);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools, mutatingToolNames: agentChatMutatingToolNames(tools), createModel: () => ({ invoke })
  }));
  const input = { conversationId: 'original-approval', modelId, activeProject };
  const first = await session.sendMessage({ ...input, text: 'Create a cut' });
  expect(first.pendingApproval).toMatchObject({ toolCallId: 'approved' });
  const whilePending = await session.sendMessage({ ...input, text: request });
  expect(whilePending.pendingApproval).toEqual(first.pendingApproval);
  const approved = await session.respondToApproval({ conversationId: input.conversationId, toolCallId: 'approved', decision: 'always' });
  expect(approved.status).toBe('idle');
  expect(write).toHaveBeenCalledOnce();

  const proposal = await session.sendMessage({ ...input, text: request, approvalMode: 'auto-edit' });
  expect(proposal).toMatchObject({ status: 'idle', pendingApproval: null });
  expect(proposal.messages.at(-1)?.text).toBe('Draft only.');
  expect(proposal.messages.filter(message => message.text.includes('proposal-only review'))).toHaveLength(5);
  expect(await session.respondToApproval({ conversationId: input.conversationId, toolCallId: 'approve-replay', decision: 'approve' })).toMatchObject({
    status: 'idle', pendingApproval: null, error: expect.stringContaining('Ignored.')
  });
  expect(read).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
  expect(startJob).not.toHaveBeenCalled();
  expect(accountRead).not.toHaveBeenCalled();

  const next = await session.sendMessage({ ...input, text: 'Create a new cut now' });
  expect(next.status).toBe('idle');
  expect(write).toHaveBeenCalledTimes(2);
});

async function withProposalProject(run: (
  projects: ProjectStore, server: OpenVideoMcpServer, source: Awaited<ReturnType<ProjectStore['saveTimeline']>>
) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-edit-proposal-'));
  try {
    const projects = new ProjectStore(directory);
    const assets = new AssetLibraryStore(directory, projects);
    const project = await projects.create({ name: 'Footage' });
    const sourcePath = join(directory, 'fixture.mp4');
    await writeFile(sourcePath, 'inert fixture bytes, never decoded');
    const asset = await assets.import({ projectId: project.id, sourcePath, displayName: 'Footage', kind: 'video', mimeType: 'video/mp4' });
    await assets.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs: 30_000 });
    const timeline = placeClip(project.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: {
      id: 'picture', assetId: asset.id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 30_000, sourceDurationMs: 30_000
    } })!;
    const source = await projects.saveTimeline(project.id, timeline);
    const server = new OpenVideoMcpServer();
    server.setServices(projects);
    server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
    await run(projects, server, source);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function proposalSession(server: OpenVideoMcpServer, reply: AIMessage) {
  const invoke = vi.fn(async (_messages: readonly BaseMessage[]) => reply);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [], mutatingToolNames: new Set(), createModel: () => ({ invoke })
  }), server);
  return { session, invoke };
}

const correctedTrim = { action: 'clip.trim', clipId: 'picture', edge: 'right', atMs: 20000 };

function editCall(id: string, projectId: string, operation: Record<string, unknown> = correctedTrim) {
  return { id, name: 'createProjectEdit', args: { projectId, operations: [operation] } };
}

function editReply(...calls: ReturnType<typeof editCall>[]): AIMessage {
  return new AIMessage({ content: '', tool_calls: calls });
}

async function correctionSession(server: OpenVideoMcpServer, ...responses: AIMessage[]) {
  await seedCorrectionInventory();
  const tools = await createAgentChatTools(server);
  const invoke = vi.fn(async (_messages: readonly unknown[], _options?: AgentChatModelOptions) => {
    const response = responses.shift();
    if (!response) throw new Error('Unexpected additional model request.');
    return response;
  });
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools, mutatingToolNames: agentChatMutatingToolNames(tools), projectEditCheck: server,
    createModel: () => ({ invoke })
  }), server);
  return { session, invoke };
}

async function seedCorrectionInventory() {
  await discoverOllama({ baseUrl: 'http://localhost:11434' }, async url => new Response(JSON.stringify(
    String(url).endsWith('/api/tags') ? { models: [{ name: 'qwen2.5-coder:latest' }] } : { capabilities: ['tools'] }
  )));
}

function correctionInput(source: Awaited<ReturnType<ProjectStore['saveTimeline']>>) {
  return { conversationId: 'correction', modelId, text: 'Trim the picture at 20 seconds.',
    activeProject: { projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length } };
}

const wrongEdits = {
  'a missing action': [{ clip: { sourceRange: [0, 20000] } }, 'missing_action', 'needs an "action"'],
  'an unknown action': [{ action: 'clip.shorten', clipId: 'picture' }, 'unknown_action', 'is not an action'],
  'an extra field': [{ ...correctedTrim, endMs: 20000 }, 'unsupported_fields', 'Remove endMs'],
  'a wrong type': [{ ...correctedTrim, atMs: '20000' }, 'invalid_field', 'finite number'],
  'an unknown clip': [{ ...correctedTrim, clipId: 'clip-1' }, undefined, 'Use IDs and times from the timeline']
} as const;

it.each(Object.keys(wrongEdits) as (keyof typeof wrongEdits)[])('explains %s and saves the corrected edit without asking about the wrong one', async kind => {
  const [operation, code, fix] = wrongEdits[kind];
  await withProposalProject(async (projects, server, source) => {
    const { session, invoke } = await correctionSession(server,
      editReply(editCall('wrong', source.id, operation)), editReply(editCall('corrected', source.id)), new AIMessage('Trimmed to 20 seconds.'));
    const input = correctionInput(source);
    const pending = await session.sendMessage(input);
    expect(pending).toMatchObject({ status: 'awaiting-approval', pendingApproval: { toolCallId: 'corrected', args: { operations: [correctedTrim] } } });
    expect(await projects.list()).toHaveLength(1);

    const retry = invoke.mock.calls[1]![0] as readonly BaseMessage[];
    expect(String(retry[0]!.content)).toContain('call the tool again now with corrected arguments');
    const feedback = JSON.parse(String(retry.at(-1)!.content));
    expect(feedback).toMatchObject({ success: false, attemptsLeft: 4, validation: { phase: 'pre-write', ...(code ? { issue: { code } } : {}) },
      help: { fix: expect.stringContaining(fix), example: { action: 'clip.trim' },
        timeline: { durationMs: 30000, tracks: expect.arrayContaining([expect.objectContaining({ clips: [expect.objectContaining({ clipId: 'picture', startMs: 0, endMs: 30000 })] })]) } } });

    const done = await session.respondToApproval({ conversationId: input.conversationId, toolCallId: 'corrected', decision: 'approve' });
    expect(done).toMatchObject({ status: 'idle', pendingApproval: null });
    expect(done.messages.at(-1)?.text).toBe('Trimmed to 20 seconds.');
    const all = await projects.list();
    expect(all).toHaveLength(2);
    const child = await projects.open(all.find(project => project.id !== source.id)!.id);
    expect(child && timelineDurationMs(child.timeline)).toBe(20000);
    expect(await projects.open(source.id)).toEqual(source);
  });
});

it.each(['auto-edit', 'full-access'] as const)('corrects several mistakes, looks up IDs and saves once without asking in %s mode', async approvalMode => {
  await withProposalProject(async (projects, server, source) => {
    const { session, invoke } = await correctionSession(server,
      editReply({ id: 'text-operations', name: 'createProjectEdit', args: { projectId: source.id, operations: 'trim to 20 seconds' } } as never),
      editReply(editCall('wrong-project', 'invented-project')),
      new AIMessage({ content: '', tool_calls: [{ id: 'look', name: 'getProjectTimeline', args: { projectId: source.id } }] }),
      editReply(editCall('wrong-clip', source.id, { ...correctedTrim, clipId: 'clip-1' })),
      editReply(editCall('right', source.id)),
      editReply(editCall('replay', source.id)),
      new AIMessage('Done.'));
    const result = await session.sendMessage({ ...correctionInput(source), approvalMode });
    expect(result).toMatchObject({ status: 'idle', pendingApproval: null });
    expect(result.messages.at(-1)?.text).toBe('Done.');
    const messages = invoke.mock.calls.at(-1)![0] as readonly BaseMessage[];
    const texts = messages.map(message => String(message.content));
    expect(texts.some(text => text.includes('The edit has the wrong shape. operations:'))).toBe(true);
    expect(texts.some(text => text.includes(`This chat can edit projectId ${source.id}`))).toBe(true);
    expect(texts.some(text => text.includes('already saved for this request'))).toBe(true);
    expect(await projects.list()).toHaveLength(2);
    expect(await projects.open(source.id)).toEqual(source);
  });
});

it('offers a range that fits when a cut runs past the end of the timeline', async () => {
  await withProposalProject(async (_projects, server, source) => {
    const check = (...ranges: { startMs: number; endMs: number }[]) => server.checkProjectEdit(source.id, { projectId: source.id, ranges });
    expect((await check({ startMs: 20_000, endMs: 35_000 }))?.help).toMatchObject({
      fix: expect.stringContaining('only 30000 ms long'), example: { ranges: [{ startMs: 15_000, endMs: 30_000 }] } });
    expect((await check({ startMs: 0, endMs: 90_000 }))?.help.example).toEqual({ ranges: [{ startMs: 0, endMs: 30_000 }] });
    expect((await check({ startMs: 9000, endMs: 12_000 }, { startMs: 1000, endMs: 5000 }))?.help.fix).toContain('earliest to latest');
    expect(await check({ startMs: 15_000, endMs: 30_000 })).toBeNull();
  });
});

it('asks for every operation again and names a field that was left out', async () => {
  await withProposalProject(async (_projects, server, source) => {
    const rejection = await server.checkProjectEdit(source.id, { projectId: source.id, operations: [correctedTrim, { action: 'title.add', atMs: 2000, text: 'Hello' }] });
    expect(rejection?.help.fix).toContain('This operation has no id; the example shows it.');
    expect(rejection?.help.fix).toContain('None of the 2 operations were saved. Send all of them again together');
  });
});

it('checks what an edit would do to the focus before asking, and saves nothing outside it', async () => {
  await withProposalProject(async (projects, server, source) => {
    const reorder = { projectId: source.id, operations: [{ action: 'clip.move', clipId: 'picture', trackId: source.timeline.tracks.find(track => track.kind === 'video')!.id, startMs: 5000 }] };
    const rejection = await server.checkProjectEdit(source.id, reorder, undefined, 'sound');
    expect(agentFocusRefusal('sound', 'createProjectEdit', reorder)).toBeNull();
    expect(rejection).toMatchObject({ error: expect.stringContaining('only the volume'), validation: { phase: 'pre-write' } });
    expect(await server.checkProjectEdit(source.id, reorder)).toBeNull();
    expect(await server.createProjectEdit(reorder, undefined, undefined, undefined, 'sound')).toMatchObject({ success: false });
    expect(await projects.list()).toHaveLength(1);
  });
});

it('gives up after five refused edits and explains the last one', async () => {
  await withProposalProject(async (projects, server, source) => {
    const wrong = [0, 1, 2, 3, 4].map(index => editReply(editCall(`wrong-${index}`, source.id, { ...correctedTrim, clipId: `clip-${index}` })));
    const { session, invoke } = await correctionSession(server, ...wrong, new AIMessage('I could not find that clip.'));
    const input = { ...correctionInput(source), approvalMode: 'full-access' as const };
    const result = await session.sendMessage(input);
    expect(result).toMatchObject({ status: 'idle', pendingApproval: null });
    expect(result.messages.at(-1)?.text).toBe('I could not find that clip.');
    expect(invoke).toHaveBeenCalledTimes(6);
    expect(String((invoke.mock.calls[5]![0] as readonly BaseMessage[])[0]!.content)).toContain('Do not call any more tools.');
    expect(await projects.list()).toHaveLength(1);
  });
});

it('nudges a model that stops without a word, then reports it if it keeps happening', async () => {
  await withProposalProject(async (projects, server, source) => {
    const empty = () => new AIMessage({ content: '', additional_kwargs: { reasoning_content: 'I will trim it.' } });
    const { session, invoke } = await correctionSession(server, empty(), editReply(editCall('right', source.id)), new AIMessage('Done.'),
      empty(), empty(), empty(), empty(), empty());
    const input = { ...correctionInput(source), approvalMode: 'full-access' as const };
    expect((await session.sendMessage(input)).messages.at(-1)?.text).toBe('Done.');
    expect(String((invoke.mock.calls[1]![0] as readonly BaseMessage[])[0]!.content)).toContain('Your last reply was empty');
    expect(invoke.mock.calls.map(([, options]) => options?.localOllamaThink)).toEqual([undefined, false, undefined]);
    expect(await projects.list()).toHaveLength(2);
    expect((await session.sendMessage({ ...input, text: 'Again.' })).messages.at(-1)?.text).toContain('stopped several times');
    expect(invoke).toHaveBeenCalledTimes(8);
    expect(await projects.list()).toHaveLength(2);
  });
});

it('reports a saved edit itself when the model finishes without a word, and never asks for another', async () => {
  await withProposalProject(async (projects, server, source) => {
    const { session, invoke } = await correctionSession(server, editReply(editCall('right', source.id)), new AIMessage(''), editReply(editCall('extra', source.id, { ...correctedTrim, atMs: 9000 })));
    const result = await session.sendMessage({ ...correctionInput(source), approvalMode: 'full-access' });
    expect(result.messages.at(-1)?.text).toMatch(/^Saved as ".+", 20\.0 seconds long\. The original is unchanged\. Changes made: clip trim\. The model gave no summary, so check that nothing you asked for is missing\.$/u);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(await projects.list()).toHaveLength(2);
  });
});

it.each([[60, 60_000], [0, undefined], [undefined, 300_000]])('passes a thinking limit of %s seconds and retries without thinking when it is reached', async (thinkingLimitSeconds, limitMs) => {
  await withProposalProject(async (projects, server, source) => {
    const { session, invoke } = await correctionSession(server, editReply(editCall('right', source.id)), new AIMessage('Trimmed.'));
    invoke.mockImplementationOnce(async () => { throw new LocalThinkingLimitError(); });
    const result = await session.sendMessage({ ...correctionInput(source), approvalMode: 'full-access', thinkingLimitSeconds });
    expect(result).toMatchObject({ status: 'idle' });
    expect(result.messages.at(-1)?.text).toBe('Trimmed.');
    expect(invoke.mock.calls.map(([, options]) => [options?.localOllamaThink, options?.localOllamaThinkingLimitMs]))
      .toEqual([[undefined, limitMs], [false, limitMs], [undefined, limitMs]]);
    expect(String((invoke.mock.calls[1]![0] as readonly BaseMessage[])[0]!.content)).toContain('spent the whole thinking limit');
    expect(await projects.list()).toHaveLength(2);
  });
});

it.each(['calls the tool', 'only shows it'] as const)('asks once for a real call when an edit arrives as text, and the model %s', async outcome => {
  await withProposalProject(async (projects, server, source) => {
    const shown = replyWithDraft({ projectId: source.id, operations: [correctedTrim] }, 'json');
    const { session, invoke } = await correctionSession(server, shown,
      ...(outcome === 'calls the tool' ? [editReply(editCall('right', source.id)), new AIMessage('Done.')] : [shown]));
    const result = await session.sendMessage({ ...correctionInput(source), approvalMode: 'full-access' });
    expect(result.status).toBe('idle');
    expect(result.messages.at(-1)?.text).toBe(outcome === 'calls the tool' ? 'Done.' : shown.content);
    expect(String((invoke.mock.calls[1]![0] as readonly BaseMessage[])[0]!.content)).toContain('described an edit in text without calling a tool');
    expect(await projects.list()).toHaveLength(outcome === 'calls the tool' ? 2 : 1);
  });
});

it('gives the next request a fresh set of attempts', async () => {
  await withProposalProject(async (projects, server, source) => {
    const wrong = (id: string) => editReply(editCall(id, source.id, { ...correctedTrim, clipId: id }));
    const { session } = await correctionSession(server, wrong('a'), wrong('b'), wrong('c'), wrong('d'), new AIMessage('Which clip?'),
      wrong('e'), editReply(editCall('right', source.id)), new AIMessage('Done.'));
    const input = { ...correctionInput(source), approvalMode: 'full-access' as const };
    await session.sendMessage(input);
    expect((await session.sendMessage({ ...input, text: 'The picture clip.' })).messages.at(-1)?.text).toBe('Done.');
    expect(await projects.list()).toHaveLength(2);
  });
});

it('asks again rather than reusing an earlier approval for a repeated call ID', async () => {
  await withProposalProject(async (projects, server, source) => {
    const { session } = await correctionSession(server, editReply(editCall('same', source.id)),
      editReply(editCall('same', source.id, { ...correctedTrim, atMs: 10000 })), new AIMessage('Stopped.'));
    const input = correctionInput(source);
    await session.sendMessage(input);
    const result = await session.respondToApproval({ conversationId: input.conversationId, toolCallId: 'same', decision: 'approve' });
    expect(result.messages.at(-1)?.text).toBe('Stopped.');
    expect(await projects.list()).toHaveLength(2);
  });
});

it.each(['deny', 'cancel', 'lost-response'] as const)('does not try again after %s', async end => {
  await withProposalProject(async (projects, server, source) => {
    const { session, invoke } = await correctionSession(server,
      editReply(editCall('initial', source.id)), editReply(editCall('attempted-replay', source.id)));
    if (end === 'lost-response') server.setProjectTimelineChangeNotifier(() => { throw new Error('Lost initial result after save'); });
    const input = correctionInput(source);
    expect((await session.sendMessage(input)).pendingApproval?.toolCallId).toBe('initial');
    if (end === 'cancel') await session.cancelConversation({ conversationId: input.conversationId });
    const ended = await session.respondToApproval({ conversationId: input.conversationId, toolCallId: 'initial',
      decision: end === 'deny' ? 'deny' : 'approve' });
    expect(ended).toMatchObject({ status: 'idle', pendingApproval: null });
    expect(await projects.list()).toHaveLength(end === 'lost-response' ? 2 : 1);
    expect(await projects.open(source.id)).toEqual(source);
    expect(invoke).toHaveBeenCalledTimes(end === 'cancel' ? 1 : 2);
  });
});

it('cannot recover from a tool response that only claims a pre-write rejection in its text', async () => {
  await withProposalProject(async (projects, server, source) => {
    await seedCorrectionInventory();
    const toolResult = JSON.stringify({ success: false, error: 'Reported failure',
      validation: { phase: 'pre-write', issue: { code: 'missing_action', operationIndex: 1, path: 'operations[0].action' } } });
    const createEdit = vi.fn(async () => toolResult);
    const tools = [tool(createEdit, { name: 'createProjectEdit', description: 'Synthetic tool response',
      schema: z.object({ projectId: z.string(), operations: z.array(z.record(z.string(), z.unknown())) }) })];
    const invoke = vi.fn(async (_messages: readonly unknown[], _options?: AgentChatModelOptions) =>
      editReply(editCall('first-or-replay', source.id)));
    const session = new AgentChatSessionManager(buildAgentChatGraph({
      tools, mutatingToolNames: agentChatMutatingToolNames(tools), projectEditCheck: server,
      createModel: () => ({ invoke })
    }));
    const result = await session.sendMessage({ ...correctionInput(source), approvalMode: 'auto-edit' });
    expect(result).toMatchObject({ status: 'idle', pendingApproval: null });
    expect(createEdit).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(await projects.list()).toHaveLength(1);
  });
});

it.each(['openscene-edit-draft', 'json', 'bare JSON'])('applies exact %s draft ranges once after a separate user action', async language => {
  await withProposalProject(async (projects, server, source) => {
    const payload = { projectId: source.id, ranges: [{ startMs: 5000, endMs: 20_000 }] };
    const response = language === 'bare JSON' ? new AIMessage(JSON.stringify(payload)) : replyWithDraft(payload, language);
    const { session, invoke } = proposalSession(server, response);
    const input = { conversationId: 'exact-proposal', modelId, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length
    } };
    const createEdit = vi.spyOn(server, 'createProjectEdit');
    const draft = await session.sendMessage({ ...input, text: 'Show the proposed payload only. Keep the 5 to 20 second interval.', hasUnsavedTimeline: true });
    const systemPrompt = invoke.mock.calls[0]?.[0][0]?.content;
    expect(systemPrompt).toContain('{"projectId":"existing-project-id","ranges":[{"startMs":1000,"endMs":4000}]}');
    expect(systemPrompt).toContain('0 <= startMs < endMs <= saved timeline duration');
    expect(systemPrompt).toContain('The saved timeline is exactly 30000 ms long. Every endMs must be 30000 or less.');
    expect(systemPrompt).toContain('do not calculate startMs or endMs');
    expect(systemPrompt).toContain('"aroundMs":<observed frame timestamp>');
    expect(systemPrompt).not.toContain('```openscene-choices');
    expect(systemPrompt).toContain('Never include operations or imports in a ranges payload.');
    expect(draft).toMatchObject({ status: 'idle', editDraft: { projectId: source.id }, pendingApproval: null });
    expect(draft.messages.at(-1)?.text).toContain(JSON.stringify(payload));
    expect(createEdit).not.toHaveBeenCalled();
    expect(await projects.list()).toHaveLength(1);
    expect(await projects.open(source.id)).toEqual(source);

    const apply = { ...input, text: 'Apply proposal', applyEditDraftId: draft.editDraft!.id };
    expect(await session.sendMessage({ ...apply, hasUnsavedTimeline: true })).toMatchObject({ status: 'error', editDraft: draft.editDraft });
    expect(createEdit).not.toHaveBeenCalled();
    const results = await Promise.all([
      session.sendMessage({ ...apply, hasUnsavedTimeline: false }),
      session.sendMessage({ ...apply, hasUnsavedTimeline: false })
    ]);
    expect(results.map(turn => turn.status).sort()).toEqual(['error', 'idle']);
    const applied = results.find(turn => turn.status === 'idle')!;
    expect(applied.messages.find(message => message.toolName === 'createProjectEdit')?.text).toContain('"success":true');
    expect(createEdit).toHaveBeenCalledOnce();
    expect(createEdit.mock.calls[0]?.[0]).toEqual(payload);
    expect(invoke).toHaveBeenCalledOnce();
    expect((await session.sendMessage({ ...apply, hasUnsavedTimeline: false })).status).toBe('error');
    const saved = await projects.list();
    expect(saved).toHaveLength(2);
    const child = await projects.open(saved.find(item => item.id !== source.id)!.id);
    expect(child?.editVersion?.parentProjectId).toBe(source.id);
    expect(timelineDurationMs(child!.timeline)).toBe(15_000);
    expect(child?.timeline.tracks[0]?.clips[0]).toMatchObject({ sourceStartMs: 5000, sourceEndMs: 20_000 });
    expect(await projects.open(source.id)).toEqual(source);
  });
});

it.each([
  ['openscene-edit-draft', 24_667, [15_000, 30_000]], ['json', 12_000, [4500, 19_500]], ['bare JSON', 3000, [0, 15_000]]
] as const)('works out a fixed length around a moment in a %s draft', async (language, aroundMs, [startMs, endMs]) => {
  await withProposalProject(async (projects, server, source) => {
    const wanted = { projectId: source.id, ranges: [{ aroundMs, lengthMs: 15_000 }] };
    const { session, invoke } = proposalSession(server, language === 'bare JSON' ? new AIMessage(JSON.stringify(wanted)) : replyWithDraft(wanted, language));
    const input = { conversationId: 'moment', modelId, hasUnsavedTimeline: false, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length } };
    const draft = await session.sendMessage({ ...input, text: request });
    expect(draft.error).toBeUndefined();
    const shown = draft.messages.at(-1)!.text;
    expect(draft.messages.filter(message => message.role === 'assistant')).toHaveLength(1);
    expect(shown).not.toContain('aroundMs');
    expect(JSON.parse(shown.slice(shown.indexOf('{'), shown.lastIndexOf('}') + 1))).toEqual({ projectId: source.id, ranges: [{ startMs, endMs }] });
    expect(await projects.list()).toHaveLength(1);
    expect((await session.sendMessage({ ...input, text: 'Apply proposal', applyEditDraftId: draft.editDraft!.id })).status).toBe('idle');
    expect(invoke).toHaveBeenCalledOnce();
    const child = await projects.open((await projects.list()).find(item => item.id !== source.id)!.id);
    expect(child?.timeline.tracks[0]?.clips[0]).toMatchObject({ sourceStartMs: startMs, sourceEndMs: endMs });
  });
});

it('repairs a damaged copy of the open project ID but never a well-formed one', async () => {
  const active = '44eb2adc-8aac-49bf-9c1f-ebbd44f252e9';
  expect(repairProjectId('44eb2adc-8aac-49bf-ebbd44f252e9', active)).toBe(active);
  for (const other of [active, '44eb2adc-8aac-49bf-9c1f-ebbd44f252e0', '55eb2adc-8aac-49bf-ebbd44f252e9', '', undefined]) expect(repairProjectId(other, active)).toBeNull();
  expect(repairProjectId('44eb2adc', undefined)).toBeNull();
  await withProposalProject(async (projects, server, source) => {
    const parts = source.id.split('-'), damaged = [...parts.slice(0, 3), parts[4]].join('-');
    const { session, invoke } = proposalSession(server, replyWithDraft({ projectId: damaged, ranges: [{ aroundMs: 12_000, lengthMs: 15_000 }] }));
    invoke.mockResolvedValueOnce(new AIMessage({ content: '', tool_calls: [{ id: 'look', name: 'getProjectTimeline', args: { projectId: damaged } }] }));
    const draft = await session.sendMessage({ conversationId: 'damaged', text: request, modelId, activeProject: { projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length } });
    expect(draft.error).toBeUndefined();
    expect(draft.editDraft).toEqual({ id: expect.any(String), projectId: source.id });
    const asked = invoke.mock.calls[1]![0].flatMap(message => (message as AIMessage).tool_calls ?? []);
    expect(asked).toMatchObject([{ name: 'getProjectTimeline', args: { projectId: source.id } }]);
    expect(draft.messages.at(-1)?.text).not.toContain(damaged);
    expect(await projects.list()).toHaveLength(1);
  });
});

it('refuses a moment or length outside the timeline, and shows exact times before approval', async () => {
  await withProposalProject(async (projects, server, source) => {
    const input = { text: request, modelId, activeProject: { projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length } };
    for (const [range, reason] of [[{ aroundMs: 30_000, lengthMs: 5000 }, 'after the end'], [{ aroundMs: 5000, lengthMs: 31_000 }, 'cannot be kept']] as const) {
      const draft = await proposalSession(server, replyWithDraft({ projectId: source.id, ranges: [range] })).session.sendMessage({ ...input, conversationId: reason });
      expect(draft.editDraft).toBeUndefined();
      expect(draft.error).toContain(reason);
      expect(await server.createProjectEdit({ projectId: source.id, ranges: [range] })).toMatchObject({ success: false, error: expect.stringContaining(reason) });
    }
    expect(await projects.list()).toHaveLength(1);
    const edit = { projectId: source.id, ranges: [{ aroundMs: 24_667, lengthMs: 15_000 }] };
    expect(await server.describeKeptRanges(edit)).toBe('Keeps 15 s to 30 s. A new cut may move up to 1 s, to a pause in speech or a scene change.');
    expect(await server.describeKeptRanges({ projectId: source.id, ranges: [{ startMs: 0, endMs: 1000 }] })).toBeNull();
    expect(await server.createProjectEdit(edit)).toMatchObject({ success: true, durationMs: 15_000 });
  });
});

it('names the real limit when a proposed range runs past the saved timeline', async () => {
  await withProposalProject(async (projects, server, source) => {
    const { session } = proposalSession(server, replyWithDraft({ projectId: source.id, ranges: [{ startMs: 17_167, endMs: 32_167 }] }));
    const draft = await session.sendMessage({ conversationId: 'overrun', text: request, modelId, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length
    } });
    expect(draft.editDraft).toBeUndefined();
    expect(draft.error).toContain('17.167 s to 32.167 s runs past the end of the saved timeline, which is 30 s long');
    expect(await projects.list()).toHaveLength(1);
    expect(await projects.open(source.id)).toEqual(source);
  });
});

it('lets the model correct one range that runs past the end, without saving or showing the note', async () => {
  await withProposalProject(async (projects, server, source) => {
    const input = { text: request, modelId, activeProject: { projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length } };
    const over = replyWithDraft({ projectId: source.id, ranges: [{ startMs: 17_167, endMs: 32_167 }] });
    const { session, invoke } = proposalSession(server, over);
    invoke.mockResolvedValueOnce(over).mockResolvedValueOnce(replyWithDraft({ projectId: source.id, ranges: [{ startMs: 15_000, endMs: 30_000 }] }));
    const draft = await session.sendMessage({ ...input, conversationId: 'corrected' });
    const note = String(invoke.mock.calls[1]![0].at(-1)!.content);
    expect(note).toContain('use startMs 15000 and endMs 30000');
    expect(note).toContain('use startMs 17167 and endMs 30000');
    expect(draft.editDraft).toBeDefined();
    expect(draft.error).toBeUndefined();
    expect(draft.messages.filter(message => message.role === 'user').map(message => message.text)).toEqual([request]);
    expect(JSON.stringify(draft.messages)).not.toContain('[OpenScene check]');
    expect(await projects.list()).toHaveLength(1);
    // A range that starts after the end, or a second mistake, is reported instead of argued about.
    const stubborn = proposalSession(server, over);
    expect((await stubborn.session.sendMessage({ ...input, conversationId: 'stubborn' })).error).toContain('runs past the end');
    expect(stubborn.invoke).toHaveBeenCalledTimes(2);
    const lost = proposalSession(server, replyWithDraft({ projectId: source.id, ranges: [{ startMs: 40_000, endMs: 55_000 }] }));
    expect((await lost.session.sendMessage({ ...input, conversationId: 'lost' })).editDraft).toBeUndefined();
    expect(lost.invoke).toHaveBeenCalledTimes(1);
  });
});

it('rejects malformed, unsupported and stale drafts without creating an edit', async () => {
  await withProposalProject(async (projects, server, source) => {
    const input = { conversationId: 'invalid-proposal', text: request, modelId, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length
    } };
    for (const reply of [
      new AIMessage('```openscene-edit-draft\n{bad json\n```'),
      replyWithDraft({ projectId: source.id, operations: [{ action: 'made.up' }] }),
      replyWithDraft({ projectId: 'different-project', ranges: [{ startMs: 0, endMs: 5000 }] })
    ]) {
      const { session } = proposalSession(server, reply);
      const draft = await session.sendMessage(input);
      expect(draft.editDraft).toBeUndefined();
      expect(draft.error).toContain('could not be validated');
    }

    const { session } = proposalSession(server, replyWithDraft({
      projectId: source.id, ranges: [{ startMs: 0, endMs: 5000 }]
    }));
    const draft = await session.sendMessage(input);
    const manuallyEdited = placeClip(source.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: {
      id: 'later', assetId: source.assets[0]!.id, timelineStartMs: 31_000, sourceStartMs: 0, sourceEndMs: 5000, sourceDurationMs: 30_000
    } })!;
    await projects.saveTimeline(source.id, manuallyEdited, new Date(source.updatedAt));
    const applied = await session.sendMessage({ ...input, text: 'Apply proposal', applyEditDraftId: draft.editDraft!.id, hasUnsavedTimeline: false });
    expect(applied).toMatchObject({ status: 'error', error: expect.stringContaining('saved project changed') });
    expect(await projects.list()).toHaveLength(1);
    expect((await projects.open(source.id))?.timeline).toEqual(manuallyEdited);
  });
});

it('rejects ambiguous drafts while preserving unrelated JSON and ordinary turns', async () => {
  await withProposalProject(async (projects, server, source) => {
    const payload = { projectId: source.id, ranges: [{ startMs: 5000, endMs: 20000 }] };
    const canonical = replyWithDraft(payload).content as string;
    const json = replyWithDraft(payload, 'json').content as string;
    const unrelated = '```json\n{"message":"ordinary content"}\n```';
    const input = { conversationId: 'draft-fence-scope', text: request, modelId, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length
    } };
    for (const text of [canonical + '\n\n' + json, json + '\n\n' + unrelated, json + '\n\n' + json,
      json + '\n\n```json\n{', replyWithDraft({ ...payload, projectId: 'other' }, 'json').content as string]) {
      const { session } = proposalSession(server, new AIMessage(text));
      const result = await session.sendMessage(input);
      expect(result.editDraft).toBeUndefined();
      expect(result.error).toContain('could not be validated');
    }

    for (const [response, text] of [[unrelated, request], ['{"message":"ordinary content"}', request],
      [JSON.stringify(payload), 'Describe the timeline.'], [json, 'Describe the timeline.' ],
      ['~~~~text\n' + json + '\n~~~~', request]]) {
      const { session } = proposalSession(server, new AIMessage(response!));
      const result = await session.sendMessage({ ...input, text: text! });
      expect(result.editDraft).toBeUndefined();
      expect(result.error).toBeUndefined();
      expect(result.messages.at(-1)?.text).toBe(response);
    }
    expect(await projects.list()).toHaveLength(1);
    expect(await projects.open(source.id)).toEqual(source);
  });
});
