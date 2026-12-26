import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderEditedFrames } from '../src/main/editedFrameRenderer';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { filterScriptOption, moveLongFilterToScript } from '../src/main/ffmpegFilterScript';
import { prepareTimelineTitleFonts } from '../src/main/timelineTitleFonts';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type LocalProjectSnapshot, type MediaAsset, type PersistedTimelineClip, type TimelineDocument, type TimelineTitle } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const W = 320, H = 180, FPS = 30;
let ffmpeg = '', root = '';
const files: Record<string, string> = { counter: 'counter.mkv', other: 'other.mkv', still: 'still.png' };
beforeAll(async () => {
  const found = await discoverFfmpeg();
  if (found.kind === 'unavailable') throw new Error(found.reason);
  ffmpeg = found.executablePath;
  root = await mkdtemp(join(tmpdir(), 'edited-frames-test-'));
  await mkdir(join(root, 'assets'));
  const make = (name: string, source: string, ...args: string[]) => run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', source, ...args, join(root, 'assets', name)]);
  await Promise.all([
    make('counter.mkv', `testsrc2=s=${W}x${H}:r=${FPS}:d=8`, '-c:v', 'libx264', '-g', '60', '-crf', '12'),
    make('other.mkv', `testsrc=s=${W}x${H}:r=${FPS}:d=6`, '-c:v', 'libx264', '-crf', '12'),
    make('still.png', `smptebars=s=${W}x${H}`, '-frames:v', '1')
  ]);
}, 60_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const clip = (id: string, assetId: string, timelineStartMs: number, sourceStartMs: number, sourceEndMs: number, over: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs, sourceStartMs, sourceEndMs, sourceDurationMs: assetId === 'counter' ? 8000 : 6000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...over });
const title = (id: string, timelineStartMs: number, timelineEndMs: number, text = 'Hello there'): TimelineTitle =>
  ({ id, text, timelineStartMs, timelineEndMs, sizePx: 30, color: '#ffffff', positionX: 0, positionY: 40 });
