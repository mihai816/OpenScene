import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { checkSubjectRequest, createSubjectFollower } from '../src/main/subjectTracking';
import { followInFrame, picturePointAt } from '../src/shared/clipFraming';
import { keyframedValue } from '../src/shared/clipKeyframes';
import { cameraPath, lostStretches, SubjectTracker, type GreyFrame } from '../src/shared/subjectTracking';
import { FOLLOW_SUBJECT_TOOL, subjectTrackingPrompt, type SubjectTrackingMode } from '../src/shared/subjectTrackingMode';
import { SubjectTrackingSetting } from '../src/main/subjectTrackingSetting';
import { createAgentChatTools } from '../src/main/agentChatTools';
import { createAgentChatModel } from '../src/main/agentChatModel';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type PersistedTimelineClip } from '../src/shared/timelineTypes';

const WIDTH = 192, HEIGHT = 108, SIZE = 28;
const noise = (x: number, y: number, seed: number): number => { const value = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453; return value - Math.floor(value); };
/** A checked square with its own pattern in front of a grainy wall. Null hides it. */
function scene(centre: { readonly x: number; readonly y: number } | null, light = 0): GreyFrame {
  const pixels = new Uint8Array(WIDTH * HEIGHT);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    let value = 90 + 30 * noise(Math.floor(x / 3), Math.floor(y / 3), 1);
    const dx = centre ? Math.round(x - centre.x + SIZE / 2) : -1, dy = centre ? Math.round(y - centre.y + SIZE / 2) : -1;
    if (dx >= 0 && dy >= 0 && dx < SIZE && dy < SIZE) value = 40 + 170 * noise(Math.floor(dx / 5), Math.floor(dy / 5), 7);
    pixels[y * WIDTH + x] = Math.min(255, Math.max(0, value + light));
  }
  return { width: WIDTH, height: HEIGHT, pixels };
}

describe('following a patch of the picture', () => {
  it('stays on a subject that crosses the picture while the light changes', () => {
    const at = (index: number) => ({ x: 30 + index * 4, y: 54 + 12 * Math.sin(index / 5) });
    const tracker = SubjectTracker.start(scene(at(0)), { x: at(0).x / WIDTH, y: at(0).y / HEIGHT })!;
    for (let index = 1; index <= 32; index += 1) {
      const point = tracker.next(scene(at(index), index));
      expect(point.found).toBe(true);
      expect(Math.abs(point.x * WIDTH - at(index).x)).toBeLessThan(4);
      expect(Math.abs(point.y * HEIGHT - at(index).y)).toBeLessThan(4);
    }
  });
  it('waits when the subject is gone and finds it again elsewhere', () => {
    const tracker = SubjectTracker.start(scene({ x: 40, y: 50 }), { x: 40 / WIDTH, y: 50 / HEIGHT })!;
    tracker.next(scene({ x: 44, y: 50 }));
    for (let index = 0; index < 6; index += 1) {
      const point = tracker.next(scene(null));
      expect(point.found).toBe(false);
      expect(Math.abs(point.x * WIDTH - 44)).toBeLessThan(4);
    }
    const back = tracker.next(scene({ x: 150, y: 60 }));
    expect(back.found).toBe(true);
    expect(Math.abs(back.x * WIDTH - 150)).toBeLessThan(4);
  });
  it('refuses a place with nothing to recognise', () => {
    expect(SubjectTracker.start({ width: WIDTH, height: HEIGHT, pixels: new Uint8Array(WIDTH * HEIGHT).fill(120) }, { x: 0.5, y: 0.5 })).toBeNull();
  });
});

describe('turning positions into a camera move', () => {
  const both = { x: true, y: true };
  const points = (count: number, x: (index: number) => number) => Array.from({ length: count }, (_, index) => ({ atMs: index * 125, x: x(index), y: 0.5 }));
  it('rests through small sways and follows a real move with few points', () => {
    expect(cameraPath(points(80, index => 0.4 + 0.02 * Math.sin(index)), both).every(point => Math.abs(point.x - 0.4) < 0.015)).toBe(true);
    const path = cameraPath(points(80, index => 0.2 + 0.6 * Math.min(1, Math.max(0, (index - 20) / 40))), both);
    expect(path[0]).toMatchObject({ atMs: 0 });
    expect(path.at(-1)!.atMs).toBe(79 * 125);
    expect(Math.abs(path.at(-1)!.x - 0.8)).toBeLessThan(0.04);
    expect(path.length).toBeLessThan(20);
    expect(path.every((point, index) => index === 0 || point.x >= path[index - 1]!.x - 1e-9)).toBe(true);
  });
  it('never writes more points than an edit should hold, and leaves an unused direction alone', () => {
    const wild = cameraPath(points(2400, index => 0.5 + 0.4 * Math.sin(index / 3)), { x: true, y: false });
    expect(wild.length).toBeLessThanOrEqual(48);
    expect(wild.every(point => point.y === 0.5)).toBe(true);
  });
  it('reports only real absences', () => {
    const seen = [true, false, true, false, false, false, false, false, false, false, true, false].map((found, index) => ({ atMs: index * 125, found }));
    expect(lostStretches(seen)).toEqual([{ startMs: 375, endMs: 1250 }]);
  });
});

