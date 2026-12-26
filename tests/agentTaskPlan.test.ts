import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { expect, it, vi } from 'vitest';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { AgentTaskPlanner } from '../src/main/agentTaskPlanner';
import { agentPlanBase, editAgentPlanSteps, parseAgentTaskPlan, settleAgentPlanStep, startAgentPlan, PLANNED_FOCUS_ORDER, type AgentPlanRun, type AgentPlanStep } from '../src/shared/agentTaskPlan';
import { AGENT_EDIT_FOCUSES } from '../src/shared/agentEditFocus';
import { projectEditInput } from '../src/shared/projectEditBatch';

const step = (id: string, extra: Partial<AgentPlanStep> = {}): AgentPlanStep => ({ id, focus: 'cuts', instruction: `do ${id}`, status: 'waiting', ...extra });
const plan = (...steps: AgentPlanStep[]): AgentPlanRun => ({ conversationId: 'c', request: 'Draft', startProjectId: 'open', running: false, steps });
const runNext = (run: AgentPlanRun): AgentPlanRun => { const next = run.steps.find(s => s.status === 'waiting')!; return { ...run, steps: run.steps.map(s => s === next ? { ...s, status: 'running' } : s) }; };

it('puts steps in dependency order, joins repeats and rejects anything but known focuses', () => {
  expect([...PLANNED_FOCUS_ORDER].sort()).toEqual(AGENT_EDIT_FOCUSES.filter(focus => focus !== 'everything').sort());
  expect(parseAgentTaskPlan('Here it is:\n```json\n{"tasks":[{"focus":"sound","instruction":"Mute it."},{"focus":"cuts","instruction":"Drop b."},{"focus":"cuts","instruction":"Start with c."},{"focus":"titles","instruction":" "}]}\n```'))
    .toEqual([{ focus: 'cuts', instruction: 'Drop b. Start with c.' }, { focus: 'sound', instruction: 'Mute it.' }]);
  for (const text of ['no json', '{"tasks":[{"focus":"everything","instruction":"x"}]}', '{"tasks":[{"focus":"delete","instruction":"x"}]}', '{"tasks":[{"focus":"cuts"}]}', '{"tasks":{}}',
    JSON.stringify({ tasks: [{ focus: 'cuts', instruction: 'x'.repeat(601) }] })]) expect(parseAgentTaskPlan(text)).toBeNull();
  expect(parseAgentTaskPlan('{"tasks":[]}')).toEqual([]);
});

it('builds each step on the last saved version and stops at the first step that saved nothing', () => {
  let run = runNext(startAgentPlan(plan(step('1'), step('2'), step('3'))));
  expect(agentPlanBase(run, '1')).toBe('open');
  run = settleAgentPlanStep(run, { savedProjectId: 'v2' });
  expect(run).toMatchObject({ running: true, steps: [{ status: 'done', projectId: 'v2' }, { status: 'waiting' }, { status: 'waiting' }] });
  run = settleAgentPlanStep(runNext(run), { problem: 'Which clip?' });
  expect(run).toMatchObject({ running: false, steps: [{ status: 'done' }, { status: 'failed', problem: 'Which clip?' }, { status: 'waiting' }] });
  expect(agentPlanBase(run, '3')).toBe('v2');
  run = settleAgentPlanStep(runNext(startAgentPlan(run)), { savedProjectId: 'v3' });
  run = settleAgentPlanStep(runNext(run), { savedProjectId: 'v4' });
  expect(run).toMatchObject({ running: false, steps: [{ projectId: 'v2' }, { projectId: 'v3' }, { projectId: 'v4' }] });
  // A turn that saved and then failed may be half done, so it is not built on.
  expect(settleAgentPlanStep(runNext(startAgentPlan(plan(step('1')))), { savedProjectId: 'v9', problem: 'lost' }).steps[0]).toMatchObject({ status: 'failed' });
});

