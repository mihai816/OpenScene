import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { buildProgramMonitorPreview, evaluateClipEffects } from '../src/renderer/src/editor/programMonitorPreview';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type PersistedTimelineClip, type TimelineDocument, type TransitionType } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const W = 160, H = 160, FPS = 20;
let ffmpeg = '', root = '';
const paths = new Map<string, string>();

beforeAll(async () => {
  const found = await discoverFfmpeg();
  if (found.kind === 'unavailable') throw new Error(found.reason);
  ffmpeg = found.executablePath;
  root = await mkdtemp(join(tmpdir(), 'calm-moves-'));
  const make = async (id: string, source: string, args: readonly string[]) => {
    const path = join(root, `${id}.mkv`);
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', source, ...args, path]);
    paths.set(id, path);
  };
  await Promise.all([
    make('edge', `color=c=black:s=${W}x${H}:r=${FPS}:d=4,drawbox=x=${W / 2}:w=${W / 2}:h=${H}:color=white:t=fill`, ['-c:v', 'ffv1']),
    make('red', `color=c=red:s=${W}x${H}:r=${FPS}:d=4`, ['-c:v', 'ffv1']),
    make('blue', `color=c=blue:s=${W}x${H}:r=${FPS}:d=4`, ['-c:v', 'ffv1'])
  ]);
}, 60_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const clip = (id: string, assetId: string, over: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 4000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...over });
const video = (clips: PersistedTimelineClip[], transitions: TimelineDocument['transitions'] = []): TimelineDocument =>
  ({ schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'v', name: 'V', kind: 'video', clips }], transitions });

async function render(timeline: TimelineDocument): Promise<string> {
  const outputPath = join(root, `${crypto.randomUUID()}.mp4`);
  const { args } = compileFfmpegTimeline({ timeline, assetPaths: paths, outputPath, width: W, height: H, frameRate: FPS });
  await run(ffmpeg, [...args]);
  return outputPath;
}
const decoded = new Map<string, Promise<Buffer>>();
/** Every frame of the finished file, decoded once. */
function frames(path: string): Promise<Buffer> {
  const known = decoded.get(path) ?? run(ffmpeg, ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { encoding: 'buffer', maxBuffer: 50_000_000 }).then(({ stdout }) => stdout);
  decoded.set(path, known);
  return known;
}
async function frame(path: string, atMs: number): Promise<(x: number, y: number) => readonly [number, number, number]> {
  const all = await frames(path), start = Math.round(atMs * FPS / 1000) * W * H * 3;
  return (x, y) => { const at = start + (y * W + x) * 3; return [all[at]!, all[at + 1]!, all[at + 2]!]; };
}
const isRed = (pixel: readonly number[]) => pixel[0]! > 128 && pixel[2]! < 128;
const assets = ['red', 'blue', 'edge'].map(id => ({ id, displayName: id, projectRelativePath: `${id}.mkv`, kind: 'video' as const, mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 4000, width: W, height: H }, createdAt: '', updatedAt: '' }));
/** Red until two seconds, then blue, joined there. */
const joined = (type: TransitionType, first = 'red') => video([
  clip('a', first, { sourceEndMs: 2000 }), clip('b', 'blue', { timelineStartMs: 2000, sourceStartMs: 1000, sourceEndMs: 3000 })
], [{ fromClipId: 'a', toClipId: 'b', type, durationMs: 1000 }]);
const previewed = (timeline: TimelineDocument, playheadMs: number) => buildProgramMonitorPreview({ timeline, assets, playheadMs, frameWidth: W, frameHeight: H } as never);

