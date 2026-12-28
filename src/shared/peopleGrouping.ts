/** One face at one moment of one clip. Places and sizes are shares of the picture. */
export type SeenFace = {
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  /** 0 to 1: how well it can be told from other faces. */
  readonly clear: number;
  /** Length 1, alike for the same person. Null when the face is too small to say. */
  readonly identity: ArrayLike<number> | null;
};
export type FaceLook = { readonly timeMs: number; readonly faces: readonly SeenFace[] };
export type TrackedFace = Omit<SeenFace, 'identity'> & { readonly timeMs: number };
/** The same face from one look to the next, without a break. */
export type FaceTrack = { readonly clip: number; readonly faces: readonly TrackedFace[]; /** What all its looks say together; null when none was clear enough. */ readonly identity: Float64Array | null; readonly weight: number; /** The clearest look at it. */ readonly best: number };
export type PersonGroup = { readonly tracks: readonly FaceTrack[] };
export type GroupedPeople = { /** Seen longest first. */ readonly people: readonly PersonGroup[]; /** Faces nobody can put a name to: too small, too blurred or only from the side. `maybe` is the place in `people` of the one they resemble most. */ readonly unclear: readonly UnclearFace[] };
export type UnclearFace = { readonly track: FaceTrack; readonly maybe: number | null };

/** A face may be missed for this long, behind a hand or in a blur, and still be the same one. */
const TRACK_GAP_MS = 650;
/** Two faces that differ more than this are two people, also in the same place: a cut in the video, or somebody stepping in front. */
const DIFFERENT = 0.12;
/** The people who made the recognition network call faces the same from 0.363. Whole tracks say more than single pictures. */
const SAME_PERSON = 0.4;
/** Tracks that show little join the person they resemble most, if they do so clearly more than anybody else. */
const PROBABLY = 0.3, AHEAD = 0.08;
/** Enough to ask, not enough to say. Strangers get here as well, so it only counts in a clip where that person is seen for sure. */
const MAYBE = 0.15;
/** What a person has to show at least: about two clear looks. Blurred strangers would otherwise be put together as one person. */
const SURE_WEIGHT = 0.5, PERSON_WEIGHT = 1.4, PERSON_LOOK = 0.65, CLEAR = 0.3;

export function alike(one: ArrayLike<number>, other: ArrayLike<number>): number {
  let sum = 0;
  for (let at = 0; at < one.length; at += 1) sum += one[at]! * other[at]!;
  return sum;
}

type OpenTrack = { readonly faces: TrackedFace[]; weight: number; last: SeenFace; lastMs: number; lastIdentity: ArrayLike<number> | null; total: Float64Array | null };
const unit = (values: Float64Array): Float64Array => { const length = Math.sqrt(alike(values, values)); return length > 0 ? values.map(value => value / length) : values; };

/** How far apart two faces are, in faces. Shapes of the picture do not matter, only the size of a face in it. */
const apart = (one: SeenFace, other: SeenFace): number => {
  const width = Math.max(1e-6, (one.width + other.width) / 2), height = Math.max(1e-6, (one.height + other.height) / 2);
  return Math.hypot((one.x + one.width / 2 - other.x - other.width / 2) / width, (one.y + one.height / 2 - other.y - other.height / 2) / height) + Math.abs(Math.log(one.height / other.height));
};

/** Follow each face through the looks at one clip. */
export function trackFaces(clip: number, looks: readonly FaceLook[]): readonly FaceTrack[] {
  const done: OpenTrack[] = [];
  let open: OpenTrack[] = [];
  for (const { timeMs, faces } of looks) {
    done.push(...open.filter(track => timeMs - track.lastMs > TRACK_GAP_MS));
    open = open.filter(track => timeMs - track.lastMs <= TRACK_GAP_MS);
    const pairs = open.flatMap(track => faces.map(face => {
      const known = track.lastIdentity && face.identity ? alike(track.lastIdentity, face.identity) : null;
      // Somebody who moves fast is recognised further away.
      return { track, face, distance: apart(track.last, face) - (known === null ? 0 : known), fits: apart(track.last, face) < (known !== null && known > SAME_PERSON ? 2.5 : 0.9) && (known === null || known > DIFFERENT || Math.min(track.last.clear, face.clear) < CLEAR) };
    })).filter(pair => pair.fits).sort((left, right) => left.distance - right.distance);
    const taken = new Set<unknown>();
    for (const { track, face } of pairs) {
      if (taken.has(track) || taken.has(face)) continue;
      taken.add(track); taken.add(face);
      add(track, face, timeMs);
    }
    for (const face of faces) if (!taken.has(face)) { const track: OpenTrack = { faces: [], weight: 0, last: face, lastMs: timeMs, lastIdentity: null, total: null }; add(track, face, timeMs); open.push(track); }
  }
  return [...done, ...open].map(({ faces, total, weight }) => ({ clip, faces, identity: total && unit(total), weight, best: Math.max(...faces.map(face => face.clear)) }));
}

