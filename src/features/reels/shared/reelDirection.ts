import { applyEditorOperations } from '../../../shared/editorOperations';
import { PANEL_SLIDE_MS, panelFocusForPoint, type PanelArea, type PanelSide } from '../../../shared/clipPanel';
import { CLIP_EFFECT_RANGES, type MediaAsset, type TimelineDocument, type TransitionType } from '../../../shared/timelineTypes';
import { clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import { reelApproach, type ReelApproach, type ReelApproachId } from './reelApproaches';
import { signatureProblems, type ReelSignatureId } from './reelSignatures';
import { shareOf, type SoundSpan } from './clipSounds';
import type { SongEntry, SongMap } from './songMap';

/**
 * A reel that was directed shot by shot: what somebody who looked at all of the clips wants to show, turned into exact
 * times on the beats of the song, checked against what any good edit has in common, and built from ordinary edits.
 *
 * Nothing here knows what kind of video it is. What is good for a day at the gym, a trip and a dinner alike belongs here.
 * What is good for one of them is for the director to see in the clips.
 */
export type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
export type FootageMoment = {
  readonly id: string; readonly assetId: string; readonly clip: number;
  /** The stretch in which it can be used, in the clip's own time, and the instant that says most. */
  readonly fromMs: number; readonly toMs: number; readonly keyMs: number;
  readonly does: string; readonly people: readonly string[]; readonly size: 'detail' | 'close' | 'medium' | 'wide';
  readonly role: string; readonly energy: number; readonly beauty: number; readonly feeling: number;
  readonly camera: string; readonly moves: string; readonly flaw: string;
  /** Instants at which it cannot be used: a head cut off, a blur, somebody in front of the camera. */
  readonly badMs?: readonly number[] | undefined;
  /** Around the people or the thing it is about, as parts of the picture. */
  readonly box: Box;
};
export type DirectedClip = { readonly assetId: string; readonly name: string; readonly durationMs: number; readonly width: number; readonly height: number; readonly frameRate?: number | undefined; readonly flickers?: boolean | undefined; /** Voices and knocks, ten values a second, in dB. */ readonly voice?: readonly number[] | undefined; /** How loud all of its sound is in every tenth of a second, in dB. A voice is part of that, and an engine or wind can be far louder. */ readonly loud?: readonly number[] | undefined; /** What is heard in it. Left out when nobody could tell. */ readonly sounds?: readonly SoundSpan[] | undefined };

export const LAYOUTS = {
  whole: { wide: [[0, 0, 1, 1]], tall: [[0, 0, 1, 1]], says: 'one picture fills the screen' },
  halves: { wide: [[0, 0, 1 / 2, 1], [1 / 2, 0, 1 / 2, 1]], tall: [[0, 0, 1, 1 / 2], [0, 1 / 2, 1, 1 / 2]], says: 'two pictures of equal size' },
  thirds: { wide: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]], tall: [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]], says: 'three pictures of equal size' },
  bigFirst: { wide: [[0, 0, 2 / 3, 1], [2 / 3, 0, 1 / 3, 1 / 2], [2 / 3, 1 / 2, 1 / 3, 1 / 2]], tall: [[0, 0, 1, 2 / 3], [0, 2 / 3, 1 / 2, 1 / 3], [1 / 2, 2 / 3, 1 / 2, 1 / 3]], says: 'the first picture large, two small ones after it' },
  bigLast: { wide: [[0, 0, 1 / 3, 1 / 2], [0, 1 / 2, 1 / 3, 1 / 2], [1 / 3, 0, 2 / 3, 1]], tall: [[0, 0, 1 / 2, 1 / 3], [1 / 2, 0, 1 / 2, 1 / 3], [0, 1 / 3, 1, 2 / 3]], says: 'two small ones first, the last picture large' }
} as const satisfies Record<string, { readonly wide: readonly (readonly number[])[]; readonly tall: readonly (readonly number[])[]; readonly says: string }>;
export type LayoutId = keyof typeof LAYOUTS;
export const JOINS = ['cut', 'dissolve', 'defocus', 'slideLeft', 'slideRight', 'slideUp', 'slideDown'] as const;
export type Join = (typeof JOINS)[number];
/** `talk`: what people say leads, and the song goes on so quietly that it is only felt. */
export const HEARD = ['off', 'under', 'over', 'talk', 'alone'] as const;
export type Heard = (typeof HEARD)[number];
export const PUSHES = ['none', 'closer'] as const;
/** `stop`: the picture stands still for a moment at its key instant, and then goes on. */
export const HOLDS = ['none', 'stop'] as const;
const TRANSITION: Readonly<Record<Exclude<Join, 'cut'>, { readonly type: TransitionType; readonly ms: number }>> = {
  dissolve: { type: 'crossfade', ms: 900 }, defocus: { type: 'defocus', ms: 900 }, slideLeft: { type: 'slideLeft', ms: 900 }, slideRight: { type: 'slideRight', ms: 900 }, slideUp: { type: 'slideUp', ms: 900 }, slideDown: { type: 'slideDown', ms: 900 }
};

/** What the director asks for. Times are as rough as somebody says them. */
export type WantedShot = {
  readonly pictures: readonly { readonly moment: string; readonly fromSeconds: number; readonly closer: boolean }[];
  readonly layout: LayoutId; readonly beats: number; readonly join: Join; readonly push: (typeof PUSHES)[number]; readonly slow: boolean; readonly hold?: (typeof HOLDS)[number] | undefined; readonly hear: Heard; readonly why: string;
};
export type WantedReel = { readonly approach: ReelApproachId; readonly signature?: ReelSignatureId | undefined; readonly idea: string; readonly songFrom: string; readonly peakShot: number; readonly shots: readonly WantedShot[] };

export type DirectedPicture = { readonly assetId: string; readonly moment: string; readonly sourceStartMs: number; readonly sourceEndMs: number; /** How much of the clip may still be shown after its end. */ readonly spareMs: number; readonly area: PanelArea | null; readonly enter?: PanelSide | undefined; /** The middle of what matters, as parts of the picture. */ readonly point: { readonly x: number; readonly y: number }; readonly zoom: number; readonly flickers?: boolean | undefined };
export type DirectedShot = { readonly id: string; readonly startMs: number; readonly endMs: number; readonly layout: LayoutId; readonly pictures: readonly DirectedPicture[]; readonly join: { readonly type: TransitionType; readonly ms: number } | null; readonly push: (typeof PUSHES)[number]; readonly speed: number; /** From when the picture stands still, how long, and what is shown. */ readonly hold?: { readonly atMs: number; readonly ms: number; readonly sourceMs: number } | undefined; readonly hear: Heard; /** How much louder or quieter than it was filmed, in dB. */ readonly gainDb?: number | undefined; readonly why: string };
export type DirectedReel = {
  readonly version: 1; readonly approach: ReelApproachId; readonly signature?: ReelSignatureId | undefined; readonly idea: string; readonly wide: boolean; readonly durationMs: number; readonly peakMs: number;
  readonly shots: readonly DirectedShot[];
  /** The stretches of the song, and where in the reel each is heard. It pauses in between. */
  readonly song: readonly { readonly startMs: number; readonly sourceStartMs: number; readonly sourceEndMs: number }[];
  readonly bpm: number; readonly fadeMs: number; readonly notes: readonly string[];
  /** How loud the song is in this reel, and how loud under talk, as parts of its own level. */
  readonly mix?: { readonly song: number; readonly low: number } | undefined;
};

