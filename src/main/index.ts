import { SPEECH_CHANNELS, SPEECH_SAVED_CHANNEL } from '../shared/speechGeneration';
import { SpeechGenerationService } from './speechGenerationService';
import { createSpeechGenerationTools } from './speechGenerationTools';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from './projectEditFamily';
import { providerRequestUsage, readCodexQuota } from './providerUsage';
import { readLocalCliUsage } from './localCliUsage';
import { getLlmProvider } from '../shared/llmProviders';
import { discoverProviderModels } from './providerModelDiscovery';
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, nativeImage, nativeTheme, screen, session, shell, systemPreferences } from 'electron';
import { existsSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { registerAgentExtensions } from './agentExtensions';
import { developmentUserDataPath } from './developmentProfile';
import { VIDEO_GENERATION_CHANNELS } from '../shared/videoGeneration';
import { GOOGLE_FLOW_CHANNELS } from '../shared/googleFlow';
import { VIDEO_GENERATION_CREDENTIAL_PREFIX, VideoGenerationService } from './videoGenerationService';
import { createHyperframesTool } from './hyperframesTool';
import { GoogleFlowCliService } from './googleFlowCli';
import { GOOGLE_FLOW_IMAGE_TOOL, GOOGLE_FLOW_VIDEO_TOOL, GoogleFlowVideo } from './googleFlowVideo';
import { createSubtitleExportTool } from './subtitleExportTool';
import { registerProjectSubtitleFiles } from './projectSubtitleFiles';
import { EXTERNAL_MCP_TOOL_NAMES } from '../shared/agentExtensions';
import { registerLocalRuntimeInstaller } from './localRuntimeInstaller';
import { resolveWhisperCppRuntime } from './whisperCppAdapter';

import { IPC_CHANNELS } from '../shared/ipc';
import { ReaVideoAnalysisService } from './reaVideoAnalysisService';
import { registerReaAnalysisIpc } from './reaVideoAnalysisIpc';
import { createCozyStudioTool, startCozyStudio } from './cozyStudio';
import { PRODUCTION_ASSET_CHANNELS } from '../shared/productionAssets';
import { createProductionAssetService } from './productionAssets';
import { COMFY_SHOT_CHANNELS } from '../shared/comfyShot';
import { ComfyShotService } from './comfyShotService';
import { ReaGenerationJobStore } from './reaGenerationJobStore';
import { ReaGenerationService } from './reaGenerationService';
import { registerReaGenerationIpc } from './reaGenerationIpc';
import { REA_VIDEO_CREDENTIAL_SLOT } from '../shared/reaGenerationApi';
import { ReaGenerationResultService } from './reaGenerationResultService';
import { resolveGenerationReference } from './reaGenerationReference';
import { MinimaxPaygVideoTransport } from './minimaxVideoTransport';
import { MinimaxVideoAdapter } from './minimaxVideoAdapter';
import { captureGenerationSourceIdentity, ReaGenerationSubmission } from './reaGenerationSubmission';
import { REA_GENERATION_POLICY, type ReaGenerationPlan } from '../shared/reaGeneration';
import { ReaGenerationRunner } from './reaGenerationRunner';
import type { AppSettings, CaptureSource } from '../shared/models';
import { SourceCatalog, type RawCaptureSource } from '../shared/sourceCatalog';
import type { MediaKind } from '../shared/timelineTypes';
import { installApplicationMenu, windowControlsOverlay } from './applicationMenu';
import { customTitleFonts } from './customTitleFonts';
import { EditPerception } from './editPerception';
import { FinishedSoundService } from './finishedSound';
import { createSubjectFollower } from './subjectTracking';
import { SubjectTrackingSetting } from './subjectTrackingSetting';
import { FOLLOW_SUBJECT_TOOL } from '../shared/subjectTrackingMode';
import { readTitleFontData } from './titleFontData';
import { executeRegisteredEditorTool } from './mcpToolDispatch';
import { AssetLibraryStore } from './assetLibraryStore';
import { registerAudioDetachIpcHandler } from './audioDetachIpcHandlers';
import { readFlicker, readMotionFrames, readSharpness } from './motionProfile';
import { readSoundEnergy, readSoundPeaks, VOICE_BAND } from './audioAnalysis';
import { PEAKS_PER_SECOND } from '../shared/audioPeaks';
import { createReelArranger } from './reelArranger';
import { TemplateReelError, TemplateReelService } from './templateReelService';
import { parseReelReviewInput } from '../shared/reelReview';
import { parseReelTemplateStart } from '../shared/reelTemplateTypes';
import { AudioDetachService } from './audioDetachService';
import { registerCaptureIpcHandlers } from './captureIpcHandlers';
import { registerExportIpcHandlers } from './exportIpcHandlers';
import { ExportFolder, ExportFolderError } from './exportFolder';
import { EditMarks, pastExports } from './editMarks';
import { EditPictures } from './editPictures';
import { ExportIpcService } from './exportIpcService';
import { ExportJobStore } from './exportJobStore';
import { INSTAGRAM_SOUND_CHANNELS } from '../shared/instagramSounds';
import { PUBLISH_CHANNELS } from '../shared/publishing';
import { EXPORT_FOLDER_CHANNELS } from '../shared/exportFolder';
import { MUSIC_FOLDER_CHANNELS } from '../shared/musicFolder';
import { MusicFolder, useMusicFolderSong } from './musicFolder';
import { instagramSongTempo } from './instagramSongTempo';
import { createInstagramSoundService } from './instagramSounds';
import { createPublishingService, PUBLISH_CREDENTIAL_PREFIX } from './publishingService';
import { fail, ok } from './ipcResponses';
import { resolvePreloadScriptPath } from './preloadPath';
import { ProjectLocationRegistry } from './projectLocations';
import { ProjectStore } from './projectStore';
import { RecordingFileStore } from './recordingStore';
import { registerResultAssetImportHandlers } from './resultAssetImportHandlers';
import { ResultAssetImportService } from './resultAssetImportService';
import { registerTimelineAssetProtocol, registerTimelineAssetScheme } from './timelineAssetProtocol';
import { registerTimelineIpcHandlers } from './timelineIpcHandlers';
import { TimelineIpcService } from './timelineIpcService';
import { setupUpdater } from './updater';
import { registerUpdaterIpcHandlers } from './updaterIpcHandlers';
import { promptForUpdate, promptForUpdateState } from './updaterPrompt';

import { buildAgentChatGraph } from './agentChatGraph';
import { AgentChatHistoryStore } from './agentChatHistoryStore';
import { registerAgentChatIpcHandlers } from './agentChatIpcHandlers';
import { registerLocalChatRuntimeSetup } from './localChatRuntimeSetup';
import { createAgentChatModel } from './agentChatModel';
import { AgentChatSessionManager } from './agentChatSession';
import { AgentTaskPlanner } from './agentTaskPlanner';
import { localProcesses } from './localProcesses';
import { AGENT_CHAT_SPEND_TOOL_NAMES, agentChatMutatingToolNames, createAgentChatTools } from './agentChatTools';
import { ChatGptCodexAdapter } from './chatGptCodexAdapter';
import { ChatGptOAuthService } from './chatGptOAuthService';
import { CredentialStore } from './credentialStore';
import { createJevService, registerJevCredentialIpc } from './jevCredentialService';
import { claudeFootageModel, isClaudeCodeModel } from './claudeFootageModel';
import { ClipNotesService, registerClipNotesIpc } from './clipNotes';
import { computerIsBusy } from './computerLoad';
import { FootageSharingStore, registerFootageSharingIpc } from './footageSharing';
import { invokeLocalChat } from './localCliChat';
import { JevConfigStore } from './jevConfigStore';
import { registerJevConfigIpc } from './jevConfigIpc';
import { LlmExecutionAdapter } from './llmAdapter';
import { LlmPromptRouter } from './llmPromptRouter';
import { getOpenVideoMcpDefinition, OpenVideoMcpServer } from './openVideoMcpServer';
import { registerChatGptOAuthIpcHandlers } from './registerChatGptOAuthIpcHandlers';
import { registerLlmPromptIpcHandler } from './registerLlmPromptIpcHandler';
import { registerTranscriptionIpcHandlers } from './transcriptionIpcHandlers';
import { TranscriptionService } from './transcriptionService';
import { ShortsService } from './shortsService';
import { createShortsCandidateProvider } from './shortsCandidateProvider';
import { FootageIndexer, measureActivity, type FootageModel } from './footageIndex';
import { findCueClips, VisualCueError } from './visualCueFinder';
import { extractVideoSection } from './videoSection';
import { readColourFrames, readFacePicture } from './colourFrames';
import { openFacePool } from './facePool';
import faceWorkerPath from './faceWorker?modulePath';
import { PeopleRemovalError, PeopleRemovalService } from './peopleRemovalService';
import { parsePeopleApplyInput, parsePeopleProjectInput, type PeopleApplied } from '../shared/peopleRemoval';
import { ReelService } from './reelService';
import { createReelTools, REEL_CREATE_TOOL, reelNextStep } from './reelAgentTools';
import { extractContactSheet, extractVideoFrames, tileFrames } from './videoFrameAnalysis';
import { renderEditedFrames } from './editedFrameRenderer';
import { ReelPreviewService, renderSmallVideo } from './reelPreview';
import { ReelReviewError, ReelReviewService } from './reelReviewService';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { selectGpuH264Encoder } from './ffmpegHardwareEncoding';
import { discoverOllama, discoveredOllamaModel, isLocalOllamaEditModel } from './ollamaDiscovery';
import { measureExportedFile } from './exportMeasurement';
import { detectVideoSceneCuts } from './videoSceneDetection';
import { ReaProcessError } from './reaVideoAnalysisProcess';

try {
  // Node loads the developer's local .env without bundling its secrets into
  // renderer code. Packaged installs normally have no such file and simply use
  // environment variables supplied by their launcher.
  if (!app.isPackaged) process.loadEnvFile(join(process.cwd(), '.env'));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
    console.warn('[OpenScene] Local .env could not be loaded:', error instanceof Error ? error.message : 'unknown error');
  }
}

