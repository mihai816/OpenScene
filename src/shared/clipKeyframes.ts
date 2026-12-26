import { applyEasing, buildFfmpegEasingExpr } from './clipEasing';
import {
  CLIP_EFFECT_PROPERTIES,
  KEYFRAME_INTERPOLATIONS,
  type ClipEffectProperty,
  type ClipKeyframe,
  type KeyframeInterpolation,
  type PersistedTimelineClip
} from './timelineTypes';

/**
 * What a keyframed property is worth at a moment.
 *
 * One rule, read two ways: the program monitor samples it and the FFmpeg graph
 * compiles it into an expression. They live side by side because animation that
 * plays in the editor and is missing from the file is the bug this replaced.
 *
 * A keyframe's `interpolation` describes the segment that *starts* there. Before
 * the first keyframe and after the last one the nearest value holds.
 */
export function isKeyframeInterpolation(value: unknown): value is KeyframeInterpolation {
  return typeof value === 'string' && (KEYFRAME_INTERPOLATIONS as readonly string[]).includes(value);
}

export function propertyKeyframes(keyframes: readonly ClipKeyframe[], property: ClipEffectProperty): readonly ClipKeyframe[] {
  return keyframes
    .filter((keyframe) => keyframe.property === property)
    .sort((left, right) => left.timelineTimeMs - right.timelineTimeMs);
}

function sample(points: readonly ClipKeyframe[], atMs: number): number {
  const first = points[0]!;
  if (atMs <= first.timelineTimeMs) return first.value;
  for (let index = 1; index < points.length; index += 1) {
    const before = points[index - 1]!, after = points[index]!;
    if (atMs > after.timelineTimeMs) continue;
    if (atMs === after.timelineTimeMs) return after.value;
    if (before.interpolation === 'hold') return before.value;
    const progress = (atMs - before.timelineTimeMs) / (after.timelineTimeMs - before.timelineTimeMs);
    return before.value + (after.value - before.value) * applyEasing(progress, before.interpolation);
  }
  return points.at(-1)!.value;
}

/** The animated value, or the clip's own setting where nothing animates it. */
export function keyframedValue(clip: PersistedTimelineClip, property: ClipEffectProperty, atMs: number): number {
  const points = propertyKeyframes(clip.keyframes ?? [], property);
  return points.length === 0 ? clip.effects[property] : sample(points, atMs);
}

/** Whether a property is ever above zero, so a clip that animates up from nothing is still drawn or heard. */
export function propertyIsEverPositive(clip: PersistedTimelineClip, property: ClipEffectProperty): boolean {
  const points = propertyKeyframes(clip.keyframes ?? [], property);
  return points.length === 0 ? clip.effects[property] > 0 : points.some((point) => point.value > 0);
}

/**
 * The keyframes a slice of a clip keeps, plus the value at each cut edge.
 *
 * Dropping what falls outside is not enough: a clip cut halfway through a
 * punch-in would jump back to its resting size at the cut. An edge is sampled
 * only where animation continues beyond it.
 */
export function sliceKeyframes(keyframes: readonly ClipKeyframe[], startMs: number, endMs: number): readonly ClipKeyframe[] {
  return CLIP_EFFECT_PROPERTIES.flatMap((property) => {
    const points = propertyKeyframes(keyframes, property);
    const kept = points.filter((point) => point.timelineTimeMs >= startMs && point.timelineTimeMs <= endMs);
    if (points.length === kept.length) return kept;
    const before = points.filter((point) => point.timelineTimeMs < startMs).at(-1);
    const after = points.some((point) => point.timelineTimeMs > endMs);
    const slice = [...kept];
    if (before !== undefined && kept[0]?.timelineTimeMs !== startMs) {
      slice.unshift({ property, timelineTimeMs: startMs, value: sample(points, startMs), interpolation: before.interpolation });
    }
    if (after && slice.at(-1)?.timelineTimeMs !== endMs) {
      slice.push({ property, timelineTimeMs: endMs, value: sample(points, endMs), interpolation: 'linear' });
    }
    return slice;
  }).sort((left, right) => left.timelineTimeMs - right.timelineTimeMs || left.property.localeCompare(right.property));
}

function fmt(value: number): string {
  return Number(value.toFixed(6)).toString();
}

/**
 * The same curve as an FFmpeg expression over timeline seconds, or `null` when
 * nothing animates the property.
 *
 * The segments are arranged as a balanced tree of `if`s. FFmpeg refuses deeply
 * nested expressions, and a clip may carry a thousand keyframes.
 */
export function ffmpegKeyframeExpr(
  clip: PersistedTimelineClip,
  property: ClipEffectProperty,
  timeVariable = 't',
  timeOffsetMs = 0
): string | null {
  const points = propertyKeyframes(clip.keyframes ?? [], property);
  if (points.length === 0) return null;
  const at = (point: ClipKeyframe): string => fmt((point.timelineTimeMs - timeOffsetMs) / 1000);
  // branches[i] applies until points[i]; the last one holds for good.
  const branches = points.map((point, index) => {
    const before = points[index - 1];
    if (before === undefined) return fmt(point.value);
    if (before.interpolation === 'hold' || before.value === point.value) return fmt(before.value);
    const start = fmt((before.timelineTimeMs - timeOffsetMs) / 1000);
    const span = fmt((point.timelineTimeMs - before.timelineTimeMs) / 1000);
    if (span === '0') return fmt(point.value);
    const progress = buildFfmpegEasingExpr(`(${timeVariable}-(${start}))/${span}`, before.interpolation);
    return `(${fmt(before.value)}+(${fmt(point.value - before.value)})*${progress})`;
  });
  branches.push(fmt(points.at(-1)!.value));
  const build = (low: number, high: number): string => {
    if (low === high) return branches[low]!;
    const middle = Math.floor((low + high) / 2);
    return `if(lt(${timeVariable},${at(points[middle]!)}),${build(low, middle)},${build(middle + 1, high)})`;
  };
  return build(0, branches.length - 1);
}
