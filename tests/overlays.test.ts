import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { effectCssFilter } from '../src/renderer/src/editor/clipEffectControls';
import { chromaKeySvg } from '../src/shared/chromaKey';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type ClipEffects, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);
const WIDTH = 160, HEIGHT = 90;

const assets = ['screen', 'base', 'sticker'].map((id) => ({ id, displayName: id, projectRelativePath: `assets/${id}/original.mp4`, kind: id === 'sticker' ? 'image' : 'video', mimeType: id === 'sticker' ? 'image/png' : 'video/mp4', byteLength: 1, metadata: { durationMs: 2000, width: WIDTH, height: HEIGHT }, createdAt: '', updatedAt: '' }) as MediaAsset);
const clip = (id: string, effects: Partial<ClipEffects> = {}): PersistedTimelineClip =>
  ({ id: `${id}-clip`, assetId: id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 2000, sourceDurationMs: 2000, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] });
const over = (top: PersistedTimelineClip, extra: Partial<TimelineDocument> = {}): TimelineDocument => ({ schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], output: { width: WIDTH, height: HEIGHT }, ...extra,
  tracks: [{ id: 't', name: 'T', kind: 'video', clips: [top] }, { id: 'b', name: 'B', kind: 'video', clips: [clip('base')] }] });
const apply = (operations: readonly unknown[], from = over(clip('screen'))): TimelineDocument => {
  const result = applyEditorOperations(from, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};

describe('green screen settings', () => {
  it('are saved, checked and drawn by a filter the preview can find', () => {
    const keyed = apply([{ action: 'clip.effects', clipId: 'screen-clip', effects: { chromaKey: 'green', chromaKeyStrength: 0.7 } }]);
    const { effects } = parseTimelineDocument(JSON.parse(JSON.stringify(keyed)))!.tracks[0]!.clips[0]!;
    expect(effects).toMatchObject({ chromaKey: 'green', chromaKeyStrength: 0.7 });
    expect(effectCssFilter(effects)).toBe(`url(#${chromaKeySvg(effects)!.id})`);
    expect(effectCssFilter({ ...effects, chromaKey: 'none' })).toBeUndefined();
    for (const bad of [{ chromaKey: 'pink' }, { chromaKey: 'green', chromaKeyStrength: 2 }]) {
      expect(applyEditorOperations(keyed, [{ action: 'clip.effects', clipId: 'screen-clip', effects: bad }], assets).success).toBe(false);
    }
  });
});

describe('progress bar', () => {
  it('is saved, kept by a shorter cut and removed again', () => {
    const barred = apply([{ action: 'timeline.progressBar', color: '#ff0000', heightPx: 10, edge: 'bottom' }]);
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(barred)))?.progressBar).toEqual({ color: '#ff0000', heightPx: 10, edge: 'bottom' });
    expect(retainTimelineRanges(barred, [{ startMs: 0, endMs: 1000 }]).progressBar).toEqual(barred.progressBar);
    expect(apply([{ action: 'timeline.progressBar', color: null }], barred)).not.toHaveProperty('progressBar');
    for (const bad of [{ color: 'red' }, { heightPx: 1000 }, { edge: 'left' }]) expect(applyEditorOperations(barred, [{ action: 'timeline.progressBar', ...bad }], assets).success).toBe(false);
  });
});

describe.skipIf(!available)('in the exported picture', () => {
  let directory = '';
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-overlay-'));
    const make = (source: string, name: string, ...rest: string[]) => run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', source, ...rest, join(directory, name)]);
    await Promise.all([
      // An unevenly lit screen with a skin-coloured subject in the middle.
      make(`color=0x20b040:s=${WIDTH}x${HEIGHT}:r=30:d=2,drawbox=x=0:y=0:w=80:h=90:color=0x30d050:t=fill,drawbox=x=60:y=25:w=40:h=40:color=0xd09878:t=fill`, 'screen.mp4', '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p'),
      make(`color=blue:s=${WIDTH}x${HEIGHT}:r=30:d=2`, 'base.mp4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p'),
      make(`color=black@0:s=${WIDTH}x${HEIGHT},format=rgba,drawbox=x=60:y=25:w=40:h=40:color=red@1:t=fill:replace=1`, 'sticker.png', '-frames:v', '1')
    ]);
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });
  const paths = () => new Map([['screen', join(directory, 'screen.mp4')], ['base', join(directory, 'base.mp4')], ['sticker', join(directory, 'sticker.png')]]);
  const compiled = (timeline: TimelineDocument, outputPath: string, frameAtMs?: number) => run(ffmpeg, [...compileFfmpegTimeline({ timeline, assetPaths: paths(), stillAssetIds: new Set(['sticker']), outputPath, width: WIDTH, height: HEIGHT, frameRate: 30, ...(frameAtMs === undefined ? {} : { frameAtMs }) }).args]);
  async function pixels(path: string, ...seek: string[]) {
    const raw = `${path}.${seek.at(-1) ?? 'all'}.rgb`;
    await run(ffmpeg, ['-v', 'error', ...seek, '-i', path, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
    const bytes = await readFile(raw);
    return (x: number, y: number) => [...bytes.subarray((y * WIDTH + x) * 3, (y * WIDTH + x) * 3 + 3)] as [number, number, number];
  }
  const still = async (timeline: TimelineDocument, name: string, atMs = 1000) => { const path = join(directory, `${name}.jpg`); await compiled(timeline, path, atMs); return pixels(path); };
  const isBlue = ([r, g, b]: [number, number, number]) => b > 180 && r < 70 && g < 70;

  it('removes the screen, keeps the subject, and still does after a colour change', async () => {
    const [plain, graded] = await Promise.all([still(over(clip('screen', { chromaKey: 'green' })), 'key'), still(over(clip('screen', { chromaKey: 'green', contrast: 1.1, saturation: 1.1 })), 'key-graded')]);
    for (const at of [plain, graded]) {
      expect(isBlue(at(20, 45))).toBe(true); expect(isBlue(at(140, 45))).toBe(true);
      expect(at(80, 45)[0]).toBeGreaterThan(170);
    }
  }, 60_000);
  it('keeps a sticker see-through, graded and turned too', async () => {
    const shots = await Promise.all([still(over(clip('sticker')), 's1'), still(over(clip('sticker', { brightness: 0.05 })), 's2'), still(over(clip('sticker', { rotation: 45, saturation: 1.2 })), 's3')]);
    for (const at of shots) { expect(isBlue(at(20, 45))).toBe(true); expect(isBlue(at(4, 4))).toBe(true); expect(at(80, 45)[0]).toBeGreaterThan(170); }
  }, 60_000);
  it('fills the bar as time passes, in frames and in the file', async () => {
    const timeline = over(clip('sticker'), { progressBar: { color: '#ffffff', heightPx: 10, edge: 'top' } }), path = join(directory, 'bar.mp4');
    const [frame] = await Promise.all([still(timeline, 'bar', 1000), compiled(timeline, path)]);
    const file = await pixels(path, '-ss', '1');
    for (const at of [frame, file]) { expect(at(70, 4)[0]).toBeGreaterThan(200); expect(isBlue(at(90, 4))).toBe(true); expect(isBlue(at(20, 20))).toBe(true); }
  }, 60_000);
});
