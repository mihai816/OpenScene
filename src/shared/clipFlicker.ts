import type { ClipEffects } from './timelineTypes';

/**
 * Lamps on mains power change brightness, and cheap LEDs their colour too, many times a second. A camera then
 * records frames that jump between yellow and blue. Each colour is brought back to its own average over the
 * frames around it, because evening out brightness alone leaves the colour jumping.
 *
 * It needs the neighbouring frames, so a single frame cannot show it and neither can the preview.
 */
export function clipDeflickerFfmpegFilters(effects: ClipEffects, label: string): readonly string[] {
  const amount = effects.deflicker ?? 0;
  if (amount <= 0) return [];
  const frames = Math.round(3 + amount * 24), name = (colour: string, done = ''): string => `[${label}-${colour}${done}]`;
  return [[
    // The planes come out as red, green, blue, in whatever order they are asked for. gbrp stores them as green, blue, red.
    `format=gbrp,extractplanes=r+g+b${['r', 'g', 'b'].map(colour => name(colour)).join('')}`,
    ...['r', 'g', 'b'].map(colour => `${name(colour)}deflicker=size=${frames}:mode=am${name(colour, '-even')}`),
    `${['g', 'b', 'r'].map(colour => name(colour, '-even')).join('')}mergeplanes=0x001020:gbrp`
  ].join(';')];
}

/** Side of the tiny pictures that flicker is measured on. */
export const FLICKER_SIDE = 16;
/** Above this people see it. Clean footage stays below 0.3, also with a moving camera. */
export const VISIBLE_FLICKER = 0.4;
/**
 * How much light and colour jump from frame to frame, in steps of 0 to 255. Frames are small RGB pictures at the clip's own rate.
 * Movement changes a picture steadily. Flicker goes up and down again, so each frame is compared with the middle of its neighbours.
 */
export function flickerOf(frames: Uint8Array): number {
  const size = FLICKER_SIDE * FLICKER_SIDE * 3, count = Math.floor(frames.length / size), light: number[] = [], colour: number[] = [];
  for (let frame = 0; frame < count; frame += 1) {
    const sum = [0, 0, 0];
    for (let at = 0; at < size; at += 1) sum[at % 3]! += frames[frame * size + at]!;
    const [red, green, blue] = sum.map(value => value * 3 / size) as [number, number, number];
    light.push(green); colour.push(red - blue);
  }
  if (count < 5) return 0;
  const jump = (values: readonly number[]): number => values.slice(1, -1).reduce((sum, value, index) => sum + Math.abs(value - (values[index]! + values[index + 2]!) / 2), 0) / (values.length - 2);
  // Hands and shadows pass in front of a lens too, so brightness has to jump further than colour.
  return Math.round(Math.max(jump(colour), jump(light) / 2) * 100) / 100;
}
