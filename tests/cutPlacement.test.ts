import { describe, expect, it } from 'vitest';
import { voiceRests } from '../src/main/editPerception';
import { planShotTimestamps } from '../src/main/videoFrameAnalysis';
import { clipEdges, rangeEdges, settleClips, settleRanges, type CutEvidence, type SourceEvidence } from '../src/shared/cutPlacement';
import { clipTimelineEndMs } from '../src/shared/timelineClipGeometry';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type MediaAsset, type PersistedTimelineClip, type TimelineDocument, type TimelineTitle } from '../src/shared/timelineTypes';

const clip = (id: string, assetId: string, timelineStartMs: number, sourceStartMs: number, sourceEndMs: number, extra: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs, sourceStartMs, sourceEndMs, sourceDurationMs: 60_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [], ...extra });
const edit = (clips: readonly PersistedTimelineClip[], extra: { audio?: readonly PersistedTimelineClip[]; over?: readonly PersistedTimelineClip[]; titles?: readonly TimelineTitle[] } = {}): TimelineDocument => ({
  schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], titles: extra.titles ?? [], tracks: [{ id: 'v', name: 'V', kind: 'video', clips }, { id: 'o', name: 'O', kind: 'video', clips: extra.over ?? [] },
    { id: 'm', name: 'M', kind: 'audio', mix: DEFAULT_AUDIO_TRACK_MIX, clips: extra.audio ?? [] }] });
const EMPTY = edit([]);
const spoken = (...pauses: readonly (readonly [number, number])[]): SourceEvidence => ({ pauses: pauses.map(([startMs, endMs]) => ({ startMs, endMs })), heard: [{ startMs: 0, endMs: 60_000 }], scenes: [] });
const seen = (...scenes: readonly number[]): SourceEvidence => ({ pauses: [], heard: [], scenes });
const evidence = (sources: Record<string, SourceEvidence>, voices: readonly string[] = [], beatsMs: readonly number[] = []): CutEvidence => ({ sources: new Map(Object.entries(sources)), voices: new Set(voices), beatsMs });
const video = (timeline: TimelineDocument) => timeline.tracks[0]!.clips;
const asset = (id: string, leftOut?: MediaAsset['leftOut']): MediaAsset => ({ id, kind: 'video', metadata: { durationMs: 60_000 }, ...(leftOut ? { leftOut } : {}) }) as unknown as MediaAsset;