describe.concurrent('calm moves in the exported file', () => {
  it.each([['slideLeft', 1, 0, -1], ['slideRight', 1, 0, 1], ['slideUp', 0, 1, -1], ['slideDown', 0, 1, 1]] as const)('%s pushes one picture out with the next, as the editor shows it', async (type, alongX, alongY, way) => {
    const timeline = joined(type), path = await render(timeline);
    for (const atMs of [1400, 1800, 2000, 2200, 2600]) {
      const pixel = await frame(path, atMs), line = Array.from({ length: W }, (_, at) => pixel(alongX ? at : 80, alongY ? at : 80));
      expect(line.every(value => isRed(value) || value[2]! > 100), `no gap at ${atMs}`).toBe(true);
      const shown = previewed(timeline, atMs).dissolve!, offset = shown.phase === 'during' ? (alongX ? shown.from.effects.positionX : shown.from.effects.positionY) : shown.phase === 'before' ? 0 : way * W;
      expect(Math.sign(offset || way)).toBe(way);
      expect(Math.abs(line.filter(isRed).length - (W - Math.abs(offset))), `red left at ${atMs}`).toBeLessThanOrEqual(3);
    }
  }, 60_000);

  it('goes out of focus and back into the next picture', async () => {
    const timeline = joined('defocus', 'edge'), path = await render(timeline);
    const step = async (atMs: number): Promise<number> => { const pixel = await frame(path, atMs); return pixel(82, 80)[0] - pixel(77, 80)[0]; };
    expect(await step(1400)).toBeGreaterThan(230);
    expect(await step(1750)).toBeLessThan(await step(1550));
    expect((await frame(path, 2550))(40, 80)[2]).toBeGreaterThan(200);
    const middle = previewed(timeline, 2000).dissolve!;
    expect([middle.from.effects.blur, middle.from.effects.opacity]).toEqual([0.014 * W, 1]);
    expect(middle.to.effects.opacity).toBeCloseTo(0.5);
  }, 60_000);

  it('slides panels in and out over the picture below them', async () => {
    const third = (x: number) => ({ x, y: 0, width: 1 / 3, height: 1 });
    const result = applyEditorOperations({ schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [], transitions: [] }, [
      { action: 'track.add', id: 'top', kind: 'video', name: 'top' }, { action: 'track.add', id: 'below', kind: 'video', name: 'below' },
      { action: 'clip.add', id: 'p', assetId: 'red', trackId: 'top', startMs: 1000, sourceStartMs: 0, sourceEndMs: 2000 },
      { action: 'clip.add', id: 'v', assetId: 'blue', trackId: 'below', startMs: 0, sourceStartMs: 0, sourceEndMs: 4000 },
      { action: 'clip.panel', clipId: 'p', area: third(1 / 3), enter: 'top', leave: 'right' }
    ], assets as never);
    if (!result.success) throw new Error(result.error);
    const path = await render(result.timeline), panel = result.timeline.tracks[0]!.clips[0]!;
    for (const atMs of [500, 1000, 1200, 1800, 2700, 3200]) {
      const pixel = await frame(path, atMs), inside = atMs >= 1000 && atMs < 3000, { positionX, positionY } = evaluateClipEffects(panel, atMs, W, H);
      let red = 0; for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (isRed(pixel(x, y))) red += 1;
      const wide = Math.max(0, Math.min(W, 54 + positionX + 52) - Math.max(0, 54 + positionX)), high = Math.max(0, Math.min(H, positionY + H) - Math.max(0, positionY));
      expect(Math.abs(red - (inside ? wide * high : 0)), `red at ${atMs}`).toBeLessThanOrEqual(4 * W);
      if (atMs === 1800) { expect(isRed(pixel(80, 80))).toBe(true); expect(isRed(pixel(50, 80))).toBe(false); expect(isRed(pixel(110, 80))).toBe(false); }
    }
    for (const bad of [{ area: { x: 0.8, y: 0, width: 0.5, height: 1 } }, { area: third(0), enter: 'middle' }, { area: { x: 0, y: 0, width: 0.05, height: 1 } }])
      expect(applyEditorOperations(result.timeline, [{ action: 'clip.panel', clipId: 'p', ...bad }], assets as never)).toMatchObject({ success: false });
  }, 60_000);
});
