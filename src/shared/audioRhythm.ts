/** Reading pauses and beats out of a sound's level. Pure; the decoding lives in main. */
export const LEVEL_HOP_MS = 10;

export type TimeRange = { readonly startMs: number; readonly endMs: number };

function percentile(sorted: readonly number[], fraction: number): number {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)))] ?? -100;
}

/**
 * The level below which this recording is a pause.
 *
 * Relative to the recording, because a fixed number is wrong for every
 * microphone but one. `null` when loud and quiet are too close together to tell
 * apart, which is what music or steady noise looks like.
 */
export function pauseThresholdDb(levelsDb: readonly number[]): number | null {
  if (levelsDb.length === 0) return null;
  const sorted = [...levelsDb].sort((left, right) => left - right);
  const loud = percentile(sorted, 0.9);
  if (loud < -60) return null;
  const floor = Math.max(loud - 50, percentile(sorted, 0.05));
  return loud - floor < 12 ? null : floor + (loud - floor) * 0.35;
}

export type VoiceLevels = {
  /** Where this stretch of sound sits on the timeline. */
  readonly startMs: number;
  readonly endMs: number;
  readonly levelsDb: readonly number[];
  readonly thresholdDb: number;
};

/**
 * Stretches of the timeline where someone is on screen or on mic and nobody speaks.
 *
 * A moment with no voice clip at all is not a pause: it is a cutaway or a title,
 * and somebody put it there.
 */
export function speechPauses(voices: readonly VoiceLevels[], durationMs: number, options: { readonly minPauseMs: number; readonly paddingMs: number }): readonly TimeRange[] {
  const steps = Math.ceil(durationMs / LEVEL_HOP_MS);
  const present = new Uint8Array(steps), speaking = new Uint8Array(steps);
  for (const voice of voices) {
    const count = voice.levelsDb.length, span = voice.endMs - voice.startMs;
    if (count === 0 || span <= 0) continue;
    for (let step = Math.floor(voice.startMs / LEVEL_HOP_MS); step < Math.min(steps, voice.endMs / LEVEL_HOP_MS); step += 1) {
      present[step] = 1;
      const level = voice.levelsDb[Math.max(0, Math.min(count - 1, Math.floor((step * LEVEL_HOP_MS - voice.startMs) / span * count)))]!;
      if (level >= voice.thresholdDb) speaking[step] = 1;
    }
  }
  const pauses: TimeRange[] = [];
  for (let step = 0; step < steps; step += 1) {
    if (present[step] !== 1 || speaking[step] === 1) continue;
    let end = step;
    while (end < steps && present[end] === 1 && speaking[end] !== 1) end += 1;
    if ((end - step) * LEVEL_HOP_MS >= options.minPauseMs) {
      // Breath belongs next to a word. Where the voice clip itself starts or
      // ends there is no word, and leaving some would strand a sliver of picture.
      const startMs = step * LEVEL_HOP_MS + (speaking[step - 1] === 1 ? options.paddingMs : 0);
      const endMs = end === steps ? durationMs : end * LEVEL_HOP_MS - (speaking[end] === 1 ? options.paddingMs : 0);
      if (endMs - startMs >= 40) pauses.push({ startMs: Math.round(startMs), endMs: Math.round(endMs) });
    }
    step = end;
  }
  return pauses;
}

/** What is left once some ranges are taken out. */
export function keptRanges(removed: readonly TimeRange[], durationMs: number): readonly TimeRange[] {
  const kept: TimeRange[] = [];
  let at = 0;
  for (const range of removed) {
    if (range.startMs > at) kept.push({ startMs: at, endMs: range.startMs });
    at = range.endMs;
  }
  const end = Math.floor(durationMs);
  if (end > at) kept.push({ startMs: at, endMs: end });
  return kept;
}

export type BeatTrack = { readonly bpm: number; readonly beatsMs: readonly number[]; /** 0–1; how strongly the sound repeats at this tempo. */ readonly confidence: number };

/**
 * Beats from how suddenly each moment gets louder.
 *
 * The usual two steps: find the spacing at which the attacks best line up with
 * themselves, then walk through picking attacks that keep near that spacing.
 * `bass` and `full` are linear energies, one per hop.
 */
export function findBeats(bass: readonly number[], full: readonly number[]): BeatTrack | null {
  const length = Math.min(bass.length, full.length);
  if (length * LEVEL_HOP_MS < 3_000) return null;
  const rise = (energy: readonly number[]): number[] => {
    const peak = energy.reduce((high, value) => Math.max(high, value), 0);
    if (peak <= 0) return energy.map(() => 0);
    const log = energy.map((value) => Math.log1p(1_000 * value / peak));
    return log.map((value, index) => Math.max(0, value - (log[index - 1] ?? value)));
  };
  const low = rise(bass), all = rise(full);
  const raw = Array.from({ length }, (_, index) => low[index]! + all[index]!);
  const reach = 25;
  let sum = raw.slice(0, reach).reduce((total, value) => total + value, 0);
  const attack = raw.map((value, index) => {
    const mean = sum / (Math.min(length, index + reach) - Math.max(0, index - reach));
    sum += (raw[index + reach] ?? 0) - (index - reach >= 0 ? raw[index - reach]! : 0);
    return Math.max(0, value - mean);
  });
  const deviation = Math.sqrt(attack.reduce((total, value) => total + value * value, 0) / length);
  if (deviation <= 1e-9) return null;
  const onset = attack.map((value) => value / deviation);
  const repeat = (lag: number): number => {
    let total = 0;
    // A neighbour either side, so a beat between two hops still counts.
    for (let index = lag + 1; index < length; index += 1) total += onset[index]! * Math.max(onset[index - lag - 1]!, onset[index - lag]!, onset[index - lag + 1] ?? 0);
    return total / (length - lag);
  };
  let best = 0, bestScore = -1;
  for (let lag = 30; lag <= 100; lag += 1) {
    const octaves = Math.log2(lag / 50);
    const score = repeat(lag) * Math.exp(-0.5 * (octaves / 0.9) ** 2);
    if (score > bestScore) { best = lag; bestScore = score; }
  }
  const confidence = Math.max(0, Math.min(1, repeat(best) / Math.max(1e-9, onset.reduce((total, value) => total + value * value, 0) / length)));
  if (confidence < 0.2) return null;
  const score = new Float64Array(length), previous = new Int32Array(length).fill(-1);
  for (let index = 0; index < length; index += 1) {
    let top = 0, from = -1;
    for (let back = Math.max(0, index - 2 * best); back <= index - Math.ceil(best / 2); back += 1) {
      const candidate = score[back]! - 100 * Math.log((index - back) / best) ** 2;
      if (candidate > top) { top = candidate; from = back; }
    }
    score[index] = onset[index]! + top;
    previous[index] = from;
  }
  let at = length - 1;
  for (let index = Math.max(0, length - best); index < length; index += 1) if (score[index]! > score[at]!) at = index;
  const beats: number[] = [];
  for (; at >= 0; at = previous[at]!) beats.push(at * LEVEL_HOP_MS);
  beats.reverse();
  if (beats.length < 4) return null;
  const bpm = 60_000 * (beats.length - 1) / (beats.at(-1)! - beats[0]!);
  return { bpm: Math.round(bpm * 10) / 10, beatsMs: beats, confidence: Math.round(confidence * 100) / 100 };
}
