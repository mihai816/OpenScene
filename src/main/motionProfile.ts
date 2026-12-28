import { calmPath, followSpot, type Spot } from '../shared/followSubject';
import { spawn } from 'node:child_process';
import { FLICKER_SIDE, flickerOf } from '../shared/clipFlicker';
import { REP_PROFILE } from '../shared/repMotion';
import { localProcesses } from './localProcesses';

const FRAME_BYTES = REP_PROFILE.width * REP_PROFILE.height;
/** Ten minutes of one exercise is far more than a reel needs. */
export const MOTION_LIMIT_MS = 10 * 60_000;
const TIMEOUT_MS = 5 * 60_000;

/** Raw small frames of a part of a clip. */
function readSmallFrames(input: { readonly ffmpegPath: string; readonly filePath: string; readonly signal: AbortSignal; readonly fromSeconds?: number; readonly seconds: number; readonly filter: string; readonly frameBytes: number; readonly mostFrames: number }): Promise<Uint8Array> {
  const { ffmpegPath, filePath, signal, fromSeconds = 0, seconds, filter, frameBytes, mostFrames } = input;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-threads', '4', ...(fromSeconds > 0 ? ['-ss', fromSeconds.toFixed(3)] : []), '-t', String(seconds), '-i', filePath,
      '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', filter, '-f', 'rawvideo', 'pipe:1'],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const chunks: Buffer[] = [], most = frameBytes * mostFrames;
    let bytes = 0, failure: Error | undefined;
    const stop = (error: Error): void => { failure ??= error; child.kill('SIGKILL'); };
    const abort = (): void => stop(signal.reason instanceof Error ? signal.reason : new Error('Cancelled.'));
    const timer = setTimeout(() => stop(new Error('Reading the video took too long.')), TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    child.stdout.on('data', (chunk: Buffer) => { bytes += chunk.length; if (bytes > most) stop(new Error('The video returned more frames than expected.')); else chunks.push(chunk); });
    child.once('error', error => { failure ??= error; });
    child.once('close', code => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else if (code !== 0 || bytes < frameBytes) reject(new Error('FFmpeg could not read this video.'));
      else resolve(new Uint8Array(Buffer.concat(chunks)));
    });
  });
}

/** Small grey frames of a whole clip, or of `part` of it, twelve a second, for finding repetitions. Reads about eight times faster than the clip plays. */
export const readMotionFrames = (ffmpegPath: string, filePath: string, signal: AbortSignal, part?: { readonly fromMs: number; readonly durationMs: number }): Promise<Uint8Array> => readSmallFrames({ ffmpegPath, filePath, signal, fromSeconds: (part?.fromMs ?? 0) / 1000, seconds: Math.min(MOTION_LIMIT_MS, part?.durationMs ?? MOTION_LIMIT_MS) / 1000,
  filter: `fps=${REP_PROFILE.rate},scale=${REP_PROFILE.width}:${REP_PROFILE.height}:flags=area,format=gray`, frameBytes: FRAME_BYTES, mostFrames: MOTION_LIMIT_MS / 1000 * REP_PROFILE.rate + 24 });

// Small pictures hide soft focus.
const SHARP = { width: 640, height: 360, seconds: 5 } as const;
/** How sharp each picture is around a moment, compared with the sharpest one there. Finds focus that hunts and a camera that shakes. */
export async function readSharpness(ffmpegPath: string, filePath: string, timeMs: number, signal: AbortSignal, point?: Spot): Promise<{ readonly fromMs: number; readonly values: readonly number[]; readonly path?: readonly Spot[]; readonly followed?: readonly [number, number] }> {
  const { width, height, seconds } = SHARP, first = Math.max(0, Math.round((timeMs / 1000 - seconds / 2) * REP_PROFILE.rate)), size = width * height;
  const frames = await readSmallFrames({ ffmpegPath, filePath, signal, fromSeconds: first / REP_PROFILE.rate, seconds, filter: `fps=${REP_PROFILE.rate},scale=${width}:${height}:flags=area,format=gray`, frameBytes: size, mostFrames: seconds * REP_PROFILE.rate + 4 });
  const count = Math.floor(frames.length / size), spots = point && followSpot(frames, width, height, Math.min(count - 1, Math.round(timeMs / 1000 * REP_PROFILE.rate) - first), point);
  // Around the subject when it is known. Otherwise a sharp background would hide that the subject went soft.
  const reach = spots ? { x: Math.round(width * 0.1), y: Math.round(height * 0.16) } : { x: width, y: height };
  const edges = Array.from({ length: count }, (_, frame) => {
    const spot = spots?.path[frame] ?? { x: 0.5, y: 0.5 }, x = Math.round(spot.x * width), y = Math.round(spot.y * height);
    const left = Math.max(1, x - reach.x), right = Math.min(width - 1, x + reach.x), top = Math.max(1, y - reach.y), bottom = Math.min(height - 1, y + reach.y);
    let sum = 0;
    for (let row = top; row < bottom; row += 1) for (let at = frame * size + row * width + left, end = at + right - left; at < end; at += 1) sum += Math.abs(4 * frames[at]! - frames[at - 1]! - frames[at + 1]! - frames[at - width]! - frames[at + width]!);
    return sum / Math.max(1, (right - left) * (bottom - top));
  }), most = Math.max(1e-6, ...edges);
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return { fromMs: first / REP_PROFILE.rate * 1000, values: edges.map(value => round(value / most)), ...(spots ? { path: calmPath(spots.path).map(({ x, y }) => ({ x: round(x), y: round(y) })), followed: [spots.first, spots.last] as const } : {}) };
}

const FLICKER_LOOKS = 6, FLICKER_SECONDS = 0.6;
/** The worst flicker in a few short looks at a clip. Lamps are often in only a part of it. */
export async function readFlicker(ffmpegPath: string, filePath: string, durationMs: number, signal: AbortSignal, fromMs = 0): Promise<number> {
  const room = Math.max(0, durationMs / 1000 - FLICKER_SECONDS), looks = room < 2 ? 1 : FLICKER_LOOKS;
  let worst = 0;
  for (let look = 0; look < looks; look += 1) {
    const frames = await readSmallFrames({ ffmpegPath, filePath, signal, fromSeconds: fromMs / 1000 + room * (look + 0.5) / looks, seconds: FLICKER_SECONDS,
      filter: `scale=${FLICKER_SIDE}:${FLICKER_SIDE}:flags=area,format=rgb24`, frameBytes: FLICKER_SIDE ** 2 * 3, mostFrames: 400 });
    worst = Math.max(worst, flickerOf(frames));
  }
  return worst;
}
