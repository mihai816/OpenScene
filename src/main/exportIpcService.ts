import { dirname, join } from 'node:path';
import { audioProbeArgs, probeSaysAudible } from '../shared/audibleAssets';
import type { ApiResponse } from '../shared/models';
import { EXPORT_DEFAULTS, footageFrameRate, type LocalExportJob, type LocalFfmpegRuntimeStatus, type StartExportJobInput } from '../shared/exportTypes';
import { createDeliveryProvenance } from '../shared/exportProvenance';
import {
  DEFAULT_METADATA_PRIVACY_MODE,
  mergeMetadataTagInventories,
  verifyMetadataPrivacy,
  type MetadataPrivacyMode,
  type MetadataPrivacyVerification,
  type MetadataTagInventory
} from '../shared/metadataPrivacy';
import { createSubtitleSidecar, DEFAULT_SUBTITLE_DELIVERY, timelineForSubtitleDelivery, type SubtitleDelivery, type SubtitleSidecar } from '../shared/subtitleDelivery';
import { moveLongFilterToScript } from './ffmpegFilterScript';
import { prepareTimelineTitleFonts } from './timelineTitleFonts';
import { timelineWithoutAudioTracks } from '../shared/exportSound';
import { timelineWithoutLeftOut } from '../shared/leftOut';
import { parseExportJobActionInput, parseStartExportJobInput } from '../shared/exportValidators';
import { outputFrameFor } from '../shared/outputFrame';
import type { LocalProjectSnapshot, TimelineDocument } from '../shared/timelineTypes';
import { shownTimeline } from '../shared/trackVisibility';
import type { OpenedAssetPlaybackSource } from './assetLibraryStore';
import { ExportAssetStagingError, removeExportStaging, stageExportAssets, type StagedExportAssets } from './exportAssetStaging';
import { preflightExport, preflightSummary } from '../shared/exportPreflight';
import { reviewExport, type ExportPromise } from '../shared/exportReview';
import { measureExportedFile } from './exportMeasurement';
import { inspectFfmpegEncoders, runFfmpegPreparationProbe } from './ffmpegEncoders';
import { hardwareEncodedExportArgs, type H264EncodingFrame } from './ffmpegHardwareEncoding';
import { missingFfmpegEncoders } from '../shared/ffmpegExportCapabilities';
import { discoverFfmpeg, type FfmpegDiscoveryResult } from './ffmpegDiscovery';
import { startFfmpegExportProcess, type FfmpegExecution, type StartFfmpegExportProcessInput } from './ffmpegExportProcess';
import { compileFfmpegTimeline, FfmpegTimelineError } from './ffmpegTimelineCompiler';
import { ExportFolderError, type ExportFolder } from './exportFolder';
import { ExportJobStore } from './exportJobStore';
import { ExportOutputError, hashExportOutput, prepareExportOutputPath, readCompletedExport, removeExportOutput, validateExportOutput, writeExportProvenanceSidecar, writeExportSubtitleSidecar } from './exportOutputFiles';
import { inspectContainerMetadata, type InspectContainerMetadataInput } from './containerMetadataInspection';
import { fail, ok } from './ipcResponses';
import { FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE, FFMPEG_CAPTION_UNAVAILABLE, supportsCaptionRendering } from './ffmpegCaptionReadiness';

type ProjectReader = {
  open(projectId: string): Promise<LocalProjectSnapshot | null>;
};

type AssetReader = {
  openPlaybackSource(projectId: string, assetId: string): Promise<OpenedAssetPlaybackSource | null>;
};

