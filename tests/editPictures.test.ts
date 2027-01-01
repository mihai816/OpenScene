import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { renderEditedFrames } from '../src/main/editedFrameRenderer';
import { EditPictures } from '../src/main/editPictures';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { editPictureTimeMs } from '../src/shared/editPicture';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type LocalProjectSnapshot, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'openscene-edit-pictures-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

const clip = (id: string, timelineStartMs: number, lengthMs: number): PersistedTimelineClip =>
  ({ id, assetId: 'video', timelineStartMs, sourceStartMs: 0, sourceEndMs: lengthMs, sourceDurationMs: 6000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] });
const timeline = (clips: readonly PersistedTimelineClip[], hidden = false): TimelineDocument =>
  ({ schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'main', name: 'Main', kind: 'video', clips, ...(hidden ? { hidden } : {}) }], transitions: [] });
const project = (id: string, document: TimelineDocument): LocalProjectSnapshot => ({
  schemaVersion: 4, id, name: 'Edit', createdAt: '', updatedAt: '', timeline: document, ai: {} as LocalProjectSnapshot['ai'],
  assets: [{ id: 'video', displayName: 'video', projectRelativePath: 'assets/video.mp4', kind: 'video', mimeType: '', byteLength: 1, metadata: { durationMs: 6000, width: 320, height: 180 }, createdAt: '', updatedAt: '' }]
});

it('shows a third of the way in, or the nearest clip when nothing is on screen there', () => {
  expect(editPictureTimeMs(timeline([]))).toBeNull();
  expect(editPictureTimeMs(timeline([clip('a', 0, 6000)], true))).toBeNull();
  expect(editPictureTimeMs(timeline([clip('a', 0, 6000)]))).toBe(2000);
  expect(editPictureTimeMs(timeline([clip('a', 0, 1000), clip('b', 7000, 2000)]))).toBe(500);
});

it('draws an edit once, shares the picture with an exact copy, and draws again after a change', async () => {
  const edits = new Map([['a', project('a', timeline([clip('x', 0, 3000)]))], ['b', project('b', timeline([clip('x', 0, 3000)]))], ['empty', project('empty', timeline([]))]]);
  let running = 0, most = 0;
  const render = vi.fn(async (_project: LocalProjectSnapshot, timeMs: number) => {
    most = Math.max(most, ++running);
    await new Promise(done => setTimeout(done, 5));
    running--;
    return { success: true as const, output: { width: 1, height: 1 }, frames: [{ timeMs, jpegBase64: Buffer.from(`picture ${render.mock.calls.length}`).toString('base64') }] };
  });
  const make = () => new EditPictures({ directory: join(directory, 'pictures'), open: async id => edits.get(id) ?? null, render, shrink: jpeg => jpeg });
  const pictures = make(), text = (url: string | null) => Buffer.from(url!.split(',')[1]!, 'base64').toString();
  const [first, same, copy, empty, missing] = await Promise.all([pictures.get('a'), pictures.get('a'), pictures.get('b'), pictures.get('empty'), pictures.get('gone')]);
  expect([text(first), same, copy, empty, missing]).toEqual(['picture 1', first, first, null, null]);
  expect(render).toHaveBeenCalledOnce();
  expect(await make().get('a')).toBe(first);

  edits.set('a', project('a', timeline([clip('x', 0, 2000)])));
  edits.set('b', project('b', timeline([clip('x', 0, 1000)])));
  expect((await Promise.all([pictures.get('a'), pictures.get('b')])).map(text)).toEqual(['picture 2', 'picture 3']);
  expect(most).toBe(1);
  // The old pictures are gone, so an edit never leaves more than one behind.
  expect(await readdir(join(directory, 'pictures'))).toHaveLength(2);
  await pictures.forget(['a']);
  expect((await readdir(join(directory, 'pictures'))).map(name => name[0])).toEqual(['b']);
});

it('goes on after an edit that cannot be drawn', async () => {
  const render = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce({ success: false, error: 'no' })
    .mockResolvedValue({ success: true, output: { width: 1, height: 1 }, frames: [{ timeMs: 0, jpegBase64: 'YQ==' }] });
  const pictures = new EditPictures({ directory, open: async id => project(id, timeline([clip('x', 0, 3000)])), render, shrink: jpeg => jpeg });
  await expect(pictures.get('a')).rejects.toThrow('no');
  expect(await pictures.get('a')).toBeNull();
  expect(await pictures.get('a')).toBe('data:image/jpeg;base64,YQ==');
});

it('draws a real frame of the edit', async () => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
  await mkdir(join(directory, 'assets'));
  await promisify(execFile)(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=30:d=6', '-c:v', 'libx264', join(directory, 'assets', 'video.mp4')]);
  const shrink = vi.fn((jpeg: Buffer) => jpeg);
  const pictures = new EditPictures({ directory: join(directory, 'pictures'), open: async id => project(id, timeline([clip('x', 0, 3000)])), shrink,
    render: (edit, timeMs) => renderEditedFrames({ project: edit, projectDirectory: directory, timestampsMs: [timeMs] }) });
  expect(await pictures.get('a')).toMatch(/^data:image\/jpeg;base64,\/9j\//);
  expect(shrink).toHaveBeenCalledOnce();
}, 30_000);

it('does not draw the waiting pictures of a project that was closed, and draws them when asked again', async () => {
  const render = vi.fn(async (_project: LocalProjectSnapshot, timeMs: number) => {
    await new Promise(done => setTimeout(done, 5));
    return { success: true as const, output: { width: 1, height: 1 }, frames: [{ timeMs, jpegBase64: 'AAAA' }] };
  });
  const pictures = new EditPictures({ directory: join(directory, 'pictures'), open: async id => project(id, timeline([clip(id, 0, 3000)])), render, shrink: jpeg => jpeg });
  const waiting = [pictures.get('a'), pictures.get('b')];
  pictures.drop(['b']);
  const again = pictures.get('b');
  expect(await waiting[1]).toBeNull();
  expect(await again).not.toBeNull();
  expect(render).toHaveBeenCalledTimes(2);
});
