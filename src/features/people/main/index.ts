import { app as electronApp, ipcMain } from 'electron';
import { join } from 'node:path';
import { requireFfmpeg, type AppContext } from '../../../main/appContext';
import { fail, ok } from '../../../main/ipcResponses';
import { IPC_CHANNELS } from '../../../shared/ipc';
import { parsePeopleApplyInput, parsePeopleProjectInput, type PeopleApplied } from '../shared/peopleRemoval';
import { readColourFrames, readFacePicture } from './colourFrames';
import { openFacePool } from './facePool';
import faceWorkerPath from './faceWorker?modulePath';
import { PeopleRemovalError, PeopleRemovalService } from './peopleRemovalService';

/** Finds who is in the footage and marks the times to leave out at export. */
export function createPeople(app: AppContext) {
  const service = new PeopleRemovalService({
    directory: join(app.userData, 'people'), projects: app.projects, openAsset: (projectId, assetId) => app.assets.openPlaybackSource(projectId, assetId),
    openPool: () => openFacePool(faceWorkerPath, electronApp.isPackaged ? join(process.resourcesPath, 'face-models') : join(electronApp.getAppPath(), 'resources', 'face-models')),
    readFrames: readColourFrames, readPicture: readFacePicture,
    ffmpegPath: () => requireFfmpeg(() => new PeopleRemovalError('Set up FFmpeg in Settings first.'))
  });
  const marking = async (change: () => Promise<PeopleApplied>) => {
    try { return ok(await change()); } catch (error) {
      if (!(error instanceof PeopleRemovalError)) console.warn('[OpenScene] Marking footage failed:', error);
      return fail('INVALID_INPUT', error instanceof PeopleRemovalError ? error.message : 'The project could not be saved, so nothing was changed.');
    }
  };
  return {
    registerIpc(): void {
      ipcMain.handle(IPC_CHANNELS.peopleScan, (_event, payload: unknown) => {
        const input = parsePeopleProjectInput(payload);
        return input ? ok(service.startScan(input)) : fail('INVALID_INPUT', 'Open a project first.');
      });
      ipcMain.handle(IPC_CHANNELS.peopleMemory, async (_event, payload: unknown) => {
        const input = parsePeopleProjectInput(payload);
        return input ? ok(await service.memory(input)) : fail('INVALID_INPUT', 'Open a project first.');
      });
      ipcMain.handle(IPC_CHANNELS.peopleApply, (_event, payload: unknown) => {
        const input = parsePeopleApplyInput(payload);
        return input ? marking(() => service.apply(input)) : fail('INVALID_INPUT', 'Choose at least one person.');
      });
      ipcMain.handle(IPC_CHANNELS.peopleClear, (_event, payload: unknown) => {
        const input = parsePeopleProjectInput(payload);
        return input ? marking(() => service.clear(input)) : fail('INVALID_INPUT', 'Open a project first.');
      });
      ipcMain.handle(IPC_CHANNELS.peopleGet, (_event, jobId: unknown) => {
        const job = typeof jobId === 'string' ? service.get(jobId) : null;
        return job ? ok(job) : fail('JOB_NOT_FOUND', 'That search is no longer running.');
      });
      ipcMain.handle(IPC_CHANNELS.peopleCancel, (_event, jobId: unknown) => ok({ accepted: typeof jobId === 'string' && service.cancel(jobId) }));
    },
    load: () => { void service.tidyOnce(); },
    forget: (projectId: string) => service.forget(projectId),
    shutdown: () => service.shutdown()
  };
}