const project = (timeline: TimelineDocument): LocalProjectSnapshot => ({
  schemaVersion: 4, id: 'project-1', name: 'Edit', createdAt: '', updatedAt: '', timeline, ai: {} as LocalProjectSnapshot['ai'],
  assets: Object.entries(files).map(([id, name]): MediaAsset => ({ id, displayName: name, projectRelativePath: `assets/${name}`, kind: id === 'still' ? 'image' : 'video', mimeType: '',
    byteLength: 1, metadata: { durationMs: 8000, width: W, height: H }, createdAt: '', updatedAt: '' }))
});
const pixels = async (args: readonly string[]) => (await run(ffmpeg, ['-v', 'error', ...args, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { encoding: 'buffer', maxBuffer: 80_000_000 })).stdout;
const assetPaths = () => new Map(Object.entries(files).map(([id, name]) => [id, join(root, 'assets', name)]));

describe('frames of the edited timeline', () => {
  it('match the exported file at the same moment', async () => {
    const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION,
      tracks: [
        { id: 'top', name: 'Top', kind: 'video', clips: [clip('pip', 'still', 500, 0, 1500, { effects: { ...DEFAULT_CLIP_EFFECTS, scale: 0.3, positionX: 90 } })] },
        { id: 'main', name: 'Main', kind: 'video', clips: [
          clip('a', 'counter', 0, 2000, 6000, { effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2, motionPreset: 'kenBurnsIn' } }),
          clip('b', 'other', 2000, 1000, 3000, { keyframes: [{ property: 'scale', timelineTimeMs: 2600, value: 1, interpolation: 'easeOut' }, { property: 'scale', timelineTimeMs: 3200, value: 1.6, interpolation: 'linear' }] }),
          clip('c', 'counter', 4000, 0, 1500, { effects: { ...DEFAULT_CLIP_EFFECTS, saturation: 0 } })
        ] }
      ],
      transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'crossfade', durationMs: 600 }, { fromClipId: 'b', toClipId: 'c', type: 'dipToBlack', durationMs: 400 }],
      titles: [title('t', 1000, 3000)] };
    const times = [0, 1200, 1800, 2000, 2200, 2900, 3700, 3833, 3867, 3900, 3933, 4033, 4067, 4100, 4133, 4167, 5400];
    const outputPath = join(root, 'export.mp4');
    const fonts = await prepareTimelineTitleFonts(ffmpeg, timeline.titles!);
    const [rendered] = await Promise.all([
      renderEditedFrames({ project: project(timeline), projectDirectory: root, timestampsMs: times }),
      run(ffmpeg, [...compileFfmpegTimeline({ timeline, assetPaths: assetPaths(), stillAssetIds: new Set(['still']), ...fonts, outputPath, width: W, height: H, frameRate: FPS }).args])
    ]);
    if (!rendered.success) throw new Error(rendered.error);
    expect(rendered.output).toEqual({ width: W, height: H });
    expect(rendered.frames.map(frame => frame.timeMs)).toEqual(times);
    const exported = await pixels(['-i', outputPath]);
    await Promise.all(rendered.frames.map(async (frame) => {
      const path = join(root, `check-${frame.timeMs}.jpg`);
      await writeFile(path, Buffer.from(frame.jpegBase64, 'base64'));
      const seen = await pixels(['-i', path]);
      const difference = (index: number) => {
        const start = index * W * H;
        let total = 0;
        for (let at = 0; at < W * H; at += 1) total += Math.abs(seen[at]! - exported[start + at]!);
        return total / (W * H);
      };
      const index = Math.round(frame.timeMs * FPS / 1000);
      expect(difference(index), `at ${frame.timeMs} ms`).toBeLessThan(5);
    }));
  }, 60_000);

  it('refuses media outside the project folder', async () => {
    const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'v', name: 'V', kind: 'video', clips: [clip('a', 'counter', 0, 0, 1000)] }], transitions: [] };
    await mkdir(join(root, 'elsewhere'), { recursive: true });
    const outside = project(timeline);
    const result = await renderEditedFrames({ projectDirectory: join(root, 'elsewhere'), timestampsMs: [0],
      project: { ...outside, assets: outside.assets.map(asset => ({ ...asset, projectRelativePath: `../${asset.projectRelativePath}` })) } });
    expect(result).toEqual({ success: false, error: 'A media file is outside the project folder.' });
  }, 30_000);
});

describe('long filter graphs', () => {
  it('exports more captions than one command line can hold', async () => {
    const titles = Array.from({ length: 300 }, (_, index) => title(`t${index}`, index * 5, index * 5 + 5, `Caption number ${index}`));
    const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'v', name: 'V', kind: 'video', clips: [clip('a', 'counter', 0, 0, 1500)] }], transitions: [], titles };
    const outputPath = join(root, 'captions.mp4');
    const { args } = compileFfmpegTimeline({ timeline, assetPaths: assetPaths(), ...await prepareTimelineTitleFonts(ffmpeg, titles), outputPath, width: W, height: H, frameRate: FPS });
    expect(args.join(' ').length).toBeGreaterThan(32_767);
    const ready = await moveLongFilterToScript(ffmpeg, args, join(root, 'graph.txt'));
    expect(ready.join(' ').length).toBeLessThan(4_000);
    await run(ffmpeg, [...ready]);
    expect((await pixels(['-i', outputPath])).length).toBe(45 * W * H);
  }, 60_000);

  it('names the option the installed FFmpeg understands', () => {
    expect(filterScriptOption('ffmpeg version 6.1.1 Copyright')).toBe('-filter_complex_script');
    expect(filterScriptOption('ffmpeg version n7.1 Copyright')).toBe('-/filter_complex');
    expect(filterScriptOption('ffmpeg version 8.1.2-full_build')).toBe('-/filter_complex');
    expect(filterScriptOption('ffmpeg version N-12345-gabc')).toBe('-/filter_complex');
  });
});
