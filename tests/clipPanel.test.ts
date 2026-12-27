import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { compileFfmpegTimeline } from '../src/main/ffmpegTimelineCompiler';
import { ProjectStore } from '../src/main/projectStore';
import { clipPanelRect, parseClipPanel } from '../src/shared/clipPanel';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { outputFrameFor } from '../src/shared/outputFrame';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import type { MediaAsset, TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const at = '2026-12-26T00:00:00.000Z';
const asset = (id: string, width: number, height: number): MediaAsset => ({
  id, displayName: id, projectRelativePath: `assets/${id}/original.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1,
  metadata: { durationMs: 2000, width, height }, createdAt: at, updatedAt: at
});
const assets = [asset('wide', 320, 180), asset('tall', 180, 320), asset('square', 240, 240)];
const empty: TimelineDocument = { schemaVersion: 3, transitions: [], tracks: [] };

function edit(timeline: TimelineDocument, operations: readonly unknown[]): TimelineDocument {
  const result = applyEditorOperations(timeline, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
}

/** Three sources in three rows. Only the first one is heard. */
function stacked(sources: readonly string[] = ['wide', 'tall', 'square']): TimelineDocument {
  return edit(empty, sources.flatMap((assetId, index) => [
    { action: 'track.add', id: `row-${index + 1}`, kind: 'video', name: `Row ${index + 1}` },
    { action: 'clip.add', id: `clip-${index + 1}`, assetId, trackId: `row-${index + 1}`, startMs: 0, sourceStartMs: index * 200, sourceEndMs: 1000 + index * 200 },
    { action: 'clip.panel', clipId: `clip-${index + 1}`, row: index + 1, rows: sources.length },
    ...(index === 0 ? [] : [{ action: 'clip.effects', clipId: `clip-${index + 1}`, effects: { volume: 0 } }])
  ]));
}

const panelOf = (timeline: TimelineDocument, id: string) => timeline.tracks.flatMap(track => track.clips).find(clip => clip.id === id)?.effects.panel;

describe('panel rows', () => {
  it('fits four pictures two by two without a gap', () => {
    for (const width of [1080, 1082, 720]) {
      const [left, right] = (['left', 'right'] as const).map(half => clipPanelRect(parseClipPanel({ row: 2, rows: 2, half })!, { width, height: 1920 }));
      expect([left!.x, left!.width, right!.x + right!.width, left!.y, left!.height]).toEqual([0, right!.x, width, 960, 960]);
    }
    expect(parseClipPanel({ row: 1, rows: 2, half: 'middle' })).toBeNull();
    const timeline = edit(stacked(), [{ action: 'clip.panel', clipId: 'clip-1', row: 1, rows: 2, half: 'right' }]);
    expect(panelOf(timeline, 'clip-1')).toMatchObject({ row: 1, rows: 2, half: 'right' });
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(timeline)))).toEqual(timeline);
    expect(panelOf(edit(timeline, [{ action: 'clip.panel', clipId: 'clip-1', half: 'none' }]), 'clip-1')).not.toHaveProperty('half');
  });

  it('divides the frame without gaps or overlap at any size', () => {
    expect([1, 2, 3].map(row => clipPanelRect(parseClipPanel({ row, rows: 3 })!, { width: 1080, height: 1920 }))).toEqual([
      { x: 0, y: 0, width: 1080, height: 640 }, { x: 0, y: 640, width: 1080, height: 640 }, { x: 0, y: 1280, width: 1080, height: 640 }
    ]);
    for (const height of [1280, 1000, 854, 358]) for (const rows of [2, 3, 4]) {
      let y = 0;
      for (let row = 1; row <= rows; row += 1) {
        const rect = clipPanelRect(parseClipPanel({ row, rows })!, { width: 720, height });
        expect(rect.y).toBe(y);
        expect(rect.height % 2).toBe(0);
        y += rect.height;
      }
      expect(y).toBe(height);
    }
  });

  it.each([
    { row: 0, rows: 3 }, { row: 4, rows: 3 }, { row: 1, rows: 1 }, { row: 1, rows: 5 }, { row: 1.5, rows: 3 }, { row: 1 }, { rows: 3 },
    { row: 1, rows: 3, focusX: 1.1 }, { row: 1, rows: 3, focusY: -0.1 }, { row: 1, rows: 3, zoom: 0.5 }, { row: 1, rows: 3, zoom: Number.NaN }, { row: 1, rows: 3, x: 4 }
  ])('refuses %o', value => {
    expect(parseClipPanel(value)).toBeNull();
    const timeline = stacked();
    expect(parseTimelineDocument({ ...timeline, tracks: timeline.tracks.map(track => ({ ...track, clips: track.clips.map(clip => ({ ...clip, effects: { ...clip.effects, panel: value } })) })) })).toBeNull();
  });

  it('reframes one row and leaves the others exactly as they were', () => {
    const before = stacked();
    const after = edit(before, [{ action: 'clip.panel', clipId: 'clip-2', focusX: 0.3 }]);
    expect(panelOf(after, 'clip-2')).toEqual({ row: 2, rows: 3, focusX: 0.3, focusY: 0.5, zoom: 1 });
    expect([after.tracks[0], after.tracks[2]]).toEqual([before.tracks[0], before.tracks[2]]);
    const removed = edit(after, [{ action: 'clip.panel', clipId: 'clip-2', remove: true }]);
    expect(panelOf(removed, 'clip-2')).toBeUndefined();
  });

  it('keeps the row through splits and retained ranges, and allows one source in several rows', () => {
    const repeated = stacked(['wide', 'wide', 'wide']);
    expect(repeated.tracks.map(track => track.clips[0]!.sourceStartMs)).toEqual([0, 200, 400]);
    const split = edit(repeated, [{ action: 'clip.split', clipId: 'clip-2', id: 'clip-2b', atMs: 500 }]);
    expect(panelOf(split, 'clip-2b')).toEqual(panelOf(split, 'clip-2'));
    const kept = retainTimelineRanges(repeated, [{ startMs: 200, endMs: 800 }]);
    expect(kept.tracks.map(track => track.clips[0]!.effects.panel?.row)).toEqual([1, 2, 3]);
  });

  it('explains settings a row replaces, and refuses the whole batch', () => {
    const before = stacked();
    for (const [operation, reason] of [
      [{ action: 'clip.effects', clipId: 'clip-2', effects: { positionX: 40 } }, 'Use clip.panel with focusX'],
      [{ action: 'clip.panel', clipId: 'clip-2', row: 9 }, 'row 1 (top) to rows'],
      [{ action: 'clip.panel', clipId: 'clip-2', remove: true, zoom: 2 }, 'remove: true on its own'],
      [{ action: 'clip.add', id: 'late', assetId: 'tall', trackId: 'row-2', startMs: 1000, sourceStartMs: 1500, sourceEndMs: 2500 }, 'violate media']
    ] as const) {
      const result = applyEditorOperations(before, [{ action: 'clip.panel', clipId: 'clip-1', zoom: 2 }, operation], assets);
      expect(result.success).toBe(false);
      expect(!result.success && result.error).toContain(reason);
      expect(panelOf(before, 'clip-1')?.zoom).toBe(1);
    }
  });

  it('exports upright by default and leaves projects without rows alone', () => {
    expect(outputFrameFor({ timeline: stacked(), assets })).toEqual({ width: 1080, height: 1920 });
    const plain = edit(stacked(['wide', 'tall']), [{ action: 'clip.panel', clipId: 'clip-1', remove: true }, { action: 'clip.panel', clipId: 'clip-2', remove: true }]);
    expect(outputFrameFor({ timeline: plain, assets })).toEqual({ width: 320, height: 180 });
    expect(JSON.stringify(plain)).not.toContain('panel');
    const args = compileFfmpegTimeline({ timeline: plain, assetPaths: new Map([['wide', 'a'], ['tall', 'b']]), outputPath: 'o', width: 320, height: 180, frameRate: 30 }).args.join(' ');
    expect(args).toContain("scale=w='iw*1':h='ih*1',format=rgba,rotate=0:fillcolor=black@0");
    expect(args).not.toContain('crop=');
  });

  it('fits only clips outside a row, and an output shape chosen by the user wins', () => {
    const before = stacked();
    const refused = applyEditorOperations(before, [{ action: 'clip.fit', clipId: 'clip-2', mode: 'cover' }], assets);
    expect(!refused.success && refused.error).toContain('Use clip.panel with focusX');
    const mixed = edit(before, [{ action: 'clip.panel', clipId: 'clip-3', remove: true }, { action: 'clip.fit', mode: 'cover' }]);
    expect(mixed.tracks[2]!.clips[0]!.effects.scale).toBeGreaterThan(1);
    expect(mixed.tracks.slice(0, 2)).toEqual(before.tracks.slice(0, 2));
    expect(outputFrameFor({ timeline: edit(before, [{ action: 'output.set', shape: 'square' }]), assets })).toEqual({ width: 1080, height: 1080 });
  });

  it('saves and reopens with the same rows', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-panel-store-'));
    try {
      const projects = new ProjectStore(directory);
      const project = await projects.create({ name: 'Rows' });
      const timeline = edit(project.timeline, [{ action: 'track.add', id: 'row-1', kind: 'video', name: 'Row 1' }]);
      await projects.saveTimeline(project.id, timeline);
      const file = join(directory, project.id, 'project.json');
      const stored = JSON.parse(await readFile(file, 'utf8'));
      stored.assets = assets; stored.timeline = stacked();
      await import('node:fs/promises').then(fs => fs.writeFile(file, JSON.stringify(stored)));
      const reopened = await new ProjectStore(directory).open(project.id);
      expect(reopened?.timeline).toEqual(stacked());
      const saved = await projects.saveTimeline(project.id, edit(reopened!.timeline, [{ action: 'clip.panel', clipId: 'clip-2', focusX: 0.2 }]));
      expect(panelOf((await new ProjectStore(directory).open(project.id))!.timeline, 'clip-2')?.focusX).toBe(0.2);
      expect(saved.assets).toEqual(assets);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});

describe('exported rows', () => {
  let root = '', ffmpeg = '';
  const paths = new Map<string, string>();
  beforeAll(async () => {
    const found = await discoverFfmpeg();
    if (found.kind === 'unavailable') throw new Error(found.reason);
    ffmpeg = found.executablePath;
    root = await mkdtemp(join(tmpdir(), 'openscene-panel-export-'));
    // Left third dark, right third bright, so a horizontal reframe is measurable. Only `wide` has sound we want.
    const colours: Record<string, readonly [string, string, string]> = { wide: ['0x400000', '0xc00000', '0xff8080'], tall: ['0x004000', '0x00c000', '0x80ff80'], square: ['0x000040', '0x0000c0', '0x8080ff'] };
    await Promise.all(assets.map(async item => {
      const { width, height } = item.metadata!;
      const third = Math.floor(width! / 3), [left, middle, right] = colours[item.id]!;
      const path = join(root, `${item.id}.mp4`);
      paths.set(item.id, path);
      await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${middle}:s=${width}x${height}:r=30:d=2`,
        '-f', 'lavfi', '-i', `sine=frequency=${item.id === 'wide' ? 440 : 1760}:duration=2`,
        '-vf', `drawbox=x=0:y=0:w=${third}:h=ih:color=${left}:t=fill,drawbox=x=${width! - third}:y=0:w=${third}:h=ih:color=${right}:t=fill`,
        '-c:v', 'libx264', '-crf', '10', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path]);
    }));
  }, 30_000);
  afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  async function render(timeline: TimelineDocument, name: string): Promise<{ frame: Buffer; path: string }> {
    const path = join(root, name);
    await run(ffmpeg, [...compileFfmpegTimeline({ timeline, assetPaths: paths, audibleAssetIds: new Set(paths.keys()), outputPath: path, width: 270, height: 480, frameRate: 30 }).args]);
    const { stdout } = await run(ffmpeg, ['-v', 'error', '-i', path, '-vf', "select='eq(n,15)'", '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { encoding: 'buffer', maxBuffer: 1e7 });
    return { frame: stdout as unknown as Buffer, path };
  }
  const pixel = (frame: Buffer, x: number, y: number) => [...frame.subarray((y * 270 + x) * 3, (y * 270 + x) * 3 + 3)];
  const near = (actual: readonly number[], expected: readonly number[]) => actual.forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThan(28));

  it('dissolves between two clips of one row without touching the others', async () => {
    const plain = stacked();
    const crossed = edit(plain, [
      { action: 'clip.delete', clipId: 'clip-2' },
      { action: 'clip.add', id: 'first', assetId: 'tall', trackId: 'row-2', startMs: 0, sourceStartMs: 500, sourceEndMs: 1000 },
      { action: 'clip.add', id: 'second', assetId: 'square', trackId: 'row-2', startMs: 500, sourceStartMs: 500, sourceEndMs: 1000 },
      { action: 'clip.panel', clipId: 'first', row: 2, rows: 3 }, { action: 'clip.panel', clipId: 'second', row: 2, rows: 3 },
      { action: 'transition.set', atMs: 500, type: 'crossfade', durationMs: 400 }
    ]);
    const { frame } = await render(crossed, 'crossed.mp4');
    near(pixel(frame, 135, 80), [192, 0, 0]);
    near(pixel(frame, 135, 400), [0, 0, 192]);
    const [red, green, blue] = pixel(frame, 135, 240);
    expect(red).toBeLessThan(40);
    expect(green).toBeGreaterThan(50);
    expect(blue).toBeGreaterThan(50);
  }, 30_000);

  it('fills each row, keeps the others still when one is reframed, and plays only the chosen sound', async () => {
    const before = await render(stacked(), 'before.mp4');
    near(pixel(before.frame, 135, 80), [192, 0, 0]);
    near(pixel(before.frame, 135, 240), [0, 192, 0]);
    near(pixel(before.frame, 135, 400), [0, 0, 192]);
    for (const [y, above, below] of [[160, 0, 1], [320, 1, 2]] as const) {
      const top = pixel(before.frame, 135, y - 4), bottom = pixel(before.frame, 135, y + 4);
      expect(top.indexOf(Math.max(...top))).toBe(above);
      expect(bottom.indexOf(Math.max(...bottom))).toBe(below);
    }
    // Portrait footage fills a wide row edge to edge, so nothing is black at the sides.
    near(pixel(before.frame, 6, 240), [0, 64, 0]);
    near(pixel(before.frame, 263, 240), [128, 255, 128]);

    const after = await render(edit(stacked(), [{ action: 'clip.panel', clipId: 'clip-2', focusX: 0, zoom: 2 }]), 'after.mp4');
    near(pixel(after.frame, 60, 240), [0, 64, 0]);
    let changedOutside = 0, changedInside = 0;
    for (let y = 0; y < 480; y += 1) for (let x = 0; x < 270; x += 1) {
      const moved = pixel(before.frame, x, y).some((value, index) => Math.abs(value - pixel(after.frame, x, y)[index]!) > 24);
      if (moved && y >= 160 && y < 320) changedInside += 1;
      // One macroblock either side of the edge may carry compression noise.
      if (moved && (y < 152 || y >= 328)) changedOutside += 1;
    }
    expect(changedInside).toBeGreaterThan(5_000);
    expect(changedOutside).toBe(0);

    const loudness = async (filter: string) => Number(/mean_volume: (-?[\d.]+) dB/u.exec((await run(ffmpeg, ['-hide_banner', '-i', before.path, '-af', `${filter},volumedetect`, '-vn', '-f', 'null', '-'])).stderr)![1]);
    const [wanted, silent] = await Promise.all([loudness('bandpass=f=440:w=100'), loudness('bandpass=f=1760:w=100')]);
    expect(wanted - silent).toBeGreaterThan(20);
  }, 30_000);
});
