import type { FootageModel } from '../../../main/footageIndex';
import type { ContactSheet } from '../../../main/videoFrameAnalysis';
import type { DirectedClip, DirectedReel, FootageMoment } from '../shared/reelDirection';
import { ask, DATA, kept, list, object, picture, text, whole } from './askModel';
import { forStep } from './tokenLedger';

type EdgesInput = {
  readonly reel: DirectedReel; readonly clips: readonly DirectedClip[]; readonly moments: readonly FootageMoment[]; readonly model: FootageModel; readonly signal: AbortSignal; readonly directory: string;
  /** Pictures of a clip in one row after the other, without numbers. */
  readonly strip: (clip: DirectedClip, timesMs: readonly number[], columns: number) => Promise<ContactSheet | null>;
};
/** The shot as it is stands in the middle column. */
const COLUMNS = 7, MIDDLE = 4, STEP_MS = 300, AT_ONCE = 3, VERSION = 2;
/** A frame at the very edge of a clip is not always there. */
const MARGIN_MS = 40;

/** How far one picture of a shot can be moved in its clip, in steps, without leaving it and without showing seconds that another shot shows. */
export function freeSteps(reel: DirectedReel, index: number, clip: DirectedClip, at = 0): readonly number[] {
  const shot = reel.shots[index]!, part = shot.pictures[at]!, next = reel.shots[index + 1], lead = (shot.join?.ms ?? 0) / 2 * shot.speed, tail = (next?.join?.ms ?? 0) / 2 * shot.speed;
  const others = reel.shots.flatMap(other => other.pictures.filter(item => item !== part && item.assetId === part.assetId));
  return Array.from({ length: COLUMNS }, (_, column) => column + 1 - MIDDLE).filter(step => {
    const from = part.sourceStartMs + step * STEP_MS, to = part.sourceEndMs + step * STEP_MS;
    return step === 0 || from - lead >= 0 && to + tail <= clip.durationMs - MARGIN_MS && others.every(other => Math.min(other.sourceEndMs, to) - Math.max(other.sourceStartMs, from) <= Math.max(0, Math.min(other.sourceEndMs, part.sourceEndMs) - Math.max(other.sourceStartMs, part.sourceStartMs)));
  });
}

/**
 * Looks once more at how every shot begins and ends, and moves it a little in its clip where that helps.
 *
 * The director improves a draft it has seen, but nobody has seen what it answers last. What goes wrong then is nearly
 * always at an edge: a post in front of the car, a head that leaves the picture, the camera on its way to the ground. The
 * length of the shot and all cuts stay where they are, so the reel stays on the beats of its song.
 */
export async function cleanEdges({ reel, clips, moments, model, signal, directory, strip }: EdgesInput): Promise<DirectedReel> {
  // The great instant of the high point is on the beat, and a picture that stands still was chosen to the instant.
  const looked = reel.shots.flatMap((shot, index) => shot.hold || reel.peakMs >= shot.startMs && reel.peakMs < shot.endMs ? [] : shot.pictures.flatMap((part, at) => {
    const clip = clips.find(item => item.assetId === part.assetId);
    return clip ? [{ index, at, part, clip, steps: freeSteps(reel, index, clip, at) }] : [];
  })).filter(({ steps }) => steps.length > 1).map((item, order) => ({ ...item, number: order + 1 }));
  if (!looked.length) return reel;
  const { moves } = await kept(directory, 'edges', [VERSION, model.identity, looked.map(({ index, at, part }) => [index, at, part.assetId, part.sourceStartMs, part.sourceEndMs])], async () => {
    const strips: { readonly item: (typeof looked)[number]; readonly made: ContactSheet }[] = [], waiting = [...looked];
    const work = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        signal.throwIfAborted();
        const { part, clip } = next, times = [part.sourceStartMs + MARGIN_MS, part.sourceEndMs - 2 * MARGIN_MS].flatMap(at => Array.from({ length: COLUMNS }, (_, column) => Math.min(clip.durationMs - 2 * MARGIN_MS, Math.max(0, at + (column + 1 - MIDDLE) * STEP_MS))));
        const made = await strip(clip, times, COLUMNS).catch(() => null);
        if (made) strips.push({ item: next, made });
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
    if (!strips.length) return { moves: [] };
    strips.sort((left, right) => left.item.number - right.item.number);
    return ask<{ moves: readonly { readonly strip: number; readonly column: number; readonly why: string }[] }>(forStep(model, 'edges'), `You check the first and the last picture of every shot of a finished video. Each strip shows one shot, or one of the pictures that share the screen in a shot. The upper row is around the instant at which the shot begins, the lower row around the instant at which it ends, ${STEP_MS / 1000} seconds from column to column. Now it begins and ends with column ${MIDDLE}, the middle one. Another column moves the whole shot: with column 6 it begins with the 6th picture of the upper row and ends with the 6th of the lower row, and everything to the left of it in the upper row is no longer seen.
Name a strip only when its first or last picture, or one that is seen right after the first or right before the last, is bad: nearly black, a head cut off by the edge although the shot is about that person, somebody or something in front of the camera, the camera swinging to the ground or away, or a smear. Then give the column nearest to the middle with which both ends are good. When no column makes it better, leave the strip out. A dark night, haze, a person seen from behind and movement in an action are fine. Most shots are fine. ${DATA}`,
      strips.flatMap(({ item: { number, index, part, steps }, made }) => [{ type: 'text', text: `Strip ${number}, from shot ${index + 1}${reel.shots[index]!.pictures.length > 1 ? ', which shows several pictures at once' : ''}. ${moments.find(moment => moment.id === part.moment)?.does ?? ''} Columns that can be chosen: ${steps.map(step => step + MIDDLE).join(', ')}.` }, picture(made)]),
      object({ moves: list(object({ strip: whole, column: whole, why: text })) }), signal, 240_000);
  });
  let cleaned = reel;
  for (const { strip, column } of Array.isArray(moves) ? moves : []) {
    const item = looked.find(({ number }) => number === strip), step = column - MIDDLE;
    // Another shot of the same clip may have been moved before this one.
    if (!item || step === 0 || !freeSteps(cleaned, item.index, item.clip, item.at).includes(step)) continue;
    cleaned = { ...cleaned, shots: cleaned.shots.map((shot, index) => index !== item.index ? shot : { ...shot, pictures: shot.pictures.map((part, at) => at !== item.at ? part : ({ ...part, sourceStartMs: part.sourceStartMs + step * STEP_MS, sourceEndMs: part.sourceEndMs + step * STEP_MS, spareMs: Math.max(0, part.spareMs - step * STEP_MS) })) }) };
  }
  return cleaned;
}
