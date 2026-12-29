import { describe, expect, it } from 'vitest';
import { groupPeople, trackFaces, type FaceLook, type SeenFace } from '../src/features/people/shared/peopleGrouping';
import { carryChoice, FRESH_CHOICE, parsePeopleApplyInput, parsePeopleProjectInput, planPeople, scanOfFiles, type FaceStretch, type PeopleChoice, type PeopleScan, type PersonStay } from '../src/features/people/shared/peopleRemoval';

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

const clips = [{ assetId: 'a', name: 'a.mp4', durationMs: 60_000 }, { assetId: 'b', name: 'b.mp4', durationMs: 20_000 }, { assetId: 'photo', name: 'p.jpg', durationMs: null }];
const stretch = (clip: number, startMs: number, endMs: number, more: Partial<FaceStretch> = {}): FaceStretch => ({ clip, startMs, endMs, size: 0.2, sure: true, ...more });
const stay = (clip: number, startMs: number, endMs: number, size = 0.9): PersonStay => ({ clip, startMs, endMs, size });
type Seen = { readonly faces?: readonly FaceStretch[]; readonly stays?: readonly PersonStay[] };
const scanOf = (people: Readonly<Record<string, Seen>>): PeopleScan => ({ id: 's', clips, notes: [], people: Object.entries(people).map(([id, { faces = [], stays = [] }]) => ({ id, pictures: [], looks: [], stretches: faces, stays })) });
const without = (...people: string[]): Partial<PeopleChoice> => ({ clips: clips.map(({ assetId }) => ({ assetId, people })) });
const cuts = (people: Readonly<Record<string, Seen>>, choice: Partial<PeopleChoice>) => planPeople(scanOf(people), { ...FRESH_CHOICE, ...choice }).map(clip => clip.cuts.map(range => [range.startMs, range.endMs]));

describe('taking people out', () => {
  it('leaves out their whole stay in one piece, with room, and nobody else', () => {
    const people = { p: { faces: [stretch(0, 21_000, 22_000), stretch(0, 35_000, 36_000)], stays: [stay(0, 20_000, 40_000)] }, other: { stays: [stay(1, 0, 9_000)] } };
    expect(planPeople(scanOf(people), { ...FRESH_CHOICE, ...without('p') })).toEqual([
      { assetId: 'a', cuts: [{ startMs: 19_000, endMs: 41_000 }], kept: [{ startMs: 0, endMs: 19_000 }, { startMs: 41_000, endMs: 60_000 }] },
      { assetId: 'b', cuts: [], kept: [{ startMs: 0, endMs: 20_000 }] }, { assetId: 'photo', cuts: [], kept: [{ startMs: 0, endMs: 1 }] }]);
    // Only the moments with their face, when that is what the user wants.
    expect(cuts(people, { ...without('p'), whole: false })[0]).toEqual([[20_600, 22_400], [34_600, 36_400]]);
  });
  it('also takes what is left between two moments when it is too short to use, and scraps at the ends', () => {
    expect(cuts({ p: { stays: [stay(0, 2_000, 10_000), stay(0, 17_000, 20_000), stay(0, 40_000, 58_000)] } }, without('p'))[0]).toEqual([[0, 21_000], [39_000, 60_000]]);
  });
  it('keeps them far away in the background when asked to, and doubtful faces until asked not to', () => {
    const people = { p: { faces: [stretch(0, 5_000, 6_000, { size: 0.03 }), stretch(1, 9_000, 10_000, { sure: false })], stays: [stay(0, 30_000, 40_000, 0.3)] } };
    expect(cuts(people, without('p')).map(clip => clip.length)).toEqual([2, 0, 0]);
    expect(cuts(people, { ...without('p'), background: false }).map(clip => clip.length)).toEqual([0, 0, 0]);
    expect(cuts(people, { ...without('p'), doubtful: true }).map(clip => clip.length)).toEqual([2, 1, 0]);
  });
  it('takes one person out of one clip and somebody else out of another, and photos as a whole', () => {
    const people = { p: { stays: [stay(0, 20_000, 30_000), stay(1, 0, 20_000)] }, q: { faces: [stretch(2, 0, 0)], stays: [stay(0, 40_000, 50_000), stay(1, 9_000, 10_000)] } };
    expect(cuts(people, { clips: [{ assetId: 'a', people: ['p'] }, { assetId: 'b', people: ['q'] }] })).toEqual([[[19_000, 31_000]], [[8_000, 11_000]], []]);
    expect(cuts(people, { clips: [{ assetId: 'photo', people: ['q'] }] })).toEqual([[], [], [[0, 1]]]);
  });
});

