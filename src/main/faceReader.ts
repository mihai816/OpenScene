/** Finds faces in a picture and turns each into numbers that are alike for the same person. Pure: the two networks are passed in. */

/** Blue, green, red bytes, row by row. */
export type ColourFrame = { readonly width: number; readonly height: number; readonly pixels: Uint8Array };
export type Point = { readonly x: number; readonly y: number };
/** Places are shares of the picture, so they fit any size of it. */
export type Face = {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  /** 0 to 1, how well the face can be told from others. */
  readonly clear: number;
  /** Length 1. Null when the face is too small to say who it is. */
  readonly identity: Float32Array | null;
};
export type Planes = { readonly width: number; readonly height: number; readonly values: Float32Array };
export type FaceNetworks = {
  /** Blue green red planes, 0 to 255. Both sides are multiples of 32. Answers by output name. */
  detect(input: Planes): Promise<Readonly<Record<string, Float32Array>>>;
  /** 112 square, red green blue planes, 0 to 255. */
  recognise(input: Float32Array): Promise<Float32Array>;
};

export const FACE_SIDE = 112;
/** Long side of the look for large faces, short side of the look for small ones, and the longest a look may be. */
const COARSE = 640, FINE = 640, LONGEST = 1536, STEP = 32;
const MIN_SCORE = 0.7, MIN_TURNED_SCORE = 0.8, OVERLAP = 0.3;
/** Eyes closer together than this, in pixels of the frame, are guesswork. */
const MIN_EYES_PX = 11;
/** Where eyes, nose and corners of the mouth stand in the pictures that the recognition network learned from. */
const TEMPLATE: readonly Point[] = [{ x: 38.2946, y: 51.6963 }, { x: 73.5318, y: 51.5014 }, { x: 56.0252, y: 71.7366 }, { x: 41.5493, y: 92.3655 }, { x: 70.7299, y: 92.2041 }];

type Found = { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly score: number; readonly marks: readonly Point[] };
type View = { readonly width: number; readonly height: number; /** Pixels of the frame for one of the view. */ readonly scale: number; /** Quarter turns that bring a head lying on its side upright. */ readonly turned?: 1 | 3 };

/** Everything once small, for large faces, and once large, for small ones. With `lying`, also turned both ways for people on a bench. */
export function detectorViews(width: number, height: number, lying: boolean): readonly View[] {
  const long = Math.max(width, height), short = Math.min(width, height), up = (value: number): number => Math.max(STEP, Math.ceil(value / STEP - 1e-6) * STEP);
  const view = (scale: number): View => ({ width: up(width / scale), height: up(height / scale), scale });
  const coarse = view(long / COARSE), fine = view(Math.max(short / FINE, long / LONGEST));
  return [coarse, ...(lying ? [{ ...coarse, turned: 1 } as const, { ...coarse, turned: 3 } as const] : []), ...(fine.scale < coarse.scale * 0.85 ? [fine] : [])];
}

/** One view of the picture as planes. Averages the pixels under each point, so small faces do not turn into noise. */
export function viewPlanes({ width, height, pixels }: ColourFrame, view: Pick<View, 'width' | 'height' | 'scale'>): Planes {
  const { scale } = view, area = view.width * view.height, values = new Float32Array(3 * area), taps = scale > 1.2 ? 2 : 1;
  const until = Math.min(view.width, Math.ceil(width / scale)), rows = Math.min(view.height, Math.ceil(height / scale)), share = 1 / (taps * taps);
  const columns = Int32Array.from({ length: until * taps }, (_, at) => 3 * Math.min(width - 1, Math.floor((at + 0.5) / taps * scale)));
  for (let row = 0; row < rows; row += 1) for (let tap = 0; tap < taps; tap += 1) {
    const line = 3 * width * Math.min(height - 1, Math.floor((row + (tap + 0.5) / taps) * scale));
    for (let column = 0, to = row * view.width; column < until; column += 1, to += 1) for (let across = 0; across < taps; across += 1) {
      const from = line + columns[column * taps + across]!;
      values[to]! += pixels[from]! * share; values[to + area]! += pixels[from + 1]! * share; values[to + 2 * area]! += pixels[from + 2]! * share;
    }
  }
  return { width: view.width, height: view.height, values };
}

/** A quarter turn clockwise, or three of them. */
export function turnPlanes({ width, height, values }: Planes, turned: 1 | 3): Planes {
  const area = width * height, out = new Float32Array(values.length);
  for (let colour = 0; colour < 3; colour += 1) for (let row = 0, to = colour * area; row < width; row += 1) {
    let from = colour * area + (turned === 1 ? (height - 1) * width + row : width - 1 - row);
    for (let column = 0; column < height; column += 1, to += 1, from += turned === 1 ? -width : width) out[to] = values[from]!;
  }
  return { width: height, height: width, values: out };
}

