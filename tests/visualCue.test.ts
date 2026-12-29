import { execFile } from 'node:child_process';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AIMessage } from '@langchain/core/messages';
import { describe, expect, it, vi } from 'vitest';
import { measureExportedFile } from '../src/main/exportMeasurement';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import type { FootageModel } from '../src/main/footageIndex';
import { extractVideoSection } from '../src/features/shorts/main/videoSection';
import { findCueClips, parseLooks, parseSecondLooks, VisualCueError, type FindCueClipsInput } from '../src/main/visualCueFinder';
import { buildShortsTimeline } from '../src/features/shorts/shared/shortsRecipe';
import type { ShortsRecipe } from '../src/features/shorts/shared/shortsTypes';
import { parseShortsAction, parseShortsStart } from '../src/features/shorts/shared/shortsValidators';
import type { MediaAsset } from '../src/shared/timelineTypes';
import { cueClipRange, cueCropFocus, findCueRuns, planCueLooks, planEdgeLooks, type CueFrame } from '../src/shared/visualCue';

const frame = (second: number, match: CueFrame['match']): CueFrame => ({ timeMs: second * 1000, match, seen: `at ${second}` });
const seconds = (range: { startMs: number; endMs: number }) => [range.startMs / 1000, range.endMs / 1000];

describe('visual cue rules', () => {
  it('covers any length evenly with a bounded number of looks, then adds the busiest moments of a long recording', () => {
    expect(planCueLooks(60_000, [])).toHaveLength(15);
    const hour = planCueLooks(3_600_000, [{ timeMs: 1_815_000, activity: 1 }, { timeMs: 1_000, activity: 0.1 }]);
    expect(hour).toHaveLength(241);
    expect(hour).toContain(1_815_000);
    expect(hour.every((time, index) => index === 0 || time > hour[index - 1]!)).toBe(true);
    expect(Math.max(...hour)).toBeLessThan(3_600_000);
  });

  it('keeps sets apart, bridges one misread frame and does not count a doubtful edge', () => {
    const frames = [frame(2, 'no'), frame(6, 'yes'), frame(10, 'no'), frame(14, 'yes'), frame(18, 'partly'), frame(22, 'no'), frame(26, 'no'), frame(30, 'yes'), frame(34, 'yes')];
    expect(findCueRuns(frames, 40_000).map(run => [run.before, run.startMs, run.endMs, run.after].map(time => time / 1000))).toEqual([[2, 6, 14, 18], [26, 30, 34, 40]]);
    // Fifteen seconds between looks: one that does not fit can be a whole rest.
    expect(findCueRuns([frame(0, 'yes'), frame(15, 'no'), frame(30, 'yes')], 45_000)).toHaveLength(2);
  });

  it('looks closer only where the start or end is not known well', () => {
    const [run] = findCueRuns([frame(9, 'no'), frame(10, 'yes'), frame(20, 'no')], 60_000);
    expect(planEdgeLooks(run!)).toEqual([12_000, 14_000, 16_000, 18_000]);
  });

  it('adds a little room, gives a short part more, and cuts a long one to its busiest stretch', () => {
    const [run] = findCueRuns([frame(9, 'no'), frame(10, 'yes'), frame(20, 'yes'), frame(21, 'no')], 60_000);
    expect(seconds(cueClipRange(run!, 60_000, { minMs: 3_000, maxMs: 60_000 }, [])!)).toEqual([8.7, 21.3]);
    expect(seconds(cueClipRange(run!, 60_000, { minMs: 20_000, maxMs: 60_000 }, [])!)).toEqual([5, 25]);
    // The clip before ends at 8 seconds and is not repeated.
    expect(cueClipRange(run!, 60_000, { minMs: 20_000, maxMs: 60_000 }, [], 8_000)!.startMs).toBe(8_000);
    const activity = Array.from({ length: 60 }, (_, index) => ({ timeMs: index * 1000, activity: index >= 15 && index <= 20 ? 1 : 0.1 }));
    expect(seconds(cueClipRange(run!, 60_000, { minMs: 3_000, maxMs: 5_000 }, activity)!)).toEqual([15, 20]);
    expect(seconds(cueClipRange(run!, 60_000, { minMs: 3_000, maxMs: 5_000 }, [])!)).toEqual([8.7, 13.7]);
    expect(cueClipRange(run!, 15_000, { minMs: 20_000, maxMs: 60_000 }, [])).toBeNull();
  });

  it('fills the frame around a subject that stays put and keeps the whole picture when a crop would lose it', () => {
    const wide = { width: 1920, height: 1080 }, upright = { width: 1080, height: 1920 };
    expect(cueCropFocus([{ x: 0.7, y: 0.5 }, { x: 0.72, y: 0.4 }, null], wide, upright)).toEqual({ x: 0.72, y: 0.5 });
    expect(cueCropFocus([{ x: 0.1, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.5 }], wide, upright)).toBeNull();
    expect(cueCropFocus([null, null], wide, upright)).toBeNull();
    // Between two places that both fit, instead of cutting the person in half at one of them.
    expect(cueCropFocus([{ x: 0.65, y: 0.5 }, { x: 0.65, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }], wide, upright)).toEqual({ x: 0.575, y: 0.5 });
    // Too far apart for a whole body at both.
    expect(cueCropFocus([{ x: 0.7, y: 0.5 }, { x: 0.7, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }], wide, upright)).toBeNull();
    expect(cueCropFocus([{ x: 0.02, y: 0.5 }], wide, upright)).toEqual({ x: 0.02, y: 0.5 });
    // An upright phone video loses nothing, wherever the subject is.
    expect(cueCropFocus([{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.9 }], upright, upright)).not.toBeNull();
  });

  it('builds a filled, centred timeline from a recipe with a focus and still contains one without', () => {
    const asset = { id: 'a', kind: 'video', displayName: 'A', projectRelativePath: 'assets/a.mp4', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 10_000, width: 1920, height: 1080 }, createdAt: '', updatedAt: '' } as unknown as MediaAsset;
    const recipe: ShortsRecipe = { version: 1, sourceProjectId: 'p', sourceAssetId: 'a', sourceDurationMs: 10_000, sourceSha256: 'a'.repeat(64), sourceDimensions: { width: 1920, height: 1080 }, evidenceSnapshot: [], createdAt: '',
      candidate: { id: 'c', startMs: 0, endMs: 5000, reason: 'r', evidenceIds: ['e'], context: { completeThought: true, notes: '' }, focus: { x: 0.6, y: 0.5 } }, output: { width: 1080, height: 1920, frameRate: 30, fit: 'cover' } };
    const effects = (input: ShortsRecipe) => buildShortsTimeline(asset, input).tracks.flatMap(track => track.clips)[0]!.effects;
    expect(effects(recipe).scale * 1080).toBeCloseTo(1920, 1);
    expect(effects(recipe).positionX).toBe(Math.round(-0.1 * 1920 * effects(recipe).scale));
    expect(effects({ ...recipe, output: { ...recipe.output, fit: 'contain' } }).scale).toBe(1080 / 1920);
  });

  it('accepts more and shorter clips only together with a cue', () => {
    const base = { projectId: 'p', assetId: 'a', modelId: 'm' };
    expect(parseShortsStart({ ...base, visualCue: 'squats', requestedCount: 12, maxDurationMs: 8000 })).not.toBeNull();
    expect(parseShortsStart({ ...base, requestedCount: 6 })).toBeNull();
    expect(parseShortsStart({ ...base, maxDurationMs: 8000 })).toBeNull();
    for (const bad of [{ visualCue: '  ' }, { visualCue: 'squats', requestedCount: 13 }, { visualCue: 'x'.repeat(2001) }, { wholePicture: false }]) expect(parseShortsStart({ ...base, ...bad })).toBeNull();
    expect(parseShortsAction({ jobId: 'j', candidateIds: Array.from({ length: 13 }, (_, index) => `c${index}`) }, 'candidateIds')).toBeNull();
  });
});

