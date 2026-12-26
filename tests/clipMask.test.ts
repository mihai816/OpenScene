import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { clipMaskPreview, effectCssTransform } from '../src/renderer/src/editor/clipEffectControls';
import { checkSubjectRequest } from '../src/main/subjectTracking';
import { clipMaskOffset, clipMaskRect, maskInCorner, MASK_CORNERS, parseClipMask, type ClipMask } from '../src/shared/clipMask';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { socialSafeArea } from '../src/shared/socialSafeArea';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type ClipEffects, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const source = { width: 640, height: 360 }, portrait = { width: 1080, height: 1920 }, landscape = { width: 640, height: 360 };
const circle: ClipMask = { shape: 'circle', size: 0.5, focusX: 0.25, focusY: 0.5 };
const clip = (id: string, assetId: string, effects: Partial<ClipEffects> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 1000, sourceDurationMs: 1000, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] });
const timeline = (over: PersistedTimelineClip, output = landscape): TimelineDocument => ({ schemaVersion: TIMELINE_SCHEMA_VERSION, output, transitions: [], tracks: [
  { id: 'top', name: 'Face', kind: 'video', clips: [over] }, { id: 'bottom', name: 'Game', kind: 'video', clips: [clip('back', 'back')] }] });
const assets = ['face', 'back'].map(id => ({ id, kind: 'video', metadata: { durationMs: 1000, ...source } })) as MediaAsset[];
const edit = (document: TimelineDocument, ...operations: Record<string, unknown>[]) => {
  const result = applyEditorOperations(document, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const face = (document: TimelineDocument) => document.tracks[0]!.clips[0]!;

describe('the shape', () => {
  it('is an even square inside the picture', () => {
    expect(clipMaskRect(circle, source)).toEqual({ x: 70, y: 90, side: 180 });
    expect(clipMaskRect({ ...circle, focusX: 0, focusY: 1 }, source)).toEqual({ x: 0, y: 180, side: 180 });
    expect(clipMaskRect({ ...circle, size: 1, focusX: 1 }, { width: 361, height: 641 })).toMatchObject({ x: 1, side: 360 });
    expect(clipMaskOffset(circle, source)).toEqual({ x: -160, y: 0 });
  });
  it('is read strictly', () => {
    expect(parseClipMask(circle)).toEqual(circle);
    for (const value of [null, {}, { ...circle, shape: 'star' }, { ...circle, size: 0.01 }, { ...circle, focusX: 1.2 }, { ...circle, path: 'x' }, { ...circle, size: NaN }]) expect(parseClipMask(value)).toBeNull();
  });
  it('sits in each corner clear of app buttons and never leaves the frame', () => {
    const safe = socialSafeArea(portrait)!;
    for (const corner of MASK_CORNERS) for (const width of [0.1, 0.32, 1]) {
      const { scale, positionX, positionY } = maskInCorner(circle, source, portrait, corner, width), side = 180 * scale, left = 540 + positionX - side / 2, top = 960 + positionY - side / 2;
      expect(side).toBeCloseTo(width * 1080, 6);
      expect(left).toBeGreaterThanOrEqual(-1); expect(left + side).toBeLessThanOrEqual(1081);
      if (width < 0.5) { expect(left).toBeGreaterThanOrEqual(safe.left - 1); expect(top + side).toBeLessThanOrEqual(safe.bottom + 1); }
      expect(positionX < 0).toBe(width === 1 ? false : corner.endsWith('Left'));
      expect(positionY < 0).toBe(corner.startsWith('top'));
    }
  });
});

describe('clip.mask', () => {
  it('cuts a clip where it is, places it in a corner, and gives the whole picture back', () => {
    const start = timeline(clip('over', 'face', { scale: 0.5, positionX: 40 }));
    const cut = edit(start, { action: 'clip.mask', clipId: 'over', shape: 'circle', focusX: 0.25, size: 0.5 });
    expect(face(cut).effects).toMatchObject({ mask: circle, scale: 0.5, positionX: 40 - 80 });
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(cut)))).toEqual(cut);
    const placed = edit(cut, { action: 'clip.keyframe.add', clipId: 'over', keyframe: { property: 'positionX', timelineTimeMs: 0, value: 5, interpolation: 'linear' } }, { action: 'clip.mask', clipId: 'over', corner: 'bottomRight', width: 0.25 });
    expect(face(placed)).toMatchObject({ keyframes: [], effects: { mask: circle, scale: 160 / 180 } });
    expect(face(placed).effects.positionX).toBeGreaterThan(200);
    const whole = edit(cut, { action: 'clip.mask', clipId: 'over', shape: 'none' });
    expect(face(whole).effects.mask).toBeUndefined();
    expect(face(whole).effects.positionX).toBe(40);
  });
  it('refuses what makes no sense and keeps other commands from spoiling it', () => {
    const cut = edit(timeline(clip('over', 'face')), { action: 'clip.mask', clipId: 'over', shape: 'rounded' });
    const refused = (document: TimelineDocument, operation: Record<string, unknown>) => { const result = applyEditorOperations(document, [operation], assets); return result.success ? '' : result.error; };
    expect(refused(cut, { action: 'clip.mask', clipId: 'over', shape: 'star' })).toContain('circle, rounded or none');
    expect(refused(cut, { action: 'clip.mask', clipId: 'over', corner: 'middle' })).toContain('topLeft');
    expect(refused(cut, { action: 'clip.mask', clipId: 'over', width: 3 })).toContain('width runs');
    expect(refused(cut, { action: 'clip.fit', clipId: 'over', mode: 'cover' })).toContain('cut to a shape');
    expect(refused(cut, { action: 'clip.punch', clipId: 'over', atMs: 100 })).toContain('cut to a shape');
    expect(face(edit(cut, { action: 'clip.fit', mode: 'cover' }))).toEqual(face(cut));
    expect(refused(edit(timeline(clip('over', 'face')), { action: 'clip.panel', clipId: 'over', row: 1, rows: 2 }), { action: 'clip.mask', clipId: 'over', shape: 'circle' })).toContain('panel row');
    expect(() => checkSubjectRequest(face(cut), assets[0], portrait, { atMs: 0, point: { x: 0.5, y: 0.5 } })).toThrow('cut to a shape');
  });
});

