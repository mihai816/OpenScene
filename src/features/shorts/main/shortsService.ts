import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ApiResponse } from '../../../shared/models';
import { parseSubtitleCues, type SubtitleCue } from '../../../shared/narrationPlan';
import type { ShortsJob, ShortsItem, ShortsRecipe, ShortsStartInput } from '../shared/shortsTypes';
import { isShortsId, parseShortsAction, parseShortsStart } from '../shared/shortsValidators';
import { buildShortsTimeline } from '../shared/shortsRecipe';
import { selectShortsCandidates, type ShortsSelectionProvider, type ShortsSelectionResult } from '../shared/shortsCandidateSelection';
import { rangesLength, touchesLeftOut, usableRanges } from '../../../shared/leftOut';
import { selectVisualShorts } from '../shared/shortsVisualSelection';
import { CUE_CLIP_LIMITS, DEFAULT_VISUAL_CUE } from '../../../shared/visualCue';
import { DEFAULT_CLIP_EFFECTS, type MediaAsset, type TimelineDocument } from '../../../shared/timelineTypes';
import { isPlainRecord, hasAllowedKeys } from '../../../shared/timelineValidationPrimitives';
import type { ProjectStore } from '../../../main/projectStore';
import type { AssetLibraryStore } from '../../../main/assetLibraryStore';
import type { ExportIpcService, StartExportOptions } from '../../../main/exportIpcService';
import type { TranscriptionService } from '../../../main/transcriptionService';
import { fail, ok } from '../../../main/ipcResponses';
import { hashExportOutput } from '../../../main/exportOutputFiles';
import { observeExportJob } from '../../../main/observeExportJob';
import { measuredToolPercent } from '../../../main/agentToolProgress';
import { MediaProcessError } from '../../../main/mediaProcess';
import { VisualCueError } from '../../../main/visualCueFinder';

type Dependencies = {
  projects: ProjectStore;
  assets: AssetLibraryStore;
  exports: ExportIpcService;
  transcription: TranscriptionService;
  jobsDirectory: string;
  providerFor: (input: ShortsStartInput) => ShortsSelectionProvider;
  /** Main-only media probe; metadata supplied by the renderer is not measurement. */
  measureSource: (projectId: string, assetId: string) => Promise<{ durationMs: number; width: number; height: number; hasSoundTrack?: boolean }>;
  detectSceneCuts?: (projectId: string, assetId: string, durationMs: number, signal: AbortSignal) => Promise<readonly number[]>;
  /** Chooses clips by what is seen. Throws a VisualCueError when the selected model or the tools cannot do it. */
  findCueClips?: (input: ShortsStartInput & { readonly visualCue: string } & Pick<MediaAsset, 'leftOut'>, measured: { readonly durationMs: number; readonly width: number; readonly height: number }, signal: AbortSignal, onProgress: (fraction: number) => void) => Promise<ShortsSelectionResult>;
  /** Cuts one part of a source into its own file, so a clip does not carry a copy of an hour of video. */
  extractSection?: (filePath: string, section: { readonly startMs: number; readonly endMs: number }, signal: AbortSignal) => Promise<{ readonly path: string; readonly discard: () => Promise<void> }>;
  pollMs?: number;
  onChildSaved?: (projectId: string) => void;
};
type ActiveRun = { controller: AbortController; promise: Promise<void>; settling: boolean };
/** Room on both sides of a clip, so its start and end can still be moved in the editor. */
const SECTION_ROOM_MS = 10_000;
const busyStages = new Set(['transcribing', 'selecting', 'creating', 'exporting', 'cancelling']);

/** One local source, isolated editable projects, and explicitly separate export runs. */
export class ShortsService {
  private readonly jobs = new Map<string, ShortsJob>();
  private readonly renderProgress = new Map<string, number>();
  private readonly footageProgress = new Map<string, number>();
  private readonly active = new Map<string, ActiveRun>();
  private readonly writes = new Map<string, Promise<void>>();
  private loaded: Promise<void> | undefined;
  private shuttingDown = false;
  constructor(private readonly deps: Dependencies) {}

