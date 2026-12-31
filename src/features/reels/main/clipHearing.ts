import { spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { localProcesses } from '../../../main/localProcesses';
import { HEARD_STEP_MS, SOUND_KINDS, soundSpans, type SoundKind, type SoundSpan } from '../shared/clipSounds';
import type { Heard, HearingAnswer } from './clipHearingWorker';

const RATE = 16_000, PIECE_SECONDS = 60, WINDOW = 15_600, IDLE_MS = 60_000;
export type HearClip = (input: { readonly ffmpegPath: string; readonly filePath: string; readonly fromMs: number; readonly durationMs: number; readonly signal: AbortSignal }) => Promise<readonly SoundSpan[] | null>;
type Listener = { readonly hear: (samples: Float32Array) => Promise<Heard>; readonly close: () => void };

/** Listening takes a core for a moment, so it never runs on the thread that keeps the windows alive. */
export function openListener(workerPath: string, modelPath: string): Listener {
  const worker = new Worker(workerPath, { workerData: { soundModel: modelPath } }), waiting = new Map<number, { readonly resolve: (heard: Heard) => void; readonly reject: (error: Error) => void }>();
  let failure: Error | undefined, next = 0;
  const fail = (error: Error): void => { failure ??= error; for (const { reject } of waiting.values()) reject(failure); waiting.clear(); };
  worker.on('message', (answer: HearingAnswer) => { const asked = waiting.get(answer.id); waiting.delete(answer.id); if ('error' in answer) asked?.reject(new Error(answer.error)); else asked?.resolve(answer.heard); });
  worker.on('error', error => fail(error instanceof Error ? error : new Error('Listening stopped.')));
  worker.on('exit', () => fail(new Error('Listening stopped.')));
  return {
    hear: samples => new Promise((resolve, reject) => { if (failure) { reject(failure); return; } const id = next++; waiting.set(id, { resolve, reject }); worker.postMessage({ id, samples }, [samples.buffer as ArrayBuffer]); }),
    close: () => { fail(new Error('Listening was closed.')); void worker.terminate(); }
  };
}

/** The sound of a clip in pieces of a minute, so that an hour of it never lies in memory at once. */
async function* pieces({ ffmpegPath, filePath, fromMs, durationMs, signal }: Parameters<HearClip>[0]): AsyncGenerator<Float32Array> {
  const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-v', 'error', '-ss', (fromMs / 1_000).toFixed(3), '-t', (durationMs / 1_000).toFixed(3), '-i', filePath, '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
  const stop = (): void => { child.kill(); }, size = PIECE_SECONDS * RATE * 4;
  let failed: Error | undefined;
  child.on('error', error => { failed = error; });
  signal.addEventListener('abort', stop, { once: true });
  try {
    let held: Buffer[] = [], length = 0;
    const samples = (bytes: Buffer): Float32Array => { const copy = new Uint8Array(bytes.length - bytes.length % 4); copy.set(bytes.subarray(0, copy.length)); return new Float32Array(copy.buffer); };
    for await (const chunk of child.stdout!) {
      held.push(chunk as Buffer); length += (chunk as Buffer).length;
      while (length >= size) { const all = Buffer.concat(held); yield samples(all.subarray(0, size)); held = [all.subarray(size)]; length = all.length - size; }
    }
    if (failed) throw failed;
    if (length >= 4) yield samples(Buffer.concat(held));
  } finally { signal.removeEventListener('abort', stop); stop(); }
}

/**
 * Finds out what is heard in a clip: talk, laughter, water, and above all music of its own, which must never play at the
 * same time as the song of a reel. Null when it cannot be told, and an empty list for a clip without sound.
 */
export function createHearing(open: () => Listener): { readonly hear: HearClip; readonly close: () => void } {
  let listener: Listener | null = null, idle: ReturnType<typeof setTimeout> | undefined, busy = 0;
  const close = (): void => { clearTimeout(idle); listener?.close(); listener = null; };
  return {
    close,
    hear: async input => {
      clearTimeout(idle); busy += 1;
      try {
        const scores = Object.fromEntries(SOUND_KINDS.map(kind => [kind, [] as number[]])) as Record<SoundKind, number[]>;
        for await (const samples of pieces(input)) {
          if (samples.length < WINDOW) { if (scores.talk.length || samples.length < RATE / 4) break; }
          // Shorter than one look, a clip is filled up with silence.
          const whole = samples.length < WINDOW ? new Float32Array(WINDOW) : samples, steps = Math.round(samples.length / RATE * 1_000 / HEARD_STEP_MS);
          if (whole !== samples) whole.set(samples);
          const heard = await (listener ??= open()).hear(whole);
          for (const kind of SOUND_KINDS) scores[kind].push(...Array.from({ length: Math.max(1, steps) }, (_, index) => heard[kind][Math.min(index, heard[kind].length - 1)] ?? 0));
          input.signal.throwIfAborted();
        }
        input.signal.throwIfAborted();
        return soundSpans(scores, input.durationMs);
      } catch { input.signal.throwIfAborted(); close(); return null; }
      finally { busy -= 1; if (busy === 0 && listener) { idle = setTimeout(close, IDLE_MS); idle.unref(); } }
    }
  };
}
