import { describe, expect, it } from 'vitest';
import { applyEditorOperations, editingCapabilities } from '../src/shared/editorOperations';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, type TimelineDocument } from '../src/shared/timelineTypes';

const clip = (id: string, timelineStartMs: number, lengthMs: number, extra: object = {}) => ({ id, assetId: 'asset', timelineStartMs, sourceStartMs: 0, sourceEndMs: lengthMs, sourceDurationMs: 9000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...extra });
const timeline = parseTimelineDocument({
  schemaVersion: 3, titles: [],
  transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'fade', durationMs: 200 }],
  tracks: [
    // b plays at 2x: 4000 ms of source fills 2000 ms. A gap follows it.
    { id: 'v1', kind: 'video', name: 'Video', clips: [clip('a', 1000, 3000), clip('b', 4000, 4000, { effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } }),
      clip('c', 8000, 1000, { keyframes: [{ timelineTimeMs: 8500, property: 'scale', value: 1.5, interpolation: 'linear' }] })] },
    { id: 'a1', kind: 'audio', name: 'Music', mix: { ...DEFAULT_AUDIO_TRACK_MIX }, clips: [clip('music', 0, 9000)] }
  ]
}) as TimelineDocument;
const run = (...operations: object[]) => applyEditorOperations(timeline, operations);
const reorder = (...clipIds: unknown[]) => ({ action: 'clip.reorder', clipIds });

describe('clip.reorder', () => {
  it('places every clip back to back in the new order, with speed, keyframes and other tracks intact', () => {
    const result = run(reorder('c', 'a', 'b'));
    if (!result.success) throw new Error(result.error);
    const [video, audio] = result.timeline.tracks;
    expect(video!.clips.map(({ id, timelineStartMs }) => [id, timelineStartMs])).toEqual([['c', 1000], ['a', 2000], ['b', 5000]]);
    expect(video!.clips[0]!.keyframes[0]!.timelineTimeMs).toBe(1500);
    expect(audio).toEqual(timeline.tracks[1]);
    // a still meets b, so their transition survives; it does not when they part.
    expect(result.timeline.transitions).toHaveLength(1);
    const parted = run(reorder('b', 'c', 'a'));
    expect(parted.success && parted.timeline.transitions).toEqual([]);
  });

  it('works after removing a clip in the same batch', () => {
    const result = run({ action: 'clip.delete', clipId: 'b' }, reorder('c', 'a'));
    expect(result.success && result.timeline.tracks[0]!.clips.map(entry => entry.id)).toEqual(['c', 'a']);
    const opening = run({ action: 'clip.delete', clipId: 'a' }, reorder('b', 'c'));
    expect(opening.success && opening.timeline.tracks[0]!.clips.map(entry => entry.timelineStartMs)).toEqual([1000, 3000]);
  });

  it.each([
    [reorder('c', 'a'), 'Missing: b'],
    [reorder('c', 'a', 'b', 'b'), 'exactly once'],
    [reorder('c', 'a', 'b', 'music'), 'exactly once'],
    [reorder('nope'), 'existing timeline clips'],
    [reorder(), 'new order'],
    [{ action: 'clip.reorder', clipIds: 'c' }, 'new order']
  ])('refuses %j with a correctable reason', (operation, message) => {
    expect(run(operation)).toMatchObject({ success: false, error: expect.stringContaining(message) });
  });

  it('is discoverable', () => {
    expect(editingCapabilities().operations['clip.reorder']).toEqual(['clipIds']);
  });
});