it('reruns later steps after an earlier one changes and leaves the steps before it alone', () => {
  const finished = plan(...['1', '2', '3'].map(id => step(id, { status: 'done', projectId: `v${id}` })));
  expect(startAgentPlan(finished, '2').steps.map(s => s.status)).toEqual(['done', 'waiting', 'waiting']);
  const [a, b, c] = finished.steps as [AgentPlanStep, AgentPlanStep, AgentPlanStep];
  expect(editAgentPlanSteps(finished, [a, { ...b, instruction: 'new' }, c]).steps).toEqual([a, step('2', { instruction: 'new' }), step('3')]);
  expect(editAgentPlanSteps(finished, [a, c, b]).steps.map(s => s.status)).toEqual(['done', 'waiting', 'waiting']);
  expect(editAgentPlanSteps(finished, [a, b]).steps).toEqual([a, b]);
  const running = startAgentPlan(finished, '1');
  expect(editAgentPlanSteps(running, [])).toBe(running);
});

const project = { timeline: { tracks: [{ kind: 'video', name: 'V', clips: [{ id: 'x', assetId: 'a', timelineStartMs: 5000 }] }], transitions: [] }, assets: [{ id: 'a', displayName: 'beach.mp4' }] };
const input = { conversationId: 'c', projectId: 'p', modelId: 'local_ollama/test', text: 'Mute it', ollamaBaseUrl: 'http://localhost:11434' };

it('plans with no tools, retries one unusable answer and can be cancelled', async () => {
  const answers = ['not json', '{"tasks":[{"focus":"sound","instruction":"Mute it."}]}'];
  const invoke = vi.fn(async (_messages: BaseMessage[], _options?: { signal?: AbortSignal }) => new AIMessage(answers.shift() ?? '{"tasks":[]}'));
  const planner = new AgentTaskPlanner({ open: async () => project } as never, () => ({ invoke }) as never);
  await expect(planner.plan(input)).resolves.toEqual([{ focus: 'sound', instruction: 'Mute it.' }]);
  const asked = String(invoke.mock.calls[0]![0].at(-1)!.content);
  expect(asked).toContain('beach.mp4');
  expect(asked).not.toContain('5');
  await expect(planner.plan(input)).rejects.toThrow('No editing steps');
  await expect(planner.plan({ ...input, text: ' ' })).rejects.toThrow('Write a request');

  invoke.mockImplementationOnce((_messages, options) => new Promise((_resolve, reject) => options!.signal!.addEventListener('abort', () => reject(new Error('Aborted')))));
  const pending = planner.plan(input);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(4));
  await expect(planner.plan(input)).rejects.toThrow('already');
  planner.cancel('c');
  await expect(pending).rejects.toThrow('Aborted');
});

it('shows the model only the current step, keeps the whole chat and reports the version the step saved', async () => {
  const prompts: string[] = []; let saves = 0;
  const edit = (id: string) => new AIMessage({ content: '', tool_calls: [{ id, name: 'createProjectEdit', args: { projectId: 'open', operations: [{ action: 'clip.look', clipId: 'a', preset: 'vivid' }] } }] });
  const replies = [new AIMessage('Shall I go ahead?'), edit('1'), new AIMessage('First done.'), edit('2'), new AIMessage('Second done.'), new AIMessage('Nothing to do.'), new AIMessage('Two edits so far.')];
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [tool((async () => JSON.stringify({ success: true, projectId: `v${++saves}`, name: 'Edit', durationMs: 1 })) as never, { name: 'createProjectEdit', description: 'edit', schema: projectEditInput })] as never,
    mutatingToolNames: new Set(['createProjectEdit']),
    createModel: () => ({ invoke: async (messages: BaseMessage[]) => { prompts.push(messages.slice(1).map(m => String(m.content)).join('|')); return replies.shift()!; } }) as never
  }));
  const send = (text: string, planStep: boolean) => session.sendMessage({ conversationId: 'c', text, planStep, modelId: 'test', editFocus: planStep ? 'colour' : 'everything', approvalMode: 'auto-edit',
    activeProject: { projectId: 'open', name: 'P', assetCount: 1, trackCount: 1 } });
  expect((await send('First step', true)).savedProjectId).toBe('v1');
  const second = await send('Second step', true);
  expect(second.savedProjectId).toBe('v2');
  expect(second.messages.filter(m => m.role === 'user').map(m => m.text)).toEqual(['First step', 'Second step']);
  // The go-ahead question was answered by the plan; an unplanned request would show it.
  expect(prompts[1]).toContain('First step');
  expect(prompts[3]).toBe('Second step');
  const plain = await send('What changed?', false);
  expect(plain.savedProjectId).toBeUndefined();
  expect(prompts.at(-1)).toContain('First step');
});