registerTimelineAssetScheme();

// Before any store below resolves its folder.
const developmentUserData = developmentUserDataPath({
  packaged: app.isPackaged, appData: app.getPath('appData'), appName: app.getName(), userData: app.getPath('userData')
});
if (developmentUserData) app.setPath('userData', developmentUserData);

const sourceCatalog = new SourceCatalog();
const recordingStore = new RecordingFileStore(resolveRecordingsDirectory());
const projectLocations = new ProjectLocationRegistry(join(app.getPath('userData'), 'project-locations.json'));
const projectStore: ProjectStore = new ProjectStore(join(app.getPath('userData'), 'projects'), projectLocations, directory => exportFolder.keepExports(directory));
const appExports = join(app.getPath('userData'), 'exports');
const exportFolder = new ExportFolder({ directory: app.getPath('userData'), appExports, projects: projectStore });
const editMarks = new EditMarks({ directory: app.getPath('userData'), pastExports: async () => pastExports([appExports, ...await exportFolder.usedDirectories()]) });
const editPictures = new EditPictures({
  directory: join(app.getPath('userData'), 'edit-pictures'), open: projectId => projectStore.open(projectId),
  render: async (project, timeMs) => renderEditedFrames({ project, projectDirectory: await projectStore.resolveDirectory(project.id), timestampsMs: [timeMs] }),
  shrink: jpeg => nativeImage.createFromBuffer(jpeg).resize({ height: 160, quality: 'good' }).toJPEG(80)
});
const assetLibraryStore = new AssetLibraryStore(join(app.getPath('userData'), 'projects'), projectStore);
const reaAnalysis = new ReaVideoAnalysisService(async ({ projectId, assetId }) => {
  const asset = await projectStore.getAsset(projectId, assetId);
  const source = await assetLibraryStore.getPlaybackSource(projectId, assetId);
  if (!asset || !source) throw new Error('Imported source unavailable.');
  return { kind: asset.kind, path: source.filePath };
});
const audioDetachService = new AudioDetachService({ projects: projectStore, assets: assetLibraryStore });
const exportJobStore = new ExportJobStore();
const credentialStore = new CredentialStore(app.getPath('userData'));
// No user preference can enable this gate. Provider calls require a separate reviewed decision.
const generationExecutionAllowed = () => REA_GENERATION_POLICY.paidExecutionAllowed;
const reaVideoAdapter = new MinimaxVideoAdapter(new MinimaxPaygVideoTransport(generationExecutionAllowed,
  () => credentialStore.getCredentialValue(REA_VIDEO_CREDENTIAL_SLOT)), generationExecutionAllowed);
const reaGenerationJobs = new ReaGenerationJobStore(join(app.getPath('userData'), 'rea-generation'), reaVideoAdapter);
const generationFfmpeg = async () => { const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE'); return ffmpeg.executablePath; };
const generationSourceIdentity = async (plan: ReaGenerationPlan) => captureGenerationSourceIdentity(assetLibraryStore, await generationFfmpeg(), plan);
const reaGenerationSubmission = new ReaGenerationSubmission(generationExecutionAllowed, reaGenerationJobs, generationSourceIdentity, async plan => {
  if (!plan.referenceImage) return undefined;
  return (await resolveGenerationReference(assetLibraryStore, join(app.getPath('userData'), 'rea-generation-images'), await generationFfmpeg(), plan.projectId, plan.referenceImage.assetId)).bytes;
});
const reaGenerationResults = new ReaGenerationResultService(join(app.getPath('userData'), 'rea-generation-results'), async () => {
  const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE'); return ffmpeg.executablePath;
}, assetLibraryStore);
const reaGenerationObserver = new ReaGenerationRunner(reaGenerationJobs, reaVideoAdapter, reaGenerationResults, generationExecutionAllowed);
const reaGeneration = new ReaGenerationService(credentialStore, reaGenerationJobs, async (projectId, assetId) => {
  const asset = await projectStore.getAsset(projectId, assetId);
  return asset?.kind === 'video' && await assetLibraryStore.getPlaybackSource(projectId, assetId) !== null;
}, reaGenerationResults, async (projectId, trackId) => Boolean((await projectStore.open(projectId))?.timeline.tracks.some(t => t.id === trackId && t.kind === 'video')), async (projectId, assetId) => {
  const ffmpeg = await discoverFfmpeg(); if (ffmpeg.kind === 'unavailable') throw new Error('FFMPEG_UNAVAILABLE');
  return (await resolveGenerationReference(assetLibraryStore, join(app.getPath('userData'), 'rea-generation-images'), ffmpeg.executablePath, projectId, assetId)).reference;
}, reaGenerationSubmission, generationSourceIdentity, reaGenerationObserver);
const jevService = createJevService({ store: credentialStore });
const jevConfigStore = new JevConfigStore(app.getPath('userData'));
const subjectTracking = new SubjectTrackingSetting(app.getPath('userData'));
const finishedSound = new FinishedSoundService(join(app.getPath('userData'), 'finished-sound'), projectId => projectStore.open(projectId),
  new EditPerception(projectId => projectStore.resolveDirectory(projectId)));
const reelPreviews = new ReelPreviewService(join(app.getPath('userData'), 'reel-previews'), projectId => projectStore.open(projectId),
  async (project, outputPath, signal) => renderSmallVideo(project, await projectStore.resolveDirectory(project.id), outputPath, signal));
const footageSharing = new FootageSharingStore(app.getPath('userData'));
let jevCredentialWindow: BrowserWindow | null = null;
const updaterController = setupUpdater();
const updaterPromptIo = {
  showMessageBox: (input: Parameters<typeof dialog.showMessageBox>[0]) => dialog.showMessageBox(input),
  openExternal: (url: string) => shell.openExternal(url)
};
const chatGptOAuthService = new ChatGptOAuthService(app.getPath('userData'));
const llmExecutionAdapter = new LlmExecutionAdapter(credentialStore);
const llmPromptRouter = new LlmPromptRouter({
  apiKeyAdapter: llmExecutionAdapter,
  chatGptAdapter: new ChatGptCodexAdapter({ oauthService: chatGptOAuthService })
});
const timelineIpcService = new TimelineIpcService({
  projects: projectStore,
  readSoundPeaks: async filePath => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
    return readSoundPeaks({ ffmpegPath: ffmpeg.executablePath, filePath, peaksPerSecond: PEAKS_PER_SECOND });
  },
  onAssetsImported: (projectId, assets) => clipNotes.add(projectId, assets),
  marks: editMarks,
  pictures: editPictures,
  onProjectsDeleted: async ids => { await editMarks.forget(ids).catch(error => console.warn('[OpenScene] The marks of a deleted edit could not be deleted:', error)); await editPictures.forget(ids).catch(error => console.warn('[OpenScene] The picture of a deleted edit could not be deleted:', error)); for (const id of ids) await clipNotes.forget(id).catch(error => console.warn('[OpenScene] The notes about a deleted project could not be deleted:', error)); for (const id of ids) await peopleRemoval.forget(id).catch(error => console.warn('[OpenScene] What was found about people could not be deleted:', error)); },
  assets: assetLibraryStore,
  selectMediaFiles: ({ acceptedKinds, extensions }) => dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: dialogFilters(acceptedKinds, extensions)
  }),
  selectProjectDirectory: () => dialog.showOpenDialog({
    title: 'Choose a project folder',
    properties: ['openDirectory', 'createDirectory']
  })
});
const transcriptionService = new TranscriptionService({
  resolveRuntime: async () => {
    const installed = await resolveWhisperCppRuntime({ workingDirectory: app.getPath('userData') });
    return installed.status.ready ? installed : resolveWhisperCppRuntime();
  },
  getAsset: (projectId, assetId) => projectStore.getAsset(projectId, assetId),
  openAsset: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId)
});
const resultAssetImportService = new ResultAssetImportService({
  assets: assetLibraryStore,
  resolveRecordingSource: (sessionId) => {
    const result = recordingStore.getResult(sessionId);
    return result === null
      ? null
      : { sourcePath: result.outputPath, displayName: result.fileName, kind: 'video', mimeType: 'video/webm' };
  }
});
const exportIpcService = new ExportIpcService({
  selectGpuEncoder: selectGpuH264Encoder,
  projects: projectStore,
  assets: assetLibraryStore,
  jobs: exportJobStore,
  exportsRoot: appExports,
  folder: exportFolder,
  onExported: (projectId, at) => { void editMarks.markExported(projectId, at).then(notifyProjectsChanged, error => console.warn('[OpenScene] An edit could not be marked as exported:', error)); },
  openPath: (path) => shell.openPath(path),
  revealPath: (path) => shell.showItemInFolder(path)
});

