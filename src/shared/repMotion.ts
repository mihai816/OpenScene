/**
 * Finding repetitions in a picture that mostly stays put.
 *
 * A person lifting in front of a fixed camera changes the picture back and
 * forth along one direction. The strongest regular direction of change is the
 * lift itself, so its turning points are the top and bottom of each rep. No
 * model is asked, and the times are exact to a frame of the profile.
 */
export const REP_PROFILE = { width: 48, height: 48, rate: 12 } as const;
const PIXELS = REP_PROFILE.width * REP_PROFILE.height;

const WINDOW = 10 * REP_PROFILE.rate;
const HOP = WINDOW / 2;
/** Slower drift than this is a person walking through or the light changing. */
const TREND = 4 * REP_PROFILE.rate + 1;
const COMPONENTS = 4;
/** One rep up and down, in seconds. */
const CYCLE = { min: 1.1, max: 6.5 } as const;
/** How far the picture must swing, against the biggest swings of the same clip. */
const MIN_SWING = 0.4;
/** This close to the far end, as a share of the way there, counts as its flat part. */
const FLAT = 0.2;
/** A way up this much longer than usual in its set is a struggle. */
const STRUGGLE = 1.2;
const MIN_REPS = 2;

/** How far the real end of a movement may lie from where the picture turns back. */
const NEARBY_MS = 500;
/** One repetition: from one end of the movement to the other and back. `turnMs` is the far end. */
export type Rep = { readonly startMs: number; readonly turnMs: number; readonly endMs: number; /** 0..1 against the clip's biggest. */ readonly swing: number; /** 0..1, how much its ends look like the ends of the other reps. Low when someone walks in front, or when it is getting on or off. */ readonly usual?: number; /** How different it looks between its ends, against how far the movement goes. High when someone walks past. */ readonly passing?: number; /** Which pose its start, far end and end show. Someone who lifts one arm after the other has two poses at the same end. */ readonly poses?: readonly [number, number, number] };
export type RepMotion = {
  /** Reps in time order. The far end is `a` in one half of cases and `b` in the other; only a look at the picture says which is the top. */
  readonly reps: readonly Rep[];
  /** Change from one profile frame to the next, 0..1 against the clip's biggest. */
  readonly movement: readonly number[];
  readonly rate: number;
  /** Where the lift happens in the picture, 0..1 from the left and top, and how much of the width and height it covers. Null without reps. */
  readonly focus: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  /** The picture at the far end minus the picture at the start, on a coarse grid. Two clips of one lift agree when their reps start at the same end. */
  readonly swing: readonly number[];
  /** The usual picture, for telling which clips were filmed from the same place. */
  readonly scene: readonly number[];
};

function smooth(values: Float64Array, width: number): Float64Array {
  const half = width >> 1, out = new Float64Array(values.length);
  let sum = 0;
  const at = (index: number): number => values[Math.min(values.length - 1, Math.max(0, index))]!;
  for (let index = -half; index <= half; index += 1) sum += at(index);
  for (let index = 0; index < values.length; index += 1) {
    out[index] = sum / (2 * half + 1);
    sum += at(index + half + 1) - at(index - half);
  }
  return out;
}

/** The strongest directions of change over a window, as one value per frame. Works on frame-by-frame products, which stay small. */
function directions(frames: Uint8Array, from: number, count: number): readonly Float64Array[] {
  const mean = new Float64Array(PIXELS);
  for (let frame = 0; frame < count; frame += 1) for (let pixel = 0; pixel < PIXELS; pixel += 1) mean[pixel]! += frames[(from + frame) * PIXELS + pixel]! / count;
  const centred = new Float32Array(count * PIXELS);
  for (let frame = 0; frame < count; frame += 1) for (let pixel = 0; pixel < PIXELS; pixel += 1) centred[frame * PIXELS + pixel] = frames[(from + frame) * PIXELS + pixel]! - mean[pixel]!;
  const products = new Float64Array(count * count);
  for (let row = 0; row < count; row += 1) for (let column = row; column < count; column += 1) {
    let sum = 0;
    for (let pixel = 0, one = row * PIXELS, other = column * PIXELS; pixel < PIXELS; pixel += 1) sum += centred[one + pixel]! * centred[other + pixel]!;
    products[row * count + column] = sum; products[column * count + row] = sum;
  }
  const found: Float64Array[] = [];
  for (let component = 0; component < COMPONENTS; component += 1) {
    let vector = Float64Array.from({ length: count }, (_, index) => Math.sin((index + 1) * (component + 1.7)));
    let size = 0;
    for (let round = 0; round < 40; round += 1) {
      const next = new Float64Array(count);
      for (let row = 0; row < count; row += 1) { let sum = 0; for (let column = 0; column < count; column += 1) sum += products[row * count + column]! * vector[column]!; next[row] = sum; }
      size = Math.hypot(...next);
      if (size < 1e-9) break;
      vector = next.map(value => value / size);
    }
    if (size < 1e-9) break;
    for (let row = 0; row < count; row += 1) for (let column = 0; column < count; column += 1) products[row * count + column]! -= size * vector[row]! * vector[column]!;
    found.push(vector.map(value => value * Math.sqrt(size)));
  }
  return found;
}