export type DirectionFacts = {
  readonly moments: readonly FootageMoment[]; readonly clips: readonly DirectedClip[]; readonly song: SongMap; readonly wide: boolean;
  /** Left out, thirty to fifty seconds, as the clips allow. */
  readonly seconds?: number | undefined; readonly approach?: ReelApproachId | undefined;
  /** The clips' own sound was turned off. */
  readonly mute?: boolean | undefined;
  /** The person asked for somebody or something in particular, so nobody has to get an equal share. */
  readonly uneven?: boolean | undefined;
};
/** `must` cannot be built or would look broken. `should` is told to the director, and is let go when it cannot be had. */
export type DirectionProblem = { readonly must: boolean; readonly text: string; /** The shot without which it would be right, counted from 0. */ readonly shot?: number | undefined };

const FREE_SECONDS = { least: 28, most: 55 } as const;
/** How long a reel can be when nobody says how long. Little footage makes a short reel, not a thin one: weak moments count half, and one long recording soon looks the same. */
export function freeSeconds(moments: readonly FootageMoment[]): { readonly least: number; readonly most: number } {
  const different = 14 + 8 * new Set(moments.map(moment => moment.assetId)).size, good = moments.reduce((sum, moment) => sum + (moment.toMs - moment.fromMs) / 1_000 * (moment.energy + moment.beauty + moment.feeling >= 14 ? 1 : 0.5), 0), least = Math.round(Math.min(FREE_SECONDS.least, Math.max(9, Math.min(good * 0.35, different - 10))));
  return { least, most: Math.round(Math.min(FREE_SECONDS.most, Math.max(least + 8, Math.min(good * 0.7, different)))) };
}
/** More than this brings up more noise than voice. */
const MOST_GAIN_DB = 12;
const HANDLE_MS = 450, ENDING_MS = 1_500;
const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
const areaOf = ([x, y, width, height]: readonly number[]): PanelArea => ({ x: x!, y: y!, width: width!, height: height! });
const said = (ms: number): string => `${Math.round(ms / 100) / 10} s`;
const FRAMES = { wide: { width: 1920, height: 1080 }, tall: { width: 1080, height: 1920 } } as const;

/** How much of a picture can be seen in a place of this size, on each side, when it fills it. */
function seenPart(clip: DirectedClip, area: PanelArea | null, wide: boolean, zoom: number): { readonly width: number; readonly height: number } {
  const frame = FRAMES[wide ? 'wide' : 'tall'], width = frame.width * (area?.width ?? 1), height = frame.height * (area?.height ?? 1), cover = Math.max(width / clip.width, height / clip.height) * zoom;
  return { width: Math.min(1, width / (clip.width * cover)), height: Math.min(1, height / (clip.height * cover)) };
}
/** Closer, so that somebody small can be made out, but never so close that the picture turns soft. */
function closerZoom(clip: DirectedClip, area: PanelArea | null, wide: boolean, box: Box): number {
  const frame = FRAMES[wide ? 'wide' : 'tall'], cover = Math.max(frame.width * (area?.width ?? 1) / clip.width, frame.height * (area?.height ?? 1) / clip.height);
  return clamp(Math.max(1.3, 0.45 / Math.max(0.05, box.bottom - box.top)), 1.22, clamp(1.15 / cover, 1.22, 2.2));
}
/** The middle of the part to show. What does not fit is lost at the bottom, because faces are at the top. */
function pointFor(box: Box, seen: { readonly width: number; readonly height: number }): { readonly x: number; readonly y: number } {
  const headroom = seen.height * 0.08, tall = box.bottom - box.top + headroom;
  return { x: clamp((box.left + box.right) / 2, 0, 1), y: clamp(tall <= seen.height ? (box.top + box.bottom) / 2 : box.top - headroom + seen.height / 2, 0, 1) };
}

/** The part of the clip in which its face, or else the middle of its subject, can be judged: as many of its pixels as fill `shownPx` of the finished picture. */
export function closeLookAt(picture: Pick<DirectedPicture, 'area' | 'zoom'>, box: Box, clip: DirectedClip, wide: boolean, shownPx: number): { readonly sizePx: number; readonly at: { readonly x: number; readonly y: number } } {
  const frame = FRAMES[wide ? 'wide' : 'tall'], cover = Math.max(frame.width * (picture.area?.width ?? 1) / clip.width, frame.height * (picture.area?.height ?? 1) / clip.height) * picture.zoom, sizePx = Math.round(shownPx / cover);
  return { sizePx, at: { x: (box.left + box.right) / 2, y: clamp(box.top + Math.min((box.bottom - box.top) / 2, sizePx / clip.height * 0.4), 0, 1) } };
}

/** The beats the song itself has played when shot `end` begins. It waits during a shot whose clip is heard alone. */
const playedBeats = (beats: readonly number[], end: number, waits: (index: number) => boolean): number => beats.slice(0, end).reduce((sum, count, index) => sum + (waits(index) ? 0 : count), 0);

/**
 * Beats before the high point are moved a little so that its great instant, `lead` beats into the shot, falls where the song
 * gets louder. A high point that is heard alone has the song come back there right after it.
 */
function onTheRise(beats: readonly number[], peak: number, lead: number, entry: SongEntry, room: (index: number) => { readonly least: number; readonly most: number }, waits: (index: number) => boolean): readonly number[] {
  const before = playedBeats(beats, peak, waits) + (waits(peak) ? 0 : lead), rises = entry.turns.filter(turn => turn.db > 0);
  const rise = rises.reduce<typeof rises[number] | undefined>((best, turn) => !best || Math.abs(turn.afterBeats - before) < Math.abs(best.afterBeats - before) ? turn : best, undefined);
  if (!rise || Math.abs(rise.afterBeats - before) > Math.max(6, before * 0.15)) return beats;
  const moved = [...beats];
  let left = rise.afterBeats - before;
  for (let round = 0; left !== 0 && round < 8; round += 1) for (const index of [...Array(peak).keys()].filter(index => !waits(index)).sort((one, other) => moved[other]! - moved[one]!)) {
    if (left === 0) break;
    const step = Math.sign(left), { least, most } = room(index);
    if (moved[index]! + step < least || moved[index]! + step > most) continue;
    moved[index]! += step; left -= step;
  }
  return left === 0 ? moved : beats;
}

const PHRASE = 8;
/**
 * Songs go in phrases of eight beats. A reel that stops in the middle of one sounds cut off, however good its last picture
 * is, so the last shot is made a little longer or shorter until the phrase is over.
 */
export function toPhraseEnd(beats: readonly number[], played: number, room: { readonly least: number; readonly most: number }, /** How many beats it may move. */ reach = 3): readonly number[] {
  const over = played % PHRASE, last = beats.at(-1)!, longer = PHRASE - over, shorter = over - 1;
  if (over <= 1) return beats;
  const fits = (value: number): boolean => value >= room.least && value <= room.most, ways = [longer <= reach ? last + longer : 0, shorter <= reach ? last - shorter : 0].filter(fits);
  return ways.length ? [...beats.slice(0, -1), ways[0]!] : beats;
}

