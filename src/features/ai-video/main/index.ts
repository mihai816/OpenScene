import { ipcMain } from 'electron';
import { join } from 'node:path';
import { handleFromWorkspace, isWorkspaceSender, notifyProjectTimelineChanged, requireFfmpeg, type AppContext } from '../../../main/appContext';
import { fail, ok } from '../../../main/ipcResponses';
import { IPC_CHANNELS } from '../../../shared/ipc';
import { PRODUCTION_ASSET_CHANNELS } from '../../../shared/productionAssets';
import { COMFY_SHOT_CHANNELS } from '../shared/comfyShot';
import { GOOGLE_FLOW_CHANNELS } from '../shared/googleFlow';
import { VIDEO_GENERATION_CHANNELS } from '../shared/videoGeneration';
import { ComfyShotService } from './comfyShotService';
import { createCozyStudioTool, startCozyStudio } from './cozyStudio';
import { GoogleFlowCliService } from './googleFlowCli';
import { GoogleFlowVideo } from './googleFlowVideo';
import { createHyperframesTool } from './hyperframesTool';
import { createProductionAssetService } from './productionAssets';
import { VideoGenerationService } from './videoGenerationService';

/** Shots, reference pictures and titles made by a model: Google Flow, connected video accounts, ComfyUI, CozyClay and HyperFrames. */
export function createAiVideo(app: AppContext, shotReferences: string) {
  const { projects, assets, credentials } = app;
  const googleFlow = new GoogleFlowCliService(join(app.userData, 'google-flow-settings.json'));
  const references = createProductionAssetService(projects, assets, shotReferences, () => credentials.getCredentialValue('geminiApiKey'), googleFlow);
  const cloud = new VideoGenerationService(credentials, assets, undefined, undefined, googleFlow);
  const shots = new ComfyShotService(projects, assets,
    () => requireFfmpeg(() => new Error('Install FFmpeg and FFprobe in Settings to import a generated shot.')), notifyProjectTimelineChanged, undefined, undefined, cloud);
  const cozyDirectory = join(app.userData, 'cozy-studio');

  const flow = (channel: string, code: 'UNKNOWN_ERROR' | 'INVALID_INPUT', failed: string, answer: (payload: unknown) => Promise<unknown>) =>
    handleFromWorkspace(channel, 'Untrusted Google Flow request.', async payload => {
      try { return ok(await answer(payload)); }
      catch (error) { return fail(code, error instanceof Error ? error.message : failed); }
    });

  return {
    registerIpc(): void {
      ipcMain.handle(PRODUCTION_ASSET_CHANNELS.importReference, (_event, payload: unknown) => references.importReference(payload));
      ipcMain.handle(PRODUCTION_ASSET_CHANNELS.generateImage, (event, payload: unknown) => isWorkspaceSender(event)
        ? references.generateImage(payload) : fail('INVALID_INPUT', 'Open the OpenScene workspace to generate a reference image.'));
      handleFromWorkspace(VIDEO_GENERATION_CHANNELS.providers, 'Untrusted generation request.', () => cloud.connections());
      handleFromWorkspace(VIDEO_GENERATION_CHANNELS.configure, 'Untrusted generation request.', payload => cloud.configure(payload));
      flow(GOOGLE_FLOW_CHANNELS.status, 'UNKNOWN_ERROR', 'Could not check Google Flow status.', () => googleFlow.getStatus({ checkCredits: true }));
      flow(GOOGLE_FLOW_CHANNELS.install, 'UNKNOWN_ERROR', 'Could not install gflow-cli.', () => googleFlow.install());
      flow(GOOGLE_FLOW_CHANNELS.login, 'UNKNOWN_ERROR', 'Google Flow sign-in did not complete.', () => googleFlow.login());
      flow(GOOGLE_FLOW_CHANNELS.updateSettings, 'INVALID_INPUT', 'Could not save Google Flow settings.', async payload => {
        await googleFlow.updateSettings(payload);
        return googleFlow.getStatus({ checkCredits: true });
      });
      flow(IPC_CHANNELS.openGoogleFlowChrome, 'UNKNOWN_ERROR', 'Google Flow Chrome sign-in could not be opened.', async () => { await googleFlow.login(); return true; });
      handleFromWorkspace(COMFY_SHOT_CHANNELS.start, 'Untrusted generation request.', payload => shots.start(payload));
      ipcMain.handle(COMFY_SHOT_CHANNELS.get, (_event, payload: unknown) => shots.get(payload));
      ipcMain.handle(COMFY_SHOT_CHANNELS.list, (_event, payload: unknown) => shots.list(payload));
      ipcMain.handle(COMFY_SHOT_CHANNELS.cancel, (_event, payload: unknown) => shots.cancel(payload));
      ipcMain.handle(COMFY_SHOT_CHANNELS.openCozyClay, async () => {
        try { return ok({ url: await startCozyStudio(cozyDirectory) }); }
        catch (error) { return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'CozyClay could not start.'); }
      });
    },
    /** Google Flow for the agent; every call that spends anything asks first. */
    flowForAgent: () => new GoogleFlowVideo(projects, assets, notifyProjectTimelineChanged, googleFlow),
    agentTools: () => ({ hyperframes: createHyperframesTool(shots, projects), cozyStudio: createCozyStudioTool(cozyDirectory) }),
    shutdown: () => { references.shutdown(); return shots.shutdown(); }
  };
}