it('is drawn in the preview around the same place', () => {
  const effects = { ...DEFAULT_CLIP_EFFECTS, mask: circle, positionX: 100 }, geometry = { source, output: landscape, paneWidth: 320 };
  expect(clipMaskPreview(effects, geometry)).toEqual({ offset: { x: -80, y: 0 }, clipPath: 'circle(45px at 80px 90px)' });
  expect(effectCssTransform(effects, geometry)).toBe('translate(50px, 0px) scale(1) rotate(0deg) translate(80px, 0px)');
  expect(clipMaskPreview({ ...effects, mask: { ...circle, shape: 'rounded' } }, geometry)!.clipPath).toBe('inset(45px 195px 45px 35px round 16.2px)');
  expect(clipMaskPreview(DEFAULT_CLIP_EFFECTS, geometry)).toBeNull();
  expect(effectCssTransform(DEFAULT_CLIP_EFFECTS, geometry)).not.toContain('translate(0px, 0px) translate');
});

const run = promisify(execFile), ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const hasFfmpeg = await run(ffmpeg, ['-version']).then(() => true, () => false);
describe.skipIf(!hasFfmpeg)('in the exported picture', () => {
  it.each(['circle', 'rounded'] as const)('shows only the %s, at the right place and size', async shape => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-mask-'));
    try {
      // Red on the left half of the face clip and green on the right, over blue.
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x360:r=10:d=1', '-f', 'lavfi', '-i', 'color=lime:s=320x360:r=10:d=1', '-filter_complex', 'hstack', '-pix_fmt', 'yuv444p', '-c:v', 'ffv1', join(root, 'face.mkv')]);
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=640x360:r=10:d=1', '-pix_fmt', 'yuv444p', '-c:v', 'ffv1', join(root, 'back.mkv')]);
      const document = timeline(clip('over', 'face', { mask: { ...circle, shape, focusX: 0.5 }, scale: 1, positionX: 100, positionY: -50 }));
      const output = join(root, 'out.mp4'), raw = join(root, 'out.rgb');
      await run(ffmpeg, compileFfmpegTimeline({ timeline: document, assetPaths: new Map([['face', join(root, 'face.mkv')], ['back', join(root, 'back.mkv')]]), outputPath: output, ...landscape, frameRate: 10 }).args);
      await run(ffmpeg, ['-v', 'error', '-i', output, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
      const pixels = await readFile(raw), colour = (x: number, y: number) => { const at = (y * 640 + x) * 3, rgb = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!]; return ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))]; };
      // The middle of the shape lands at 420, 130 and it is 180 wide.
      expect([colour(400, 130), colour(440, 130)]).toEqual(['red', 'green']);
      expect([colour(336, 130), colour(504, 130), colour(410, 46), colour(410, 214)]).toEqual(['red', 'green', 'red', 'red']);
      expect([colour(324, 130), colour(516, 130), colour(420, 34), colour(420, 226)]).toEqual(['blue', 'blue', 'blue', 'blue']);
      expect(colour(332, 42)).toBe('blue');
      expect(colour(345, 55)).toBe(shape === 'circle' ? 'blue' : 'red');
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 30_000);
});
