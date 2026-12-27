import { spawn } from 'node:child_process';
import { LEVEL_HOP_MS } from '../shared/audioRhythm';
import { localProcesses } from './localProcesses';

const SAMPLE_RATE = 11_000;
const SAMPLES_PER_HOP = SAMPLE_RATE * LEVEL_HOP_MS / 1_000;
/** One pole at about 150 Hz: enough to separate a kick from everything above it. */
const BASS_COEFFICIENT = 1 - Math.exp(-2 * Math.PI * 150 / SAMPLE_RATE);
const ANALYSIS_TIMEOUT_MS = 180_000;

export type SoundEnergy = { readonly full: readonly number[]; readonly bass: readonly number[] };

/** Mean energy per hop. Samples are reduced as they arrive, so an hour of sound stays small. */
/** Plain audio files. A playlist that calls itself a song could otherwise make FFmpeg open other files or addresses. */
export const SONG_FILES_ONLY = ['-protocol_whitelist', 'file', '-format_whitelist', 'mp3,mov,aac,flac,wav,ogg,aiff,asf'] as const;

export function readSoundEnergy(input: { readonly ffmpegPath: string; readonly filePath: string; readonly startMs: number; readonly endMs: number; readonly signal?: AbortSignal | undefined; /** For a file from outside a project. */ readonly songOnly?: boolean }): Promise<SoundEnergy | null> {
  return new Promise((resolve) => {
    if (input.signal?.aborted) { resolve(null); return; }
    const child = localProcesses.launch(() => spawn(input.ffmpegPath, [
      '-nostdin', '-v', 'error', ...(input.songOnly ? SONG_FILES_ONLY : []), '-ss', (input.startMs / 1_000).toFixed(3), '-t', ((input.endMs - input.startMs) / 1_000).toFixed(3), '-i', input.filePath,
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-'
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const full: number[] = [], bass: number[] = [];
    let rest: Buffer = Buffer.alloc(0), count = 0, fullSum = 0, bassSum = 0, low = 0;
    child.stdout!.on('data', (chunk: Buffer) => {
      const data = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
      const usable = data.length - data.length % 4;
      for (let at = 0; at < usable; at += 4) {
        const sample = data.readFloatLE(at);
        low += BASS_COEFFICIENT * (sample - low);
        fullSum += sample * sample;
        bassSum += low * low;
        count += 1;
        if (count === SAMPLES_PER_HOP) {
          full.push(fullSum / count); bass.push(bassSum / count);
          count = 0; fullSum = 0; bassSum = 0;
        }
      }
      rest = data.subarray(usable);
    });
    const stop = (): void => { child.kill('SIGKILL'); };
    const timeout = setTimeout(stop, ANALYSIS_TIMEOUT_MS);
    input.signal?.addEventListener('abort', stop, { once: true });
    const finish = (ok: boolean): void => {
      clearTimeout(timeout);
      input.signal?.removeEventListener('abort', stop);
      resolve(ok && full.length > 0 ? { full, bass } : null);
    };
    child.once('error', () => finish(false));
    child.once('close', (code) => finish(code === 0));
  });
}

/** Levels in decibels, smoothed over 50 ms so a gap between syllables is not a pause. */
export function levelsDb(energy: readonly number[]): readonly number[] {
  return energy.map((_, index) => {
    const near = energy.slice(Math.max(0, index - 2), index + 3);
    return 10 * Math.log10(Math.max(1e-10, near.reduce((total, value) => total + value, 0) / near.length));
  });
}