const publishingService = createPublishingService(credentialStore, exportIpcService, url => shell.openExternal(url), async name => {
  const options = { defaultPath: name, filters: [{ name: 'MP4 video', extensions: ['mp4'] }] };
  const result = reaAnalysisWindow && !reaAnalysisWindow.isDestroyed()
    ? await dialog.showSaveDialog(reaAnalysisWindow, options) : await dialog.showSaveDialog(options);
  return result.canceled ? undefined : result.filePath;
});
const musicFolder = new MusicFolder({ directory: app.getPath('userData'), ffmpegPath: async () => { const ffmpeg = await discoverFfmpeg(); return ffmpeg.kind === 'unavailable' ? null : ffmpeg.executablePath; } });
const instagramSounds = createInstagramSoundService({ own: musicFolder, account: publishingService.instagramAccount, historyFile: join(app.getPath('userData'), 'instagram-sounds.json'), openPage: url => shell.openExternal(url) });

function notifyProjectsChanged(): void {
  for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send(IPC_CHANNELS.projectsChanged);
}

function notifyProjectTimelineChanged(projectId: string): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.webContents.isDestroyed()) window.webContents.send(IPC_CHANNELS.projectTimelineChanged, { projectId });
  }
}

const googleFlowCli = new GoogleFlowCliService(join(app.getPath('userData'), 'google-flow-settings.json'));
const productionAssets = createProductionAssetService(projectStore, assetLibraryStore,
  join(__dirname, process.env.ELECTRON_RENDERER_URL ? '../../public/shot-references' : '../renderer/shot-references'),
  () => credentialStore.getCredentialValue('geminiApiKey'), googleFlowCli);
const speechGeneration = new SpeechGenerationService(join(app.getPath('userData'), 'speech-previews'), projectStore, assetLibraryStore, credentialStore, (projectId, asset) => {
  for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send(SPEECH_SAVED_CHANNEL, { projectId, asset });
});
const videoGeneration = new VideoGenerationService(credentialStore, assetLibraryStore, undefined, undefined, googleFlowCli);
const comfyShots = new ComfyShotService(projectStore, assetLibraryStore, async () => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new Error('Install FFmpeg and FFprobe in Settings to import a generated shot.');
  return ffmpeg.executablePath;
}, notifyProjectTimelineChanged, undefined, undefined, videoGeneration);

async function measureVideoSource(projectId: string, assetId: string) {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new Error('Source inspection requires configured FFmpeg and FFprobe.');
  const source = await assetLibraryStore.openPlaybackSource(projectId, assetId);
  if (!source) throw new Error('The local source is unavailable.');
  try {
    const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath: source.filePath });
    if (!measured) throw new Error('Source inspection requires FFprobe beside FFmpeg.');
    return { durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx, hasSoundTrack: measured.hasSoundTrack };
  } finally { await source.file.close(); }
}

const reelService = new ReelService({
  directory: join(app.getPath('userData'), 'reel-plans'), projects: projectStore, measure: measureVideoSource, onChildSaved: notifyProjectTimelineChanged,
  openAsset: (projectId, assetId) => assetLibraryStore.openPlaybackSource(projectId, assetId),
  indexer: new FootageIndexer({
    directory: join(app.getPath('userData'), 'footage-index'), extractFrames: extractVideoFrames,
    projectExists: async projectId => (await projectStore.open(projectId).catch(() => undefined)) !== null,
    ffmpegPath: async () => {
      const ffmpeg = await discoverFfmpeg();
      if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
      return ffmpeg.executablePath;
    },
    transcribe: async (source, signal) => {
      if (!(await transcriptionService.runtimeStatus()).ready) return 'unavailable';
      const started = await transcriptionService.start({ projectId: source.projectId, assetId: source.assetId, language: 'auto' });
      if (!started.ok) return 'unavailable';
      while (!transcriptionService.isSettled(started.value.id)) {
        if (signal.aborted) transcriptionService.cancel(started.value.id);
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      const job = transcriptionService.get(started.value.id);
      if (job?.errorCode === 'no_spoken_segments' || job?.errorCode === 'no_audio_track') return [];
      return job?.status === 'completed' && job.draft ? job.draft.cues : 'unavailable';
    }
  })
});

const templateReels = new TemplateReelService({
  arrange: createReelArranger({ wordsAllowed: () => footageSharing.songWordsAllowed, words: async (projectId, song, signal) => {
    const heard = await transcriptionService.transcribeWords({ projectId, assetId: song.assetId, startMs: 0, endMs: Math.min(song.songMs, 180_000), language: 'auto', signal });
    return heard.success ? heard.cues.map(cue => ({ atMs: cue.startMs, text: cue.text })) : null;
  } }),
  songTempo: async (id, signal) => {
    const ffmpeg = await discoverFfmpeg();
    return ffmpeg.kind === 'unavailable' ? null : instagramSongTempo(instagramSounds.preview, id, ffmpeg.executablePath, signal);
  },
  directory: join(app.getPath('userData'), 'reel-plans'), cacheDirectory: join(app.getPath('userData'), 'footage-index'), projects: projectStore, onChildSaved: notifyProjectTimelineChanged,
  openAsset: (projectId, assetId) => assetLibraryStore.openPlaybackSource(projectId, assetId), readFrames: readMotionFrames, readFlicker, readSound: async (ffmpegPath, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal }))?.full ?? null,
  readFrameRate: async (ffmpegPath, filePath) => (await measureExportedFile({ ffmpegPath, filePath }))?.frameRate ?? null,
  readVoice: async (ffmpegPath, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal, band: VOICE_BAND }))?.full ?? null, readSharpness, extractFrames: extractVideoFrames, extractSheet: extractContactSheet,
  ffmpegPath: async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new TemplateReelError('Set up FFmpeg in Settings first.');
    return ffmpeg.executablePath;
  }
});

