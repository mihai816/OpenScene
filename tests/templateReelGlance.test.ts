import { expect, it } from 'vitest';
import { glanceTimes, parseGlance, sameTest } from '../src/features/reels/main/templateReelService';

const clips = [{ assetId: 'a', timesMs: [500, 1500, 2500] }, { assetId: 'b', timesMs: [900, 1800] }];
const answer = (clip: number, best: number, also: number) => ({ clip, best, also, seen: ' A dog jumps ', interest: 14 });

it('turns picture numbers into source times and keeps the scores in range', () => {
  const found = parseGlance(JSON.stringify({ clips: [answer(2, 2, 2), answer(1, 3, 1)] }), clips)!;
  expect(found.get('b')).toEqual([{ timeMs: 1800, seen: 'A dog jumps', interest: 10 }]);
  expect(found.get('a')!.map(look => [look.timeMs, look.interest])).toEqual([[2500, 10], [500, 8]]);
});

it('keeps a laugh apart from what there is to choose', () => {
  const found = parseGlance(JSON.stringify({ clips: [{ ...answer(1, 3, 3), laugh: 1 }, { ...answer(2, 1, 1), laugh: 0 }] }), clips)!;
  expect(found.get('a')!.map(look => [look.timeMs, look.reaction ?? false])).toEqual([[2500, false], [500, true]]);
  expect(found.get('b')).toHaveLength(1);
});

it('marks a light moment on the picture it is, or adds it as one more', () => {
  const found = parseGlance(JSON.stringify({ clips: [{ ...answer(1, 3, 2), light: 2, more: [1, 2] }, { ...answer(2, 1, 1), light: 2 }] }), clips)!;
  // The second best picture of the first clip is the light one, and it is not listed twice.
  expect(found.get('a')!.map(look => [look.timeMs, look.reaction ?? false])).toEqual([[2500, false], [1500, true], [500, false]]);
  expect(found.get('b')!.map(look => [look.timeMs, look.reaction ?? false, look.seen])).toEqual([[900, false, 'A dog jumps'], [1800, true, 'A light moment']]);
  // No light moment in a clip is 0, and nothing is marked.
  expect(parseGlance(JSON.stringify({ clips: [{ ...answer(1, 3, 2), light: 0 }] }), clips)!.get('a')!.some(look => look.reaction)).toBe(false);
});

it('drops pictures and clips that were never shown, and repeats', () => {
  const found = parseGlance(JSON.stringify({ clips: [answer(1, 1, 9), answer(7, 1, 1), answer(1, 2, 1), answer(2, 5, 1)] }), clips)!;
  expect([...found.keys()]).toEqual(['a']);
  expect(found.get('a')).toEqual([{ timeMs: 500, seen: 'A dog jumps', interest: 10 }]);
  expect(parseGlance('not json', clips)).toBeNull();
  expect(parseGlance(JSON.stringify({ clips: [] }), clips)).toBeNull();
});

it('looks at the whole clip and also at its busiest moment', () => {
  const movement = Array.from({ length: 144 }, (_, index) => index === 100 ? 9 : 1);
  const clip = { assetId: 'a', name: 'a', durationMs: 12_000, motion: { rate: 12, movement } } as unknown as Parameters<typeof glanceTimes>[0];
  const times = glanceTimes(clip, 6);
  expect(times).toHaveLength(6);
  expect([...times].sort((left, right) => left - right)).toEqual(times);
  expect(times).toContain(Math.round(100_000 / 12));
  expect(times[0]!).toBeLessThan(3_000);
  expect(times.at(-1)!).toBeLessThan(12_000);
});

it('gives everyone the test that most people got, and none when they all differ', () => {
  const cast = (styles: readonly (string | undefined)[]) => new Map(styles.map((style, index) => [`${index}`, { person: 'ABCD'[index]!, activity: 'curl', ...(style ? { style } : {}) }] as const)), tests = (styles: readonly (string | undefined)[]) => [...sameTest(cast(styles)).values()].map(member => member.style);
  expect(tests(['Elbow Still?', 'elbow still?', 'Full Range?', undefined])).toEqual(Array(4).fill('Elbow Still?'));
  expect(tests(['A?', 'B?', 'C?', 'D?'])).toEqual(Array(4).fill(undefined));
});
