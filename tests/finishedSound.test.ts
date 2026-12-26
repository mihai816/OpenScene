import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { EditPerception } from '../src/main/editPerception';
import { FinishedSoundService } from '../src/main/finishedSound';
import { ProjectStore } from '../src/main/projectStore';
import { createTimelineAssetRequestHandler } from '../src/main/timelineAssetResponse';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { finishedSoundTimeline, needsFinishedSound } from '../src/shared/finishedSound';
import type { TimelineDocument } from '../src/shared/timelineTypes';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { fixtureTimeline } from './eval/agentEditCases';

const plain = fixtureTimeline({ wide: 'wide', tall: 'tall', square: 'square', music: 'music' });
const edit = (...operations: Record<string, unknown>[]): TimelineDocument => {
  const result = applyEditorOperations(plain, operations);
  if (!result.success) throw new Error(result.error);
  return result.timeline;
};
const music = plain.tracks.find(track => track.kind === 'audio')!, musicClip = music.clips[0]!.id;

describe('when the preview needs the finished sound', () => {
  it('is only when the clips as recorded would sound different', () => {
    expect(needsFinishedSound(plain)).toBe(false);
    expect(needsFinishedSound(edit({ action: 'clip.effects', clipId: 'clip-wide', effects: { volume: 0.4, brightness: 0.2 } }))).toBe(false);
    for (const operation of [{ action: 'track.mix', trackId: music.id, mix: { duckDb: 12 } }, { action: 'track.mix', trackId: music.id, mix: { pan: -0.5 } }, { action: 'audio.loudness', lufs: -14 },
      { action: 'clip.effects', clipId: musicClip, effects: { denoise: 0.4 } }, { action: 'track.mix', trackId: music.id, mix: { gainDb: 6 } }, { action: 'clip.effects', clipId: 'clip-wide', effects: { speed: 2 } }]) {
      expect(needsFinishedSound(edit(operation)), JSON.stringify(operation)).toBe(true);
    }
    expect(needsFinishedSound({ ...plain, tracks: [], loudnessLufs: -14 })).toBe(false);
  });
  it('ignores the picture and titles, and stays a timeline the app accepts', () => {
    const sound = edit({ action: 'track.mix', trackId: music.id, mix: { duckDb: 12 } });
    const pictured = applyEditorOperations(sound, [{ action: 'title.update', titleId: 'title-1', changes: { text: 'New' } }, { action: 'clip.effects', clipId: 'clip-wide', effects: { scale: 2, brightness: 0.3 } }, { action: 'transition.set', atMs: 4000, type: 'fade' }]);
    if (!pictured.success) throw new Error(pictured.error);
    expect(finishedSoundTimeline(pictured.timeline)).toEqual(finishedSoundTimeline(sound));
    expect(finishedSoundTimeline(edit({ action: 'clip.effects', clipId: musicClip, effects: { fadeOutMs: 500 } }))).not.toEqual(finishedSoundTimeline(plain));
    expect(parseTimelineDocument(finishedSoundTimeline(sound))).not.toBeNull();
  });
});

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'openscene-sound-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('preparing it', () => {
  const duck = (duckDb: number) => ({ projectId: 'p', timeline: edit({ action: 'track.mix', trackId: music.id, mix: { duckDb } }) });
  it('shares one render, ends a stale one, keeps a few and cleans up', async () => {
    const directory = join(root, 'sound');
    await mkdir(directory);
    await writeFile(join(directory, 'left-by-a-crash.wav'), 'x');
    const renderSound = vi.fn(async (_project: unknown, path: string, signal?: AbortSignal) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      signal?.throwIfAborted();
      await writeFile(path, 'sound');
      return true;
    });
    const service = new FinishedSoundService(directory, async id => ({ id }) as never, { renderSound });
    const [stale, first, same] = await Promise.all([service.prepare(duck(1)), service.prepare(duck(2)), service.prepare(duck(2))]);
    expect(stale.ok).toBe(false);
    expect(first).toMatchObject({ ok: true, value: { url: expect.stringContaining('://finished-sound/') } });
    expect(same).toEqual(first);
    expect(renderSound).toHaveBeenCalledTimes(2);
    expect(await service.prepare(duck(2))).toEqual(first);
    expect(renderSound).toHaveBeenCalledTimes(2);
    if (!first.ok || !first.value) throw new Error('no sound');
    const respond = createTimelineAssetRequestHandler({ openAssetPlaybackSource: async () => null, openFinishedSoundSource: id => service.open(id) });
    const part = await respond(new Request(first.value.url, { headers: { range: 'bytes=1-3' } }));
    expect([part.status, await part.text()]).toEqual([206, 'oun']);
    for (const decibels of [3, 4, 5, 6]) await service.prepare(duck(decibels));
    expect(await readdir(directory)).toHaveLength(4);
    expect((await respond(new Request(first.value.url))).status).toBe(404);
    await service.dispose();
    await expect(stat(directory)).rejects.toThrow();
  });
  it('says when there is no sound, no project or a broken request', async () => {
    const service = new FinishedSoundService(join(root, 'sound'), async id => id === 'p' ? { id } as never : null, { renderSound: async () => false });
    expect(await service.prepare(duck(3))).toEqual({ ok: true, value: null });
    expect(await service.prepare({ ...duck(3), projectId: 'gone' })).toMatchObject({ ok: false });
    for (const payload of [null, { projectId: 'p' }, { projectId: 'p', timeline: { tracks: '../x' } }]) expect(await service.prepare(payload)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });
});

