import { describe, expect, it } from 'vitest';
import { ffmpegKeyframeExpr, keyframedValue, sliceKeyframes } from '../src/shared/clipKeyframes';
import { applyEditorOperations, editingCapabilities } from '../src/shared/editorOperations';
import { splitClip } from '../src/shared/timelineClipLogic';
import { cuts } from '../src/shared/timelineTransitionLogic';
import { DEFAULT_CLIP_EFFECTS, KEYFRAME_INTERPOLATIONS, TIMELINE_SCHEMA_VERSION, type ClipKeyframe, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const scale = (timelineTimeMs: number, value: number, interpolation: ClipKeyframe['interpolation'] = 'linear'): ClipKeyframe => ({ property: 'scale', timelineTimeMs, value, interpolation });
const clip = (over: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id: 'a', assetId: 'x', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 4000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...over });
const doc = (...clips: PersistedTimelineClip[]): TimelineDocument => ({ schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'v', name: 'V', kind: 'video', clips }], transitions: [] });

describe('clip keyframes', () => {
  it('interpolates each segment by the keyframe that starts it', () => {
    const animated = clip({ keyframes: [scale(0, 1, 'hold'), scale(1000, 2, 'easeIn'), scale(2000, 1)] });
    expect([0, 999, 1000, 1500, 2000, 3000].map(at => keyframedValue(animated, 'scale', at))).toEqual([1, 1, 2, 1.75, 1, 1]);
  });

  it('accepts every interpolation the agent is offered', () => {
    expect(editingCapabilities().keyframeInterpolations).toEqual(KEYFRAME_INTERPOLATIONS);
    for (const interpolation of KEYFRAME_INTERPOLATIONS) {
      expect(applyEditorOperations(doc(clip()), [{ action: 'clip.keyframe.add', clipId: 'a', keyframe: scale(500, 1.2, interpolation) }]).success, interpolation).toBe(true);
    }
    expect(applyEditorOperations(doc(clip()), [{ action: 'clip.keyframe.add', clipId: 'a', keyframe: { ...scale(500, 1.2), interpolation: 'bounce' } }]).success).toBe(false);
  });

  it('keeps the animated value on both sides of a split', () => {
    const animated = clip({ keyframes: [scale(1000, 1), scale(2000, 2)] });
    const clips = splitClip(doc(animated), { clipId: 'a', rightClipId: 'b', atMs: 1500 })!.tracks[0]!.clips;
    expect(clips.map(part => keyframedValue(part, 'scale', 1500))).toEqual([1.5, 1.5]);
    expect(keyframedValue(clips[1]!, 'scale', 3000)).toBe(2);
    expect(sliceKeyframes(animated.keyframes, 2500, 4000)).toEqual([expect.objectContaining({ timelineTimeMs: 2500, value: 2 })]);
  });

  it('nests a long animation shallowly enough for FFmpeg', () => {
    const expression = ffmpegKeyframeExpr(clip({ keyframes: Array.from({ length: 1000 }, (_, index) => scale(index * 4, index % 2)) }), 'scale')!;
    let depth = 0, deepest = 0;
    for (const character of expression) { if (character === '(') deepest = Math.max(deepest, ++depth); else if (character === ')') depth -= 1; }
    expect(deepest).toBeLessThan(30);
  });

  it('finds the cut after a retimed clip', () => {
    const fast = clip({ effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } });
    expect(cuts(doc(fast, clip({ id: 'b', timelineStartMs: 2000 })))).toHaveLength(1);
  });
});