/** A recording where the cue is on screen during these seconds, and a model that answers from the time it was shown. */
function scene(during: readonly (readonly [number, number])[], answer?: (second: number) => { match?: string; shown?: boolean }) {
  const asked: number[] = [];
  const invoke = vi.fn(async (messages: readonly { content: unknown }[], options: { localOllamaJsonSchema?: unknown; localOllamaSteady?: boolean }) => {
    const pictures = (messages[1]!.content as { type: string; image_url?: { url: string } }[]).filter(part => part.type === 'image_url');
    return new AIMessage(JSON.stringify({ frames: pictures.map((picture, index) => {
      const second = Number(Buffer.from(picture.image_url!.url.split(',')[1]!, 'base64').toString()) / 1000;
      if (JSON.stringify(options.localOllamaJsonSchema).includes('"person"')) return { frame: index + 1, person: 'lifter', shown: answer?.(second).shown ?? true, x: 50, y: 50 };
      asked.push(second);
      return { frame: index + 1, seen: `Lifting at ${second}`, match: during.some(([from, to]) => second >= from && second <= to) ? 'yes' : 'no', ...answer?.(second) };
    }) }));
  });
  const deps = { ffmpegPath: 'ffmpeg', model: { identity: 'm', handle: { invoke } } as unknown as FootageModel, measureActivity: async () => [],
    extractFrames: async ({ timestampsMs }: { timestampsMs: readonly number[] }) => timestampsMs.map(timeMs => ({ timeMs, jpegBase64: Buffer.from(String(timeMs)).toString('base64') })) };
  const find = (more: Partial<FindCueClipsInput> = {}, signal = new AbortController().signal) => findCueClips({ filePath: 'x.mp4', durationMs: 600_000, width: 1920, height: 1080, cue: 'every set', ...more }, deps, signal);
  return { asked, invoke, deps, find };
}

