import type { OutputFrame } from './outputFrame';
import { keyframedValue } from './clipKeyframes';
import { mirroredPoint } from './clipMirror';
import { clipTimelineEndMs } from './timelineClipGeometry';
import { CLIP_EFFECT_RANGES, type ClipEffectProperty, type ClipEffects, type ClipKeyframe, type KeyframeInterpolation, type MediaAsset, type PersistedTimelineClip } from './timelineTypes';

export const CLIP_FIT_MODES = ['contain', 'cover'] as const;
export type ClipFitMode = (typeof CLIP_FIT_MODES)[number];

export type SourceSize = { readonly width?: number | undefined; readonly height?: number | undefined };

export type ClipFit =
  | { readonly success: true; readonly effects: Pick<ClipEffects, 'scale' | 'positionX' | 'positionY'> }
  | { readonly success: false; readonly error: string };

/**
 * The scale at which a source meets the frame: just inside it, or just over it.
 *
 * The export draws a clip at its own pixel size times its scale, so this is
 * relative to source pixels. Null when the source was never measured.
 */
export function fitScale(source: SourceSize | null | undefined, frame: OutputFrame, mode: ClipFitMode): number | null {
  const width = source?.width, height = source?.height;
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return null;
  const ratios = [frame.width / width, frame.height / height];
  const scale = mode === 'contain' ? Math.min(...ratios) : Math.max(...ratios);
  // FFmpeg truncates to whole pixels, so 1080 × 1.7777… would come out 1919 and
  // leave a black line along the edge. Rounding up by a millionth lands on 1920.
  return Math.ceil(scale * 1_000_000) / 1_000_000;
}

/** A place in the source picture: 0 is its left or top edge, 1 its right or bottom. */
export type PicturePoint = { readonly x: number; readonly y: number };
export type PathPoint = PicturePoint & { readonly atMs: number };
const CENTRE: PicturePoint = Object.freeze({ x: 0.5, y: 0.5 });

/**
 * The offset that brings a point of the picture to the middle of the frame.
 *
 * As near as it can: an edge of the picture never comes inside the frame, so a
 * subject by the edge ends up off-centre instead of beside a black bar. Along a
 * side where the picture is smaller than the frame there is nothing to choose.
 */
function offsetFor(source: { readonly width: number; readonly height: number }, frame: OutputFrame, scale: number, point: PicturePoint): { readonly positionX: number; readonly positionY: number } {
  const along = (size: number, limit: number, at: number): number => {
    const spare = Math.max(0, (size * scale - limit) / 2);
    return Math.round(Math.min(spare, Math.max(-spare, (0.5 - at) * size * scale))) + 0;
  };
  return { positionX: along(source.width, frame.width, point.x), positionY: along(source.height, frame.height, point.y) };
}

/** The effects that place a clip in the frame, whole or filling it, around `point`. */
export function fitClipToFrame(asset: MediaAsset | undefined, frame: OutputFrame, mode: ClipFitMode, point: PicturePoint = CENTRE, zoom = 1): ClipFit {
  const fitted = fitScale(asset?.metadata, frame, mode), scale = fitted === null ? null : fitted * zoom;
  if (scale === null) return { success: false, error: 'The source size is unknown, so it cannot be fitted. Open the project in the editor to read it.' };
  if (scale > CLIP_EFFECT_RANGES.scale.max) {
    return { success: false, error: `The source is too small for a ${frame.width}×${frame.height} frame (needs ${scale.toFixed(1)}×, limit ${CLIP_EFFECT_RANGES.scale.max}×).` };
  }
  return { success: true, effects: { scale, ...offsetFor({ width: asset!.metadata!.width!, height: asset!.metadata!.height! }, frame, scale, point) } };
}

const without = (keyframes: readonly ClipKeyframe[], properties: readonly ClipEffectProperty[]): readonly ClipKeyframe[] =>
  keyframes.filter((keyframe) => !properties.includes(keyframe.property));
const POSITION = ['positionX', 'positionY'] as const;
const FRAMING = ['scale', ...POSITION] as const;

/** Drop animated framing, so a new still framing is what shows. */
export function withoutFramingKeyframes(clip: PersistedTimelineClip): PersistedTimelineClip {
  return { ...clip, keyframes: without(clip.keyframes, FRAMING) };
}

/** How much closer than filling the frame a followed subject may be shown. */
export const FOLLOW_ZOOM = { min: 1, max: 3 } as const;

/**
 * Fit a clip around a subject that moves, easing from one place to the next.
 *
 * A measured path is already smooth, and easing would stop the picture at every
 * point of it, so it is joined up in straight lines instead.
 */
