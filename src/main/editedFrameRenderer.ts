import { spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { EXPORT_DEFAULTS } from '../shared/exportTypes';
import { outputFrameFor, type OutputFrame } from '../shared/outputFrame';
import type { LocalProjectSnapshot } from '../shared/timelineTypes';
import { shownTimeline } from '../shared/trackVisibility';
import { ExportAssetStagingError } from './exportAssetStaging';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { moveLongFilterToScript } from './ffmpegFilterScript';
import { compileFfmpegTimeline } from './ffmpegTimelineCompiler';
import { localProcesses } from './localProcesses';
import { prepareTimelineTitleFonts } from './timelineTitleFonts';
import type { ExtractedFrame } from './videoFrameAnalysis';

const FRAME_TIMEOUT_MS = 30_000;
const PARALLEL_FRAMES = 3;

export type EditedFramesResult =
  | { readonly success: true; readonly output: OutputFrame; readonly frames: readonly ExtractedFrame[] }
  | { readonly success: false; readonly error: string };

function run(executablePath: string, args: readonly string[], signal?: AbortSignal): Promise<boolean> {
  return new Promise((done) => {
    const child = localProcesses.launch(() => spawn(executablePath, [...args], { shell: false, windowsHide: true, stdio: 'ignore' }));
    const timeout = setTimeout(() => { child.kill('SIGKILL'); }, FRAME_TIMEOUT_MS);
    const stop = () => { child.kill('SIGKILL'); };
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (ok: boolean) => { clearTimeout(timeout); signal?.removeEventListener('abort', stop); done(ok); };
    child.once('error', () => finish(false));
    child.once('close', (code) => finish(code === 0));
  });
}

/** Media read in place, but only from inside the project's own folder. */
export async function confinedAssetPaths(project: LocalProjectSnapshot, projectDirectory: string, used: ReadonlySet<string>): Promise<ReadonlyMap<string, string>> {
  const root = await realpath(projectDirectory);
  const paths = new Map<string, string>();
  for (const asset of project.assets) {
    if (!used.has(asset.id)) continue;
    const path = await realpath(resolve(root, asset.projectRelativePath)).catch(() => null);
    if (path === null) throw new ExportAssetStagingError(`The media file for ${asset.displayName} is missing.`);
    if (!path.startsWith(`${root}${sep}`)) throw new ExportAssetStagingError('A media file is outside the project folder.');
    paths.set(asset.id, path);
  }
  return paths;
}

/**
 * Frames of the finished edit, drawn by the export's own graph.
 *
 * The editor preview is approximate and lives in the renderer; this is how
 * something without eyes on the screen checks its own work.
 */
export async function renderEditedFrames(input: {
  readonly project: LocalProjectSnapshot;
  readonly projectDirectory: string;
  readonly timestampsMs: readonly number[];
  readonly signal?: AbortSignal;
}): Promise<EditedFramesResult> {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') return { success: false, error: 'FFmpeg is unavailable. Check FFmpeg readiness in Settings → Local Tools.' };
  const { project } = input;
  const output = outputFrameFor({ timeline: project.timeline, assets: project.assets });
  const directory = await mkdtemp(join(tmpdir(), 'openscene-edit-frames-'));
  try {
    const pictured = new Set(project.timeline.tracks.filter((track) => track.kind === 'video').flatMap((track) => track.clips.map((clip) => clip.assetId)));
    const assetPaths = await confinedAssetPaths(project, input.projectDirectory, pictured);
    const visibleTitles = (shownTimeline(project.timeline).titles ?? []).filter((title) =>
      input.timestampsMs.some((atMs) => atMs >= title.timelineStartMs - 100 && atMs <= title.timelineEndMs + 100));
    const fonts = await prepareTimelineTitleFonts(ffmpeg.executablePath, visibleTitles);
    const stillAssetIds = new Set(project.assets.filter((asset) => asset.kind === 'image').map((asset) => asset.id));
    const assetSizes = new Map(project.assets.map((asset) => [asset.id, asset.metadata] as const));
    const frames: (ExtractedFrame | null)[] = input.timestampsMs.map(() => null);
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < input.timestampsMs.length && !input.signal?.aborted; index = next++) {
        const timeMs = input.timestampsMs[index]!;
        const outputPath = join(directory, `frame-${index}.jpg`);
        const { args } = compileFfmpegTimeline({
          timeline: project.timeline, assetPaths, stillAssetIds, assetSizes, ...fonts, outputPath, ...output, frameRate: EXPORT_DEFAULTS.frameRate, frameAtMs: timeMs
        });
        const ready = await moveLongFilterToScript(ffmpeg.executablePath, args, join(directory, `graph-${index}.txt`));
        if (await run(ffmpeg.executablePath, ready, input.signal)) {
          const image = await readFile(outputPath).catch(() => null);
          if (image) frames[index] = { timeMs, jpegBase64: image.toString('base64') };
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_FRAMES }, worker));
    const rendered = frames.filter((frame) => frame !== null);
    return rendered.length === 0 ? { success: false, error: 'FFmpeg could not draw this timeline.' } : { success: true, output, frames: rendered };
  } catch (error: unknown) {
    // Only messages written for people; anything else may carry a path.
    return { success: false, error: error instanceof ExportAssetStagingError ? error.message : 'The edited timeline could not be rendered.' };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
