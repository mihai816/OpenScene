import { describe, expect, it } from 'vitest';
import { coloursOf, findBodies, squarePlanes } from '../src/features/people/main/bodyReader';
import { headDistance, placePeople, trackBodies, type BodyLook, type SeenBody } from '../src/features/people/shared/bodyTracking';
import { groupPeople, trackFaces, type FaceLook, type SeenFace } from '../src/features/people/shared/peopleGrouping';

const one = (index: number, size = 8): Float32Array => { const values = new Float32Array(size); values[index] = 1; return values; };
const body = (x: number, clothes: number, more: Partial<SeenBody> = {}): SeenBody => ({ x, y: 0.1, width: 0.25, height: 0.85, score: 0.9, colours: one(clothes), ...more });
const faceOn = (x: number, person: number, more: Partial<SeenFace> = {}): SeenFace => ({ x: x + 0.08, y: 0.13, width: 0.08, height: 0.15, clear: 1, identity: one(person, 16), ...more });
const bodies = (seconds: number, at: (second: number) => readonly SeenBody[]): BodyLook[] => Array.from({ length: seconds * 2 }, (_, index) => ({ timeMs: index * 500, bodies: at(index / 2) }));
const faces = (seconds: number, at: (second: number) => readonly SeenFace[]): FaceLook[] => Array.from({ length: seconds * 4 }, (_, index) => ({ timeMs: index * 250, faces: at(index / 4) }));
const stays = (seenFaces: readonly FaceLook[], seenBodies: readonly BodyLook[]) => placePeople(groupPeople(trackFaces(0, seenFaces)), [{ looks: seenBodies, shape: 16 / 9 }]).map(person => person.stays.map(stay => [stay.startMs, stay.endMs]));

describe('how long somebody stays', () => {
  it('goes on while the face is turned away, from coming in to leaving', () => {
    expect(stays(faces(30, second => second >= 6 && second < 8 ? [faceOn(0.3, 1)] : []), bodies(30, second => second >= 5 && second < 20 ? [body(0.3, 1)] : []))).toEqual([[[5_000, 19_500]]]);
  });
  it('knows somebody who is alone in the clip when they come back with their face turned away', () => {
    expect(stays(faces(30, second => second >= 1 && second < 4 ? [faceOn(0.3, 1)] : []), bodies(30, second => second < 5 || (second >= 12 && second < 20) ? [body(0.3, 1)] : second >= 24 ? [body(0.3, 3)] : []))).toEqual([[[0, 4_500], [12_000, 19_500]]]);
  });
  it('knows somebody by their clothes when they come back without showing their face', () => {
    const seen = faces(60, second => second >= 1 && second < 8 ? [faceOn(0.1, 1)] : second >= 1 && second < 30 ? [faceOn(0.6, 2)] : []);
    const there = bodies(60, second => [...(second < 10 || (second >= 40 && second < 50) ? [body(0.1, 1)] : []), ...(second < 30 ? [body(0.6, 2)] : [])]);
    const [longest, other] = stays(seen, there);
    expect(longest).toEqual([[0, 29_500]]);
    expect(other).toEqual([[0, 9_500], [40_000, 49_500]]);
  });
  it('does not call two people in different clothes one stay when they pass each other', () => {
    const tracks = trackBodies(bodies(10, second => second < 5 ? [body(0.3, 1)] : [body(0.32, 2)]));
    expect(tracks.map(track => track.bodies.length)).toEqual([10, 10]);
  });
  it('leaves out somebody whose head is above the picture, such as a spotter', () => {
    const lifter = (second: number): readonly SeenFace[] => second < 20 ? [faceOn(0.1, 1)] : [];
    const placed = stays([...faces(20, lifter), ...faces(10, () => [faceOn(0.6, 2)]).map(look => ({ ...look, timeMs: look.timeMs + 40_000 }))].sort((left, right) => left.timeMs - right.timeMs),
      bodies(50, second => second < 20 ? [body(0.1, 1), body(0.6, 2, { y: 0, height: 0.5 })] : second >= 40 ? [body(0.6, 2)] : []));
    expect(placed).toEqual([[[0, 19_500]], [[40_000, 49_500]]]);
  });
  it('places a head at the top of somebody who stands and at the end of somebody who lies', () => {
    const face = { x: 0.38, y: 0.13, width: 0.08, height: 0.15 };
    expect(headDistance(face, { x: 0.3, y: 0.1, width: 0.25, height: 0.85 }, 16 / 9)).not.toBeNull();
    expect(headDistance({ ...face, y: 0.75 }, { x: 0.3, y: 0.1, width: 0.25, height: 0.85 }, 16 / 9)).toBeNull();
    expect(headDistance({ x: 0.22, y: 0.55, width: 0.08, height: 0.15 }, { x: 0.2, y: 0.45, width: 0.7, height: 0.35 }, 16 / 9)).not.toBeNull();
  });
});

describe('finding bodies', () => {
  /** A picture that is half red, half blue. */
  const frame = { width: 32, height: 16, pixels: new Uint8Array(32 * 16 * 3).map((_, index) => { const column = Math.floor(index / 3) % 32, colour = index % 3; return column < 16 ? (colour === 2 ? 200 : 0) : (colour === 0 ? 200 : 0); }) };
  it('puts the picture in the corner of a square and fills the rest with grey', () => {
    const planes = squarePlanes(frame, 32);
    expect([planes[0], planes[2 * 32 * 32], planes[31], planes[20 * 32]]).toEqual([0, 200, 200, 114]);
  });
  it('tells clothes apart by their colours', () => {
    const [red, blue] = [coloursOf(frame, { x: 0, y: 0, width: 0.4, height: 1, score: 1 }), coloursOf(frame, { x: 0.6, y: 0, width: 0.4, height: 1, score: 1 })], alike = (left: Float32Array, right: Float32Array) => left.reduce((sum, value, index) => sum + value * right[index]!, 0);
    expect(alike(red, red)).toBeCloseTo(1);
    expect(alike(red, blue)).toBeLessThan(0.1);
  });
  it('reads people from what the network says, and only once each', async () => {
    const answers = new Float32Array((16 + 4 + 1) * 85), say = (place: number, kind: number, sure: number) => { answers.set([0.5, 0.5, Math.log(1.5), Math.log(1.5), sure], place * 85); answers[place * 85 + 5 + kind] = 1; };
    say(5, 0, 0.9); say(6, 0, 0.6); say(10, 1, 0.9); say(0, 0, 0.1);
    answers.set([-0.4, 0.5], 6 * 85);
    const found = await findBodies({ width: 32, height: 32, pixels: new Uint8Array(32 * 32 * 3) }, { side: 32, detect: async () => answers });
    expect(found.map(({ x, y, width, height, score }) => [x, y, width, height, score].map(value => Math.round(value * 1000) / 1000))).toEqual([[0.188, 0.188, 0.375, 0.375, 0.9]]);
  });
});
