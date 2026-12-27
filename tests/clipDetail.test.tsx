import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { ClipDetailFilter } from '../src/renderer/src/editor/ClipDetailFilter';
import { clipDetailPreview, effectCssFilter } from '../src/renderer/src/editor/clipEffectControls';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { clipEffectsEqual } from '../src/shared/timelineEffects';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type ClipEffects, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const SIZE = { width: 320, height: 240 };

const timeline = (effects: Partial<ClipEffects>, over: Partial<PersistedTimelineClip> = {}): TimelineDocument => ({
  schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [],
  tracks: [{ id: 'v', name: 'Video', kind: 'video', clips: [{ id: 'clip', assetId: 'asset', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 500, sourceDurationMs: 500, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [], ...over }] }]
});
const compile = (document: TimelineDocument, path = '/tmp/a.mp4', outputPath = '/tmp/out.mp4', source = SIZE, frame = SIZE) => compileFfmpegTimeline({
  timeline: document, assetPaths: new Map([['asset', path]]), assetSizes: new Map([['asset', source]]), outputPath, ...frame, frameRate: 24
}).args;
const graph = (...args: Parameters<typeof compile>): string => { const list = compile(...args); return list[list.indexOf('-filter_complex') + 1]!; };
const blurOf = (text: string): number => Number(/gblur=sigma=([\d.]+)/.exec(text)?.[1]);

describe('definition and sharpness on a clip', () => {
  it('are saved within their range and refused outside it', () => {
    const saved = (effects: Partial<ClipEffects>) => parseTimelineDocument(JSON.parse(JSON.stringify(timeline(effects))));
    expect(saved({ definition: 0.6, sharpness: 0.3 })?.tracks[0]?.clips[0]?.effects).toMatchObject({ definition: 0.6, sharpness: 0.3 });
    expect(saved({ definition: 1.1 })).toBeNull();
    expect(saved({ sharpness: -0.1 })).toBeNull();
    expect(JSON.stringify(saved({}))).not.toContain('definition');
    expect(clipEffectsEqual(DEFAULT_CLIP_EFFECTS, { ...DEFAULT_CLIP_EFFECTS, definition: 0 })).toBe(true);
    expect(clipEffectsEqual(DEFAULT_CLIP_EFFECTS, { ...DEFAULT_CLIP_EFFECTS, definition: 0.1 })).toBe(false);
  });

  it('can be set by the agent, as a look or by hand', () => {
    const effectsAfter = (operation: Record<string, unknown>) => {
      const result = applyEditorOperations(timeline({}), [operation], { assets: [] } as never);
      if (!result.success) throw new Error(result.error);
      return result.timeline.tracks[0]!.clips[0]!.effects;
    };
    expect(effectsAfter({ action: 'clip.look', clipId: 'clip', preset: 'muscle-pop' })).toMatchObject({ definition: 0.5, sharpness: 0.25 });
    expect(effectsAfter({ action: 'clip.effects', clipId: 'clip', effects: { definition: 0.8 } })).toMatchObject({ definition: 0.8 });
  });

  it('cost nothing when they are off', () => {
    expect(graph(timeline({ definition: 0, sharpness: 0 }))).toBe(graph(timeline({})));
    expect(graph(timeline({}))).not.toContain('mix=');
  });

  it('use the same share of the picture at any size', () => {
    const large = { width: 1280, height: 960 };
    const whole = blurOf(graph(timeline({ definition: 1 })));
    expect(whole).toBeCloseTo(6);
    // A source four times larger, drawn at a quarter, is the same picture in the frame.
    expect(blurOf(graph(timeline({ definition: 1, scale: 0.25 }), undefined, undefined, large))).toBeCloseTo(whole);
    // An animated scale is applied last, so the picture is still at its own size here.
    const zoom = timeline({ definition: 1, scale: 0.25 }, { keyframes: [{ property: 'scale', timelineTimeMs: 0, value: 0.25, interpolation: 'linear' }, { property: 'scale', timelineTimeMs: 400, value: 0.5, interpolation: 'linear' }] });
    // A blur this wide is done on a quarter-size copy, where the same share is a quarter of the size.
    const zoomed = graph(zoom, undefined, undefined, large);
    expect(blurOf(zoomed) * 4).toBeCloseTo(whole * 4);
    expect(zoomed).toContain('scale=1280:960:flags=bicubic');
    // A row of a stacked layout is filled, not fitted.
    expect(blurOf(graph(timeline({ definition: 1, panel: { row: 1, rows: 2, focusX: 0.5, focusY: 0.5, zoom: 2 } }), undefined, undefined, large))).toBeCloseTo(whole * 2);
  });

  it('are drawn in the preview at the size of its pane', () => {
    const effects = { ...DEFAULT_CLIP_EFFECTS, definition: 1, contrast: 1.2 };
    const geometry = { source: { width: 1280, height: 960 }, output: SIZE, paneWidth: 160 };
    const detail = clipDetailPreview(effects, geometry)!;
    expect(detail.layers).toEqual([{ sigma: 3, gain: 1.2 }]);
    expect(effectCssFilter(effects, geometry)).toMatch(new RegExp(`^url\\(#${detail.id}\\) brightness\\(`));
    expect(detail.id).toMatch(/^[\w-]+$/);
    expect(renderToStaticMarkup(createElement(ClipDetailFilter, { detail }))).toContain(`id="${detail.id}"`);
    // Nothing is measured until the pane is on screen.
    expect(clipDetailPreview(effects, { ...geometry, paneWidth: 0 })).toBeNull();
  });
});