const loudPart = (levels: readonly number[] | undefined, fromMs: number, toMs: number): number | null => {
  const part = (levels ?? []).slice(Math.floor(fromMs / 100), Math.ceil(toMs / 100)).sort((left, right) => right - left).slice(0, Math.max(1, Math.ceil((toMs - fromMs) / 250)));
  return part.length ? part.reduce((sum, value) => sum + value, 0) / part.length : null;
};

/** Exact times for what was asked for, and everything that is wrong with it. The reel is null when it cannot be built at all. */
export function directReel(wanted: WantedReel, facts: DirectionFacts): { readonly reel: DirectedReel | null; readonly problems: readonly DirectionProblem[] } {
  const { song, wide, clips } = facts, problems: DirectionProblem[] = [], must = (text: string, shot?: number): void => { problems.push({ must: true, text, shot }); }, should = (text: string): void => { problems.push({ must: false, text }); };
  const approach = reelApproach(wanted.approach)! as ReelApproach, moments = new Map(facts.moments.map(moment => [moment.id, moment])), clipOf = new Map(clips.map(clip => [clip.assetId, clip]));
  const entry = song.entries.find(item => item.id === wanted.songFrom);
  if (!entry) return { reel: null, problems: [{ must: true, text: `songFrom has to be one of ${song.entries.map(item => item.id).join(', ')}.` }] };
  if (wanted.shots.length < 3) return { reel: null, problems: [{ must: true, text: 'A reel needs at least three shots.' }] };
  const beatMs = 60_000 / song.bpm, last = wanted.shots.length - 1, peak = clamp(wanted.peakShot - 1, 0, last);

  // What each shot is made of, before anything has a time.
  const parts = wanted.shots.map((shot, index) => {
    const name = `Shot ${index + 1}`, cells = LAYOUTS[shot.layout][wide ? 'wide' : 'tall'], found = shot.pictures.flatMap(picture => { const moment = moments.get(picture.moment), clip = moment && clipOf.get(moment.assetId); return moment && clip ? [{ picture, moment, clip }] : []; });
    if (found.length !== shot.pictures.length) must(`${name} names a moment that is not in the list.`, index);
    if (found.length !== cells.length) must(`${name} has the layout ${shot.layout}, which shows ${cells.length === 1 ? 'exactly one picture' : `exactly ${cells.length} pictures`}, but names ${shot.pictures.length}.`, index);
    const slow = shot.slow && found.every(({ clip }) => (clip.frameRate ?? 0) >= 48);
    if (shot.slow && !slow) should(`${name} cannot be slow: a clip in it has too few pictures a second, and it would stutter.`);
    const holdMs = shot.hold === 'stop' && !slow && cells.length === 1 ? beatMs * (beatMs * 2 >= 1_000 ? 2 : beatMs * 3 >= 1_000 ? 3 : 4) : 0;
    return { shot, name, cells, found, speed: slow ? 0.5 : 1, holdMs };
  });
  if (problems.some(problem => problem.must)) return { reel: null, problems };

  const room = (index: number): { readonly least: number; readonly most: number } => {
    const { found, speed, holdMs } = parts[index]!, longest = Math.min(...found.map(({ clip }) => clip.durationMs)) / speed + holdMs;
    return { least: Math.max(1, Math.ceil(approach.shortest * 1000 / beatMs - 0.25)), most: Math.max(1, Math.floor((longest - 100) / beatMs)) };
  };
  const asked = parts.map(({ shot, name }, index) => {
    const { least, most } = room(index), beats = clamp(Math.round(shot.beats), Math.min(least, most), most);
    if (Math.abs(beats - shot.beats) > 1) should(shot.beats > most ? `${name} is ${shot.beats} beats, but its clip only lasts ${said(most * beatMs)}. It was shortened.` : `${name} is too short to be seen. In this approach a shot stays at least ${approach.shortest} s.`);
    return beats;
  });
  // The splash falls on the rise, not the moment before it. After a pause of the song, the song itself comes back with the shot.
  const top = parts[peak]!, great = top.found[0]!, reached = Math.round((great.moment.keyMs - great.picture.fromSeconds * 1000) / top.speed / beatMs), lead = top.cells.length === 1 && reached > 0 && reached <= Math.min(12, asked[peak]! - 2) && parts[peak - 1]?.shot.hear !== 'alone' ? reached : 0;
  // The song waits while a clip is heard alone, and goes on from the same beat.
  const waits = (index: number): boolean => parts[index]!.shot.hear === 'alone' && !facts.mute && song.kind === 'song' && index > 0 && index < last;
  const risen = onTheRise(asked, peak, lead, entry, room, waits), played = playedBeats(risen, risen.length, waits);
  const free = freeSeconds(facts.moments), [least, most] = facts.seconds === undefined ? [free.least, free.most] : [facts.seconds * 0.88, facts.seconds * 1.12], others = risen.slice(0, -1).reduce((sum, count) => sum + count, 0);
  // Longer only as far as the moment is good, and never so short that the ending has no time.
  const ending = parts[last]!, good = Math.min(...ending.found.map(({ picture, moment }) => (moment.toMs + 600 - Math.max(moment.fromMs, picture.fromSeconds * 1000)) / ending.speed)) + ending.holdMs;
  const beats = song.kind === 'song' && peak !== last ? toPhraseEnd(risen, played, { least: Math.max(room(last).least, Math.ceil(2_600 / beatMs), Math.ceil((least + 0.3) * 1_000 / beatMs) - others), most: Math.min(room(last).most, Math.floor((most - 0.3) * 1_000 / beatMs) - others, Math.max(risen[last]!, Math.floor(good / beatMs))) }, Math.max(3, Math.floor(2_000 / beatMs))) : risen;
  const left = song.kind === 'song' && peak !== last ? (played + beats[last]! - risen[last]!) % PHRASE : 0;
  if (left > 2) should(`The song is ${left} beats into a phrase of ${PHRASE} when the reel stops, so it breaks off. Make the shots ${PHRASE - left} beats longer in all, or ${left} beats shorter, and leave the high point where it is.`);

  const at: number[] = [0], stretches: Stretch[] = [];
  type Stretch = { readonly startMs: number; readonly from: number; readonly to: number };
  let beat = entry.beat, stretch = null as Stretch | null;
  for (const [index, count] of beats.entries()) {
    if (waits(index)) { if (stretch) stretches.push(stretch); stretch = null; at.push(at[index]! + Math.round(count * beatMs)); continue; }
    const from = song.beatsMs[beat], to = song.beatsMs[beat + count];
    if (from === undefined || to === undefined || to > song.songMs) return { reel: null, problems: [{ must: true, text: `The song ends before the reel does. Start it earlier, or make the reel shorter.` }] };
    stretch = stretch ? { ...stretch, to } : { startMs: at[index]!, from, to };
    at.push(at[index]! + to - from);
    beat += count;
  }
  if (stretch) stretches.push(stretch);
  const durationMs = at.at(-1)!;

  /**
   * How a clip is really heard next to the song. Two pieces of music at once are never right, and somebody who talks under
   * a song is only a mumble. Talk that is meant to be heard is brought up to the song, because it was filmed far quieter.
   */
  const heardAs = (asked: Heard, name: string, { sounds, voice, loud }: DirectedClip, { sourceStartMs: from, sourceEndMs: to }: Pick<DirectedPicture, 'sourceStartMs' | 'sourceEndMs'>, index: number): Pick<DirectedShot, 'hear' | 'gainDb'> => {
    if (facts.mute) return { hear: 'off' };
    if (song.kind === 'none') return { hear: asked === 'talk' ? 'over' : asked };
    const share = (kind: SoundSpan['kind']): number => shareOf(kind, sounds, from, to), music = share('music') > 0.12, talk = share('talk');
    let hear = asked;
    if (music && asked !== 'off' && asked !== 'alone') {
      if (asked !== 'under') should(`${name}: music plays in that clip, so with the song there would be two pieces of music at once. It was made silent. If what happens there has to be heard, use alone, or a moment without music.`);
      hear = 'off';
    } else if (asked === 'under' && talk > 0.3) {
      should(`${name}: people talk there. Under the song that is only a mumble, so it was made silent. If what they say to each other is the point, use talk and let them finish. If it is not, use off.`);
      hear = 'off';
    } else if (asked === 'over' && talk > 0.5) hear = 'talk';
    else if (asked === 'talk' && sounds && talk < 0.15) { should(`${name}: nobody talks there. Use over or under for another sound.`); hear = 'over'; }
    // A silent last picture feels as if the reel had stopped before it was over.
    else if (asked === 'off' && index === last && sounds && !music && talk < 0.3 && share('wind') < 0.2) hear = 'under';
    if (hear === 'talk' || hear === 'alone') {
      const goesOn = sounds?.find(span => span.kind === 'talk' && span.fromMs < to - 700 && span.toMs > to + 700), before = sounds?.find(span => span.kind === 'talk' && span.fromMs < from - 700 && span.toMs > from + 700);
      if (goesOn && goesOn.toMs - to < 6_000) should(`${name} ends while somebody is still talking: the talk goes on until ${said(goesOn.toMs)}. Let them finish, or end where nobody speaks.`);
      if (before && from - before.fromMs < 6_000) should(`${name} starts in the middle of talk that begins at ${said(before.fromMs)}. Start just before it.`);
    }
    const level = song.db === undefined || hear === 'off' || hear === 'under' ? null : loudPart(voice, from, to), all = loudPart(loud, from, to);
    // As loud as the song, and not louder: the voice is brought up only as far as the noise around it allows, and an engine is turned down.
    return { hear, ...(level === null ? {} : { gainDb: Math.round(clamp(Math.min(song.db! - 4 - level, all === null ? Infinity : song.db! - 3 - all), all === null ? 0 : -MOST_GAIN_DB, MOST_GAIN_DB)) }) };
  };

  const used: { readonly shot: number; readonly assetId: string; readonly from: number; readonly to: number }[] = [];
  const shots = parts.map(({ shot, name, cells, found, speed, holdMs: stopMs }, index): DirectedShot => {
    const startMs = at[index]!, endMs = at[index + 1]!, { moment: held, picture: asks } = found[0]!, reach = Math.round((held.keyMs - asks.fromSeconds * 1000) / beatMs) * beatMs, stops = stopMs > 0 && reach >= 500 && endMs - startMs - reach - stopMs >= 400;
    if (stopMs && !stops) should(`${name} cannot stop at the key instant: at least a second has to come before it, and the shot has to go on for a moment after it. Start it earlier or make it longer.`);
    const holdMs = stops ? Math.round(stopMs) : 0, sourceMs = (endMs - startMs - holdMs) * speed, whole = shot.layout === 'whole', before = parts[index - 1];
    const joins = index > 0 && whole && before?.shot.layout === 'whole' && shot.join !== 'cut' ? TRANSITION[shot.join] : null, joinMs = joins ? Math.min(joins.ms, (endMs - startMs) * 0.6, (startMs - at[index - 1]!) * 0.6) : 0;
    const after = parts[index + 1], leaves = whole && after?.shot.layout === 'whole' && after.shot.join !== 'cut';
    const pictures = found.map(({ picture, moment, clip }, place): DirectedPicture => {
      const area = whole ? null : areaOf(cells[place]!), lead = joins ? HANDLE_MS * speed : 0, tail = leaves ? HANDLE_MS * speed : 0;
      let from = Number.isFinite(picture.fromSeconds) ? picture.fromSeconds * 1000 : moment.fromMs;
      if (from < moment.fromMs - 1_500 || from > moment.toMs) { should(`${name} starts ${moment.id} at ${said(from)}, but that moment lasts from ${said(moment.fromMs)} to ${said(moment.toMs)}.`); from = moment.fromMs; }
      // The instant that says most comes on a beat, when that is in the shot and close.
      const inside = (moment.keyMs - from) / speed;
      if (inside > 400 && inside < endMs - startMs - holdMs - 300) { const off = inside - Math.round(inside / beatMs) * beatMs; from += off * speed; }
      const latest = clip.durationMs - sourceMs - tail - 40;
      from = Math.round(clamp(from, Math.min(lead, Math.max(0, latest)), Math.max(0, latest)));
      const to = Math.round(from + sourceMs), outside = Math.max(0, moment.fromMs - from) + Math.max(0, to - moment.toMs);
      if (outside > Math.max(700, sourceMs * 0.3)) should(`${name} shows ${said(sourceMs)} of ${moment.id}, but only ${said(moment.toMs - moment.fromMs)} of it are good. Make the shot shorter, start it at ${said(moment.fromMs)}, or choose another moment.`);
      const bad = moment.badMs?.filter(at => at > from + 120 && at < to - 120) ?? [];
      if (bad.length) should(`${name} shows ${moment.id} at ${bad.map(said).join(', ')}, where it cannot be used${moment.flaw ? ` (${moment.flaw})` : ''}. Start or end it so that this is outside, or choose another moment.`);
      const again = used.find(part => part.assetId === moment.assetId && Math.min(part.to, to) - Math.max(part.from, from) > 250);
      if (again) must(`${name} shows seconds of clip ${moment.clip} that shot ${again.shot + 1} shows already.`, index);
      used.push({ shot: index, assetId: moment.assetId, from, to });
      const zoom = picture.closer ? closerZoom(clip, area, wide, moment.box) : 1, seen = seenPart(clip, area, wide, zoom), box = moment.box, wideBox = box.right - box.left;
      if (wideBox > seen.width * 1.25 && moment.people.length > 0) should(`${name}: ${moment.id} loses its sides in this place (${Math.round(seen.width * 100)}% of its width is seen, and what it is about takes ${Math.round(wideBox * 100)}%). Use another layout or another moment.`);
      return { assetId: moment.assetId, moment: moment.id, sourceStartMs: from, sourceEndMs: to, spareMs: Math.max(0, clip.durationMs - to), area, point: pointFor(box, seen), zoom, flickers: clip.flickers };
    });
    // Several pictures come in one after the other, from the sides they stand on.
    const comeIn = !whole && shot.join !== 'cut' && index > 0 && endMs - startMs > PANEL_SLIDE_MS * 2;
    const sides = (cell: PanelArea, place: number): PanelSide => cell.height >= 0.99 ? (place % 2 ? 'bottom' : 'top') : cell.width >= 0.99 ? (place % 2 ? 'right' : 'left') : cell.x > 0.4 ? 'right' : cell.x < 0.01 && cell.width < 0.6 ? 'left' : cell.y < 0.4 ? 'top' : 'bottom';
    const first = pictures[0]!, stopAt = first.sourceStartMs + (held.keyMs > first.sourceStartMs + 400 && held.keyMs < first.sourceEndMs - 300 ? held.keyMs - first.sourceStartMs : reach);
    return { id: `s${index + 1}`, startMs, endMs, ...(stops ? { hold: { atMs: Math.round(startMs + stopAt - first.sourceStartMs), ms: holdMs, sourceMs: Math.round(stopAt) } } : {}), layout: shot.layout, pictures: comeIn ? pictures.map((picture, place) => ({ ...picture, enter: sides(picture.area!, place) })) : pictures,
      join: joins && joinMs >= 300 ? { type: joins.type, ms: Math.round(joinMs) } : null, push: whole && !stops ? shot.push : 'none', speed, ...heardAs(shot.hear, name, found[0]!.clip, first, index), why: shot.why };
  });

  // Both pictures of a soft change need footage beyond their shot. It never comes from outside the part of the clip that may be used.
  // A clip is never longer in a change than it is seen on its own. Where a shot stands still, only the part next to the change counts.
  const joined = shots.map(shot => shot.join !== null), share = (index: number, own: number): number => own * (!shots[index]!.hold && joined[index] && joined[index + 1] ? 0.42 : 0.6);
  for (const [index, shot] of shots.entries()) if (shot.join) {
    const before = shots[index - 1]!, leaving = before.hold ? before.endMs - before.hold.atMs - before.hold.ms : before.endMs - before.startMs, coming = (shot.hold?.atMs ?? shot.endMs) - shot.startMs;
    const ms = Math.floor(Math.min(shot.join.ms, share(index - 1, leaving), share(index, coming), before.pictures[0]!.spareMs * 2 / before.speed, shot.pictures[0]!.sourceStartMs * 2 / shot.speed));
    shots[index] = { ...shot, join: ms >= 300 ? { ...shot.join, ms } : null };
  }

  const seconds = durationMs / 1000;
  if (seconds < least || seconds > most) must(`The reel lasts ${Math.round(seconds)} seconds. It should last ${facts.seconds === undefined ? `between ${least} and ${most}` : `about ${facts.seconds}`} (${Math.round((facts.seconds ?? Math.round((least + most) / 2)) * 1000 / beatMs)} beats).`);
  problems.push(...tasteProblems(shots, wanted, facts, approach, peak, lead, entry, beats, waits));
  // A short last picture is what the reel ends on, so it is not spent on going dark.
  const talks = song.db === undefined ? [] : shots.flatMap(shot => { const level = shot.hear === 'talk' ? loudPart(clipOf.get(shot.pictures[0]!.assetId)?.loud ?? clipOf.get(shot.pictures[0]!.assetId)?.voice, shot.pictures[0]!.sourceStartMs, shot.pictures[0]!.sourceEndMs) : null; return level === null ? [] : [level + (shot.gainDb ?? 0)]; });
  // Where talk cannot be brought up far enough, the whole song comes down to it.
  const quietest = Math.min(...talks), mix = talks.length ? { song: Math.round(clamp(10 ** ((quietest + 5 - song.db!) / 20), 0.4, 1) * 100) / 100, low: Math.round(clamp(10 ** ((quietest - 14 - song.db!) / 20), 0.04, 0.2) * 1000) / 1000 } : null;
  const fadeMs = Math.round(Math.min(ENDING_MS, (shots[last]!.endMs - shots[last]!.startMs) * 0.3));
  return { problems, reel: { version: 1, approach: wanted.approach, ...(wanted.signature ? { signature: wanted.signature } : {}), idea: wanted.idea, wide, durationMs, peakMs: Math.round(at[peak]! + lead * beatMs), shots, bpm: song.bpm, fadeMs, notes: [], ...(mix ? { mix } : {}),
    song: song.kind === 'song' ? stretches.map(({ startMs, from, to }) => ({ startMs, sourceStartMs: from, sourceEndMs: to })) : [] } };
}

