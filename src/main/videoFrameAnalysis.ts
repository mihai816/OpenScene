import { spawn } from 'node:child_process';
import { localProcesses } from './localProcesses';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Frame planning and extraction for the Edit Agent's watchProjectVideo tool,
 * converted from the claude-video /watch skill: duration-budgeted uniform
 * sampling (denser on focused ranges, hard 2 fps rate cap), width-512 JPEG
 * frames extracted with the discovered FFmpeg runtime.
 */

export const WATCH_FRAME_WIDTH_PX = 512;
export const WATCH_FRAME_HARD_CAP = 20;
export const WATCH_FRAME_DEFAULT_MAX = 12;
const MAX_FRAME_RATE_PER_SECOND = 2;
const FFMPEG_FRAME_TIMEOUT_MS = 30_000;

export type FramePlanInput = {
  readonly durationMs: number;
  readonly startMs?: number | undefined;
  readonly endMs?: number | undefined;
  readonly maxFrames?: number | undefined;
};

/** claude-video's full-video frame budget ladder, scaled to tool-message size. */
function budgetForRange(rangeMs: number, focused: boolean): number {
  if (focused) {
    // Focused ranges sample denser, still capped at 2 fps by the caller.
    if (rangeMs <= 15_000) return 10;
    if (rangeMs <= 60_000) return 14;
    return 16;
  }
  if (rangeMs <= 30_000) return 8;
  if (rangeMs <= 60_000) return 10;
  if (rangeMs <= 180_000) return 12;
  return 14;
}

/**
 * Plan uniform, centered frame timestamps across the requested range. Returns
 * [] for unusable input (no duration, empty range).
 */
export function planFrameTimestamps(input: FramePlanInput): readonly number[] {
  if (!Number.isFinite(input.durationMs) || input.durationMs <= 0) return [];
  const startMs = Math.max(0, Math.min(input.startMs ?? 0, input.durationMs));
  const endMs = Math.max(startMs, Math.min(input.endMs ?? input.durationMs, input.durationMs));
  const rangeMs = endMs - startMs;
  if (rangeMs <= 0) return [];

  const focused = input.startMs !== undefined || input.endMs !== undefined;
  const requestedCap = input.maxFrames !== undefined && Number.isFinite(input.maxFrames)
    ? Math.floor(input.maxFrames)
    : WATCH_FRAME_DEFAULT_MAX;
  const cap = Math.max(1, Math.min(requestedCap, WATCH_FRAME_HARD_CAP));
  const rateCap = Math.max(1, Math.floor((rangeMs / 1000) * MAX_FRAME_RATE_PER_SECOND));
  const frameCount = Math.min(budgetForRange(rangeMs, focused), cap, rateCap);

  return Array.from({ length: frameCount }, (_, index) =>
    Math.round(startMs + ((index + 0.5) * rangeMs) / frameCount)
  );
}

/**
 * The same number of frames, but every shot gets its share.
 *
 * Even steps can miss a short shot altogether, and show a long one five times.
 * Without a cut in the range the steps stay even.
 */
export function planShotTimestamps(evenMs: readonly number[], range: { readonly startMs: number; readonly endMs: number }, shotStartsMs: readonly number[]): readonly number[] {
  const edges = [range.startMs, ...[...new Set(shotStartsMs)].filter(atMs => atMs > range.startMs && atMs < range.endMs).sort((left, right) => left - right), range.endMs];
  // A flash of a few frames is not a shot worth a picture.
  const shots = edges.slice(1).map((endMs, index) => ({ startMs: edges[index]!, lengthMs: endMs - edges[index]!, frames: 0 })).filter(shot => shot.lengthMs >= 200);
  if (evenMs.length < 2 || shots.length < 2) return evenMs;
  for (let left = evenMs.length; left > 0; left -= 1) {
    const next = shots.reduce((best, shot) => shot.lengthMs / (shot.frames === 0 ? 0.001 : shot.frames + 1) > best.lengthMs / (best.frames === 0 ? 0.001 : best.frames + 1) ? shot : best);
    next.frames += 1;
  }
  return shots.flatMap(shot => Array.from({ length: shot.frames }, (_, index) => Math.round(shot.startMs + (index + 0.5) * shot.lengthMs / shot.frames)));
}