describe('the exported picture', () => {
  let ffmpeg = '', directory = '';
  beforeAll(async () => {
    const found = await discoverFfmpeg();
    if (found.kind === 'unavailable') throw new Error(found.reason);
    ffmpeg = found.executablePath;
    directory = await mkdtemp(join(tmpdir(), 'openscene-detail-'));
    // A skin tone with soft shading across it, the way light falls over a muscle, and flat ground on the right.
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=c=0xb07a5e:s=${SIZE.width}x${SIZE.height}:r=24:d=0.5,format=gbrp,geq=r='r(X,Y)+if(lt(X,200),14*sin(X/6),0)':g='g(X,Y)+if(lt(X,200),14*sin(X/6),0)':b='b(X,Y)+if(lt(X,200),14*sin(X/6),0)'`, '-c:v', 'libx264rgb', '-qp', '0', join(directory, 'skin.mkv')]);
  }, 60_000);
  afterAll(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

  const pixels = async (name: string, effects: Partial<ClipEffects>): Promise<Buffer> => {
    const output = join(directory, `${name}.mp4`);
    await run(ffmpeg, [...compile(timeline(effects), join(directory, 'skin.mkv'), output)]);
    return (await run(ffmpeg, ['-v', 'error', '-ss', '0.2', '-i', output, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer', maxBuffer: 5_000_000 })).stdout;
  };
  const at = (image: Buffer, x: number, channel: number): number => image[(120 * SIZE.width + x) * 3 + channel]!;
  const swing = (image: Buffer): number => { const row = Array.from({ length: 120 }, (_, x) => at(image, x + 40, 1)); return Math.max(...row) - Math.min(...row); };

  it('has deeper shading where there is shape, and the same flat ground and skin colour', async () => {
    const [plain, defined, turned] = await Promise.all([pixels('plain', {}), pixels('defined', { definition: 0.8 }), pixels('turned', { definition: 0.8, saturation: 0.9, rotation: 45, scale: 0.5 })]);
    expect(swing(defined)).toBeGreaterThan(swing(plain) * 1.35);
    for (const channel of [0, 1, 2]) expect(Math.abs(at(defined, 285, channel) - at(plain, 285, channel))).toBeLessThanOrEqual(3);
    // Red over blue is what makes it skin: a grade on each channel by itself would spread them apart.
    const warmth = (image: Buffer): number => { let sum = 0; for (let x = 40; x < 160; x += 1) sum += at(image, x, 0) - at(image, x, 2); return sum / 120; };
    expect(Math.abs(warmth(defined) - warmth(plain))).toBeLessThan(4);
    // The corners a turned clip leaves stay see-through, so the black base shows.
    expect(turned[0]! + turned[1]! + turned[2]!).toBeLessThan(12);
  }, 60_000);
});