export function followInFrame(clip: PersistedTimelineClip, asset: MediaAsset | undefined, frame: OutputFrame, mode: ClipFitMode, path: readonly PathPoint[], measured?: { readonly zoom: number }): PersistedTimelineClip | string {
  const endMs = clipTimelineEndMs(clip);
  if (path.length < 2) return 'Give a path of at least two points, or pointX and pointY for a subject that stays put.';
  if (path.some((point, index) => point.atMs < clip.timelineStartMs || point.atMs > endMs || (index > 0 && point.atMs <= path[index - 1]!.atMs))) {
    return `Path times must rise and stay inside the clip, ${Math.round(clip.timelineStartMs)} to ${Math.round(endMs)} ms.`;
  }
  const fits = path.map((point) => fitClipToFrame(asset, frame, mode, mirroredPoint(clip, point), measured?.zoom));
  const keyframes: ClipKeyframe[] = [];
  for (const [index, fit] of fits.entries()) {
    if (!fit.success) return fit.error;
    for (const property of POSITION) keyframes.push({ property, timelineTimeMs: path[index]!.atMs, value: fit.effects[property], interpolation: measured ? 'linear' : 'easeInOut' });
  }
  const first = fits[0]!;
  return first.success ? { ...clip, effects: { ...clip.effects, ...first.effects }, keyframes: [...without(clip.keyframes, FRAMING), ...keyframes] } : first.error;
}

/** Whether a picture that just fills the frame has anything outside it to move to. */
export function hasRoomToFollow(source: SourceSize | null | undefined, frame: OutputFrame, zoom = 1): { readonly x: boolean; readonly y: boolean } {
  const scale = (fitScale(source, frame, 'cover') ?? 0) * zoom;
  return { x: (source?.width ?? 0) * scale > frame.width * 1.02, y: (source?.height ?? 0) * scale > frame.height * 1.02 };
}

/** Which place of the source picture is shown at a place of the frame, both from 0 to 1. Null outside the picture. */
export function picturePointAt(clip: PersistedTimelineClip, source: SourceSize | null | undefined, frame: OutputFrame, atMs: number, at: PicturePoint): PicturePoint | null {
  const width = source?.width, height = source?.height, scale = keyframedValue(clip, 'scale', atMs);
  if (!width || !height || !(scale > 0)) return null;
  const along = (place: number, limit: number, offset: number, size: number): number => 0.5 + ((place - 0.5) * limit - offset) / (size * scale);
  const point = { x: along(at.x, frame.width, keyframedValue(clip, 'positionX', atMs), width), y: along(at.y, frame.height, keyframedValue(clip, 'positionY', atMs), height) };
  return [point.x, point.y].every((value) => value >= 0 && value <= 1) ? mirroredPoint(clip, point) : null;
}

type Framing = Record<(typeof FRAMING)[number], number>;
const ALREADY_MOVES = 'The framing of this clip already moves during that time. Choose another time or remove those keyframes first.';

/** The framing a clip holds for a whole stretch, or null when it changes during it. */
function stillFraming(clip: PersistedTimelineClip, atMs: number, endMs: number, returns = true): Framing | null {
  const base = Object.fromEntries(FRAMING.map((property) => [property, keyframedValue(clip, property, atMs)])) as Framing;
  const moves = clip.keyframes.some((keyframe) => (FRAMING as readonly string[]).includes(keyframe.property) && keyframe.timelineTimeMs > atMs && keyframe.timelineTimeMs < endMs) ||
    FRAMING.some((property) => Math.abs(keyframedValue(clip, property, returns ? endMs : endMs - 1) - base[property]) > 0.001);
  return moves ? null : base;
}

/** Add framing keyframes, holding the framing before them so they begin where they say. */
function withKeyframes(clip: PersistedTimelineClip, atMs: number, base: Framing, added: readonly ClipKeyframe[]): PersistedTimelineClip {
  const holds = FRAMING.filter((property) => atMs > clip.timelineStartMs && !clip.keyframes.some((keyframe) => keyframe.property === property))
    .map((property): ClipKeyframe => ({ property, timelineTimeMs: clip.timelineStartMs, value: base[property], interpolation: 'hold' }));
  const all = [...holds, ...added], taken = new Set(all.map((keyframe) => `${keyframe.property}@${keyframe.timelineTimeMs}`));
  return { ...clip, keyframes: [...clip.keyframes.filter((keyframe) => !taken.has(`${keyframe.property}@${keyframe.timelineTimeMs}`)), ...all]
    .sort((left, right) => left.timelineTimeMs - right.timelineTimeMs || left.property.localeCompare(right.property)) };
}

export type PunchIn = { readonly atMs: number; readonly endMs: number; readonly zoom: number; readonly rampMs: number; readonly point: PicturePoint | null };
export const PUNCH_ZOOM = { min: 1.02, max: 4 } as const;

/**
 * Move closer to part of the picture for a while, then come back.
 *
 * Written as ordinary keyframes on top of whatever framing the clip already has,
 * so it can be seen, changed and removed like any other. A ramp of zero is a
 * hard jump, the way a cut to a closer shot looks.
 */