describe('only these people', () => {
  const people = { p: { faces: [stretch(0, 11_000, 12_000), stretch(2, 0, 0)], stays: [stay(0, 10_000, 30_000), stay(1, 1_000, 3_000)] }, q: { stays: [stay(0, 25_000, 50_000)] }, stranger: { faces: [stretch(0, 14_000, 16_000, { size: 0.08 })], stays: [stay(0, 14_000, 18_000, 0.5)] } };
  it('keeps their moments by themselves, not those of somebody close to them, and forgives strangers further back', () => {
    expect(cuts(people, { mode: 'only', people: ['p'] })).toEqual([[[0, 10_000], [24_000, 60_000]], [[0, 20_000]], []]);
  });
  it('keeps the moments with others too when asked to', () => {
    expect(cuts(people, { mode: 'only', people: ['p'], withOthers: true })[0]).toEqual([[0, 10_000], [30_000, 60_000]]);
  });
  it('keeps several people together, and leaves out a photo without them', () => {
    expect(cuts(people, { mode: 'only', people: ['p', 'q'] })[0]).toEqual([[0, 10_000], [50_000, 60_000]]);
    expect(cuts(people, { mode: 'only', people: ['q'] })[2]).toEqual([[0, 1]]);
  });
});

it('refuses what the page never sends', () => {
  const choice = { ...FRESH_CHOICE, ...without('p') }, good = { projectId: 'g', scanId: 's', choice, unsearched: ['new'] };
  expect(parsePeopleApplyInput(good)).toEqual(good);
  for (const wrong of [null, {}, { ...good, projectId: '../x' }, { ...good, unsearched: undefined }, { ...good, unsearched: ['a/b'] }, { ...good, more: 1 }, { ...good, choice: FRESH_CHOICE }, { ...good, choice: { ...choice, mode: 'only' } }, { ...good, choice: { ...choice, mode: 'all' } },
    { ...good, choice: { ...choice, clips: [choice.clips[0], choice.clips[0]] } }, { ...good, choice: { ...choice, background: 1 } }, { ...good, choice: { ...choice, people: 'p' } }]) expect(parsePeopleApplyInput(wrong)).toBeNull();
  expect(parsePeopleProjectInput({ projectId: 'p' })).toEqual({ projectId: 'p' });
  expect(parsePeopleProjectInput({ projectId: 'a/b' })).toBeNull();
});

it('keeps a choice when files go and after another search', () => {
  const before = { scan: scanOf({ p: { faces: [stretch(0, 1_000, 5_000)] }, q: { faces: [stretch(1, 1_000, 5_000)] } }), choice: { ...FRESH_CHOICE, people: ['q'], clips: [{ assetId: 'a', people: ['p'] }, { assetId: 'b', people: ['q'] }] } };
  const smaller = scanOfFiles(before.scan, new Set(['b', 'photo']));
  expect(smaller.clips.map(clip => clip.assetId)).toEqual(['b', 'photo']);
  expect(smaller.people.map(person => [person.id, person.stretches[0]!.clip])).toEqual([['q', 0]]);
  // The same people come back under other names.
  const after = scanOf({ x: { faces: [stretch(1, 1_200, 5_000)] }, y: { faces: [stretch(0, 900, 4_000)] } });
  expect(carryChoice(before, after)).toMatchObject({ people: ['x'], clips: [{ assetId: 'a', people: ['y'] }, { assetId: 'b', people: ['x'] }] });
});
