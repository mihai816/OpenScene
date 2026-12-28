// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
vi.mock("../src/renderer/src/LlmProviderContext", () => ({ useLlmModel: () => ({ providerConfig: {}, credentialStatus: { local_ollama: true } }) }));
vi.mock("../src/renderer/src/ChatGptAuthContext", () => ({ useChatGptAuth: () => ({ isConnected: false }) }));
vi.mock("../src/renderer/src/AiDomainModelContext", () => ({ useAiDomainModel: () => ({ selectedModel: () => ({ id: "local_ollama/fixture", providerId: "local_ollama", available: true }), hasConnectedProvider: true }) }));
const providerPath = "../src/renderer/src/AgentChatContext";
const { AgentChatProvider, useAgentChat } = await import(providerPath);

it('prepares the saved project before a CLI request and does not send when saving fails', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const prepare = vi.fn(async () => false);
 const send = vi.fn(async (_input: unknown) => ({ ok: true, value: { messages: [], pendingApproval: null, status: 'idle' } }));
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId: 'cli-save', name: 'CLI save', assetCount: 1, trackCount: 1 }, prepareProject: prepare }, createElement(Probe))));
  await act(async () => controller.setLocalChatRuntime('claude-code'));
  await act(async () => controller.sendMessage('Inspect the selected video'));
  expect(prepare).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
  prepare.mockResolvedValueOnce(true);
  await act(async () => controller.sendMessage('Inspect it after saving'));
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toMatchObject({ modelId: 'local-cli:claude-code', activeProject: { projectId: 'cli-save' } });
 } finally { await act(async () => root.unmount()); }
});

it('drains the conversation queue in order and lets a follow-up interrupt an active turn', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 type Response = { ok: true; value: { messages: { id: string; role: 'user'; text: string }[]; pendingApproval: null; status: 'idle' } };
 const response = (text: string): Response => ({ ok: true, value: { messages: [{ id: text, role: 'user', text }], pendingApproval: null, status: 'idle' } });
 const releases: (() => void)[] = [];
 const send = vi.fn((input: { text: string; restoredMessages?: readonly unknown[] }) =>
  new Promise<Response>(resolve => releases.push(() => resolve(response(input.text)))));
 const cancel = vi.fn(async () => { releases.shift()?.(); return response('third'); });
 Object.assign(window, { videoTool: {
  agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send, agentChatCancel: cancel
 } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, {
   activeProject: { projectId: 'queue-project', name: 'Queue', assetCount: 1, trackCount: 1 }
  }, createElement(Probe))));
  await act(async () => { void controller.sendMessage('first'); });
  await act(async () => { await controller.sendMessage('second'); await controller.sendMessage('third'); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first', 'second']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls.map(([input]) => input.text)).toEqual(['first', 'second', 'third']);
  await act(async () => { await controller.sendMessage('fourth'); });
  await act(async () => { controller.sendMessageNow('adjust the cut'); });
  expect(cancel).toHaveBeenCalledOnce();
  expect(send.mock.calls[3]?.[0]).toMatchObject({ text: 'adjust the cut', restoredMessages: [{ text: 'third' }] });
  expect(controller.queuedMessages.map((item: { text: string }) => item.text)).toEqual(['fourth']);
  await act(async () => { releases.shift()?.(); });
  expect(send.mock.calls[4]?.[0].text).toBe('fourth');
  await act(async () => { releases.shift()?.(); });
 } finally { act(() => root.unmount()); }
});

it('keeps proposal-only mode on a queued CLI turn without saving dirty edits', async () => {
 const prepare = vi.fn(async () => true);
 const response = { ok: true, value: { messages: [], pendingApproval: null, status: 'idle' } } as const;
 let release!: () => void;
 const send = vi.fn(async (_input: unknown) => response)
  .mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(response); }));
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, {
   activeProject: { projectId: 'queue-proposal', name: 'Queue proposal', assetCount: 1, trackCount: 1 },
   hasUnsavedTimeline: true, prepareProject: prepare
  }, createElement(Probe))));
  await act(async () => controller.setLocalChatRuntime('codex'));
  await act(async () => { void controller.sendMessage('Inspect the footage'); });
  await act(async () => controller.setPermission('plan'));
  await act(async () => controller.sendMessage('Trim this to 15 seconds'));
  expect(controller.permission).toBe('plan');
  await act(async () => release());
  expect(prepare).toHaveBeenCalledOnce();
  expect(send.mock.calls[1]?.[0]).toMatchObject({
   text: 'Trim this to 15 seconds', interactionMode: 'proposal-only', modelId: 'local-cli:codex', hasUnsavedTimeline: true
  });
 } finally { await act(async () => root.unmount()); }
});