const asset = { id: 'a', kind: 'video', metadata: { durationMs: 4000, width: 1920, height: 1080 } } as MediaAsset, portrait = { width: 1080, height: 1920 };
const clip: PersistedTimelineClip = { id: 'c', assetId: 'a', timelineStartMs: 1000, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 4000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] };

describe('framing a followed subject', () => {
  it('reads the clicked place back as the same point of the source picture', () => {
    const framed = followInFrame(clip, asset, portrait, 'cover', [{ atMs: 1000, x: 0.3, y: 0.5 }, { atMs: 5000, x: 0.7, y: 0.5 }], { zoom: 1 });
    if (typeof framed === 'string') throw new Error(framed);
    expect(framed.keyframes.every(keyframe => keyframe.interpolation === 'linear')).toBe(true);
    expect(picturePointAt(framed, asset.metadata, portrait, 1000, { x: 0.5, y: 0.5 })!.x).toBeCloseTo(0.3, 2);
    expect(picturePointAt(framed, asset.metadata, portrait, 5000, { x: 0.5, y: 0.5 })!.x).toBeCloseTo(0.7, 2);
    expect(picturePointAt(clip, asset.metadata, { width: 1920, height: 1920 }, 1000, { x: 0.5, y: 0.01 })).toBeNull();
  });
  it('refuses what cannot work before opening the video', () => {
    const request = { atMs: 2000, point: { x: 0.5, y: 0.5 } }, frame = { width: 1920, height: 1080 };
    expect(checkSubjectRequest(clip, asset, portrait, request)).toEqual({ x: true, y: false });
    expect(() => checkSubjectRequest(clip, asset, frame, request)).toThrow('no room to move');
    expect(checkSubjectRequest(clip, asset, frame, { ...request, zoom: 1.3 })).toEqual({ x: true, y: true });
    expect(() => checkSubjectRequest(clip, asset, portrait, { ...request, atMs: 500 })).toThrow('inside the clip');
    expect(() => checkSubjectRequest(clip, { ...asset, kind: 'image' }, portrait, request)).toThrow('still picture');
    expect(() => checkSubjectRequest({ ...clip, sourceEndMs: 400_000 }, asset, portrait, { ...request })).toThrow('5 minutes');
  });
});

