/** What a source contains and where that lands in the edit. Pure; decoding and transcription live in main. */
import { LEVEL_HOP_MS, pauseThresholdDb, speechPauses, type TimeRange } from './audioRhythm';
import type { SubtitleCue } from './narrationPlan';
import { clipTimelineEndMs, timelineTimeMsAt } from './timelineClipGeometry';
import type { TimelineDocument } from './timelineTypes';

export type TimelinePlacement = TimeRange & { readonly clipId: string };

/**
 * Where a stretch of a source plays in the edit, if it does.
 *
 * Trims, placement and speed all sit between the two clocks, and a model doing
 * that sum by hand gets it wrong often enough to matter.
 */
export function placementsOf(timeline: TimelineDocument, assetId: string, range: TimeRange): readonly TimelinePlacement[] {
  return timeline.tracks.flatMap((track) => track.clips).flatMap((clip) => {
    if (clip.assetId !== assetId || range.endMs < clip.sourceStartMs || range.startMs >= clip.sourceEndMs) return [];
    const startMs = Math.max(clip.timelineStartMs, timelineTimeMsAt(clip, range.startMs));
    const endMs = Math.min(clipTimelineEndMs(clip), timelineTimeMsAt(clip, range.endMs));
    return endMs < startMs ? [] : [{ clipId: clip.id, startMs: Math.round(startMs), endMs: Math.round(endMs) }];
  });
}

export type SoundMap = {
  readonly averageDb: number;
  /** One level per step, for the shape of the whole recording. */
  readonly levels: { readonly everyMs: number; readonly db: readonly number[] };
  /** The loudest separate moments: laughter, a shout, an impact, a drop. */
  readonly loudMoments: readonly { readonly atMs: number; readonly aboveAverageDb: number }[];
  readonly quietStretches: readonly TimeRange[];
};

const toDb = (energy: number): number => Math.round(100 * Math.log10(Math.max(1e-10, energy))) / 10;
const mean = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0) / Math.max(1, values.length);

function chunks(energy: readonly number[], size: number): readonly number[] {
  return Array.from({ length: Math.ceil(energy.length / size) }, (_, index) => mean(energy.slice(index * size, (index + 1) * size)));
}

/** `energy` is linear, one per hop, from the start of the source; `levelsDb` the same, smoothed. */
export function mapSound(energy: readonly number[], levelsDb: readonly number[]): SoundMap {
  const durationMs = energy.length * LEVEL_HOP_MS, average = toDb(mean(energy));
  const step = Math.max(1, Math.ceil(durationMs / 60 / 1_000)) * 1_000;
  const halves = chunks(energy, 500 / LEVEL_HOP_MS).map(toDb);
  const loudMoments: { atMs: number; aboveAverageDb: number }[] = [];
  for (const { db, index } of halves.map((db, index) => ({ db, index })).sort((a, b) => b.db - a.db)) {
    if (db < average + 4 || loudMoments.length === 12) break;
    if (loudMoments.every((moment) => Math.abs(moment.atMs - index * 500) >= 3_000)) loudMoments.push({ atMs: index * 500, aboveAverageDb: Math.round(db - average) });
  }
  const threshold = pauseThresholdDb(levelsDb);
  const quiet = threshold === null ? [] : speechPauses([{ startMs: 0, endMs: durationMs, levelsDb, thresholdDb: threshold }], durationMs, { minPauseMs: 1_000, paddingMs: 0 });
  return {
    averageDb: average,
    levels: { everyMs: step, db: chunks(energy, step / LEVEL_HOP_MS).map((value) => Math.round(toDb(value))) },
    loudMoments: loudMoments.sort((a, b) => a.atMs - b.atMs),
    quietStretches: [...quiet].sort((a, b) => (b.endMs - b.startMs) - (a.endMs - a.startMs)).slice(0, 20).sort((a, b) => a.startMs - b.startMs)
  };
}

export type SpokenWord = { readonly text: string; readonly startMs: number; readonly endMs: number };
export type SpeechSlip = TimeRange & { readonly kind: 'filler' | 'repeat' | 'retake'; readonly text: string };

/** Sounds that are never a word. "Like" and "so" can be either, so they are left to the reader. */
const FILLERS = new Set(['um', 'umm', 'uhm', 'uh', 'uhh', 'er', 'erm', 'ehm', 'hmm', 'mmm', 'äh', 'ähm', 'euh']);
const RETAKE_WORDS = 4;
const RETAKE_WITHIN_MS = 25_000;
const plain = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/**
 * Places a speaker stumbled: a filler, a phrase said twice running, or a line
 * started over a little later.
 *
 * Candidates, not cuts. A repeat can be for emphasis, and a transcript often
 * leaves fillers out. For a repeat or retake the range covers the earlier
 * attempt, up to where the later one starts.
 */
export function findSpeechSlips(words: readonly SpokenWord[]): readonly SpeechSlip[] {
  const said = words.map((word) => ({ ...word, plain: plain(word.text) })).filter((word) => word.plain !== '');
  const slips: SpeechSlip[] = [];
  const text = (from: number, to: number): string => said.slice(from, to).map((word) => word.text.trim()).join(' ');
  const same = (from: number, other: number, length: number): boolean => other + length <= said.length
    && Array.from({ length }, (_, offset) => offset).every((offset) => said[from + offset]!.plain === said[other + offset]!.plain);
  for (let at = 0; at < said.length; at += 1) {
    const word = said[at]!;
    if (FILLERS.has(word.plain)) { slips.push({ kind: 'filler', text: word.text.trim(), startMs: word.startMs, endMs: word.endMs }); continue; }
    const repeated = [4, 3, 2, 1].find((length) => same(at, at + length, length));
    if (repeated !== undefined) {
      slips.push({ kind: 'repeat', text: text(at, at + repeated), startMs: word.startMs, endMs: said[at + repeated]!.startMs });
      at += repeated - 1;
      continue;
    }
    let again = at + RETAKE_WORDS + 1;
    while (again < said.length && said[again]!.startMs - word.startMs <= RETAKE_WITHIN_MS && !same(at, again, RETAKE_WORDS)) again += 1;
    if (again < said.length && said[again]!.startMs - word.startMs <= RETAKE_WITHIN_MS) {
      slips.push({ kind: 'retake', text: text(at, Math.min(again, at + 12)), startMs: word.startMs, endMs: said[again]!.startMs });
      at = again - 1;
    }
  }
  return slips;
}

export type TranscriptPage = { readonly cues: readonly SubtitleCue[]; readonly nextFromMs?: number };

/** As many whole phrases as fit, starting at `fromMs`; a long recording is read a page at a time. */
export function transcriptPage(cues: readonly SubtitleCue[], fromMs: number, maxCharacters: number): TranscriptPage {
  const rest = cues.filter((cue) => cue.endMs > fromMs);
  let used = 0, count = 0;
  while (count < rest.length && (count === 0 || used + rest[count]!.text.length <= maxCharacters)) { used += rest[count]!.text.length; count += 1; }
  const next = rest[count];
  return { cues: rest.slice(0, count), ...(next === undefined ? {} : { nextFromMs: next.startMs }) };
}
