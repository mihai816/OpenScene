import { ipcMain } from 'electron';
import { join } from 'node:path';
import { createAgentChatModel } from '../../../main/agentChatModel';
import { notifyProjectTimelineChanged, requireFfmpeg, type AppContext } from '../../../main/appContext';
import type { ChatGptOAuthService } from '../../../main/chatGptOAuthService';
import { discoverFfmpeg } from '../../../main/ffmpegDiscovery';
import { measureActivity } from '../../../main/footageIndex';
import { measureVideoSource } from '../../../main/measureVideoSource';
import { MediaProcessError } from '../../../main/mediaProcess';
import { isLocalOllamaEditModel } from '../../../main/ollamaDiscovery';
import { extractVideoFrames } from '../../../main/videoFrameAnalysis';
import { detectVideoSceneCuts } from '../../../main/videoSceneDetection';
import { findCueClips, VisualCueError } from '../../../main/visualCueFinder';
import { IPC_CHANNELS } from '../../../shared/ipc';
import { createShortsCandidateProvider } from './shortsCandidateProvider';
import { ShortsService } from './shortsService';
import { extractVideoSection } from './videoSection';

/** Picks the best parts of a long recording, by what is said or seen, and makes a short from each. */
export function createShorts(app: AppContext, chatGptOAuth: ChatGptOAuthService) {
  const { assets } = app;
  const service = new ShortsService({
    projects: app.projects, assets, exports: app.exports, transcription: app.transcription,
    onChildSaved: notifyProjectTimelineChanged,
    jobsDirectory: join(app.userData, 'shorts-jobs'),
    providerFor: input => createShortsCandidateProvider(createAgentChatModel([], app.credentials, chatGptOAuth)({
      modelId: input.modelId, openAiAuthMode: input.openAiAuthMode, ollamaBaseUrl: input.ollamaBaseUrl, reasoningEffort: input.reasoningEffort
    }), { localOllamaDirectJson: isLocalOllamaEditModel(input.modelId, input.ollamaBaseUrl, input.openAiAuthMode) }),
    measureSource: (projectId, assetId) => measureVideoSource(app, projectId, assetId),
    findCueClips: async (input, measured, signal, onProgress) => {
      // Claude is the one exception to looking at footage on this computer only, and only once the user has said so.
      const model = app.footage.chosen(input);
      if (typeof model === 'string') throw new VisualCueError(model);
      const ffmpeg = await discoverFfmpeg();
      if (ffmpeg.kind === 'unavailable') throw new VisualCueError('Set up FFmpeg in Settings to look at the footage.');
      const source = await assets.openPlaybackSource(input.projectId, input.assetId);
      if (!source) throw new VisualCueError('The video is no longer available. Import it again.');
      try {
        return await findCueClips({ filePath: source.filePath, ...measured, leftOut: input.leftOut, cue: input.visualCue, wholePicture: input.wholePicture, requestedCount: input.requestedCount, minDurationMs: input.minDurationMs, maxDurationMs: input.maxDurationMs },
          { ffmpegPath: ffmpeg.executablePath, model, extractFrames: extractVideoFrames, measureActivity }, signal, onProgress);
      } finally { await source.file.close(); }
    },
    extractSection: async (filePath, section, signal) =>
      extractVideoSection(await requireFfmpeg(() => new Error('Set up FFmpeg in Settings to create clips.')), filePath, section, signal),
    detectSceneCuts: async (projectId, assetId, durationMs, signal) => {
      const ffmpegPath = await requireFfmpeg(() => new MediaProcessError('runtime-unavailable'));
      const source = await assets.openPlaybackSource(projectId, assetId);
      if (!source) throw new MediaProcessError('invalid-media');
      try { return await detectVideoSceneCuts(ffmpegPath, source.filePath, durationMs, signal); }
      finally { await source.file.close(); }
    }
  });
  return {
    /** The agent starts and follows shorts jobs through this. */
    service,
    registerIpc(): void {
      ipcMain.handle(IPC_CHANNELS.shortsStart, (_event, payload: unknown) => service.start(payload));
      ipcMain.handle(IPC_CHANNELS.shortsGet, (_event, payload: unknown) => service.get(payload));
      ipcMain.handle(IPC_CHANNELS.shortsList, (_event, payload: unknown) => service.list(payload));
      ipcMain.handle(IPC_CHANNELS.shortsCancel, (_event, payload: unknown) => service.cancel(payload));
      ipcMain.handle(IPC_CHANNELS.shortsMaterialize, (_event, payload: unknown) => service.materialize(payload));
      ipcMain.handle(IPC_CHANNELS.shortsExport, (_event, payload: unknown) => service.export(payload));
    },
    shutdown: () => service.shutdown()
  };
}
