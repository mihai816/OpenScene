import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { evaluateClipEffects } from '../src/renderer/src/editor/programMonitorPreview';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type ClipKeyframe, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const W = 160, H = 160, FPS = 20;
let ffmpeg = '', root = '';
const paths = new Map<string, string>();

beforeAll(async () => {
  const found = await discoverFfmpeg();
  if (found.kind === 'unavailable') throw new Error(found.reason);
  ffmpeg = found.executablePath;
  root = await mkdtemp(join(tmpdir(), 'animated-export-'));
  const make = async (id: string, source: string, args: readonly string[]) => {
    const path = join(root, `${id}.${args.includes('-vn') ? 'wav' : 'mkv'}`);
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', source, ...args, path]);
    paths.set(id, path);
  };
  await Promise.all([
    make('white', `color=c=white:s=80x80:r=${FPS}:d=4`, ['-c:v', 'ffv1']),
    make('red', `color=c=red:s=${W}x${H}:r=${FPS}:d=4`, ['-c:v', 'ffv1']),
    make('blue', `color=c=blue:s=${W}x${H}:r=${FPS}:d=4`, ['-c:v', 'ffv1']),
    make('tone', 'sine=frequency=440:duration=4', ['-vn'])
  ]);
}, 60_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const key = (property: ClipKeyframe['property'], timelineTimeMs: number, value: number, interpolation: ClipKeyframe['interpolation'] = 'linear'): ClipKeyframe =>
  ({ property, timelineTimeMs, value, interpolation });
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
const lit = (pixel: readonly number[]) => pixel[0]! > 128;

describe.concurrent('keyframes in the exported file', () => {
  it('grows, moves and holds the way the editor shows it', async () => {
    const animated = clip('a', 'white', { keyframes: [
      key('scale', 500, 0.5, 'easeOut'), key('scale', 1500, 1.5), key('positionX', 2000, 0, 'hold'), key('positionX', 3000, 60)
    ] });
    const path = await render(video([animated]));
    for (const atMs of [0, 1000, 1500, 2500, 3500]) {
      const pixel = await frame(path, atMs);
      const expected = evaluateClipEffects(animated, atMs);
      const row = Array.from({ length: W }, (_, x) => lit(pixel(x, H / 2)));
      const left = W / 2 + expected.positionX - 40 * expected.scale, right = Math.min(W, left + 80 * expected.scale);
      expect(Math.abs(row.indexOf(true) - left), `left edge at ${atMs}`).toBeLessThanOrEqual(3);
      expect(Math.abs(row.lastIndexOf(true) + 1 - right), `right edge at ${atMs}`).toBeLessThanOrEqual(3);
    }
  }, 60_000);

  it('animates opacity from nothing and rotation', async () => {
    const path = await render(video([clip('a', 'white', {
      timelineStartMs: 500, effects: { ...DEFAULT_CLIP_EFFECTS, opacity: 0 },
      keyframes: [key('opacity', 500, 0), key('opacity', 1500, 1), key('rotation', 2000, 0), key('rotation', 3000, 45)]
    })]));
    const centre = async (atMs: number) => (await frame(path, atMs))(W / 2, H / 2)[0];
    expect(await centre(500)).toBeLessThan(15);
    expect(Math.abs(await centre(1000) - 128)).toBeLessThan(15);
    expect(await centre(1600)).toBeGreaterThan(240);
    expect(lit((await frame(path, 1800))(44, 44))).toBe(true);
    expect(lit((await frame(path, 3500))(44, 44))).toBe(false);
  }, 60_000);

  it('moves the level of placed audio, on the timeline clock and through the track gain', async () => {
    const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], tracks: [
      { id: 'v', name: 'V', kind: 'video', clips: [clip('p', 'red')] },
      { id: 'a', name: 'A', kind: 'audio', mix: { ...DEFAULT_AUDIO_TRACK_MIX, gainDb: -6 }, clips: [clip('s', 'tone', {
        timelineStartMs: 1000, sourceEndMs: 3000, keyframes: [key('volume', 1000, 1, 'hold'), key('volume', 2000, 0.1, 'hold'), key('volume', 3000, 1)]
      })] }
    ] };
    const path = await render(timeline);
    const level = async (from: number) => {
      const { stderr } = await run(ffmpeg, ['-hide_banner', '-ss', String(from), '-t', '0.6', '-i', path, '-af', 'volumedetect', '-vn', '-f', 'null', '-']);
      return Number(/mean_volume: (-?[\d.]+)/.exec(stderr)![1]);
    };
    const [loud, quiet, back] = [await level(1.2), await level(2.2), await level(3.2)];
    expect(loud - quiet).toBeGreaterThan(18);
    expect(loud - quiet).toBeLessThan(22);
    expect(Math.abs(loud - back)).toBeLessThan(1);
  }, 60_000);
});

describe.concurrent('transitions in the exported file', () => {
  const pair = (from: Partial<PersistedTimelineClip>, to: Partial<PersistedTimelineClip>, type: 'crossfade' | 'fade') =>
    video([clip('a', 'red', from), clip('b', 'blue', to)], [{ fromClipId: 'a', toClipId: 'b', type, durationMs: 1000 }]);
  const trimmed = pair({ sourceStartMs: 1000, sourceEndMs: 3000 }, { timelineStartMs: 2000, sourceStartMs: 1000, sourceEndMs: 3000 }, 'crossfade');
  const untrimmed = pair({}, { timelineStartMs: 4000 }, 'crossfade');
  const retimed = pair({ effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } }, { timelineStartMs: 2000 }, 'crossfade');

  it.each([['footage beside the cut', trimmed, 2000], ['held edge frames', untrimmed, 4000], ['a retimed clip', retimed, 2000]] as const)(
    'dissolves with %s', async (_name, timeline, cut) => {
      const path = await render(timeline);
      const at = async (atMs: number) => (await frame(path, atMs))(80, 80);
      expect((await at(cut - 600))[0]).toBeGreaterThan(230);
      const [red, , blue] = await at(cut);
      expect(Math.abs(red - 127)).toBeLessThan(20);
      expect(Math.abs(blue - 127)).toBeLessThan(20);
      for (const offset of [-300, 300, 400]) {
        const pixel = await at(cut + offset);
        expect(pixel[0] + pixel[2], `no dip ${offset}ms from the cut`).toBeGreaterThan(215);
      }
      expect((await at(cut + 600))[2]).toBeGreaterThan(230);
    }, 60_000);

  it('still dips through black for a fade', async () => {
    const path = await render(pair({}, { timelineStartMs: 4000 }, 'fade'));
    const [red, , blue] = (await frame(path, 4000))(80, 80);
    expect(red + blue).toBeLessThan(60);
  }, 60_000);
});
