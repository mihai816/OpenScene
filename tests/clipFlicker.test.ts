import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { clipDeflickerFfmpegFilters, FLICKER_SIDE, flickerOf, VISIBLE_FLICKER } from '../src/shared/clipFlicker';
import { DEFAULT_CLIP_EFFECTS } from '../src/shared/timelineTypes';

const film = (count: number, at: (frame: number) => readonly [number, number, number]): Uint8Array => {
  const size = FLICKER_SIDE ** 2, frames = new Uint8Array(count * size * 3);
  for (let frame = 0; frame < count; frame += 1) for (let pixel = 0; pixel < size; pixel += 1) frames.set(at(frame), (frame * size + pixel) * 3);
  return frames;
};

describe('flicker', () => {
  it('sees colour that jumps back and forth, also at the same brightness', () => {
    expect(flickerOf(film(30, frame => [120 + frame % 2 * 6, 120, 120 - frame % 2 * 6]))).toBeGreaterThan(VISIBLE_FLICKER);
  });
  it('sees steady light and slow changes as clean', () => {
    expect(flickerOf(film(30, () => [120, 110, 100]))).toBe(0);
    expect(flickerOf(film(30, frame => [60 + frame * 4, 60 + frame * 4, 60 + frame * 2]))).toBeLessThan(VISIBLE_FLICKER);
    expect(flickerOf(film(2, frame => [frame * 200, 0, 0]))).toBe(0);
  });
  it('evens out each colour on its own, and nothing when it is off', () => {
    expect(clipDeflickerFfmpegFilters(DEFAULT_CLIP_EFFECTS, 'a')).toEqual([]);
    const [chain] = clipDeflickerFfmpegFilters({ ...DEFAULT_CLIP_EFFECTS, deflicker: 0.5 }, 'a');
    expect(chain!.match(/deflicker=size=15:mode=am/gu)).toHaveLength(3);
  });
});

const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg', available = spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status === 0;
describe.skipIf(!available)('rendered flicker', () => {
  it('goes away while every colour stays what it was', () => {
    // Skin-like colour whose red and blue jump against each other on every other frame.
    const render = (chain: readonly string[]): Uint8Array => {
      const run = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', `color=black:s=64x64:r=30:d=2,format=gbrp,geq=r='200+12*mod(N\\,2)':g=120:b='60-12*mod(N\\,2)'`,
        '-filter_complex', [...chain, 'format=rgba', `scale=${FLICKER_SIDE}:${FLICKER_SIDE}:flags=area`, 'format=rgb24'].join(','), '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, maxBuffer: 1 << 26 });
      expect(run.stderr.toString()).toBe('');
      return new Uint8Array(run.stdout);
    };
    const average = (frames: Uint8Array): number[] => [0, 1, 2].map(colour => frames.reduce((sum, value, at) => at % 3 === colour ? sum + value : sum, 0) / (frames.length / 3));
    const before = render([]), after = render(clipDeflickerFfmpegFilters({ ...DEFAULT_CLIP_EFFECTS, deflicker: 0.5 }, 'a')), [was, is] = [average(before), average(after)];
    expect(after.length).toBe(before.length);
    for (const colour of [0, 1, 2]) expect(Math.abs(is[colour]! - was[colour]!)).toBeLessThan(4);
    expect(flickerOf(after)).toBeLessThan(flickerOf(before) / 4);
  });
});
