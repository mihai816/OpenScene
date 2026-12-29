import { spawn } from 'node:child_process';
import type { ColourFrame } from './faceReader';
import { localProcesses } from '../../../main/localProcesses';

/** Nothing for this long means that FFmpeg hangs. Long videos may take as long as they need. */
const SILENCE_MS = 60_000;

export type ColourFramesInput = {
  readonly ffmpegPath: string; readonly filePath: string; readonly signal: AbortSignal;
  readonly width: number; readonly height: number;
  /** Leave out for a photo, which is one frame. */
  readonly perSecond?: number | undefined;
};

/** Size to read a picture at: enough detail for a face in the distance, and no more. */
export function frameSize(width: number, height: number, shortSide = 1080): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, shortSide / Math.min(width, height));
  return { width: Math.max(2, Math.round(width * scale)), height: Math.max(2, Math.round(height * scale)) };
}

/**
 * Hands over the frames of a video one by one, in colour. FFmpeg waits while `onFrame` has not finished, so a long video never fills the memory.
 *
 * Frame n shows the moment n / perSecond: `round=up` stops FFmpeg from choosing a frame half a step later.
 */
export async function readColourFrames(input: ColourFramesInput, onFrame: (frame: ColourFrame, index: number) => Promise<void> | void): Promise<number> {
  const { ffmpegPath, filePath, signal, width, height, perSecond } = input, size = width * height * 3;
  const read = async (decoder: 'nvidia' | 'auto' | 'processor'): Promise<{ readonly frames: number; readonly ok: boolean }> => {
    signal.throwIfAborted();
    const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', ...(decoder === 'nvidia' ? ['-hwaccel', 'cuda', '-hwaccel_output_format', 'cuda'] : decoder === 'auto' ? ['-hwaccel', 'auto'] : []), '-i', filePath, '-map', '0:v:0', '-an', '-sn', '-dn',
      '-vf', `${perSecond ? `fps=${perSecond}:round=up,` : ''}${decoder === 'nvidia' ? `scale_cuda=${width}:${height}:format=nv12,hwdownload,format=nv12` : `scale=${width}:${height}:flags=area`},setsar=1,format=bgr24`, ...(perSecond ? [] : ['-frames:v', '1']), '-f', 'rawvideo', '-'],
    { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const ended = new Promise<boolean>(resolve => { child.once('error', () => resolve(false)); child.once('close', code => resolve(code === 0)); });
    const stop = (): void => { child.kill('SIGKILL'); };
    let silence = setTimeout(stop, SILENCE_MS), frames = 0, open = new Uint8Array(size), filled = 0;
    signal.addEventListener('abort', stop, { once: true });
    try {
      for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
        clearTimeout(silence);
        for (let at = 0; at < chunk.length;) {
          const part = chunk.subarray(at, at + size - filled);
          open.set(part, filled); filled += part.length; at += part.length;
          if (filled < size) continue;
          const full = open;
          open = new Uint8Array(size); filled = 0;
          await onFrame({ width, height, pixels: full }, frames);
          frames += 1;
        }
        silence = setTimeout(stop, SILENCE_MS);
      }
      return { frames, ok: await ended };
    } finally { clearTimeout(silence); signal.removeEventListener('abort', stop); stop(); }
  };
  // Throwing away and shrinking frames on an NVIDIA card is more than twice as fast. Without one it fails before the first frame,
  // and then the next way is tried. A video that a phone stored on its side would stay on its side there, without any error.
  const decoders = perSecond === undefined ? ['processor'] as const : await isStoredTurned(ffmpegPath, filePath, signal) ? ['auto', 'processor'] as const : ['nvidia', 'auto', 'processor'] as const;
  for (const decoder of decoders) {
    const { frames, ok } = await read(decoder);
    signal.throwIfAborted();
    if (frames > 0) { if (!ok) throw new Error('FFmpeg stopped in the middle of this file.'); return frames; }
  }
  throw new Error('FFmpeg could not read this file.');
}

/** Whether the picture has to be turned or mirrored for watching. FFmpeg names that among the properties of the file. Unknown counts as turned. */
export async function isStoredTurned(ffmpegPath: string, filePath: string, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  return await new Promise(resolve => {
    const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file', '-i', filePath], { shell: false, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }));
    let said = '';
    const stop = (): void => { child.kill('SIGKILL'); }, timer = setTimeout(stop, 15_000);
    const answer = (turned: boolean): void => { clearTimeout(timer); signal.removeEventListener('abort', stop); resolve(turned); };
    signal.addEventListener('abort', stop, { once: true });
    child.stderr.on('data', (chunk: Buffer) => { if (said.length < 200_000) said += chunk.toString('utf8'); });
    child.once('error', () => answer(true));
    child.once('close', () => answer(!/Video:/u.test(said) || /display ?matrix/iu.test(said)));
  });
}

/** A square around a face, as a small JPEG. */
export async function readFacePicture(input: { readonly ffmpegPath: string; readonly filePath: string; readonly timeMs: number | null; readonly width: number; readonly height: number; readonly face: { readonly x: number; readonly y: number; readonly width: number; readonly height: number }; readonly signal: AbortSignal }): Promise<string | null> {
  const { ffmpegPath, filePath, timeMs, width, height, face, signal } = input;
  const side = Math.max(16, Math.min(width, height, Math.round(Math.max(face.width * width, face.height * height) * 1.7))), at = (middle: number, whole: number): number => Math.round(Math.max(0, Math.min(whole - side, middle * whole - side / 2)));
  signal.throwIfAborted();
  return await new Promise(resolve => {
    const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', ...(timeMs === null ? [] : ['-ss', (timeMs / 1000).toFixed(3)]), '-i', filePath, '-map', '0:v:0', '-an', '-frames:v', '1',
      '-vf', `scale=${width}:${height},crop=${side}:${side}:${at(face.x + face.width / 2, width)}:${at(face.y + face.height / 2, height)},scale=192:192,setsar=1`, '-q:v', '4', '-f', 'mjpeg', '-'], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const chunks: Buffer[] = [], stop = (): void => { child.kill('SIGKILL'); }, timer = setTimeout(stop, 30_000);
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', () => resolve(null));
    child.once('close', code => {
      clearTimeout(timer); signal.removeEventListener('abort', stop);
      resolve(code === 0 && chunks.length ? `data:image/jpeg;base64,${Buffer.concat(chunks).toString('base64')}` : null);
    });
  });
}
