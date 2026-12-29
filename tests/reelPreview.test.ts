import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { measureExportedFile } from '../src/main/exportMeasurement';
import { ProjectStore } from '../src/main/projectStore';
import { ReelPreviewService, renderSmallVideo } from '../src/features/reels/main/reelPreview';
import { createTimelineAssetRequestHandler } from '../src/main/timelineAssetResponse';
import { compileStoryboard } from '../src/features/reels/shared/reelStoryboard';
import type { Storyboard } from '../src/features/reels/shared/reelTemplates';
import { parseReelTemplateStart } from '../src/features/reels/shared/reelTemplateTypes';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'openscene-preview-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const edit = (id: string, endMs = 1_000) => ({ id, assets: [], timeline: { tracks: [{ id: 't', kind: 'video', clips: [{ id: 'c', assetId: 'a', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: endMs, sourceDurationMs: endMs, effects: {} }] }] } }) as unknown as LocalProjectSnapshot;

describe('small videos of versions', () => {
  it('draws one at a time, shares and keeps them, and cleans up', async () => {
    const directory = join(root, 'previews'), lengths = new Map<string, number>();
    await mkdir(directory);
    await writeFile(join(directory, 'left-by-a-crash.mp4'), 'x');
    let busy = 0;
    const render = vi.fn(async (project: LocalProjectSnapshot, path: string) => {
      expect(busy += 1).toBe(1);
      await new Promise(resolve => setTimeout(resolve, 5));
      busy -= 1;
      if (project.id === 'broken') return 'It broke.';
      await writeFile(path, 'video');
      return null;
    });
    const service = new ReelPreviewService(directory, async id => id === 'gone' ? null : edit(id, lengths.get(id)), render);
    const [first, same, other] = await Promise.all([service.prepare('one'), service.prepare('one'), service.prepare('two')]);
    expect(same).toEqual(first);
    expect(other).not.toEqual(first);
    // Somebody was taken out in the meantime, which the timeline does not say.
    const marked = new ReelPreviewService(join(root, 'marked'), async id => ({ ...edit(id), assets: leftOut ? [{ id: 'a', leftOut }] : [] }) as unknown as LocalProjectSnapshot, async (_project, path) => { await writeFile(path, 'video'); return null; });
    let leftOut: readonly unknown[] | undefined;
    const before = await marked.prepare('one');
    leftOut = [{ startMs: 0, endMs: 500 }];
    expect(await marked.prepare('one')).not.toEqual(before);
    await marked.dispose();
    expect(await service.prepare('one')).toEqual(first);
    expect(render).toHaveBeenCalledTimes(2);
    if (!first.ok) throw new Error('no preview');
    const respond = createTimelineAssetRequestHandler({ openAssetPlaybackSource: async () => null, openReelPreviewSource: id => service.open(id) });
    const part = await respond(new Request(first.value.url, { headers: { range: 'bytes=1-3' } }));
    expect([part.status, part.headers.get('content-type'), await part.text()]).toEqual([206, 'video/mp4', 'ide']);
    // Changed in the editor meanwhile: the old picture would mislead.
    lengths.set('one', 2_000);
    expect(await service.prepare('one')).not.toEqual(first);
    expect(await service.prepare('broken')).toMatchObject({ ok: false, error: { message: 'It broke.' } });
    expect(await service.prepare('gone')).toMatchObject({ ok: false, error: { code: 'PROJECT_NOT_FOUND' } });
    expect(await service.prepare(7)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    for (const id of ['3', '4', '5', '6', '7', '8', '9']) await service.prepare(id);
    expect(await readdir(directory)).toHaveLength(8);
    await service.dispose();
    await expect(stat(directory)).rejects.toThrow();
  });
  it('accepts a sensible number of versions, and as many clips as own words can use', () => {
    const start = (more: object) => parseReelTemplateStart({ projectId: 'p', templateId: 'auto', ...more });
    expect(start({ versions: 4 })).not.toBeNull();
    for (const versions of [0, 5, 1.5, '2']) expect(start({ versions })).toBeNull();
    expect(start({ made: ['pick-one'] })).toBeNull();
    const clips = (count: number) => Array.from({ length: count }, (_, index) => `v${index}`);
    expect(start({ assetIds: clips(60) })).not.toBeNull();
    expect(start({ assetIds: clips(61) })).toBeNull();
    expect(start({ templateId: 'pick-one', assetIds: clips(21) })).toBeNull();
  });
});

const run = promisify(execFile), ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const hasFfmpeg = await run(ffmpeg, ['-version']).then(() => true, () => false);
describe.skipIf(!hasFfmpeg)('with FFmpeg', () => {
  it('draws a reel small, upright, whole and with its sound', async () => {
    const projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects), project = await projects.create({ name: 'Reel' });
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=3', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=3', '-pix_fmt', 'yuv420p', join(root, 'clip.mp4')]);
    const clip = await assets.import({ projectId: project.id, sourcePath: join(root, 'clip.mp4'), displayName: 'clip.mp4', kind: 'video', mimeType: 'video/mp4' });
    await assets.updateMetadata({ projectId: project.id, assetId: clip.id, durationMs: 3_000, width: 360, height: 640 });
    const opened = (await projects.open(project.id))!, story: Storyboard = { template: 'pick-one', durationMs: 2_000, sound: 'sunny', bpm: 120, dropMs: 0, look: 'vivid', accents: [], warnings: [],
      shots: [{ id: 's1', assetId: clip.id, layer: 0, startMs: 0, endMs: 2_000, sourceStartMs: 0, sourceEndMs: 2_000, point: { x: 0.5, y: 0.5 }, place: { kind: 'full' }, zoom: 1, heard: 1, reason: 'Test' }], texts: [{ id: 't1', role: 'hook', text: 'PICK ONE', startMs: 0, endMs: 1_000 }] };
    const compiled = compileStoryboard(story, 'plan', opened.timeline, opened.assets, null);
    if (!compiled.success) throw new Error(compiled.error);
    const path = join(root, 'small.mp4');
    expect(await renderSmallVideo({ ...opened, timeline: compiled.timeline }, await projects.resolveDirectory(project.id), path, new AbortController().signal)).toBeNull();
    const measured = (await measureExportedFile({ ffmpegPath: ffmpeg, filePath: path }))!;
    expect(measured).toMatchObject({ widthPx: 360, heightPx: 640, hasSoundTrack: true });
    expect(Math.abs(measured.durationMs - 2_000)).toBeLessThan(100);
  }, 60_000);
});
