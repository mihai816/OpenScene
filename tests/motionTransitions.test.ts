import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { keyframedValue } from '../src/shared/clipKeyframes';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { transitionMoveForClip } from '../src/shared/timelineTransitionLogic';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);
const WIDTH = 320, HEIGHT = 180;

const asset = (id: string): MediaAsset => ({ id, displayName: id, projectRelativePath: `assets/${id}.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 2000, width: WIDTH, height: HEIGHT }, createdAt: '', updatedAt: '' } as MediaAsset);
const assets = [asset('red'), asset('blue')];
const clip = (id: string, startMs: number): PersistedTimelineClip =>
  ({ id, assetId: id, timelineStartMs: startMs, sourceStartMs: 0, sourceEndMs: 2000, sourceDurationMs: 2000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] });
const base: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], output: { width: WIDTH, height: HEIGHT }, tracks: [{ id: 'v', name: 'V', kind: 'video', clips: [clip('red', 0), clip('blue', 2000)] }] };
const apply = (operations: readonly unknown[], from = base): TimelineDocument => {
  const result = applyEditorOperations(from, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const cutWith = (type: string) => apply([{ action: 'transition.set', atMs: 2000, type, durationMs: 400 }]);
const move = (timeline: TimelineDocument, id: string, atMs: number) => transitionMoveForClip(timeline, id, atMs, WIDTH);
const picture = (timeline: TimelineDocument, playheadMs: number) => buildProgramMonitorPreview({ timeline, assets, playheadMs, frameWidth: WIDTH, frameHeight: HEIGHT }).primaryVisualLayer!;

describe('zoom and whip transitions', () => {
  it('survive saving and move only around their cut', () => {
    for (const type of ['zoom', 'whip']) {
      const timeline = cutWith(type);
      expect(parseTimelineDocument(JSON.parse(JSON.stringify(timeline)))?.transitions[0]?.type).toBe(type);
      for (const atMs of [0, 1799, 2201, 3500]) expect(move(timeline, atMs < 2000 ? 'red' : 'blue', atMs)).toEqual({ scaleMultiplier: 1, offsetX: 0, blurPx: 0 });
    }
  });
  it('carry one movement across the cut', () => {
    const whip = cutWith('whip');
    expect(move(whip, 'red', 1900).offsetX).toBeCloseTo(-0.3 * WIDTH * 0.25);
    expect(move(whip, 'red', 2000).offsetX).toBeCloseTo(-0.3 * WIDTH);
    expect(move(whip, 'blue', 2000).offsetX).toBeCloseTo(0.3 * WIDTH);
    expect(move(whip, 'blue', 2100).blurPx).toBeGreaterThan(0);
    expect(move(cutWith('zoom'), 'blue', 2000)).toEqual({ scaleMultiplier: 1.5, offsetX: 0, blurPx: 0 });
  });
  it('show in the preview without fading or dissolving', () => {
    const layer = picture(cutWith('zoom'), 2000);
    expect(layer.clip.id).toBe('blue');
    expect(layer.effects).toMatchObject({ scale: 1.5, opacity: 1 });
    expect(buildProgramMonitorPreview({ timeline: cutWith('whip'), assets, playheadMs: 2000, frameWidth: WIDTH, frameHeight: HEIGHT }).dissolve).toBeNull();
  });
});

describe('clips in a panel row', () => {
  const stacked = apply([{ action: 'clip.panel', clipId: 'red', row: 1, rows: 2 }]);
  it('refuse every move that would leave the row or its length', () => {
    for (const operation of [{ action: 'clip.punch', clipId: 'red', atMs: 500, zoom: 1.3 }, { action: 'clip.shake', clipId: 'red', atMs: 500 }, { action: 'clip.fit', clipId: 'red', mode: 'cover', pointX: 0.2 },
      { action: 'clip.ramp', clipId: 'red', id: 'r', atMs: 500, endMs: 1500, speed: 0.5 }, { action: 'transition.set', atMs: 2000, type: 'zoom' }, { action: 'transition.set', atMs: 2000, type: 'whip' }]) {
      expect(applyEditorOperations(stacked, [operation], assets).success, JSON.stringify(operation)).toBe(false);
    }
    expect(applyEditorOperations(stacked, [{ action: 'transition.set', atMs: 2000, type: 'crossfade' }], assets).success).toBe(true);
  });
  it('stay still when a whip was already on the cut', () => {
    const late = apply([{ action: 'clip.panel', clipId: 'red', row: 1, rows: 2 }], cutWith('whip'));
    expect(picture(late, 1990).effects).toMatchObject({ scale: 1, positionX: 0 });
    const graph = compileFfmpegTimeline({ timeline: late, assetPaths: new Map([['red', 'r.mp4'], ['blue', 'b.mp4']]), outputPath: 'o.mp4', width: WIDTH, height: HEIGHT, frameRate: 30 }).args.join(' ');
    expect(graph.match(/gblur/g)).toHaveLength(1);
  });
});

describe('shake', () => {
  const at = (timeline: TimelineDocument, time: number) => (['scale', 'positionX', 'positionY'] as const).map((property) => keyframedValue(timeline.tracks[0]!.clips[0]!, property, time));
  it('jolts, dies away and never shows an edge', () => {
    const shaken = apply([{ action: 'clip.shake', clipId: 'red', atMs: 500, durationMs: 400, strength: 1 }]);
    expect(at(shaken, 499)).toEqual([1, 0, 0]);
    expect(at(shaken, 900)).toEqual([1, 0, 0]);
    expect(at(shaken, 1500)).toEqual([1, 0, 0]);
    expect(Math.abs(at(shaken, 500)[1]!)).toBeGreaterThan(4);
    for (let time = 500; time <= 900; time += 7) {
      const [scale, x, y] = at(shaken, time) as [number, number, number];
      expect(Math.abs(x)).toBeLessThanOrEqual((scale - 1) * WIDTH / 2 + 1e-6);
      expect(Math.abs(y)).toBeLessThanOrEqual((scale - 1) * HEIGHT / 2 + 1e-6);
    }
  });
  it('works inside a punch-in and refuses a stretch that already moves', () => {
    const punched = apply([{ action: 'clip.punch', clipId: 'red', atMs: 400, endMs: 1600, zoom: 1.5 }, { action: 'clip.shake', clipId: 'red', atMs: 400 }]);
    expect(at(punched, 1000)[0]).toBeCloseTo(1.5);
    expect(at(punched, 1700)[0]).toBeCloseTo(1);
    for (const operation of [{ atMs: 500 }, { atMs: 1950 }, { atMs: 1200, durationMs: 50 }, { atMs: 1200, strength: 3 }]) {
      expect(applyEditorOperations(punched, [{ action: 'clip.shake', clipId: 'red', ...operation }], assets).success).toBe(false);
    }
  });
});

describe.skipIf(!available)('in the exported picture', () => {
  let directory = '';
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-motion-'));
    // A white bar in the middle of each colour, so movement can be measured.
    await Promise.all(['red', 'blue'].map((color) => run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=${color}:s=${WIDTH}x${HEIGHT}:r=30:d=2,drawbox=x=150:y=0:w=20:h=${HEIGHT}:color=white:t=fill`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(directory, `${color}.mp4`)])));
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });
  const paths = () => new Map(['red', 'blue'].map((id) => [id, join(directory, `${id}.mp4`)] as const));
  async function frame(timeline: TimelineDocument, atMs: number, name: string) {
    const outputPath = join(directory, `${name}.jpg`), raw = `${outputPath}.rgb`;
    await run(ffmpeg, [...compileFfmpegTimeline({ timeline, assetPaths: paths(), outputPath, width: WIDTH, height: HEIGHT, frameRate: 30, frameAtMs: atMs }).args]);
    await run(ffmpeg, ['-v', 'error', '-i', outputPath, '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
    const pixels = await readFile(raw);
    const at = (x: number, y: number) => [...pixels.subarray((y * WIDTH + x) * 3, (y * WIDTH + x) * 3 + 3)];
    const row = Array.from({ length: WIDTH }, (_, x) => at(x, 90)[1]!);
    const bright = row.flatMap((green, x) => green > 60 ? [x] : []);
    const corners = [at(1, 1), at(WIDTH - 2, 1), at(1, HEIGHT - 2), at(WIDTH - 2, HEIGHT - 2)];
    return { corners, barCentre: bright.reduce((sum, x) => sum + x, 0) / Math.max(1, bright.length), barWidth: bright.length };
  }
  it('moves as the preview says and never uncovers the background', async () => {
    const whip = cutWith('whip'), zoom = cutWith('zoom'), shaken = apply([{ action: 'clip.shake', clipId: 'red', atMs: 500, strength: 1 }]);
    const [out, into, zoomed, jolted] = await Promise.all([frame(whip, 1967, 'out'), frame(whip, 2000, 'into'), frame(zoom, 2000, 'zoomed'), frame(shaken, 500, 'jolted')]);
    for (const { corners } of [out, into, zoomed, jolted]) for (const corner of corners) expect(Math.max(...corner)).toBeGreaterThan(150);
    expect(out.corners[0]![0]).toBeGreaterThan(150);
    expect(into.corners[0]![2]).toBeGreaterThan(150);
    expect(Math.abs(out.barCentre - (WIDTH / 2 + picture(whip, 1967).effects.positionX))).toBeLessThan(6);
    expect(Math.abs(into.barCentre - (WIDTH / 2 + picture(whip, 2000).effects.positionX))).toBeLessThan(6);
    expect(Math.abs(zoomed.barWidth - 30)).toBeLessThan(5);
  }, 60_000);
  it('renders as a whole video', async () => {
    const outputPath = join(directory, 'whole.mp4');
    await run(ffmpeg, [...compileFfmpegTimeline({ timeline: apply([{ action: 'clip.shake', clipId: 'blue', atMs: 3000 }], cutWith('whip')), assetPaths: paths(), outputPath, width: WIDTH, height: HEIGHT, frameRate: 30 }).args]);
    expect((await readFile(outputPath)).byteLength).toBeGreaterThan(1000);
  }, 60_000);
});
