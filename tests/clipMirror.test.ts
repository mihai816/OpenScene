import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCast } from '../src/features/reels/main/templateReelService';
import { effectCssTransform, panelPictureStyle } from '../src/renderer/src/editor/clipEffectControls';
import { picturePointAt } from '../src/shared/clipFraming';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type TimelineDocument } from '../src/shared/timelineTypes';

const frame = { width: 180, height: 320 }, source = { width: 640, height: 320 };
const assets = [{ id: 'gym', kind: 'video', metadata: { durationMs: 1_000, ...source } }] as MediaAsset[];
const start: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, output: frame, transitions: [], tracks: [{ id: 'top', name: 'Video', kind: 'video', clips: [
  { id: 'one', assetId: 'gym', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 1_000, sourceDurationMs: 1_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] }] }] };
const edit = (document: TimelineDocument, ...operations: Record<string, unknown>[]): TimelineDocument => {
  const result = applyEditorOperations(document, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const clip = (document: TimelineDocument) => document.tracks[0]!.clips[0]! as (typeof start)['tracks'][number]['clips'][number] & { readonly keyframes: readonly { readonly property: string; readonly value: number }[] };
const fit = { action: 'clip.fit', clipId: 'one', mode: 'cover', pointX: 0.7, pointY: 0.5 }, mirror = { action: 'clip.mirror', clipId: 'one' };

describe('a mirrored clip', () => {
  it('keeps the same subject in the middle whether it is flipped before or after framing', () => {
    const after = edit(start, fit, mirror), before = edit(start, mirror, fit);
    expect(clip(edit(start, fit)).effects.positionX).toBeLessThan(0);
    expect(clip(after).effects).toMatchObject({ mirrored: true, positionX: -clip(edit(start, fit)).effects.positionX });
    expect(clip(before).effects).toEqual(clip(after).effects);
    // Points always mean the file, so following a subject starts at the right place.
    expect(picturePointAt(clip(after), source, frame, 0, { x: 0.5, y: 0.5 })!.x).toBeCloseTo(0.7, 2);
  });

  it('turns moves around with it, comes back exactly, and is saved', () => {
    const moved = edit(start, fit, { action: 'clip.punch', clipId: 'one', atMs: 200, endMs: 600, zoom: 1.3, pointX: 0.8, pointY: 0.5 }), flipped = edit(moved, mirror);
    const across = (document: TimelineDocument) => clip(document).keyframes.filter(item => item.property === 'positionX').map(item => item.value);
    expect(across(moved).some(value => value !== 0)).toBe(true);
    expect(across(flipped)).toEqual(across(moved).map(value => -value + 0));
    expect(edit(flipped, { ...mirror, mirrored: false })).toEqual(moved);
    expect(edit(flipped, mirror)).toEqual(flipped);
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(flipped)))).toEqual(flipped);
    expect(parseTimelineDocument({ ...flipped, tracks: [{ ...flipped.tracks[0]!, clips: [{ ...clip(flipped), effects: { ...clip(flipped).effects, mirrored: 'yes' } }] }] })).toBeNull();
  });

  it('flips a small picture and a row where they are', () => {
    const small = edit(start, { action: 'clip.effects', clipId: 'one', effects: { scale: 0.1, positionX: 50 } }, mirror);
    expect(clip(small).effects).toMatchObject({ mirrored: true, positionX: 50 });
    const row = edit(start, { action: 'clip.panel', clipId: 'one', row: 1, rows: 2, focusX: 0.2, zoom: 2 }, mirror);
    expect(clip(row).effects.panel!.focusX).toBe(0.2);
    // The row shows more of what lies left of the picture on screen, which is the right of the file.
    expect(clip(edit(row, { action: 'panel.reframe', row: 1, moveX: -0.1 })).effects.panel!.focusX).toBeGreaterThan(0.2);
  });

  it('looks the same in the preview', () => {
    expect(effectCssTransform({ ...DEFAULT_CLIP_EFFECTS, mirrored: true })).toBe('translate(0px, 0px) scale(1) rotate(0deg) scaleX(-1)');
    const panel = { row: 1, rows: 2, focusX: 0.2, focusY: 0.5, zoom: 2 };
    expect(Number.parseFloat(String(panelPictureStyle(panel).left))).toBeCloseTo(-20);
    // (1 - zoom) × (1 - focusX): the box ends as far right of the row as it began left of it.
    expect(panelPictureStyle(panel, true)).toMatchObject({ transform: 'scaleX(-1)', objectPosition: '20% 50%' });
    expect(Number.parseFloat(String(panelPictureStyle(panel, true).left))).toBeCloseTo(-80);
  });

  it('is rendered with left and right swapped', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-mirror-'));
    try {
      const file = join(directory, 'in.mp4');
      let made = 0;
      // Red on the left, blue on the right.
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x320:d=1:r=10', '-f', 'lavfi', '-i', 'color=blue:s=320x320:d=1:r=10', '-filter_complex', '[0][1]hstack', '-pix_fmt', 'yuv420p', file]);
      const sides = async (document: TimelineDocument): Promise<string> => {
        const out = join(directory, `out-${made += 1}.mp4`);
        execFileSync('ffmpeg', [...compileFfmpegTimeline({ timeline: document, assetPaths: new Map([['gym', file]]), stillAssetIds: new Set<string>(), audibleAssetIds: new Set<string>(), ...frame, frameRate: 10, outputPath: out }).args], { stdio: 'ignore' });
        const raw = join(directory, 'out.raw');
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', out, '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
        const pixels = await readFile(raw), at = (x: number): string => { const from = (240 * frame.width + x) * 3; return pixels[from]! > pixels[from + 2]! ? 'red' : 'blue'; };
        return `${at(20)} ${at(160)}`;
      };
      const middle = edit(start, { ...fit, pointX: 0.5 });
      expect(await sides(middle)).toBe('red blue');
      expect(await sides(edit(middle, mirror))).toBe('blue red');
      expect(await sides(edit(start, { action: 'clip.panel', clipId: 'one', row: 1, rows: 1 + 1, focusX: 0.5 }, mirror, { action: 'clip.panel', clipId: 'one', row: 2, rows: 2 }))).toMatch(/^blue red$/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }, 60_000);

  it('is only believed when there are words to show for it', () => {
    const answer = (more: Record<string, unknown>) => parseCast(JSON.stringify({ clips: [{ clip: 1, person: 'A', activity: 'curl', ...more }], hooks: [], caption: '', hashtags: [] }), [{ assetId: 'gym', name: 'gym', durationMs: 1_000, ...source }])!.people.get('gym')!.mirrored;
    expect(answer({ lettering: 'backwards', printed: 'DOWNTOWN FITNESS' })).toBe(true);
    expect(answer({ lettering: 'backwards', printed: '' })).toBeUndefined();
    expect(answer({ lettering: 'normal', printed: 'NIKE' })).toBeUndefined();
  });
});
