import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron';
import { join } from 'node:path';
import { createAiVideo } from '../features/ai-video/main';
import { createClipNotes } from '../features/clip-notes/main';
import { createMusic } from '../features/music/main';
import { createPeople } from '../features/people/main';
import { createPublishing } from '../features/publishing/main';
import { createReels } from '../features/reels/main';
import { createShorts } from '../features/shorts/main';
import { createVoice } from '../features/voice/main';
import { PEAKS_PER_SECOND } from '../shared/audioPeaks';
import { IPC_CHANNELS } from '../shared/ipc';
import type { MediaKind } from '../shared/timelineTypes';
import type { AgentChatSessionManager } from './agentChatSession';
import { startAgent } from './agentStartup';
import { copyOnThread } from './assetCopyThread';
import copyWorkerPath from './assetCopyWorker?modulePath';
import { broadcast, getWorkspaceWindow, notifyProjectsChanged, requireFfmpeg, type AppContext } from './appContext';
import { installApplicationMenu } from './applicationMenu';
import { AssetLibraryStore } from './assetLibraryStore';
import { readSoundPeaks } from './audioAnalysis';
import { registerAudioDetachIpcHandler } from './audioDetachIpcHandlers';
import { AudioDetachService } from './audioDetachService';
import { ChatGptCodexAdapter } from './chatGptCodexAdapter';
import { ChatGptOAuthService } from './chatGptOAuthService';
import { CredentialStore } from './credentialStore';
import { customTitleFonts } from './customTitleFonts';
import { developmentUserDataPath } from './developmentProfile';
import { renderEditedFrames } from './editedFrameRenderer';
import { EditMarks, pastExports } from './editMarks';
import { EditPerception } from './editPerception';
import { EditPictures } from './editPictures';
import { ExportFolder } from './exportFolder';
import { registerExportFolderIpc } from './exportFolderIpc';
import { registerExportIpcHandlers } from './exportIpcHandlers';
import { ExportIpcService } from './exportIpcService';
import { ExportJobStore } from './exportJobStore';
import { selectGpuH264Encoder } from './ffmpegHardwareEncoding';
import { FinishedSoundService } from './finishedSound';
import { createFootageModels } from './footageModels';
import { FootageSharingStore, registerFootageSharingIpc } from './footageSharing';
import { LlmExecutionAdapter } from './llmAdapter';
import { LlmPromptRouter } from './llmPromptRouter';
import { localProcesses } from './localProcesses';
import { registerLocalRuntimeInstaller } from './localRuntimeInstaller';
import { APP_NAME, createWindow } from './mainWindow';
import { discoverOllama } from './ollamaDiscovery';
import { ProjectLocationRegistry } from './projectLocations';
import { ProjectStore } from './projectStore';
import { registerProviderIpc } from './providerIpc';
import { registerLlmPromptIpcHandler } from './registerLlmPromptIpcHandler';
import { createSubjectFollower } from './subjectTracking';
import { SubjectTrackingSetting } from './subjectTrackingSetting';
import { registerTimelineAssetProtocol, registerTimelineAssetScheme } from './timelineAssetProtocol';
import { registerTimelineIpcHandlers } from './timelineIpcHandlers';
import { TimelineIpcService } from './timelineIpcService';
import { readTitleFontData } from './titleFontData';
import { registerTranscriptionIpcHandlers } from './transcriptionIpcHandlers';
import { TranscriptionService } from './transcriptionService';
import { setupUpdater } from './updater';
import { registerUpdaterIpcHandlers } from './updaterIpcHandlers';
import { promptForUpdate, promptForUpdateState } from './updaterPrompt';
import { resolveWhisperCppRuntime } from './whisperCppAdapter';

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

const userData = app.getPath('userData');

// The editor's own services.
const projectLocations = new ProjectLocationRegistry(join(userData, 'project-locations.json'));
const projects: ProjectStore = new ProjectStore(join(userData, 'projects'), projectLocations, directory => exportFolder.keepExports(directory));
const appExports = join(userData, 'exports');
const exportFolder = new ExportFolder({ directory: userData, appExports, projects });
const editMarks = new EditMarks({ directory: userData, pastExports: async () => pastExports([appExports, ...await exportFolder.usedDirectories()]) });
const editPictures = new EditPictures({
  directory: join(userData, 'edit-pictures'), open: projectId => projects.open(projectId),
  render: async (project, timeMs) => renderEditedFrames({ project, projectDirectory: await projects.resolveDirectory(project.id), timestampsMs: [timeMs] }),
  shrink: jpeg => nativeImage.createFromBuffer(jpeg).resize({ height: 160, quality: 'good' }).toJPEG(80)
});
const assets = new AssetLibraryStore(join(userData, 'projects'), projects, undefined, copyOnThread(copyWorkerPath));
const audioDetachService = new AudioDetachService({ projects, assets });
const credentials = new CredentialStore(userData);
const subjectTracking = new SubjectTrackingSetting(userData);
const finishedSound = new FinishedSoundService(join(userData, 'finished-sound'), projectId => projects.open(projectId),
  new EditPerception(projectId => projects.resolveDirectory(projectId)));