export type ExtractedFrame = {
  readonly timeMs: number;
  readonly jpegBase64: string;
};

export type ExtractFramesInput = {
  readonly ffmpegPath: string;
  readonly filePath: string;
  readonly timestampsMs: readonly number[];
  /** Smaller pictures cost a local model less time. */
  readonly widthPx?: number;
};

function runFfmpegFrame(ffmpegPath: string, filePath: string, timeMs: number, outFile: string, widthPx = WATCH_FRAME_WIDTH_PX): Promise<void> {
  return runFfmpeg(ffmpegPath, ['-ss', (timeMs / 1000).toFixed(3), '-i', filePath, '-frames:v', '1', '-vf', `scale=${widthPx}:-2`, '-q:v', '6', '-y', outFile], `Frame at ${timeMs}ms`);
}

function runFfmpeg(ffmpegPath: string, args: readonly string[], what: string): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = localProcesses.launch(() => spawn(ffmpegPath, ['-hide_banner', '-loglevel', 'error', ...args], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }));

    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-2000);
    });
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
      rejectPromise(new Error(`${what}: FFmpeg took too long.`));
    }, FFMPEG_FRAME_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timeout);
      rejectPromise(error);
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolvePromise();
        return;
      }
      rejectPromise(new Error(`FFmpeg exited with code ${code ?? 'unknown'}${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}.`));
    });
  });
}

/**
 * Extract one JPEG per planned timestamp into a private temp dir, return them
 * base64-encoded, and always clean the temp dir up. Timestamps past the end of
 * the stream simply produce no frame and are skipped.
 */
