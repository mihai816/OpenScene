import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

import { executeRegisteredEditorTool } from '../src/main/mcpToolDispatch';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { effectCssTransform } from '../src/renderer/src/editor/clipEffectControls';
import { exportFrameScope } from '../src/renderer/src/editor/exportFramePreference';
import { fitScale } from '../src/shared/clipFraming';
import { applyEditorOperations, editingCapabilities } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { outputFrameFor } from '../src/shared/outputFrame';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { DEFAULT_CLIP_EFFECTS, type MediaAsset, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const hasFfmpeg = await run('ffmpeg', ['-version']).then(() => true, () => false);

function asset(id: string, width?: number, height?: number): MediaAsset {
  return {
    id, displayName: id, projectRelativePath: `media/${id}.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1,
    metadata: { durationMs: 200, ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) },
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
  };
}

const ASSETS = [asset('wide', 1_920, 1_080), asset('tall', 1_080, 1_920), asset('small', 1_280, 720)];
const base = createInitialTimeline();
const videoTrackId = base.tracks.find((track) => track.kind === 'video')!.id;
const add = (id: string, index: number) => ({ action: 'clip.add', id: `clip-${id}`, assetId: id, trackId: videoTrackId, startMs: index * 200 });
const addAll = ASSETS.map(({ id }, index) => add(id, index));

function edit(operations: readonly unknown[], timeline: TimelineDocument = base, assets = ASSETS): TimelineDocument {
  const result = applyEditorOperations(timeline, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
}
const scales = (timeline: TimelineDocument) => timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.effects.scale));

describe('fitting mixed sources into one frame', () => {
  it('sets the frame, places clips and fills it in one batch', () => {
    const timeline = edit([{ action: 'output.set', shape: 'portrait' }, ...addAll, { action: 'clip.fit', mode: 'cover' }]);
    expect(timeline.output).toEqual({ width: 1_080, height: 1_920 });
    expect(scales(timeline)).toEqual([1.777778, 1, 2.666667]);
    expect(scales(edit([{ action: 'clip.fit', mode: 'contain' }], timeline))).toEqual([0.5625, 1, 0.84375]);
  });

  it('fits one clip, recentres it and leaves its other effects and neighbours alone', () => {
    const before = edit([...addAll, { action: 'clip.effects', clipId: 'clip-small', effects: { positionX: 90, opacity: 0.5 } }]);
    const [wide, , small] = edit([{ action: 'clip.fit', clipId: 'clip-small', mode: 'cover' }], before).tracks.flatMap((track) => track.clips);
    // With no project frame, the leading 1920×1080 clip decides.
    expect(small!.effects).toMatchObject({ scale: 1.5, positionX: 0, positionY: 0, opacity: 0.5 });
    expect(wide!.effects).toEqual(DEFAULT_CLIP_EFFECTS);
  });

  it.each([
    [[{ action: 'output.set', shape: 'wide' }], 'Choose a shape'],
    [[{ action: 'output.set', shape: 'constructor' }], 'Choose a shape'],
    [[{ action: 'output.set', shape: 'square', width: 100, height: 100 }], 'not both'],
    [[{ action: 'output.set', width: 1_081, height: 1_920 }], 'even width and height'],
    [[{ action: 'output.set' }], 'even width and height'],
    [[{ action: 'clip.fit', mode: 'cover' }], 'Add a video clip'],
    [[...addAll, { action: 'clip.fit', mode: 'stretch' }], 'contain'],
    [[add('unmeasured', 0), { action: 'clip.fit', mode: 'cover' }], 'source size is unknown'],
    [[add('tiny', 0), { action: 'output.set', shape: 'portrait' }, { action: 'clip.fit', mode: 'cover' }], 'too small']
  ])('refuses %j without changing anything', (operations, message) => {
    const result = applyEditorOperations(base, operations, [...ASSETS, asset('unmeasured'), asset('tiny', 64, 36)]);
    expect(result).toMatchObject({ success: false, error: expect.stringContaining(message) });
  });

  it('advertises both operations to the agent', () => {
    expect(editingCapabilities().operations).toMatchObject({ 'output.set': ['shape', 'width', 'height'], 'clip.fit': ['clipId', 'mode', 'pointX', 'pointY', 'path'] });
  });
});

describe('the project frame', () => {
  it('stays put when clips are reordered, and follows the leading clip again on request', () => {
    const fixed = edit([...addAll, { action: 'output.set', width: 1_080, height: 1_350 }]);
    const reordered = edit([{ action: 'clip.delete', clipId: 'clip-wide' }], fixed);
    expect(outputFrameFor({ timeline: reordered, assets: ASSETS })).toEqual({ width: 1_080, height: 1_350 });
    const released = edit([{ action: 'output.set', shape: 'source' }], reordered);
    expect('output' in released).toBe(false);
    expect(outputFrameFor({ timeline: released, assets: ASSETS })).toEqual({ width: 1_080, height: 1_920 });
  });

  it('survives saving and highlight cuts, and leaves older projects without the key', () => {
    const timeline = edit([...addAll, { action: 'output.set', shape: 'square' }]);
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(timeline)))).toEqual(timeline);
    expect(retainTimelineRanges(timeline, [{ startMs: 0, endMs: 100 }]).output).toEqual({ width: 1_080, height: 1_080 });
    expect('output' in parseTimelineDocument(edit(addAll))!).toBe(false);
    for (const output of [null, {}, { width: 1_081, height: 1_080 }, { width: 1_080, height: 1_080, path: 'x' }]) {
      expect(parseTimelineDocument({ ...timeline, output })).toBeNull();
    }
  });

  it('is not hidden by an export choice made before it was set', () => {
    const project = { id: 'p', timeline: base };
    expect(exportFrameScope({ ...project, editVersion: { kind: 'shorts', rootProjectId: 'p', number: 1 } })).toEqual({ key: 'p', fallback: 'portrait' });
    expect(exportFrameScope({ ...project, timeline: edit([{ action: 'output.set', shape: 'square' }]) })).toEqual({ key: 'p@1080x1080', fallback: 'source' });
  });

  it('is reported to the agent with source dimensions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openscene-framing-'));
    try {
      const store = new ProjectStore(dir), server = new OpenVideoMcpServer();
      server.setServices(store);
      const project = await store.create({ name: 'Mixed' });
      const read = () => executeRegisteredEditorTool(server, 'getProjectTimeline', { projectId: project.id });
      expect(await read()).toMatchObject({ value: { project: { output: { width: 1_920, height: 1_080, setBy: 'leading-clip' } } } });
      await executeRegisteredEditorTool(server, 'editProject', { projectId: project.id, operations: [{ action: 'output.set', shape: 'portrait' }] });
      expect(await read()).toMatchObject({ value: { project: { output: { width: 1_080, height: 1_920, setBy: 'project' } } } });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('the preview draws a fitted clip as the export does', () => {
  const output = { width: 1_080, height: 1_920 };
  const preview = (width: number, height: number, scale: number) =>
    Number(/scale\(([\d.]+)\)/.exec(effectCssTransform({ ...DEFAULT_CLIP_EFFECTS, scale }, { source: { width, height }, output, paneWidth: 270 }))![1]);

  it.each([[1_920, 1_080], [1_080, 1_920], [3_840, 2_160], [1_280, 720]])('for a %i×%i source', (width, height) => {
    expect(preview(width, height, fitScale({ width, height }, output, 'contain')!)).toBeCloseTo(1, 5);
    // The pane already shows the source contained; filling is what remains.
    const contained = Math.min(output.width / width, output.height / height);
    expect(contained * preview(width, height, fitScale({ width, height }, output, 'cover')!) * width).toBeGreaterThanOrEqual(output.width - 0.01);
    expect(contained * preview(width, height, fitScale({ width, height }, output, 'cover')!) * height).toBeGreaterThanOrEqual(output.height - 0.01);
  });

  it('brings positions from output pixels to pane pixels', () => {
    expect(effectCssTransform({ ...DEFAULT_CLIP_EFFECTS, positionX: 400, positionY: -200 }, { source: output, output, paneWidth: 270 }))
      .toBe('translate(100px, -50px) scale(1) rotate(0deg)');
  });
});

describe.skipIf(!hasFfmpeg)('rendered pixels', () => {
  let dir = '';
  afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });

  it('fills the frame to every edge with cover, and shows black bars with contain', async () => {
    dir = await mkdtemp(join(tmpdir(), 'openscene-framing-pixels-'));
    const colours = { wide: 'red', tall: 'lime', small: 'blue' } as const;
    const assetPaths = new Map(ASSETS.map(({ id }) => [id, join(dir, `${id}.mp4`)]));
    await Promise.all(ASSETS.map(({ id, metadata }) => run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      `color=${colours[id as keyof typeof colours]}:s=${metadata!.width}x${metadata!.height}:r=10:d=0.2`, '-pix_fmt', 'yuv420p', assetPaths.get(id)!])));

    const frames = async (mode: 'contain' | 'cover') => {
      const timeline = edit([{ action: 'output.set', shape: 'portrait' }, ...addAll, { action: 'clip.fit', mode }]);
      const outputPath = join(dir, `${mode}.mp4`);
      const { width, height } = outputFrameFor({ timeline, assets: ASSETS });
      await run('ffmpeg', [...compileFfmpegTimeline({ timeline, assetPaths, outputPath, width, height, frameRate: 10 }).args]);
      const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', outputPath, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
      const size = width * height * 3;
      expect(stdout.length).toBe(size * 6);
      const channel = (frame: number, x: number, y: number): string => {
        const at = frame * size + (y * width + x) * 3;
        const rgb = [stdout[at]!, stdout[at + 1]!, stdout[at + 2]!];
        return Math.max(...rgb) < 40 ? 'black' : ['red', 'lime', 'blue'][rgb.indexOf(Math.max(...rgb))]!;
      };
      return [0, 2, 4].map((frame) => ({
        centre: channel(frame, 540, 960),
        edges: [[0, 960], [1_079, 960], [540, 0], [540, 1_919]].map(([x, y]) => channel(frame, x!, y!))
      }));
    };

    const [cover, contain] = await Promise.all([frames('cover'), frames('contain')]);
    expect(cover).toEqual(['red', 'lime', 'blue'].map((colour) => ({ centre: colour, edges: [colour, colour, colour, colour] })));
    expect(contain).toEqual([
      { centre: 'red', edges: ['red', 'red', 'black', 'black'] },
      { centre: 'lime', edges: ['lime', 'lime', 'lime', 'lime'] },
      { centre: 'blue', edges: ['blue', 'blue', 'black', 'black'] }
    ]);
  }, 60_000);
});
