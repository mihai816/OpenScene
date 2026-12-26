import { keyframedValue, sliceKeyframes } from './clipKeyframes';
import { clipSpeed, clipTimelineEndMs, sortTimelineClips, sourceTimeMsAt } from './timelineClipGeometry';
import { pruneInvalidTransitions } from './timelineMetadataLogic';
import { stillClipSource } from './timelineStills';
import { CLIP_EFFECT_PROPERTIES, CLIP_EFFECT_RANGES, type ClipEffects, type PersistedTimelineClip, type TimelineDocument } from './timelineTypes';

/**
 * Changing time inside a clip: speed ramps and freeze frames.
 *
 * A clip has one speed, and captions, keyframes, pauses and beats are all placed
 * through it. So a ramp is a row of short clips, each a little faster than the
 * one before, cut from the same footage without a gap. Every tool that already
 * understands a clip understands a ramp.
 */

/** Shorter steps than this cannot be told apart and only cost clips. */
const MIN_STEP_MS = 40;
const MAX_STEPS = 5;
const MIN_PIECE_MS = 1;

export type SpeedRamp = {
  readonly atMs: number;
  readonly endMs: number;
  /** Times the clip's own speed, so 0.5 is half as fast as it plays now. */
  readonly speed: number;
  readonly rampMs: number;
  readonly idPrefix: string;
};

const CAMERA_MOVES = 'This clip has a camera move over its whole length, which would start again in each part. Set motionPreset to none first.';
const IN_PANEL = 'This clip fills a panel row, and changing its length would put the rows out of step.';
const hasCameraMove = (clip: PersistedTimelineClip): boolean => (clip.effects.motionPreset ?? 'none') !== 'none';

/** What a part of a clip keeps: an entrance belongs to the first part only, an exit to the last. */
function partEffects(effects: ClipEffects, first: boolean, last: boolean): ClipEffects {
  const { fadeInMs, motionIn, motionInMs, fadeOutMs, motionOut, motionOutMs, ...rest } = effects;
  return {
    ...rest,
    ...(first ? { ...(fadeInMs === undefined ? {} : { fadeInMs }), ...(motionIn === undefined ? {} : { motionIn }), ...(motionInMs === undefined ? {} : { motionInMs }) } : {}),
    ...(last ? { ...(fadeOutMs === undefined ? {} : { fadeOutMs }), ...(motionOut === undefined ? {} : { motionOut }), ...(motionOutMs === undefined ? {} : { motionOutMs }) } : {})
  };
}

type Part = { readonly id: string; readonly fromMs: number; readonly toMs: number; readonly speed: number };

/** Play part of a clip from `startMs`, taking its keyframes along to the same moments of footage. */
function cutPart(clip: PersistedTimelineClip, part: Part, startMs: number): PersistedTimelineClip {
  const clipEndMs = clipTimelineEndMs(clip), first = part.fromMs <= clip.timelineStartMs, last = part.toMs >= clipEndMs;
  const speed = clipSpeed(clip) * part.speed;
  const placed: PersistedTimelineClip = {
    ...clip, id: part.id, timelineStartMs: startMs, keyframes: [],
    sourceStartMs: first ? clip.sourceStartMs : sourceTimeMsAt(clip, part.fromMs),
    sourceEndMs: last ? clip.sourceEndMs : sourceTimeMsAt(clip, part.toMs),
    effects: { ...partEffects(clip.effects, first, last), ...(part.speed === 1 ? {} : { speed }) }
  };
  const endMs = clipTimelineEndMs(placed), stretch = (endMs - startMs) / (part.toMs - part.fromMs);
  return { ...placed, keyframes: sliceKeyframes(clip.keyframes, part.fromMs, part.toMs).map((keyframe) => ({
    ...keyframe, timelineTimeMs: Math.min(endMs, Math.max(startMs, startMs + (keyframe.timelineTimeMs - part.fromMs) * stretch)) })) };
}