/** Stand-ins for the pictures at which a reel stands still, so that a plan is checked as it will be saved. */
export function placeholderStills(reel: DirectedReel): { readonly assets: readonly MediaAsset[]; readonly stills: ReadonlyMap<string, string> } {
  const held = reel.shots.filter(shot => shot.hold), now = new Date(0).toISOString();
  return { stills: new Map(held.map(({ id }) => [id, `check-still-${id}`])), assets: held.map(({ id, hold }) => ({ id: `check-still-${id}`, displayName: 'Still', projectRelativePath: 'assets/check/original.png', kind: 'image', mimeType: 'image/png', byteLength: 1, metadata: { durationMs: Math.max(4_000, hold!.ms), width: 1920, height: 1080 }, createdAt: now, updatedAt: now })) };
}

const FEWEST_SHOTS = 5;
/**
 * The best that can be made of a plan that still has mistakes after it was sent back.
 *
 * A shot that cannot be shown is left out, and what then is a little short stays short. A person who waited for minutes
 * is better served by a good reel with one shot less than by an error.
 */
export function mendReel(asked: WantedReel, facts: DirectionFacts): WantedReel | null {
  const worth = new Map(facts.moments.map(moment => [moment.id, moment.energy + moment.beauty + moment.feeling]));
  const least = facts.seconds ?? freeSeconds(facts.moments).least;
  let wanted = asked;
  for (let round = 0; round < asked.shots.length * 2; round += 1) {
    const { reel, problems } = directReel(wanted, facts), wrong = problems.filter(problem => problem.must), last = wanted.shots.length - 1, peak = clamp(wanted.peakShot - 1, 0, last);
    if (reel && (wrong.length === 0 || wrong.every(problem => problem.shot === undefined) && reel.durationMs < least * 1_000)) return reel.durationMs >= Math.min(15, least) * 700 ? wanted : null;
    if (!facts.song.entries.some(entry => entry.id === wanted.songFrom)) { const [first] = facts.song.entries; if (!first) return null; wanted = { ...wanted, songFrom: first.id }; continue; }
    // Too long, or longer than the song: the weakest shot in the middle goes.
    const weakest = wanted.shots.map((shot, index) => ({ index, worth: Math.max(...shot.pictures.map(picture => worth.get(picture.moment) ?? 0)) })).filter(({ index }) => index !== 0 && index !== last && index !== peak).sort((left, right) => left.worth - right.worth)[0]?.index;
    const out = wrong.find(problem => problem.shot !== undefined)?.shot ?? weakest;
    if (out === undefined || wanted.shots.length <= FEWEST_SHOTS) return null;
    wanted = { ...wanted, shots: wanted.shots.filter((_, index) => index !== out), peakShot: Math.max(1, out < peak ? peak : Math.min(peak + 1, last)) };
  }
  return null;
}

