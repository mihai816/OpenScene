import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { buildProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { agentFocusRefusal, agentFocusResultViolation } from '../src/shared/agentEditFocus';
import { clipDurationMs, clipSpeed, clipTimelineEndMs } from '../src/shared/timelineClipGeometry';
import { keyframedValue } from '../src/shared/clipKeyframes';
import { reviewPacing } from '../src/shared/editReview';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);

const asset = (id: string, kind: 'video' | 'image' = 'video'): MediaAsset => ({ id, displayName: id, projectRelativePath: `assets/${id}/original.mp4`, kind, mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 6000, width: 160, height: 90 }, createdAt: '', updatedAt: '' } as MediaAsset);
const assets = [asset('a'), asset('b'), asset('sticker', 'image')];
const clip = (id: string, assetId: string, startMs: number, extra: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: startMs, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 6000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [], ...extra });
const edit = (...clips: PersistedTimelineClip[]): TimelineDocument => ({ schemaVersion: TIMELINE_SCHEMA_VERSION, output: { width: 160, height: 90 }, tracks: [{ id: 'v', name: 'V', kind: 'video', clips }],
  transitions: clips.length > 1 ? [{ fromClipId: clips[0]!.id, toClipId: clips[1]!.id, type: 'crossfade', durationMs: 200 }] : [] });