/** Put a row of parts where a clip was, and move what follows on its track so it still follows. */
function replaceWithParts(timeline: TimelineDocument, clip: PersistedTimelineClip, parts: readonly PersistedTimelineClip[]): TimelineDocument {
  const last = parts.at(-1)!, oldEndMs = clipTimelineEndMs(clip), shiftMs = clipTimelineEndMs(last) - oldEndMs;
  return pruneInvalidTransitions({
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      if (!track.clips.some((candidate) => candidate.id === clip.id)) return track;
      const placed: PersistedTimelineClip[] = [];
      let wasEndMs = oldEndMs, endMs = clipTimelineEndMs(last);
      for (const next of sortTimelineClips(track.clips)) {
        if (next.id === clip.id) { placed.push(...parts); continue; }
        if (next.timelineStartMs < oldEndMs) { placed.push(next); continue; }
        // Clips that touched have to touch exactly, or their transition is lost.
        const startMs = next.timelineStartMs === wasEndMs ? endMs : next.timelineStartMs + shiftMs, moved = { ...next, timelineStartMs: startMs };
        wasEndMs = clipTimelineEndMs(next); endMs = clipTimelineEndMs(moved);
        placed.push({ ...moved, keyframes: next.keyframes.map((keyframe) => ({ ...keyframe, timelineTimeMs: Math.min(endMs, Math.max(startMs, keyframe.timelineTimeMs + startMs - next.timelineStartMs)) })) });
      }
      return { ...track, clips: placed };
    }),
    transitions: timeline.transitions.map((transition) => ({ ...transition, fromClipId: transition.fromClipId === clip.id ? last.id : transition.fromClipId }))
  });
}

const clipIds = (timeline: TimelineDocument): ReadonlySet<string> => new Set(timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));

/** Slow down or speed up part of a clip, easing in and out of it. */
export function rampClip(timeline: TimelineDocument, clip: PersistedTimelineClip, ramp: SpeedRamp): TimelineDocument | string {
  const startMs = clip.timelineStartMs, clipEndMs = clipTimelineEndMs(clip), { speed, rampMs } = ramp;
  const atMs = ramp.atMs, endMs = Math.min(ramp.endMs, clipEndMs);
  if (clip.effects.panel) return IN_PANEL;
  if (hasCameraMove(clip)) return CAMERA_MOVES;
  if (atMs < startMs || endMs - atMs < 100) return `A speed change needs at least 100 ms inside the clip, ${Math.round(startMs)} to ${Math.round(clipEndMs)} ms.`;
  if (speed <= 0 || speed === 1) return 'Give a speed other than 1: below 1 is slower, above 1 is faster.';
  const { min, max } = CLIP_EFFECT_RANGES.speed, played = clipSpeed(clip) * speed;
  if (played < min || played > max) return `This would play at ${Number(played.toFixed(2))}×. Clips play between ${min}× and ${max}×.`;
  // Nothing to ease from at an edge of the clip.
  const easesIn = atMs - startMs >= MIN_PIECE_MS, easesOut = clipEndMs - endMs >= MIN_PIECE_MS;
  if (rampMs < 0 || rampMs * (Number(easesIn) + Number(easesOut)) > endMs - atMs) return 'The ramps are longer than the part they lead into. Use a shorter rampMs or a longer part.';
  const steps = Math.min(MAX_STEPS, Math.floor(rampMs / MIN_STEP_MS));
  const spans: Omit<Part, 'id'>[] = [];
  const add = (fromMs: number, toMs: number, rate: number): void => { if (toMs - fromMs >= MIN_PIECE_MS) spans.push({ fromMs, toMs, speed: rate }); };
  const ease = (fromMs: number, rising: boolean): void => {
    for (let step = 0; step < steps; step += 1) {
      // Equal ratios rather than equal differences: 1× to 2× feels like 2× to 4×.
      const share = (rising ? step + 0.5 : steps - step - 0.5) / steps;
      add(fromMs + rampMs * step / steps, fromMs + rampMs * (step + 1) / steps, speed ** share);
    }
  };
  const inMs = easesIn && steps > 0 ? rampMs : 0, outMs = easesOut && steps > 0 ? rampMs : 0;
  if (easesIn) add(startMs, atMs, 1);
  if (inMs > 0) ease(atMs, true);
  add(atMs + inMs, endMs - outMs, speed);
  if (outMs > 0) ease(endMs - outMs, false);
  if (easesOut) add(endMs, clipEndMs, 1);
  // The spans have to meet, whatever was too short to keep.
  const joined = spans.map((span, index) => ({ ...span, fromMs: index === 0 ? startMs : spans[index - 1]!.toMs, toMs: index === spans.length - 1 ? clipEndMs : span.toMs }));
  const taken = clipIds(timeline), parts: PersistedTimelineClip[] = [];
  let cursorMs = startMs;
  for (const [index, span] of joined.entries()) {
    const id = index === 0 ? clip.id : `${ramp.idPrefix}-${index}`;
    if (index > 0 && taken.has(id)) return 'Choose an id that no clip on this timeline starts with.';
    const part = cutPart(clip, { ...span, id }, cursorMs);
    parts.push(part); cursorMs = clipTimelineEndMs(part);
  }
  return replaceWithParts(timeline, clip, parts);
}

