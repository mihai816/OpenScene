import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { alignedFace, clearness, detectorViews, distinctFaces, readDetections, readFaces, turnPlanes, viewPlanes, type ColourFrame } from '../src/features/people/main/faceReader';
import { loadFaceNetworks } from '../src/features/people/main/faceWorker';
import { frameSize } from '../src/features/people/main/colourFrames';
import { facePoolSize } from '../src/features/people/main/facePool';

type View = ReturnType<typeof detectorViews>[number];
/** What the detector would answer for one face in the middle of a cell. */
function answer(view: View, cell: { readonly column: number; readonly row: number }, box = { width: 32, height: 40 }) {
  const [across, down] = view.turned ? [view.height, view.width] : [view.width, view.height], outputs: Record<string, Float32Array> = {};
  for (const stride of [8, 16, 32]) {
    const cells = across / stride * (down / stride);
    outputs[`cls_${stride}`] = new Float32Array(cells); outputs[`obj_${stride}`] = new Float32Array(cells); outputs[`bbox_${stride}`] = new Float32Array(cells * 4); outputs[`kps_${stride}`] = new Float32Array(cells * 10);
  }
  const at = cell.row * across / 8 + cell.column;
  outputs.cls_8![at] = 1; outputs.obj_8![at] = 0.9;
  outputs.bbox_8!.set([0, 0, Math.log(box.width / 8), Math.log(box.height / 8)], at * 4);
  return outputs;
}

describe('looking for faces', () => {
  it('looks small and large, in the shape of the picture', () => {
    expect(detectorViews(1920, 1080, false).map(({ width, height }) => [width, height])).toEqual([[640, 384], [1152, 640]]);
    expect(detectorViews(1080, 1920, true).map(({ width, height, turned }) => [width, height, turned])).toEqual([[384, 640, undefined], [384, 640, 1], [384, 640, 3], [640, 1152, undefined]]);
    expect(detectorViews(320, 320, false)).toHaveLength(1);
    for (const view of detectorViews(4000, 700, true)) expect([view.width % 32, view.height % 32, view.width <= 1536]).toEqual([0, 0, true]);
  });

  const at = (x: number, y: number, width: number, height: number) => Object.fromEntries(Object.entries({ x, y, width, height }).map(([name, value]) => [name, expect.closeTo(value, 2)]));
  it('finds the place of a face again, also of somebody lying on either side', () => {
    const [upright, one, three] = detectorViews(1920, 1080, true) as [View, View, View];
    // Column 10, row 20 of an upright view is x 80, y 160 in it, three times that in the frame.
    expect(readDetections(answer(upright, { column: 10, row: 20 }), upright)[0]).toMatchObject(at(240 - 48, 480 - 60, 96, 120));
    // A pixel at x, y stands at (384 - y, x) after a quarter turn clockwise, and at (y, 640 - x) after three.
    expect(readDetections(answer(one, { column: (384 - 160) / 8, row: 10 }), one)[0]).toMatchObject(at(240 - 60, 480 - 48, 120, 96));
    expect(readDetections(answer(three, { column: 20, row: (640 - 80) / 8 }), three)[0]).toMatchObject(at(240 - 60, 480 - 48, 120, 96));
  });

  it('turns the picture the same way as the places', () => {
    const values = new Float32Array(3 * 64 * 32); values[5 * 64 + 9] = 7;
    const turned = turnPlanes({ width: 64, height: 32, values }, 1), back = turnPlanes(turned, 3);
    expect([turned.width, turned.height, turned.values[9 * 32 + (31 - 5)]]).toEqual([32, 64, 7]);
    expect(back.values).toEqual(values);
  });

  it('keeps colours in blue, green, red order and leaves the rest of a view black', () => {
    const pixels = new Uint8Array(4 * 2 * 3).map((_, index) => [10, 20, 30][index % 3]!), planes = viewPlanes({ width: 4, height: 2, pixels }, { width: 4, height: 4, scale: 1 });
    expect([planes.values[0], planes.values[16], planes.values[32], planes.values[12]]).toEqual([10, 20, 30, 0]);
  });

  it('counts a face once that two views found', () => {
    const face = { x: 100, y: 100, width: 80, height: 100, score: 0.8, marks: [] };
    expect(distinctFaces([face, { ...face, x: 105, score: 0.9 }, { ...face, x: 130, y: 130, width: 20, height: 25 }, { ...face, x: 400 }]).map(item => item.x)).toEqual([105, 400]);
  });

  it('puts the eyes where the recognition network expects them', () => {
    const width = 400, height = 400, pixels = new Uint8Array(width * height * 3);
    // Eyes of a head that is tilted by a quarter turn and twice as large as the template.
    const marks = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]].map(([x, y]) => ({ x: 300 - y! * 2, y: 50 + x! * 2 }));
    for (let row = -4; row <= 4; row += 1) for (let column = -4; column <= 4; column += 1) pixels[3 * ((Math.round(marks[0]!.y) + row) * width + Math.round(marks[0]!.x) + column) + 2] = 200;
    expect(alignedFace({ width, height, pixels }, marks)[52 * 112 + 38]).toBeCloseTo(200, 0);
  });

  it('trusts strong answers and not weak ones', () => { expect([clearness(4), clearness(7.75), clearness(13)]).toEqual([0, 0.5, 1]); });
  it('reads large pictures smaller, never larger', () => {
    expect(frameSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(frameSize(1080, 1920)).toEqual({ width: 1080, height: 1920 });
    expect(frameSize(640, 360)).toEqual({ width: 640, height: 360 });
    expect([facePoolSize(1), facePoolSize(8), facePoolSize(64)]).toEqual([1, 4, 6]);
  });
});