it('preserves an explicit proposal-only selection while project chat history hydrates', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const activeProject = { projectId: 'hydrate-proposal', name: 'Hydration fixture', assetCount: 1, trackCount: 1 };
 const conversationId = 'restored-proposal-chat';
 const updatedAt = '2026-12-24T05:00:00.000Z';
 const messages = [{ id: 'existing', role: 'assistant', text: 'Restored message' }] as const;
 const history = { ok: true, value: { id: conversationId, title: 'Recent chat', createdAt: updatedAt, updatedAt, messages } } as const;
 let release!: () => void;
 const historyGet = vi.fn((_input: unknown) => new Promise(resolve => { release = () => resolve(history); }));
 const prepare = vi.fn(async () => true);
 const send = vi.fn(async (_input: unknown) => ({ ok: true, value: { messages, pendingApproval: null, status: 'idle' } }));
 Object.assign(window, { videoTool: {
  agentChatHistoryList: async () => ({ ok: true, value: [{ ...activeProject, projectName: activeProject.name,
   conversationId, title: 'Recent chat', updatedAt, messageCount: messages.length }] }),
  agentChatHistoryGet: historyGet, agentChatSend: send
 } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 try {
  await act(async () => root.render(createElement(AgentChatProvider, { activeProject, hasUnsavedTimeline: true, prepareProject: prepare }, createElement(Probe))));
  expect(historyGet).toHaveBeenCalledWith({ projectId: activeProject.projectId, conversationId });
  expect(controller.isBusy).toBe(true);
  await act(async () => controller.setPermission('plan'));
  await act(async () => release());
  expect(controller.messages).toEqual(messages);
  expect(controller.permission).toBe('plan');
  await act(async () => controller.sendMessage('Trim the picture to 15 seconds.'));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ conversationId, interactionMode: 'proposal-only', hasUnsavedTimeline: true }));
  expect(prepare).not.toHaveBeenCalled();
  expect(controller.permission).toBe('plan');
 } finally { await act(async () => root.unmount()); }
});

it.each(['before', 'during'])('rejects an approval when the project changes %s preparation', async (when) => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const proposal = {toolCallId:"call-A", toolName:"editProject", args:{projectId:"A", operations:[]}};
 const approve = vi.fn(async () => ({ok:true,value:{messages:[],pendingApproval:null,status:"idle"}}));
 Object.assign(window,{videoTool:{agentChatHistoryList:async()=>({ok:true,value:[]}),agentChatSend:async()=>({ok:true,value:{messages:[],pendingApproval:proposal,status:"awaiting-approval"}}),agentChatApprove:approve}});
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe(){controller=useAgentChat();return null;}
 const root=createRoot(document.createElement("div"));
 const prepared:string[]=[];
 let release: (() => void) | undefined;
 const preparing = new Promise<void>(resolve => { release = resolve; });
 const draw=async(id:string)=>act(async()=>root.render(createElement(AgentChatProvider,{activeProject:{projectId:id,name:id,assetCount:1,trackCount:1},prepareProject:async()=>{prepared.push(id);if(when === 'during' && prepared.length > 1) await preparing;return true;}},createElement(Probe))));
 try { await draw("A"); await act(async()=>controller.sendMessage("trim A")); expect(controller.pendingApproval).toEqual(proposal);
 if (when === 'before') {
  await draw("B");
  await act(async()=>controller.respondToApproval("approve"));
  expect(prepared).toEqual(["A"]);
 } else {
  let response!: Promise<void>;
  act(() => { response = controller.respondToApproval('approve'); });
  await draw('B');
  await act(async () => { release!(); await response; });
  expect(prepared).toEqual(['A', 'A']);
 }
 expect(controller.activeProject?.projectId).toBe("B");expect(approve).not.toHaveBeenCalled();
 expect(controller.pendingApproval).toBeNull();
 if (when === 'during') expect(controller.error).toContain("another project");
 } finally {act(()=>root.unmount());}
});

