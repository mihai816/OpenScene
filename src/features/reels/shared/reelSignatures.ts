import type { DirectedShot, FootageMoment } from './reelDirection';

/**
 * The one bold idea of a reel.
 *
 * Asked only for "one bold idea", a director finds the same one every time, because each reel is planned without knowing
 * the others. So the ideas are named, the ones used last are not offered again, and each can be recognised in the
 * finished shots.
 */
type Facts = { readonly shots: readonly DirectedShot[]; readonly momentsOf: (shot: DirectedShot) => readonly FootageMoment[] };
type Signature = { readonly id: string; readonly says: string; readonly missing: string; readonly shown: (facts: Facts) => boolean };
const lasts = (shot: DirectedShot): number => shot.endMs - shot.startMs;
const middle = (shots: readonly DirectedShot[]): number => [...shots.map(lasts)].sort((left, right) => left - right)[Math.floor(shots.length / 2)] ?? 0;

export const REEL_SIGNATURES = [
  { id: 'together', says: 'Several pictures glide in one after the other and answer each other: the same gesture by different people, one thing from three sides, here and there at the same time. It needs two or three moments that truly belong together.',
    missing: 'a layout with several pictures whose join is not cut, so that they glide in', shown: ({ shots }) => shots.some(shot => shot.pictures.some(picture => picture.enter)) },
  { id: 'portrait', says: 'The picture stands still on somebody at their best instant, on the beat, and then life goes on. Once for each main person, or once for the one it is about. It needs sharp, well lit instants with a true expression.',
    missing: 'hold: stop on at least one shot', shown: ({ shots }) => shots.some(shot => shot.hold) },
  { id: 'voice', says: 'The song stops, and only the real sound of one shot is heard: a laugh, a sentence, breath, water, a knock. Then the song comes back with the next picture. It needs a clip with a sound worth hearing. Silence, wind or a noisy room is not one.',
    missing: 'hear: alone on one shot', shown: ({ shots }) => shots.some(shot => shot.hear === 'alone') },
  { id: 'passage', says: 'One movement carries from one place into another: what leaves the picture on one side goes on in the next place in the same direction, or somebody comes right up to the camera and the next place is there. It needs two moments in different places that move the same way.',
    missing: 'two shots of different clips one after the other that move in the same direction, or a slide in the direction of the movement', shown: ({ shots, momentsOf }) => shots.some((shot, index) => {
      const before = shots[index - 1], [one] = before ? momentsOf(before) : [], [other] = momentsOf(shot);
      return shot.join?.type.startsWith('slide') || one && other && one.assetId !== other.assetId && one.moves !== 'none' && one.moves === other.moves;
    }) },
  { id: 'unbroken', says: 'One shot is allowed to run much longer than anybody expects, seven seconds and more, because something in it keeps growing: an attempt, a joke, a run into the water, a face that slowly gives in to a smile. Everything around it is shorter, so it feels like time opens up.',
    missing: 'one whole shot of at least seven seconds that is twice as long as most others', shown: ({ shots }) => shots.some(shot => shot.layout === 'whole' && !shot.hold && lasts(shot) >= 6_800 && lasts(shot) >= middle(shots) * 1.9) },
  { id: 'circle', says: 'The reel ends where it began, and now it means something else: the same person, place or gesture as in the first shot, later, changed or answered. It needs two moments of the same clip, or of the same person in the same place, that differ in one clear way.',
    missing: 'a last shot with the clip of the first shot, or with the same person in the same kind of picture', shown: ({ shots, momentsOf }) => {
      const [first] = shots, last = shots.at(-1);
      if (!first || !last || first === last) return false;
      const [one] = momentsOf(first), [other] = momentsOf(last);
      return Boolean(one && other && (one.assetId === other.assetId || one.size === other.size && one.people.some(name => other.people.includes(name))));
    } }
] as const satisfies readonly Signature[];
export type ReelSignatureId = (typeof REEL_SIGNATURES)[number]['id'];
export const isReelSignature = (value: unknown): value is ReelSignatureId => REEL_SIGNATURES.some(signature => signature.id === value);

/** How many of the last reels are remembered. With six ideas, half of them are always new. */
export const SIGNATURES_REMEMBERED = 3;
export const freshSignatures = (recent: readonly ReelSignatureId[]): readonly (typeof REEL_SIGNATURES)[number][] => REEL_SIGNATURES.filter(signature => !recent.slice(-SIGNATURES_REMEMBERED).includes(signature.id));

/** What is wrong with the signature that was announced, in words for the director. */
export function signatureProblems(id: ReelSignatureId, facts: Facts): readonly string[] {
  const signature: Signature = REEL_SIGNATURES.find(item => item.id === id)!, stopped = facts.shots.findIndex(shot => shot.hear === 'alone');
  return [...(signature.shown(facts) ? [] : [`The signature you chose, "${id}", is not in the shots. It needs ${signature.missing}.`]),
    ...(id !== 'voice' && stopped >= 0 ? [`The song stops in shot ${stopped + 1}, but the signature of this reel is "${id}". Let the song play on, so that one idea stands out.`] : [])];
}
