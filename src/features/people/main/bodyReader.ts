import type { ColourFrame } from './faceReader';

/** Finds whole people in a picture, also when their face does not show. Pure: the network is passed in. */
export type Body = {
  /** Places are shares of the picture. */
  readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly score: number;
  /** The colours they wear, length 1: alike for the same clothes. */
  readonly colours: Float32Array;
};
export type BodyNetwork = {
  readonly side: number;
  /** A square picture, blue green red planes, 0 to 255. Answers with 85 numbers for each place it looked at. */
  detect(input: Float32Array): Promise<Float32Array>;
};

const MIN_SCORE = 0.35, SAME = 0.55, EMPTY = 114, NUMBERS = 85;
type Found = Omit<Body, 'colours'>;

/** The picture in the top left corner of a square, as the network learned it. */
export function squarePlanes({ width, height, pixels }: ColourFrame, side: number): Float32Array {
  const scale = Math.max(width, height) / side, area = side * side, out = new Float32Array(3 * area).fill(EMPTY), across = Math.min(side, Math.round(width / scale)), down = Math.min(side, Math.round(height / scale)), taps = scale > 1.2 ? 2 : 1, share = 1 / (taps * taps);
  for (let row = 0; row < down; row += 1) for (let column = 0; column < across; column += 1) {
    let blue = 0, green = 0, red = 0;
    for (let below = 0; below < taps; below += 1) for (let beside = 0; beside < taps; beside += 1) {
      const at = 3 * (Math.min(height - 1, Math.floor((row + (below + 0.5) / taps) * scale)) * width + Math.min(width - 1, Math.floor((column + (beside + 0.5) / taps) * scale)));
      blue += pixels[at]!; green += pixels[at + 1]!; red += pixels[at + 2]!;
    }
    const to = row * side + column;
    out[to] = blue * share; out[to + area] = green * share; out[to + 2 * area] = red * share;
  }
  return out;
}

const overlap = (one: Found, other: Found): number => {
  const across = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x), down = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
  return across <= 0 || down <= 0 ? 0 : across * down / (one.width * one.height + other.width * other.height - across * down);
};

export function readBodies(numbers: Float32Array, side: number, width: number, height: number): readonly Found[] {
  const found: Found[] = [], scale = Math.max(width, height) / side;
  let at = 0;
  for (const stride of [8, 16, 32]) for (let row = 0; row < side / stride; row += 1) for (let column = 0; column < side / stride; column += 1, at += NUMBERS) {
    // The first of the 80 kinds of things it knows is a person.
    const score = numbers[at + 4]! * numbers[at + 5]!;
    if (score < MIN_SCORE) continue;
    const across = Math.exp(numbers[at + 2]!) * stride * scale / width, down = Math.exp(numbers[at + 3]!) * stride * scale / height, x = (numbers[at]! + column) * stride * scale / width - across / 2, y = (numbers[at + 1]! + row) * stride * scale / height - down / 2;
    const left = Math.max(0, x), top = Math.max(0, y);
    found.push({ score, x: left, y: top, width: Math.min(1, x + across) - left, height: Math.min(1, y + down) - top });
  }
  const kept: Found[] = [];
  for (const body of found.sort((one, other) => other.score - one.score)) if (body.width > 0 && body.height > 0 && !kept.some(other => overlap(body, other) > SAME)) kept.push(body);
  return kept;
}

/** Four steps of each colour, from the inner part of the box, where there is more of the person than of the room. */
export function coloursOf({ width, height, pixels }: ColourFrame, body: Found): Float32Array {
  const counts = new Float32Array(64), points = 28;
  for (let row = 0; row < points; row += 1) for (let column = 0; column < points; column += 1) {
    const x = Math.min(width - 1, Math.floor((body.x + body.width * (0.2 + 0.6 * (column + 0.5) / points)) * width)), y = Math.min(height - 1, Math.floor((body.y + body.height * (0.15 + 0.6 * (row + 0.5) / points)) * height)), at = 3 * (y * width + x);
    counts[(pixels[at]! >> 6) * 16 + (pixels[at + 1]! >> 6) * 4 + (pixels[at + 2]! >> 6)]! += 1;
  }
  return counts.map(count => Math.sqrt(count / (points * points)));
}

export async function findBodies(frame: ColourFrame, network: BodyNetwork): Promise<readonly Body[]> {
  return readBodies(await network.detect(squarePlanes(frame, network.side)), network.side, frame.width, frame.height).map(body => ({ ...body, colours: coloursOf(frame, body) }));
}