it('keeps full access on across chats and restarts until another mode is chosen', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const stored = new Map<string, string>();
 vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
 const ended = { ok: true, value: { messages: [], pendingApproval: null, status: 'idle' } };
 const send = vi.fn(async (_input: unknown) => ended);
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send, agentChatReset: async () => ended } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const open = async (projectId: string) => {
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId, name: projectId, assetCount: 1, trackCount: 1 } }, createElement(Probe))));
  return () => act(async () => root.unmount());
 };
 try {
  let close = await open('first');
  expect(controller.permission).toBe('ask');
  await act(async () => controller.setPermission('full-access'));
  await close();
  close = await open('second');
  expect(controller.permission).toBe('full-access');
  await act(async () => controller.sendMessage('Trim it.'));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ approvalMode: 'full-access' }));
  await act(async () => controller.setPermission('ask'));
  await close();
  close = await open('third');
  expect(controller.permission).toBe('ask');
  await close();
 } finally { vi.unstubAllGlobals(); }
});

it('keeps Plan only on until another permission is chosen, and never falls back to full access', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 const stored = new Map<string, string>();
 vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); }, removeItem: (key: string) => { stored.delete(key); } });
 const ended = { ok: true, value: { messages: [], pendingApproval: null, status: 'idle' } };
 const send = vi.fn(async (_input: unknown) => ended);
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 const open = (projectId: string) => act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId, name: projectId, assetCount: 1, trackCount: 1 } }, createElement(Probe))));
 try {
  await open('plan-first');
  await act(async () => controller.setPermission('full-access'));
  await act(async () => controller.setPermission('plan'));
  for (const text of ['Trim it.', 'Make it shorter.']) await act(async () => controller.sendMessage(text));
  expect(send.mock.calls.map(call => call[0])).toEqual([
   expect.objectContaining({ interactionMode: 'proposal-only', approvalMode: 'ask' }),
   expect.objectContaining({ interactionMode: 'proposal-only', approvalMode: 'ask' })
  ]);
  await act(async () => controller.setPermission('auto-edit'));
  await act(async () => controller.sendMessage('Go ahead.'));
  expect(send.mock.calls[2]?.[0]).toMatchObject({ interactionMode: 'project-tools', approvalMode: 'auto-edit' });
  await act(async () => controller.setPermission('plan'));
  await open('plan-second');
  expect(controller.permission).toBe('ask');
 } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});

it('shares conversation, draft and pending work across edit tabs of one root project', async () => {
 Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
 let release!: (value: unknown) => void;
 const proposal = { toolCallId: 'edit-one', toolName: 'createProjectEdit', args: { projectId: 'child-one', operations: [] } };
 const send = vi.fn((_input: unknown) => new Promise(resolve => { release = resolve; }));
 const approve = vi.fn(async () => ({ ok: true, value: { messages: [{ id: 'done', role: 'assistant', text: 'Done' }], pendingApproval: null, status: 'idle' } }));
 Object.assign(window, { videoTool: { agentChatHistoryList: async () => ({ ok: true, value: [] }), agentChatSend: send, agentChatApprove: approve } });
 let controller!: ReturnType<typeof useAgentChat>;
 function Probe() { controller = useAgentChat(); return null; }
 const root = createRoot(document.createElement('div'));
 const draw = async (id: string) => act(async () => root.render(createElement(AgentChatProvider, { activeProject: { projectId: id, rootProjectId: 'shared-root', name: id, chatTab: 'edit', assetCount: 1, trackCount: 1 } }, createElement(Probe))));
 try {
  await draw('child-one');
  await act(async () => controller.setInput('An unsent shared draft'));
  await draw('child-two');
  expect(controller.input).toBe('An unsent shared draft');
  let sending!: Promise<void>;
  await act(async () => { sending = controller.sendMessage('Add titles to edit one'); });
  const conversationId = (send.mock.calls[0]![0] as { conversationId: string }).conversationId;
  await draw('shared-root');
  expect(controller.isBusy).toBe(true);
  expect(controller.messages.some((message: { text: string }) => message.text === 'Add titles to edit one')).toBe(true);
  await act(async () => { release({ ok: true, value: { messages: [{ id: 'request', role: 'user', text: 'Add titles to edit one' }], pendingApproval: proposal, status: 'awaiting-approval' } }); await sending; });
  expect(controller.pendingApproval).toEqual(proposal);
  await draw('child-one');
  expect(controller.pendingApproval).toEqual(proposal);
  await act(async () => controller.respondToApproval('always'));
  expect(approve).toHaveBeenCalledWith(expect.objectContaining({ conversationId, toolCallId: 'edit-one' }));
  expect(controller.error).toBeUndefined();
  expect(controller.messages.at(-1)?.text).toBe('Done');
 } finally { await act(async () => root.unmount()); }
});
