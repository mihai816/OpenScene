import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { agentChatMutatingToolNames, createAgentChatTools, isAgentProposalTool } from '../src/main/agentChatTools';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { AGENT_AREAS, agentAreasPrompt, combineAreas, namesSkill, OPEN_EDITING_TOOLS, parseChosenAreas, toolsForAgentAreas, type AgentArea } from '../src/shared/agentAreas';
import type { AgentFocusChoice } from '../src/shared/agentEditFocus';
import { projectEditInput } from '../src/shared/projectEditBatch';

it('reads area names out of whatever the model replies and falls back to the whole manual', () => {
  expect(parseChosenAreas('framing, titles')).toEqual(['framing', 'titles']);
  expect(parseChosenAreas('<think>cuts or speed?</think>\nSound.')).toEqual(['sound']);
  expect(parseChosenAreas('cuts, publish')).toEqual(['cuts', 'publish']);
  for (const reply of ['', 'I am not sure', 'shortcuts', 'general, cuts', 'cuts, speed, framing, sound']) expect(parseChosenAreas(reply)).toEqual(['general']);
  expect(combineAreas('general', 'publish')).toEqual(['general', 'publish']);
  expect([namesSkill('/social-video make it punchy'), namesSkill('fade in/out'), namesSkill('open C:/clips')]).toEqual([true, false, false]);
});

it('keeps rare tools out of the way until their area is open, and always offers a way to open more', async () => {
  const tools = await createAgentChatTools(new OpenVideoMcpServer());
  const names = (...areas: AgentArea[]) => toolsForAgentAreas(tools, areas).map(entry => entry.name);
  for (const area of AGENT_AREAS) expect(names(area)).toEqual(expect.arrayContaining(['getProjectTimeline', 'createProjectEdit', OPEN_EDITING_TOOLS]));
  expect(names('framing').length).toBeLessThan(10);
  expect(names('general')).not.toEqual(expect.arrayContaining(['publishExportedVideo']));
  expect(names('general')).not.toEqual(expect.arrayContaining(['generateGoogleFlowVideo']));
  expect(names('general', 'publish')).toContain('publishExportedVideo');
  // Every tool can be reached through some area.
  expect(new Set(names(...AGENT_AREAS))).toEqual(new Set(tools.map(entry => entry.name)));
  expect(agentChatMutatingToolNames(tools).has(OPEN_EDITING_TOOLS)).toBe(false);
  expect(isAgentProposalTool(OPEN_EDITING_TOOLS)).toBe(false);
});

it('combines the briefs of several areas without the limits of a focus set by hand', () => {
  const prompt = agentAreasPrompt(['speed', 'sound', 'publish'])!;
  expect(prompt).toContain('- track.mix:');
  expect(prompt).toContain('- clip.ramp:');
  expect(prompt).toContain('publishExportedVideo');
  expect(prompt).not.toContain('change only volume and denoise');
  expect(prompt).not.toContain('are blocked');
  expect(agentAreasPrompt(['general', 'publish'])).toBeNull();
});

function chat(chosen: string | Error, responses: AIMessage[]) {
  const edits = vi.fn(async (_args: unknown) => '{"success":true}');
  const prompts: BaseMessage[][] = [], questions: BaseMessage[][] = [], shown: unknown[] = [];
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [tool(edits as never, { name: 'createProjectEdit', description: 'edit', schema: projectEditInput }), tool(async () => '{"success":true}', { name: OPEN_EDITING_TOOLS, description: 'open', schema: z.object({ areas: z.array(z.string()) }) })] as never,
    mutatingToolNames: new Set(['createProjectEdit']),
    createModel: ({ areas }) => ({ invoke: async messages => {
      if (areas?.length === 0) { questions.push(messages); if (chosen instanceof Error) throw chosen; return new AIMessage(chosen); }
      shown.push(areas); prompts.push(messages); return responses.shift() ?? new AIMessage('Done');
    } })
  }));
  const send = (text: string, editFocus: AgentFocusChoice = 'auto', more = {}) => session.sendMessage({ conversationId: 'c', text, modelId: 'qwen2.5-coder', editFocus, activeProject: { projectId: 'current', name: 'Current', assetCount: 1, trackCount: 1 }, ...more });
  return { edits, prompts, questions, shown, session, send };
}
const call = (id: string, name: string, args: object) => new AIMessage({ content: '', tool_calls: [{ id, name, args: args as Record<string, unknown> }] });
const edit = (id: string, operation: object) => call(id, 'createProjectEdit', { projectId: 'current', operations: [operation] });

it('asks once per request, shows only those areas, and lets the edit go outside them after approval', async () => {
  const { edits, prompts, questions, shown, session, send } = chat('framing', [edit('1', { action: 'clip.delete', clipId: 'a' }), new AIMessage('Removed.')]);
  const first = await send('Make it vertical');
  expect(first).toMatchObject({ pendingApproval: { toolCallId: '1' }, focusAreas: ['framing'] });
  expect(String(prompts[0]![0]!.content)).toContain('- clip.fit:');
  expect(String(prompts[0]![0]!.content)).not.toContain('- title.add:');
  expect(await session.respondToApproval({ conversationId: 'c', toolCallId: '1', decision: 'approve' })).toMatchObject({ status: 'idle', focusAreas: ['framing'] });
  expect(edits).toHaveBeenCalledOnce();
  expect(questions).toHaveLength(1);
  expect(shown).toEqual([['framing'], ['framing']]);
  await send('A bit more');
  expect(String(questions[1]!.at(-1)!.content)).toMatch(/User: Make it vertical[\s\S]+Assistant: Removed\.[\s\S]+Request to sort: A bit more/);
});

it('adds areas the agent opens, for the rest of that request', async () => {
  const { prompts, shown, send } = chat('framing', [call('open', OPEN_EDITING_TOOLS, { areas: ['titles', 'nonsense'] }), edit('2', { action: 'title.remove', titleId: 't' })]);
  expect(await send('Make it vertical and drop the text')).toMatchObject({ pendingApproval: { toolCallId: '2' }, focusAreas: ['framing', 'titles'] });
  expect(shown).toEqual([['framing'], ['framing', 'titles']]);
  expect(String(prompts[1]![0]!.content)).toContain('- title.remove:');
});

it('works with the whole manual when choosing fails or a skill is named, and never asks when the user set the focus', async () => {
  const failing = chat(new Error('offline'), []);
  expect(await failing.send('Make it better')).toMatchObject({ status: 'idle', focusAreas: ['general'] });
  expect(String(failing.prompts[0]![0]!.content)).toContain('You drive the whole editor');
  expect(String(failing.prompts[0]![0]!.content)).not.toContain('createAutoClipShorts with');
  const skill = chat('cuts', []);
  expect(await skill.send('/social-video make it punchy')).toMatchObject({ focusAreas: ['general'] });
  const byHand = chat('cuts', [new AIMessage('Which clip?'), new AIMessage('Which clip?'), new AIMessage('Which clip?')]);
  expect((await byHand.send('Make it better', 'framing')).focusAreas).toBeUndefined();
  expect((await byHand.send('Make it better', 'everything')).focusAreas).toBeUndefined();
  await byHand.send('What would you change?', 'auto', { interactionMode: 'proposal-only' });
  // A step of a plan already has its focus.
  await byHand.send('Fit the frame', 'framing', { planStep: true });
  expect([...skill.questions, ...byHand.questions]).toHaveLength(0);
});
