import { alike, type FaceTrack, type GroupedPeople } from './peopleGrouping';

/** One whole person at one moment. Places are shares of the picture. */
export type SeenBody = { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly score: number; /** Alike for the same clothes. */ readonly colours: ArrayLike<number> };
export type BodyLook = { readonly timeMs: number; readonly bodies: readonly SeenBody[] };
type PlacedBody = SeenBody & { readonly timeMs: number };
/** The same body from one look to the next. */
export type BodyTrack = { readonly bodies: readonly PlacedBody[] };
export type Stay = { readonly startMs: number; readonly endMs: number; /** The largest height of the body, as a share of the picture. */ readonly size: number };

/** Somebody may be hidden behind another for this long. */
const GAP_MS = 1_600;
const NEAR = 0.3, SAME_CLOTHES = 0.62, OTHER_CLOTHES = 0.45;
/** Above this line the head is outside the picture. */
const TOP_EDGE = 0.035;
/** Somebody who lies with their arms up reaches this far down. A box that ends higher is around the chest of somebody who stands. */
const LOW_DOWN = 0.7;

const overlap = (one: SeenBody, other: SeenBody): number => {
  const across = Math.min(one.x + one.width, other.x + other.width) - Math.max(one.x, other.x), down = Math.min(one.y + one.height, other.y + other.height) - Math.max(one.y, other.y);
  return across <= 0 || down <= 0 ? 0 : across * down / (one.width * one.height + other.width * other.height - across * down);
};

export function trackBodies(looks: readonly BodyLook[]): readonly BodyTrack[] {
  type Open = { readonly bodies: PlacedBody[]; colours: Float64Array };
  const done: Open[] = [];
  let open: Open[] = [];
  for (const { timeMs, bodies } of looks) {
    const late = (track: Open): boolean => timeMs - track.bodies.at(-1)!.timeMs > GAP_MS;
    done.push(...open.filter(late)); open = open.filter(track => !late(track));
    const pairs = open.flatMap(track => bodies.map(body => {
      const place = overlap(track.bodies.at(-1)!, body), clothes = alike(track.colours, body.colours);
      return { track, body, score: place + clothes, fits: place > NEAR && clothes > OTHER_CLOTHES || place > 0.05 && clothes > SAME_CLOTHES + 0.15 };
    })).filter(pair => pair.fits).sort((left, right) => right.score - left.score), taken = new Set<unknown>();
    for (const { track, body } of pairs) {
      if (taken.has(track) || taken.has(body)) continue;
      taken.add(track); taken.add(body);
      track.bodies.push({ ...body, timeMs });
      // Light and pose change slowly, somebody else's clothes at once.
      const mixed = track.colours.map((value, at) => value * 0.9 + body.colours[at]! * 0.1), length = Math.sqrt(alike(mixed, mixed)) || 1;
      track.colours = mixed.map(value => value / length);
    }
    for (const body of bodies) if (!taken.has(body)) open.push({ bodies: [{ ...body, timeMs }], colours: Float64Array.from(body.colours) });
  }
  return [...done, ...open].map(({ bodies }) => ({ bodies }));
}

type Place = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
/** Wider than high, by what is seen of them. */
const isLying = (body: Place, shape: number): boolean => body.width * shape > body.height * 1.1;
/** Further away it is the face of somebody in front of this body. Arms held up make a body higher, so the head can be well below its top. */
const HEAD_REACH = 0.42;
/** How far a face is from where the head of this body should be, in bodies. Null when it is not theirs. */
export function headDistance(face: Place, body: Place, shape: number): number | null {
  const x = (face.x + face.width / 2 - body.x) / body.width, y = (face.y + face.height / 2 - body.y) / body.height;
  if (x < -0.03 || x > 1.03 || y < -0.03 || y > 1.03 || face.height > body.height * 1.1) return null;
  const standing = y + Math.abs(x - 0.5) * 0.6, lying = Math.min(x, 1 - x) + Math.abs(y - 0.5) * 0.3;
  const distance = isLying(body, shape) ? Math.min(standing, lying) : standing;
  return distance <= HEAD_REACH ? distance : null;
}

