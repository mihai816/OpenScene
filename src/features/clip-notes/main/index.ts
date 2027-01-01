import { ipcMain } from 'electron';
import { join } from 'node:path';
import { getWorkspaceWindow, requireFfmpeg, type AppContext } from '../../../main/appContext';
import { isClaudeCodeModel } from '../../../main/claudeFootageModel';
import { computerIsBusy } from '../../../main/computerLoad';
import { discoverFfmpeg } from '../../../main/ffmpegDiscovery';
import { measureActivity } from '../../../main/footageIndex';
import { measureVideoSource } from '../../../main/measureVideoSource';
import { discoverOllama } from '../../../main/ollamaDiscovery';
import { extractContactSheet } from '../../../main/videoFrameAnalysis';
import { ClipNotesService, registerClipNotesIpc } from './clipNotes';

/** Describes new videos in the background so the agent knows what each clip shows. */
export function createClipNotes(app: AppContext) {
  const service = new ClipNotesService({
    directory: join(app.userData, 'footage-index'), settingsPath: join(app.userData, 'clip-notes.json'),
    openProject: projectId => app.projects.open(projectId), openAsset: (projectId, assetId) => app.assets.openPlaybackSource(projectId, assetId),
    measure: (projectId, assetId) => measureVideoSource(app, projectId, assetId), sheet: extractContactSheet, activity: measureActivity, isBusy: computerIsBusy,
    listen: async (projectId, assetId, endMs, signal) => {
      const heard = await app.transcription.transcribeWords({ projectId, assetId, startMs: 0, endMs, language: 'auto', signal });
      return heard.success ? heard.cues : [];
    },
    ffmpegPath: () => requireFfmpeg(),
    resolveModel: async ({ modelId, ollamaBaseUrl }) => {
      if ((await discoverFfmpeg()).kind === 'unavailable') return 'Set up FFmpeg in Settings to look at the footage.';
      if (isClaudeCodeModel(modelId)) return app.footage.chosen({ modelId });
      // Nobody may have connected Ollama since the app started.
      const found = await discoverOllama({ baseUrl: ollamaBaseUrl });
      return found.ok ? app.footage.local({ modelId, ollamaBaseUrl }) : 'Ollama did not answer. Start it, then try again, or choose another model for clip notes in Settings.';
    }
  });
  return {
    registerIpc: () => registerClipNotesIpc({ ipcMain, getOwnWindow: getWorkspaceWindow, service }),
    load: () => { void service.load(); },
    add: service.add.bind(service),
    retry: () => service.retry(),
    rest: service.rest.bind(service),
    forget: (projectId: string) => service.forget(projectId),
    notesFor: service.notesFor.bind(service),
    shutdown: () => service.shutdown()
  };
}