const run = promisify(execFile), ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const hasFfmpeg = await run(ffmpeg, ['-version']).then(() => true, () => false);
describe.skipIf(!hasFfmpeg)('with FFmpeg', () => {
  it('lets the ducking be heard', async () => {
    const projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects);
    const project = await projects.create({ name: 'Sound' });
    // Speech in the first two seconds only, in a clip without its own picture.
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2', '-af', 'apad=whole_dur=4', join(root, 'voice.wav')]);
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=200:duration=4', join(root, 'music.wav')]);
    const add = (name: string) => assets.import({ projectId: project.id, sourcePath: join(root, `${name}.wav`), displayName: name, kind: 'audio', mimeType: 'audio/wav' });
    const [voice, song] = [await add('voice'), await add('music')];
    const track = (id: string, assetId: string, duckDb: number) => ({ ...music, id, mix: { ...music.mix, duckDb }, clips: [{ ...music.clips[0]!, id: `${id}-clip`, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 4000, sourceDurationMs: 4000 }] });
    const service = new FinishedSoundService(join(root, 'sound'), id => projects.open(id), new EditPerception(id => projects.resolveDirectory(id)));
    const musicLevel = async (duckDb: number, atSeconds: number) => {
      const response = await service.prepare({ projectId: project.id, timeline: { ...plain, titles: [], transitions: [], tracks: [track('v', voice.id, 0), track('m', song.id, duckDb)] } });
      if (!response.ok || !response.value) throw new Error(response.ok ? 'silent' : response.error.message);
      const source = (await service.open(response.value.url.split('/').at(-1)!))!;
      await source.file.close();
      const { stderr } = await run(ffmpeg, ['-ss', String(atSeconds), '-t', '0.8', '-i', source.filePath, '-af', 'lowpass=f=300:p=2,lowpass=f=300:p=2,volumedetect', '-f', 'null', '-']);
      return Number(/mean_volume: (-?[\d.]+)/.exec(stderr)![1]);
    };
    expect(await musicLevel(12, 3) - await musicLevel(12, 1)).toBeGreaterThan(8);
    expect(Math.abs(await musicLevel(0.0001, 3) - await musicLevel(0.0001, 1))).toBeLessThan(1);
    await service.dispose();
  }, 30_000);
});
