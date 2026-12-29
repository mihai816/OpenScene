import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioProbeArgs } from '../../../shared/audibleAssets';
import { EXPORT_DEFAULTS } from '../../../shared/exportTypes';
import { timelineWithoutLeftOut } from '../../../shared/leftOut';
import { reelPreviewUrl } from '../../../shared/mediaPlaybackUrls';
import type { ApiResponse } from '../../../shared/models';
import { outputFrameFor } from '../../../shared/outputFrame';
import { REEL_VERSIONS } from '../shared/reelTemplateTypes';
import { timelineDurationMs } from '../../../shared/timelineLogic';
import type { LocalProjectSnapshot } from '../../../shared/timelineTypes';
import { shownTimeline } from '../../../shared/trackVisibility';
import type { OpenedAssetPlaybackSource } from '../../../main/assetLibraryStore';
import { confinedAssetPaths } from '../../../main/editedFrameRenderer';
import { run } from '../../../main/editPerception';
import { ExportAssetStagingError } from '../../../main/exportAssetStaging';
import { discoverFfmpeg } from '../../../main/ffmpegDiscovery';
import { moveLongFilterToScript } from '../../../main/ffmpegFilterScript';
import { hardwareEncodedExportArgs } from '../../../main/ffmpegHardwareEncoding';
import { compileFfmpegTimeline } from '../../../main/ffmpegTimelineCompiler';
import { fail, ok } from '../../../main/ipcResponses';
import { prepareTimelineTitleFonts } from '../../../main/timelineTitleFonts';

/** The versions of two presses. A few seconds of small video take about 2 MB. */
const KEPT_PREVIEWS = REEL_VERSIONS * 2;
/** Enough to compare versions beside each other. */
const PREVIEW_SHORT_SIDE = 360;

/** Draw the whole edit as the export would, only smaller and quicker. */
export async function renderSmallVideo(project: LocalProjectSnapshot, projectDirectory: string, outputPath: string, signal: AbortSignal): Promise<string | null> {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') return 'Set up FFmpeg in Settings first.';
  const { assets } = project, timeline = timelineWithoutLeftOut(project.timeline, assets);
  if (!timeline) return 'Everything in this version was left out under Remove people.';
  const frame = outputFrameFor({ timeline, assets }), scale = Math.min(1, PREVIEW_SHORT_SIDE / Math.min(frame.width, frame.height));
  const directory = await mkdtemp(join(tmpdir(), 'openscene-reel-preview-'));
  try {
    const assetPaths = await confinedAssetPaths(project, projectDirectory, new Set(timeline.tracks.flatMap(track => track.clips.map(clip => clip.assetId)))), audibleAssetIds = new Set<string>();
    await Promise.all([...assetPaths].map(async ([id, path]) => { if ((await run(ffmpeg.executablePath, audioProbeArgs(path), signal)).ok) audibleAssetIds.add(id); }));
    const { args } = compileFfmpegTimeline({ timeline, assetPaths, audibleAssetIds, outputPath, ...frame, frameRate: EXPORT_DEFAULTS.frameRate,
      stillAssetIds: new Set(assets.filter(asset => asset.kind === 'image').map(asset => asset.id)), assetSizes: new Map(assets.map(asset => [asset.id, asset.metadata] as const)), ...await prepareTimelineTitleFonts(ffmpeg.executablePath, shownTimeline(timeline).titles ?? []) });
    // Words are placed in pixels of the full frame, so it is drawn whole and made small at the end.
    const small = hardwareEncodedExportArgs(args, ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-s', `${Math.round(frame.width * scale / 2) * 2}x${Math.round(frame.height * scale / 2) * 2}`]) ?? args;
    return (await run(ffmpeg.executablePath, await moveLongFilterToScript(ffmpeg.executablePath, small, join(directory, 'graph.txt')), signal)).ok ? null : 'The preview could not be drawn. Open this version in the editor to see it.';
  } finally { await rm(directory, { recursive: true, force: true }).catch(() => undefined); }
}

/** Small videos of finished versions, to choose between them. They are thrown away with the app. */
export class ReelPreviewService {
  private readonly previews = new Map<string, { readonly id: string; readonly path: string }>();
  private readonly waiting = new Map<string, Promise<ApiResponse<{ readonly url: string }>>>();
  private readonly closing = new AbortController();
  private queue: Promise<unknown> = Promise.resolve();
  private emptied: Promise<void> | null = null;

  constructor(
    private readonly directory: string,
    private readonly openProject: (projectId: string) => Promise<LocalProjectSnapshot | null>,
    private readonly render: (project: LocalProjectSnapshot, outputPath: string, signal: AbortSignal) => Promise<string | null>
  ) {}

  /** One after the other: several at once would only make the first one late. */
  prepare(projectId: unknown): Promise<ApiResponse<{ readonly url: string }>> {
    if (typeof projectId !== 'string' || !projectId || projectId.length > 128) return Promise.resolve(fail('INVALID_INPUT', 'Choose a version first.'));
    const known = this.waiting.get(projectId);
    if (known) return known;
    const work = this.queue.then(() => this.draw(projectId)).finally(() => { this.waiting.delete(projectId); });
    this.waiting.set(projectId, work);
    this.queue = work;
    return work;
  }

  private async draw(projectId: string): Promise<ApiResponse<{ readonly url: string }>> {
    const id = randomUUID(), path = join(this.directory, `${id}.mp4`), { signal } = this.closing;
    try {
      signal.throwIfAborted();
      const project = await this.openProject(projectId);
      if (!project) return fail('PROJECT_NOT_FOUND', 'This version no longer exists.');
      if (timelineDurationMs(project.timeline) <= 0) return fail('INVALID_INPUT', 'This version is empty.');
      // An edit that changed after its preview needs a new one.
      const key = JSON.stringify([projectId, project.timeline, project.assets.flatMap(asset => asset.leftOut ? [[asset.id, asset.leftOut]] : [])]), known = this.previews.get(key);
      if (known) return ok({ url: reelPreviewUrl(known.id) });
      // Whatever a crash left behind belongs to nobody now.
      await (this.emptied ??= rm(this.directory, { recursive: true, force: true }).then(async () => { await mkdir(this.directory, { recursive: true }); }));
      const problem = await this.render(project, path, signal);
      signal.throwIfAborted();
      if (problem !== null) { await rm(path, { force: true }).catch(() => undefined); return fail('UNKNOWN_ERROR', problem); }
      this.previews.set(key, { id, path });
      for (const [old, { path: stale }] of [...this.previews].slice(0, -KEPT_PREVIEWS)) {
        this.previews.delete(old);
        await rm(stale, { force: true }).catch(() => undefined);
      }
      return ok({ url: reelPreviewUrl(id) });
    } catch (error) {
      await rm(path, { force: true }).catch(() => undefined);
      return fail('UNKNOWN_ERROR', error instanceof ExportAssetStagingError ? error.message : 'The preview could not be drawn. Open this version in the editor to see it.');
    }
  }

  async open(id: string): Promise<OpenedAssetPlaybackSource | null> {
    const preview = [...this.previews.values()].find(entry => entry.id === id);
    if (!preview) return null;
    try {
      const file = await open(preview.path, 'r');
      return { file, filePath: preview.path, byteLength: (await file.stat()).size, mimeType: 'video/mp4' };
    } catch { return null; }
  }

  async dispose(): Promise<void> {
    this.closing.abort();
    await this.queue;
    this.previews.clear();
    if (this.emptied) await rm(this.directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