/** So many looks on both sides decide whether somebody else took over the place of a body, such as when two people cross. */
const SIDE_LOOKS = 8, TAKEN_OVER = 0.35;
/** One sharp look at a face says more than many dim ones, which can all be wrong in the same way. */
const SHARP_LOOK = 5;
/** What faces have to say to name a body by themselves, and how much of it has to be about one person. */
const SURE_FACES = 0.8, AGREEING = 0.75;
/** With less nobody's clothes are learned from it, so one mistake does not lead to the next. */
const KNOWN_CLOTHES = 0.3;
/** Clothes are compared with what everybody in the clip looks like. The same clothes end up near 1, other ones near 0. */
const DOUBT_CLOTHES = 0.5, CLOTHES_SAY = 1.5, CLEARLY_THEIRS = 0.7, AHEAD = 0.2;
/** Clothes as they are, without that comparison. It says nothing about somebody who is alone in a clip, because they are what everybody looks like. */
const STILL_THEM = 0.93, SAME_ALONE = 0.96;
/** Without a face only somebody close to the camera is told by their clothes, and not from a glimpse. */
const CLOSE = 0.4, GLIMPSE_LOOKS = 4;
/** A face seen this shortly before or after shows that the head is in the picture. */
const HEAD_NEAR_MS = 3_000, A_FACE = 0.02;
/** Two boxes that share this much are around the same person. */
const SAME_PLACE = 0.5;

const mean = (bodies: readonly SeenBody[]): Float64Array => {
  const sum = new Float64Array(bodies[0]?.colours.length ?? 0);
  for (const { colours } of bodies) for (let at = 0; at < sum.length; at += 1) sum[at]! += colours[at]!;
  const length = Math.sqrt(alike(sum, sum)) || 1;
  return sum.map(value => value / length);
};
const against = (colours: Float64Array, usual: Float64Array): Float64Array => {
  const rest = colours.map((value, at) => value - usual[at]!), length = Math.sqrt(alike(rest, rest)) || 1;
  return rest.map(value => value / length);
};

/** Cut a track where the clothes change at once. */
function sameWearer(track: BodyTrack, usual: Float64Array): readonly BodyTrack[] {
  const turned = (before: Float64Array, after: Float64Array): number => alike(before, after) >= STILL_THEM ? 1 : alike(against(before, usual), against(after, usual));
  const { bodies } = track, change = bodies.map((_, at) => at < SIDE_LOOKS || at > bodies.length - SIDE_LOOKS ? 1 : turned(mean(bodies.slice(at - SIDE_LOOKS, at)), mean(bodies.slice(at, at + SIDE_LOOKS)))), parts: BodyTrack[] = [];
  let from = 0;
  for (let at = 0; at < bodies.length; at += 1) {
    if (change[at]! >= TAKEN_OVER || at - from < SIDE_LOOKS || change.slice(at - SIDE_LOOKS, at + SIDE_LOOKS + 1).some(value => value < change[at]!)) continue;
    parts.push({ bodies: bodies.slice(from, at) }); from = at;
  }
  return [...parts, { bodies: bodies.slice(from) }];
}

export type NamedFace = { readonly track: FaceTrack; /** Null when the face alone does not say who it is. */ readonly person: number | null };
/**
 * When each person is in the picture, also while their face is turned away: from the bodies their faces were seen on, and their clothes.
 *
 * Somebody who lies down or looks away is easily taken for somebody else by their face. Clear faces name a body, clothes decide in doubt.
 * Only counts while the head can be in the picture. Somebody helping with a bar, whose head is above the edge, is not there.
 * `shape` is the width of the picture against its height.
 */