export async function extractVideoFrames(input: ExtractFramesInput): Promise<readonly ExtractedFrame[]> {
  if (input.timestampsMs.length === 0) return [];
  const workDir = await mkdtemp(join(tmpdir(), 'openvideo-watch-'));
  try {
    const frames: (ExtractedFrame | undefined)[] = [], waiting = [...input.timestampsMs.entries()];
    const work = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [index, timeMs] = next, outFile = join(workDir, `frame-${index}.jpg`);
        try { await runFfmpegFrame(input.ffmpegPath, input.filePath, timeMs, outFile, input.widthPx); } catch (error) { waiting.length = 0; throw error; }
        // ffmpeg can exit 0 without an output frame when seeking past EOF.
        frames[index] = await readFile(outFile).then(data => ({ timeMs, jpegBase64: data.toString('base64') }), () => undefined);
      }
    };
    const ended = await Promise.allSettled([work(), work(), work(), work()]), failed = ended.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    return frames.filter(frame => frame !== undefined);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function formatFrameTimestamp(timeMs: number): string {
  const totalSeconds = Math.floor(timeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export type ContactSheet = { readonly jpegBase64: string; readonly timesMs: readonly number[] };

/** The seven strokes of a digit, as on a pocket calculator, so no font has to be found: x, y, width, height in eighths of the digit's height. */
const STROKES = [[0, 0, 5, 1], [4, 0, 1, 4], [4, 4, 1, 4], [0, 7, 5, 1], [0, 4, 1, 4], [0, 0, 1, 4], [0, 3.5, 5, 1]] as const;
const DIGITS = ['012345', '12', '01643', '01236', '5612', '05623', '056423', '012', '0123456', '012356'] as const;
function numberBoxes(value: number, frame: number): string[] {
  const unit = 5, digits = String(value), on = `enable='eq(n,${frame})'`;
  return [`drawbox=x=0:y=0:w=${digits.length * 6 * unit + unit * 2}:h=${unit * 11}:color=black:t=fill:${on}`,
    ...[...digits].flatMap((digit, place) => [...DIGITS[Number(digit)]!].map(stroke => {
      const [x, y, width, height] = STROKES[Number(stroke)]!;
      return `drawbox=x=${unit * 1.5 + place * 6 * unit + x * unit}:y=${unit * 1.5 + y * unit}:w=${width * unit}:h=${height * unit}:color=yellow:t=fill:${on}`;
    }))];
}

/** One picture with numbered frames in rows. A model that runs on this computer pays per picture, so one sheet is far quicker than its frames. */
export async function extractContactSheet(input: ExtractFramesInput & { readonly columns: number; /** Only this share of the height, from the top. */ readonly keepTop?: number; readonly numbers?: boolean }): Promise<ContactSheet | null> {
  const { ffmpegPath, columns, keepTop, numbers } = input;
  return tileFrames({ ffmpegPath, frames: await extractVideoFrames(input), columns, ...(keepTop ? { keepTop } : {}), ...(numbers === undefined ? {} : { numbers }) });
}

/** A square part of one picture of the file, so that a person or a model can see whether it is sharp. The size and the middle of the part are in pixels and in parts of the picture. */
export async function extractCloseLook(input: { readonly ffmpegPath: string; readonly filePath: string; readonly timeMs: number; readonly sizePx: number; readonly at: { readonly x: number; readonly y: number }; readonly widthPx: number }): Promise<ExtractedFrame | null> {
  const workDir = await mkdtemp(join(tmpdir(), 'openvideo-look-')), outFile = join(workDir, 'look.jpg');
  try {
    const side = `'min(${Math.round(input.sizePx)},min(iw,ih))'`;
    await runFfmpeg(input.ffmpegPath, ['-ss', (input.timeMs / 1000).toFixed(3), '-i', input.filePath, '-frames:v', '1', '-vf', `crop=${side}:${side}:'clip(${input.at.x.toFixed(4)}*iw-ow/2,0,iw-ow)':'clip(${input.at.y.toFixed(4)}*ih-oh/2,0,ih-oh)',scale=${input.widthPx}:${input.widthPx},format=yuvj420p`, '-q:v', '3', '-y', outFile], 'Close look');
    return await readFile(outFile).then(data => ({ timeMs: input.timeMs, jpegBase64: data.toString('base64') }), () => null);
  } finally { await rm(workDir, { recursive: true, force: true }).catch(() => undefined); }
}

/** The same sheet from pictures that are already there. */
export async function tileFrames(input: { readonly ffmpegPath: string; readonly frames: readonly ExtractedFrame[]; readonly columns: number; readonly keepTop?: number; readonly widthPx?: number; /** Counted from one, or the number of each picture. */ readonly numbers?: boolean | readonly number[] }): Promise<ContactSheet | null> {
  const { frames, numbers } = input;
  if (frames.length === 0) return null;
  const workDir = await mkdtemp(join(tmpdir(), 'openvideo-sheet-'));
  try {
    await Promise.all(frames.map((frame, index) => writeFile(join(workDir, `frame-${index}.jpg`), Buffer.from(frame.jpegBase64, 'base64'))));
    const columns = Math.min(input.columns, frames.length), outFile = join(workDir, 'sheet.jpg');
    await runFfmpeg(input.ffmpegPath, ['-start_number', '0', '-i', join(workDir, 'frame-%d.jpg'),
      '-vf', [...(input.widthPx ? [`scale=${input.widthPx}:-2`] : []), ...(numbers === false ? [] : frames).flatMap((_, index) => numberBoxes(Array.isArray(numbers) ? numbers[index]! as number : index + 1, index)), ...(input.keepTop ? [`crop=iw:trunc(ih*${input.keepTop}/2)*2:0:0`] : []), `tile=${columns}x${Math.ceil(frames.length / columns)}:padding=6:color=white`].join(','), '-frames:v', '1', '-q:v', '5', '-y', outFile], 'Contact sheet');
    return { jpegBase64: (await readFile(outFile)).toString('base64'), timesMs: frames.map(frame => frame.timeMs) };
  } finally { await rm(workDir, { recursive: true, force: true }); }
}
