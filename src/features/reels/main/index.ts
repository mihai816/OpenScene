import { app as electronApp, ipcMain } from 'electron';
import { join } from 'node:path';
import { notifyProjectTimelineChanged, requireFfmpeg, type AppContext } from '../../../main/appContext';
import { readSoundEnergy, VOICE_BAND } from '../../../main/audioAnalysis';
import { renderEditedFrames } from '../../../main/editedFrameRenderer';
import { measureExportedFile } from '../../../main/exportMeasurement';
import { FootageIndexer } from '../../../main/footageIndex';
import { fail, ok } from '../../../main/ipcResponses';
import { measureVideoSource } from '../../../main/measureVideoSource';
import { readFlicker, readMotionFrames, readSharpness } from '../../../main/motionProfile';
import { captureSourceFrame } from '../../../main/freezeFrame';
import { extractCloseLook, extractContactSheet, extractVideoFrames, tileFrames } from '../../../main/videoFrameAnalysis';
import { IPC_CHANNELS } from '../../../shared/ipc';
import type { SongTempo } from '../../music/main/instagramSongTempo';
import { parseReelReviewInput } from '../shared/reelReview';
import { parseReelTemplateStart } from '../shared/reelTemplateTypes';
import { createHearing, openListener } from './clipHearing';
import hearingWorkerPath from './clipHearingWorker?modulePath';
import type { FolderSongs } from './folderSongs';
import { createReelTools, REEL_CREATE_TOOL, reelNextStep } from './reelAgentTools';
import { createReelArranger } from './reelArranger';
import { ReelPreviewService, renderSmallVideo } from './reelPreview';
import { ReelReviewError, ReelReviewService } from './reelReviewService';
import { ReelService } from './reelService';
import { TemplateReelError, TemplateReelService } from './templateReelService';