const footageSharing = new FootageSharingStore(userData);
const updaterController = setupUpdater();
const updaterPromptIo = {
  showMessageBox: (input: Parameters<typeof dialog.showMessageBox>[0]) => dialog.showMessageBox(input),
  openExternal: (url: string) => shell.openExternal(url)
};
const chatGptOAuthService = new ChatGptOAuthService(app.getPath('userData'));
const timelineIpcService = new TimelineIpcService({
  projects, assets, marks: editMarks, pictures: editPictures,
  readSoundPeaks: async filePath => readSoundPeaks({ ffmpegPath: await requireFfmpeg(), filePath, peaksPerSecond: PEAKS_PER_SECOND }),
  onAssetsImported: (projectId, assets) => clipNotes.add(projectId, assets),
  onProjectsDeleted: forgetProjects,
  onImportProgress: progress => broadcast(IPC_CHANNELS.projectAssetsImportProgress, progress),
  onProjectsClosed: ids => { editPictures.drop(ids); clipNotes.rest(ids); },
  selectMediaFiles: ({ acceptedKinds, extensions }) => dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: dialogFilters(acceptedKinds, extensions)
  }),
  selectProjectDirectory: () => dialog.showOpenDialog({
    title: 'Choose a project folder',
    properties: ['openDirectory', 'createDirectory']
  })
});
const transcription = new TranscriptionService({
  resolveRuntime: async () => {
    const installed = await resolveWhisperCppRuntime({ workingDirectory: userData });
    return installed.status.ready ? installed : resolveWhisperCppRuntime();
  },
  getAsset: (projectId, assetId) => projects.getAsset(projectId, assetId),
  openAsset: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId)
});
const exportIpcService = new ExportIpcService({
  selectGpuEncoder: selectGpuH264Encoder,
  projects, assets, jobs: new ExportJobStore(), exportsRoot: appExports, folder: exportFolder,
  onExported: (projectId, at) => { void editMarks.markExported(projectId, at).then(notifyProjectsChanged, error => console.warn('[OpenScene] An edit could not be marked as exported:', error)); },
  openPath: (path) => shell.openPath(path),
  revealPath: (path) => shell.showItemInFolder(path)
});

// The features. Each one lives in src/features/<name> and gets the editor's services from here.
const context: AppContext = { userData, projects, assets, credentials, transcription, exports: exportIpcService, footage: createFootageModels(credentials, footageSharing) };
const publishing = createPublishing(context);
const music = createMusic(context, publishing.service.instagramAccount);
const reels = createReels(context, music.songTempo, music.folderSongs);
const shorts = createShorts(context, chatGptOAuthService);
const people = createPeople(context);
const clipNotes = createClipNotes(context);
const voice = createVoice(context);
const aiVideo = createAiVideo(context, join(__dirname, process.env.ELECTRON_RENDERER_URL ? '../../public/shot-references' : '../renderer/shot-references'));
const features = { publishing, music, reels, shorts, people, clipNotes, voice, aiVideo };
let agentSessions: AgentChatSessionManager | null = null;

