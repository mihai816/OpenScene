import type { PathPoint, PicturePoint } from './clipFraming';

/** Small enough to search quickly, large enough to tell a person from the wall behind them. */
export const TRACKING_FRAME_PX = 192;
export const TRACKING_FRAMES_PER_SECOND = 8;
export const SUBJECT_SIZE = { min: 0.1, max: 0.8, default: 0.3 } as const;

export type GreyFrame = { readonly width: number; readonly height: number; readonly pixels: Uint8Array };
export type TrackedPoint = PicturePoint & { readonly found: boolean };

/** Below this the best match is probably something else. */
const FOUND_SCORE = 0.55;
/** Above this the subject is seen clearly enough to learn how it looks now. */
const LEARN_SCORE = 0.75;
/** After losing the subject, only a clear match counts as seeing it again. */
const REGAIN_SCORE = 0.7;
const SAMPLE_STEP = 2;
/** Farthest a subject is expected to move between two frames, as a part of the longer side. */
const REACH = 0.12;
const MIN_CONTRAST = 4;

type Template = { readonly values: Float32Array; readonly norm: number };

/**
 * Follows one patch of the picture from frame to frame.
 *
 * It compares brightness patterns, so it knows nothing about people. The middle
 * of the patch counts most, because its corners are usually background. The
 * first look is never forgotten, which stops a slow drift onto something else.
 */
export class SubjectTracker {
  private readonly half: number;
  private readonly weights: Float32Array;
  private readonly offsets: readonly (readonly [number, number])[];
  private readonly first: Template;
  private recent: Template;
  private x: number;
  private y: number;
  private lost = false;