describe('the choice to use it', () => {
  it('is off until chosen, is remembered, and only takes a real choice', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-tracking-'));
    try {
      const setting = new SubjectTrackingSetting(directory);
      await setting.load();
      expect(setting.mode).toBe('off');
      expect(await setting.set('auto')).toEqual({ ok: true, value: 'auto' });
      expect(await setting.set('always')).toMatchObject({ ok: false });
      const reopened = new SubjectTrackingSetting(directory);
      await reopened.load();
      expect(reopened.mode).toBe('auto');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  it('decides whether the agent hears about it', async () => {
    expect(subjectTrackingPrompt('off')).toBe('');
    expect(subjectTrackingPrompt('on')).toContain(FOLLOW_SUBJECT_TOOL);
    expect(subjectTrackingPrompt('auto')).toContain('still crop');
    const tools = await createAgentChatTools(new OpenVideoMcpServer()), asked: string[] = [];
    expect(tools.some(entry => entry.name === FOLLOW_SUBJECT_TOOL)).toBe(true);
    createAgentChatModel(tools, null, null, name => { asked.push(name); return name === FOLLOW_SUBJECT_TOOL; })({ modelId: 'local-cli:claude-code', openAiAuthMode: undefined, reasoningEffort: undefined, ollamaBaseUrl: undefined });
    expect(asked).toContain(FOLLOW_SUBJECT_TOOL);
  });
});

const run = promisify(execFile), ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const hasFfmpeg = await run(ffmpeg, ['-version']).then(() => true, () => false);
describe.skipIf(!hasFfmpeg)('on a real video', () => {
  it('keeps a moving subject in a vertical crop and saves it as a new version', async () => {
    const root = await mkdtemp(join(tmpdir(), 'openscene-follow-'));
    try {
      const projects = new ProjectStore(root), assets = new AssetLibraryStore(root, projects), file = join(root, 'walk.mp4');
      // A patterned square goes from x=100 to x=500 in four seconds.
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x606060:s=640x360:r=24:d=4,noise=alls=12:allf=t', '-f', 'lavfi', '-i', 'testsrc2=s=100x100:r=24:d=4,select=eq(n\\,0),loop=-1:1,trim=duration=4,setpts=N/24/TB',
        '-filter_complex', "[0][1]overlay=x='50+100*t':y=130:shortest=1", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '4', file]);
      const project = await projects.create({ name: 'Walk' });
      const video = await assets.import({ projectId: project.id, sourcePath: file, displayName: 'walk', kind: 'video', mimeType: 'video/mp4' });
      await assets.updateMetadata({ projectId: project.id, assetId: video.id, durationMs: 4000, width: 640, height: 360 });
      const placed = { ...clip, assetId: video.id, timelineStartMs: 0 };
      const timeline = { schemaVersion: TIMELINE_SCHEMA_VERSION, output: portrait, transitions: [], tracks: [{ id: 'v', name: 'Video', kind: 'video' as const, clips: [placed] }] };
      await projects.saveTimeline(project.id, timeline);
      const follow = createSubjectFollower(projects, () => mode);
      let mode: SubjectTrackingMode = 'off';
      const ask = { projectId: project.id, timeline, clipId: 'c', atMs: 2000, pointX: 300 / 640, pointY: 0.5 };
      expect(await follow(ask)).toMatchObject({ ok: false, error: { message: expect.stringContaining('tracking is off') } });
      mode = 'on';
      const answer = await follow({ projectId: project.id, timeline, clipId: 'c', atMs: 2000, pointX: 300 / 640, pointY: 0.5 });
      if (!answer.ok) throw new Error(answer.error.message);
      expect(answer.value).toMatchObject({ lost: [], still: null, zoom: 1 });
      const wide = { ...timeline, output: { width: 1920, height: 1080 } };
      expect(await follow({ ...ask, timeline: wide })).toMatchObject({ ok: true, value: { still: null, zoom: 1.3 } });
      mode = 'auto';
      expect(await follow(ask)).toMatchObject({ ok: true, value: { still: null, path: answer.value.path } });
      expect(await follow({ ...ask, timeline: wide })).toMatchObject({ ok: true, value: { still: { reason: 'no-room' }, zoom: 1 } });
      // Half a second in which it crosses a small part of the crop.
      const brief = { ...timeline, tracks: [{ ...timeline.tracks[0]!, clips: [{ ...placed, sourceStartMs: 1900, sourceEndMs: 2200 }] }] };
      expect(await follow({ ...ask, timeline: brief, atMs: 100 })).toMatchObject({ ok: true, value: { still: { reason: 'barely-moves' }, path: [] } });
      expect(await follow({ projectId: project.id, timeline, clipId: 'gone', atMs: 0, pointX: 0.5, pointY: 0.5 })).toMatchObject({ ok: false });
      expect(await follow({ projectId: project.id })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });

      const server = new OpenVideoMcpServer();
      server.setServices(projects);
      server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
      expect(await server.followProjectSubject({ projectId: project.id, clipId: 'c', atMs: 2000, pointX: 0.47, pointY: 0.5 })).toMatchObject({ success: false, error: expect.stringContaining('tracking is off') });
      server.subjectTracking = () => 'auto';
      const close = await server.followProjectSubject({ projectId: project.id, clipId: 'c', atMs: 2000, pointX: 300 / 640, pointY: 0.5, size: 0.7 });
      expect(close).toMatchObject({ success: true, followed: false, reason: expect.stringContaining('fills too much') });
      if (!('projectId' in close)) throw new Error('not saved');
      expect((await projects.open(close.projectId!))!.timeline.tracks[0]!.clips[0]).toMatchObject({ keyframes: [], effects: { scale: expect.closeTo(1920 / 360, 3) } });
      const saved = await server.followProjectSubject({ projectId: project.id, clipId: 'c', atMs: 2000, pointX: 300 / 640, pointY: 0.5 });
      if (!saved.success || !('projectId' in saved)) throw new Error(JSON.stringify(saved));
      const child = (await projects.open(saved.projectId!))!, moved = child.timeline.tracks[0]!.clips[0]!;
      const scale = moved.effects.scale;
      for (const seconds of [1, 2, 3]) {
        const centre = 0.5 - keyframedValue(moved, 'positionX', seconds * 1000) / (640 * scale);
        expect(Math.abs(centre * 640 - (100 + 100 * seconds)), `at ${seconds}s`).toBeLessThan(45);
      }
      expect((await projects.open(project.id))!.timeline.tracks[0]!.clips[0]!.keyframes).toEqual([]);
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});