describe('finding clips by cue', () => {
  it('returns every set of a ten-minute recording with its start and end within a second or so', async () => {
    const sets = [[63, 95], [201, 224], [388, 431], [560, 590]] as const;
    const { find, asked } = scene(sets);
    const result = await find();
    expect(result).toMatchObject({ status: 'completed', warnings: [] });
    expect(result.candidates).toHaveLength(4);
    for (const [index, clip] of result.candidates.entries()) {
      expect(clip.startMs / 1000).toBeGreaterThan(sets[index]![0] - 2);
      expect(clip.startMs / 1000).toBeLessThanOrEqual(sets[index]![0]);
      expect(clip.endMs / 1000).toBeGreaterThanOrEqual(sets[index]![1]);
      expect(clip.endMs / 1000).toBeLessThan(sets[index]![1] + 2);
      expect(clip.focus).toEqual({ x: 0.5, y: 0.5 });
      expect(clip.reason).toMatch(/^Lifting at/);
    }
    expect(asked.length).toBeLessThan(200);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it('never looks at or reaches into what was left out, and does not join sets across it', async () => {
    // Somebody was taken out in the middle of one set and between two others.
    const leftOut = [{ startMs: 70_000, endMs: 76_000 }, { startMs: 210_000, endMs: 400_000 }], { find, asked } = scene([[63, 95], [201, 224], [388, 431]]);
    const { candidates } = await find({ leftOut });
    for (const { startMs, endMs } of leftOut) {
      expect(asked.filter(second => second * 1000 >= startMs && second * 1000 < endMs)).toEqual([]);
      expect(candidates.filter(clip => clip.startMs < endMs && clip.endMs > startMs)).toEqual([]);
    }
    expect(candidates.map(clip => Math.round(clip.startMs / 10_000))).toEqual([6, 8, 20, 40]);
    expect(candidates[0]!.endMs).toBe(70_000);
    expect(await find({ leftOut: [{ startMs: 1_000, endMs: 599_000 }] })).toMatchObject({ candidates: [], warnings: [expect.stringContaining('Remove people')] });
  });

  it('keeps the asked number in time order and names the parts it left out', async () => {
    const result = await scene([[63, 95], [201, 224], [388, 431]]).find({ requestedCount: 2 });
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[0]!.startMs).toBeLessThan(result.candidates[1]!.startMs);
    expect(result.warnings).toEqual([expect.stringMatching(/^1 more part fits the description, near 6:\d\d\.$/)]);
  });

  it('keeps no crop when the whole picture is wanted, and asks for steady answers', async () => {
    const { find, invoke } = scene([[63, 95]]);
    expect((await find({ wholePicture: true })).candidates[0]).not.toHaveProperty('focus');
    expect(invoke.mock.calls.every(([, options]) => options.localOllamaSteady === true)).toBe(true);
  });

  it('drops a part that a second look does not confirm and takes the next one instead', async () => {
    const result = await scene([[63, 95], [201, 224]], second => second < 100 ? { shown: false } : {}).find({ requestedCount: 1 });
    expect(result.candidates.map(clip => Math.round(clip.endMs / 1000))).toEqual([225]);
    expect(result.warnings).toEqual([expect.stringMatching(/^1 part was left out because a second look did not confirm it, near 1:0\d\.$/)]);
  });

  it('keeps clips within the requested length', async () => {
    const [clip] = (await scene([[60, 300]]).find({ maxDurationMs: 15_000 })).candidates;
    expect(clip!.endMs - clip!.startMs).toBe(15_000);
  });

  it('drops a single misread frame and says when nothing fits', async () => {
    const result = await scene([], second => second === 302.5 || Math.abs(second - 302) < 0.6 ? { match: 'yes' } : {}).find();
    expect(result.candidates).toEqual([]);
    expect(result.status).toBe('insufficient-evidence');
    expect(result.warnings[0]).toMatch(/Nothing in this video/);
  });

  it('stops when cancelled and explains a model that cannot answer', async () => {
    const broken = scene([]);
    broken.invoke.mockResolvedValue(new AIMessage('no idea'));
    await expect(broken.find({ durationMs: 60_000 })).rejects.toBeInstanceOf(VisualCueError);
    const controller = new AbortController(), stopped = scene([[10, 20]]);
    stopped.invoke.mockImplementation(async () => { controller.abort(); throw new Error('aborted'); });
    await expect(stopped.find({}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(stopped.invoke).toHaveBeenCalledOnce();
  });

  it('refuses answers that name a frame that was not shown', () => {
    const look = { frame: 1, seen: 'x', match: 'yes' };
    expect(parseSecondLooks(JSON.stringify({ frames: [{ shown: true, x: 0, y: 0 }, { shown: true, x: 25, y: 60 }, { x: 101, y: 5 }] }), 3)).toEqual([{ shown: true, place: null }, { shown: true, place: { x: 0.25, y: 0.6 } }, { shown: false, place: null }]);
    expect(parseLooks(JSON.stringify({ frames: [look] }), [5000])).toEqual([{ timeMs: 5000, match: 'yes', seen: 'x' }]);
    for (const bad of [{ ...look, frame: 2 }, { ...look, match: 'maybe' }, { ...look, seen: ' ' }]) expect(parseLooks(JSON.stringify({ frames: [bad] }), [5000])).toBeNull();
    expect(parseLooks(JSON.stringify({ frames: [look, look] }), [5000, 6000])).toBeNull();
  });
});

it('cuts a part at the exact time, upright when the phone was, and cleans up', async () => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
  const run = promisify(execFile), root = await mkdtemp(join(tmpdir(), 'openscene-cue-'));
  try {
    const plain = join(root, 'plain.mp4'), turned = join(root, 'turned.mp4');
    // White from exactly 7.0 seconds, with one keyframe at the start only.
    await run(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=10:d=12', '-f', 'lavfi', '-i', 'sine=d=12', '-vf', "drawbox=color=white:t=fill:enable='gte(t,7)'", '-c:v', 'libx264', '-g', '999', '-pix_fmt', 'yuv420p', '-c:a', 'aac', plain]);
    await run(ffmpeg.executablePath, ['-v', 'error', '-display_rotation', '90', '-i', plain, '-c', 'copy', turned]);
    const section = await extractVideoSection(ffmpeg.executablePath, turned, { startMs: 5000, endMs: 9000 }, new AbortController().signal);
    const measured = await measureExportedFile({ ffmpegPath: ffmpeg.executablePath, filePath: section.path });
    expect(measured).toMatchObject({ widthPx: 180, heightPx: 320, hasSoundTrack: true });
    expect(Math.abs(measured!.durationMs - 4000)).toBeLessThan(150);
    const light = async (at: string) => (await run(ffmpeg.executablePath, ['-v', 'error', '-ss', at, '-i', section.path, '-frames:v', '1', '-vf', 'scale=1:1', '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer' })).stdout[0]!;
    expect(await light('1.8')).toBeLessThan(40);
    expect(await light('2.1')).toBeGreaterThan(200);
    await section.discard();
    await expect(access(section.path)).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30_000);
