import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { ProjectStore } from '../src/main/projectStore';
import { joinRanges, leftOutOnTimeline, outsideRanges, parseLeftOut, timelineWithoutLeftOut, touchesLeftOut, usableRanges } from '../src/shared/leftOut';
import { fairShare, sourceOfClip, usableClips } from '../src/shared/usableFootage';
import { clipTimelineEndMs } from '../src/shared/timelineClipGeometry';
import { DEFAULT_CLIP_EFFECTS, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const at = (...ranges: (readonly [number, number])[]) => ranges.map(([startMs, endMs]) => ({ startMs, endMs }));
const asset = (id: string, leftOut?: readonly (readonly [number, number])[], more: object = {}): MediaAsset => ({ id, displayName: `${id}.mp4`, kind: 'video', metadata: { durationMs: 20_000, width: 1920, height: 1080 }, ...(leftOut ? { leftOut: at(...leftOut) } : {}), ...more }) as unknown as MediaAsset;
const clip = (id: string, assetId: string, timelineStartMs: number, sourceStartMs: number, sourceEndMs: number, more: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip => ({ id, assetId, timelineStartMs, sourceStartMs, sourceEndMs, sourceDurationMs: 20_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...more });
const timeline = (video: readonly PersistedTimelineClip[], audio: readonly PersistedTimelineClip[] = [], duckDb = 0): TimelineDocument => ({ schemaVersion: 3, transitions: [], titles: [], tracks: [
  { id: 'v', name: 'Video', kind: 'video', clips: video }, { id: 'm', name: 'Music', kind: 'audio', mix: { gainDb: 0, pan: 0, muted: false, ...(duckDb ? { duckDb } : {}) }, clips: audio }] } as unknown as TimelineDocument);
const played = (document: TimelineDocument | null, track = 0) => document!.tracks[track]!.clips.map(item => [item.assetId, Math.round(item.timelineStartMs), Math.round(clipTimelineEndMs(item)), Math.round(item.sourceStartMs), Math.round(item.sourceEndMs)]);

describe('parts of a file that are left out', () => {
  it('reads only ordered whole times, so a damaged project says so', () => {
    expect(parseLeftOut(at([0, 5], [5, 9]))).toEqual(at([0, 5], [5, 9]));
    for (const wrong of [null, [], at([5, 5]), at([5, 9], [8, 12]), at([-1, 5]), at([0.5, 5]), [{ startMs: 0, endMs: 5, more: 1 }], [{ startMs: 0 }]]) expect(parseLeftOut(wrong)).toBeNull();
  });
  it('joins and turns ranges around', () => {
    expect(joinRanges(at([10, 20], [0, 5], [18, 30], [33, 40]), 3)).toEqual(at([0, 5], [10, 40]));
    expect(outsideRanges(at([0, 5], [10, 40]), 50)).toEqual(at([5, 10], [40, 50]));
    expect(usableRanges(asset('a', [[5_000, 20_000]]))).toEqual(at([0, 5_000]));
    expect(touchesLeftOut(asset('a', [[5_000, 6_000]]), 6_000, 7_000)).toBe(false);
    expect(touchesLeftOut(asset('a', [[5_000, 6_000]]), 5_999, 7_000)).toBe(true);
  });
});

describe('a timeline with left-out parts', () => {
  const marked = [asset('a', [[4_000, 8_000]]), asset('b'), asset('song', undefined, { kind: 'audio' })];
  it('knows where they play, also in a trimmed clip at another speed', () => {
    expect(leftOutOnTimeline(timeline([clip('1', 'a', 1_000, 2_000, 12_000)]), marked)).toEqual(at([3_000, 7_000]));
    expect(leftOutOnTimeline(timeline([clip('1', 'a', 1_000, 0, 12_000, { effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } })]), marked)).toEqual(at([3_000, 5_000]));
    expect(leftOutOnTimeline(timeline([clip('1', 'a', 0, 8_000, 12_000), clip('2', 'b', 4_000, 0, 5_000)]), marked)).toEqual([]);
  });
  it('exports without them, closes the gap, and stays the same object when there are none', () => {
    const whole = timeline([clip('1', 'a', 0, 1_000, 11_000), clip('2', 'b', 10_000, 0, 5_000)]);
    expect(played(timelineWithoutLeftOut(whole, marked))).toEqual([['a', 0, 3_000, 1_000, 4_000], ['a', 3_000, 6_000, 8_000, 11_000], ['b', 6_000, 11_000, 0, 5_000]]);
    expect(timelineWithoutLeftOut(whole, [asset('a'), asset('b')])).toBe(whole);
  });
  it('lets ducked music play on and cuts other sound with the picture', () => {
    const video = [clip('1', 'a', 0, 0, 12_000)], song = [clip('m', 'song', 0, 0, 12_000)];
    expect(played(timelineWithoutLeftOut(timeline(video, song, 12), marked), 1)).toEqual([['song', 0, 8_000, 0, 8_000]]);
    expect(played(timelineWithoutLeftOut(timeline(video, song), marked), 1).map(item => item.slice(3))).toEqual([[0, 4_000], [8_000, 12_000]]);
  });
  it('skips the whole time of a photo, and says when nothing remains', () => {
    const photo = asset('p', [[0, 1]], { kind: 'image' });
    expect(played(timelineWithoutLeftOut(timeline([clip('1', 'p', 0, 0, 3_000), clip('2', 'b', 3_000, 0, 5_000)]), [photo, ...marked]))).toEqual([['b', 0, 5_000, 0, 5_000]]);
    expect(timelineWithoutLeftOut(timeline([clip('1', 'a', 0, 5_000, 7_000)]), marked)).toBeNull();
    // Music alone is no video.
    expect(timelineWithoutLeftOut(timeline([clip('1', 'a', 0, 5_000, 7_000)], [clip('m', 'song', 0, 0, 12_000)], 12), marked)).toBeNull();
  });
});

describe('stretches used as clips', () => {
  it('names each stretch, and leaves the id of an untouched file alone', () => {
    const clips = usableClips([asset('a', [[4_000, 8_000], [9_000, 12_000]]), asset('b')], 2_000);
    expect(clips.map(item => [item.assetId, item.name, item.durationMs])).toEqual([['a@0', 'a.mp4 from 0:00', 4_000], ['a@12000', 'a.mp4 from 0:12', 8_000], ['b', 'b.mp4', 20_000]]);
    expect(clips.map(item => sourceOfClip(item.assetId))).toEqual([{ assetId: 'a', fromMs: 0 }, { assetId: 'a', fromMs: 12_000 }, { assetId: 'b', fromMs: 0 }]);
  });
  it('gives every file a turn before a second stretch of the same one', () => {
    const clips = usableClips([asset('a', [[4_000, 8_000]]), asset('b', [[3_000, 6_000]]), asset('c')], 2_000);
    expect(fairShare(clips, 3).map(item => item.assetId)).toEqual(['a@8000', 'b@6000', 'c']);
    expect(fairShare(clips, 9)).toBe(clips);
  });
});

it('keeps the marks in a saved project, and refuses damaged ones instead of forgetting them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openscene-left-out-'));
  try {
    const projects = new ProjectStore(root), library = new AssetLibraryStore(root, projects), { id } = await projects.create({ name: 'Gym' }), source = join(root, 'a.mp4');
    await writeFile(source, 'video');
    const file = await library.import({ projectId: id, sourcePath: source, displayName: 'a.mp4', kind: 'video', mimeType: 'video/mp4' });
    expect((await projects.open(id))!.assets[0]).not.toHaveProperty('leftOut');
    await projects.saveLeftOut(id, new Map([[file.id, at([4_000, 8_000])]]));
    // Reading the length of the file again, or saving the timeline, does not touch them.
    await library.updateMetadata({ projectId: id, assetId: file.id, durationMs: 20_000, width: 1920, height: 1080 });
    await projects.saveTimeline(id, (await projects.open(id))!.timeline);
    expect((await projects.open(id))!.assets[0]!.leftOut).toEqual(at([4_000, 8_000]));
    const path = join(await projects.resolveDirectory(id), 'project.json'), saved = await readFile(path, 'utf8');
    await writeFile(path, saved.replace('4000', '9000'));
    expect(await projects.open(id).catch(() => null)).toBeNull();
    await writeFile(path, saved);
    await projects.saveLeftOut(id, new Map([[file.id, null]]));
    expect((await projects.open(id))!.assets[0]).not.toHaveProperty('leftOut');
  } finally { await rm(root, { recursive: true, force: true }); }
});
