import { describe, expect, it } from 'vitest';
import { movePanelFraming, panelFocusForPoint } from '../src/shared/clipPanel';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { outputFrameFor } from '../src/shared/outputFrame';
import { rejectedProjectEdit } from '../src/shared/projectEditHelp';
import { chooseMoments, placeMoment, splitDuration } from '../src/features/reels/shared/reelMoments';
import { clipsInPanelRow, compileReelPlan, describeReelPlan, validateReelPlan, type FootageEvidence, type ReelPlan, type ReelSegment } from '../src/features/reels/shared/reelPlan';
import { createInitialTimeline, timelineDurationMs } from '../src/shared/timelineLogic';
import type { MediaAsset, TimelineDocument } from '../src/shared/timelineTypes';

const at = '2026-12-26T00:00:00.000Z';
const video = (id: string, width: number, height: number, durationMs = 20_000): MediaAsset => ({ id, displayName: `${id}.mp4`, projectRelativePath: `assets/${id}/x.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs, width, height }, createdAt: at, updatedAt: at });
const assets = [video('wide', 1920, 1080), video('tall', 1080, 1920), video('square', 1080, 1080)];
const seen = (assetId: string, timeMs: number, more: Partial<FootageEvidence> = {}): FootageEvidence => ({ id: `${assetId}:${timeMs}`, assetId, kind: 'frame', startMs: Math.max(0, timeMs - 500), endMs: timeMs + 500, timeMs, text: 'Something', interest: 5, activity: 0.5, ...more });
const segment = (row: number, assetId: string, timelineStartMs: number, sourceStartMs: number, lengthMs: number): ReelSegment => ({
  id: `r${row}-${timelineStartMs}`, row, assetId, timelineStartMs, sourceStartMs, sourceEndMs: sourceStartMs + lengthMs, focusX: 0.5, focusY: 0.5, zoom: 1, evidenceIds: [`${assetId}:${sourceStartMs + 1}`], reason: 'It moves' });
function plan(sources = ['wide', 'tall', 'square'], more: Partial<ReelPlan> = {}): ReelPlan {
  const segments = more.segments ?? [segment(1, sources[0]!, 0, 2_000, 15_000), ...[2, 3].flatMap(row => [0, 5_000, 10_000].map(start => segment(row, sources[row - 1]!, start, start + row * 500, 5_000)))];
  return { version: 1, id: '0123abcd-0000-4000-8000-000000000000', projectId: 'p', revision: 'r', createdAt: at, warnings: [],
    brief: { request: 'reel', durationMs: 15_000, panels: 3, assetIds: sources, audioRow: 1 }, evidence: segments.map(item => seen(item.assetId, item.sourceStartMs + 1)), ...more, segments };
}
const base = (): TimelineDocument => createInitialTimeline();
function compiled(value: ReelPlan, timeline = base()) { const result = compileReelPlan(value, timeline, assets); if (!result.success) throw new Error(result.error); return result.value; }

describe('reel plans', () => {
  it('compiles the same plan to the same operations and fills the frame', () => {
    const first = compiled(plan()), second = compiled(plan());
    expect(second.operations).toEqual(first.operations);
    expect(timelineDurationMs(first.timeline)).toBe(15_000);
    expect([1, 2, 3].map(row => clipsInPanelRow(first.timeline, row).map(item => item.clip.effects.volume))).toEqual([[1], [0, 0, 0], [0, 0, 0]]);
    expect(first.timeline.tracks.filter(track => track.kind === 'video')).toHaveLength(3);
  });

  it('supports one source reused in every panel and replaces what was on the timeline', () => {
    const reused = compiled(plan(['wide', 'wide', 'wide']), compiled(plan()).timeline.tracks.length ? { ...base(), tracks: base().tracks } : base());
    expect(new Set([1, 2, 3].map(row => clipsInPanelRow(reused.timeline, row)[0]!.clip.sourceStartMs)).size).toBe(3);
    const again = compiled(plan(['tall', 'wide', 'square'], { id: 'ffff0000-0000-4000-8000-000000000000' }), compiled(plan()).timeline);
    expect(again.timeline.tracks.flatMap(track => track.clips).every(clip => clip.id.startsWith('reel-ffff0000'))).toBe(true);
  });

  it('is upright even when the project was set to another shape', () => {
    const square = applyEditorOperations(base(), [{ action: 'output.set', shape: 'square' }], assets);
    if (!square.success) throw new Error(square.error);
    expect(outputFrameFor({ timeline: compiled(plan(), square.timeline).timeline, assets })).toEqual({ width: 1080, height: 1920 });
    expect(compiled(plan()).operations.some(operation => operation.action === 'output.set')).toBe(false);
  });

  it('explains a moment that does not fit in the words the model used', () => {
    const { timeline } = compiled(plan());
    expect(rejectedProjectEdit({ error: 'Too late.', timeline, ranges: [{ aroundMs: 40_000, lengthMs: 20_000 }] }).help)
      .toMatchObject({ fix: expect.stringContaining('15000 ms long'), example: { ranges: [{ aroundMs: 14_999, lengthMs: 15_000 }] } });
  });

  const good = plan();
  const swap = (change: Partial<ReelSegment>): ReelPlan => ({ ...good, segments: good.segments.map((item, index) => index === 1 ? { ...item, ...change } : item) });
  it.each<[string, ReelPlan, string]>([
    ['an invented evidence id', swap({ evidenceIds: ['made-up'] }), 'cites evidence'],
    ['evidence from another video', swap({ evidenceIds: ['square:1501'] }), 'cites evidence'],
    ['no evidence', swap({ evidenceIds: [] }), 'no evidence'],
    ['a negative time', swap({ sourceStartMs: -1 }), 'outside its video'],
    ['a range past the end', swap({ sourceStartMs: 16_000, sourceEndMs: 21_000 }), 'outside its video'],
    ['a gap', swap({ timelineStartMs: 100 }), 'gap or overlap'],
    ['a short panel', { ...good, segments: good.segments.slice(0, -1) }, 'does not fill'],
    ['an unknown video', swap({ assetId: 'nope' }), 'imported video'],
    ['an invalid crop', swap({ focusX: 2 }), 'framing'],
    ['a change to a locked panel', { ...good, replacesRow: 3 }, 'locked']
  ])('refuses %s', (_name, value, reason) => {
    const result = validateReelPlan(value, assets);
    expect(!result.success && result.error).toContain(reason);
    expect(compileReelPlan(value, base(), assets).success).toBe(false);
  });

  it('refuses more than one edit can hold', () => {
    const segments = [1, 2, 3, 4].flatMap(row => Array.from({ length: 6 }, (_, index) => segment(row, 'wide', index * 1_000, index * 1_000, 1_000)));
    const result = compileReelPlan(plan([], { brief: { request: '', durationMs: 6_000, panels: 4, assetIds: ['wide', 'wide', 'wide', 'wide'], audioRow: null }, segments }), base(), assets);
    expect(!result.success && result.error).toContain('fewer moments');
  });

  it('replaces one panel and leaves every other clip byte for byte the same', () => {
    const before = compiled(plan()).timeline;
    const replacement = plan(undefined, { id: 'abcdef01-0000-4000-8000-000000000000', replacesRow: 3, segments: [0, 5_000, 10_000].map(start => ({ ...segment(3, 'square', start, start + 3_000, 5_000), zoom: 1.5 })) });
    const after = compiled(replacement, before).timeline;
    expect([1, 2].map(row => clipsInPanelRow(after, row))).toEqual([1, 2].map(row => clipsInPanelRow(before, row)));
    expect(clipsInPanelRow(after, 3).map(item => [item.clip.timelineStartMs, item.clip.sourceStartMs, item.panel.zoom, item.clip.effects.volume])).toEqual([[0, 3_000, 1.5, 0], [5_000, 8_000, 1.5, 0], [10_000, 13_000, 1.5, 0]]);
    const moved = applyEditorOperations(before, [{ action: 'clip.delete', clipId: clipsInPanelRow(before, 3)[0]!.clip.id }], assets);
    expect(compileReelPlan(replacement, moved.success ? moved.timeline : before, assets)).toMatchObject({ success: false, error: expect.stringContaining('changed after') });
  });

  it('describes the plan in plain words', () => {
    const text = describeReelPlan(plan(undefined, { warnings: ['Something to know.'] }), assets);
    expect(text).toContain('15-second vertical reel with 3 stacked panels.');
    expect(text).toContain('Top panel: wide.mp4\n  0:02 to 0:17: It moves');
    expect(text).toContain('Sound: wide.mp4 (top panel).');
    expect(text).toContain('Note: Something to know.');
  });
});

describe('moments', () => {
  it('keeps the moment in the window at both ends of a video', () => {
    for (const timeMs of [0, 500, 8_000, 19_999]) {
      const placed = placeMoment(seen('wide', timeMs), 5_000, 20_000, [])!;
      expect(placed.endMs - placed.startMs).toBe(5_000);
      expect(placed.startMs).toBeGreaterThanOrEqual(0);
      expect(placed.endMs).toBeLessThanOrEqual(20_000);
      expect(timeMs >= placed.startMs && timeMs < placed.endMs).toBe(true);
    }
    expect(placeMoment(seen('wide', 1_000), 5_000, 4_000, [])).toBeNull();
  });

  it('avoids used footage, starts at a sentence and loses no time', () => {
    expect(placeMoment(seen('wide', 8_000), 5_000, 20_000, [{ startMs: 4_000, endMs: 7_000 }])).toMatchObject({ startMs: 7_000 });
    expect(placeMoment(seen('wide', 8_000), 5_000, 20_000, [], [4_700, 6_900])).toMatchObject({ startMs: 4_700 });
    expect(splitDuration(10_000, 3)).toEqual([3_333, 3_333, 3_334]);
    const all = [1_000, 6_000, 11_000, 16_000].map(time => seen('wide', time));
    const chosen = chooseMoments([all[3]!, all[0]!], all, [3_333, 3_333, 3_334], 20_000, [])!;
    expect(chosen.map(item => item.endMs - item.startMs)).toEqual([3_333, 3_333, 3_334]);
    expect(chosen.map(item => item.startMs)).toEqual([...chosen.map(item => item.startMs)].sort((left, right) => left - right));
    for (const item of chosen) expect(item.evidence.timeMs >= item.startMs && item.evidence.timeMs < item.endMs).toBe(true);
    expect(chooseMoments([], all, [15_000, 15_000], 20_000, [])).toBeNull();
  });
});

describe('panel framing', () => {
  it('centres a subject as far as the crop allows', () => {
    const row = { row: 2, rows: 3, zoom: 1 };
    expect(panelFocusForPoint(row, { width: 1080, height: 1920 }, { x: 0.9, y: 0.5 })).toEqual({ focusX: 0.5, focusY: 0.5 });
    expect(panelFocusForPoint(row, { width: 1080, height: 1920 }, { x: 0.5, y: 0.05 }).focusY).toBe(0);
    expect(panelFocusForPoint({ ...row, zoom: 2 }, { width: 1080, height: 1920 }, { x: 0.6, y: 0.5 }).focusX).toBeCloseTo(0.7, 2);
  });

  it('moves a whole row slightly left, zooming only when nothing is hidden', () => {
    const start = compiled(plan()).timeline;
    const move = (timeline: TimelineDocument, operation: Record<string, unknown>) => applyEditorOperations(timeline, [{ action: 'panel.reframe', ...operation }], assets);
    const result = move(start, { row: 2, moveX: -0.1 });
    if (!result.success) throw new Error(result.error);
    const row = clipsInPanelRow(result.timeline, 2);
    expect(row).toHaveLength(3);
    for (const item of row) { expect(item.panel.focusX).toBeLessThan(0.5); expect(item.panel.zoom).toBeCloseTo(1.2, 2); }
    expect([1, 3].map(value => clipsInPanelRow(result.timeline, value))).toEqual([1, 3].map(value => clipsInPanelRow(start, value)));
    // A second nudge has room to move, or says it has reached the edge; it never zooms again.
    const second = move(result.timeline, { row: 2, moveX: 0.1 });
    if (!second.success) throw new Error(second.error);
    expect(clipsInPanelRow(second.timeline, 2)[0]!.panel).toMatchObject({ zoom: 1.2, focusX: 0.5 });
    expect(move(result.timeline, { row: 2, moveX: -0.1 })).toMatchObject({ success: false, error: expect.stringContaining('already shows the edge') });
    for (const bad of [{ row: 4, moveX: 0.1 }, { row: 2 }, { row: 2, moveX: 2 }, { row: 2, zoom: 9 }]) expect(move(start, bad).success).toBe(false);
    expect(movePanelFraming({ row: 1, rows: 3, focusX: 0.5, focusY: 0.5, zoom: 2 }, { width: 1920, height: 1080 }, { x: 0.1, y: 0 })!.zoom).toBe(2);
  });
});
