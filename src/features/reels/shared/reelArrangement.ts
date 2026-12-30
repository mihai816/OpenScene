/**
 * An order of moments that somebody chose for a song, in place of the order in which they were filmed.
 *
 * It says what is shown when and why. The builder keeps the time: cuts on the beat, the part of a video in which the
 * moment is, sound and light. What comes from a model is checked here first.
 */
export type ArrangedTurn = { readonly assetId: string; readonly timeMs: number; readonly stay: 'short' | 'usual' | 'long'; /** Shown at the same time, with a repetition of each lined up. */ readonly with?: string | undefined; readonly why: string };
export type ReelArrangement = { readonly turns: readonly ArrangedTurn[]; /** The turn on which the song hits. */ readonly hit: number };
/** A moment that can be chosen. */
export type OfferedMoment = { readonly assetId: string; readonly timeMs: number; readonly with?: string | undefined; /** Nothing moves around it. */ readonly dead?: boolean | undefined; /** How long its video is. */ readonly clipMs?: number | undefined };
export type ArrangementLimits = {
  /** How long each stay is. */
  readonly stayMs: Readonly<Record<ArrangedTurn['stay'], number>>; readonly pairMs: number;
  readonly wantedMs: number;
  /** The last shot is made longer until the reel ends on a whole bar of four of these. */
  readonly beatMs: number;
  /** Where the song hits, and from where it is loud enough to start. */
  readonly hitAtMs: number; readonly earliestStartMs: number; readonly songMs: number;
};

const same = (turn: ArrangedTurn, moment: OfferedMoment): boolean => turn.assetId === moment.assetId && turn.timeMs === moment.timeMs && turn.with === moment.with;
const lengthOf = (turn: ArrangedTurn, limits: ArrangementLimits): number => turn.with ? limits.pairMs : limits.stayMs[turn.stay];

/** How far into its shot a chosen moment may be, as a share of the shot. */
export const MOMENT_IN_SHOT = { from: 0.25, to: 0.8 } as const;
/**
 * Where the shots of one video start, so that no two of them show the same seconds and each still has its moment in it.
 * As near as possible to where they would start by themselves. Null when the moments are too close together for that.
 */
export function placeApart(shots: readonly { readonly timeMs: number; readonly lengthMs: number; readonly fromMs?: number | undefined }[], clipMs = Infinity): readonly number[] | null {
  const order = shots.map((_, index) => index).sort((left, right) => shots[left]!.timeMs - shots[right]!.timeMs), latest: number[] = [], starts: number[] = [];
  let next = clipMs;
  for (const index of [...order].reverse()) { const { timeMs, lengthMs } = shots[index]!; latest[index] = Math.min(next - lengthMs, Math.max(0, timeMs - lengthMs * MOMENT_IN_SHOT.from)); next = latest[index]!; }
  let free = 0;
  for (const index of order) {
    const { timeMs, lengthMs, fromMs } = shots[index]!, earliest = Math.max(free, Math.min(clipMs - lengthMs, timeMs - lengthMs * MOMENT_IN_SHOT.to));
    if (earliest > latest[index]! + 1) return null;
    starts[index] = Math.min(latest[index]!, Math.max(earliest, fromMs ?? timeMs - lengthMs * 0.6));
    free = starts[index]! + lengthMs;
  }
  return starts;
}

/** What is wrong with an arrangement, in words that whoever made it can act on. Empty when it can be built. */
export function arrangementProblems(arrangement: ReelArrangement, offered: readonly OfferedMoment[], limits: ArrangementLimits): readonly string[] {
  const { turns, hit } = arrangement, problems: string[] = [];
  if (turns.length < 3) return ['Choose at least three moments.'];
  for (const [index, turn] of turns.entries()) {
    const known = offered.find(moment => same(turn, moment));
    if (!known) problems.push(`Shot ${index + 1} is not one of the moments.`);
    else if (known.dead) problems.push(`Nothing moves in shot ${index + 1}. Choose another moment.`);
    if (turns.findIndex(other => other.assetId === turn.assetId && other.timeMs === turn.timeMs && other.with === turn.with) !== index) problems.push(`Shot ${index + 1} is used twice.`);
  }
  // One clip is one set. After the opening it is shown in one go and forward in time: nobody finishes a lift before starting it.
  const after = turns.slice(1).filter(turn => !turn.with);
  for (const assetId of new Set(after.map(turn => turn.assetId))) {
    const places = turns.flatMap((turn, index) => index > 0 && !turn.with && turn.assetId === assetId ? [index] : []), first = places[0]!, last = places.at(-1)!;
    if (turns.slice(first, last + 1).some(turn => turn.assetId !== assetId && turn.with !== assetId)) problems.push(`Shots ${places.map(place => place + 1).join(', ')} are from one clip and have to follow each other.`);
    if (places.some((place, order) => order > 0 && turns[place]!.timeMs < turns[places[order - 1]!]!.timeMs)) problems.push(`Shots ${places.map(place => place + 1).join(', ')} are from one clip and have to be in the order they were filmed.`);
  }
  if (!Number.isInteger(hit) || hit < 0 || hit >= turns.length) return [...problems, 'Say on which shot the song hits.'];
  // The last shot stays twice as long as usual and until the end of a bar, as the builder does it.
  const barMs = limits.beatMs * 4, others = turns.slice(0, -1).reduce((sum, turn) => sum + lengthOf(turn, limits), 0), total = Math.ceil((others + limits.stayMs.usual * 2) / barMs - 1e-6) * barMs, before = turns.slice(0, hit).reduce((sum, turn) => sum + lengthOf(turn, limits), 0);
  const seconds = (ms: number): string => `${Math.round(ms / 100) / 10} seconds`;
  if (Math.abs(total - limits.wantedMs) > limits.stayMs.usual * 1.5) problems.push(`The shots come to ${seconds(total)} and should come to about ${seconds(limits.wantedMs)}.`);
  for (const assetId of new Set(turns.map(turn => turn.assetId))) {
    const places = turns.flatMap((turn, index) => !turn.with && turn.assetId === assetId ? [index] : []), clipMs = offered.find(moment => moment.assetId === assetId)?.clipMs;
    if (places.length > 1 && !placeApart(places.map(place => ({ timeMs: turns[place]!.timeMs, lengthMs: place === turns.length - 1 ? total - others : lengthOf(turns[place]!, limits) })), clipMs)) problems.push(`Shots ${places.map(place => place + 1).join(', ')} would show the same seconds of one clip twice, because their moments are too close together for how long they stay. Leave one out or choose moments further apart.`);
  }
  const room = limits.hitAtMs - limits.earliestStartMs;
  if (before > room) problems.push(`The song hits ${seconds(before)} into the reel, and there are only ${seconds(Math.max(0, room))} of the song before that worth hearing. Put the hit on an earlier shot.`);
  if (limits.hitAtMs - before + total > limits.songMs) problems.push('The song is over before the video. Use an earlier hit.');
  return problems;
}
