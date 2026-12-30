import { describe, expect, it } from 'vitest';
import { LEVEL_HOP_MS, songStartAt } from '../src/shared/audioRhythm';
import { arrangementProblems, placeApart, type ArrangedTurn, type ArrangementLimits } from '../src/features/reels/shared/reelArrangement';
import { calmStays, onSongBeats, planReelTemplate, type ClipFacts } from '../src/features/reels/shared/reelTemplates';

const turn = (clip: number, second: number, more: Partial<ArrangedTurn> = {}): ArrangedTurn => ({ assetId: `clip-${clip}`, timeMs: second * 1_000, stay: 'usual', why: `Clip ${clip} at ${second}`, ...more });
const limits: ArrangementLimits = { stayMs: { short: 1_000, usual: 2_000, long: 4_000 }, pairMs: 4_000, beatMs: 500, wantedMs: 12_000, hitAtMs: 20_000, earliestStartMs: 16_000, songMs: 60_000 };
const offered = [0, 1, 2, 3, 4].flatMap(clip => [4, 11, 19].map(second => ({ assetId: `clip-${clip}`, timeMs: second * 1_000, dead: clip === 4 })));
const good = [turn(3, 4), turn(0, 4), turn(0, 11), turn(2, 4), turn(1, 4)];

describe('an order chosen for a song', () => {
  it('is taken when every moment is known and the length and the hit fit', () => {
    expect(arrangementProblems({ turns: good, hit: 2 }, offered, limits)).toEqual([]);
  });

  it('says what is wrong in words that can be acted on', () => {
    const says = (turns: readonly ArrangedTurn[], hit = 1): string => arrangementProblems({ turns, hit }, offered, limits).join(' ');
    expect(says([turn(9, 4), ...good.slice(1)])).toContain('Shot 1 is not one of the moments');
    expect(says([turn(4, 4), ...good.slice(1)])).toContain('Nothing moves in shot 1');
    expect(says([...good.slice(0, 4), turn(0, 4)])).toContain('used twice');
    expect(says([turn(3, 4), turn(0, 4), turn(2, 4), turn(0, 11), turn(1, 4)])).toContain('Shots 2, 4 are from one clip and have to follow each other');
    expect(says([turn(3, 4), turn(0, 11), turn(0, 4), turn(2, 4), turn(1, 4)])).toContain('in the order they were filmed');
    expect(says(good.slice(0, 3))).toContain('should come to about 12 seconds');
    expect(says(good, 3)).toContain('Put the hit on an earlier shot');
    expect(arrangementProblems({ turns: good, hit: 1 }, offered, { ...limits, songMs: 25_000 }).join(' ')).toContain('over before the video');
    expect(says(good, 7)).toContain('Say on which shot the song hits');
  });

  it('refuses to show the same seconds of a clip twice', () => {
    const close = [...offered, { assetId: 'clip-0', timeMs: 4_600 }];
    expect(arrangementProblems({ turns: [turn(3, 4), turn(0, 4), turn(0, 4.6), turn(2, 4), turn(1, 4)], hit: 1 }, close, limits).join(' ')).toContain('Shots 2, 3 would show the same seconds');
    expect(placeApart([{ timeMs: 13_200, lengthMs: 1_000 }, { timeMs: 14_900, lengthMs: 2_000 }, { timeMs: 14_300, lengthMs: 5_000 }])).toBeNull();
    // Moved apart no further than needed, and each still has its moment.
    const starts = placeApart([{ timeMs: 10_000, lengthMs: 2_000, fromMs: 9_000 }, { timeMs: 11_500, lengthMs: 2_000, fromMs: 10_500 }])!;
    expect(starts[0]! + 2_000).toBeLessThanOrEqual(starts[1]!);
    expect(starts).toEqual([9_000, 11_000]);
    expect(placeApart([{ timeMs: 100, lengthMs: 2_000 }, { timeMs: 3_900, lengthMs: 2_000 }], 4_000)).toEqual([0, 2_000]);
  });

  it('lets the opening show a moment of a clip that comes back later', () => {
    expect(arrangementProblems({ turns: [turn(0, 19), turn(3, 4), turn(0, 4), turn(2, 4), turn(1, 4)], hit: 2 }, offered, limits)).toEqual([]);
  });
});

