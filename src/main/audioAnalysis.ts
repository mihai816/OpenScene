import { spawn } from 'node:child_process';
import { LEVEL_HOP_MS } from '../shared/audioRhythm';
import { localProcesses } from './localProcesses';

const SAMPLE_RATE = 11_000;
const SAMPLES_PER_HOP = SAMPLE_RATE * LEVEL_HOP_MS / 1_000;
/** One pole at about 150 Hz: enough to separate a kick from everything above it. */
const BASS_COEFFICIENT = 1 - Math.exp(-2 * Math.PI * 150 / SAMPLE_RATE);
const ANALYSIS_TIMEOUT_MS = 180_000;

/** Where voices, shouts and the knock of plates are, and the bass of a room's music is not. */
export const VOICE_BAND = 'bandpass=f=1200:width_type=h:w=1600';

export type SoundEnergy = { readonly full: readonly number[]; readonly bass: readonly number[] };

/** Mean energy per hop. Samples are reduced as they arrive, so an hour of sound stays small. */
/** Plain audio files. A playlist that calls itself a song could otherwise make FFmpeg open other files or addresses. */
export const SONG_FILES_ONLY = ['-protocol_whitelist', 'file', '-format_whitelist', 'mp3,mov,aac,flac,wav,ogg,aiff,asf'] as const;

export function readSoundEnergy(input: { readonly ffmpegPath: string; readonly filePath: string; readonly startMs: number; readonly endMs: number; readonly signal?: AbortSignal | undefined; /** For a file from outside a project. */ readonly songOnly?: boolean; /** Only this part of the sound, as an FFmpeg audio filter. */ readonly band?: typeof VOICE_BAND }): Promise<SoundEnergy | null> {
  return new Promise((resolve) => {
    if (input.signal?.aborted) { resolve(null); return; }
    const child = localProcesses.launch(() => spawn(input.ffmpegPath, [
      '-nostdin', '-v', 'error', ...(input.songOnly ? SONG_FILES_ONLY : []), '-ss', (input.startMs / 1_000).toFixed(3), '-t', ((input.endMs - input.startMs) / 1_000).toFixed(3), '-i', input.filePath,
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(SAMPLE_RATE), ...(input.band ? ['-af', input.band] : []), '-f', 'f32le', '-'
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

const PEAK_SAMPLE_RATE = 24_000;
/** The containers a project takes. This runs on every file as a project opens, so a list posing as a video must not lead FFmpeg to other files or addresses. */
const PROJECT_MEDIA_ONLY = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm,mp3,aac,flac,wav,ogg'] as const;

/**
 * The loudest sample in each step of a file's sound, from 0 to 1. Null when it has none.
 *
 * FFmpeg skips the pictures and the samples are reduced as they arrive, so a
 * video of a gigabyte costs a few numbers. Both channels count: sound panned to
 * one side is still sound.
 */
export function readSoundPeaks(input: { readonly ffmpegPath: string; readonly filePath: string; readonly peaksPerSecond: number }): Promise<readonly number[] | null> {
  return new Promise((resolve) => {
    const child = localProcesses.launch(() => spawn(input.ffmpegPath, [
      '-nostdin', '-v', 'error', ...PROJECT_MEDIA_ONLY, '-i', input.filePath, '-map', '0:a:0', '-vn', '-ac', '2', '-ar', String(PEAK_SAMPLE_RATE), '-f', 's16le', '-'
    ], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    const samplesPerPeak = Math.max(1, Math.round(PEAK_SAMPLE_RATE / input.peaksPerSecond)) * 2;
    const peaks: number[] = [];
    let rest: Buffer = Buffer.alloc(0), count = 0, loudest = 0;
    child.stdout!.on('data', (chunk: Buffer) => {
      const data = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
      const usable = data.length - data.length % 2;
      for (let at = 0; at < usable; at += 2) {
        const level = Math.abs(data.readInt16LE(at));
        if (level > loudest) loudest = level;
        count += 1;
        if (count === samplesPerPeak) { peaks.push(loudest / 32_768); count = 0; loudest = 0; }
      }
      rest = data.subarray(usable);
    });
    const timeout = setTimeout(() => { child.kill('SIGKILL'); }, ANALYSIS_TIMEOUT_MS);
    const finish = (ok: boolean): void => {
      clearTimeout(timeout);
      if (count > 0) peaks.push(loudest / 32_768);
      resolve(ok && peaks.length > 0 ? peaks : null);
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
