import { describe, expect, it } from 'vitest';
import { groupPeople, trackFaces, type FaceLook, type SeenFace } from '../src/shared/peopleGrouping';
import { parsePeopleRemoveInput, parsePeopleScanInput, planRemoval, timelineWithoutPeople, type CleanPiece, type FaceStretch, type RemovalChoice } from '../src/shared/peopleRemoval';
import { DEFAULT_CLIP_EFFECTS, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';
import { clipTimelineEndMs } from '../src/shared/timelineClipGeometry';

/** People as directions: the same number is the same person, and `like` turns one towards another. */
const identity = (person: number, like?: readonly [number, number]): Float32Array => {
  const values = new Float32Array(16); values[person] = 1;
  if (like) { values[person] = Math.sqrt(1 - like[1] ** 2); values[like[0]] = like[1]; }
  return values;
};
const face = (person: number, x = 0.4, clear = 1, more: Partial<SeenFace> = {}): SeenFace => ({ x, y: 0.2, width: 0.1, height: 0.2, clear, identity: identity(person), ...more });
const looks = (count: number, at: (index: number) => readonly SeenFace[], from = 0): FaceLook[] => Array.from({ length: count }, (_, index) => ({ timeMs: from + index * 250, faces: at(index) }));

describe('who is who', () => {
  it('follows two faces that move, and knows them again in another clip', () => {
    const first = trackFaces(0, looks(8, index => [face(1, 0.1 + index * 0.02), face(2, 0.7 - index * 0.02)])), second = trackFaces(1, looks(5, () => [face(2, 0.2)]));
    expect(first).toHaveLength(2);
    const { people, unclear } = groupPeople([...first, ...second]);
    expect(people.map(person => person.tracks.map(track => track.clip))).toEqual([[0, 1], [0]]);
    expect(unclear).toEqual([]);
  });

  it('keeps people apart when a cut puts one in the place of another', () => {
    expect(trackFaces(0, looks(8, index => [face(index < 4 ? 1 : 2)])).map(track => track.faces.length)).toEqual([4, 4]);
  });

  it('bridges a hand before the face, and not a longer absence', () => {
    expect(trackFaces(0, looks(8, index => index === 3 || index === 4 ? [] : [face(1)])).map(track => track.faces.length)).toEqual([3, 3]);
    expect(trackFaces(0, looks(8, index => index === 3 ? [] : [face(1)])).map(track => track.faces.length)).toEqual([7]);
  });

  it('calls a blurred face theirs only in a clip where that person is seen for sure', () => {
    const vague = (): SeenFace => face(5, 0.8, 0.1, { identity: identity(5, [1, 0.25]) });
    const sure = trackFaces(0, looks(6, () => [face(1)])), same = trackFaces(0, looks(2, () => [vague()], 5_000)), other = trackFaces(1, looks(2, () => [vague()]));
    expect(groupPeople([...sure, ...same, ...other]).unclear.map(item => [item.track.clip, item.maybe])).toEqual([[0, 0], [1, null]]);
  });

  it('never makes a person out of blurred faces alone', () => {
    const { people, unclear } = groupPeople(trackFaces(0, looks(12, () => [face(3, 0.4, 0.4)])));
    expect(people).toEqual([]);
    expect(unclear).toHaveLength(1);
  });
});

const clips = [{ assetId: 'a', name: 'a.mp4', durationMs: 20_000 }, { assetId: 'b', name: 'b.mp4', durationMs: 10_000 }, { assetId: 'photo', name: 'p.jpg', durationMs: null }];
const stretch = (clip: number, startMs: number, endMs: number, more: Partial<FaceStretch> = {}): FaceStretch => ({ clip, startMs, endMs, size: 0.2, sure: true, ...more });
const all: RemovalChoice = { clips: clips.map(clip => ({ assetId: clip.assetId, people: ['p'] })), background: true, doubtful: true };
const plan = (stretches: readonly FaceStretch[], choice: Partial<RemovalChoice> = {}) => planRemoval({ clips, people: [{ id: 'p', pictures: [], looks: [], stretches }, { id: 'other', pictures: [], looks: [], stretches: [stretch(1, 0, 9_000)] }] }, { ...all, ...choice });

describe('what is cut', () => {
  it('cuts with room on both sides and leaves other people and clips alone', () => {
    const [first, second, photo] = plan([stretch(0, 5_000, 7_000)]);
    expect(first).toEqual({ assetId: 'a', cuts: [{ startMs: 4_650, endMs: 7_350 }], kept: [{ startMs: 0, endMs: 4_650 }, { startMs: 7_350, endMs: 20_000 }] });
    expect(second).toEqual({ assetId: 'b', cuts: [], kept: [{ startMs: 0, endMs: 10_000 }] });
    expect(photo!.cuts).toEqual([]);
  });
  it('also cuts what is left between two moments with the same face, and scraps at the ends', () => {
    expect(plan([stretch(0, 1_200, 5_000), stretch(0, 8_000, 12_000), stretch(0, 16_000, 18_900)])[0]!.cuts).toEqual([{ startMs: 0, endMs: 12_350 }, { startMs: 15_650, endMs: 20_000 }]);
  });
  it('leaves small faces in the background when asked to, and doubtful ones', () => {
    const seen = [stretch(0, 5_000, 6_000, { size: 0.03 }), stretch(1, 3_000, 4_000, { sure: false })];
    expect(plan(seen).map(item => item.cuts.length)).toEqual([1, 1, 0]);
    expect(plan(seen, { background: false }).map(item => item.cuts.length)).toEqual([0, 1, 0]);
    expect(plan(seen, { doubtful: false }).map(item => item.cuts.length)).toEqual([1, 0, 0]);
  });
  it('takes one person out of one clip and somebody else out of another', () => {
    const seen = [stretch(0, 5_000, 7_000), stretch(1, 9_500, 9_800)];
    expect(plan(seen, { clips: [{ assetId: 'a', people: ['p'] }] }).map(item => item.cuts.length)).toEqual([1, 0, 0]);
    expect(plan(seen, { clips: [{ assetId: 'a', people: ['p'] }, { assetId: 'b', people: ['other'] }] }).map(item => item.cuts)).toEqual([[{ startMs: 4_650, endMs: 7_350 }], [{ startMs: 0, endMs: 9_350 + 650 }], []]);
    expect(plan(seen, { clips: [{ assetId: 'a', people: ['other'] }] }).every(item => item.cuts.length === 0)).toBe(true);
  });
  it('takes a photo and a whole clip out', () => {
    expect(plan([stretch(2, 0, 0), stretch(1, 200, 9_800)]).map(item => item.kept.length)).toEqual([1, 0, 0]);
  });
  it('refuses what the page never sends', () => {
    expect(parsePeopleRemoveInput({ scanId: 's', choice: all })).toEqual({ scanId: 's', choice: all });
    for (const wrong of [null, {}, { scanId: '../x', choice: all }, { scanId: 's', choice: { ...all, clips: [] } }, { scanId: 's', choice: { ...all, clips: [{ assetId: 'a', people: [] }] } }, { scanId: 's', choice: { ...all, clips: [all.clips[0], all.clips[0]] } }, { scanId: 's', choice: { people: ['p'], background: true, doubtful: true } }, { scanId: 's', choice: { ...all, background: 1 } }, { scanId: 's', choice: all, more: 1 }]) expect(parsePeopleRemoveInput(wrong)).toBeNull();
    expect(parsePeopleScanInput({ projectId: 'p' })).toEqual({ projectId: 'p' });
    expect(parsePeopleScanInput({ projectId: 'a/b' })).toBeNull();
  });
});

const clip = (id: string, assetId: string, timelineStartMs: number, sourceStartMs: number, sourceEndMs: number, more: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip => ({ id, assetId, timelineStartMs, sourceStartMs, sourceEndMs, sourceDurationMs: 20_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [], ...more });
const timeline = (video: readonly PersistedTimelineClip[], audio: readonly PersistedTimelineClip[] = [], duckDb = 0): TimelineDocument => ({ schemaVersion: 3, transitions: [], titles: [], tracks: [
  { id: 'v', name: 'Video', kind: 'video', clips: video }, { id: 'm', name: 'Music', kind: 'audio', mix: { gainDb: 0, pan: 0, muted: false, ...(duckDb ? { duckDb } : {}) }, clips: audio }] } as unknown as TimelineDocument);
const piece = (id: string, startMs: number, endMs: number, durationMs = endMs - startMs + 50): CleanPiece => ({ startMs, endMs, asset: { id, metadata: { durationMs } } as MediaAsset });
const onVideo = (document: TimelineDocument) => document.tracks[0]!.clips.map(item => [item.assetId, Math.round(item.timelineStartMs), Math.round(clipTimelineEndMs(item)), Math.round(item.sourceStartMs), Math.round(item.sourceEndMs)]);

describe('the edit without them', () => {
  const pieces = new Map([['a', [piece('a1', 0, 4_000), piece('a2', 8_000, 20_000)]]]);
  it('closes the gap and plays the new files from the right place', () => {
    expect(onVideo(timelineWithoutPeople(timeline([clip('1', 'a', 0, 1_000, 11_000), clip('2', 'b', 10_000, 0, 5_000)]), pieces))).toEqual([['a1', 0, 3_000, 1_000, 4_000], ['a2', 3_000, 6_000, 0, 3_000], ['b', 6_000, 11_000, 0, 5_000]]);
  });
  it('follows a clip that plays at another speed', () => {
    const fast = clip('1', 'a', 0, 0, 12_000, { effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } });
    expect(onVideo(timelineWithoutPeople(timeline([fast]), pieces))).toEqual([['a1', 0, 2_000, 0, 4_000], ['a2', 2_000, 4_000, 0, 4_000]]);
  });
  it('lets ducked music play on and cuts other sound with the picture', () => {
    const video = [clip('1', 'a', 0, 0, 12_000)], song = [clip('m', 'song', 0, 0, 12_000)];
    expect(timelineWithoutPeople(timeline(video, song, 12), pieces).tracks[1]!.clips.map(item => [item.sourceStartMs, item.sourceEndMs])).toEqual([[0, 8_000]]);
    expect(timelineWithoutPeople(timeline(video, song), pieces).tracks[1]!.clips.map(item => [item.sourceStartMs, item.sourceEndMs])).toEqual([[0, 4_000], [8_000, 12_000]]);
  });
  it('empties the timeline when nothing on it stays, and leaves an empty one as it is', () => {
    expect(onVideo(timelineWithoutPeople(timeline([clip('1', 'a', 0, 5_000, 7_000)]), pieces))).toEqual([]);
    expect(onVideo(timelineWithoutPeople(timeline([]), pieces))).toEqual([]);
    expect(onVideo(timelineWithoutPeople(timeline([clip('1', 'b', 500, 0, 2_000)]), pieces))).toEqual([['b', 500, 2_500, 0, 2_000]]);
  });
});
