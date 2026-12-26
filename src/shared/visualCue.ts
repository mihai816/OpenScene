/** What one looked-at frame says about the user's cue. `match` is the model's answer; the time is measured. */
export type CueFrame = {
  readonly timeMs: number;
  readonly match: 'yes' | 'partly' | 'no';
  readonly seen: string;
};
/** Where the main person is in one frame, 0..1 from the left and top. Null when it was not found. */
export type SubjectPlace = { readonly x: number; readonly y: number } | null;
type Activity = { readonly timeMs: number; readonly activity: number };

/** A stretch that fits the cue. The true start lies between `before` and `startMs`, the true end between `endMs` and `after`. */
export type CueRun = { readonly startMs: number; readonly endMs: number; readonly before: number; readonly after: number; readonly frames: readonly CueFrame[] };
export type CueRange = { readonly startMs: number; readonly endMs: number };

/** Clips that follow a cue keep only their own part of the recording, so more of them fit than when each copies the whole file. */
export const CUE_CLIP_LIMITS = { maxCount: 12, minDurationMs: 3_000, maxDurationMs: 60_000, maxCueLength: 2_000 } as const;
export const DEFAULT_VISUAL_CUE = 'Someone in the middle of an exercise, a lift, a stunt or other physical action. Not resting, waiting, talking, walking around, setting up or an empty shot.';

const LOOKS = { everyMs: 4_000, min: 8, max: 240, extra: 24 } as const;
/** A shorter pause than this belongs to the action: a misread frame, a cut or a breath between repetitions. A longer one is a rest. */
const BRIDGE_MS = 10_000;
/** A moment before the action starts and after it ends reads better than a cut on the first movement. */
const LEAD_MS = 800;
const TIGHT_ENOUGH_MS = 1_200;
const LOOKS_PER_EDGE = 4;

/** Even coverage first, then the busiest moments that fall between two looks. */
export function planCueLooks(durationMs: number, activity: readonly Activity[]): readonly number[] {
  const count = Math.min(LOOKS.max, Math.max(LOOKS.min, Math.ceil(durationMs / LOOKS.everyMs)));
  const times = Array.from({ length: count }, (_, index) => Math.floor((index + 0.5) * durationMs / count));
  const spacing = durationMs / count;
  if (spacing > LOOKS.everyMs * 1.5) {
    let extra: number = LOOKS.extra;
    for (const sample of [...activity].sort((left, right) => right.activity - left.activity || left.timeMs - right.timeMs)) {
      if (extra === 0 || sample.activity < 0.3) break;
      if (times.some(time => Math.abs(time - sample.timeMs) < spacing / 3)) continue;
      times.push(sample.timeMs);
      extra -= 1;
    }
  }
  return [...new Set(times)].sort((left, right) => left - right);
}

/** Join frames that fit into stretches. Frames in between that do not fit only split them when they last as long as a rest. */
export function findCueRuns(looked: readonly CueFrame[], durationMs: number): readonly CueRun[] {
  const frames = [...looked].sort((left, right) => left.timeMs - right.timeMs);
  const groups: number[][] = [];
  for (const [index, frame] of frames.entries()) {
    if (frame.match !== 'yes') continue;
    const group = groups.at(-1), previous = group?.at(-1);
    const joined = previous !== undefined && (frame.timeMs - frames[previous]!.timeMs <= BRIDGE_MS || frames.slice(previous + 1, index).every(between => between.match === 'partly'));
    if (joined) group!.push(index); else groups.push([index]);
  }
  return groups.map(group => ({ startMs: frames[group[0]!]!.timeMs, endMs: frames[group.at(-1)!]!.timeMs, before: frames[group[0]! - 1]?.timeMs ?? 0, after: frames[group.at(-1)! + 1]?.timeMs ?? durationMs,
    frames: group.map(index => frames[index]!) }));
}

const movement = (range: CueRange, activity: readonly Activity[]): number => {
  const inside = activity.filter(sample => sample.timeMs >= range.startMs && sample.timeMs <= range.endMs);
  return inside.length ? inside.reduce((sum, sample) => sum + sample.activity, 0) / inside.length : 0;
};

/** Stretches confirmed by several frames come first, then the ones with the most movement. */
export function rankCueRuns(runs: readonly CueRun[], activity: readonly Activity[]): readonly CueRun[] {
  const sure = (run: CueRun): number => Math.min(3, run.frames.length);
  return [...runs].sort((left, right) => sure(right) - sure(left) || movement(right, activity) - movement(left, activity) || left.startMs - right.startMs);
}