/** How well a signal lines up with itself one cycle later, 0..1. */
function regularity(signal: Float64Array): number {
  const total = signal.reduce((sum, value) => sum + value * value, 0);
  if (total < 1e-9) return 0;
  let best = 0;
  const last = Math.min(signal.length - 2, Math.round(CYCLE.max * REP_PROFILE.rate));
  for (let lag = Math.round(CYCLE.min * REP_PROFILE.rate); lag <= last; lag += 1) {
    let sum = 0;
    for (let index = lag; index < signal.length; index += 1) sum += signal[index]! * signal[index - lag]!;
    best = Math.max(best, sum / total);
  }
  return best;
}

function spread(values: Float64Array): number { return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / Math.max(1, values.length)); }

/** One value per frame that goes up and down with the lift. */
export function liftSignal(frames: Uint8Array): Float64Array {
  const count = Math.floor(frames.length / PIXELS), signal = new Float64Array(count), weight = new Float64Array(count);
  let previous: { readonly from: number; readonly values: Float64Array } | undefined;
  for (let from = 0; from === 0 || from < count - HOP; from += HOP) {
    const length = Math.min(WINDOW, count - from);
    if (length < 2 * REP_PROFILE.rate) break;
    let best: { readonly values: Float64Array; readonly score: number } | undefined;
    for (const raw of directions(frames, from, length)) {
      const trend = smooth(raw, TREND), values = raw.map((value, index) => value - trend[index]!);
      const score = regularity(values) * spread(values);
      if (!best || score > best.score) best = { values, score };
    }
    if (!best) continue;
    let { values } = best;
    if (previous) {
      // A direction has no sign of its own. Keep the one that agrees with the part before.
      let agree = 0;
      for (let index = 0; index < values.length; index += 1) agree += values[index]! * (previous.values[index + from - previous.from] ?? 0);
      if (agree < 0) values = values.map(value => -value);
    }
    for (let index = 0; index < length; index += 1) {
      const share = Math.sin(Math.PI * (index + 0.5) / length) ** 2 + 1e-3;
      signal[from + index]! += values[index]! * share; weight[from + index]! += share;
    }
    previous = { from, values };
  }
  return signal.map((value, index) => weight[index]! > 0 ? value / weight[index]! : 0);
}

export const COARSE = 12;
/** Where the picture changes over the reps, and in which direction. */
function placeOfLift(frames: Uint8Array, reps: readonly Rep[]): Pick<RepMotion, 'focus' | 'swing'> {
  const swing = new Float64Array(COARSE * COARSE), energy = new Float64Array(PIXELS), last = Math.floor(frames.length / PIXELS) - 1;
  const frameAt = (ms: number): number => Math.min(last, Math.round(ms * REP_PROFILE.rate / 1000)) * PIXELS;
  for (const rep of reps) {
    const from = frameAt(rep.startMs), far = frameAt(rep.turnMs), to = frameAt(rep.endMs);
    for (let pixel = 0; pixel < PIXELS; pixel += 1) {
      const there = frames[far + pixel]! - frames[from + pixel]!, back = frames[far + pixel]! - frames[to + pixel]!;
      // What moves there and comes back is the lift. Someone walking past only does one of them.
      const both = there * back > 0 ? Math.sign(there) * Math.min(Math.abs(there), Math.abs(back)) : 0;
      energy[pixel]! += Math.abs(both) / reps.length;
      swing[Math.floor(Math.floor(pixel / REP_PROFILE.width) * COARSE / REP_PROFILE.height) * COARSE + Math.floor(pixel % REP_PROFILE.width * COARSE / REP_PROFILE.width)]! += both / reps.length;
    }
  }
  const most = energy.reduce((high, value) => Math.max(high, value), 0);
  if (most < 1) return { focus: null, swing: [] };
  const across = new Float64Array(REP_PROFILE.width), down = new Float64Array(REP_PROFILE.height);
  for (let pixel = 0; pixel < PIXELS; pixel += 1) {
    const value = energy[pixel]! > most * 0.2 ? energy[pixel]! : 0;
    across[pixel % REP_PROFILE.width]! += value; down[Math.floor(pixel / REP_PROFILE.width)]! += value;
  }
  const span = (values: Float64Array): { readonly middle: number; readonly size: number } => {
    const total = values.reduce((sum, value) => sum + value, 0);
    const point = (share: number): number => { let sum = 0; for (let index = 0; index < values.length; index += 1) { sum += values[index]!; if (sum >= total * share) return (index + 0.5) / values.length; } return 1; };
    return { middle: (point(0.1) + point(0.9)) / 2, size: point(0.95) - point(0.05) };
  };
  const [x, y] = [span(across), span(down)], round = (value: number): number => Math.round(value * 1000) / 1000;
  return { focus: { x: round(x.middle), y: round(y.middle), width: round(x.size), height: round(y.size) }, swing: Array.from(swing, value => Math.round(value * 10) / 10) };
}

