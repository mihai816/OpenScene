import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keyframedValue } from '../src/shared/clipKeyframes';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);

const wide = { id: 'wide', displayName: 'wide', projectRelativePath: 'assets/wide.mp4', kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 8000, width: 1920, height: 1080 }, createdAt: '', updatedAt: '' } as MediaAsset;
const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], output: { width: 1080, height: 1920 }, tracks: [{ id: 'v', name: 'V', kind: 'video', clips: [
  { id: 'c', assetId: 'wide', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 8000, sourceDurationMs: 8000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] }] };
const apply = (operations: readonly unknown[], from = timeline): TimelineDocument => {
  const result = applyEditorOperations(from, operations, [wide]);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const only = (from: TimelineDocument): PersistedTimelineClip => from.tracks[0]!.clips[0]!;
const refused = (operations: readonly unknown[], from = timeline) => applyEditorOperations(from, operations, [wide]);

describe('fitting around a subject', () => {
  it('centres the point, and stops at the edge of the picture', () => {
    // Covering a 1080×1920 frame draws the source 3413 wide, so 1167 to spare each side.
    expect(only(apply([{ action: 'clip.fit', mode: 'cover', pointX: 0.7 }])).effects).toMatchObject({ positionX: -683, positionY: 0 });
    expect(only(apply([{ action: 'clip.fit', mode: 'cover', pointX: 1, pointY: 0 }])).effects).toMatchObject({ positionX: -1167, positionY: 0 });
    expect(only(apply([{ action: 'clip.fit', mode: 'cover' }])).effects).toMatchObject({ positionX: 0, positionY: 0 });
    expect(only(apply([{ action: 'clip.fit', mode: 'contain', pointX: 0.2 }])).effects).toMatchObject({ positionX: 0, positionY: 0 });
  });
  it('follows a moving subject, and a new point replaces the path', () => {
    const followed = apply([{ action: 'clip.fit', clipId: 'c', mode: 'cover', path: [{ atMs: 0, pointX: 0.3 }, { atMs: 4000, pointX: 0.7 }] }]);
    expect(keyframedValue(only(followed), 'positionX', 0)).toBe(683);
    expect(keyframedValue(only(followed), 'positionX', 2000)).toBeCloseTo(0);
    expect(keyframedValue(only(followed), 'positionX', 8000)).toBe(-683);
    expect(only(apply([{ action: 'clip.fit', clipId: 'c', mode: 'cover', pointX: 0.5 }], followed)).keyframes).toEqual([]);
  });
  it('refuses points and paths that make no sense', () => {
    expect(refused([{ action: 'clip.fit', mode: 'cover', pointX: 70 }])).toMatchObject({ success: false, issue: { code: 'invalid_field', path: 'operations[0].pointX' } });
    for (const extra of [{ path: [{ atMs: 0 }] }, { path: [{ atMs: 2000 }, { atMs: 1000 }] }, { path: [{ atMs: 0 }, { atMs: 9000 }] }, { path: [{ atMs: 0, x: 1 }, { atMs: 10 }] }]) {
      expect(refused([{ action: 'clip.fit', clipId: 'c', mode: 'cover', ...extra }]).success).toBe(false);
    }
    expect(refused([{ action: 'clip.fit', mode: 'cover', path: [{ atMs: 0 }, { atMs: 10 }] }]).success).toBe(false);
  });
});

describe('punching in', () => {
  const fitted = apply([{ action: 'clip.fit', mode: 'cover', pointX: 0.7 }]);
  const at = (from: TimelineDocument, time: number) => (['scale', 'positionX', 'positionY'] as const).map((property) => keyframedValue(only(from), property, time));
  it('jumps closer and comes back to the framing it left', () => {
    const punched = apply([{ action: 'clip.punch', clipId: 'c', atMs: 2000, endMs: 4000, zoom: 1.5, pointX: 0.7, pointY: 0.3 }], fitted);
    const wideShot = at(fitted, 0);
    expect(at(punched, 0)).toEqual(wideShot);
    expect(at(punched, 1999)).toEqual(wideShot);
    expect(at(punched, 2000)[0]).toBeCloseTo(wideShot[0]! * 1.5);
    expect(at(punched, 3999)).toEqual(at(punched, 2000));
    expect(at(punched, 4000)).toEqual(wideShot);
    expect(at(punched, 2000)[2]).toBeGreaterThan(0);
  });
  it('keeps the centre it had when no point is given, and can be repeated and ramped', () => {
    const twice = apply([{ action: 'clip.punch', clipId: 'c', atMs: 1000, endMs: 2000, zoom: 1.2 }, { action: 'clip.punch', clipId: 'c', atMs: 5000, zoom: 1.4, rampMs: 300 }], fitted);
    expect(at(twice, 1000)[1]! / at(fitted, 0)[1]!).toBeCloseTo(1.2, 2);
    expect(at(twice, 3000)).toEqual(at(fitted, 0));
    expect(at(twice, 5000)).toEqual(at(fitted, 0));
    expect(at(twice, 5300)[0]).toBeCloseTo(at(fitted, 0)[0]! * 1.4);
    expect(at(twice, 8000)).toEqual(at(twice, 5300));
  });
  it('refuses overlaps, ramps that do not fit and zooms out of range', () => {
    const punched = apply([{ action: 'clip.punch', clipId: 'c', atMs: 2000, endMs: 4000, zoom: 1.5 }], fitted);
    for (const [operation, from] of [
      [{ atMs: 3000, endMs: 5000, zoom: 1.2 }, punched], [{ atMs: 1000, endMs: 5000, zoom: 1.2 }, punched], [{ atMs: 0, endMs: 600, zoom: 1.2, rampMs: 300 }, fitted],
      [{ atMs: 0, zoom: 9 }, fitted], [{ atMs: 0, zoom: 1 }, fitted], [{ atMs: 9000, zoom: 1.2 }, fitted]
    ] as const) expect(refused([{ action: 'clip.punch', clipId: 'c', ...operation }], from).success).toBe(false);
  });
});

describe.skipIf(!available)('in the exported picture', () => {
  let directory = '';
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-framing-'));
    // A green square centred at 75% across and 25% down.
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=1920x1080:r=30:d=8,drawbox=x=1390:y=220:w=100:h=100:color=lime:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', join(directory, 'wide.mp4')]);
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });
  /** The middle pixel of the finished frame, as [r, g, b]. */
  async function middle(from: TimelineDocument, atMs: number): Promise<readonly number[]> {
    const outputPath = join(directory, `frame-${Math.random().toString(36).slice(2)}.jpg`), raw = `${outputPath}.rgb`;
    await run(ffmpeg, [...compileFfmpegTimeline({ timeline: from, assetPaths: new Map([['wide', join(directory, 'wide.mp4')]]), outputPath, width: 1080, height: 1920, frameRate: 30, frameAtMs: atMs }).args]);
    await run(ffmpeg, ['-v', 'error', '-i', outputPath, '-vf', 'crop=2:2', '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
    return [...(await readFile(raw)).subarray(0, 3)];
  }
  it('puts the subject in the middle of a crop and of a punch-in', async () => {
    const cropped = apply([{ action: 'clip.fit', mode: 'cover', pointX: 0.75, pointY: 0.25 }]);
    const punched = apply([{ action: 'clip.punch', clipId: 'c', atMs: 2000, endMs: 4000, zoom: 2, pointX: 0.75, pointY: 0.25 }], cropped);
    const [before, during, after] = await Promise.all([middle(punched, 1000), middle(punched, 3000), middle(punched, 5000)]);
    // Filling the height leaves nothing to move up or down until the picture is enlarged.
    expect(before![0]).toBeGreaterThan(200);
    expect(during![1]).toBeGreaterThan(200); expect(during![0]).toBeLessThan(60);
    expect(after![0]).toBeGreaterThan(200);
  }, 60_000);
});