export function staysOf(found: readonly BodyTrack[], faces: readonly NamedFace[], shape: number): { readonly stays: ReadonlyMap<number, readonly Stay[]>; /** Whose body each face is on, where that is known. */ readonly owners: ReadonlyMap<FaceTrack, number> } {
  const close = found.filter(track => track.bodies.length >= GLIMPSE_LOOKS), usual = mean(close.map(track => ({ ...track.bodies[0]!, colours: mean(track.bodies) })));
  const tracks = found.flatMap(track => sameWearer(track, usual)), at = new Map<number, { readonly body: PlacedBody; readonly track: BodyTrack }[]>();
  for (const track of tracks) for (const body of track.bodies) { const list = at.get(body.timeMs) ?? []; list.push({ body, track }); at.set(body.timeMs, list); }
  const seen = new Map<number, { readonly face: FaceTrack['faces'][number]; readonly named: NamedFace }[]>();
  for (const named of faces) for (const face of named.track.faces) { const list = seen.get(face.timeMs) ?? []; list.push({ face, named }); seen.set(face.timeMs, list); }
  const votes = new Map<BodyTrack, { readonly timeMs: number; readonly named: NamedFace; readonly weight: number }[]>();
  for (const [timeMs, list] of seen) {
    const pairs = list.flatMap(face => (at.get(timeMs) ?? []).flatMap(place => { const distance = headDistance(face.face, place.body, shape); return distance === null ? [] : [{ face, place, distance }]; })).sort((left, right) => left.distance - right.distance), taken = new Set<unknown>();
    for (const { face, place } of pairs) {
      if (taken.has(face) || taken.has(place)) continue;
      taken.add(face); taken.add(place);
      const known = votes.get(place.track) ?? [];
      known.push({ timeMs, named: face.named, weight: face.face.clear ** SHARP_LOOK }); votes.set(place.track, known);
    }
  }

  type Wearer = { readonly track: BodyTrack; readonly clothes: Float64Array; readonly plain: Float64Array; readonly say: ReadonlyMap<number, number>; readonly total: number };
  const wearers = tracks.map((track): Wearer => {
    const say = new Map<number, number>();
    for (const { named: { person }, weight } of votes.get(track) ?? []) if (person !== null) say.set(person, (say.get(person) ?? 0) + weight);
    const plain = mean(track.bodies);
    return { track, plain, clothes: against(plain, usual), say, total: [...say.values()].reduce((sum, weight) => sum + weight, 0) };
  }), owned = new Map<Wearer, number>(), worn = new Map<number, Wearer[]>();
  const own = (wearer: Wearer, person: number): void => { owned.set(wearer, person); if (wearer.track.bodies.length >= GLIMPSE_LOOKS && wearer.total >= KNOWN_CLOTHES) worn.set(person, [...worn.get(person) ?? [], wearer]); };
  const wears = (wearer: Wearer, person: number): number | null => { const known = worn.get(person); return known ? Math.max(...known.map(other => worn.size === 1 && alike(other.plain, wearer.plain) >= SAME_ALONE ? 1 : alike(other.clothes, wearer.clothes))) : null; };
  const named = wearers.filter(wearer => wearer.total > 0).sort((left, right) => right.total - left.total), clear = named.filter(({ say, total }) => total >= SURE_FACES && Math.max(...say.values()) >= AGREEING * total);
  for (const wearer of clear) own(wearer, [...wearer.say].sort((left, right) => right[1] - left[1])[0]![0]);
  for (const wearer of named) if (!owned.has(wearer)) {
    const [best] = [...new Set([...wearer.say.keys(), ...worn.keys()])].map(person => ({ person, score: (wearer.say.get(person) ?? 0) / wearer.total * Math.min(1, 0.4 + wearer.total) + ((wears(wearer, person) ?? DOUBT_CLOTHES) - DOUBT_CLOTHES) * CLOTHES_SAY })).sort((left, right) => right.score - left.score);
    if (best && best.score > 0) own(wearer, best.person);
  }
  // Nobody is in two places at once, so the surest go first and take their person out of the question for others at that time.
  const elsewhere = (wearer: Wearer, person: number): boolean => [...owned].some(([other, who]) => {
    if (who !== person) return false;
    const then = new Map(other.track.bodies.map(body => [body.timeMs, body])), both = wearer.track.bodies.flatMap(body => { const one = then.get(body.timeMs); return one ? [overlap(body, one)] : []; });
    return both.length * 2 > wearer.track.bodies.length && both.reduce((sum, share) => sum + share, 0) < both.length * SAME_PLACE;
  });
  const nameless = wearers.filter(wearer => !owned.has(wearer) && wearer.track.bodies.length >= GLIMPSE_LOOKS && Math.max(...wearer.track.bodies.map(body => body.height)) >= CLOSE)
    .flatMap(wearer => [...worn.keys()].map(person => ({ wearer, person, score: wears(wearer, person)! }))).filter(pair => pair.score >= CLEARLY_THEIRS - AHEAD).sort((left, right) => right.score - left.score);
  for (const { wearer, person, score } of nameless) {
    if (owned.has(wearer) || score < CLEARLY_THEIRS || elsewhere(wearer, person)) continue;
    if (!nameless.some(other => other.wearer === wearer && other.person !== person && other.score > score - AHEAD && !elsewhere(wearer, other.person))) owned.set(wearer, person);
  }

  const places = new Map<number, Stay[]>(), on = new Map<FaceTrack, Map<number, number>>();
  for (const [{ track }, person] of owned) {
    const heads = votes.get(track) ?? [];
    for (const { named: { track: face } } of heads) { const count = on.get(face) ?? new Map<number, number>(); count.set(person, (count.get(person) ?? 0) + 1); on.set(face, count); }
    for (const body of track.bodies) {
      const { timeMs, y, height } = body;
      if (y <= TOP_EDGE && !(isLying(body, shape) && y + height >= LOW_DOWN) && !heads.some(head => head.weight >= A_FACE && Math.abs(head.timeMs - timeMs) <= HEAD_NEAR_MS)) continue;
      const list = places.get(person) ?? [];
      list.push({ startMs: timeMs, endMs: timeMs, size: height }); places.set(person, list);
    }
  }
  return {
    owners: new Map([...on].map(([face, count]) => [face, [...count].sort((left, right) => right[1] - left[1])[0]![0]])),
    stays: new Map([...places].map(([person, list]) => [person, list.sort((left, right) => left.startMs - right.startMs).reduce<Stay[]>((joined, stay) => {
      const last = joined.at(-1);
      if (last && stay.startMs - last.endMs <= GAP_MS) joined[joined.length - 1] = { startMs: last.startMs, endMs: Math.max(last.endMs, stay.endMs), size: Math.max(last.size, stay.size) }; else joined.push(stay);
      return joined;
    }, [])]))
  };
}