type Turn = { readonly at: number; readonly value: number };
/** Turning points, ignoring wobbles smaller than `least`. */
function turns(signal: Float64Array, least: number): readonly Turn[] {
  const found: Turn[] = [];
  let extreme: Turn = { at: 0, value: signal[0] ?? 0 }, low = extreme, high = extreme, direction = 0;
  for (let at = 1; at < signal.length; at += 1) {
    const value = signal[at]!;
    if (direction === 0) {
      if (value > high.value) high = { at, value };
      if (value < low.value) low = { at, value };
      if (value - low.value > least) { found.push(low); direction = 1; extreme = { at, value }; }
      else if (high.value - value > least) { found.push(high); direction = -1; extreme = { at, value }; }
    } else if ((value - extreme.value) * direction > 0) extreme = { at, value };
    else if ((extreme.value - value) * direction > least) { found.push(extreme); direction = -direction; extreme = { at, value }; }
  }
  if (direction !== 0) found.push(extreme);
  return found;
}

/** Compare the start, far end and end of every rep with what those moments mostly look like. */
function howUsual(frames: Uint8Array, reps: readonly Rep[]): readonly Rep[] {
  if (reps.length < 3) return reps;
  const last = Math.floor(frames.length / PIXELS) - 1, frameAt = (ms: number): number => Math.min(last, Math.round(ms * REP_PROFILE.rate / 1000)) * PIXELS;
  const typical = (moments: readonly number[]): Uint8Array => Uint8Array.from({ length: PIXELS }, (_, pixel) => moments.map(from => frames[from + pixel]!).sort((left, right) => left - right)[moments.length >> 1]!);
  const near = typical(reps.flatMap(rep => [frameAt(rep.startMs), frameAt(rep.endMs)])), far = typical(reps.map(rep => frameAt(rep.turnMs)));
  const apart = (from: number, picture: Uint8Array): number => { let sum = 0; for (let pixel = 0; pixel < PIXELS; pixel += 1) sum += Math.abs(frames[from + pixel]! - picture[pixel]!); return sum / PIXELS; };
  let travel = 0;
  for (let pixel = 0; pixel < PIXELS; pixel += 1) travel += Math.abs(far[pixel]! - near[pixel]!) / PIXELS;
  const phases = [1, 2, 3].flatMap(part => [(rep: Rep): number => frameAt(rep.startMs + (rep.turnMs - rep.startMs) * part / 4), (rep: Rep): number => frameAt(rep.turnMs + (rep.endMs - rep.turnMs) * part / 4)]).map(at => ({ at, picture: typical(reps.map(at)) }));
  // The same pose never repeats exactly. Only a difference larger than the movement itself says something else is going on.
  // The same pose looks alike every time. Two arms that take turns do not.
  const known: number[] = [], apartFrom = (one: number, other: number): number => { let sum = 0; for (let pixel = 0; pixel < PIXELS; pixel += 1) sum += Math.abs(frames[one + pixel]! - frames[other + pixel]!); return sum / PIXELS; };
  const poseAt = (ms: number): number => {
    const from = frameAt(ms), distance = known.map(pose => apartFrom(pose, from)), closest = distance.indexOf(Math.min(...distance));
    return closest >= 0 && distance[closest]! < travel * 0.7 ? closest : known.push(from) - 1;
  };
  return reps.map(rep => {
    const worst = Math.max(apart(frameAt(rep.startMs), near), apart(frameAt(rep.turnMs), far), apart(frameAt(rep.endMs), near)) / Math.max(1, travel);
    // Someone who walks past in the middle of a rep shows up between its ends.
    const passing = Math.max(...phases.map(({ at, picture }) => apart(at(rep), picture))) / Math.max(1, travel);
    return { ...rep, poses: [poseAt(rep.startMs), poseAt(rep.turnMs), poseAt(rep.endMs)] as const, passing: Math.round(passing * 100) / 100, usual: Math.round(Math.min(1, Math.max(0, 1.8 - worst)) * 100) / 100 };
  });
}

