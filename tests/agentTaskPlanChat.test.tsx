// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentChatSendInput, AgentChatTurnState } from '../src/shared/agentChat';

vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ providerConfig: { ollamaBaseUrl: 'http://localhost:11434' }, credentialStatus: {} }) }));
vi.mock('../src/renderer/src/AiDomainModelContext', () => ({ useAiDomainModel: () => ({ selectedModel: () => ({ id: 'local_ollama/test', providerId: 'local_ollama', available: true, executionPath: 'local' }), hasConnectedProvider: true }) }));
vi.mock('../src/shared/llmProviders', async load => ({ ...await load<object>(), isProviderConnected: () => true }));
const { AgentChatProvider, useAgentChat } = await import('../src/renderer/src/AgentChatContext');
const { AgentTaskPlanCard } = await import('../src/renderer/src/AgentTaskPlanCard');
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Reply = Partial<AgentChatTurnState>;
const sent: AgentChatSendInput[] = [];
let replies: Reply[] = [], cleanup = async (): Promise<void> => {};
let chat!: ReturnType<typeof useAgentChat>;
const turn = (conversationId: string, reply: Reply): { ok: true; value: AgentChatTurnState } => ({ ok: true, value: { conversationId, messages: [{ id: 'm', role: 'assistant', text: 'Reply.' }], pendingApproval: null, status: 'idle', ...reply } });
const api = {
  agentChatHistoryList: vi.fn(async () => ({ ok: true, value: [] })),
  agentChatPlan: vi.fn(async (): Promise<unknown> => ({ ok: true, value: [{ focus: 'cuts', instruction: 'Drop b.' }, { focus: 'colour', instruction: 'Warm it up.' }, { focus: 'sound', instruction: 'Mute it.' }] })),
  agentChatPlanCancel: vi.fn(async () => ({ ok: true, value: true })),
  agentChatSend: vi.fn(async (input: AgentChatSendInput) => { sent.push(input); return turn(input.conversationId, replies.shift() ?? {}); }),
  agentChatApprove: vi.fn(async (input: { conversationId: string }) => turn(input.conversationId, replies.shift() ?? {})),
  agentChatCancel: vi.fn(async (input: { conversationId: string }) => turn(input.conversationId, {}))
};
beforeEach(async () => {
  sent.length = 0; replies = []; vi.clearAllMocks();
  Object.assign(window, { videoTool: api });
  const Probe = () => {
    chat = useAgentChat();
    return chat.plan ? createElement(AgentTaskPlanCard, { plan: chat.plan, disabled: chat.isBusy, planOnly: chat.permission === 'plan', onEdit: chat.editPlanSteps, onRun: chat.runPlan, onDismiss: chat.dismissPlan }) : null;
  };
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  const activeProject = { projectId: 'open', rootProjectId: 'root', name: 'P', assetCount: 1, trackCount: 1 };
  await act(async () => root.render(createElement(AgentChatProvider, { activeProject, hasUnsavedTimeline: false, prepareProject: async () => true, children: createElement(Probe) })));
});
afterEach(async () => { await cleanup(); });
const makePlan = async () => { await act(async () => chat.chooseStepByStep()); await act(async () => chat.sendMessage('Make a draft')); };
const statuses = () => chat.plan!.steps.map(step => step.status);

it('plans without editing, then runs each step in its focus on the version before it', async () => {
  await makePlan();
  expect(sent).toHaveLength(0);
  expect(chat.plan!.running).toBe(false);
  replies = [{ savedProjectId: 'v1' }, { savedProjectId: 'v2' }, { savedProjectId: 'v3' }];
  await act(async () => chat.runPlan());
  expect(sent.map(input => [input.text, input.editFocus, input.activeProject!.projectId, input.planStep, input.approvalMode])).toEqual([
    ['Drop b.', 'cuts', 'open', true, 'auto-edit'], ['Warm it up.', 'colour', 'v1', true, 'auto-edit'], ['Mute it.', 'sound', 'v2', true, 'auto-edit']]);
  expect(statuses()).toEqual(['done', 'done', 'done']);
  expect(chat.plan!.running).toBe(false);

  // Taking over by hand: an ordinary focused request with the usual approvals.
  await act(async () => chat.setEditFocus('framing'));
  expect(chat.stepByStep).toBe(false);
  await act(async () => chat.sendMessage('Move it up a little'));
  expect(sent.at(-1)).toMatchObject({ editFocus: 'framing', approvalMode: 'ask', activeProject: { projectId: 'open' } });
  expect(sent.at(-1)!.planStep).toBeUndefined();
});

it('stops at a step that saved nothing, holds follow-ups and resumes from the last good version', async () => {
  await makePlan();
  replies = [{ savedProjectId: 'v1' }, {}];
  await act(async () => chat.runPlan());
  expect(statuses()).toEqual(['done', 'failed', 'waiting']);
  expect(chat.plan!.steps[1]!.problem).toBe('Reply.');
  expect(sent).toHaveLength(2);
  await act(async () => chat.editPlanSteps(chat.plan!.steps.map((step, index) => index === 1 ? { ...step, instruction: 'Use the vivid look.' } : step)));
  replies = [{ savedProjectId: 'v2' }, { savedProjectId: 'v3' }];
  await act(async () => chat.runPlan());
  expect(sent.slice(2).map(input => [input.text, input.activeProject!.projectId])).toEqual([['Use the vivid look.', 'v1'], ['Mute it.', 'v2']]);
});