/** Everything kept about deleted edits goes with them. One that cannot be deleted does not stop the rest. */
async function forgetProjects(ids: readonly string[]): Promise<void> {
  const attempt = (work: Promise<unknown>, kept: string) => work.catch(error => console.warn(`[OpenScene] ${kept} could not be deleted:`, error));
  await attempt(editMarks.forget(ids), 'The marks of a deleted edit');
  await attempt(editPictures.forget(ids), 'The picture of a deleted edit');
  for (const id of ids) await attempt(clipNotes.forget(id), 'The notes about a deleted project');
  for (const id of ids) await attempt(people.forget(id), 'What was found about people');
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

async function installIpcHandlers(): Promise<void> {
  ipcMain.handle(IPC_CHANNELS.getTitleFontData, (_event, input: unknown) => readTitleFontData(input));
  const followSubject = createSubjectFollower(projects, () => subjectTracking.mode);
  ipcMain.handle(IPC_CHANNELS.getSubjectTracking, () => ({ ok: true, value: subjectTracking.mode }));
  ipcMain.handle(IPC_CHANNELS.setSubjectTracking, (_event, mode: unknown) => subjectTracking.set(mode));
  ipcMain.handle(IPC_CHANNELS.followSubject, (_event, input: unknown) => followSubject(input));
  ipcMain.handle(IPC_CHANNELS.prepareFinishedSound, (_event, input: unknown) => finishedSound.prepare(input));
  ipcMain.handle(IPC_CHANNELS.listTitleFonts, () => ({ ok: true, value: customTitleFonts.list() }));
  ipcMain.handle(IPC_CHANNELS.addTitleFont, async () => {
    const chosen = await dialog.showOpenDialog({ title: 'Add a font', properties: ['openFile'], filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }] });
    return chosen.canceled || !chosen.filePaths[0] ? { ok: true, value: null } : customTitleFonts.add(chosen.filePaths[0]);
  });
  registerTimelineIpcHandlers(ipcMain, timelineIpcService);
  registerAudioDetachIpcHandler(ipcMain, audioDetachService);
  registerTranscriptionIpcHandlers(ipcMain, transcription);
  registerLocalRuntimeInstaller(ipcMain, app.isPackaged ? process.resourcesPath : app.getAppPath(),
    userData, () => transcription.runtimeStatus());
  registerUpdaterIpcHandlers(ipcMain, {
    controller: updaterController,
    currentVersion: app.getVersion(),
    listWindows: () => BrowserWindow.getAllWindows()
  });
  registerExportIpcHandlers(ipcMain, exportIpcService);
  registerExportFolderIpc(exportFolder);
  registerProviderIpc(credentials, chatGptOAuthService);
  registerLlmPromptIpcHandler({
    router: new LlmPromptRouter({ apiKeyAdapter: new LlmExecutionAdapter(credentials), chatGptAdapter: new ChatGptCodexAdapter({ oauthService: chatGptOAuthService }) }),
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });
  ipcMain.handle(IPC_CHANNELS.ollamaDiscover, (_event, payload: unknown) => discoverOllama(payload));
  registerFootageSharingIpc({ ipcMain, getOwnWindow: getWorkspaceWindow, store: {
    get claudeAllowed() { return footageSharing.claudeAllowed; },
    set: async allowed => { const saved = await footageSharing.set(allowed); clipNotes.retry(); return saved; },
    get songWordsAllowed() { return footageSharing.songWordsAllowed; }, setSongWords: allowed => footageSharing.setSongWords(allowed)
  } });
  for (const feature of Object.values(features)) feature.registerIpc();
  agentSessions = await startAgent(context, chatGptOAuthService, subjectTracking, features);
}

app.setName(APP_NAME);
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  applicationVersion: app.getVersion(),
  copyright: 'Open source under the MIT License'
});

app.whenReady().then(async () => {
  await footageSharing.load();
  people.load();
  await music.load();
  await subjectTracking.load();
  await customTitleFonts.load(join(userData, 'title-fonts'));
  installApplicationMenu(() => {
    // The user asked, so an up-to-date or failed answer is reported here where
    // the startup path stays quiet about both.
    void promptForUpdate(updaterController, { reportNothingToDo: true, ...updaterPromptIo }).catch((error: unknown) => {
      console.error('Update check failed:', error);
    });
  });
  registerTimelineAssetProtocol({
    openAssetPlaybackSource: (projectId, assetId) => timelineIpcService.openAssetPlaybackSource(projectId, assetId),
    openGeneratedSpeechSource: jobId => voice.openPreview(jobId),
    openFinishedSoundSource: id => finishedSound.open(id),
    openReelPreviewSource: id => reels.openPreview(id)
  });
  await installIpcHandlers();
  createWindow(__dirname);
  clipNotes.load();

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
      createWindow(__dirname);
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
  if (shutdownComplete) return;
  event.preventDefault();
  if (shutdownStarted) return;
  shutdownStarted = true;
  const cleanup = Promise.allSettled([
    agentSessions?.shutdown(),
    ...Object.values(features).map(async feature => feature.shutdown()),
    finishedSound.dispose(),
    exportIpcService.shutdown(),
    transcription.shutdown(),
    audioDetachService.shutdown(),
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