/**
 * With one arm after the other, the picture as a whole turns back a little before or after the weight does. The weight stands still for a moment at either
 * end, so each end moves to the stillest moment close by. Ends that two reps share stay shared, and none passes the next.
 */
export function atRest(reps: readonly Rep[], movement: readonly number[], rate: number): readonly Rep[] {
  const ends = [...new Set(reps.flatMap(rep => [rep.startMs, rep.turnMs, rep.endMs]))].sort((left, right) => left - right), moved = new Map<number, number>();
  for (const [index, ms] of ends.entries()) {
    const room = Math.min(NEARBY_MS, 0.35 * Math.min(ms - (ends[index - 1] ?? -Infinity), (ends[index + 1] ?? Infinity) - ms)), here = Math.round(ms * rate / 1000);
    let best = here;
    for (let at = Math.max(1, here - Math.floor(room * rate / 1000)); at <= Math.min(movement.length - 1, here + Math.floor(room * rate / 1000)); at += 1) if (movement[at]! < movement[best]!) best = at;
    // Without a clear pause the turning point is as good as any other.
    if (best !== here && movement[best]! < 0.6 * movement[here]!) moved.set(ms, Math.round(best * 1000 / rate));
  }
  const at = (ms: number): number => moved.get(ms) ?? ms;
  return reps.map(rep => ({ ...rep, startMs: at(rep.startMs), turnMs: at(rep.turnMs), endMs: at(rep.endMs) }));
}

export function findRepMotion(frames: Uint8Array): RepMotion {
  const count = Math.floor(frames.length / PIXELS), { rate } = REP_PROFILE;
  const change = new Float64Array(Math.max(0, count));
  for (let frame = 1; frame < count; frame += 1) {
    let sum = 0;
    for (let pixel = 0; pixel < PIXELS; pixel += 1) sum += Math.abs(frames[frame * PIXELS + pixel]! - frames[(frame - 1) * PIXELS + pixel]!);
    change[frame] = sum / PIXELS;
  }
  const most = change.reduce((high, value) => Math.max(high, value), 0), movement = Array.from(change, value => most < 0.5 ? 0 : Math.round(value / most * 1000) / 1000);
  const scene = Array.from({ length: PIXELS }, (_, pixel) => {
    const values = Array.from({ length: Math.min(count, 41) }, (_, index) => frames[Math.floor(index * (count - 1) / Math.max(1, Math.min(count, 41) - 1)) * PIXELS + pixel]!);
    return values.sort((left, right) => left - right)[values.length >> 1] ?? 0;
  });
  if (count < CYCLE.min * MIN_REPS * rate || most < 0.5) return { reps: [], movement, rate, scene, focus: null, swing: [] };
  const signal = smooth(liftSignal(frames), 3);
  const sizes = Array.from(signal, Math.abs).sort((left, right) => left - right), usual = (sizes[Math.floor(sizes.length * 0.9)] ?? 0) * 2;
  // A swing of the picture this small is breathing or compression.
  if (usual / Math.sqrt(PIXELS) < 0.4) return { reps: [], movement, rate, scene, focus: null, swing: [] };
  const found = turns(signal, usual * MIN_SWING);
  const time = (at: number): number => Math.round(at * 1000 / rate);
  /** Every other turning point is the far end, so there are two ways to read the same movement. */
  const read = (offset: number): readonly Rep[] => {
    const reps: Rep[] = [];
    for (let index = offset; index + 2 < found.length; index += 2) {
      const [start, turn, end] = [found[index]!, found[index + 1]!, found[index + 2]!];
      const seconds = (end.at - start.at) / rate, there = Math.abs(turn.value - start.value), back = Math.abs(end.value - turn.value);
      if (seconds < CYCLE.min || seconds > CYCLE.max || Math.min(there, back) < 0.45 * Math.max(there, back)) continue;
      reps.push({ startMs: time(start.at), turnMs: time(turn.at), endMs: time(end.at), swing: Math.min(1, Math.round((there + back) / 2 / usual * 100) / 100) });
    }
    return inSets(reps);
  };
  const [one, other] = [read(0), read(1)], measured = other.length > one.length ? other : one;
  const rises = measured.map(rep => rep.turnMs - rep.startMs).sort((left, right) => left - right), usualRise = rises[(rises.length - 1) >> 1] ?? 0;
  /** A rep that is a struggle levels out before it is really at the top. The top is the last time it turns back before it comes down. */
  const reps = measured.map(rep => {
    if (rep.turnMs - rep.startMs < STRUGGLE * usualRise) return rep;
    const frame = (ms: number): number => Math.round(ms * rate / 1000), turn = frame(rep.turnMs), top = signal[turn]!, flat = FLAT * Math.min(Math.abs(top - signal[frame(rep.startMs)]!), Math.abs(top - signal[frame(rep.endMs)]!));
    let best = turn;
    const away = (at: number): number => Math.abs(signal[at]! - top);
    for (let at = turn + 1; at < frame(rep.endMs) && away(at) <= flat; at += 1) if (away(at) < away(at - 1) && away(at) <= away(at + 1)) best = at;
    return { ...rep, turnMs: time(best) };
  });
  return { reps: howUsual(frames, atRest(reps, movement, rate)), movement, rate, scene, ...placeOfLift(frames, reps) };
}