const peopleRemoval = new PeopleRemovalService({
  directory: join(app.getPath('userData'), 'people'), projects: projectStore, openAsset: (projectId, assetId) => assetLibraryStore.openPlaybackSource(projectId, assetId),
  openPool: () => openFacePool(faceWorkerPath, app.isPackaged ? join(process.resourcesPath, 'face-models') : join(app.getAppPath(), 'resources', 'face-models')),
  readFrames: readColourFrames, readPicture: readFacePicture,
  ffmpegPath: async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new PeopleRemovalError('Set up FFmpeg in Settings first.');
    return ffmpeg.executablePath;
  }
});

const reelReviews = new ReelReviewService({
  open: projectId => projectStore.open(projectId), directory: projectId => projectStore.resolveDirectory(projectId), renderFrames: renderEditedFrames, tile: tileFrames,
  ffmpegPath: async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new ReelReviewError('Set up FFmpeg in Settings first.');
    return ffmpeg.executablePath;
  }
});

/** The chosen model when it may look at footage: one on this computer, or Claude once the user has allowed that. */
function templateFootageModel(selection: { modelId: string; ollamaBaseUrl?: string | undefined; openAiAuthMode?: unknown }): FootageModel | string {
  return isClaudeCodeModel(selection.modelId) ? claudeFootageModel(selection.modelId, () => footageSharing.claudeAllowed, invokeLocalChat) : localFootageModel(selection);
}

/** A model on this computer that can see footage. A string says what to change. */
function localFootageModel({ modelId, ollamaBaseUrl, openAiAuthMode }: { modelId: string; ollamaBaseUrl?: string | undefined; openAiAuthMode?: unknown }): FootageModel | string {
  if (!isLocalOllamaEditModel(modelId, ollamaBaseUrl, openAiAuthMode)) return 'Watching whole recordings needs a local Ollama model. Choose one in the model menu; your footage stays on this computer.';
  const discovered = discoveredOllamaModel(modelId, ollamaBaseUrl);
  if (!discovered?.vision) return 'This model cannot see video frames. Choose a local model with vision, such as qwen3.5.';
  return { identity: `${discovered.name}@${discovered.digest ?? 'unknown'}`,
    handle: createAgentChatModel([], credentialStore, null)({ modelId, ollamaBaseUrl, openAiAuthMode: undefined, reasoningEffort: undefined }) };
}

const clipNotes = new ClipNotesService({
  directory: join(app.getPath('userData'), 'footage-index'), settingsPath: join(app.getPath('userData'), 'clip-notes.json'),
  openProject: projectId => projectStore.open(projectId), openAsset: (projectId, assetId) => assetLibraryStore.openPlaybackSource(projectId, assetId),
  measure: measureVideoSource, sheet: extractContactSheet, activity: measureActivity, isBusy: computerIsBusy,
  listen: async (projectId, assetId, endMs, signal) => {
    const heard = await transcriptionService.transcribeWords({ projectId, assetId, startMs: 0, endMs, language: 'auto', signal });
    return heard.success ? heard.cues : [];
  },
  ffmpegPath: async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
    return ffmpeg.executablePath;
  },
  resolveModel: async ({ modelId, ollamaBaseUrl }) => {
    if ((await discoverFfmpeg()).kind === 'unavailable') return 'Set up FFmpeg in Settings to look at the footage.';
    if (isClaudeCodeModel(modelId)) return claudeFootageModel(modelId, () => footageSharing.claudeAllowed, invokeLocalChat);
    // Nobody may have connected Ollama since the app started.
    const found = await discoverOllama({ baseUrl: ollamaBaseUrl });
    return found.ok ? localFootageModel({ modelId, ollamaBaseUrl }) : 'Ollama did not answer. Start it, then try again, or choose another model for clip notes in Settings.';
  }
});

const shortsService = new ShortsService({
  projects: projectStore, assets: assetLibraryStore, exports: exportIpcService, transcription: transcriptionService,
  onChildSaved: notifyProjectTimelineChanged,
  jobsDirectory: join(app.getPath('userData'), 'shorts-jobs'),
  providerFor: input => createShortsCandidateProvider(createAgentChatModel([], credentialStore, chatGptOAuthService)({
    modelId: input.modelId, openAiAuthMode: input.openAiAuthMode, ollamaBaseUrl: input.ollamaBaseUrl, reasoningEffort: input.reasoningEffort
  }), { localOllamaDirectJson: isLocalOllamaEditModel(input.modelId, input.ollamaBaseUrl, input.openAiAuthMode) }),
  measureSource: measureVideoSource,
  findCueClips: async (input, measured, signal, onProgress) => {
    // Claude is the one exception to looking at footage on this computer only, and only once the user has said so.
    const model = isClaudeCodeModel(input.modelId) ? claudeFootageModel(input.modelId, () => footageSharing.claudeAllowed, invokeLocalChat) : localFootageModel(input);
    if (typeof model === 'string') throw new VisualCueError(model);
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new VisualCueError('Set up FFmpeg in Settings to look at the footage.');
    const source = await assetLibraryStore.openPlaybackSource(input.projectId, input.assetId);
    if (!source) throw new VisualCueError('The video is no longer available. Import it again.');
    try {
      return await findCueClips({ filePath: source.filePath, ...measured, leftOut: input.leftOut, cue: input.visualCue, wholePicture: input.wholePicture, requestedCount: input.requestedCount, minDurationMs: input.minDurationMs, maxDurationMs: input.maxDurationMs },
        { ffmpegPath: ffmpeg.executablePath, model, extractFrames: extractVideoFrames, measureActivity }, signal, onProgress);
    } finally { await source.file.close(); }
  },
  extractSection: async (filePath, section, signal) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new Error('Set up FFmpeg in Settings to create clips.');
    return extractVideoSection(ffmpeg.executablePath, filePath, section, signal);
  },
  detectSceneCuts: async (projectId, assetId, durationMs, signal) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new ReaProcessError('runtime-unavailable');
    const source = await assetLibraryStore.openPlaybackSource(projectId, assetId);
    if (!source) throw new ReaProcessError('invalid-media');
    try {
      return await detectVideoSceneCuts(ffmpeg.executablePath, source.filePath, durationMs, signal);
    } finally {
      await source.file.close();
    }
  }
});

function resolveRecordingsDirectory(): string {
  const override = process.env.VIDEO_TOOL_RECORDINGS_DIR;
  if (typeof override === 'string' && override.trim().length > 0) {
    return override;
  }

  return join(app.getPath('userData'), 'recordings');
}

function dialogFilters(acceptedKinds: readonly MediaKind[] | undefined, extensions: readonly string[]): Electron.FileFilter[] {
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'image') {
    return [{ name: 'Images', extensions: [...extensions] }];
  }
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'audio') {
    return [{ name: 'Audio', extensions: [...extensions] }];
  }
  if (acceptedKinds?.length === 1 && acceptedKinds[0] === 'video') {
    return [{ name: 'Video', extensions: [...extensions] }];
  }
  return [{ name: 'Media', extensions: [...extensions] }];
}

function getScreenPermissionStatus(): string {
  if (process.platform !== 'darwin') {
    return 'not-required-by-platform';
  }

  return systemPreferences.getMediaAccessStatus('screen');
}

/**
 * Application identity set in code rather than inferred from package metadata.
 * macOS reads the application-menu title from the running bundle, so a dev run
 * still shows Electron; this is what a packaged build and the About panel use.
 */