describe('clips an edit placed', () => {
  it('starts and ends in the pauses beside the phrase, and keeps every neighbour touching', () => {
    const after = edit([clip('a', 'talk', 0, 10_000, 14_000), clip('b', 'talk', 4_000, 30_000, 33_000)]);
    const { timeline, moves } = settleClips(EMPTY, after, [], evidence({ talk: spoken([9_400, 9_700], [14_200, 14_600], [29_700, 29_900], [33_000, 33_400]) }, ['a', 'b']));
    const [a, b] = video(timeline);
    expect([a!.sourceStartMs, a!.sourceEndMs]).toEqual([9_620, 14_320]);
    expect(b!.timelineStartMs).toBe(clipTimelineEndMs(a!));
    expect([b!.sourceStartMs, b!.sourceEndMs]).toEqual([29_820, expect.any(Number)]);
    expect(moves.map(move => move.to)).toEqual(['pause', 'pause', 'pause']);
    for (const item of video(timeline)) expect(Math.abs(item.timelineStartMs - after.tracks[0]!.clips.find(other => other.id === item.id)!.timelineStartMs)).toBeLessThanOrEqual(1_000);
  });
  it('leaves a cut alone that is quiet already, was there before, or has no pause near', () => {
    const after = edit([clip('a', 'talk', 0, 10_000, 14_000)]);
    expect(settleClips(EMPTY, after, [], evidence({ talk: spoken([9_900, 10_100], [13_900, 14_100]) }, ['a'])).timeline).toBe(after);
    expect(settleClips(EMPTY, after, [], evidence({ talk: spoken([5_000, 5_500], [18_000, 18_500]) }, ['a'])).timeline).toBe(after);
    expect(clipEdges(after, after)).toEqual([]);
    expect(clipEdges(EMPTY, after)).toHaveLength(2);
    // A split that takes nothing out is not a cut anybody hears.
    expect(clipEdges(edit([clip('x', 'talk', 0, 0, 60_000)]), edit([clip('x', 'talk', 0, 0, 5_000), clip('y', 'talk', 5_000, 5_000, 60_000)]))).toEqual([]);
  });
  it('cuts to the beat when nobody speaks, without changing what comes later', () => {
    const after = edit([clip('a', 'gym', 0, 10_000, 12_000), clip('b', 'gym', 2_000, 20_000, 22_000), clip('c', 'gym', 4_000, 30_000, 32_000)], { audio: [clip('song', 'song', 0, 0, 6_000)] });
    const { timeline, moves } = settleClips(EMPTY, after, [], evidence({ gym: seen() }, [], [1_900, 4_120, 5_900]));
    expect(video(timeline).map(item => item.timelineStartMs)).toEqual([0, 1_900, 4_120]);
    expect(moves).toEqual([{ atMs: 1_900, byMs: -100, to: 'beat' }, { atMs: 4_120, byMs: 120, to: 'beat' }]);
    // The song ends with the last clip, so that end stays: no picture would be left under the music.
    expect(clipTimelineEndMs(video(timeline)[2]!)).toBe(6_000);
    expect(timeline.tracks[2]).toEqual(after.tracks[2]);
  });
  it('does not take a beat over a word', () => {
    const after = edit([clip('a', 'talk', 0, 10_000, 12_000), clip('b', 'gym', 2_000, 20_000, 22_000)]);
    const { moves } = settleClips(EMPTY, after, [], evidence({ talk: spoken([9_900, 10_100], [12_300, 12_700]), gym: seen() }, ['a'], [1_900]));
    expect(moves).toEqual([{ atMs: 2_420, byMs: 420, to: 'pause' }]);
  });
  it('drops the flash of another shot at either edge', () => {
    const { timeline } = settleClips(EMPTY, edit([clip('a', 'film', 0, 10_000, 14_000), clip('b', 'film', 4_000, 30_000, 33_000)]), [], evidence({ film: seen(10_120, 13_900) }));
    expect(video(timeline)[0]).toMatchObject({ sourceStartMs: 10_120, sourceEndMs: 13_900 });
    expect(video(timeline)[1]!.timelineStartMs).toBe(3_780);
  });
  it('drops a flash in a quiet place too, but not at the price of a word', () => {
    const after = edit([clip('a', 'talk', 0, 10_000, 14_000)]), quiet = spoken([9_900, 10_300], [13_900, 14_100]);
    expect(video(settleClips(EMPTY, after, [], evidence({ talk: { ...quiet, scenes: [10_120] } }, ['a'])).timeline)[0]!.sourceStartMs).toBe(10_120);
    expect(settleClips(EMPTY, after, [], evidence({ talk: { ...quiet, scenes: [13_800] } }, ['a'])).moves).toEqual([]);
  });
  it('never shows a part that was left out', () => {
    const after = edit([clip('a', 'talk', 0, 10_000, 14_000)]), found = evidence({ talk: spoken([9_400, 9_700], [14_200, 14_600]) }, ['a']);
    const { timeline } = settleClips(EMPTY, after, [asset('talk', [{ startMs: 9_000, endMs: 10_000 }, { startMs: 14_000, endMs: 15_000 }] as unknown as MediaAsset['leftOut'])], found);
    expect(video(timeline)[0]).toMatchObject({ sourceStartMs: 10_000, sourceEndMs: 14_000 });
  });
  it('stays put where another track cuts, a transition joins or keyframes hold a clip', () => {
    const clips = [clip('a', 'gym', 0, 10_000, 12_000), clip('b', 'gym', 2_000, 20_000, 22_000)], beat = evidence({ gym: seen() }, [], [1_900]);
    expect(settleClips(EMPTY, edit(clips, { over: [clip('o', 'other', 2_000, 0, 1_000)] }), [], beat).moves).toEqual([]);
    expect(settleClips(EMPTY, { ...edit(clips), transitions: [{ fromClipId: 'a', toClipId: 'b', type: 'crossfade', durationMs: 300 }] }, [], beat).moves).toEqual([]);
    expect(settleClips(EMPTY, edit([clips[0]!, { ...clips[1]!, keyframes: [{ property: 'scale', interpolation: 'linear', timelineTimeMs: 2_000, value: 1 }] }]), [], beat).moves).toEqual([]);
  });
  it('moves detached sound and titles along with their picture', () => {
    const titles = [{ id: 't', text: 'Hi', timelineStartMs: 0, timelineEndMs: 4_000, sizePx: 80, color: '#ffffff', positionX: 0, positionY: 0 }];
    const after = edit([clip('a', 'talk', 0, 10_000, 14_000), clip('b', 'gym', 4_000, 0, 3_000)], { audio: [clip('sound', 'talk', 0, 10_000, 14_000)], titles });
    const { timeline } = settleClips(EMPTY, after, [], evidence({ talk: spoken([9_900, 10_100], [14_200, 14_600]), gym: seen() }, ['sound']));
    expect(video(timeline)[0]).toMatchObject({ sourceEndMs: 14_320 });
    expect(timeline.tracks[2]!.clips[0]).toMatchObject({ sourceStartMs: 10_000, sourceEndMs: 14_320 });
    expect(timeline.titles![0]!.timelineEndMs).toBe(4_320);
  });
  it('keeps a trimmed start in its place on the timeline', () => {
    const before = edit([clip('a', 'talk', 0, 0, 5_000), clip('b', 'talk', 8_000, 10_000, 20_000)]), after = edit([before.tracks[0]!.clips[0]!, clip('b', 'talk', 10_000, 12_000, 20_000)]);
    const { timeline } = settleClips(before, after, [], evidence({ talk: spoken([11_500, 11_800]) }, ['b']));
    expect(video(timeline)[1]).toMatchObject({ timelineStartMs: 9_720, sourceStartMs: 11_720, sourceEndMs: 20_000 });
  });
  it('keeps clips in order, touching and inside their files whatever is measured', () => {
    let seed = 7;
    const random = (most: number): number => { seed = (seed * 16_807) % 2_147_483_647; return seed % most; };
    for (let round = 0; round < 400; round += 1) {
      let at = 0;
      const clips = Array.from({ length: 6 }, (_, index) => { const from = random(55_000), length = 250 + random(4_000), speed = [1, 1, 2, 0.5][random(4)]!, gap = random(3) === 0 ? random(900) : 0;
        const made = clip(`c${index}`, `s${random(3)}`, at + gap, from, Math.min(60_000, from + length), { effects: { ...DEFAULT_CLIP_EFFECTS, speed } }); at = clipTimelineEndMs(made); return made; });
      const sources = Object.fromEntries(['s0', 's1', 's2'].map(id => [id, { ...spoken(...Array.from({ length: 40 }, (_, index) => { const start = index * 1_500 + random(900); return [start, start + 130 + random(400)] as const; })), scenes: Array.from({ length: 60 }, () => random(60_000)), ...(random(3) === 0 ? { heard: [] } : {}) }]));
      const after = edit(clips, { audio: [clip('song', 'song', 0, 0, Math.min(60_000, Math.round(at)))] });
      const { timeline } = settleClips(EMPTY, after, [], evidence(sources, clips.map(item => item.id), Array.from({ length: 60 }, (_, index) => index * 470)));
      const settled = [...video(timeline)].sort((left, right) => left.timelineStartMs - right.timelineStartMs);
      expect(settled.map(item => item.id)).toEqual(clips.map(item => item.id));
      for (const [index, item] of settled.entries()) {
        const old = clips[index]!, next = settled[index + 1];
        expect(item.sourceStartMs).toBeGreaterThanOrEqual(0); expect(item.sourceEndMs).toBeLessThanOrEqual(60_000);
        expect(clipTimelineEndMs(item) - item.timelineStartMs).toBeGreaterThan((clipTimelineEndMs(old) - old.timelineStartMs) * 0.49);
        expect(Math.abs(clipTimelineEndMs(item) - clipTimelineEndMs(old))).toBeLessThanOrEqual(1_001);
        if (next) { const gap = next.timelineStartMs - clipTimelineEndMs(item); expect(gap).toBeGreaterThan(-0.01); if (Math.abs(clips[index + 1]!.timelineStartMs - clipTimelineEndMs(old)) < 1) expect(gap).toBeLessThan(0.01); }
      }
    }
  });
});