/** Whether two swings go the same way, above 0, or opposite ways, below 0. People do not stand on the same spot, so one may be moved to fit the other. */
export function swingAgreement(one: readonly number[], other: readonly number[]): number {
  if (one.length !== COARSE * COARSE || other.length !== one.length) return 0;
  let best = 0;
  for (let down = -3; down <= 3; down += 1) for (let across = -3; across <= 3; across += 1) {
    let sum = 0;
    for (let y = Math.max(0, -down); y < Math.min(COARSE, COARSE - down); y += 1) for (let x = Math.max(0, -across); x < Math.min(COARSE, COARSE - across); x += 1) sum += one[y * COARSE + x]! * other[(y + down) * COARSE + x + across]!;
    // A small move is likelier than a large one.
    sum *= 1 - 0.04 * (Math.abs(down) + Math.abs(across));
    if (Math.abs(sum) > Math.abs(best)) best = sum;
  }
  return best;
}

/** The same movement read from its other end: what was the far end becomes the start. */
export function fromOtherEnd(reps: readonly Rep[]): readonly Rep[] {
  return reps.flatMap((rep, index) => {
    const next = reps[index + 1];
    return next && next.startMs === rep.endMs ? [{ startMs: rep.turnMs, turnMs: rep.endMs, endMs: next.turnMs, swing: Math.min(rep.swing, next.swing), ...(rep.poses && next.poses ? { poses: [rep.poses[1], rep.poses[2], next.poses[1]] as const } : {}), ...(rep.passing === undefined || next.passing === undefined ? {} : { passing: Math.max(rep.passing, next.passing) }), ...(rep.usual === undefined || next.usual === undefined ? {} : { usual: Math.min(rep.usual, next.usual) }) }] : [];
  });
}

/** A single swing is someone walking past. Reps come in a row, about as far and about as long as each other. */
function inSets(reps: readonly Rep[]): readonly Rep[] {
  const sets: Rep[][] = [];
  for (const rep of reps) {
    const set = sets.at(-1), last = set?.at(-1);
    const alike = last && rep.startMs - last.endMs <= 1_500 && (rep.endMs - rep.startMs) / (last.endMs - last.startMs) > 0.4 && (rep.endMs - rep.startMs) / (last.endMs - last.startMs) < 2.5
      && Math.min(rep.swing, last.swing) >= 0.4 * Math.max(rep.swing, last.swing);
    if (alike) set!.push(rep); else sets.push([rep]);
  }
  return sets.filter(set => set.length >= MIN_REPS).flat();
}

/** How alike two usual pictures are, -1..1. Clips from one tripod position are close to 1 whoever stands in front. */
export function sceneLikeness(one: readonly number[], other: readonly number[]): number {
  if (one.length !== other.length || one.length === 0) return 0;
  const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
  const [left, right] = [mean(one), mean(other)];
  let both = 0, first = 0, second = 0;
  for (let index = 0; index < one.length; index += 1) { const a = one[index]! - left, b = other[index]! - right; both += a * b; first += a * a; second += b * b; }
  return first < 1e-9 || second < 1e-9 ? 0 : both / Math.sqrt(first * second);
}