/** A drawn head: enough for the detector, and the same in every runtime. */
function drawnHead(width: number, height: number, centre: { readonly x: number; readonly y: number }, size: number): ColourFrame {
  const pixels = new Uint8Array(width * height * 3).fill(90);
  const oval = (x: number, y: number, across: number, down: number, [blue, green, red]: readonly [number, number, number]): void => {
    for (let row = Math.floor(y - down); row <= y + down; row += 1) for (let column = Math.floor(x - across); column <= x + across; column += 1) {
      if (row < 0 || column < 0 || row >= height || column >= width || ((column - x) / across) ** 2 + ((row - y) / down) ** 2 > 1) continue;
      pixels.set([blue, green, red], 3 * (row * width + column));
    }
  };
  const { x, y } = centre, at = (share: number): number => share * size;
  oval(x, y - at(0.12), at(0.42), at(0.55), [25, 35, 50]); oval(x, y, at(0.36), at(0.5), [140, 170, 215]);
  for (const side of [-1, 1]) { oval(x + side * at(0.15), y - at(0.1), at(0.075), at(0.035), [240, 240, 240]); oval(x + side * at(0.15), y - at(0.1), at(0.035), at(0.035), [30, 30, 40]); oval(x + side * at(0.15), y - at(0.19), at(0.09), at(0.018), [25, 35, 50]); }
  oval(x, y + at(0.06), at(0.045), at(0.09), [115, 145, 195]); oval(x, y + at(0.25), at(0.13), at(0.035), [80, 80, 170]);
  return { width, height, pixels };
}

describe('the networks that ship with the app', () => {
  for (const native of [true, false]) it(`answer the same picture alike (${native ? 'native' : 'everywhere'})`, { timeout: 60_000 }, async () => {
    const networks = await loadFaceNetworks(join(import.meta.dirname, '../resources/face-models'), native);
    const [face] = await readFaces(drawnHead(960, 540, { x: 480, y: 270 }, 260), networks), empty = await readFaces({ width: 960, height: 540, pixels: new Uint8Array(960 * 540 * 3).fill(90) }, networks);
    expect(empty).toEqual([]);
    expect(face!.x + face!.width / 2).toBeCloseTo(0.5, 1);
    expect(face!.identity).toHaveLength(128);
    expect(Math.hypot(...face!.identity!)).toBeCloseTo(1, 4);
  });
});