const APP_NAME = 'OpenScene';
let reaAnalysisWindow: BrowserWindow | null = null;
let activeAgentChatSessions: AgentChatSessionManager | null = null;
/** Window icon for platforms that take one; macOS uses the bundle icon. */
function appIconPath(): string | undefined {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(__dirname, '../../resources/icon.png');
  return existsSync(iconPath) ? iconPath : undefined;
}

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    title: APP_NAME,
    ...(appIconPath() === undefined ? {} : { icon: appIconPath() as string }),
    backgroundColor: '#10100f',
    show: false,
    // Keep platform caption controls and let the renderer draw the title bar around them.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: windowControlsOverlay(nativeTheme.shouldUseDarkColors ? 'dark' : 'light') }),
    webPreferences: {
      preload: resolvePreloadScriptPath(__dirname),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });
  reaAnalysisWindow = mainWindow;
  mainWindow.once('closed', () => { if (reaAnalysisWindow === mainWindow) reaAnalysisWindow = null; });
  mainWindow.once('ready-to-show', () => {
    jevCredentialWindow = mainWindow;
    mainWindow.once('closed', () => {
      if (jevCredentialWindow === mainWindow) jevCredentialWindow = null;
    });
    mainWindow.show();
  });

  mainWindow.on('restore', () => {
    mainWindow.webContents.invalidate();
  });

  // Keep native accelerators registered while the renderer draws the window menu.
  if (process.platform !== 'darwin') mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level !== 'warning' && details.level !== 'error') return;
    const log = details.level === 'error' ? console.error : console.warn;
    log(`[OpenScene][Renderer] console.${details.level} ${JSON.stringify({
      message: details.message,
      source: details.sourceId,
      line: details.lineNumber
    })}`);
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`[OpenScene][Renderer] preload.failed ${JSON.stringify({ preloadPath, error: error.message })}`);
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    console.error(`[OpenScene][Renderer] load.failed ${JSON.stringify({ errorCode, errorDescription, url: validatedURL })}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[OpenScene][Renderer] process.gone ${JSON.stringify({ reason: details.reason, exitCode: details.exitCode })}`);
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (typeof devServerUrl === 'string' && devServerUrl.length > 0) {
    void mainWindow.loadURL(devServerUrl);
    return;
  }

  void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
}

async function listWindowSources(): Promise<CaptureSource[]> {
  const electronSources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 360, height: 220 },
    fetchWindowIcons: true
  });

  const rawSources: RawCaptureSource[] = electronSources.map((source) => {
    const rawSource: RawCaptureSource = {
      id: source.id,
      name: source.name,
      thumbnailDataUrl: source.thumbnail.toDataURL()
    };

    if (typeof source.display_id === 'string' && source.display_id.length > 0) {
      rawSource.displayId = source.display_id;
    }

    return rawSource;
  });

  return sourceCatalog.refresh(rawSources);
}

async function isSourceStillAvailable(sourceId: string): Promise<boolean> {
  const electronSources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1, height: 1 } });
  return electronSources.some((source) => source.id === sourceId);
}

function installDisplayMediaHandler(): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    void (async () => {
      if (!request.videoRequested || request.audioRequested) {
        callback({});
        return;
      }

      const selectedSource = sourceCatalog.getSelected();
      if (selectedSource === null) {
        callback({});
        return;
      }

      const electronSources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1, height: 1 } });
      const matchingSource = electronSources.find((source) => source.id === selectedSource.id);
      if (matchingSource === undefined) {
        sourceCatalog.clearSelected();
        callback({});
        return;
      }

      callback({ video: matchingSource });
    })().catch((error: unknown) => {
      console.error('Display media request failed:', error);
      callback({});
    });
  });
}

