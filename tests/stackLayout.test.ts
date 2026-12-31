import { describe, expect, it } from 'vitest';
import { isStacked, stackVideos, unstackVideos } from '../src/shared/stackLayout';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { splitClip } from '../src/shared/timelineClipLogic';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_CLIP_EFFECTS, type ClipEffects, type TimelineDocument } from '../src/shared/timelineTypes';

type Clip = readonly [id: string, startMs: number, endMs: number, effects?: Partial<ClipEffects>];
const edit = (...tracks: readonly (readonly Clip[])[]): TimelineDocument => ({ schemaVersion: 3, transitions: [], tracks: tracks.map((clips, index) => ({
  id: `v${index}`, name: `V${index}`, kind: 'video' as const, clips: clips.map(([id, start, end, effects]) => ({ id, assetId: id, timelineStartMs: start, sourceStartMs: 0, sourceEndMs: end - start, sourceDurationMs: end - start, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] }))
})) });
const rows = (timeline: TimelineDocument) => Object.fromEntries(timeline.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip.effects.panel ? `${clip.effects.panel.row}/${clip.effects.panel.rows}` : 'full'])));
const stacked = (timeline: TimelineDocument): TimelineDocument => { const result = stackVideos(timeline); if (!result.success) throw new Error(result.error); return result.timeline; };

describe('stacking videos', () => {
  it('gives videos that play together a row each, from the top track down, and undoes it', () => {
    const three = edit([['a', 0, 4000]], [['b', 0, 3000]], [['c', 500, 4000]]);
    const result = stacked(three);
    expect(rows(result)).toEqual({ a: '1/3', b: '2/3', c: '3/3' });
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(result)))).not.toBeNull();
    expect([isStacked(three), isStacked(result)]).toEqual([false, true]);
    expect(unstackVideos(result)).toEqual(three);
  });

  it('leaves a clip that plays alone in the whole frame and counts rows for each moment', () => {
    const result = stacked(edit([['intro', 0, 2000], ['a1', 2000, 4000], ['a2', 4000, 6000]], [['b1', 2000, 4000], ['b2', 4000, 6000]], [['c2', 4000, 6000]]));
    expect(rows(result)).toEqual({ intro: 'full', a1: '1/2', a2: '1/3', b1: '2/2', b2: '2/3', c2: '3/3' });
  });

  it('keeps framing that was already chosen', () => {
    const framed = edit([['a', 0, 1000, { panel: { row: 1, rows: 3, focusX: 0.2, focusY: 0.9, zoom: 2 } }]], [['b', 0, 1000]]);
    expect(stacked(framed).tracks[0]!.clips[0]!.effects.panel).toEqual({ row: 1, rows: 2, focusX: 0.2, focusY: 0.9, zoom: 2 });
  });

  it('gives a row to a clip that had a place of its own', () => {
    const placed = edit([['a', 0, 1000, { panel: { row: 1, rows: 2, area: { x: 0, y: 0, width: 0.5, height: 1 }, enter: 'left', focusX: 0.5, focusY: 0.5, zoom: 1 } }]], [['b', 0, 1000]]);
    expect(isStacked(placed)).toBe(false);
    expect(stacked(placed).tracks[0]!.clips[0]!.effects.panel).toEqual({ row: 1, rows: 2, focusX: 0.5, focusY: 0.5, zoom: 1 });
  });

  it('lets a panel come in only once when its clip is cut', () => {
    const panel = { row: 1, rows: 2, enter: 'left', leave: 'right', focusX: 0.5, focusY: 0.5, zoom: 1 } as const, one = edit([['a', 0, 3000, { panel }]]), { enter: _enter, leave: _leave, ...still } = panel;
    const panels = (timeline: TimelineDocument) => timeline.tracks[0]!.clips.map(clip => clip.effects.panel);
    expect(panels(splitClip(one, { clipId: 'a', atMs: 1000, rightClipId: 'b' } as never)!)).toEqual([{ ...still, enter: 'left' }, { ...still, leave: 'right' }]);
    expect(panels(retainTimelineRanges(one, [{ startMs: 0, endMs: 1000 }, { startMs: 1500, endMs: 2000 }, { startMs: 2500, endMs: 3000 }]))).toEqual([{ ...still, enter: 'left' }, still, { ...still, leave: 'right' }]);
  });

  it('says why it cannot stack', () => {
    expect(stackVideos(edit([['a', 0, 1000], ['b', 1000, 2000]]))).toMatchObject({ success: false, error: expect.stringContaining('separate tracks') });
    expect(stackVideos(edit(...['a', 'b', 'c', 'd', 'e'].map((id): readonly Clip[] => [[id, 0, 1000]])))).toMatchObject({ success: false, error: expect.stringContaining('up to 4') });
  });
});
