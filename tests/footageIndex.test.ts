import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AIMessage } from '@langchain/core/messages';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { FootageIndexer, measureActivity as measure, parseFrameNotes, planCoverage, type FootageModel, type FootageSource } from '../src/main/footageIndex';
import { extractVideoFrames } from '../src/main/videoFrameAnalysis';

const measureActivity: typeof measure = (...args) => measure(...args);
const quickFrames = async ({ timestampsMs }: { timestampsMs: readonly number[] }) => timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'eA==' }));
const quickProfile = async () => [{ timeMs: 58_000, activity: 1 }];

const run = promisify(execFile);
let root = '', ffmpeg = '', film = '';
beforeAll(async () => {
  const found = await discoverFfmpeg();
  if (found.kind === 'unavailable') throw new Error(found.reason);
  ffmpeg = found.executablePath;
  root = await mkdtemp(join(tmpdir(), 'openscene-footage-'));
  film = join(root, 'late.mp4');
  // One unbroken 64-second shot. A yellow square is there only from 54 to 62 seconds.
  await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x101418:s=320x180:r=10:d=64', '-vf',
    "drawbox=x='10+mod(t*20,280)':y=150:w=12:h=12:color=gray:t=fill,drawbox=x=120:y=50:w=80:h=80:color=yellow:t=fill:enable='between(t,54,61.99)'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', film]);
}, 30_000);
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

const source = (more: Partial<FootageSource> = {}): FootageSource => ({ projectId: 'project-1', assetId: 'asset-1', filePath: film, sha256: 'a'.repeat(64), durationMs: 64_000, width: 320, height: 180, hasSoundTrack: true, ...more });
type Content = readonly { readonly type: string }[];
/** Answers for each picture it is given, so a missing picture is a missing answer. */
function model(identity = 'model@1') {
  const batches: number[] = [];
  const invoke = vi.fn(async (messages: readonly { content: unknown }[]) => {
    const count = (messages[1]!.content as Content).filter(part => part.type === 'image_url').length;
    batches.push(count);
    return new AIMessage(JSON.stringify({ frames: Array.from({ length: count }, (_, index) => ({ frame: index + 1, seen: 'A shape', interest: 4, subjectX: 50, subjectY: 40 })) }));
  });
  return { batches, invoke, value: { identity, handle: { invoke } } as unknown as FootageModel };
}
const cue = { id: 'c1', startMs: 1_000, endMs: 3_000, text: 'Hello there' };
function indexer(directory: string, more: Partial<ConstructorParameters<typeof FootageIndexer>[0]> = {}) {
  return new FootageIndexer({ directory, ffmpegPath: async () => ffmpeg, extractFrames: quickFrames, profile: quickProfile, transcribe: async () => [cue], projectExists: async () => true, ...more } as ConstructorParameters<typeof FootageIndexer>[0]);
}