/** Where to look next to find out exactly when a stretch starts and ends. Empty once both are known closely. */
export function planEdgeLooks(run: CueRun): readonly number[] {
  return [[run.before, run.startMs], [run.endMs, run.after]].flatMap(([from, to]) => to! - from! <= TIGHT_ENOUGH_MS ? []
    : Array.from({ length: LOOKS_PER_EDGE }, (_, index) => Math.round(from! + (index + 1) * (to! - from!) / (LOOKS_PER_EDGE + 1))));
}

/**
 * The part of a stretch to keep: a little room around it, no longer than allowed.
 *
 * A stretch that is too long keeps its busiest part. One that is too short gets
 * more room on both sides, but never into `floorMs`, where the clip before ends.
 */
export function cueClipRange(run: CueRun, durationMs: number, bounds: { readonly minMs: number; readonly maxMs: number }, activity: readonly Activity[], floorMs = 0): CueRange | null {
  // The edge lies somewhere between the last look that failed and the first that fitted.
  let startMs = Math.max(floorMs, Math.round((run.before + run.startMs) / 2) - LEAD_MS), endMs = Math.min(durationMs, Math.round((run.endMs + run.after) / 2) + LEAD_MS);
  if (endMs - startMs > bounds.maxMs) {
    const starts = [startMs, ...activity.map(sample => sample.timeMs).filter(time => time > startMs && time + bounds.maxMs <= endMs)];
    let best = -1;
    for (const at of starts) {
      const score = movement({ startMs: at, endMs: at + bounds.maxMs }, activity);
      // A later start has to be clearly busier: the beginning of the action is worth keeping.
      if (score > best * 1.1 || best < 0) { best = score; startMs = at; }
    }
    endMs = startMs + bounds.maxMs;
  } else if (endMs - startMs < bounds.minMs) {
    startMs = Math.max(floorMs, Math.min(startMs - Math.floor((bounds.minMs - (endMs - startMs)) / 2), durationMs - bounds.minMs));
    endMs = Math.min(durationMs, startMs + bounds.minMs);
  }
  return endMs - startMs >= bounds.minMs ? { startMs: Math.round(startMs), endMs: Math.round(endMs) } : null;
}

const median = (values: readonly number[]): number => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)]!;

/** How far from the middle of the crop a person's centre may be, as a share of the way to its side. The rest is for their body. */
const BODY_ROOM = 0.6;

/** The centre that keeps the most positions in view along one direction, and which positions it still loses. */
function axis(positions: readonly number[], visible: number, room: number): { readonly centre: number; readonly outside: (at: number) => boolean } {
  const half = visible / 2, usual = median(positions);
  const outsideOf = (centre: number) => {
    const middle = Math.min(1 - half, Math.max(half, centre));
    // At the edge of the picture itself the crop cuts nothing off.
    return (at: number): boolean => (at < middle && middle > half && middle - at > half * room) || (at > middle && middle < 1 - half && at - middle > half * room);
  };
  const lost = (centre: number): number => positions.filter(outsideOf(centre)).length;
  const between = positions.flatMap((one, index) => positions.slice(index).map(other => Math.round((one + other) * 500) / 1000));
  const centre = [usual, ...between].sort((one, other) => lost(one) - lost(other) || Math.abs(one - usual) - Math.abs(other - usual))[0]!;
  return { centre, outside: outsideOf(centre) };
}

/**
 * Where to centre an upright crop, or null when cropping would lose the subject.
 *
 * Null keeps the whole picture. A person who walks across a wide shot, or whose
 * place was never found, is worth more than a filled frame.
 */
export function cueCropFocus(places: readonly SubjectPlace[], source: { readonly width: number; readonly height: number }, output: { readonly width: number; readonly height: number }): { readonly x: number; readonly y: number } | null {
  const placed = places.filter(place => place !== null);
  if (placed.length === 0 || placed.length * 2 < places.length) return null;
  const scale = Math.max(output.width / source.width, output.height / source.height);
  const across = axis(placed.map(item => item.x), Math.min(1, output.width / (source.width * scale)), BODY_ROOM);
  const down = axis(placed.map(item => item.y), Math.min(1, output.height / (source.height * scale)), 1);
  const lost = placed.filter(item => across.outside(item.x) || down.outside(item.y)).length;
  return lost * 5 > placed.length ? null : { x: across.centre, y: down.centre };
}