  private async load(): Promise<void> {
    this.loaded ??= (async () => {
      await mkdir(this.deps.jobsDirectory, { recursive: true, mode: 0o700 });
      for (const name of await readdir(this.deps.jobsDirectory)) {
        if (!/^[a-f0-9-]{36}\.json$/.test(name)) continue;
        try {
          const job = JSON.parse(await readFile(join(this.deps.jobsDirectory, name), 'utf8')) as ShortsJob;
          if (job.id !== name.slice(0, -5) || !isShortsId(job.sourceProjectId) || !isShortsId(job.sourceAssetId) || !Array.isArray(job.items)) continue;
          // Interrupted processes are never silently resumed, and cleanup is not asserted after a crash.
          const interrupted = busyStages.has(job.stage) || (job.outputMode === 'edit-tabs' && job.stage === 'review' && !job.cleanupComplete);
          this.jobs.set(job.id, interrupted ? { ...job, stage: 'failed', cleanupComplete: false, errorCode: 'interrupted', error: 'This run was interrupted. Review retained results and start a new run.' } : job);
        } catch { /* A damaged record cannot grant access to a project or start work. */ }
      }
    })();
    return this.loaded;
  }
  private async save(job: ShortsJob, publish = true): Promise<void> {
    if (publish) this.jobs.set(job.id, job);
    const prior = this.writes.get(job.id) ?? Promise.resolve();
    const next = prior.catch(() => undefined).then(async () => {
      const target = join(this.deps.jobsDirectory, `${job.id}.json`);
      const temporary = `${target}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(job), { mode: 0o600 });
        await rename(temporary, target);
      } finally { await rm(temporary, { force: true }); }
    });
    this.writes.set(job.id, next);
    await next;
  }
  private async patch(id: string, patch: Partial<ShortsJob>): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) throw new Error('Run missing.');
    await this.save({ ...job, ...patch, updatedAt: new Date().toISOString() });
  }
  private fresh(sourceProjectId: string, sourceAssetId: string, stage: ShortsJob['stage']): ShortsJob {
    const now = new Date().toISOString();
    return { id: randomUUID(), sourceProjectId, sourceAssetId, stage, createdAt: now, updatedAt: now, cleanupComplete: false, items: [] };
  }
  private launch(job: ShortsJob, work: (signal: AbortSignal) => Promise<void>): void {
    const controller = new AbortController();
    if (this.shuttingDown) controller.abort();
    const promise = Promise.resolve().then(async () => {
      let cleanupComplete = true;
      try {
        controller.signal.throwIfAborted();
        await work(controller.signal);
      } catch (error) {
        cleanupComplete = error instanceof Error && error.name === 'AbortError';
        if (!controller.signal.aborted) await this.patch(job.id, { stage: 'failed', errorCode: 'storage_failed', failureKind: 'storage', error: 'The local shorts operation could not be completed safely.' });
      } finally {
        // Work and cleanup are over. A late cancellation cannot rewrite the
        // final snapshot while its durable publication is in flight.
        const run = this.active.get(job.id);
        if (run) run.settling = true;
        const finalJob: ShortsJob = { ...this.jobs.get(job.id)!, ...(controller.signal.aborted ? { stage: 'cancelled' as const } : {}), cleanupComplete, updatedAt: new Date().toISOString() };
        // Persist before atomically publishing cleanup truth and releasing the gate.
        // An observer can then start the next action and reopen the same durable state.
        await this.save(finalJob, false);
        this.active.delete(job.id);
        this.jobs.set(job.id, finalJob);
      }
    }).catch(() => { this.active.delete(job.id); });
    this.active.set(job.id, { controller, promise, settling: false });
  }
  private delay(): Promise<void> { return new Promise(resolve => setTimeout(resolve, this.deps.pollMs ?? 100)); }

  async start(payload: unknown): Promise<ApiResponse<ShortsJob>> {
    if (this.shuttingDown) return fail('INVALID_INPUT', 'OpenScene is shutting down.');
    const input = parseShortsStart(payload);
    if (!input) return fail('INVALID_INPUT', 'Choose an imported local video, model and valid selection bounds.');
    await this.load();
    const project = await this.deps.projects.open(input.projectId);
    const timelineAssetIds = new Set(project?.timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips.map(clip => clip.assetId)));
    const asset = project?.assets.find(item => item.kind === 'video' &&
      (input.sourceMode === 'timeline' ? timelineAssetIds.has(item.id) : item.id === input.assetId));
    if (!project || asset?.kind !== 'video') return fail('ASSET_NOT_FOUND', 'Choose one video imported into this project.');
    if (input.referenceAssetId && !project.assets.some(item => item.id === input.referenceAssetId && item.kind === 'video')) {
      return fail('ASSET_NOT_FOUND', 'Choose a reference video from this project.');
    }
    const song = input.musicAssetId === undefined ? undefined : project.assets.find(item => item.id === input.musicAssetId && item.kind === 'audio');
    if (input.musicAssetId !== undefined && !song?.metadata) return fail('ASSET_NOT_FOUND', 'The song could not be read. Choose another one.');
    const referenceDraft = project.ai?.transcriptionDraft;
    const referenceTranscript = input.referenceAssetId && referenceDraft?.sourceAssetId === input.referenceAssetId
      ? referenceDraft.cues.slice(0, 40).map(cue => cue.text).join(' ').slice(0, 4000) : undefined;
    if (input.outputMode === 'edit-tabs') {
      const readiness = await this.deps.exports.getFfmpegRuntimeStatus();
      if (!readiness.ok) return readiness;
      if (readiness.value.kind === 'unavailable') return fail('EXPORT_UNAVAILABLE', readiness.value.reason);
    }
    const job: ShortsJob = { ...this.fresh(project.id, asset.id, 'selecting'), ...(input.outputMode ? { outputMode: input.outputMode } : {}) };
    await this.save(job);
    this.launch(job, async signal => {
      let temporaryProjectId: string | undefined;
      let temporaryExportId: string | undefined;
      try {
        let sourceInput = input;
        let sourceAsset = asset;
        let cues = project.ai?.transcriptionDraft?.sourceAssetId === asset.id ? project.ai.transcriptionDraft.cues : undefined;
        if (input.sourceMode === 'timeline' && !(input.visualCue && isWholeAsset(project.timeline, asset))) {
          try {
            const measured = await this.deps.measureSource(project.id, asset.id);
            const { width, height } = project.editVersion?.kind === 'shorts' ? { width: 1080, height: 1920 } : measured;
            const rendered = await this.render(job.id, project.id, width, height, signal, { temporary: true }, false);
            temporaryExportId = rendered.jobId;
            const staging = await this.deps.projects.create({ name: 'AutoClip source' });
            temporaryProjectId = staging.id;
            sourceAsset = await this.deps.assets.import({
              projectId: staging.id, sourcePath: rendered.path, displayName: project.name + '.mp4', kind: 'video', mimeType: 'video/mp4'
            });
            sourceInput = { ...input, projectId: staging.id, assetId: sourceAsset.id };
            cues = undefined;
          } catch (error) {
            signal.throwIfAborted();
            await this.patch(job.id, { stage: 'failed', error: error instanceof Error && !('code' in error) ? error.message : 'The current timeline could not be prepared.' });
            return;
          }
        }
        else if (input.sourceMode === 'timeline') sourceInput = { ...input, assetId: asset.id };
        await this.select(job.id, sourceInput, sourceAsset, cues, signal, referenceTranscript);
        if (signal.aborted || job.outputMode !== 'edit-tabs') return;
        const selected = this.jobs.get(job.id)!;
        if (selected.stage !== 'review') return;
        const candidateIds = selected.recipes?.map(recipe => recipe.candidate.id) ?? [];
        if (candidateIds.length === 0) {
          await this.patch(job.id, { stage: 'failed', error: 'No valid shorts candidates were found.' });
          return;
        }
        await this.prepareMaterialization(job.id, candidateIds);
        await this.createProjects(selected, candidateIds, signal, input.sourceMode === 'timeline' ? sourceInput : undefined, song);
      } finally {
        await Promise.all([
          temporaryProjectId ? this.deps.projects.delete(temporaryProjectId) : undefined,
          temporaryExportId ? this.deps.exports.discardTemporaryOutput(temporaryExportId) : undefined
        ]);
      }
    });
    return ok(job);
  }

  private async render(shortsJobId: string, projectId: string, width: number, height: number, signal: AbortSignal, options: StartExportOptions, burnAutomaticCaptions = true): Promise<{ jobId: string; path: string }> {
    signal.throwIfAborted();
    const even = (size: number): number => Math.max(2, Math.floor(size / 2) * 2);
    const scale = Math.min(1, 1920 / Math.max(width, height));
    const started = await this.deps.exports.startExportJob({ projectId, width: even(width * scale), height: even(height * scale), frameRate: 30,
      subtitleDelivery: { burnAutomaticCaptions, sidecarFormat: 'none' } }, options);
    if (!started.ok) throw new Error(started.error.message);
    const jobId = started.value.id;
    try {
      const settled = await observeExportJob(this.deps.exports, jobId, signal,
        percent => this.renderProgress.set(shortsJobId, percent), this.deps.pollMs);
      if (!settled.ok) throw new Error(settled.error.message);
      const output = await this.deps.exports.completedOutput({ jobId });
      if (!output.ok) {
        const state = settled.value.state;
        throw new Error(state.kind === 'failed' ? state.reason : output.error.message);
      }
      return { jobId, path: output.value };
    } finally {
      this.renderProgress.delete(shortsJobId);
      if (!this.deps.exports.isSettled(jobId)) {
        await this.deps.exports.cancelExportJob({ jobId });
        while (!this.deps.exports.isSettled(jobId)) await this.delay();
      }
    }
  }
  private async select(id: string, input: ShortsStartInput, asset: MediaAsset, existing: readonly SubtitleCue[] | undefined, signal: AbortSignal, referenceTranscript?: string): Promise<void> {
    let transcriptionId: string | undefined;
    try {
      const opened = await this.deps.assets.openPlaybackSource(input.projectId, asset.id);
      if (!opened) throw new Error('Source unavailable.');
      let sourceSha256: string;
      try { sourceSha256 = (await hashExportOutput(opened.filePath)).sha256; }
      finally { await opened.file.close(); }
      const measured = await this.deps.measureSource(input.projectId, asset.id);
      signal.throwIfAborted();
      if (!Number.isSafeInteger(measured.durationMs) || measured.durationMs <= 0 || !Number.isSafeInteger(measured.width) || !Number.isSafeInteger(measured.height) || measured.width <= 0 || measured.height <= 0) throw new Error('Source measurement unavailable.');
      const cue = input.visualCue?.trim();
      // With a cue the picture decides. Gym music would otherwise be transcribed and its lyrics chosen from.
      let cues = cue ? [] : existing ?? [];
      if (!cue && cues.length === 0 && measured.hasSoundTrack !== false) {
        const runtime = await this.deps.transcription.runtimeStatus();
        signal.throwIfAborted();
        if (!runtime.ready) {
          await this.patch(id, { stage: 'failed', failureKind: 'configuration', errorCode: 'transcription_not_configured', error: 'Configure the local whisper.cpp executable and model in Settings before creating shorts.' });
          return;
        }
        await this.patch(id, { stage: 'transcribing' });
        const response = await this.deps.transcription.start({ projectId: input.projectId, assetId: input.assetId, language: 'auto' });
        if (!response.ok) {
          await this.patch(id, { stage: 'failed', failureKind: 'transcription', errorCode: 'transcription_failed', error: response.error.message });
          return;
        }
        transcriptionId = response.value.id;
        for (;;) {
          if (signal.aborted) this.deps.transcription.cancel(transcriptionId);
          const transcriptionSettled = this.deps.transcription.isSettled(transcriptionId);
          const transcription = this.deps.transcription.get(transcriptionId);
          if (!transcription) throw new Error('Transcription missing.');
          await this.patch(id, { transcription: { jobId: transcriptionId, status: transcription.status, progressPercent: transcription.progressPercent } });
          if (transcriptionSettled) {
            signal.throwIfAborted();
            if (transcription.errorCode === 'no_spoken_segments' || transcription.errorCode === 'no_audio_track') break;
            if (transcription.status !== 'completed' || !transcription.draft) {
              await this.patch(id, { stage: 'failed', failureKind: 'transcription', errorCode: 'transcription_failed', error: transcription.error ?? 'Local transcription produced no speech.' });
              return;
            }
            const freshCues = transcription.draft.cues;
            const validated = freshCues.length ? parseSubtitleCues(freshCues) : [];
            // Validate every cue before clipping so out-of-source cues cannot hide other malformed data.
            if (!validated || validated.some((cue, index) => cue.id !== freshCues[index]?.id)) {
              await this.patch(id, { stage: 'failed', failureKind: 'transcription', errorCode: 'transcription_failed',
                error: 'Local transcription returned invalid subtitle cues.' });
              return;
            }
            cues = freshCues.flatMap(cue => {
              if (cue.startMs >= measured.durationMs) return [];
              return [cue.endMs > measured.durationMs ? { ...cue, endMs: measured.durationMs } : cue];
            });
            break;
          }
          await this.delay();
        }
      }
      signal.throwIfAborted();
      const usable = usableRanges({ ...(asset.leftOut ? { leftOut: asset.leftOut } : {}), metadata: { durationMs: measured.durationMs } as MediaAsset['metadata'] });
      cues = cues.filter(item => !touchesLeftOut(asset, item.startMs, item.endMs));
      await this.patch(id, { stage: 'selecting', captions: cues });
      let seen: ShortsSelectionResult | undefined;
      if (cues.length === 0) {
        try {
          seen = await this.findBySight(id, { ...input, ...(asset.leftOut ? { leftOut: asset.leftOut } : {}) }, cue, measured, signal);
        } catch (error) {
          signal.throwIfAborted();
          await this.patch(id, { stage: 'failed', failureKind: 'configuration', errorCode: 'visual_cue_failed',
            error: error instanceof VisualCueError ? error.message : 'The footage could not be looked at. Check that the selected model is available and can see images, and that FFmpeg is ready.' });
          return;
        }
      }
      let sceneCuts: readonly number[] = [];
      if (!seen && cues.length === 0 && this.deps.detectSceneCuts) {
        try {
          sceneCuts = await this.deps.detectSceneCuts(input.projectId, asset.id, measured.durationMs, signal);
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof MediaProcessError) || error.kind === 'cancelled') throw error;
          if (error.kind === 'runtime-unavailable') {
            await this.patch(id, { stage: 'failed', failureKind: 'configuration', errorCode: 'scene_runtime_unavailable',
              error: 'Configure a working local FFmpeg executable in Settings to analyze video scenes.' });
            return;
          }
          if (error.kind === 'invalid-media') {
            await this.patch(id, { stage: 'failed', failureKind: 'media', errorCode: 'scene_media_invalid',
              error: 'FFmpeg could not analyze the video stream. Check that the video plays or reimport a readable copy.' });
            return;
          }
          // If analysis reaches its resource limit, use measured video duration.
        }
      }
      signal.throwIfAborted();
      try {
        let selection: ShortsSelectionResult;
        if (seen) {
          selection = seen;
        } else if (cues.length === 0) {
          selection = selectVisualShorts(measured.durationMs, sceneCuts, input, usable);
        } else {
          // Wait for provider settlement too: selection cancellation races alone do not prove transport cleanup.
          let providerWork: Promise<unknown> | undefined;
          const provider = this.deps.providerFor(input);
          const tracked: ShortsSelectionProvider = (selectionInput, providerSignal) => (providerWork = provider(selectionInput, providerSignal));
          try {
            selection = await selectShortsCandidates({ sourceAssetId: asset.id, sourceDurationMs: measured.durationMs, transcript: cues, sceneClues: [],
              ...(referenceTranscript ? { referenceTranscript } : {}),
              ...(input.referenceNotes ? { referenceNotes: input.referenceNotes } : {}),
              ...(input.requestedCount === undefined ? {} : { requestedCount: input.requestedCount }),
              ...(input.minDurationMs === undefined ? {} : { minDurationMs: input.minDurationMs }),
              ...(input.maxDurationMs === undefined ? {} : { maxDurationMs: input.maxDurationMs }) }, tracked, signal);
          } finally { await providerWork?.catch(() => undefined); }
          // Speech can go on after a part that was left out. The export drops that part, so what stays has to be long enough.
          const staying = selection.candidates.filter(({ startMs, endMs }) => !touchesLeftOut(asset, startMs, endMs) ||
            rangesLength(usable.map(part => ({ startMs: Math.max(startMs, part.startMs), endMs: Math.min(endMs, part.endMs) })).filter(part => part.endMs > part.startMs)) >= (input.minDurationMs ?? CUE_CLIP_LIMITS.minDurationMs));
          if (staying.length < selection.candidates.length) selection = { ...selection, candidates: staying, status: 'insufficient-evidence', warnings: [...selection.warnings, 'Some parts were dropped because too little of them remains after what was left out under Remove people.'] };
        }
        signal.throwIfAborted();
        const job = this.jobs.get(id)!;
        const recipes: ShortsRecipe[] = selection.candidates.map(candidate => ({ version: 1, sourceProjectId: job.sourceProjectId, sourceAssetId: job.sourceAssetId, sourceDurationMs: measured.durationMs, sourceSha256, sourceDimensions: { width: measured.width, height: measured.height },
          candidate, evidenceSnapshot: cues.filter(cue => cue.startMs < candidate.endMs && cue.endMs > candidate.startMs), output: { width: 1080, height: 1920, frameRate: 30, fit: candidate.focus && !input.wholePicture ? 'cover' : 'contain' },
          ...(seen && this.deps.extractSection ? { section: sectionAround(candidate, usable) } : {}), createdAt: new Date().toISOString() }));
        await this.patch(id, { stage: 'review', selection, recipes });
      } catch (error) {
        signal.throwIfAborted();
        const configuration = error instanceof Error && /missing|connect.*settings|authentication|unavailable for Edit Agent/i.test(error.message);
        await this.patch(id, { stage: 'failed', failureKind: configuration ? 'configuration' : 'provider', errorCode: configuration ? 'llm_not_configured' : 'provider_failed', error: configuration ? 'Connect the selected model provider in Settings.' : 'The selected model failed or returned invalid evidence. Retry with a configured model.' });
      }
    } finally {
      if (transcriptionId && !this.deps.transcription.isSettled(transcriptionId)) {
        this.deps.transcription.cancel(transcriptionId);
        while (!this.deps.transcription.isSettled(transcriptionId)) await this.delay();
      }
    }
  }
  /** Undefined when there is no cue and this computer cannot look at footage, so the caller can fall back. */
  private async findBySight(id: string, input: ShortsStartInput & Pick<MediaAsset, 'leftOut'>, cue: string | undefined, measured: { durationMs: number; width: number; height: number }, signal: AbortSignal): Promise<ShortsSelectionResult | undefined> {
    if (!this.deps.findCueClips) {
      if (cue) throw new VisualCueError('Choosing clips from the picture is unavailable.');
      return undefined;
    }
    try {
      this.footageProgress.set(id, 0);
      const result = await this.deps.findCueClips({ ...input, visualCue: cue ?? DEFAULT_VISUAL_CUE, ...(cue || input.requestedCount ? {} : { requestedCount: 4 }) }, measured, signal,
        fraction => this.footageProgress.set(id, measuredToolPercent(fraction, 1) ?? 0));
      return cue || result.candidates.length > 0 ? result : undefined;
    } catch (error) {
      signal.throwIfAborted();
      if (cue) throw error;
      return undefined;
    } finally { this.footageProgress.delete(id); }
  }
  async get(payload: unknown): Promise<ApiResponse<ShortsJob>> {
    const input = parseShortsAction(payload);
    if (!input) return fail('INVALID_INPUT', 'A valid shorts job id is required.');
    await this.load();
    const job = this.jobs.get(input.jobId);
    const percent = this.renderProgress.get(input.jobId);
    const looked = this.footageProgress.get(input.jobId);
    return job ? ok(structuredClone({ ...job, ...(percent === undefined ? {} : { renderProgressPercent: percent }), ...(looked === undefined ? {} : { footageProgressPercent: looked }) })) : fail('JOB_NOT_FOUND', 'The shorts run was not found.');
  }
  async list(payload: unknown): Promise<ApiResponse<readonly ShortsJob[]>> {
    if (!isPlainRecord(payload) || !hasAllowedKeys(payload, ['projectId']) || !isShortsId(payload.projectId)) return fail('INVALID_INPUT', 'A project id is required.');
    await this.load();
    return ok(structuredClone([...this.jobs.values()].filter(job => job.sourceProjectId === payload.projectId).sort((a, b) => b.createdAt.localeCompare(a.createdAt))));
  }
  async cancel(payload: unknown): Promise<ApiResponse<{ accepted: boolean }>> {
    const input = parseShortsAction(payload);
    if (!input) return fail('INVALID_INPUT', 'A valid shorts job id is required.');
    await this.load();
    const job = this.jobs.get(input.jobId);
    if (!job) return fail('JOB_NOT_FOUND', 'The shorts run was not found.');
    const active = this.active.get(job.id);
    if (!active || active.settling) return ok({ accepted: false });
    active.controller.abort();
    await this.patch(job.id, { stage: 'cancelling', cleanupComplete: false });
    return ok({ accepted: true });
  }
  async materialize(payload: unknown): Promise<ApiResponse<ShortsJob>> {
    if (this.shuttingDown) return fail('INVALID_INPUT', 'OpenScene is shutting down.');
    const input = parseShortsAction(payload, 'candidateIds');
    if (!input) return fail('INVALID_INPUT', `Choose one to ${CUE_CLIP_LIMITS.maxCount} distinct candidates.`);
    await this.load();
    const job = this.jobs.get(input.jobId);
    if (!job) return fail('JOB_NOT_FOUND', 'The shorts run was not found.');
    if (this.active.has(job.id) || job.stage !== 'review' || !job.recipes || input.ids.some(id => !job.recipes?.some(recipe => recipe.candidate.id === id))) return fail('INVALID_INPUT', 'Wait for selection and review valid candidates before creating projects.');
    await this.prepareMaterialization(job.id, input.ids);
    this.launch(job, signal => this.createProjects(job, input.ids, signal));
    return ok(structuredClone(this.jobs.get(job.id)!));
  }

  private async prepareMaterialization(id: string, candidateIds: readonly string[]): Promise<void> {
    await this.patch(id, { stage: 'creating', cleanupComplete: false, items: candidateIds.map(candidateId => ({ candidateId, status: 'creating' })) });
  }

  private async createProjects(job: ShortsJob, candidateIds: readonly string[], signal: AbortSignal, timelineSource?: ShortsStartInput, song?: MediaAsset): Promise<void> {
    let sourceSha256: string | undefined;
    for (const [index, candidateId] of candidateIds.entries()) {
      if (signal.aborted) break;
      const recipe = job.recipes!.find(item => item.candidate.id === candidateId)!;
      let resultProjectId: string | undefined, exportJobId: string | undefined;
      try {
        const projectId = timelineSource?.projectId ?? job.sourceProjectId;
        const assetId = timelineSource?.assetId ?? job.sourceAssetId;
        const source = await this.deps.assets.openPlaybackSource(projectId, assetId);
        if (!source) throw new Error('Source unavailable.');
        try {
          const sourceAsset = await this.deps.projects.getAsset(projectId, assetId);
          if (!sourceAsset) throw new Error('Source missing.');
          if (recipe.section && touchesLeftOut(sourceAsset, recipe.section.startMs, recipe.section.endMs)) throw new Error('This part was left out under Remove people in the meantime. Look for clips again.');
          signal.throwIfAborted();
          const name = `Short ${index + 1}`;
          const project = timelineSource ? await this.deps.projects.createShortsChild(job.sourceProjectId, name, job.id) : await this.deps.projects.create({ name });
          resultProjectId = project.id;
          if (recipe.section && this.deps.extractSection) {
            // Checked once: the parts all come from the same open file.
            sourceSha256 ??= (await hashExportOutput(source.filePath)).sha256;
            if (sourceSha256 !== recipe.sourceSha256) throw new Error('Source changed since selection; select again.');
          }
          const section = recipe.section && this.deps.extractSection ? await this.deps.extractSection(source.filePath, recipe.section, signal) : undefined;
          let imported: MediaAsset;
          try {
            imported = await this.deps.assets.import({ projectId: project.id, sourcePath: section?.path ?? source.filePath, displayName: sourceAsset.displayName, kind: 'video', mimeType: section ? 'video/mp4' : sourceAsset.mimeType });
          } finally { await section?.discard(); }
          const copied = await this.deps.assets.openPlaybackSource(project.id, imported.id);
          if (!copied) throw new Error('Copy unavailable.');
          try {
            if (!section && (await hashExportOutput(copied.filePath)).sha256 !== recipe.sourceSha256) throw new Error('Source changed since selection; select again.');
          } finally { await copied.file.close(); }
          signal.throwIfAborted();
          const placed = section ? withinSection(recipe, await this.deps.measureSource(project.id, imported.id)) : recipe;
          const asset = await this.deps.assets.updateMetadata({ projectId: project.id, assetId: imported.id, ...placed.sourceDimensions, durationMs: placed.sourceDurationMs });
          if (!section && sourceAsset.leftOut) await this.deps.projects.saveLeftOut(project.id, new Map([[imported.id, sourceAsset.leftOut]]));
          const timeline = buildShortsTimeline(asset, placed, song && await this.copySong(job.sourceProjectId, song, project.id));
          signal.throwIfAborted();
          if (timelineSource) {
            await this.deps.projects.saveTimeline(project.id, timeline);
            const rendered = await this.render(job.id, project.id, recipe.output.width, recipe.output.height, signal, { ownerProjectId: job.sourceProjectId });
            exportJobId = rendered.jobId;
            signal.throwIfAborted();
            await copyFile(rendered.path, join(await this.deps.projects.resolveDirectory(project.id), 'short.mp4'), constants.COPYFILE_EXCL);
          }
          await this.deps.projects.saveShortsEdit(project.id, job.sourceProjectId, timeline, () => signal.throwIfAborted(),
            timelineSource ? job.id : undefined, job.outputMode !== 'edit-tabs');
          await this.item(job.id, candidateId, { status: exportJobId ? 'completed' : 'ready', resultProjectId: project.id, ...(exportJobId ? { exportJobId } : {}) });
          resultProjectId = undefined; // Ownership transferred to the saved successful result.
          this.deps.onChildSaved?.(project.id);
        } finally { await source.file.close(); }
      } catch (error) {
        // The short was not kept, so its video must not stay in the user's folder.
        if (resultProjectId && exportJobId) await this.deps.exports.discardTemporaryOutput(exportJobId).catch(() => undefined);
        if (resultProjectId) await this.deps.projects.delete(resultProjectId);
        await this.item(job.id, candidateId, { status: signal.aborted ? 'cancelled' : 'failed', error: signal.aborted ? 'Cancelled.' : error instanceof Error && !('code' in error) ? error.message : 'The shorts files could not be saved in the project folder.' });
      }
    }
    if (signal.aborted) {
      for (const item of this.jobs.get(job.id)!.items) if (item.status === 'creating') await this.item(job.id, item.candidateId, { status: 'cancelled' });
    } else await this.finish(job.id);
  }

  /** Every short keeps its own copy, like it does of the video. */
  private async copySong(sourceProjectId: string, song: MediaAsset, projectId: string): Promise<MediaAsset> {
    const source = await this.deps.assets.openPlaybackSource(sourceProjectId, song.id);
    if (!source) throw new Error('The song is no longer available. Choose it again.');
    try {
      const copy = await this.deps.assets.import({ projectId, sourcePath: source.filePath, displayName: song.displayName, kind: 'audio', mimeType: song.mimeType });
      return await this.deps.assets.updateMetadata({ projectId, assetId: copy.id, durationMs: song.metadata!.durationMs });
    } finally { await source.file.close(); }
  }

  private async item(id: string, candidateId: string, patch: Partial<ShortsItem>): Promise<void> {
    await this.patch(id, { items: this.jobs.get(id)!.items.map(item => item.candidateId === candidateId ? { ...item, ...patch } : item) });
  }
  private async finish(id: string): Promise<void> {
    const items = this.jobs.get(id)!.items;
    const successful = items.filter(item => item.status === 'ready' || item.status === 'completed').length;
    await this.patch(id, { stage: successful === items.length ? 'completed' : successful ? 'partial' : 'failed' });
  }
  async export(payload: unknown): Promise<ApiResponse<ShortsJob>> {
    if (this.shuttingDown) return fail('INVALID_INPUT', 'OpenScene is shutting down.');
    const input = parseShortsAction(payload, 'resultProjectIds');
    if (!input) return fail('INVALID_INPUT', 'Choose distinct created result projects.');
    await this.load();
    const parent = this.jobs.get(input.jobId);
    if (!parent) return fail('JOB_NOT_FOUND', 'The shorts run was not found.');
    const items = parent.items.filter(item => item.resultProjectId && input.ids.includes(item.resultProjectId));
    if (this.active.has(parent.id) || items.length !== input.ids.length) return fail('INVALID_INPUT', 'Choose result projects belonging to this settled run.');
    const job: ShortsJob = { ...this.fresh(parent.sourceProjectId, parent.sourceAssetId, 'exporting'), parentJobId: parent.id,
      ...(parent.outputMode === undefined ? {} : { outputMode: parent.outputMode }),
      items: items.map(item => ({ candidateId: item.candidateId, resultProjectId: item.resultProjectId!, status: 'exporting' })), ...(parent.recipes ? { recipes: parent.recipes } : {}) };
    await this.save(job);
    this.launch(job, async signal => {
      for (const item of job.items) {
        if (signal.aborted) break;
        let exportId: string | undefined;
        try {
          const response = await this.deps.exports.startExportJob({ projectId: item.resultProjectId!, width: 1080, height: 1920, frameRate: 30 });
          if (!response.ok) {
            await this.item(job.id, item.candidateId, { status: 'failed', error: response.error.message });
            continue;
          }
          exportId = response.value.id;
          await this.item(job.id, item.candidateId, { exportJobId: exportId });
          for (;;) {
            if (signal.aborted) await this.deps.exports.cancelExportJob({ jobId: exportId });
            const result = await this.deps.exports.getExportJob({ jobId: exportId });
            if (!result.ok) throw new Error('Export missing.');
            const state = result.value.state;
            if (state.kind === 'running' && state.progress.processedMs > 0) {
              const percent = measuredToolPercent(state.progress.processedMs, state.progress.durationMs);
              if (percent !== undefined) this.renderProgress.set(job.id, percent);
            }
            if (this.deps.exports.isSettled(exportId)) {
              await this.item(job.id, item.candidateId, { status: result.value.state.kind === 'completed' ? 'completed' : result.value.state.kind === 'cancelled' ? 'cancelled' : 'failed',
                ...(result.value.state.kind === 'failed' ? { error: 'The local export failed. Inspect its export job for details.' } : {}) });
              break;
            }
            await this.delay();
          }
        } catch {
          await this.item(job.id, item.candidateId, { status: signal.aborted ? 'cancelled' : 'failed', error: 'The local export could not be completed.' });
        } finally {
          this.renderProgress.delete(job.id);
          if (exportId && !this.deps.exports.isSettled(exportId)) {
            await this.deps.exports.cancelExportJob({ jobId: exportId });
            while (!this.deps.exports.isSettled(exportId)) await this.delay();
          }
        }
      }
      if (signal.aborted) {
        for (const item of this.jobs.get(job.id)!.items) if (item.status === 'exporting') await this.item(job.id, item.candidateId, { status: 'cancelled' });
      } else await this.finish(job.id);
    });
    return ok(job);
  }
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const run of this.active.values()) if (!run.settling) run.controller.abort();
    await Promise.all([...this.active.values()].map(run => run.promise));
    await Promise.all([...this.writes.values()]);
  }
}

/** Some room around a clip to make it longer by hand, but none of what was left out. */
function sectionAround({ startMs, endMs }: { readonly startMs: number; readonly endMs: number }, usable: readonly { readonly startMs: number; readonly endMs: number }[]): { readonly startMs: number; readonly endMs: number } {
  const part = usable.find(item => item.startMs <= startMs && item.endMs >= endMs) ?? { startMs, endMs };
  return { startMs: Math.max(part.startMs, startMs - SECTION_ROOM_MS), endMs: Math.min(part.endMs, endMs + SECTION_ROOM_MS) };
}

/** The same moments, counted from the start of the part that was cut out. */
function withinSection(recipe: ShortsRecipe, measured: { readonly durationMs: number; readonly width: number; readonly height: number }): ShortsRecipe {
  const offset = recipe.section!.startMs, { candidate } = recipe;
  return { ...recipe, sourceDurationMs: measured.durationMs, sourceDimensions: { width: measured.width, height: measured.height }, evidenceSnapshot: [],
    candidate: { ...candidate, startMs: candidate.startMs - offset, endMs: Math.min(measured.durationMs, candidate.endMs - offset) } };
}

/** One untouched recording. It can be read directly, without rendering an hour of timeline first and losing sharpness. */
function isWholeAsset(timeline: TimelineDocument, asset: MediaAsset): boolean {
  const clips = timeline.tracks.flatMap(track => track.clips), clip = clips[0];
  return clips.length === 1 && clip!.assetId === asset.id && !timeline.titles?.length && clip!.timelineStartMs === 0 && clip!.sourceStartMs === 0 && clip!.keyframes.length === 0 &&
    Math.abs(clip!.sourceEndMs - (asset.metadata?.durationMs ?? clip!.sourceDurationMs)) < 100 &&
    Object.entries(clip!.effects).every(([name, value]) => ['scale', 'positionX', 'positionY'].includes(name) || value === (DEFAULT_CLIP_EFFECTS as Record<string, unknown>)[name]);
}
