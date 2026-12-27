import { describe, expect, it } from 'vitest';
import { calmPath, followSpot } from '../src/shared/followSubject';

const WIDTH = 320, HEIGHT = 180;
/** Uneven ground with a print on it that moves by itself. */
function pictures(places: readonly { readonly x: number; readonly y: number }[], pan = 0): Uint8Array {
  const noise = (x: number, y: number, seed: number): number => { const value = Math.sin(x * 12.9898 + y * 78.233 + seed) * 43758.5453; return value - Math.floor(value); };
  const frames = new Uint8Array(WIDTH * HEIGHT * places.length);
  for (const [index, place] of places.entries()) for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const inX = x - place.x, inY = y - place.y, print = Math.abs(inX) < 36 && Math.abs(inY) < 30;
    frames[index * WIDTH * HEIGHT + y * WIDTH + x] = print ? 120 + 120 * noise(Math.floor(inX / 6), Math.floor(inY / 6), 3) : 40 + 40 * noise(Math.floor((x + pan * index) / 9), Math.floor(y / 9), 7);
  }
  return frames;
}

describe('following a subject', () => {
  it('stays on a print while it moves, forwards and back from the moment it was seen', () => {
    const places = Array.from({ length: 12 }, (_, index) => ({ x: 100 + index * 8, y: 90 - index * 2 })), { path, first, last } = followSpot(pictures(places, 5), WIDTH, HEIGHT, 5, { x: places[5]!.x / WIDTH, y: places[5]!.y / HEIGHT });
    expect([first, last]).toEqual([0, 11]);
    for (const [index, place] of places.entries()) { expect(Math.abs(path[index]!.x * WIDTH - place.x)).toBeLessThan(3); expect(Math.abs(path[index]!.y * HEIGHT - place.y)).toBeLessThan(3); }
  });

  it('does not drift when nothing moves, and stays put after a cut', () => {
    const still = Array.from({ length: 6 }, () => ({ x: 160, y: 90 })), one = pictures(still), other = pictures(Array.from({ length: 4 }, () => ({ x: 60, y: 60 }))).map(value => 255 - value), both = new Uint8Array(one.length + other.length);
    both.set(one); both.set(other, one.length);
    const { path, last } = followSpot(both, WIDTH, HEIGHT, 2, { x: 0.5, y: 0.5 });
    for (const spot of path) expect(spot).toEqual({ x: 0.5, y: 0.5 });
    expect(last).toBe(5);
  });

  it('smooths a trembling path', () => {
    const calm = calmPath(Array.from({ length: 20 }, (_, index) => ({ x: 0.5 + (index % 2 ? 0.02 : -0.02), y: 0.5 })));
    for (const spot of calm.slice(3, -3)) expect(Math.abs(spot.x - 0.5)).toBeLessThan(0.004);
  });
});