/** Reels made from templates or planned with the agent, their small previews and their review. */
export function createReels(app: AppContext, songTempo: (soundId: string, signal: AbortSignal) => Promise<SongTempo | null>, folderSongs: FolderSongs) {
  const { projects, assets, transcription, footage } = app;
  const plansDirectory = join(app.userData, 'reel-plans'), indexDirectory = join(app.userData, 'footage-index');
  const openAsset = (projectId: string, assetId: string) => assets.openPlaybackSource(projectId, assetId);
  const setUpFfmpeg = 'Set up FFmpeg in Settings first.';

  const readSound = async (ffmpegPath: string, filePath: string, durationMs: number, signal: AbortSignal, fromMs = 0, band?: typeof VOICE_BAND) =>
    (await readSoundEnergy({ ffmpegPath, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal, ...(band ? { band } : {}) }))?.full ?? null;

  const planned = new ReelService({
    directory: plansDirectory, projects, measure: (projectId, assetId) => measureVideoSource(app, projectId, assetId), onChildSaved: notifyProjectTimelineChanged, openAsset,
    indexer: new FootageIndexer({
      directory: indexDirectory, extractFrames: extractVideoFrames, ffmpegPath: () => requireFfmpeg(),
      projectExists: async projectId => (await projects.open(projectId).catch(() => undefined)) !== null,
      transcribe: async (source, signal) => {
        if (!(await transcription.runtimeStatus()).ready) return 'unavailable';
        const started = await transcription.start({ projectId: source.projectId, assetId: source.assetId, language: 'auto' });
        if (!started.ok) return 'unavailable';
        while (!transcription.isSettled(started.value.id)) {
          if (signal.aborted) transcription.cancel(started.value.id);
          await new Promise(resolve => setTimeout(resolve, 100));
        }
        const job = transcription.get(started.value.id);
        if (job?.errorCode === 'no_spoken_segments' || job?.errorCode === 'no_audio_track') return [];
        return job?.status === 'completed' && job.draft ? job.draft.cues : 'unavailable';
      }
    })
  });

  // Tells talk, laughter and music apart on this computer. The sound itself is never sent anywhere.
  const hearing = createHearing(() => openListener(hearingWorkerPath, join(electronApp.isPackaged ? join(process.resourcesPath, 'sound-model') : join(electronApp.getAppPath(), 'resources', 'sound-model'), 'yamnet.onnx')));
  const templates = new TemplateReelService({
    songTempo, folderSongs, hearClip: hearing.hear, directory: plansDirectory, cacheDirectory: indexDirectory, projects, onChildSaved: notifyProjectTimelineChanged, openAsset,
    readFrames: readMotionFrames, readFlicker, readSharpness, extractFrames: extractVideoFrames, extractSheet: extractContactSheet,
    readFrameRate: async (ffmpegPath, filePath) => (await measureExportedFile({ ffmpegPath, filePath }))?.frameRate ?? null,
    readSound: (ffmpegPath, filePath, durationMs, signal, fromMs) => readSound(ffmpegPath, filePath, durationMs, signal, fromMs),
    readVoice: (ffmpegPath, filePath, durationMs, signal, fromMs) => readSound(ffmpegPath, filePath, durationMs, signal, fromMs, VOICE_BAND),
    arrange: createReelArranger({ wordsAllowed: () => footage.songWordsAllowed, words: async (projectId, song, signal) => {
      const heard = await transcription.transcribeWords({ projectId, assetId: song.assetId, startMs: 0, endMs: Math.min(song.songMs, 180_000), language: 'auto', signal });
      return heard.success ? heard.cues.map(cue => ({ atMs: cue.startMs, text: cue.text })) : null;
    } }),
    direct: { tile: tileFrames, closeLook: extractCloseLook, still: captureSourceFrame, drawEdit: async (project, timestampsMs, signal) => { const drawn = await renderEditedFrames({ project, projectDirectory: await projects.resolveDirectory(project.id), timestampsMs, signal }); return drawn.success ? drawn.frames : null; } },
    ffmpegPath: () => requireFfmpeg(() => new TemplateReelError(setUpFfmpeg))
  });

  const reviews = new ReelReviewService({
    open: projectId => projects.open(projectId), directory: projectId => projects.resolveDirectory(projectId), renderFrames: renderEditedFrames, tile: tileFrames,
    ffmpegPath: () => requireFfmpeg(() => new ReelReviewError(setUpFfmpeg))
  });

  const previews = new ReelPreviewService(join(app.userData, 'reel-previews'), projectId => projects.open(projectId),
    async (project, outputPath, signal) => renderSmallVideo(project, await projects.resolveDirectory(project.id), outputPath, signal));

  return {
    registerIpc(): void {
      ipcMain.handle(IPC_CHANNELS.reelTemplateStart, (_event, payload: unknown) => {
        const input = parseReelTemplateStart(payload);
        if (!input) return fail('INVALID_INPUT', 'Check the template, clips and words.');
        const model = input.modelId ? footage.chosen({ modelId: input.modelId, ollamaBaseUrl: input.ollamaBaseUrl }) : null;
        return ok(templates.start(input, model));
      });
      ipcMain.handle(IPC_CHANNELS.reelTemplateGet, (_event, jobId: unknown) => {
        const job = typeof jobId === 'string' ? templates.get(jobId) : null;
        return job ? ok(job) : fail('JOB_NOT_FOUND', 'That reel is no longer being made.');
      });
      ipcMain.handle(IPC_CHANNELS.reelTemplateCancel, (_event, jobId: unknown) => ok({ accepted: typeof jobId === 'string' && templates.cancel(jobId) }));
      ipcMain.handle(IPC_CHANNELS.reelPreview, (_event, projectId: unknown) => previews.prepare(projectId));
      ipcMain.handle(IPC_CHANNELS.reelReview, async (_event, payload: unknown) => {
        const input = parseReelReviewInput(payload);
        if (!input) return fail('INVALID_INPUT', 'Choose an edit and a model first.');
        const model = footage.chosen({ modelId: input.modelId, ollamaBaseUrl: input.ollamaBaseUrl });
        if (typeof model === 'string') return fail('INVALID_INPUT', model);
        try { return ok(await reviews.review(input.projectId, model)); }
        catch (error) { return fail('UNKNOWN_ERROR', error instanceof ReelReviewError ? error.message : 'The review did not finish. Check that the model is running, then try again.'); }
      });
    },
    agentTools: () => createReelTools(planned, footage.local, templates, footage.chosen),
    /** What the approval card says before a planned reel is made, or null for any other tool. */
    describeApproval: async (toolName: string, args: Record<string, unknown>) => toolName === REEL_CREATE_TOOL
      ? await templates.describe(args.projectId, args.planId) ?? planned.describe(args.projectId, args.planId) : null,
    nextStep: reelNextStep,
    openPreview: (id: string) => previews.open(id),
    shutdown: () => Promise.allSettled([previews.dispose(), Promise.resolve(templates.shutdown()), Promise.resolve(hearing.close())])
  };
}