const apply = (from: TimelineDocument, operations: readonly unknown[]): TimelineDocument => {
  const result = applyEditorOperations(from, operations, assets);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const slow = { action: 'clip.ramp', clipId: 'one', id: 'slow', atMs: 1000, endMs: 3000, speed: 0.5, rampMs: 400 };

describe('speed ramps', () => {
  it('retimes a whole clip in one piece from its id and speed, keeping later clips and transitions against it', () => {
    const before = edit(clip('one', 'a', 0), clip('two', 'b', 4000), clip('three', 'a', 8000));
    for (const [speed, starts] of [[0.5, [0, 8000, 12000]], [2, [0, 2000, 6000]]] as const) {
      const after = apply(before, [{ action: 'clip.ramp', clipId: 'one', speed }]);
      expect(after.tracks[0]!.clips.map(part => [part.id, part.timelineStartMs])).toEqual([['one', starts[0]], ['two', starts[1]], ['three', starts[2]]]);
      expect(clipSpeed(after.tracks[0]!.clips[0]!)).toBe(speed);
      expect(after.transitions).toEqual(before.transitions);
      expect(agentFocusResultViolation(before, after, 'speed')).toBeNull();
    }
    expect(applyEditorOperations(before, [{ action: 'clip.ramp', clipId: 'one', speed: 2, atMs: 1000 }], assets)).toMatchObject({ success: false });
  });

  it('plays all of the footage once, easing in and out, with nothing between the parts', () => {
    const clips = apply(edit(clip('one', 'a', 0)), [slow]).tracks[0]!.clips;
    const speeds = clips.map(clipSpeed);
    expect(speeds[0]).toBe(1); expect(speeds.at(-1)).toBe(1); expect(Math.min(...speeds)).toBe(0.5);
    const lowest = speeds.indexOf(0.5);
    expect(speeds.slice(0, lowest + 1)).toEqual([...speeds.slice(0, lowest + 1)].sort((a, b) => b - a));
    expect(clips[0]!.sourceStartMs).toBe(0); expect(clips.at(-1)!.sourceEndMs).toBe(4000);
    clips.slice(1).forEach((part, index) => {
      expect(part.timelineStartMs).toBe(clipTimelineEndMs(clips[index]!));
      expect(part.sourceStartMs).toBeCloseTo(clips[index]!.sourceEndMs, 6);
    });
  });
  it('keeps the next clip and its transition attached, and survives saving', () => {
    const ramped = apply(edit(clip('one', 'a', 0), clip('two', 'b', 4000)), [slow]), clips = ramped.tracks[0]!.clips;
    expect(clips.at(-1)!.id).toBe('two');
    expect(clips.at(-1)!.timelineStartMs).toBe(clipTimelineEndMs(clips.at(-2)!));
    expect(ramped.transitions).toMatchObject([{ fromClipId: clips.at(-2)!.id, toClipId: 'two' }]);
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(ramped)))).not.toBeNull();
    expect(reviewPacing({ ...edit(...clips.slice(0, -1)), transitions: [] }).shotCount).toBe(1);
  });
  it('moves keyframes with the footage, and fades only at the outer ends', () => {
    const key = { property: 'scale', interpolation: 'linear' } as const;
    const source = clip('one', 'a', 0, { effects: { ...DEFAULT_CLIP_EFFECTS, fadeInMs: 200, fadeOutMs: 300 }, keyframes: [{ ...key, timelineTimeMs: 0, value: 1 }, { ...key, timelineTimeMs: 4000, value: 2 }] });
    const clips = apply(edit(source), [slow]).tracks[0]!.clips;
    for (const part of clips) expect(keyframedValue(part, 'scale', clipTimelineEndMs(part))).toBeCloseTo(1 + part.sourceEndMs / 4000, 5);
    expect(clips.map((part) => [part.effects.fadeInMs ?? 0, part.effects.fadeOutMs ?? 0]).filter(([fadeIn, fadeOut]) => fadeIn! + fadeOut! > 0)).toEqual([[200, 0], [0, 300]]);
  });
  it('is allowed under the speed focus, which still refuses a new order', () => {
    const before = edit(clip('one', 'a', 0), clip('two', 'b', 4000)), after = apply(before, [slow]);
    expect(agentFocusRefusal('speed', 'createProjectEdit', { projectId: 'p', operations: [slow] })).toBeNull();
    expect(agentFocusRefusal('speed', 'freezeProjectFrame', {})).toBeNull();
    expect(agentFocusResultViolation(before, after, 'speed')).toBeNull();
    expect(agentFocusResultViolation(before, { ...before, tracks: before.tracks.map((track) => ({ ...track, clips: [...track.clips].reverse() })) }, 'speed')).not.toBeNull();
  });
  it('covers a whole clip without ramps and refuses what cannot work', () => {
    const whole = apply(edit(clip('one', 'a', 0)), [{ ...slow, atMs: 0, endMs: 4000, speed: 2 }]).tracks[0]!.clips;
    expect(whole).toHaveLength(1); expect(clipDurationMs(whole[0]!)).toBe(2000);
    const zooming = edit(clip('one', 'a', 0, { effects: { ...DEFAULT_CLIP_EFFECTS, motionPreset: 'kenBurnsIn' } }));
    for (const [from, extra] of [[edit(clip('one', 'a', 0)), { speed: 9 }], [edit(clip('one', 'a', 0)), { speed: 1 }], [edit(clip('one', 'a', 0)), { rampMs: 1500 }], [edit(clip('one', 'a', 0)), { atMs: 3950, endMs: 4000 }], [zooming, {}]] as const) {
      expect(applyEditorOperations(from, [{ ...slow, ...extra }], assets).success).toBe(false);
    }
  });
});

describe('layers in the preview', () => {
  it('shows and plays the clip under an overlay', () => {
    const timeline: TimelineDocument = { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], tracks: [
      { id: 'top', name: 'T', kind: 'video', clips: [clip('sticker-clip', 'sticker', 0)] }, { id: 'mid', name: 'M', kind: 'video', clips: [clip('m', 'b', 0)] }, { id: 'base', name: 'B', kind: 'video', clips: [clip('one', 'a', 0)] }] };
    const preview = buildProgramMonitorPreview({ timeline, assets, playheadMs: 1000, frameWidth: 160, frameHeight: 90 });
    expect(preview.primaryVisualLayer?.clip.id).toBe('sticker-clip');
    expect(preview.otherVisualLayers.map((layer) => [layer.clip.id, layer.sourceTimeMs, layer.effects.volume])).toEqual([['m', 1000, 1], ['one', 1000, 1]]);
  });
});