describe('footage index', () => {
  it('finds a late event in one unbroken shot without a model', async () => {
    const activity = await measureActivity(ffmpeg, film, 64_000, new AbortController().signal);
    expect(activity).toHaveLength(128);
    const busy = activity.filter(sample => sample.activity >= 0.8);
    expect(busy.length).toBeGreaterThan(10);
    expect(busy.every(sample => sample.timeMs >= 53_500 && sample.timeMs <= 62_500)).toBe(true);
    const times = planCoverage(64_000, activity);
    expect(times.filter(time => time >= 54_000 && time < 62_000).length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...[0, ...times, 64_000].slice(1).map((time, index) => time - [0, ...times][index]!))).toBeLessThanOrEqual(5_000);
  }, 20_000);

  it('keeps a real position and treats a corner answer as no position', async () => {
    const invoke = vi.fn(async (messages: readonly { content: unknown }[]) => {
      const count = (messages[1]!.content as Content).filter(part => part.type === 'image_url').length;
      return new AIMessage(JSON.stringify({ frames: Array.from({ length: count }, (_, index) => ({ frame: index + 1, seen: 'A shape', interest: 4, subjectX: index ? 30 : 0, subjectY: index ? 0 : 0 })) }));
    });
    const index = await indexer(join(root, 'corner')).index(source(), { identity: 'corner@1', handle: { invoke } } as unknown as FootageModel, new AbortController().signal);
    const subjects = index.evidence.filter(item => item.kind === 'frame').map(item => item.subject);
    expect(subjects).toContain(undefined);
    expect(subjects).toContainEqual({ x: 0.3, y: 0 });
  });

  it('still finds the event when a long recording is read by keyframes', async () => {
    const long = join(root, 'long.mp4');
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x101418:s=160x90:r=5:d=240', '-vf',
      "drawbox=x=60:y=25:w=40:h=40:color=yellow:t=fill:enable='between(t,200,212)'", '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', long]);
    const activity = await measureActivity(ffmpeg, long, 240_000, new AbortController().signal);
    const busy = activity.filter(sample => sample.activity > 0.8);
    expect(activity.length).toBeGreaterThan(440);
    expect(busy.length).toBeGreaterThan(10);
    expect(busy.every(sample => sample.timeMs >= 197_000 && sample.timeMs <= 215_000)).toBe(true);
  }, 20_000);

  it('covers any length with a bounded number of frames', () => {
    for (const durationMs of [900, 20_000, 600_000, 4 * 3_600_000]) {
      const times = planCoverage(durationMs, Array.from({ length: 1_200 }, (_, index) => ({ timeMs: Math.floor(index * durationMs / 1_200), activity: 1 })));
      expect(times.length).toBeLessThanOrEqual(44);
      expect(times[0]!).toBeLessThan(durationMs / 6);
      expect(times.at(-1)!).toBeGreaterThan(durationMs * 5 / 6);
      expect(times.every(time => time >= 0 && time < durationMs)).toBe(true);
    }
  });

  it('describes in small batches, keeps speech as heard, and reuses the result until something changes', async () => {
    const directory = join(root, 'cache'), first = model();
    // The first look uses the real video end to end.
    const result = await indexer(directory, { extractFrames: extractVideoFrames, profile: measureActivity }).index(source(), first.value, new AbortController().signal);
    expect(result.evidence.some(item => item.kind === 'frame' && item.timeMs >= 54_000 && item.timeMs < 62_000 && item.activity > 0.8)).toBe(true);
    expect(first.batches.every(count => count <= 4)).toBe(true);
    expect(result.coverage).toMatchObject({ framesDescribed: result.coverage.framesRead });
    expect(result.evidence.filter(item => item.kind === 'speech')).toMatchObject([{ startMs: 1_000, endMs: 3_000, text: 'Hello there' }]);
    expect(new Set(result.evidence.map(item => item.id)).size).toBe(result.evidence.length);
    const again = model();
    expect(await indexer(directory).index(source(), again.value, new AbortController().signal)).toEqual(result);
    expect(again.invoke).not.toHaveBeenCalled();
    for (const [changed, other] of [[source({ sha256: 'b'.repeat(64) }), model()], [source(), model('model@2')], [source({ projectId: 'project-2' }), model()]] as const) {
      await indexer(directory).index(changed, other.value, new AbortController().signal);
      expect(other.invoke).toHaveBeenCalled();
    }
  }, 60_000);

  it('never invents speech and checks it later when transcription becomes available', async () => {
    const directory = join(root, 'speech');
    const missing = await indexer(directory, { transcribe: async () => 'unavailable' }).index(source(), model().value, new AbortController().signal);
    expect(missing.speech).toBe('unavailable');
    expect(missing.evidence.some(item => item.kind === 'speech')).toBe(false);
    const later = model();
    expect((await indexer(directory).index(source(), later.value, new AbortController().signal)).speech).toBe('found');
    expect(later.invoke).not.toHaveBeenCalled();
    const transcribe = vi.fn();
    expect((await indexer(join(root, 'silent'), { transcribe }).index(source({ hasSoundTrack: false }), model().value, new AbortController().signal)).speech).toBe('none');
    expect(transcribe).not.toHaveBeenCalled();
  }, 60_000);

  it('stops when cancelled, leaves nothing half-written and says what was not understood', async () => {
    const directory = join(root, 'cancel'), controller = new AbortController();
    const stopping = { identity: 'm', handle: { invoke: async () => { controller.abort(); throw new Error('stopped'); } } } as unknown as FootageModel;
    await expect(indexer(directory).index(source(), stopping, controller.signal)).rejects.toThrow();
    expect(await readdir(directory).catch(() => [])).toEqual([]);
    const early = new AbortController(); early.abort();
    await expect(measureActivity(ffmpeg, film, 64_000, early.signal)).rejects.toThrow();
    const confused = { identity: 'm', handle: { invoke: async () => new AIMessage('not json') } } as unknown as FootageModel;
    const result = await indexer(directory).index(source(), confused, new AbortController().signal);
    expect(result.coverage).toMatchObject({ framesDescribed: 0 });
    expect(result.evidence.filter(item => item.kind === 'frame').every(item => item.text === 'Not described.' && item.interest === 0)).toBe(true);
  }, 60_000);

  it('forgets projects that were deleted', async () => {
    const directory = join(root, 'prune');
    await mkdir(join(directory, 'gone'), { recursive: true });
    await writeFile(join(directory, 'gone', 'x.json'), '{}');
    await indexer(directory, { projectExists: async id => id !== 'gone' }).index(source(), model().value, new AbortController().signal);
    expect(await readdir(directory)).toEqual(['project-1']);
  }, 30_000);

  it.each(['{}', '{"frames":[]}', '{"frames":[{"frame":2,"seen":"x","interest":1}]}', '{"frames":[{"frame":1,"seen":"","interest":1}]}', '{"frames":[{"frame":1,"seen":"x","interest":"high"}]}'])('refuses unusable notes %s', content => {
    expect(parseFrameNotes(content, 1)).toBeNull();
  });
});