/** What makes an edit look made by a machine, whatever it is about. */
function tasteProblems(shots: readonly DirectedShot[], wanted: WantedReel, facts: DirectionFacts, approach: ReelApproach, peak: number, lead: number, entry: SongEntry, beats: readonly number[], waits: (index: number) => boolean): readonly DirectionProblem[] {
  const problems: DirectionProblem[] = [], should = (text: string): void => { problems.push({ must: false, text }); }, moments = new Map(facts.moments.map(moment => [moment.id, moment]));
  const long = shots.map(shot => (shot.endMs - shot.startMs) / 1000), middle = [...long].sort((left, right) => left - right)[Math.floor(long.length / 2)]!;
  const momentsOf = (shot: DirectedShot): readonly FootageMoment[] => shot.pictures.map(picture => moments.get(picture.moment)!);
  for (const [index, shot] of shots.entries()) {
    const next = shots[index + 1];
    if (!next || shot.layout !== 'whole' || next.layout !== 'whole' || shot.pictures[0]!.assetId !== next.pictures[0]!.assetId) continue;
    const [one, other] = [momentsOf(shot)[0]!, momentsOf(next)[0]!], ratio = shot.pictures[0]!.zoom / next.pictures[0]!.zoom;
    if (one.size === other.size && ratio > 0.82 && ratio < 1.22 && !next.join) problems.push({ must: true, shot: index + 1 === peak || index + 2 === shots.length && index > 0 ? index : index + 1, text: `Shots ${index + 1} and ${index + 2} are the same view of clip ${one.clip} one after the other, which looks like a mistake. Put something else between them, or make one of them closer.` });
  }
  const run = beats.findIndex((_, index) => index + 4 <= beats.length && beats.slice(index, index + 4).every(value => value === beats[index]));
  if (!approach.even && run >= 0) should(`Shots ${run + 1} to ${run + 4} all last ${beats[run]} beats. A person would let some stay and others go quickly.`);
  if (!approach.even && shots.length >= 7 && Math.max(...long) < middle * 1.6) should('No shot stays clearly longer than the others. Let the best face, view or attempt have the time it needs, at least one and a half times as long as most shots.');
  const joins = shots.filter(shot => shot.join || shot.pictures.some(picture => picture.enter));
  if (joins.length > approach.softJoins) should(`${joins.length} changes are more than a cut. Keep the ${approach.softJoins || 'plain cuts only'}${approach.softJoins ? ' that mark a new place, a new time or a new chapter, and make the others cuts' : ''}.`);
  const close = shots.findIndex((shot, index) => index > 0 && shot.join && shots[index - 1]!.join);
  if (close > 0 && approach.id !== 'flow') should(`Shots ${close} and ${close + 1} both come in with more than a cut. One after the other, neither is noticed.`);
  const panels = shots.filter(shot => shot.layout !== 'whole'), stopped = shots.filter(shot => shot.hold);
  if (stopped.length > 3) should(`The picture stops ${stopped.length} times. Once for each main person, or once in the reel, is enough.`);
  if (wanted.signature) for (const problem of signatureProblems(wanted.signature, { shots, momentsOf })) should(problem);
  else if (approach.id !== 'quiet' && approach.id !== 'tableau' && !stopped.length && !panels.length && !shots.some(shot => shot.hear === 'alone' || shot.join && shot.join.type !== 'crossfade')) should('It is well made, but nothing in it is remembered: every shot fills the screen, follows with a cut and lies under the song. Choose one signature that suits the idea, such as several pictures that glide in together, a picture that stops on somebody at their best instant, or the song stopping for a real voice or sound.');
  if (panels.length > approach.panels) should(`Several pictures share the screen ${panels.length} times. In this approach ${approach.panels ? `${approach.panels} times at most` : 'never'}.`);
  const besides = shots.findIndex((shot, index) => index > 0 && shot.layout !== 'whole' && shots[index - 1]!.layout !== 'whole');
  if (besides > 0) should(`Shots ${besides} and ${besides + 1} both show several pictures. Put one that fills the screen between them.`);
  if (shots[peak]!.layout !== 'whole') should('The high point shares the screen with other pictures. It should fill it.');
  const whole = shots.at(-1)!.endMs, topMs = shots[peak]!.startMs + lead * 60_000 / facts.song.bpm;
  if (topMs < whole * 0.48) should(`The high point comes after ${Math.round(topMs / 1000)} of ${Math.round(whole / 1000)} s. That is early: the rest can only get weaker. Bring it at about two thirds, on a later rise of the song or from another start, with more before it and less after it.`);
  if (topMs > whole * 0.88) should('The high point comes so late that nothing can answer it. Leave time for what it did to people.');
  if (long[peak]! < middle * 0.95) should('The high point is shorter than most shots. Give it room.');
  if (long.at(-1)! < middle) should('The last shot is shorter than most. Let it stay, so that it feels like an ending.');
  // Nobody waits to find out what the first picture is.
  const opens = momentsOf(shots[0]!)[0]!;
  if (/dark|blur|out of focus|haz|block|cut off/iu.test(opens.flaw)) should(`The first picture has a flaw (${opens.flaw}). It decides whether anybody stays, so open with one that is sharp, bright and understood at once.`);
  else if (opens.energy + Math.max(opens.beauty, opens.feeling) < [...shots.map(shot => { const [moment] = momentsOf(shot); return moment!.energy + Math.max(moment!.beauty, moment!.feeling); })].sort((left, right) => left - right)[Math.floor(shots.length / 2)]!) should('The first picture is weaker than most of the others. Open with something that is already happening and is understood in half a second: a wide laugh, a splash, a jump, something nobody expects.');
  const shaken = shots.flatMap((shot, index) => momentsOf(shot).some(moment => moment.camera === 'shaky') ? [index + 1] : []), steady = facts.moments.filter(moment => moment.camera !== 'shaky').length;
  if (shaken.length > shots.length * 0.3 && steady >= shots.length) should(`The camera shakes in shots ${shaken.join(', ')}. That tires the eye. Keep the one or two in which the shaking belongs to the action, and use steady moments for the others.`);
  // What people see last is what they keep.
  const good = shots.map(shot => Math.max(...momentsOf(shot).map(moment => moment.beauty + moment.feeling))), usual = [...good].sort((left, right) => left - right)[Math.floor(good.length / 2)]!, ending = momentsOf(shots.at(-1)!)[0]!;
  if (good.at(-1)! < usual - 1 || /dark|blur|out of focus|haz/iu.test(ending.flaw)) should(`The last picture is one of the weaker ones${ending.flaw ? ` (${ending.flaw})` : ''}. It is what people keep, so end on faces or an action that can be seen well.`);
  // With a rise in reach, the high point belongs on it.
  const into = waits(peak) ? 0 : lead, before = playedBeats(beats, peak, waits) + into, pauses = beats.some((_, index) => index <= peak && waits(index)), rises = entry.turns.filter(turn => turn.db > 0 && turn.afterBeats > 8);
  if (facts.song.kind === 'song' && rises.length && !rises.some(turn => Math.abs(turn.afterBeats - before) <= 1)) should(`The great instant of the high point comes after ${before} beats${pauses ? ' of the song' : ''}, but the song gets louder after ${rises.map(turn => turn.afterBeats).join(', ')} beats. ${into ? `It is ${into} beats into its shot, so make the shots before it add up to ${into} less than one of these.` : 'Make the shots before it add up to one of these.'}${pauses ? ' Shots heard alone do not count, because the song waits there.' : ''}`);
  const tiny = shots.flatMap((shot, index) => shot.layout === 'whole' && shot.pictures[0]!.zoom < 1.05 && momentsOf(shot)[0]!.people.length > 0 && momentsOf(shot)[0]!.box.bottom - momentsOf(shot)[0]!.box.top < 0.3 ? [index + 1] : []);
  if (tiny.length > Math.max(2, shots.length * 0.25)) should(`People are small in shots ${tiny.join(', ')}. One or two wide views show where they are. In the others use closer: true, or a moment in which one can see their faces.`);
  // Views without anybody are a breath between people. Several of them, or one as the last word, let the energy go.
  const empty = shots.map(shot => momentsOf(shot).every(moment => moment.people.length === 0 && moment.energy <= 4)), peopled = facts.moments.filter(moment => moment.people.length > 0).length > facts.moments.length * 0.4;
  if (peopled) {
    const row = empty.findIndex((value, index) => value && empty[index + 1]), alone = empty.reduce((sum, value, index) => sum + (value ? long[index]! : 0), 0), total = long.reduce((sum, value) => sum + value, 0);
    if (row >= 0) should(`Shots ${row + 1} and ${row + 2} both show a place with nobody in it. Keep the more beautiful one, short, and go back to people.`);
    if (alone > total * 0.2) should(`Nobody is seen for ${Math.round(alone)} of ${Math.round(total)} s. People are why somebody watches: a fifth of the time is enough for places and things.`);
    if (empty.at(-1)) should('The last picture has nobody in it. End on the people, best of all together, unless the empty place is the point of the idea.');
  }
  // Every clip that is good has its turn before one comes back again and again.
  const turns = new Map<string, number>();
  for (const picture of shots.flatMap(shot => shot.pictures)) turns.set(picture.assetId, (turns.get(picture.assetId) ?? 0) + 1);
  const [mostUsed] = [...turns].sort((left, right) => right[1] - left[1]);
  if (mostUsed && mostUsed[1] > Math.max(3, Math.ceil(shots.length / Math.max(1, new Set(facts.moments.filter(moment => moment.beauty + moment.feeling + moment.energy >= 12).map(moment => moment.assetId)).size)) + 1)) should(`One clip is used ${mostUsed[1]} times while others are left out.`);
  if (!facts.uneven) {
    const time = new Map<string, number>(), seenIn = new Map<string, Set<string>>();
    for (const moment of facts.moments) for (const person of moment.people) seenIn.set(person, (seenIn.get(person) ?? new Set()).add(moment.assetId));
    for (const [index, shot] of shots.entries()) for (const person of new Set(momentsOf(shot).flatMap(moment => moment.people))) time.set(person, (time.get(person) ?? 0) + long[index]!);
    const clipCount = new Set(facts.moments.map(moment => moment.assetId)).size, main = [...seenIn].filter(([, seen]) => seen.size >= Math.max(2, clipCount * 0.3)).map(([person]) => person);
    if (main.length >= 2 && main.length <= 4) {
      const times = main.map(person => ({ person, seconds: time.get(person) ?? 0 })).sort((left, right) => right.seconds - left.seconds), [top] = times, low = times.at(-1)!;
      if (top!.seconds > Math.max(low.seconds * 1.6, low.seconds + 5)) should(`${top!.person} is on screen for ${Math.round(top!.seconds)} s and ${low.person} for ${Math.round(low.seconds)} s. They matter equally, so give them about the same, unless the person asked for one of them.`);
    }
  }
  return problems;
}