/** Hold one frame: cut the clip at `atMs` and put a still of that frame in the gap. */
export function freezeClip(timeline: TimelineDocument, clip: PersistedTimelineClip, freeze: {
  readonly atMs: number; readonly holdMs: number; readonly stillAssetId: string; readonly stillClipId: string; readonly restClipId: string;
}): TimelineDocument | string {
  const { atMs } = freeze, startMs = clip.timelineStartMs, clipEndMs = clipTimelineEndMs(clip);
  if (clip.effects.panel) return IN_PANEL;
  if (hasCameraMove(clip)) return CAMERA_MOVES;
  if (atMs < startMs || atMs > clipEndMs) return `Choose a moment inside the clip, ${Math.round(startMs)} to ${Math.round(clipEndMs)} ms.`;
  const taken = clipIds(timeline);
  if (taken.has(freeze.stillClipId) || taken.has(freeze.restClipId)) return 'Choose ids that are not on this timeline.';
  // The look the frame had at that moment, and nothing that moves or sounds.
  const { speed: _speed, denoise: _denoise, ...look } = partEffects(clip.effects, false, false);
  const held = Object.fromEntries(CLIP_EFFECT_PROPERTIES.map((property) => [property, keyframedValue(clip, property, atMs)]));
  const still = (stillStartMs: number, id: string): PersistedTimelineClip => ({ id, assetId: freeze.stillAssetId, timelineStartMs: stillStartMs, ...stillClipSource(freeze.holdMs), effects: { ...look, ...held, volume: 0 }, keyframes: [] });
  const hasBefore = atMs - startMs >= MIN_PIECE_MS, hasAfter = clipEndMs - atMs >= MIN_PIECE_MS;
  const parts: PersistedTimelineClip[] = [];
  if (hasBefore) parts.push(cutPart(clip, { id: clip.id, fromMs: startMs, toMs: hasAfter ? atMs : clipEndMs, speed: 1 }, startMs));
  const stillPart = still(hasBefore ? clipTimelineEndMs(parts[0]!) : startMs, freeze.stillClipId);
  parts.push(stillPart);
  if (hasAfter) parts.push(cutPart(clip, { id: hasBefore ? freeze.restClipId : clip.id, fromMs: hasBefore ? atMs : startMs, toMs: clipEndMs, speed: 1 }, clipTimelineEndMs(stillPart)));
  const next = replaceWithParts(timeline, clip, parts);
  if (hasBefore) return next;
  // Freezing the first frame: the cut before the clip now leads into the still.
  return pruneInvalidTransitions({ ...next, transitions: timeline.transitions.map((transition) => transition.toClipId === clip.id ? { ...transition, toClipId: freeze.stillClipId } : transition) });
}