  private constructor(frame: GreyFrame, x: number, y: number, half: number) {
    this.half = half;
    const offsets: [number, number][] = [], weights: number[] = [];
    for (let dy = -half; dy <= half; dy += SAMPLE_STEP) for (let dx = -half; dx <= half; dx += SAMPLE_STEP) {
      offsets.push([dx, dy]);
      weights.push(Math.exp(-(dx * dx + dy * dy) / (0.5 * half * half)));
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    this.offsets = offsets;
    this.weights = Float32Array.from(weights, (weight) => weight / total);
    this.x = x;
    this.y = y;
    this.first = this.recent = this.look(frame, x, y);
  }

  /** Null when the place is too plain to recognise again, such as a bare wall. */
  static start(frame: GreyFrame, point: PicturePoint, size: number = SUBJECT_SIZE.default): SubjectTracker | null {
    const half = Math.max(5, Math.round(Math.min(frame.width, frame.height) * size / 2));
    const tracker = new SubjectTracker(frame, inside(point.x * frame.width, frame.width), inside(point.y * frame.height, frame.height), half);
    return tracker.first.norm < MIN_CONTRAST ? null : tracker;
  }

  next(frame: GreyFrame): TrackedPoint {
    const reach = this.lost ? Math.max(frame.width, frame.height) : Math.max(4, Math.round(Math.max(frame.width, frame.height) * REACH));
    const coarse = this.lost ? 4 : 2;
    let best = this.search(frame, this.x, this.y, reach, coarse);
    best = this.search(frame, best.x, best.y, coarse - 1, 1);
    const found = best.score >= (this.lost ? REGAIN_SCORE : FOUND_SCORE);
    this.lost = !found;
    if (found) {
      this.x = best.x;
      this.y = best.y;
      if (best.score >= LEARN_SCORE) this.recent = this.look(frame, best.x, best.y);
    }
    return { x: this.x / frame.width, y: this.y / frame.height, found };
  }

  private search(frame: GreyFrame, x: number, y: number, reach: number, step: number): { readonly x: number; readonly y: number; readonly score: number } {
    let best = { x, y, score: -1 };
    const fromY = Math.max(0, y - reach), toY = Math.min(frame.height - 1, y + reach), fromX = Math.max(0, x - reach), toX = Math.min(frame.width - 1, x + reach);
    for (let atY = fromY; atY <= toY; atY += step) for (let atX = fromX; atX <= toX; atX += step) {
      const seen = this.look(frame, atX, atY);
      // Of two equal matches the nearer one is far more likely to be the subject.
      const distance = Math.hypot(atX - this.x, atY - this.y) / Math.max(frame.width, frame.height);
      const score = 0.6 * this.match(this.recent, seen) + 0.4 * this.match(this.first, seen) - 0.15 * distance;
      if (score > best.score) best = { x: atX, y: atY, score };
    }
    return best;
  }

  /** The patch around a place with its brightness and contrast taken out. */
  private look({ width, height, pixels }: GreyFrame, x: number, y: number): Template {
    const { offsets, weights } = this, values = new Float32Array(offsets.length);
    let mean = 0;
    for (let index = 0; index < offsets.length; index += 1) {
      const [dx, dy] = offsets[index]!;
      const value = pixels[Math.min(height - 1, Math.max(0, y + dy)) * width + Math.min(width - 1, Math.max(0, x + dx))]!;
      values[index] = value;
      mean += value * weights[index]!;
    }
    let spread = 0;
    for (let index = 0; index < values.length; index += 1) {
      const value = values[index]! - mean;
      values[index] = value;
      spread += value * value * weights[index]!;
    }
    return { values, norm: Math.sqrt(spread) };
  }

  private match(template: Template, seen: Template): number {
    if (template.norm < 0.5 || seen.norm < 0.5) return 0;
    let sum = 0;
    for (let index = 0; index < seen.values.length; index += 1) sum += template.values[index]! * seen.values[index]! * this.weights[index]!;
    return sum / (template.norm * seen.norm);
  }
}

const inside = (value: number, size: number): number => Math.min(size - 1, Math.max(0, Math.round(value)));

/** How far the subject may wander before the picture moves with it. Keeps small sways from shaking the shot. */
const STILL_ZONE = 0.015;
const SMOOTH_MS = 400;
const MAX_PATH_POINTS = 48;

/**
 * Turn raw positions into a camera move a person might make.
 *
 * The camera rests until the subject leaves a small zone, starts and stops
 * gently, and is described by as few points as follow it closely.
 */
export function cameraPath(points: readonly (PicturePoint & { readonly atMs: number })[], axes: { readonly x: boolean; readonly y: boolean }): readonly PathPoint[] {
  if (points.length < 2) return points;
  const follow = (values: readonly number[], used: boolean): readonly number[] => {
    if (!used) return values.map(() => 0.5);
    let camera = values[0]!;
    const rested = values.map((value) => (camera = Math.max(value - STILL_ZONE, Math.min(value + STILL_ZONE, camera))));
    return rested.map((_, index) => {
      let sum = 0, weight = 0;
      for (let other = index; other >= 0 && points[index]!.atMs - points[other]!.atMs < SMOOTH_MS; other -= 1) add(other);
      for (let other = index + 1; other < points.length && points[other]!.atMs - points[index]!.atMs < SMOOTH_MS; other += 1) add(other);
      return sum / weight;
      function add(other: number): void {
        const share = 1 - Math.abs(points[other]!.atMs - points[index]!.atMs) / SMOOTH_MS;
        sum += rested[other]! * share;
        weight += share;
      }
    });
  };
  const xs = follow(points.map((point) => point.x), axes.x), ys = follow(points.map((point) => point.y), axes.y);
  const smooth = points.map(({ atMs }, index) => ({ atMs, x: xs[index]!, y: ys[index]! }));
  for (let tolerance = 0.004; ; tolerance *= 1.5) {
    const kept = simplify(smooth, tolerance);
    if (kept.length <= MAX_PATH_POINTS) return kept;
  }
}

/** Keep only the points a straight line between their neighbours would miss. */
function simplify(points: readonly PathPoint[], tolerance: number): readonly PathPoint[] {
  const keep = new Set([0, points.length - 1]), open: [number, number][] = [[0, points.length - 1]];
  for (let range = open.pop(); range; range = open.pop()) {
    const [from, to] = range, start = points[from]!, end = points[to]!;
    let worst = -1, far = tolerance;
    for (let index = from + 1; index < to; index += 1) {
      const point = points[index]!, part = (point.atMs - start.atMs) / (end.atMs - start.atMs);
      const miss = Math.max(Math.abs(point.x - start.x - (end.x - start.x) * part), Math.abs(point.y - start.y - (end.y - start.y) * part));
      if (miss > far) { far = miss; worst = index; }
    }
    if (worst >= 0) { keep.add(worst); open.push([from, worst], [worst, to]); }
  }
  return points.filter((_, index) => keep.has(index));
}

/** Stretches where the subject was out of sight for longer than a blink. */
export function lostStretches(points: readonly { readonly atMs: number; readonly found: boolean }[], minimumMs = 750): readonly { readonly startMs: number; readonly endMs: number }[] {
  const stretches: { startMs: number; endMs: number }[] = [];
  let from: number | null = null;
  for (const [index, point] of points.entries()) {
    if (!point.found) from ??= point.atMs;
    const last = index === points.length - 1;
    if (from !== null && (point.found || last)) {
      if (point.atMs - from >= minimumMs) stretches.push({ startMs: Math.round(from), endMs: Math.round(point.atMs) });
      from = null;
    }
  }
  return stretches;
}