type ExportIpcServiceDependencies = {
  readonly projects: ProjectReader;
  readonly assets: AssetReader;
  readonly jobs: ExportJobStore;
  /** The app's own folder: working copies, temporary videos, and exports from before a folder could be chosen. */
  readonly exportsRoot: string;
  /** Where finished videos go. Without it they go to `exportsRoot`. */
  readonly folder?: Pick<ExportFolder, 'directoryFor' | 'usedDirectories'>;
  readonly discoverFfmpeg?: () => Promise<FfmpegDiscoveryResult>;
  readonly startProcess?: (input: StartFfmpegExportProcessInput) => FfmpegExecution;
  readonly runInBackground?: (task: () => Promise<void>) => void;
  readonly openPath?: (path: string) => Promise<string>;
  readonly revealPath?: (path: string) => void;
  readonly now?: () => Date;
  readonly inspectContainerMetadata?: (input: InspectContainerMetadataInput) => Promise<MetadataTagInventory>;
  readonly inspectCaptionSupport?: (executablePath: string) => Promise<boolean>;
  readonly inspectEncoders?: (executablePath: string) => Promise<string>;
  /** Pictures a second in a video file. Left out, the files are asked, except under a stand-in process. */
  readonly readFrameRate?: (executablePath: string, filePath: string) => Promise<number | undefined>;
  /** A finished video the user keeps, not one the app makes for itself. */
  readonly onExported?: (projectId: string, at: Date) => void;
  readonly selectGpuEncoder?: (executablePath: string, frame: H264EncodingFrame) => Promise<readonly string[] | null>;
};

/** Known only to the main process, never part of a request from the window. */
export type StartExportOptions = {
  /** The app deletes this video itself, so it stays out of the user's folders. */
  readonly temporary?: boolean;
  /** The project whose folder gets the video, when the exported one is not linked to it yet. */
  readonly ownerProjectId?: string;
};

type PreparedExport = {
  readonly executablePath: string;
  readonly outputDirectory: string;
  readonly outputPath: string;
  readonly args: readonly string[];
  readonly durationMs: number;
  readonly stagingDirectory: string;
  readonly stagedAssetPaths: ReadonlyMap<string, string>;
  /** What this run promises the file will be, to be checked against it after. */
  readonly promise: ExportPromise;
  readonly sidecar?: SubtitleSidecar;
  /** The saved project, including anything this file leaves out. */
  readonly project: LocalProjectSnapshot;
  readonly subtitleDelivery: SubtitleDelivery;
  readonly metadataPrivacyMode: MetadataPrivacyMode;
  readonly excludedAudioTrackIds?: readonly string[];
};

class MetadataPrivacyVerificationError extends Error {
  override readonly name = 'MetadataPrivacyVerificationError';
}

type PrepareExportInput = {
  readonly jobId: string;
  readonly request: StartExportJobInput;
  /** The saved project. */
  readonly savedProject: LocalProjectSnapshot;
  /** The same project without the tracks this file leaves out. */
  readonly project: LocalProjectSnapshot;
  readonly executablePath: string;
  readonly options: StartExportOptions;
};

function exportFailureReason(error: unknown): string {
  if (error instanceof FfmpegTimelineError) {
    return error.message;
  }
  if (error instanceof ExportOutputError) {
    return 'The export output could not be written safely.';
  }
  if (error instanceof ExportAssetStagingError || error instanceof ExportFolderError) {
    return error.message;
  }
  if (error instanceof MetadataPrivacyVerificationError) {
    return error.message;
  }
  return 'The local FFmpeg export failed.';
}

export class ExportIpcService {
  private readonly completedOutputs = new Map<string, string>();
  private readonly recoveredJobs = new Map<string, LocalExportJob>();
  private async findJob(jobId: string): Promise<LocalExportJob | null> {
    const current = this.dependencies.jobs.get(jobId) ?? this.recoveredJobs.get(jobId);
    if (current) return current;
    const restored = await this.recover(jobId);
    if (!restored) return null;
    this.recoveredJobs.set(jobId, restored.job);
    return restored.job;
  }
  /** Looks in every folder that videos were saved in. */
  private async recover(jobId: string): ReturnType<typeof readCompletedExport> {
    const used = await this.dependencies.folder?.usedDirectories().catch(() => []) ?? [];
    for (const directory of new Set([this.dependencies.exportsRoot, ...used])) {
      const restored = await readCompletedExport(directory, jobId);
      if (!restored) continue;
      this.completedOutputs.set(jobId, restored.outputPath);
      return restored;
    }
    return null;
  }
  private readonly activeExecutions = new Map<string, FfmpegExecution>();
  private readonly pendingJobs = new Set<string>();
  private cancellationGeneration = 0;
  private shuttingDown = false;
  private readonly discover: () => Promise<FfmpegDiscoveryResult>;
  private readonly startProcess: (input: StartFfmpegExportProcessInput) => FfmpegExecution;
  private readonly runInBackground: (task: () => Promise<void>) => void;
  private readonly openPath: (path: string) => Promise<string>;
  private readonly revealPath: (path: string) => void;
  private readonly now: () => Date;
  private readonly inspectMetadata: (input: InspectContainerMetadataInput) => Promise<MetadataTagInventory>;

