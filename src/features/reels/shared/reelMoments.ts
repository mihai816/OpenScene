import type { FootageEvidence } from './reelPlan';

export type SourceRange = { readonly startMs: number; readonly endMs: number };
export type PlacedMoment = SourceRange & { readonly evidence: FootageEvidence };

const overlaps = (startMs: number, endMs: number, taken: readonly SourceRange[]): boolean => taken.some(range => startMs < range.endMs && endMs > range.startMs);

/** A window of exactly `lengthMs` that contains the moment, sits inside the source and avoids footage already used. */
export function placeMoment(evidence: FootageEvidence, lengthMs: number, sourceDurationMs: number, taken: readonly SourceRange[], sentenceStarts: readonly number[] = []): PlacedMoment | null {
  const earliest = Math.max(0, evidence.timeMs - lengthMs + 1), latest = Math.min(sourceDurationMs - lengthMs, evidence.timeMs);
  if (latest < earliest) return null;
  const ideal = Math.min(latest, Math.max(earliest, Math.round(evidence.timeMs - lengthMs / 2)));
  const nearest = (starts: readonly number[]): number | undefined => starts
    .filter(start => Number.isSafeInteger(start) && start >= earliest && start <= latest && !overlaps(start, start + lengthMs, taken))
    .sort((left, right) => Math.abs(left - ideal) - Math.abs(right - ideal) || left - right)[0];
  // Speech should not begin mid-sentence when a sentence starts close by.
  const start = nearest(sentenceStarts.filter(value => Math.abs(value - ideal) <= lengthMs / 3)) ?? nearest([ideal, ...taken.flatMap(range => [range.endMs, range.startMs - lengthMs])]);
  return start === undefined ? null : { startMs: start, endMs: start + lengthMs, evidence };
}

/** Best first. Opinion leads and measured change breaks ties, so a silent unbroken shot still has a ranking. */
export function rankEvidence(evidence: readonly FootageEvidence[]): readonly FootageEvidence[] {
  const score = (item: FootageEvidence): number => item.interest / 10 + item.activity / 2;
  return [...evidence].sort((left, right) => score(right) - score(left) || left.timeMs - right.timeMs);
}

/** Split a length into equal parts without losing a millisecond. */
export function splitDuration(durationMs: number, parts: number): readonly number[] {
  const each = Math.floor(durationMs / parts);
  return Array.from({ length: parts }, (_, index) => index === parts - 1 ? durationMs - each * (parts - 1) : each);
}

/** Take the preferred moments first, then the best remaining ones, and return them in recorded order. */
export function chooseMoments(preferred: readonly FootageEvidence[], all: readonly FootageEvidence[], lengthsMs: readonly number[], sourceDurationMs: number,
  used: readonly SourceRange[], sentenceStarts: readonly number[] = []): readonly PlacedMoment[] | null {
  const longest = Math.max(...lengthsMs), placed: PlacedMoment[] = [];
  for (const item of [...preferred, ...rankEvidence(all)]) {
    if (placed.length === lengthsMs.length) break;
    if (placed.some(moment => item.timeMs >= moment.startMs && item.timeMs < moment.endMs)) continue;
    const moment = placeMoment(item, longest, sourceDurationMs, [...used, ...placed], sentenceStarts);
    if (moment) placed.push(moment);
  }
  if (placed.length < lengthsMs.length) return null;
  return placed.sort((left, right) => left.startMs - right.startMs).map((moment, index) => {
    // Windows are placed at the longest length; a shorter slot trims the far side from the moment.
    const extra = longest - lengthsMs[index]!;
    return moment.evidence.timeMs < moment.endMs - extra ? { ...moment, endMs: moment.endMs - extra } : { ...moment, startMs: moment.startMs + extra };
  });
}