it('waits for an approval a step still needs before starting the next one', async () => {
  await makePlan();
  replies = [{ status: 'awaiting-approval', pendingApproval: { toolCallId: 't', toolName: 'generateProjectSpeech', args: {} } }];
  await act(async () => chat.runPlan());
  expect(statuses()).toEqual(['running', 'waiting', 'waiting']);
  expect(sent).toHaveLength(1);
  replies = [{ savedProjectId: 'v1' }, { savedProjectId: 'v2' }, { savedProjectId: 'v3' }];
  await act(async () => chat.respondToApproval('approve'));
  expect(statuses()).toEqual(['done', 'done', 'done']);
});

it('stops the plan with the running step and does not send queued follow-ups', async () => {
  await makePlan();
  let finish!: () => void;
  api.agentChatSend.mockImplementationOnce(async input => { sent.push(input); await new Promise<void>(resolve => { finish = resolve; }); return turn(input.conversationId, { savedProjectId: 'late' }); });
  await act(async () => chat.runPlan());
  await act(async () => chat.sendMessage('And then this'));
  expect(chat.queuedMessages).toHaveLength(1);
  await act(async () => chat.cancelConversation());
  await act(async () => finish());
  expect(statuses()).toEqual(['failed', 'waiting', 'waiting']);
  expect(chat.plan!.running).toBe(false);
  expect(sent).toHaveLength(1);
  expect(chat.queuedMessages).toHaveLength(1);
});

it('keeps the request when planning fails or is stopped, and never cancels the conversation for it', async () => {
  api.agentChatPlan.mockResolvedValueOnce({ ok: false, error: { code: 'UNKNOWN_ERROR', message: 'No editing steps' } });
  await act(async () => chat.setInput('Make a draft'));
  await makePlan();
  expect(chat.plan).toBeNull();
  expect(chat.error).toBe('No editing steps');
  expect(chat.input).toBe('Make a draft');
  let finish!: (value: unknown) => void;
  api.agentChatPlan.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => { void chat.sendMessage('Again'); });
  expect(chat.isPlanning).toBe(true);
  await act(async () => chat.cancelConversation());
  expect(api.agentChatPlanCancel).toHaveBeenCalledOnce();
  expect(api.agentChatCancel).not.toHaveBeenCalled();
  await act(async () => finish({ ok: false, error: { code: 'UNKNOWN_ERROR', message: 'Aborted' } }));
  expect(chat.isBusy).toBe(false);
  expect(chat.error).toBeUndefined();
});

/** Runs the steps with the first one held open, so the permission can change meanwhile. */
const holdFirstStep = async (): Promise<() => void> => {
  let finish!: () => void;
  api.agentChatSend.mockImplementationOnce(async input => { sent.push(input); await new Promise<void>(resolve => { finish = resolve; }); return turn(input.conversationId, { savedProjectId: 'v1' }); });
  await act(async () => chat.runPlan());
  return () => finish();
};

it('starts no further step or edit once Plan only is chosen', async () => {
  await makePlan();
  const finish = await holdFirstStep();
  await act(async () => chat.sendMessage('And then this'));
  await act(async () => chat.setPermission('plan'));
  await act(async () => finish());
  expect(statuses()).toEqual(['done', 'waiting', 'waiting']);
  expect(chat.plan!.running).toBe(false);
  expect(sent).toHaveLength(1);
  expect(chat.queuedMessages).toHaveLength(1);
  const run = [...document.querySelectorAll('button')].find(button => button.textContent === 'Run the remaining steps')!;
  expect(run.disabled).toBe(true);
  await act(async () => chat.runPlan());
  expect(sent).toHaveLength(1);

  await act(async () => chat.setPermission('ask'));
  replies = [{ savedProjectId: 'v2' }, { savedProjectId: 'v3' }];
  await act(async () => chat.runPlan());
  expect(sent.slice(1, 3).map(input => input.activeProject!.projectId)).toEqual(['v1', 'v2']);
  // Only now does the follow-up go on.
  expect(chat.queuedMessages).toHaveLength(0);
});

it.each([['ask', 'full-access', 'auto-edit'], ['full-access', 'ask', 'auto-edit'], ['full-access', 'full-access', 'full-access']] as const)(
  'runs steps started under %s and changed to %s as %s', async (before, after, expected) => {
    await act(async () => chat.setPermission(before));
    await makePlan();
    const finish = await holdFirstStep();
    await act(async () => chat.setPermission(after));
    replies = [{ savedProjectId: 'v2' }, { savedProjectId: 'v3' }];
    await act(async () => finish());
    expect(sent.slice(1).map(input => input.approvalMode)).toEqual([expected, expected]);
  });

it.each([
  ['ask', 'full-access', 'project-tools', 'ask'], ['full-access', 'ask', 'project-tools', 'ask'],
  ['plan', 'full-access', 'proposal-only', 'ask'], ['full-access', 'plan', 'proposal-only', 'ask'], ['full-access', 'full-access', 'project-tools', 'full-access']
] as const)('sends a message queued under %s and changed to %s as %s, %s', async (before, after, interactionMode, approvalMode) => {
  let finish!: () => void;
  api.agentChatSend.mockImplementationOnce(async input => { sent.push(input); await new Promise<void>(resolve => { finish = resolve; }); return turn(input.conversationId, {}); });
  await act(async () => { void chat.sendMessage('First'); });
  await act(async () => chat.setPermission(before));
  await act(async () => chat.sendMessage('Second'));
  await act(async () => chat.setPermission(after));
  await act(async () => finish());
  expect(sent[1]).toMatchObject({ text: 'Second', interactionMode, approvalMode });
});
