/** Finds where something goes from picture to picture. Pure; reading the pictures happens in main. */
export type Spot = { readonly x: number; readonly y: number };

const STEP = 3, REACH = 48, LOST = 22, ALIKE = 0.75;

/**
 * The place of what is at `point` in picture `start`, for every picture, as shares of the width and height.
 * It compares a patch with its surroundings in the next picture. A patch that is lost, by a cut or because it left, stays where it was last seen. `first` and `last` are the pictures between which it was followed.
 */
export function followSpot(frames: Uint8Array, width: number, height: number, start: number, point: Spot): { readonly path: readonly Spot[]; readonly first: number; readonly last: number } {
  const size = width * height, count = Math.floor(frames.length / size), halfX = Math.round(width * 0.11), halfY = Math.round(height * 0.18);
  const limit = (value: number, half: number, most: number): number => Math.max(half, Math.min(most - 1 - half, Math.round(value)));
  const first = { x: limit(point.x * width, halfX, width), y: limit(point.y * height, halfY, height) }, found: Spot[] = Array.from({ length: count }, () => point);
  let earliest = start, latest = start;
  if (start < 0 || start >= count) return { path: found, first: 0, last: -1 };
  const difference = (one: number, a: Spot, other: number, b: Spot, most: number): number => {
    let sum = 0;
    for (let y = -halfY; y <= halfY; y += STEP) {
      let left = one * size + (a.y + y) * width + a.x - halfX, right = other * size + (b.y + y) * width + b.x - halfX;
      for (let x = -halfX; x <= halfX; x += STEP, left += STEP, right += STEP) sum += Math.abs(frames[left]! - frames[right]!);
      if (sum >= most) return Infinity;
    }
    return sum;
  };
  const points = (Math.floor(2 * halfX / STEP) + 1) * (Math.floor(2 * halfY / STEP) + 1);
  for (const direction of [1, -1]) {
    let at: Spot = first, pace: Spot = { x: 0, y: 0 }, lost = false;
    /** How different the patch is from the places around it. A strong print differs a lot even when it is off by a little. */
    const usual = (frame: number, centre: Spot): number => {
      let sum = 0, places = 0;
      for (let dy = -REACH; dy <= REACH; dy += 16) for (let dx = -REACH; dx <= REACH; dx += 16) { sum += difference(frame - direction, centre, frame, { x: limit(centre.x + dx, halfX, width), y: limit(centre.y + dy, halfY, height) }, Infinity); places += 1; }
      return sum / places;
    };
    for (let frame = start + direction; frame >= 0 && frame < count; frame += direction) {
      let best: Spot = at, least = lost ? 0 : difference(frame - direction, at, frame, at, Infinity);
      const search = (centre: Spot, reach: number, step: number): void => {
        for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) {
          const next = { x: limit(centre.x + dx, halfX, width), y: limit(centre.y + dy, halfY, height) }, value = difference(frame - direction, at, frame, next, least);
          if (value < least) { least = value; best = next; }
        }
      };
      if (!lost && least > 0) { search({ x: at.x + pace.x, y: at.y + pace.y }, 8, 4); if (least / points > 4) search(at, REACH, 8); search(best, 6, 3); search(best, 2, 1); }
      if (least / points > LOST && least > ALIKE * usual(frame, at)) lost = true;
      if (!lost) { if (direction > 0) latest = frame; else earliest = frame; pace = { x: best.x - at.x, y: best.y - at.y }; at = best; }
      found[frame] = { x: point.x + (at.x - first.x) / width, y: point.y + (at.y - first.y) / height };
    }
  }
  return { path: found, first: earliest, last: latest };
}

/** A calm version of a path, so a crop that follows it glides instead of trembling. */
export function calmPath(path: readonly Spot[], reach = 3): readonly Spot[] {
  return path.map((_, index) => {
    const near = path.slice(Math.max(0, index - reach), index + reach + 1);
    return { x: near.reduce((sum, spot) => sum + spot.x, 0) / near.length, y: near.reduce((sum, spot) => sum + spot.y, 0) / near.length };
  });
}