async function installIpcHandlers(): Promise<void> {
  ipcMain.handle(IPC_CHANNELS.getTitleFontData, (_event, input: unknown) => readTitleFontData(input));
  const followSubject = createSubjectFollower(projectStore, () => subjectTracking.mode);
  ipcMain.handle(IPC_CHANNELS.getSubjectTracking, () => ({ ok: true, value: subjectTracking.mode }));
  ipcMain.handle(IPC_CHANNELS.setSubjectTracking, (_event, mode: unknown) => subjectTracking.set(mode));
  ipcMain.handle(IPC_CHANNELS.followSubject, (_event, input: unknown) => followSubject(input));
  ipcMain.handle(IPC_CHANNELS.prepareFinishedSound, (_event, input: unknown) => finishedSound.prepare(input));
  ipcMain.handle(IPC_CHANNELS.listTitleFonts, () => ({ ok: true, value: customTitleFonts.list() }));
  ipcMain.handle(IPC_CHANNELS.addTitleFont, async () => {
    const chosen = await dialog.showOpenDialog({ title: 'Add a font', properties: ['openFile'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }] });
    return chosen.canceled || !chosen.filePaths[0] ? { ok: true, value: null } : customTitleFonts.add(chosen.filePaths[0]);
  });
  registerCaptureIpcHandlers({
    ipcMain,
    shell,
    sourceCatalog,
    recordingStore,
    getSettings: (): AppSettings => ({
      recordingsPath: recordingStore.directory,
      screenPermission: getScreenPermissionStatus(),
      platform: process.platform
    }),
    listWindowSources,
    isSourceStillAvailable
  });
  registerTimelineIpcHandlers(ipcMain, timelineIpcService);
  registerAudioDetachIpcHandler(ipcMain, audioDetachService);
  registerTranscriptionIpcHandlers(ipcMain, transcriptionService);
  registerLocalRuntimeInstaller(ipcMain, app.isPackaged ? process.resourcesPath : app.getAppPath(),
    app.getPath('userData'), () => transcriptionService.runtimeStatus());
  registerResultAssetImportHandlers(ipcMain, resultAssetImportService);
  registerUpdaterIpcHandlers(ipcMain, {
    controller: updaterController,
    currentVersion: app.getVersion(),
    listWindows: () => BrowserWindow.getAllWindows()
  });
  registerExportIpcHandlers(ipcMain, exportIpcService);
  const isWorkspaceSender = (event: Electron.IpcMainInvokeEvent): boolean => reaAnalysisWindow !== null
    && !reaAnalysisWindow.isDestroyed() && event.sender === reaAnalysisWindow.webContents && event.senderFrame === event.sender.mainFrame;
  ipcMain.handle(PUBLISH_CHANNELS.accounts, event => isWorkspaceSender(event) ? publishingService.accounts() : fail('PERMISSION_DENIED', 'Untrusted publishing request.'));
  for (const action of ['connect', 'disconnect', 'upload', 'saveFile'] as const) {
    ipcMain.handle(PUBLISH_CHANNELS[action], (event, payload: unknown) => isWorkspaceSender(event)
      ? publishingService[action](payload) : fail('PERMISSION_DENIED', 'Untrusted publishing request.'));
  }
  for (const action of ['list', 'preview', 'open'] as const) {
    ipcMain.handle(INSTAGRAM_SOUND_CHANNELS[action], (event, payload: unknown) => isWorkspaceSender(event)
      ? instagramSounds[action](payload) : fail('PERMISSION_DENIED', 'Untrusted publishing request.'));
  }
  instagramSounds.startDailyChecks();
  for (const action of ['get', 'choose', 'reset'] as const) {
    ipcMain.handle(EXPORT_FOLDER_CHANNELS[action], async event => {
      if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted export folder request.');
      try {
        if (action === 'choose' && reaAnalysisWindow) {
          const chosen = await dialog.showOpenDialog(reaAnalysisWindow, { title: 'Choose where to save exported videos', defaultPath: app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] });
          if (!chosen.canceled && chosen.filePaths[0]) await exportFolder.choose(chosen.filePaths[0]);
        } else if (action === 'reset') await exportFolder.reset();
        return ok(await exportFolder.status());
      } catch (error) { return fail('UNKNOWN_ERROR', error instanceof ExportFolderError ? error.message : 'The export folder could not be changed. Try again.'); }
    });
  }
  for (const action of ['get', 'choose', 'refresh', 'forget'] as const) {
    ipcMain.handle(MUSIC_FOLDER_CHANNELS[action], async event => {
      if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted music folder request.');
      try {
        if (action === 'choose' && reaAnalysisWindow) {
          const chosen = await dialog.showOpenDialog(reaAnalysisWindow, { title: 'Choose the folder with your songs', defaultPath: app.getPath('music'), properties: ['openDirectory'] });
          if (!chosen.canceled && chosen.filePaths[0]) await musicFolder.choose(chosen.filePaths[0]);
        } else if (action === 'refresh') void musicFolder.refresh();
        else if (action === 'forget') await musicFolder.forget();
        return ok(musicFolder.status());
      } catch { return fail('UNKNOWN_ERROR', 'The music folder could not be used. Choose another one.'); }
    });
  }
  ipcMain.handle(MUSIC_FOLDER_CHANNELS.songs, event => isWorkspaceSender(event) ? ok(musicFolder.list()) : fail('PERMISSION_DENIED', 'Untrusted music folder request.'));
  ipcMain.handle(MUSIC_FOLDER_CHANNELS.play, async (event, songId: unknown) => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted music folder request.');
    const sound = typeof songId === 'string' ? await musicFolder.playById(songId, AbortSignal.timeout(60_000)).catch(() => null) : null;
    return sound ? ok(sound) : fail('ASSET_NOT_FOUND', 'This song could not be read. Choose another one.');
  });
  ipcMain.handle(MUSIC_FOLDER_CHANNELS.use, (event, payload: unknown) => isWorkspaceSender(event)
    ? useMusicFolderSong({ folder: musicFolder, projects: projectStore, assets: assetLibraryStore }, payload) : fail('PERMISSION_DENIED', 'Untrusted music folder request.'));
  registerReaAnalysisIpc({ service: reaAnalysis, ipcMain, getOwnWindow: () => reaAnalysisWindow });
  registerReaGenerationIpc({ service: reaGeneration, ipcMain, getOwnWindow: () => reaAnalysisWindow });
  ipcMain.handle(PRODUCTION_ASSET_CHANNELS.importReference, (_event, payload: unknown) => productionAssets.importReference(payload));
  ipcMain.handle(PRODUCTION_ASSET_CHANNELS.generateImage, (event, payload: unknown) => {
    if (reaAnalysisWindow === null || reaAnalysisWindow.isDestroyed() ||
      event.sender !== reaAnalysisWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
      return fail('INVALID_INPUT', 'Open the OpenScene workspace to generate a reference image.');
    }
    return productionAssets.generateImage(payload);
  });
  for (const action of Object.keys(SPEECH_CHANNELS) as (keyof typeof SPEECH_CHANNELS)[]) {
    ipcMain.handle(SPEECH_CHANNELS[action], (event, payload: unknown) => isWorkspaceSender(event)
      ? action === 'connections' ? speechGeneration.connections() : speechGeneration[action](payload)
      : fail('PERMISSION_DENIED', 'Untrusted speech request.'));
  }
  ipcMain.handle(VIDEO_GENERATION_CHANNELS.providers, event => isWorkspaceSender(event)
    ? videoGeneration.connections() : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(VIDEO_GENERATION_CHANNELS.configure, (event, payload: unknown) => isWorkspaceSender(event)
    ? videoGeneration.configure(payload) : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.status, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.getStatus({ checkCredits: true })); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not check Google Flow status.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.install, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.install()); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not install gflow-cli.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.login, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try { return ok(await googleFlowCli.login()); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Google Flow sign-in did not complete.'); }
  });
  ipcMain.handle(GOOGLE_FLOW_CHANNELS.updateSettings, async (event, payload: unknown) => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try {
      await googleFlowCli.updateSettings(payload);
      return ok(await googleFlowCli.getStatus({ checkCredits: true }));
    } catch (error) {
      return fail('INVALID_INPUT', error instanceof Error ? error.message : 'Could not save Google Flow settings.');
    }
  });
  ipcMain.handle(IPC_CHANNELS.openGoogleFlowChrome, async event => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted Google Flow request.');
    try {
      await googleFlowCli.login();
      return ok(true);
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Google Flow Chrome sign-in could not be opened.');
    }
  });
  ipcMain.handle(COMFY_SHOT_CHANNELS.start, (event, payload: unknown) => isWorkspaceSender(event)
    ? comfyShots.start(payload) : fail('PERMISSION_DENIED', 'Untrusted generation request.'));
  ipcMain.handle(COMFY_SHOT_CHANNELS.get, (_event, payload: unknown) => comfyShots.get(payload));
  ipcMain.handle(COMFY_SHOT_CHANNELS.list, (_event, payload: unknown) => comfyShots.list(payload));
  ipcMain.handle(COMFY_SHOT_CHANNELS.openCozyClay, async () => {
    try {
      return ok({ url: await startCozyStudio(join(app.getPath('userData'), 'cozy-studio')) });
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'CozyClay could not start.');
    }
  });
  ipcMain.handle(COMFY_SHOT_CHANNELS.cancel, (_event, payload: unknown) => comfyShots.cancel(payload));
  ipcMain.handle(IPC_CHANNELS.reelTemplateStart, (_event, payload: unknown) => {
    const input = parseReelTemplateStart(payload);
    if (!input) return fail('INVALID_INPUT', 'Check the template, clips and words.');
    const model = input.modelId ? templateFootageModel({ modelId: input.modelId, ollamaBaseUrl: input.ollamaBaseUrl }) : null;
    return ok(templateReels.start(input, model));
  });
  ipcMain.handle(IPC_CHANNELS.reelTemplateGet, (_event, jobId: unknown) => {
    const job = typeof jobId === 'string' ? templateReels.get(jobId) : null;
    return job ? ok(job) : fail('JOB_NOT_FOUND', 'That reel is no longer being made.');
  });
  ipcMain.handle(IPC_CHANNELS.reelTemplateCancel, (_event, jobId: unknown) => ok({ accepted: typeof jobId === 'string' && templateReels.cancel(jobId) }));
  ipcMain.handle(IPC_CHANNELS.peopleScan, (_event, payload: unknown) => {
    const input = parsePeopleProjectInput(payload);
    return input ? ok(peopleRemoval.startScan(input)) : fail('INVALID_INPUT', 'Open a project first.');
  });
  ipcMain.handle(IPC_CHANNELS.peopleMemory, async (_event, payload: unknown) => {
    const input = parsePeopleProjectInput(payload);
    return input ? ok(await peopleRemoval.memory(input)) : fail('INVALID_INPUT', 'Open a project first.');
  });
  const marking = async (change: () => Promise<PeopleApplied>) => {
    try { return ok(await change()); } catch (error) {
      if (!(error instanceof PeopleRemovalError)) console.warn('[OpenScene] Marking footage failed:', error);
      return fail('INVALID_INPUT', error instanceof PeopleRemovalError ? error.message : 'The project could not be saved, so nothing was changed.');
    }
  };
  ipcMain.handle(IPC_CHANNELS.peopleApply, (_event, payload: unknown) => {
    const input = parsePeopleApplyInput(payload);
    return input ? marking(() => peopleRemoval.apply(input)) : fail('INVALID_INPUT', 'Choose at least one person.');
  });
  ipcMain.handle(IPC_CHANNELS.peopleClear, (_event, payload: unknown) => {
    const input = parsePeopleProjectInput(payload);
    return input ? marking(() => peopleRemoval.clear(input)) : fail('INVALID_INPUT', 'Open a project first.');
  });
  ipcMain.handle(IPC_CHANNELS.peopleGet, (_event, jobId: unknown) => {
    const job = typeof jobId === 'string' ? peopleRemoval.get(jobId) : null;
    return job ? ok(job) : fail('JOB_NOT_FOUND', 'That search is no longer running.');
  });
  ipcMain.handle(IPC_CHANNELS.peopleCancel, (_event, jobId: unknown) => ok({ accepted: typeof jobId === 'string' && peopleRemoval.cancel(jobId) }));
  ipcMain.handle(IPC_CHANNELS.reelPreview, (_event, projectId: unknown) => reelPreviews.prepare(projectId));
  ipcMain.handle(IPC_CHANNELS.reelReview, async (_event, payload: unknown) => {
    const input = parseReelReviewInput(payload);
    if (!input) return fail('INVALID_INPUT', 'Choose an edit and a model first.');
    const model = templateFootageModel({ modelId: input.modelId, ollamaBaseUrl: input.ollamaBaseUrl });
    if (typeof model === 'string') return fail('INVALID_INPUT', model);
    try { return ok(await reelReviews.review(input.projectId, model)); }
    catch (error) { return fail('UNKNOWN_ERROR', error instanceof ReelReviewError ? error.message : 'The review did not finish. Check that the model is running, then try again.'); }
  });
  ipcMain.handle(IPC_CHANNELS.shortsStart, (_event, payload: unknown) => shortsService.start(payload));
  ipcMain.handle(IPC_CHANNELS.ollamaDiscover, (_event, payload: unknown) => discoverOllama(payload));
  ipcMain.handle(IPC_CHANNELS.shortsGet, (_event, payload: unknown) => shortsService.get(payload));
  ipcMain.handle(IPC_CHANNELS.shortsList, (_event, payload: unknown) => shortsService.list(payload));
  ipcMain.handle(IPC_CHANNELS.shortsCancel, (_event, payload: unknown) => shortsService.cancel(payload));
  ipcMain.handle(IPC_CHANNELS.shortsMaterialize, (_event, payload: unknown) => shortsService.materialize(payload));
  ipcMain.handle(IPC_CHANNELS.shortsExport, (_event, payload: unknown) => shortsService.export(payload));
  ipcMain.handle(IPC_CHANNELS.getProviderUsage, async (event, payload: unknown) => {
    if (reaAnalysisWindow === null || reaAnalysisWindow.isDestroyed() || event.sender !== reaAnalysisWindow.webContents ||
      event.senderFrame !== reaAnalysisWindow.webContents.mainFrame) return fail('INVALID_INPUT', 'Untrusted usage request.');
    if (payload !== undefined) return fail('INVALID_INPUT', 'Usage reads do not accept a payload.');
    try {
      const connected = (await chatGptOAuthService.getStatus()).kind === 'connected';
      const [codex, cliUsage] = await Promise.all([connected ? readCodexQuota(chatGptOAuthService) : null, readLocalCliUsage()]);
      return ok({ codex, ...cliUsage, recentRequests: providerRequestUsage.snapshot() });
    } catch { return fail('UNKNOWN_ERROR', 'Provider usage is unavailable.'); }
  });
  registerChatGptOAuthIpcHandlers({
    service: {
      getStatus: () => chatGptOAuthService.getStatus(),
      startDeviceAuthorization: () => { providerRequestUsage.invalidate(); return chatGptOAuthService.startDeviceAuthorization(); },
      cancelAuthorization: () => chatGptOAuthService.cancelAuthorization(),
      logout: () => { providerRequestUsage.invalidate(); return chatGptOAuthService.logout(); }
    },
    openDeviceAuthorizationPage: (url) => shell.openExternal(url),
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });
  registerLlmPromptIpcHandler({
    router: llmPromptRouter,
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });

  registerJevCredentialIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, service: jevService });
  registerJevConfigIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, store: jevConfigStore });
  registerFootageSharingIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, store: {
    get claudeAllowed() { return footageSharing.claudeAllowed; },
    set: async allowed => { const saved = await footageSharing.set(allowed); clipNotes.retry(); return saved; },
    get songWordsAllowed() { return footageSharing.songWordsAllowed; }, setSongWords: allowed => footageSharing.setSongWords(allowed)
  } });
  registerClipNotesIpc({ ipcMain, getOwnWindow: () => jevCredentialWindow, service: clipNotes });

  ipcMain.handle(IPC_CHANNELS.getProviderCredentials, async () => {
    try {
      const status = await credentialStore.getCredentialStatus();
      delete status[REA_VIDEO_CREDENTIAL_SLOT];
      for (const key of Object.keys(status)) {
        if (key.startsWith(PUBLISH_CREDENTIAL_PREFIX) || key.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX)) delete status[key];
      }
      return ok(status);
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to retrieve credential status');
    }
  });

  ipcMain.handle(IPC_CHANNELS.setProviderCredential, async (_event, provider: any, apiKey: string) => {
    if (typeof provider !== 'string') return fail('INVALID_INPUT', 'Invalid credential provider.');
    if (provider.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use video generation connection operations.');
    if (provider.startsWith(PUBLISH_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use publishing account operations.');
    if (provider.startsWith('@accounts/')) return fail('PERMISSION_DENIED', 'Use provider account operations.');
    if (provider === REA_VIDEO_CREDENTIAL_SLOT) return fail('PERMISSION_DENIED', 'Use the dedicated video credential operation.');
    if (provider === 'typesafe-jev') return fail('PERMISSION_DENIED', 'Use the dedicated Jev credential operation.');
    try {
      providerRequestUsage.invalidate();
      await credentialStore.setCredential(provider, apiKey);
      return ok({ updated: true });
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to save credential');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerAccounts, async (_event, providerId: unknown, action: unknown) => {
    if (typeof providerId !== 'string' || !action || typeof action !== 'object' || !('kind' in action)) {
      return fail('INVALID_INPUT', 'Invalid provider account operation.');
    }
    const provider = getLlmProvider(providerId);
    if (action.kind !== 'list') providerRequestUsage.invalidate();
    try {
      if (providerId === 'chatgpt') {
        if (action.kind === 'select' && 'id' in action && typeof action.id === 'string') await chatGptOAuthService.selectAccount(action.id);
        else if (action.kind === 'remove' && 'id' in action && typeof action.id === 'string') await chatGptOAuthService.removeAccount(action.id);
        else if (action.kind !== 'list') return fail('INVALID_INPUT', 'Use device authorization to manage ChatGPT credentials.');
        return ok(await chatGptOAuthService.listAccounts());
      }
      if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown provider.');
      if (action.kind === 'add' && 'key' in action && typeof action.key === 'string' && action.key.trim()
        && action.key.length <= 16384 && 'label' in action && typeof action.label === 'string' && action.label.length <= 80) {
        await credentialStore.updateProviderAccounts(provider.credentialKey, { kind: 'add', key: action.key.trim(), label: action.label.trim() });
      } else if ((action.kind === 'select' || action.kind === 'remove') && 'id' in action && typeof action.id === 'string') {
        await credentialStore.updateProviderAccounts(provider.credentialKey, { kind: action.kind, id: action.id });
      } else if (action.kind !== 'list') {
        return fail('INVALID_INPUT', 'Invalid provider account operation.');
      }
      return ok(await credentialStore.listProviderAccounts(provider.credentialKey));
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not update provider accounts.');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerModels, async (_event, providerId: unknown) => {
    if (typeof providerId !== 'string') return fail('INVALID_INPUT', 'Invalid model provider.');
    const provider = getLlmProvider(providerId === 'chatgpt' ? 'openai' : providerId);
    if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown model provider.');
    try {
      if (providerId === 'chatgpt') {
        return ok(await discoverProviderModels(provider, '', await chatGptOAuthService.acquireCredentials()));
      }
      const key = await credentialStore.getCredentialValue(provider.credentialKey);
      if (!key) return fail('INVALID_INPUT', 'No active provider account.');
      return ok(await discoverProviderModels(provider, key));
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not load provider models.');
    }
  });

  const mcpServerInstance = new OpenVideoMcpServer();
  mcpServerInstance.setServices(projectStore, exportIpcService);
  mcpServerInstance.setGoogleFlowVideo(new GoogleFlowVideo(projectStore, assetLibraryStore, notifyProjectTimelineChanged, googleFlowCli));
  mcpServerInstance.setEditAssetOpener(async (projectId, assetId) =>
    (await assetLibraryStore.openPlaybackSource(projectId, assetId))?.file ?? null);
  mcpServerInstance.setTranscriptionService(transcriptionService);
  mcpServerInstance.publishing = publishingService;
  mcpServerInstance.instagramSounds = instagramSounds;
  mcpServerInstance.clipNotes = project => clipNotes.notesFor(project);
  mcpServerInstance.subjectTracking = () => subjectTracking.mode;
  mcpServerInstance.setShortsService(shortsService);
  // Agent tools write the project straight to disk; tell open editors to reload
  // so the change shows up on the timeline instead of being silently shadowed.
  mcpServerInstance.setProjectTimelineChangeNotifier(notifyProjectTimelineChanged);

  ipcMain.handle(IPC_CHANNELS.mcpGetTools, async () => {
    try {
      const definition = getOpenVideoMcpDefinition();
      return ok(definition);
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to inspect MCP tools');
    }
  });

  ipcMain.handle(IPC_CHANNELS.mcpExecuteTool, async (event, toolName: string, params: unknown) => {
    if (!isWorkspaceSender(event)) return fail('PERMISSION_DENIED', 'Untrusted editing tool request.');
    return executeRegisteredEditorTool(mcpServerInstance, toolName, params);
  });

  const extensionTools = registerAgentExtensions(ipcMain, join(app.getPath('userData'), 'agent-extensions.json'));
  const registerSubtitle = registerProjectSubtitleFiles(ipcMain, join(app.getPath('userData'), 'project-subtitles'),
    projectId => projectStore.resolveDirectory(projectId),
    async projectId => (await projectStore.open(projectId)) !== null,
    path => shell.showItemInFolder(path),
    projectId => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IPC_CHANNELS.projectSubtitlesChanged, projectId);
    },
    async () => {
      const result = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }] });
      return result.canceled ? undefined : result.filePaths[0];
    });
  const subtitleExport = createSubtitleExportTool(transcriptionService, registerSubtitle,
    createAgentChatModel([], credentialStore, chatGptOAuthService));
  const hyperframes = createHyperframesTool(comfyShots, projectStore);
  const reelTools = createReelTools(reelService, localFootageModel, templateReels, templateFootageModel);
  const cozyStudio = createCozyStudioTool(join(app.getPath('userData'), 'cozy-studio'));
  const agentChatTools = [...await createAgentChatTools(mcpServerInstance), ...extensionTools, ...createSpeechGenerationTools(speechGeneration, projectStore), subtitleExport, hyperframes, cozyStudio, ...reelTools];
  const agentChatGraphBundle = buildAgentChatGraph({
    tools: agentChatTools,
    // Derived from the tools that exist, so a tool added tomorrow asks for
    // approval by default rather than because someone remembered a list.
    mutatingToolNames: agentChatMutatingToolNames(agentChatTools),
    spendToolNames: AGENT_CHAT_SPEND_TOOL_NAMES,
    customTitleFonts: () => customTitleFonts.list(),
    subjectTracking: () => subjectTracking.mode,
    canEditRelatedProject: (activeId, targetId) => areSavedProjectVersionsRelated(projectStore, activeId, targetId),
    resolveProjectFamily: activeId => getSavedProjectFamily(projectStore, activeId),
    describeApproval: async (toolName, args) => toolName === REEL_CREATE_TOOL ? await templateReels.describe(args.projectId, args.planId) ?? reelService.describe(args.projectId, args.planId)
      : toolName === 'createProjectEdit' ? mcpServerInstance.describeKeptRanges(args) : null,
    nextStep: reelNextStep,
    projectEditCheck: mcpServerInstance,
    perCallApprovalToolNames: new Set([...EXTERNAL_MCP_TOOL_NAMES, subtitleExport.name, hyperframes.name, 'generateProjectSpeech', 'saveGeneratedProjectSpeech', 'saveProjectBrandStyle', GOOGLE_FLOW_VIDEO_TOOL, GOOGLE_FLOW_IMAGE_TOOL]),
    createModel: createAgentChatModel(agentChatTools, credentialStore, chatGptOAuthService, name => name === FOLLOW_SUBJECT_TOOL && subjectTracking.mode === 'off')
  });
  const agentChatSessions = new AgentChatSessionManager(agentChatGraphBundle, mcpServerInstance);
  activeAgentChatSessions = agentChatSessions;
  registerLocalChatRuntimeSetup(ipcMain, event => reaAnalysisWindow !== null && !reaAnalysisWindow.isDestroyed()
    && event.sender === reaAnalysisWindow.webContents && event.senderFrame === reaAnalysisWindow.webContents.mainFrame);
  registerAgentChatIpcHandlers(ipcMain, agentChatSessions, new AgentChatHistoryStore(projectStore), {
    cancelChannel: IPC_CHANNELS.agentChatCancel,
    planner: new AgentTaskPlanner(projectStore, createAgentChatModel([], credentialStore, chatGptOAuthService)),
    isTrustedSender: event => reaAnalysisWindow !== null && !reaAnalysisWindow.isDestroyed()
      && event.sender === reaAnalysisWindow.webContents && event.senderFrame === reaAnalysisWindow.webContents.mainFrame
  });
}