/** A face counts for sure when it was seen well or for a while. A single dim one is often no face at all, such as a hand on a bar. */
const SURE_FACE = 0.5, SURE_LOOKS = 3;
/** A shorter stay without a sure face is a mistake more often than not, and would cut into what somebody else does. */
const SHORTEST_STAY_MS = 1_000;
export type PlacedPerson = { readonly faces: readonly { readonly track: FaceTrack; readonly sure: boolean }[]; readonly stays: readonly (Stay & { readonly clip: number })[] };
/** Everybody's faces and stays in all clips, in the order of `people`. Faces on somebody else's body go to that person. */
export function placePeople({ people, unclear }: GroupedPeople, clips: readonly { readonly looks: readonly BodyLook[]; readonly shape: number }[]): readonly PlacedPerson[] {
  const placed = people.map(() => ({ faces: [] as { track: FaceTrack; sure: boolean }[], stays: [] as (Stay & { clip: number })[] }));
  for (const [clip, { looks, shape }] of clips.entries()) {
    const named: readonly NamedFace[] = [...people.flatMap(({ tracks }, person) => tracks.filter(track => track.clip === clip).map(track => ({ track, person }))), ...unclear.filter(({ track }) => track.clip === clip).map(({ track }) => ({ track, person: null }))];
    const { stays, owners } = staysOf(trackBodies(looks), named, shape);
    for (const [person, list] of stays) placed[person]!.stays.push(...list.filter(stay => stay.endMs - stay.startMs >= SHORTEST_STAY_MS).map(stay => ({ clip, ...stay })));
    for (const { track, person } of named) {
      const owner = owners.get(track) ?? person;
      if (owner !== null) placed[owner]!.faces.push({ track, sure: track.weight >= SURE_FACE || (owners.has(track) && track.faces.length >= SURE_LOOKS) });
    }
    for (const { track, maybe } of unclear) if (track.clip === clip && maybe !== null && !owners.has(track)) placed[maybe]!.faces.push({ track, sure: false });
  }
  return placed;
}