describe('parts of a timeline that are kept', () => {
  const timeline = edit([clip('a', 'talk', 0, 0, 60_000)]);
  it('moves both ends to a pause and says where the cuts are now', () => {
    const ranges = [{ startMs: 5_000, endMs: 9_000 }, { startMs: 20_000, endMs: 25_000 }];
    const { ranges: settled, moves } = settleRanges(timeline, ranges, evidence({ talk: spoken([4_300, 4_600], [9_700, 10_000], [19_800, 20_300], [24_500, 24_800]) }, ['a']));
    expect(settled).toEqual([{ startMs: 4_520, endMs: 9_820 }, { startMs: 20_000, endMs: 24_620 }]);
    expect(moves).toEqual([{ atMs: 0, byMs: -480, to: 'pause' }, { atMs: 5_300, byMs: 820, to: 'pause' }, { atMs: 9_920, byMs: -380, to: 'pause' }]);
  });
  it('keeps a length that was asked for', () => {
    const { ranges } = settleRanges(timeline, [{ startMs: 5_000, endMs: 20_000, fixed: true }], evidence({ talk: spoken([4_300, 4_600], [20_500, 20_800]) }, ['a']));
    expect(ranges).toEqual([{ startMs: 4_520, endMs: 19_520 }]);
  });
  it('does not touch the ends of the video, joined parts or cuts that exist', () => {
    expect(rangeEdges(timeline, [{ startMs: 0, endMs: 5_000 }, { startMs: 5_000, endMs: 60_000 }])).toEqual([]);
    expect(rangeEdges(edit([clip('a', 'talk', 0, 0, 5_000), clip('b', 'talk', 5_000, 9_000, 14_000)]), [{ startMs: 5_000, endMs: 10_000 }])).toEqual([]);
  });
  it('never lets two parts overlap', () => {
    const { ranges } = settleRanges(timeline, [{ startMs: 5_000, endMs: 9_000 }, { startMs: 9_300, endMs: 15_000 }], evidence({ talk: spoken([4_900, 5_100], [9_600, 9_900], [8_300, 8_500], [14_900, 15_100]) }, ['a']));
    expect(ranges[1]!.startMs).toBeGreaterThanOrEqual(ranges[0]!.endMs);
  });
});