app.setName(APP_NAME);
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  copyright: 'Open source under the MIT License'
});

app.whenReady().then(async () => {
  await jevConfigStore.load();
  await footageSharing.load();
  void peopleRemoval.tidyOnce();
  await musicFolder.load();
  await subjectTracking.load();
  await customTitleFonts.load(join(app.getPath('userData'), 'title-fonts'));
  installApplicationMenu(() => {
    // The user asked, so an up-to-date or failed answer is reported here where
    // the startup path stays quiet about both.
    void promptForUpdate(updaterController, { reportNothingToDo: true, ...updaterPromptIo }).catch((error: unknown) => {
      console.error('Update check failed:', error);
    });
  });
  installDisplayMediaHandler();
  registerTimelineAssetProtocol({
    openAssetPlaybackSource: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId),
    openGeneratedSpeechSource: jobId => speechGeneration.openPreview(jobId),
    openFinishedSoundSource: id => finishedSound.open(id),
    openReelPreviewSource: id => reelPreviews.open(id)
  });
  await installIpcHandlers();
  createWindow();
  void clipNotes.load();

  // Checked after the window exists so the first result has somewhere to land,
  // and left unawaited so a slow or unreachable GitHub never delays startup.
  // Silent unless there is an update to act on: a launch that announces "up to
  // date" trains the user to dismiss the box that also carries the real one.
  void updaterController
    .start()
    // start() already checked; prompting from its result avoids a second
    // network round trip on every launch.
    .then((state) => promptForUpdateState(updaterController, state, { reportNothingToDo: false, ...updaterPromptIo }))
    .catch((error: unknown) => {
      console.error('Update check failed:', error);
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((error: unknown) => {
  console.error('Electron startup failed:', error);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let shutdownStarted = false;
let shutdownComplete = false;
app.on('before-quit', event => {
  productionAssets.shutdown();
  publishingService.shutdown();
  instagramSounds.shutdown();
  if (shutdownComplete) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  const cleanup = Promise.allSettled([
    activeAgentChatSessions?.shutdown(),
    speechGeneration.shutdown(),
    finishedSound.dispose(),
    reelPreviews.dispose(),
    comfyShots.shutdown(),
    Promise.resolve(templateReels.shutdown()),
    peopleRemoval.shutdown(),
    clipNotes.shutdown(),
    shortsService.shutdown(),
    exportIpcService.shutdown(),
    transcriptionService.shutdown(),
    audioDetachService.shutdown(),
    reaAnalysis.dispose(),
    reaGeneration.dispose(),
    localProcesses.shutdown()
  ]);
  const finish = (): void => {
    if (shutdownComplete) return;
    shutdownComplete = true;
    clearTimeout(timeout);
    app.quit();
  };
  const timeout = setTimeout(() => {
    console.warn('[OpenScene] Timed out while waiting for background work to settle.');
    finish();
  }, 10_000);
  void cleanup.then(finish);
});