export function readDetections(outputs: Readonly<Record<string, Float32Array>>, { width: across, height: down, scale, turned }: View): readonly Found[] {
  const found: Found[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = outputs[`cls_${stride}`], obj = outputs[`obj_${stride}`], box = outputs[`bbox_${stride}`], marks = outputs[`kps_${stride}`], columns = (turned ? down : across) / stride;
    if (!cls || !obj || !box || !marks) throw new Error('The face detector returned something else than expected.');
    for (let cell = 0; cell < cls.length; cell += 1) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[cell]!)) * Math.min(1, Math.max(0, obj[cell]!)));
      if (score < (turned ? MIN_TURNED_SCORE : MIN_SCORE)) continue;
      const column = cell % columns, row = Math.floor(cell / columns);
      const place = (x: number, y: number): Point => {
        const u = (x + column) * stride, v = (y + row) * stride;
        return turned === 1 ? { x: v * scale, y: (down - u) * scale } : turned === 3 ? { x: (across - v) * scale, y: u * scale } : { x: u * scale, y: v * scale };
      };
      const middle = place(box[cell * 4]!, box[cell * 4 + 1]!), sides = [Math.exp(box[cell * 4 + 2]!) * stride * scale, Math.exp(box[cell * 4 + 3]!) * stride * scale] as const;
      const [width, height] = turned ? [sides[1], sides[0]] : sides;
      found.push({ score, width, height, x: middle.x - width / 2, y: middle.y - height / 2, marks: Array.from({ length: 5 }, (_, mark) => place(marks[cell * 10 + mark * 2]!, marks[cell * 10 + mark * 2 + 1]!)) });
    }
  }
  return found;
}

type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
export function overlap(one: Box, other: Box): number {
  const across = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x), down = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
  if (across <= 0 || down <= 0) return 0;
  return across * down / (one.width * one.height + other.width * other.height - across * down);
}

/** Half a face at the edge of one view is the same face as the whole one in another. */
const sameFace = (one: Found, other: Found): boolean => {
  if (overlap(one, other) > OVERLAP) return true;
  const small = one.width < other.width ? one : other, large = small === one ? other : one, x = small.x + small.width / 2, y = small.y + small.height / 2;
  return x > large.x && x < large.x + large.width && y > large.y && y < large.y + large.height;
};
export function distinctFaces(found: readonly Found[]): readonly Found[] {
  const kept: Found[] = [];
  for (const face of [...found].sort((left, right) => right.score - left.score)) if (!kept.some(other => sameFace(face, other))) kept.push(face);
  return kept;
}

/** The face cut out upright, eyes and mouth where the network expects them. */
export function alignedFace({ width, height, pixels }: ColourFrame, marks: readonly Point[]): Float32Array {
  // Turn, size and shift that bring the five points of the template closest to those of the face.
  const mean = (points: readonly Point[]): Point => ({ x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length });
  const from = mean(TEMPLATE), to = mean(marks);
  let along = 0, turned = 0, size = 0;
  TEMPLATE.forEach((point, index) => {
    const x = point.x - from.x, y = point.y - from.y, u = marks[index]!.x - to.x, v = marks[index]!.y - to.y;
    along += x * u + y * v; turned += x * v - y * u; size += x * x + y * y;
  });
  const a = along / size, b = turned / size, area = FACE_SIDE * FACE_SIDE, out = new Float32Array(3 * area);
  for (let row = 0; row < FACE_SIDE; row += 1) for (let column = 0; column < FACE_SIDE; column += 1) {
    const x = a * (column - from.x) - b * (row - from.y) + to.x, y = b * (column - from.x) + a * (row - from.y) + to.y;
    const left = Math.floor(x), top = Math.floor(y);
    if (left < 0 || top < 0 || left >= width - 1 || top >= height - 1) continue;
    const right = x - left, down = y - top, at = 3 * (top * width + left), below = at + 3 * width, cell = row * FACE_SIDE + column;
    for (let colour = 0; colour < 3; colour += 1) {
      out[cell + (2 - colour) * area] = (pixels[at + colour]! * (1 - right) + pixels[at + 3 + colour]! * right) * (1 - down) + (pixels[below + colour]! * (1 - right) + pixels[below + 3 + colour]! * right) * down;
    }
  }
  return out;
}

const gap = (one: Point, other: Point): number => Math.hypot(one.x - other.x, one.y - other.y);
/**
 * The recognition network answers with longer numbers the more of a face it recognises. Blurred faces, profiles and strangers
 * in the distance end below 6, a sharp face from the front above 10.
 */
export const clearness = (strength: number): number => Math.min(1, Math.max(0, (strength - 5.5) / 4.5));

export async function readFaces(frame: ColourFrame, networks: FaceNetworks, lying = true): Promise<readonly Face[]> {
  const found: Found[] = [];
  let upright: Planes | undefined;
  for (const view of detectorViews(frame.width, frame.height, lying)) {
    const planes = view.turned && upright ? turnPlanes(upright, view.turned) : viewPlanes(frame, view);
    upright ??= planes;
    found.push(...readDetections(await networks.detect(planes), view));
  }
  const faces: Face[] = [];
  for (const { x, y, width, height, marks } of distinctFaces(found)) {
    let identity: Float32Array | null = null, strength = 0;
    if (Math.max(gap(marks[0]!, marks[1]!), 0.8 * gap(marks[0]!, marks[3]!)) >= MIN_EYES_PX) {
      const numbers = await networks.recognise(alignedFace(frame, marks)), length = Math.hypot(...numbers);
      strength = length;
      if (length > 0) identity = numbers.map(value => value / length);
    }
    faces.push({ x: x / frame.width, y: y / frame.height, width: width / frame.width, height: height / frame.height, clear: clearness(strength), identity });
  }
  return faces;
}