describe('where a voice rests', () => {
  const levels = [...Array(100).fill(-20), ...Array(30).fill(-55), ...Array(100).fill(-20), ...Array(5).fill(-55), ...Array(65).fill(-20)] as number[];
  it('finds gaps in the sound, and does not take a gap between syllables for one', () => {
    expect(voiceRests(levels, 5_000, null)).toEqual({ pauses: [{ startMs: 6_000, endMs: 6_300 }], heard: [{ startMs: 5_000, endMs: 8_000 }] });
  });
  it('hears nobody in steady noise, or where a transcript has no words', () => {
    expect(voiceRests(Array(600).fill(-18) as number[], 0, null)).toEqual({ pauses: [], heard: [] });
    expect(voiceRests(levels, 5_000, [{ startMs: 20_000, endMs: 20_300 }])).toEqual({ pauses: [], heard: [] });
  });
  it('takes the gaps between words when the room is as loud as the voice', () => {
    const { pauses, heard } = voiceRests(Array(600).fill(-18) as number[], 0, [{ startMs: 1_000, endMs: 1_400 }, { startMs: 1_450, endMs: 2_000 }, { startMs: 2_600, endMs: 3_000 }]);
    expect(pauses).toEqual([{ startMs: 0, endMs: 1_000 }, { startMs: 2_000, endMs: 2_600 }, { startMs: 3_000, endMs: 6_000 }]);
    expect(heard).toEqual([{ startMs: 500, endMs: 3_500 }]);
  });
});

describe('frames of every shot', () => {
  const range = { startMs: 0, endMs: 60_000 }, even = Array.from({ length: 6 }, (_, index) => 5_000 + index * 10_000);
  it('keeps even steps without a cut', () => { expect(planShotTimestamps(even, range, [])).toBe(even); });
  it('shows a short shot that even steps would miss, and gives the rest to the long ones', () => {
    expect(planShotTimestamps(even, range, [20_500, 23_500])).toEqual([5_125, 15_375, 22_000, 29_583, 41_750, 53_917]);
    expect(planShotTimestamps(even, range, Array.from({ length: 20 }, (_, index) => 2_900 * (index + 1)))).toHaveLength(6);
  });
});