  constructor(private readonly dependencies: ExportIpcServiceDependencies) {
    this.discover = dependencies.discoverFfmpeg ?? discoverFfmpeg;
    this.startProcess = dependencies.startProcess ?? startFfmpegExportProcess;
    this.runInBackground = dependencies.runInBackground ?? ((task) => void task());
    this.openPath = dependencies.openPath ?? (async () => '');
    this.revealPath = dependencies.revealPath ?? (() => undefined);
    this.now = dependencies.now ?? (() => new Date());
    this.inspectMetadata = dependencies.inspectContainerMetadata ?? inspectContainerMetadata;
  }

  async startExportJob(payload: unknown, options: StartExportOptions = {}): Promise<ApiResponse<LocalExportJob>> {
    if (this.shuttingDown) return fail('EXPORT_UNAVAILABLE', 'OpenScene is shutting down.');
    const input = parseStartExportJobInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The export job payload was not valid.');
    }
    const generation = this.cancellationGeneration;
    let createdJob: LocalExportJob | null = null;
    try {
      const ffmpeg = await this.discover();
      if (generation !== this.cancellationGeneration) {
        return fail('EXPORT_UNAVAILABLE', 'The export was cancelled.');
      }
      if (ffmpeg.kind === 'unavailable') {
        return fail('EXPORT_UNAVAILABLE', ffmpeg.reason);
      }
      const savedProject = await this.dependencies.projects.open(input.projectId);
      if (generation !== this.cancellationGeneration) {
        return fail('EXPORT_UNAVAILABLE', 'The export was cancelled.');
      }
      if (savedProject === null) {
        return fail('PROJECT_NOT_FOUND', 'The project to export was not found.');
      }
      const timeline = timelineWithoutAudioTracks(savedProject.timeline, input.excludedAudioTrackIds ?? []);
      if (timeline === null) {
        return fail('EXPORT_REFUSED', 'A sound chosen to be left out is not an audio track of this project. Save the timeline and choose again.');
      }
      const shown = timelineWithoutLeftOut(timeline, savedProject.assets);
      if (shown === null) {
        return fail('EXPORT_REFUSED', 'Everything in this edit was left out under Remove people, so there is nothing to export. Change the choice there first.');
      }
      const project = shown === savedProject.timeline ? savedProject : { ...savedProject, timeline: shown };
      const delivery = input.subtitleDelivery ?? DEFAULT_SUBTITLE_DELIVERY;
      if (delivery.sidecarFormat !== 'none') {
        try {
          createSubtitleSidecar(project.timeline, delivery.sidecarFormat);
        } catch (error) {
          return fail('EXPORT_REFUSED', error instanceof Error ? error.message : 'The subtitle sidecar could not be prepared.');
        }
      }
      /*
        Whether this cut can be rendered at all, before anything is rendered.

        FFmpeg composites layers and holds stills, so the only things this can
        find on the desktop are the cut's own faults — media the project no
        longer has, a clip running past the end of its file — and those used to
        surface as a staging failure or as a frozen tail nobody was told about.
      */
      const problems = preflightExport({
        timeline: project.timeline,
        assets: project.assets,
        capabilities: { stills: true, layeredVideo: true }
      });
      if (problems.length > 0) {
        return fail('EXPORT_REFUSED', preflightSummary(problems));
      }
      const job = this.dependencies.jobs.create(project.id);
      createdJob = job;
      this.pendingJobs.add(job.id);
      const prepared = await this.prepareExport({
        jobId: job.id,
        request: input,
        savedProject,
        project,
        executablePath: ffmpeg.executablePath,
        options
      });
      if (this.dependencies.jobs.get(job.id)?.state.kind !== 'queued') {
        await Promise.all([removeExportOutput(prepared.outputPath), removeExportStaging(prepared.stagingDirectory)]);
        this.pendingJobs.delete(job.id);
        return fail('EXPORT_UNAVAILABLE', 'The export was cancelled.');
      }
      this.runInBackground(async () => {
        try {
          await this.runExport(job.id, prepared);
          if (!options.temporary && this.dependencies.jobs.get(job.id)?.state.kind === 'completed') this.dependencies.onExported?.(project.id, this.now());
        } finally {
          this.pendingJobs.delete(job.id);
        }
      });
      return ok(job);
    } catch (error: unknown) {
      const reason = error instanceof Error ? exportFailureReason(error) : 'The local FFmpeg export failed.';
      if (createdJob !== null && this.dependencies.jobs.get(createdJob.id)?.state.kind === 'queued') {
        this.dependencies.jobs.markFailed(createdJob.id, reason);
      }
      if (createdJob !== null) this.pendingJobs.delete(createdJob.id);
      return fail('EXPORT_UNAVAILABLE', reason);
    }
  }

  async getFfmpegRuntimeStatus(): Promise<ApiResponse<LocalFfmpegRuntimeStatus>> {
    const ffmpeg = await this.discover();
    if (ffmpeg.kind === 'unavailable') return ok({ kind: 'unavailable', reason: ffmpeg.reason });
    if (!await (this.dependencies.inspectCaptionSupport ?? supportsCaptionRendering)(ffmpeg.executablePath)) return ok({ kind: 'unavailable', reason: ffmpeg.kind === 'configured' ? FFMPEG_CONFIGURED_CAPTION_UNAVAILABLE : FFMPEG_CAPTION_UNAVAILABLE });
    return ok({ kind: ffmpeg.kind });
  }

  /** A cancelled job state is acceptance only; pending work owns files until this becomes true. */
  isSettled(jobId: string): boolean {
    return !this.pendingJobs.has(jobId) && !this.activeExecutions.has(jobId);
  }

  async getExportJob(payload: unknown): Promise<ApiResponse<LocalExportJob>> {
    const input = parseExportJobActionInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The export job lookup payload was not valid.');
    }
    const job = await this.findJob(input.jobId);
    return job === null ? fail('JOB_NOT_FOUND', 'The export job was not found.') : ok(job);
  }

  async cancelExportJob(payload: unknown): Promise<ApiResponse<{ readonly cancelled: boolean }>> {
    const input = parseExportJobActionInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The export cancellation payload was not valid.');
    }
    if (this.dependencies.jobs.get(input.jobId) === null) {
      return fail('JOB_NOT_FOUND', 'The export job was not found.');
    }
    const cancelled = this.dependencies.jobs.cancel(input.jobId);
    if (cancelled) {
      this.activeExecutions.get(input.jobId)?.cancel();
    }
    return ok({ cancelled });
  }

  async openExportResult(payload: unknown): Promise<ApiResponse<{ readonly opened: boolean }>> {
    const output = await this.completedOutput(payload);
    if (!output.ok) {
      return output;
    }
    const openError = await this.openPath(output.value);
    return openError.length > 0 ? fail('UNKNOWN_ERROR', 'The exported video could not be opened.') : ok({ opened: true });
  }

  async revealExportResult(payload: unknown): Promise<ApiResponse<{ readonly revealed: boolean }>> {
    const output = await this.completedOutput(payload);
    if (!output.ok) {
      return output;
    }
    this.revealPath(output.value);
    return ok({ revealed: true });
  }

  cancelAll(): void {
    // Invalidate requests still awaiting discovery or project loading, before
    // they have a job ID. Track later preparation/queued work until cleanup.
    this.cancellationGeneration += 1;
    for (const jobId of this.pendingJobs) {
      this.dependencies.jobs.cancel(jobId);
      this.activeExecutions.get(jobId)?.cancel();
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.cancelAll();
    while (this.pendingJobs.size > 0 || this.activeExecutions.size > 0) {
      await new Promise<void>(resolve => setTimeout(resolve, 25));
    }
  }

  /**
   * Asks FFmpeg which of these files actually have sound.
   *
   * One invocation per asset that maps the first audio stream and decodes none
   * of it, so the cost is a process start rather than a decode. Anything that
   * does not exit cleanly is taken as silent — losing the audio of a file
   * nothing could read costs a track that was already unreachable, while
   * guessing the other way costs the export.
   */
  private async audibleAssets(
    executablePath: string,
    assetPaths: ReadonlyMap<string, string>
  ): Promise<ReadonlySet<string>> {
    const audible = new Set<string>();
    await Promise.all(
      [...assetPaths].map(
        async ([assetId, assetPath]) => {
          const probe = await runFfmpegPreparationProbe(executablePath, audioProbeArgs(assetPath));
          if (probeSaysAudible(probe.exitCode)) audible.add(assetId);
        }
      )
    );
    return audible;
  }

  /** The rate the videos on the timeline were filmed at, when they agree. An export that names no rate keeps it. */
  private async footageRate(executablePath: string, timeline: TimelineDocument, project: LocalProjectSnapshot, assetPaths: ReadonlyMap<string, string>): Promise<number | undefined> {
    const read = this.dependencies.readFrameRate ?? (this.dependencies.startProcess === undefined ? async (ffmpegPath: string, filePath: string) => (await measureExportedFile({ ffmpegPath, filePath }))?.frameRate : undefined);
    if (!read) return undefined;
    const videos = new Set(project.assets.filter(asset => asset.kind === 'video').map(asset => asset.id));
    const shown = [...new Set(timeline.tracks.flatMap(track => track.clips.map(clip => clip.assetId)).filter(id => videos.has(id)))];
    return footageFrameRate(await Promise.all(shown.map(async id => { const path = assetPaths.get(id); return path ? read(executablePath, path).catch(() => undefined) : undefined; })));
  }

  private async prepareExport(input: PrepareExportInput): Promise<PreparedExport> {
    const { exportsRoot, folder } = this.dependencies;
    const outputDirectory = folder === undefined || input.options.temporary
      ? exportsRoot : await folder.directoryFor(input.options.ownerProjectId ?? input.savedProject.id);
    const outputPath = await prepareExportOutputPath(outputDirectory, input.jobId, outputDirectory === exportsRoot ? 'private' : 'shared');
    const dimensions = this.outputDimensions(input.request, input.project);
    let staged: StagedExportAssets | null = null;
    const assertPreparing = (): void => {
      if (this.dependencies.jobs.get(input.jobId)?.state.kind !== 'queued') {
        throw new ExportAssetStagingError('The export was cancelled.');
      }
    };
    try {
      assertPreparing();
      const delivery = input.request.subtitleDelivery ?? DEFAULT_SUBTITLE_DELIVERY;
      const metadataPrivacyMode = input.request.metadataPrivacyMode ?? DEFAULT_METADATA_PRIVACY_MODE;
      const exportTimeline = shownTimeline(timelineForSubtitleDelivery(input.project.timeline, delivery));
      const sidecar = delivery.sidecarFormat === 'none'
        ? undefined
        : createSubtitleSidecar(input.project.timeline, delivery.sidecarFormat, dimensions);
      staged = await stageExportAssets({
        assets: this.dependencies.assets,
        project: input.project,
        exportsRoot,
        jobId: input.jobId
      });
      assertPreparing();
      const audibleAssetIds = await this.audibleAssets(input.executablePath, staged.assetPaths);
      assertPreparing();
      const frameRate = input.request.frameRate ?? await this.footageRate(input.executablePath, exportTimeline, input.project, staged.assetPaths) ?? EXPORT_DEFAULTS.frameRate;
      assertPreparing();
      const { titleFontPaths, titleFontBytes } = await prepareTimelineTitleFonts(input.executablePath, exportTimeline.titles ?? []);
      assertPreparing();
      const compiled = compileFfmpegTimeline({
        timeline: exportTimeline,
        assetPaths: staged.assetPaths,
        // The compiler works from the timeline, which does not record what an
        // asset is; the project does. Without this a still is opened as a movie
        // and contributes one frame instead of its clip's length.
        stillAssetIds: new Set(
          input.project.assets.filter((asset) => asset.kind === 'image').map((asset) => asset.id)
        ),
        // Which assets have sound of their own. A video clip's audio used to be
        // dropped entirely, so a cut came out silent unless somebody had
        // separately placed an audio clip.
        //
        // Probed rather than assumed from the kind: a silent recording is an
        // ordinary thing to have on a timeline, and `[i:a:0]` on a source with
        // no audio stream fails the whole graph.
        audibleAssetIds,
        assetSizes: new Map(input.project.assets.map((asset) => [asset.id, asset.metadata] as const)),
        // Only looked for when there is something to draw: an export with no
        // titles must not fail because the machine has an unusual font layout.
        titleFontPaths,
        titleFontBytes,
        outputPath,
        ...dimensions,
        frameRate,
        metadataPrivacyMode
      });
      // A custom execution adapter supplies its own runtime. Production probes only
      // the encoders this exact compiled command needs (AAC is absent on silent cuts).
      if (this.dependencies.startProcess === undefined || this.dependencies.inspectEncoders !== undefined) {
        const encoders = await (this.dependencies.inspectEncoders ?? inspectFfmpegEncoders)(input.executablePath);
        assertPreparing();
        const missing = missingFfmpegEncoders(compiled.args, encoders);
        if (missing.length) throw new ExportAssetStagingError(`This FFmpeg build lacks required encoders: ${missing.join(', ')}. Configure VIDEO_TOOL_FFMPEG_PATH to a compatible build.`);
      }
      return {
        executablePath: input.executablePath,
        outputDirectory,
        outputPath,
        stagingDirectory: staged.directory,
        stagedAssetPaths: staged.assetPaths,
        args: await moveLongFilterToScript(input.executablePath, compiled.args, join(staged.directory, 'filter-graph.txt')),
        durationMs: compiled.durationMs,
        project: input.savedProject,
        subtitleDelivery: delivery,
        metadataPrivacyMode,
        ...(input.request.excludedAudioTrackIds?.length ? { excludedAudioTrackIds: input.request.excludedAudioTrackIds } : {}),
        promise: {
          widthPx: dimensions.width,
          heightPx: dimensions.height,
          frameRate,
          durationMs: compiled.durationMs,
          // What the graph actually carries, not what the timeline looks like
          // it should: a video clip whose source turned out to be silent maps
          // no audio, and a file with no sound is right in that case.
          hasSound: compiled.hasSound
        },
        ...(sidecar === undefined ? {} : { sidecar })
      };
    } catch (error: unknown) {
      await Promise.all([
        removeExportOutput(outputPath),
        ...(staged === null ? [] : [removeExportStaging(staged.directory)])
      ]);
      throw error;
    }
  }

  private outputDimensions(input: StartExportJobInput, project: LocalProjectSnapshot): { readonly width: number; readonly height: number } {
    if (input.width !== undefined && input.height !== undefined) {
      return { width: input.width, height: input.height };
    }
    // The same rule the editor previews and clip.fit scales against. Reading the
    // first asset instead gave an export its own idea of the frame.
    return outputFrameFor({ timeline: project.timeline, assets: project.assets });
  }

  private async verifyDeliveryMetadata(prepared: PreparedExport): Promise<MetadataPrivacyVerification> {
    try {
      const [sourceInventories, outputInventory] = await Promise.all([
        Promise.all([...prepared.stagedAssetPaths.values()].map((filePath) => this.inspectMetadata({
          ffmpegPath: prepared.executablePath,
          filePath
        }))),
        this.inspectMetadata({ ffmpegPath: prepared.executablePath, filePath: prepared.outputPath })
      ]);
      return verifyMetadataPrivacy(
        prepared.metadataPrivacyMode,
        mergeMetadataTagInventories(sourceInventories),
        outputInventory
      );
    } catch {
      const unchecked = { checked: false, fields: [] } as const;
      return verifyMetadataPrivacy(prepared.metadataPrivacyMode, unchecked, unchecked);
    }
  }

  private assertPrivacyCleanVerified(verification: MetadataPrivacyVerification): void {
    if (verification.mode !== 'privacy_clean') return;
    if (!verification.checked) {
      throw new MetadataPrivacyVerificationError(
        'Privacy Clean could not verify container metadata with FFprobe, so no delivery was kept.'
      );
    }
    if (!verification.ok) {
      const remaining = verification.afterFields.map((field) => field.label).join(', ');
      throw new MetadataPrivacyVerificationError(
        `Privacy Clean found personal container metadata remaining in the output: ${remaining}. No delivery was kept.`
      );
    }
  }

  private async runExport(jobId: string, prepared: PreparedExport): Promise<void> {
    if (this.dependencies.jobs.get(jobId)?.state.kind !== 'queued') {
      await Promise.all([removeExportOutput(prepared.outputPath), removeExportStaging(prepared.stagingDirectory)]);
      return;
    }
    this.dependencies.jobs.markRunning(jobId, prepared.durationMs);
    let subtitleOutputPath: string | undefined;
    let provenanceOutputPath: string | undefined;
    try {
      const isRunning = () => this.dependencies.jobs.get(jobId)?.state.kind === 'running';
      const encode = async (args: readonly string[]): Promise<void> => {
        const execution = this.startProcess({
          executablePath: prepared.executablePath,
          args,
          durationMs: prepared.durationMs,
          onProgress: progress => {
            if (isRunning()) this.dependencies.jobs.updateProgress(jobId, progress);
          }
        });
        this.activeExecutions.set(jobId, execution);
        await execution.completion;
      };
      const encoding = await this.dependencies.selectGpuEncoder?.(prepared.executablePath, prepared.promise).catch(() => null);
      if (!isRunning()) return;
      const gpuArgs = encoding ? hardwareEncodedExportArgs(prepared.args, encoding) : null;
      if (gpuArgs === null) {
        await encode(prepared.args);
      } else {
        try {
          console.info(`[OpenScene][Export] Using ${encoding?.[1]} for ${jobId}`);
          await encode(gpuArgs);
        } catch {
          if (!isRunning()) return;
          await removeExportOutput(prepared.outputPath);
          if (!isRunning()) return;
          this.dependencies.jobs.restartProgress(jobId, prepared.durationMs);
          console.info(`[OpenScene][Export] Retrying ${jobId} with libx264`);
          await encode(prepared.args);
        }
      }
      if (this.dependencies.jobs.get(jobId)?.state.kind !== 'running') {
        return;
      }
      const output = await validateExportOutput(prepared.outputDirectory, prepared.outputPath);
      const [measurement, metadataPrivacyVerification] = await Promise.all([
        measureExportedFile({ ffmpegPath: prepared.executablePath, filePath: prepared.outputPath }),
        this.verifyDeliveryMetadata(prepared)
      ]);
      this.assertPrivacyCleanVerified(metadataPrivacyVerification);
      const subtitleOutput = prepared.sidecar === undefined
        ? undefined
        : await writeExportSubtitleSidecar(prepared.outputDirectory, jobId, prepared.sidecar);
      subtitleOutputPath = subtitleOutput?.outputPath;
      /*
        Read the file back before calling it done.

        A zero exit and a file on disk is what every truncated, silent or
        dropped-layer export this project has shipped also produced. The file
        is measured and compared with what this run promised; a machine that
        cannot measure says so rather than passing it.
      */
      const review = reviewExport(
        prepared.promise,
        measurement
      );
      const checksum = await hashExportOutput(prepared.outputPath);
      if (checksum.fileSizeBytes !== output.fileSizeBytes) {
        throw new ExportOutputError('The MP4 changed before its provenance sidecar was created.');
      }
      const provenanceOutput = await writeExportProvenanceSidecar(
        prepared.outputDirectory,
        jobId,
        createDeliveryProvenance({
          project: prepared.project,
          exportedAt: this.now().toISOString(),
          width: prepared.promise.widthPx,
          height: prepared.promise.heightPx,
          frameRate: prepared.promise.frameRate,
          durationMs: prepared.promise.durationMs,
          subtitleDelivery: prepared.subtitleDelivery,
          metadataPrivacyMode: prepared.metadataPrivacyMode,
          metadataPrivacyVerification,
          ...(prepared.excludedAudioTrackIds === undefined ? {} : { excludedAudioTrackIds: prepared.excludedAudioTrackIds }),
          output: { fileName: output.fileName, fileSizeBytes: output.fileSizeBytes, sha256: checksum.sha256 }
        })
      );
      provenanceOutputPath = provenanceOutput.outputPath;
      this.dependencies.jobs.markCompleted(
        jobId,
        output.fileName,
        output.fileSizeBytes,
        review,
        subtitleOutput?.fileName,
        provenanceOutput.fileName,
        metadataPrivacyVerification
      );
      this.completedOutputs.set(jobId, prepared.outputPath);
    } catch (error: unknown) {
      if (this.dependencies.jobs.get(jobId)?.state.kind === 'running') {
        const reason = error instanceof Error ? exportFailureReason(error) : 'The local FFmpeg export failed.';
        this.dependencies.jobs.markFailed(jobId, reason);
      }
    } finally {
      this.activeExecutions.delete(jobId);
      const removePartialOutput = this.dependencies.jobs.get(jobId)?.state.kind === 'completed'
        ? Promise.resolve()
        : removeExportOutput(prepared.outputPath);
      const removePartialSubtitle = this.dependencies.jobs.get(jobId)?.state.kind === 'completed' || subtitleOutputPath === undefined
        ? Promise.resolve()
        : removeExportOutput(subtitleOutputPath);
      const removePartialProvenance = this.dependencies.jobs.get(jobId)?.state.kind === 'completed' || provenanceOutputPath === undefined
        ? Promise.resolve()
        : removeExportOutput(provenanceOutputPath);
      await Promise.all([removeExportStaging(prepared.stagingDirectory), removePartialOutput, removePartialSubtitle, removePartialProvenance]);
    }
  }

  async discardTemporaryOutput(jobId: string): Promise<void> {
    const path = this.completedOutputs.get(jobId);
    if (!path) return;
    await Promise.all([
      removeExportOutput(path),
      removeExportOutput(join(dirname(path), `${jobId}.provenance.json`))
    ]);
    this.completedOutputs.delete(jobId);
  }

  /** Main-process consumers only. Never return this path through IPC. */
  async completedOutput(payload: unknown): Promise<ApiResponse<string>> {
    const input = parseExportJobActionInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The export result action payload was not valid.');
    }
    const job = await this.findJob(input.jobId);
    const outputPath = this.completedOutputs.get(input.jobId);
    if (job?.state.kind !== 'completed' || outputPath === undefined) {
      return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video result is not available.');
    }
    try {
      await validateExportOutput(dirname(outputPath), outputPath);
      return ok(outputPath);
    } catch (error: unknown) {
      if (!(error instanceof Error)) {
        throw error;
      }
      // Deleting a project from the app moves its videos.
      const moved = await this.recover(input.jobId);
      if (moved) return ok(moved.outputPath);
      return fail('EXPORT_RESULT_UNAVAILABLE', 'The exported video result is not available.');
    }
  }
}