function add(track: OpenTrack, face: SeenFace, timeMs: number): void {
  const { x, y, width, height, clear, identity } = face;
  track.faces.push({ timeMs, x, y, width, height, clear });
  track.last = face; track.lastMs = timeMs;
  if (!identity || clear <= 0) return;
  if (clear >= CLEAR || !track.lastIdentity) track.lastIdentity = identity;
  const share = clear * clear;
  track.total ??= new Float64Array(identity.length);
  for (let at = 0; at < identity.length; at += 1) track.total[at]! += identity[at]! * share;
  track.weight += share;
}

type Group = { readonly tracks: FaceTrack[]; sum: Float64Array; mean: Float64Array };
const grow = (group: Group, tracks: readonly FaceTrack[], sum: Float64Array): void => {
  group.tracks.push(...tracks);
  group.sum = group.sum.map((value, at) => value + sum[at]!);
  group.mean = unit(group.sum);
};
/** One long look must not outvote everything else that is known about a person. */
const voice = (track: FaceTrack): Float64Array => track.identity!.map(value => value * Math.min(6, track.weight));

/** Put the tracks of all clips together into people. */
export function groupPeople(tracks: readonly FaceTrack[]): GroupedPeople {
  const sure = tracks.filter(track => track.identity && track.weight >= SURE_WEIGHT), rest = tracks.filter(track => !sure.includes(track));
  let groups: Group[] = sure.map(track => ({ tracks: [track], sum: voice(track), mean: track.identity! }));
  // Most alike first, so a doubtful pair is judged by everything that is known by then.
  for (;;) {
    let best = SAME_PERSON, pair: readonly [Group, Group] | null = null;
    for (let one = 0; one < groups.length; one += 1) for (let other = one + 1; other < groups.length; other += 1) {
      const score = alike(groups[one]!.mean, groups[other]!.mean);
      if (score > best) { best = score; pair = [groups[one]!, groups[other]!]; }
    }
    if (!pair) break;
    const [into, from] = pair;
    grow(into, from.tracks, from.sum);
    groups = groups.filter(group => group !== from);
  }
  // Only then, so that short looks at somebody known still found their way to them.
  const known = groups.filter(group => group.tracks.reduce((sum, track) => sum + track.weight, 0) >= PERSON_WEIGHT && group.tracks.some(track => track.best >= PERSON_LOOK));
  rest.push(...groups.filter(group => !known.includes(group)).flatMap(group => group.tracks));
  groups = known;
  const doubtful: { readonly track: FaceTrack; readonly group: Group | null }[] = [], joined: (readonly [Group, FaceTrack])[] = [];
  const inClip = new Map(groups.map(group => [group, new Set(group.tracks.map(track => track.clip))]));
  for (const track of rest) {
    const [best, next] = track.identity ? groups.map(group => ({ group, score: alike(group.mean, track.identity!) })).sort((left, right) => right.score - left.score) : [];
    if (best && best.score >= PROBABLY && best.score - (next?.score ?? 0) >= AHEAD) joined.push([best.group, track]);
    else doubtful.push({ track, group: best && best.score >= MAYBE && inClip.get(best.group)!.has(track.clip) ? best.group : null });
  }
  for (const [group, track] of joined) group.tracks.push(track);
  const seen = (group: Group): number => group.tracks.reduce((sum, track) => sum + track.faces.length, 0);
  groups.sort((left, right) => seen(right) - seen(left));
  return { people: groups.map(({ tracks }) => ({ tracks })), unclear: doubtful.map(({ track, group }) => ({ track, maybe: group && groups.indexOf(group) })) };
}