export type CompiledDirection = { readonly success: true; readonly timeline: TimelineDocument } | { readonly success: false; readonly error: string };
const BATCH = 60, EDGE_MS = 180, STAYS_LOW_MS = 2_600;
const LEVEL: Readonly<Record<Heard, { readonly clip: number; readonly song: number }>> = { off: { clip: 0, song: 1 }, under: { clip: 0.22, song: 1 }, over: { clip: 1, song: 0.3 }, talk: { clip: 1, song: 0.1 }, alone: { clip: 1, song: 0 } };

/** The same direction always gives the same timeline. The version it is made from is not touched. */
export function compileDirection(reel: DirectedReel, id: string, timeline: TimelineDocument, assets: readonly MediaAsset[], music: { readonly assetId: string } | null, beat = false, stills?: ReadonlyMap<string, string>): CompiledDirection {
  const prefix = `reel-${id.slice(0, 8)}`, operations: Record<string, unknown>[] = [], most = Math.max(1, ...reel.shots.map(shot => shot.layout === 'whole' ? 1 : shot.pictures.length + 1));
  // A clip cannot be turned up. Everything else is turned down by as much instead, and the loudness of the whole reel makes up for it.
  const gainDb = Math.max(0, ...reel.shots.map(shot => LEVEL[shot.hear].clip === 1 ? shot.gainDb ?? 0 : 0));
  // The first video track lies on top. Whole pictures run along the lowest one.
  for (let layer = most - 1; layer >= 0; layer -= 1) operations.push({ action: 'track.add', id: `${prefix}-v${layer}`, kind: 'video', name: layer === 0 ? 'Reel' : `Panel ${layer}` });
  if (music) operations.push({ action: 'track.add', id: `${prefix}-music`, kind: 'audio', name: 'Music' });
  for (const title of timeline.titles ?? []) operations.push({ action: 'title.remove', titleId: title.id });
  const audio = timeline.tracks.filter(track => track.kind === 'audio');
  for (const track of timeline.tracks) {
    if (track.kind === 'video' || music || track !== audio[0]) operations.push({ action: 'track.remove', trackId: track.id });
    else for (const clip of track.clips) operations.push({ action: 'clip.delete', clipId: clip.id });
  }
  operations.push({ action: 'output.set', shape: reel.wide ? 'landscape' : 'portrait' });
  const frame = FRAMES[reel.wide ? 'wide' : 'tall'], joins: Record<string, unknown>[] = [];
  for (const [index, shot] of reel.shots.entries()) {
    const next = reel.shots[index + 1], slidesOver = shot.layout === 'whole' && next?.pictures.some(picture => picture.enter);
    for (const [place, picture] of shot.pictures.entries()) {
      const asset = assets.find(item => item.id === picture.assetId && item.kind === 'video'), size = asset?.metadata;
      if (!asset || !size?.width || !size.height) return { success: false, error: 'The size of a chosen video is not known yet. Open it in the editor once.' };
      const clipId = `${prefix}-${shot.id}${place ? `-${place + 1}` : ''}`, length = shot.endMs - shot.startMs;
      // Panels that slide in need the last picture below them until they have arrived.
      const hold = shot.hold, still = hold && stills?.get(shot.id), under = slidesOver && !hold ? Math.min(PANEL_SLIDE_MS, Math.floor(picture.spareMs / shot.speed) - 1) : 0, sourceEndMs = hold ? hold.sourceMs : picture.sourceStartMs + (length + Math.max(0, under)) * shot.speed;
      // One of several pictures is enough to hear.
      const loud = place === 0 ? LEVEL[shot.hear].clip * 10 ** (((LEVEL[shot.hear].clip === 1 ? shot.gainDb ?? 0 : 0) - gainDb) / 20) : 0;
      const trackId = `${prefix}-v${picture.area ? place + 1 : 0}`, steady = picture.flickers ? { deflicker: 0.5 } : {};
      // Without the still, as in a draft that is only looked at, what comes after it is stretched over its place, as far as a clip can be slowed. The part before it takes the rest.
      const restMs = hold ? picture.sourceEndMs - hold.sourceMs : 0, restFromMs = !hold ? shot.endMs : still ? hold.atMs + hold.ms : Math.max(hold.atMs, shot.endMs - Math.floor(restMs / CLIP_EFFECT_RANGES.speed.min)), pausesMs = hold && still ? hold.atMs : restFromMs;
      operations.push({ action: 'clip.add', id: clipId, assetId: picture.assetId, trackId, startMs: shot.startMs, sourceStartMs: picture.sourceStartMs, sourceEndMs },
        { action: 'clip.effects', clipId, effects: { speed: hold && !still ? (hold.sourceMs - picture.sourceStartMs) / (restFromMs - shot.startMs) : shot.speed, volume: loud, ...steady } });
      const parts: { readonly id: string; readonly fromMs: number; readonly toMs: number }[] = [{ id: clipId, fromMs: shot.startMs, toMs: pausesMs }];
      if (hold) {
        const stillId = `${clipId}-still`, restId = `${clipId}-rest`, goesOnMs = hold.atMs + hold.ms;
        if (still) operations.push({ action: 'clip.add', id: stillId, assetId: still, trackId, startMs: hold.atMs, sourceStartMs: 0, sourceEndMs: hold.ms }, { action: 'clip.effects', clipId: stillId, effects: { volume: 0 } });
        operations.push({ action: 'clip.add', id: restId, assetId: picture.assetId, trackId, startMs: restFromMs, sourceStartMs: hold.sourceMs, sourceEndMs: picture.sourceEndMs }, { action: 'clip.effects', clipId: restId, effects: { speed: still ? 1 : restMs / (shot.endMs - restFromMs), volume: loud, ...steady } });
        for (const part of still ? [stillId, restId] : [restId]) operations.push({ action: 'clip.fit', clipId: part, mode: 'cover', pointX: picture.point.x, pointY: picture.point.y });
        if (picture.zoom > 1.02) for (const [part, atMs, endMs] of still ? [[stillId, hold.atMs, goesOnMs], [restId, goesOnMs, shot.endMs]] as const : [[restId, restFromMs, shot.endMs]] as const) operations.push({ action: 'clip.punch', clipId: part, atMs, endMs, zoom: picture.zoom, rampMs: 0, pointX: picture.point.x, pointY: picture.point.y });
        parts.push({ id: restId, fromMs: restFromMs, toMs: shot.endMs });
      }
      if (picture.area) operations.push({ action: 'clip.panel', clipId, area: picture.area, ...(picture.enter ? { enter: picture.enter } : {}), zoom: picture.zoom, ...panelFocusForPoint({ row: 1, rows: 2, area: picture.area, zoom: picture.zoom }, { width: size.width, height: size.height }, picture.point, frame) });
      else {
        const endMs = hold ? pausesMs : shot.startMs + length + Math.max(0, under), punch = { action: 'clip.punch', clipId, atMs: shot.startMs, endMs, pointX: picture.point.x, pointY: picture.point.y };
        operations.push({ action: 'clip.fit', clipId, mode: 'cover', pointX: picture.point.x, pointY: picture.point.y });
        if (picture.zoom > 1.02) operations.push({ ...punch, zoom: picture.zoom, rampMs: 0 });
        else if (shot.push === 'closer') operations.push({ ...punch, zoom: 1.1, rampMs: endMs - shot.startMs });
      }
      // A sound that starts or stops at once clicks.
      if (loud > 0) for (const { id: part, fromMs, toMs } of parts) for (const [atMs, value] of [[fromMs, 0], [fromMs + EDGE_MS, loud], [toMs - EDGE_MS, loud], [toMs - 1, 0]] as const) operations.push({ action: 'clip.keyframe.add', clipId: part, keyframe: { timelineTimeMs: atMs, property: 'volume', value, interpolation: 'linear' } });
      if (index === reel.shots.length - 1 && reel.fadeMs) operations.push({ action: 'clip.effects', clipId: parts.at(-1)!.id, effects: { fadeOutMs: Math.min(reel.fadeMs, parts.at(-1)!.toMs - parts.at(-1)!.fromMs) } });
    }
    if (shot.join) joins.push({ action: 'transition.set', atMs: shot.startMs, type: shot.join.type, durationMs: shot.join.ms });
  }
  operations.push(...joins);
  if (music) for (const [index, part] of (beat ? [{ startMs: 0, sourceStartMs: 0, sourceEndMs: reel.durationMs }] : reel.song).entries()) {
    const clipId = `${prefix}-sound${index ? `-${index + 1}` : ''}`, endMs = part.startMs + part.sourceEndMs - part.sourceStartMs, last = Math.abs(endMs - reel.durationMs) < 2;
    operations.push({ action: 'clip.add', id: clipId, assetId: music.assetId, trackId: `${prefix}-music`, startMs: part.startMs, sourceStartMs: part.sourceStartMs, sourceEndMs: part.sourceEndMs });
    // It steps back for a voice, and comes back after it. Between two that are close it stays low, or it would pump.
    const down = 10 ** (-gainDb / 20), usual = (reel.mix?.song ?? 1) * down, quieter = reel.shots.filter(item => (item.hear === 'over' || item.hear === 'talk' || beat && item.hear === 'alone') && item.startMs >= part.startMs - 1 && item.endMs <= endMs + 1);
    const turns: (readonly [number, number])[] = [[part.startMs, usual]];
    // A song stops for a sound that is heard alone. A beat has no place to go on from, so it goes quiet instead.
    for (const [place, shot] of quieter.entries()) {
      const low = shot.hear === 'talk' ? (reel.mix?.low ?? LEVEL.talk.song) * down : LEVEL[shot.hear].song * usual, soft = shot.hear === 'talk', near = (other: DirectedShot | undefined): boolean => Boolean(other) && Math.max(other!.startMs - shot.endMs, shot.startMs - other!.endMs) < STAYS_LOW_MS;
      if (!near(quieter[place - 1])) turns.push([shot.startMs - (soft ? 500 : 60), usual]);
      turns.push([shot.startMs + (soft ? 0 : 240), low], [shot.endMs - (soft ? 400 : 300), low]);
      if (!near(quieter[place + 1])) turns.push([shot.endMs + (soft ? 100 : 0), usual]);
    }
    let before = part.startMs - 1;
    if (turns.length > 1 || usual < 1) for (const [atMs, value] of turns) { if (atMs <= before || atMs >= endMs) continue; operations.push({ action: 'clip.keyframe.add', clipId, keyframe: { timelineTimeMs: atMs, property: 'volume', value, interpolation: 'linear' } }); before = atMs; }
    operations.push({ action: 'clip.effects', clipId, effects: { fadeOutMs: last ? Math.min(reel.fadeMs + 700, endMs - part.startMs) : Math.min(220, endMs - part.startMs) } });
  }
  operations.push({ action: 'audio.loudness', lufs: -14 });
  let next = timeline;
  for (let from = 0; from < operations.length; from += BATCH) {
    const applied = applyEditorOperations(next, operations.slice(from, from + BATCH), assets);
    if (!applied.success) return { success: false, error: applied.error };
    next = applied.timeline;
  }
  const ends = Math.max(...next.tracks.flatMap(track => track.clips.map(clipTimelineEndMs)));
  return Math.abs(ends - reel.durationMs) > 2 ? { success: false, error: 'The finished reel does not match its planned length.' } : { success: true, timeline: next };
}