export function punchIn(clip: PersistedTimelineClip, asset: MediaAsset | undefined, frame: OutputFrame, punch: PunchIn): PersistedTimelineClip | string {
  const width = asset?.metadata?.width, height = asset?.metadata?.height;
  if (!width || !height) return 'The source size is unknown, so it cannot be framed. Open the project in the editor to read it.';
  const startMs = clip.timelineStartMs, clipEndMs = clipTimelineEndMs(clip), { atMs, zoom, rampMs } = punch;
  const endMs = Math.min(punch.endMs, clipEndMs), returns = endMs < clipEndMs - 1;
  if (atMs < startMs || atMs >= clipEndMs || endMs - atMs < 100) return `A punch-in must last at least 100 ms inside the clip, ${Math.round(startMs)} to ${Math.round(clipEndMs)} ms.`;
  if (rampMs < 0 || (returns && rampMs > 0 ? rampMs * 2 >= endMs - atMs : rampMs > endMs - atMs)) return 'The ramps are longer than the punch-in. Use a shorter rampMs or a later endMs.';
  const base = stillFraming(clip, atMs, endMs, returns);
  if (base === null) return ALREADY_MOVES;
  const scale = base.scale * zoom;
  if (scale > CLIP_EFFECT_RANGES.scale.max) return `That zoom enlarges the source too far (limit ${CLIP_EFFECT_RANGES.scale.max}×).`;
  // With no point given, the middle of what is on screen now stays in the middle.
  const near = offsetFor({ width, height }, frame, scale, punch.point ? mirroredPoint(clip, punch.point) : { x: 0.5 - base.positionX / (width * base.scale), y: 0.5 - base.positionY / (height * base.scale) });
  const close = { scale, ...near };
  return withKeyframes(clip, atMs, base, FRAMING.flatMap((property): ClipKeyframe[] => {
    const key = (timelineTimeMs: number, value: number, interpolation: KeyframeInterpolation): ClipKeyframe => ({ property, timelineTimeMs, value, interpolation });
    return [
      ...(rampMs > 0 ? [key(atMs, base[property], 'easeOut'), key(atMs + rampMs, close[property], 'hold')] : [key(atMs, close[property], 'hold')]),
      ...(!returns ? [] : rampMs > 0 ? [key(endMs - rampMs, close[property], 'easeInOut'), key(endMs, base[property], 'hold')] : [key(endMs, base[property], 'hold')])
    ];
  }));
}

export type Shake = { readonly atMs: number; readonly durationMs: number; readonly strength: number };
export const SHAKE_RANGES = { durationMs: { min: 100, max: 2_000 }, strength: { min: 0.1, max: 1 } } as const;
const SHAKE_STEP_MS = 40;
/** At full strength, how far the picture jumps as a part of the frame's short side. */
const SHAKE_TRAVEL = 0.03;
// Fixed rather than random, so the same edit always renders the same picture.
const SHAKE_X = [1, -0.8, 0.6, -1, 0.9, -0.5], SHAKE_Y = [-0.6, 1, -0.9, 0.4, -0.7, 0.8];

/**
 * Jolt the picture on a beat or an impact, dying away to where it was.
 *
 * It grows by twice what it jumps, so its edge stays outside the frame.
 */
export function shakeClip(clip: PersistedTimelineClip, frame: OutputFrame, shake: Shake): PersistedTimelineClip | string {
  const { atMs } = shake, endMs = Math.min(atMs + shake.durationMs, clipTimelineEndMs(clip));
  if (atMs < clip.timelineStartMs || endMs - atMs < SHAKE_RANGES.durationMs.min) {
    return `A shake needs at least ${SHAKE_RANGES.durationMs.min} ms inside the clip, ${Math.round(clip.timelineStartMs)} to ${Math.round(clipTimelineEndMs(clip))} ms.`;
  }
  const base = stillFraming(clip, atMs, endMs);
  if (base === null) return ALREADY_MOVES;
  const shortSide = Math.min(frame.width, frame.height), travel = shake.strength * SHAKE_TRAVEL * shortSide;
  if (base.scale * (1 + 2 * travel / shortSide) > CLIP_EFFECT_RANGES.scale.max) return 'This clip is already enlarged as far as it goes, so there is no room to shake it.';
  const steps = Math.ceil((endMs - atMs) / SHAKE_STEP_MS), added: ClipKeyframe[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const last = step === steps, reach = last ? 0 : travel * (1 - step / steps), growth = 1 + 2 * reach / shortSide;
    const values = { scale: base.scale * growth, positionX: base.positionX * growth + reach * SHAKE_X[step % SHAKE_X.length]!, positionY: base.positionY * growth + reach * SHAKE_Y[step % SHAKE_Y.length]! };
    for (const property of FRAMING) added.push({ property, timelineTimeMs: last ? endMs : atMs + step * SHAKE_STEP_MS, value: values[property], interpolation: last ? 'hold' : 'linear' });
  }
  return withKeyframes(clip, atMs, base, added);
}
