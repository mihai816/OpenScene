import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { expect, it, vi } from 'vitest';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { agentChatMutatingToolNames } from '../src/main/agentChatTools';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { INITIAL_VIDEO_TRACK_ID, placeClip, timelineDurationMs } from '../src/shared/timelineLogic';

const request = 'Show me the proposed trim payload only. Do not apply it.';
const modelId = 'qwen2.5-coder';

function replyWithDraft(payload: unknown): AIMessage {
  return new AIMessage('The edit is ready for review.\n\n```openscene-edit-draft\n' + JSON.stringify(payload) + '\n```');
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
  const invoke = vi.fn(async () => reply);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools: [], mutatingToolNames: new Set(), createModel: () => ({ invoke })
  }), server);
  return { session, invoke };
}

it('shows a validated draft without saving and applies the exact displayed ranges once after a separate user action', async () => {
  await withProposalProject(async (projects, server, source) => {
    const payload = { projectId: source.id, ranges: [{ startMs: 5000, endMs: 20_000 }] };
    const { session, invoke } = proposalSession(server, replyWithDraft(payload));
    const input = { conversationId: 'exact-proposal', modelId, activeProject: {
      projectId: source.id, name: source.name, assetCount: 1, trackCount: source.timeline.tracks.length
    } };
    const createEdit = vi.spyOn(server, 'createProjectEdit');
    const draft = await session.sendMessage({ ...input, text: request, hasUnsavedTimeline: true });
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