describe('a clean cut in a chosen order', () => {
  const clips: readonly ClipFacts[] = [0, 1, 2, 3].map(index => ({ assetId: `clip-${index}`, name: `clip ${index}`, durationMs: 30_000, width: 3_840, height: 2_160, looks: [4, 11, 19].map(second => ({ timeMs: second * 1_000, seen: `Moment ${second}`, interest: 5 })) }));
  const build = (choices: Parameters<typeof planReelTemplate>[2]) => { const made = planReelTemplate('clean-cut', clips, choices); if (!made.success) throw new Error(made.error); return made.story; };

  it('shows what was chosen, as long as asked, with the hit and the reasons', () => {
    const turns = [turn(3, 4, { stay: 'long' }), turn(0, 4, { stay: 'short' }), turn(0, 11), turn(2, 19), turn(1, 4)], story = build({ bpm: 120, seconds: 14, arranged: { turns, hit: 2 } }), stays = calmStays(120);
    expect(story.shots.map(shot => shot.assetId)).toEqual(['clip-3', 'clip-0', 'clip-0', 'clip-2', 'clip-1']);
    expect(story.shots.map(shot => shot.reason)).toEqual(turns.map(item => item.why));
    expect(story.shots.slice(0, 3).map(shot => shot.endMs - shot.startMs)).toEqual([stays.long, stays.short, stays.usual]);
    expect(story.dropMs).toBe(story.shots[2]!.startMs);
    story.shots.forEach((shot, index) => { expect(shot.sourceStartMs).toBeLessThanOrEqual(turns[index]!.timeMs); expect(shot.sourceEndMs).toBeGreaterThan(turns[index]!.timeMs); });
    // It still ends on a whole bar.
    expect(story.durationMs % 2_000).toBe(0);
  });

  it('keeps the chosen moment in view when the calmest part nearby comes after it', () => {
    // Somebody moves until just after the moment and is gone then. The builder looks for calm, and an empty room is calm.
    const movement = Array.from({ length: 30 * 12 }, (_, index) => index < 19.4 * 12 ? 1 : 0.02), leaving = clips.map(clip => ({ ...clip, motion: { reps: [], movement, rate: 12, scene: [], focus: null, swing: [] } as unknown as NonNullable<ClipFacts['motion']> }));
    const made = planReelTemplate('clean-cut', leaving, { bpm: 120, seconds: 14, arranged: { turns: [turn(3, 4), turn(0, 19), turn(2, 4), turn(1, 4)], hit: 1 } });
    if (!made.success) throw new Error(made.error);
    const shot = made.story.shots[1]!, share = (19_000 - shot.sourceStartMs) / (shot.sourceEndMs - shot.sourceStartMs);
    expect(share).toBeGreaterThanOrEqual(0.25);
    expect(share).toBeLessThanOrEqual(0.8);
  });

  it('never shows the same seconds of a clip twice', () => {
    const near = clips.map(clip => ({ ...clip, looks: [...clip.looks!, { ...clip.looks![1]!, timeMs: 12_600 }] }));
    const made = planReelTemplate('clean-cut', near, { bpm: 120, seconds: 14, arranged: { turns: [turn(3, 4), turn(0, 11), turn(0, 12.6), turn(2, 4), turn(1, 11), turn(1, 12.6)], hit: 1 } });
    if (!made.success) throw new Error(made.error);
    for (const [one, next] of [[1, 2], [4, 5]] as const) expect(made.story.shots[one]!.sourceEndMs).toBeLessThanOrEqual(made.story.shots[next]!.sourceStartMs);
  });

  it('keeps its hit and its moments when every cut moves to a real beat of the song', () => {
    // The band is a little slower than the average at first and faster later.
    const beats = Array.from({ length: 120 }, (_, index) => index).reduce<number[]>((all, index) => [...all, (all.at(-1) ?? 0) + (index < 40 ? 515 : 490)], []), hit = beats[30]!;
    const turns = [turn(3, 4), turn(0, 11), turn(0, 19), turn(2, 4), turn(1, 4)], story = build({ bpm: 120, seconds: 14, arranged: { turns, hit: 2 } }), moved = onSongBeats(story, beats, { atMs: story.dropMs, songMs: hit })!;
    expect(moved.startMs + moved.story.dropMs).toBe(hit);
    expect(moved.story.shots[2]!.startMs).toBe(moved.story.dropMs);
    for (const shot of moved.story.shots) expect(Math.min(...beats.map(at => Math.abs(at - moved.startMs - shot.startMs)))).toBeLessThanOrEqual(1);
    moved.story.shots.forEach((shot, index) => { expect(shot.sourceStartMs).toBeLessThanOrEqual(turns[index]!.timeMs); expect(shot.sourceEndMs).toBeGreaterThan(turns[index]!.timeMs); });
  });

  it('keeps the filmed order without one', () => {
    const order = build({ bpm: 120, seconds: 14 }).shots.slice(1).map(shot => Number(shot.assetId.slice(-1)));
    expect(order).toEqual([...order].sort((left, right) => left - right));
  });
});

describe('where a song starts for a chosen hit', () => {
  const full = Array.from({ length: 60_000 / LEVEL_HOP_MS }, (_, index) => index * LEVEL_HOP_MS < 20_500 ? 0.01 : 1), beats = Array.from({ length: 120 }, (_, index) => index * 500);

  it('lands the beat at which it gets loud on the chosen moment', () => {
    expect(songStartAt({ full }, beats, 21_200, { dropMs: 4_000, durationMs: 20_000, songMs: 60_000 })).toEqual({ startMs: 16_500, dropMs: 20_500, lifts: true });
  });
  it('gives nothing when the reel would start before the song or end after it', () => {
    expect(songStartAt({ full }, beats, 3_000, { dropMs: 8_000, durationMs: 20_000, songMs: 60_000 })).toBeNull();
    expect(songStartAt({ full }, beats, 50_000, { dropMs: 2_000, durationMs: 20_000, songMs: 60_000 })).toBeNull();
  });
});