describe.skipIf(!available)('on real media', () => {
  let directory = '', projectId = '', videoId = '', store: ProjectStore, server: OpenVideoMcpServer;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-retime-'));
    // Red for two seconds, then blue, so a moment of footage can be told by its colour.
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=30:d=2', '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=30:d=2', '-f', 'lavfi', '-i', 'sine=d=4', '-filter_complex', '[0:v][1:v]concat=n=2[v]', '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(directory, 'source.mp4')]);
    const root = join(directory, 'projects');
    store = new ProjectStore(root);
    const library = new AssetLibraryStore(root, store), project = await store.create({ name: 'Retime' });
    projectId = project.id;
    videoId = (await library.import({ projectId, sourcePath: join(directory, 'source.mp4'), displayName: 'source', kind: 'video', mimeType: 'video/mp4' })).id;
    await library.updateMetadata({ projectId, assetId: videoId, durationMs: 4000, width: 160, height: 90 });
    await store.saveTimeline(projectId, edit(clip('one', videoId, 0, { sourceDurationMs: 4000 })));
    server = new OpenVideoMcpServer();
    server.setServices(store);
    server.setEditAssetOpener(async (id, assetId) => (await library.openPlaybackSource(id, assetId))?.file ?? null);
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

  it('exports a ramp at the length the timeline says', async () => {
    const timeline = apply(edit(clip('one', 'a', 0, { sourceDurationMs: 4000 })), [slow]), outputPath = join(directory, 'ramped.mp4');
    await run(ffmpeg, [...compileFfmpegTimeline({ timeline, assetPaths: new Map([['a', join(directory, 'source.mp4')]]), audibleAssetIds: new Set(['a']), outputPath, width: 160, height: 90, frameRate: 30 }).args]);
    const { stderr } = await run(ffmpeg, ['-hide_banner', '-i', outputPath, '-f', 'null', '-']);
    const [, minutes, secs] = /Duration: 00:(\d+):([\d.]+)/.exec(stderr)!;
    expect(Math.abs(Number(minutes) * 60_000 + Number(secs) * 1000 - clipTimelineEndMs(timeline.tracks[0]!.clips.at(-1)!))).toBeLessThan(100);
  }, 60_000);

  it('freezes the frame asked for in a child edit and leaves the original alone', async () => {
    const result = await server.freezeProjectFrame({ projectId, clipId: 'one', atMs: 2500, holdMs: 1000 });
    if (!result.success || !('projectId' in result)) throw new Error(JSON.stringify(result));
    expect(result.durationMs).toBe(5000);
    const child = (await store.open(result.projectId!))!, clips = child.timeline.tracks[0]!.clips;
    expect(clips.map((part) => [part.timelineStartMs, part.sourceStartMs, clipDurationMs(part)])).toEqual([[0, 0, 2500], [2500, 0, 1000], [3500, 2500, 1500]]);
    const still = child.assets.find((candidate) => candidate.id === clips[1]!.assetId)!;
    expect(still).toMatchObject({ kind: 'image', metadata: { width: 160, height: 90 } });
    const raw = join(directory, 'still.rgb');
    await run(ffmpeg, ['-v', 'error', '-i', join(await store.resolveDirectory(child.id), still.projectRelativePath), '-pix_fmt', 'rgb24', '-f', 'rawvideo', raw]);
    const pixel = (await readFile(raw)).subarray(0, 3);
    expect(pixel[2]).toBeGreaterThan(200); expect(pixel[0]).toBeLessThan(60);
    expect((await store.open(projectId))!.timeline.tracks[0]!.clips).toHaveLength(1);
    expect(await server.freezeProjectFrame({ projectId, clipId: 'one', atMs: 9000, holdMs: 1000 })).toMatchObject({ success: false });
  }, 60_000);
});
