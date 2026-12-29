import { dialog, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import type { createAiVideo } from '../features/ai-video/main';
import { GOOGLE_FLOW_IMAGE_TOOL, GOOGLE_FLOW_VIDEO_TOOL } from '../features/ai-video/main/googleFlowVideo';
import type { createClipNotes } from '../features/clip-notes/main';
import type { createMusic } from '../features/music/main';
import type { createPublishing } from '../features/publishing/main';
import type { createReels } from '../features/reels/main';
import type { createShorts } from '../features/shorts/main';
import type { createVoice } from '../features/voice/main';
import { EXTERNAL_MCP_TOOL_NAMES } from '../shared/agentExtensions';
import { IPC_CHANNELS } from '../shared/ipc';
import { FOLLOW_SUBJECT_TOOL } from '../shared/subjectTrackingMode';
import { buildAgentChatGraph } from './agentChatGraph';
import { AgentChatHistoryStore } from './agentChatHistoryStore';
import { registerAgentChatIpcHandlers } from './agentChatIpcHandlers';
import { createAgentChatModel } from './agentChatModel';
import { AgentChatSessionManager } from './agentChatSession';
import { AGENT_CHAT_SPEND_TOOL_NAMES, agentChatMutatingToolNames, createAgentChatTools } from './agentChatTools';
import { registerAgentExtensions } from './agentExtensions';
import { AgentTaskPlanner } from './agentTaskPlanner';
import { broadcast, isWorkspaceSender, notifyProjectTimelineChanged, type AppContext } from './appContext';
import type { ChatGptOAuthService } from './chatGptOAuthService';
import { customTitleFonts } from './customTitleFonts';
import { fail, ok } from './ipcResponses';
import { registerLocalChatRuntimeSetup } from './localChatRuntimeSetup';
import { executeRegisteredEditorTool } from './mcpToolDispatch';
import { getOpenVideoMcpDefinition, OpenVideoMcpServer } from './openVideoMcpServer';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from './projectEditFamily';
import { registerProjectSubtitleFiles } from './projectSubtitleFiles';
import type { SubjectTrackingSetting } from './subjectTrackingSetting';
import { createSubtitleExportTool } from './subtitleExportTool';

export interface AgentFeatures {
  readonly aiVideo: ReturnType<typeof createAiVideo>;
  readonly clipNotes: ReturnType<typeof createClipNotes>;
  readonly music: ReturnType<typeof createMusic>;
  readonly publishing: ReturnType<typeof createPublishing>;
  readonly reels: ReturnType<typeof createReels>;
  readonly shorts: ReturnType<typeof createShorts>;
  readonly voice: ReturnType<typeof createVoice>;
}

/** Gathers the tools of the editor and of every feature, and starts the editing agent with them. */
export async function startAgent(app: AppContext, chatGptOAuth: ChatGptOAuthService, subjectTracking: SubjectTrackingSetting, features: AgentFeatures): Promise<AgentChatSessionManager> {
  const { projects, assets, credentials, transcription } = app;
  const { aiVideo, clipNotes, music, publishing, reels, shorts, voice } = features;
  const editor = new OpenVideoMcpServer();
  editor.setServices(projects, app.exports);
  editor.setGoogleFlowVideo(aiVideo.flowForAgent());
  editor.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
  editor.setTranscriptionService(transcription);
  editor.publishing = publishing.service;
  editor.instagramSounds = music.instagram;
  editor.clipNotes = clipNotes.notesFor;
  editor.subjectTracking = () => subjectTracking.mode;
  editor.setShortsService(shorts.service);
  // Agent tools write the project straight to disk; tell open editors to reload
  // so the change shows up on the timeline instead of being silently shadowed.
  editor.setProjectTimelineChangeNotifier(notifyProjectTimelineChanged);

  ipcMain.handle(IPC_CHANNELS.mcpGetTools, async () => {
    try { return ok(getOpenVideoMcpDefinition()); }
    catch (err) { return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to inspect MCP tools'); }
  });
  ipcMain.handle(IPC_CHANNELS.mcpExecuteTool, async (event, toolName: string, params: unknown) => isWorkspaceSender(event)
    ? executeRegisteredEditorTool(editor, toolName, params) : fail('PERMISSION_DENIED', 'Untrusted editing tool request.'));

  const extensionTools = registerAgentExtensions(ipcMain, join(app.userData, 'agent-extensions.json'));
  const registerSubtitle = registerProjectSubtitleFiles(ipcMain, join(app.userData, 'project-subtitles'),
    projectId => projects.resolveDirectory(projectId),
    async projectId => (await projects.open(projectId)) !== null,
    path => shell.showItemInFolder(path),
    projectId => broadcast(IPC_CHANNELS.projectSubtitlesChanged, projectId),
    async () => {
      const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
      return result.canceled ? undefined : result.filePaths[0];
    });
  const plainModel = createAgentChatModel([], credentials, chatGptOAuth);
  const subtitleExport = createSubtitleExportTool(transcription, registerSubtitle, plainModel);
  const { hyperframes, cozyStudio } = aiVideo.agentTools();
  const tools = [...await createAgentChatTools(editor), ...extensionTools, ...voice.agentTools(), subtitleExport, hyperframes, cozyStudio, ...reels.agentTools()];
  const graph = buildAgentChatGraph({
    tools,
    // Derived from the tools that exist, so a tool added tomorrow asks for
    // approval by default rather than because someone remembered a list.
    mutatingToolNames: agentChatMutatingToolNames(tools),
    spendToolNames: AGENT_CHAT_SPEND_TOOL_NAMES,
    customTitleFonts: () => customTitleFonts.list(),
    subjectTracking: () => subjectTracking.mode,
    canEditRelatedProject: (activeId, targetId) => areSavedProjectVersionsRelated(projects, activeId, targetId),
    resolveProjectFamily: activeId => getSavedProjectFamily(projects, activeId),
    describeApproval: async (toolName, args) => toolName === 'createProjectEdit' ? editor.describeKeptRanges(args) : reels.describeApproval(toolName, args),
    nextStep: reels.nextStep,
    projectEditCheck: editor,
    perCallApprovalToolNames: new Set([...EXTERNAL_MCP_TOOL_NAMES, subtitleExport.name, hyperframes.name, 'generateProjectSpeech', 'saveGeneratedProjectSpeech', 'saveProjectBrandStyle', GOOGLE_FLOW_VIDEO_TOOL, GOOGLE_FLOW_IMAGE_TOOL]),
    createModel: createAgentChatModel(tools, credentials, chatGptOAuth, name => name === FOLLOW_SUBJECT_TOOL && subjectTracking.mode === 'off')
  });
  const sessions = new AgentChatSessionManager(graph, editor);
  registerLocalChatRuntimeSetup(ipcMain, isWorkspaceSender);
  registerAgentChatIpcHandlers(ipcMain, sessions, new AgentChatHistoryStore(projects), {
    cancelChannel: IPC_CHANNELS.agentChatCancel,
    planner: new AgentTaskPlanner(projects, plainModel),
    isTrustedSender: isWorkspaceSender
  });
  return sessions;
}
