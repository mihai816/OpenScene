import { VISIBLE_FLICKER } from '../../../shared/clipFlicker';
import type { PicturePoint } from '../../../shared/clipFraming';
import { MOMENT_IN_SHOT, placeApart, type ArrangedTurn, type ReelArrangement } from './reelArrangement';
import { fromOtherEnd, REP_PROFILE, sceneLikeness, swingAgreement, type Rep, type RepMotion } from '../../../shared/repMotion';

/**
 * Shapes of short videos that people watch to the end, as rules over footage.
 *
 * A template decides what is shown when: the opening words, which moments
 * alternate, where the beat drops and how it ends. It works from measured
 * moments, so the same footage and choices always give the same reel. Words and
 * who is who can come from a model, and everything works without one.
 */
export const REEL_TEMPLATES = [
  { id: 'who-did-it-best', name: 'Who did it best?', promise: 'Everyone does the same move, each with a number. Viewers vote in the comments.', footage: 'Several people doing the same exercise or trick, one clip each.',
    minClips: 3, maxClips: 6, finds: 'reps', sound: 'phonk', hooks: ['WHO HAS THE\nBEST FORM?', 'WHO DID IT\nBEST?', 'ONLY ONE\nDID IT RIGHT'], ending: 'WHO WINS,\n1 TO {count}?',
    film: ['Put the phone on a stand at chest height and leave it there for everyone.', 'Film each person from the side for five repetitions, with head, hands and weight in view.', 'Hold the phone upright. Keep walkers and spotters out of the way.'] },
  { id: 'rep-relay', name: 'Rep relay', promise: 'One movement that never stops while the person keeps changing, faster and faster. Loops without a seam.', footage: 'Two or more people doing the same exercise from the same camera position.',
    minClips: 2, maxClips: 6, finds: 'reps', sound: 'phonk', hooks: ['WHICH ONE\nARE YOU?', 'ONE SET.\n{count} PEOPLE.', 'SAME REP.\nDIFFERENT PERSON.'], ending: 'COMMENT\nYOUR NUMBER',
    film: ['Same stand, same distance, same exercise for everyone.', 'Ask everyone to move at the same steady pace.', 'Different clothes help: every cut then clearly shows someone new.'] },
  { id: 'which-one-are-you', name: 'Which one are you?', promise: 'Everyone gets a playful name at the moment their face says it best. Viewers pick themselves and tag their friends.', footage: 'Three to six people, one clip each, with faces in view. Needs a model that can see.',
    minClips: 3, maxClips: 6, finds: 'reps', sound: 'phonk', hooks: ['WHICH ONE\nARE YOU?', 'EVERY GROUP\nHAS THESE {count}', 'TAG YOUR\nNUMBER {count}'], ending: 'COMMENT YOUR NUMBER',
    film: ['Film faces, not only the weight: from the front or slightly to the side.', 'Keep filming after the last repetition. The best faces come right after it.', 'Joke with people while they train. A real laugh opens the video.'] },
  { id: 'first-rep-last-rep', name: 'First rep, last rep', promise: 'The easy first repetition of each person next to their face near the end. The contrast is the joke.', footage: 'Two to four people, one whole set each, with faces in view. Needs a model that can see.',
    minClips: 2, maxClips: 6, finds: 'reps', sound: 'phonk', hooks: ['FIRST REP\nVS LAST REP', 'IT LOOKED EASY\nAT FIRST', 'WAIT FOR\nTHEIR LAST REP'], ending: 'WHO FELT IT MOST?',
    film: ['Film the whole set in one clip, from the first repetition to the last.', 'Film faces, not only the weight: from the front or slightly to the side.', 'Make the last repetitions really hard. The face does the rest.'] },
  { id: 'count-the-reps', name: 'Count the reps', promise: 'One set with a big counter. Every rep is shown whole, the last one is slow and loud.', footage: 'One clip of a set with at least four repetitions.',
    minClips: 1, maxClips: 1, finds: 'reps', sound: 'tension', hooks: ['HOW MANY\nCAN YOU DO?', 'WAIT FOR\nTHE LAST ONE'], ending: 'BEAT {count}?',
    film: ['One full set, filmed until the last repetition really hurts.', 'Show the weight in the picture and name it in the opening words.', 'A reaction after the last one makes the best ending.'] },
  { id: 'wait-for-it', name: 'Wait for it', promise: 'Holds back the best moment, then lands it on the drop and shows it again in slow motion.', footage: 'One to four clips with a reveal, a reaction or a surprise.',
    minClips: 1, maxClips: 4, finds: 'moments', sound: 'tension', hooks: ['WAIT FOR IT', 'NOBODY SAW\nIT COMING'], ending: 'SEND THIS TO\nTHAT FRIEND',
    film: ['Start filming before anything happens, on the face of the person who is about to react.', 'Keep the surprise out of view until the last second.', 'Stay on the reaction for five seconds. The laugh is the ending.'] },
  { id: 'pick-one', name: 'Pick one', promise: 'Every clip gets a number, then all of them side by side. Viewers choose in the comments.', footage: 'Three to six things to choose from: outfits, gifts, meals, places, tricks. One clip each.',
    minClips: 3, maxClips: 6, finds: 'moments', sound: 'sunny', hooks: ['PICK ONE.\nNO CHANGING.', 'WHICH ONE\nIS YOU?', '{count} OPTIONS.\nONE WINNER.'], ending: 'COMMENT\nYOUR NUMBER',
    film: ['Show each thing the same way: whole, sharp and still for three seconds.', 'Let someone wear, hold or taste it, and film their face too.', 'Include one odd choice. That is what people argue about.'] },
  { id: 'day-in-seconds', name: 'A day in seconds', promise: 'The best second of every clip, in order, cut to the beat. For trips, events and days out.', footage: 'Four or more clips from one day or trip.',
    minClips: 3, maxClips: 14, finds: 'moments', sound: 'sunny', hooks: ['ONE DAY IN\n{seconds} SECONDS', 'POV: YOU SAID\nYES TO THE TRIP'], ending: '',
    film: ['Film three seconds of everything: arriving, food, faces, the way home.', 'People before places. A view needs someone in it.', 'Catch one thing that goes wrong. It becomes the opening.'] },
  { id: 'clean-cut', name: 'Clean cut', promise: 'Your clips whole and without words, in calm cuts, arranged by Claude to fit your own song.', footage: 'Three or more clips from one day, session or trip. Needs a model that can see.',
    minClips: 3, maxClips: 20, finds: 'moments', sound: 'sunny', hooks: [], ending: '', wordless: true, ownMusic: true, asFilmed: true, framing: 'soft', styles: true,
    film: ['Film wide and leave room above heads. The whole picture is shown.', 'Film every part of the day. The order you film in is the order of the video.', 'Stay on people three seconds longer than feels natural, and keep the camera still.'] }
] as const satisfies readonly ReelTemplate[];

export const REEL_SOUNDS = [
  { id: 'phonk', label: 'Gym phonk', bpm: 130 }, { id: 'tension', label: 'Build and drop', bpm: 120 }, { id: 'sunny', label: 'Sunny day out', bpm: 112 }
] as const;
export type ReelSoundId = (typeof REEL_SOUNDS)[number]['id'];
export type ReelTemplate = {
  readonly id: string; readonly name: string; readonly promise: string; readonly footage: string;
  readonly minClips: number; readonly maxClips: number;
  /** Repetitions are measured. Moments are described by a model. */
  readonly finds: 'reps' | 'moments';
  readonly sound: 'phonk' | 'tension' | 'sunny'; readonly hooks: readonly string[]; readonly ending: string;
  /** How to film for it. The best editing cannot add people or a story. */
  readonly film: readonly string[];
  /** It puts no words on the screen, so opening and closing words have no place in it. */
  readonly wordless?: true;
  /** It is cut to a song of the user's. Without one it plays the clips' own sound, not a built-in beat. */
  readonly ownMusic?: true;
  /** It shows the clips in the order they have in the project, whatever order they were chosen in. */
  readonly asFilmed?: true;
  /** How a wide video sits in the frame when nothing was chosen. */
  readonly framing?: 'soft' | 'plain' | 'stack';
  /** It can be cut in each of `REEL_STYLES`. */
  readonly styles?: true;
};
export type ReelTemplateId = (typeof REEL_TEMPLATES)[number]['id'];
/** Repetitions can be measured without a model. Moments and names for faces cannot. */
export const needsModel = (template: ReelTemplate): boolean => template.finds === 'moments' || template.id === 'which-one-are-you';
export const reelTemplate = (id: string): ReelTemplate | undefined => REEL_TEMPLATES.find(template => template.id === id);

/** One moment someone looked at. */
export type ReelLook = { readonly timeMs: number; readonly seen: string; readonly interest: number; readonly point?: PicturePoint; /** Share of the picture's width that the subject needs. */ readonly span?: number; /** When the surprise starts to show. The build-up ends here. */ readonly startsMs?: number; /** A few words to show with it. */ readonly label?: string; /** What there is to choose. Two clips with the same thing are one choice. */ readonly thing?: string; /** Someone laughs or cannot keep a straight face here. It is about the things, not one of them. */ readonly reaction?: true; /** How sharp the picture is around this moment, 0 to 1, one value for each frame of the movement rate. */ readonly sharp?: { readonly fromMs: number; readonly values: readonly number[]; /** Where the subject is in each of these pictures. */ readonly path?: readonly PicturePoint[]; /** The first and last of them in which it was really found. */ readonly followed?: readonly [number, number] }; /** The level of the clip's own sound around this moment, in dB. */ readonly soundDb?: number };
export type ClipFacts = {
  readonly assetId: string; readonly name: string; readonly durationMs: number; readonly width: number; readonly height: number;
  readonly motion?: RepMotion;
  /** How much light and colour jump between frames, as measured by `flickerOf`. */
  readonly flicker?: number;
  /** Filmed through a mirror: printed words read backwards. */
  readonly mirrored?: boolean;
  /** Decibels between the loud and quiet parts of its own sound. */
  readonly soundRange?: number;
  /** The level of the voices and knocks in its own sound, in dB, one value for every `VOICE_HOP_MS`. */
  readonly voice?: readonly number[];
  /** Pictures a second in the file. A clip is slowed down only when it has enough of them. */
  readonly frameRate?: number;
  readonly looks?: readonly ReelLook[];
  /** The same word for the same person in different clips. */
  readonly person?: string;
  /** The end of its reps where the weight or the body is highest, as seen by a model. */
  readonly peak?: 'turn' | 'start';
  /** How well the person is seen, 0..10. Someone standing in front makes it low. */
  readonly clear?: number;
  readonly activity?: string;
  /** A friendly name for how this person trains, shown with their number. */
  readonly style?: string;
  /** The weight that is printed on what they lift, when it could be read. */ readonly load?: string;
  /** The moment this person's face says most, and how lively it is from 0 to 10. */
  readonly face?: { readonly timeMs: number; readonly lively: number; /** The middle of the face. */ readonly at?: PicturePoint; /** Its height as a share of the picture. */ readonly tall?: number; readonly sharp?: ReelLook['sharp']; /** Who a viewer should tag, as the end of "Tag the one who". */ readonly tag?: string; /** Another expression of the same person, kept for the ending. */ readonly next?: { readonly timeMs: number; readonly name?: string; readonly at?: { readonly x: number; readonly y: number }; readonly tall?: number } };
};

/** Below this a clip's own sound is one steady wall, such as a gym with its music on. */
export const STEADY_SOUND_DB = 10.5;
/** Under a beat, pieces of another song change with every cut and nobody can tell a repetition from noise. Sound that says something stays. */
export function withoutSteadySound(story: Storyboard, clips: readonly ClipFacts[]): Storyboard {
  const steady = new Set(clips.filter(clip => clip.soundRange !== undefined && clip.soundRange < STEADY_SOUND_DB).map(clip => clip.assetId));
  if (!story.shots.some(shot => shot.heard > 0 && steady.has(shot.assetId))) return story;
  // What a shot says is still heard: only the wall around it goes.
  return { ...story, shots: story.shots.map(shot => steady.has(shot.assetId) ? { ...shot, heard: 0 } : shot),
    warnings: [...story.warnings, 'Clips with only steady noise or music in the background are silent, so they do not play over the beat. Raise a clip\'s volume in the editor to hear it.'] };
}

/**
 * Ways of cutting the same clips. Each is a handful of habits that film editors are known for, said as what is done
 * to the clips. `look` is the colour that goes with it, unless the user chose one. Most keep the colours as filmed:
 * a dark or a black and white look over clips filmed against windows loses the people in them.
 */
export const REEL_STYLES = [
  { id: 'calm', label: 'Calm', look: 'original', hint: 'Unhurried shots. With your own song and a Claude model they are arranged to fit the song, otherwise they stay in the order you filmed them.' },
  { id: 'converging', label: 'Two threads', look: 'original', hint: 'Cuts back and forth between the first and the second half of the day, faster and faster, until both are on screen at once. No smiles on the way, and it ends on a hard cut.' },
  { id: 'kinetic', label: 'Restless', look: 'original', hint: 'Quick cuts, each moment shown and then shown closer, one long take in the middle to breathe, and the best moment after it slowed down.' },
  { id: 'faces', label: 'Faces', look: 'soft', hint: 'Stays with the people: smiles, looks and effort in long shots, each shown whole and then closer.' },
  { id: 'chapters', label: 'Chapters', look: 'vivid', hint: 'Starts with a glimpse of the ending. Then the day in parts with a beat of black between them: one long take with its own sound, then a burst of quick cuts. It ends on a hard cut.' },
  { id: 'composed', label: 'Composed', look: 'original', hint: 'Each moment is shown whole and then closer, without moving on in between. The best moment after the song lifts is slowed down, and the last picture stays long.' }
] as const;
export type ReelStyle = (typeof REEL_STYLES)[number]['id'];
export const isReelStyle = (value: unknown): value is ReelStyle => REEL_STYLES.some(item => item.id === value);

/** How the clips' own sound goes with the music. */
export const CLIP_SOUNDS = [
  { id: 'moments', label: 'Where something stands out', hint: 'A clip is heard for a second where a voice or a knock stands out of it, and the music steps back for that.' },
  { id: 'follow', label: 'Follows the action', hint: 'The clips are heard under the music all the way: lower where little happens, louder where a lot does, and in front where something stands out.' },
  { id: 'off', label: 'Not heard', hint: 'Only the music is heard.' }
] as const;
export type ClipSound = (typeof CLIP_SOUNDS)[number]['id'];
export const isClipSound = (value: unknown): value is ClipSound => CLIP_SOUNDS.some(item => item.id === value);
const HEARD_NOTE = 'Your clips\' own sound is heard at';
/** Under the music a clip is this loud where little happens, and this much louder where a lot does. */
const BED = { least: 0.08, more: 0.16 } as const;

/**
 * The clips' own sound under the music, as the user chose it. Nothing chosen leaves the reel as its format made it.
 * `off` leaves only the music. `moments` brings a clip up where something stands out of it, in a format that has not
 * done so itself. `follow` also keeps every clip under the music, by how much moves in the picture and how much is
 * heard, and brings up more of what stands out, each by as much as it does.
 */
export function mixClipSound(story: Storyboard, clips: readonly ClipFacts[], mode: ClipSound | undefined): Storyboard {
  if (!mode) return story;
  const notes = story.warnings.filter(note => !note.startsWith(HEARD_NOTE));
  if (mode === 'off') {
    const { hush: _hush, ...rest } = story;
    return { ...rest, shots: story.shots.map(({ speaks: _speaks, ...shot }) => ({ ...shot, heard: 0 })), warnings: [...notes, 'Your clips are not heard. Only the music is.'] };
  }
  if (mode === 'moments' && story.shots.some(shot => shot.speaks)) return story;
  const byId = new Map(clips.map(clip => [clip.assetId, clip]));
  // At its real speed and in front. Slowed down a voice is a growl, and a soft copy behind says nothing.
  const real = (shot: ReelShot): boolean => shot.place.kind !== 'backdrop' && !shot.dim && Math.abs((shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs) - 1) < 0.05;
  const follows = mode === 'follow', apart = follows ? 4_000 : HEARD_APART_MS, most = Math.max(1, Math.round(story.durationMs / (follows ? 6_000 : 15_000)));
  const up = story.shots.filter(shot => shot.speaks).map(shot => shot.startMs + shot.speaks!.fromMs), speaks = new Map<string, NonNullable<ReelShot['speaks']>>();
  const found = story.shots.flatMap(shot => { const clip = byId.get(shot.assetId), loud = clip && real(shot) && !shot.speaks ? telling(clip, shot.sourceStartMs, shot.sourceEndMs, follows ? TELLING_DB - 2 : TELLING_DB) : null; return loud ? [{ shot, atMs: loud.atMs - shot.sourceStartMs, by: loud.by }] : []; });
  for (const { shot, atMs, by } of found.sort((left, right) => right.by - left.by)) {
    const when = shot.startMs + atMs;
    if (up.length >= most || up.some(other => Math.abs(other - when) < apart)) continue;
    up.push(when);
    speaks.set(shot.id, { fromMs: Math.max(0, atMs - TELLING_MS.before), toMs: Math.min(shot.endMs - shot.startMs, atMs + TELLING_MS.after), ...(follows ? { level: Math.round(Math.max(0.55, Math.min(1, 0.55 + (by - (TELLING_DB - 2)) * 0.075)) * 100) / 100 } : {}) });
  }
  const bed = (shot: ReelShot): number => {
    const clip = byId.get(shot.assetId);
    if (!clip || !real(shot)) return shot.place.kind === 'backdrop' ? 0 : shot.heard;
    // Two at once are two rooms at once, so each is lower.
    const alive = Math.max(0, Math.min(1, (liveliness(clip, shot.sourceStartMs, shot.sourceEndMs) - 0.6) / 1.2));
    return Math.round((BED.least + BED.more * alive) * (shot.together ? 0.7 : 1) * 100) / 100;
  };
  const shots = story.shots.map(shot => ({ ...shot, ...(follows ? { heard: bed(shot) } : {}), ...(speaks.has(shot.id) ? { speaks: speaks.get(shot.id)! } : {}) })), heard = shots.filter(shot => shot.speaks).sort((left, right) => left.startMs - right.startMs);
  const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`, times = heard.map(shot => clock(shot.startMs + shot.speaks!.fromMs)).join(' and ');
  return { ...story, shots, warnings: [...notes,
    ...(follows ? [`Your clips are heard under the music all the way, lower where little happens and louder where a lot does${heard.length ? `. They come up in front at ${times}` : ''}.`] : heard.length ? [`${HEARD_NOTE} ${times}, where a voice or a knock stands out, and the music steps back for it.`] : [])] };
}

/** Moves every cut by a part of a beat, so they fall on the beats of a song that does not begin with one. The first shot gives or takes the difference. */
export function onBeatsOf(story: Storyboard, firstBeatMs: number): Storyboard {
  const beat = 60_000 / story.bpm, phase = ((firstBeatMs % beat) + beat) % beat, by = Math.round(phase > beat / 2 ? phase - beat : phase);
  const first = story.shots.filter(shot => shot.startMs === 0);
  // Too short to give anything away, or not enough footage to hold on for longer.
  if (by === 0 || first.some(shot => shot.endMs + by < 150 || (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs + by) < 0.3)) return story;
  const at = (ms: number): number => ms === 0 ? 0 : ms + by;
  return { ...story, durationMs: at(story.durationMs), dropMs: at(story.dropMs), accents: story.accents.map(at), ...(story.hush ? { hush: { fromMs: at(story.hush.fromMs), toMs: at(story.hush.toMs) } } : {}),
    texts: story.texts.map(text => ({ ...text, startMs: at(text.startMs), endMs: at(text.endMs) })),
    shots: story.shots.map(shot => ({ ...shot, startMs: at(shot.startMs), endMs: at(shot.endMs),
      ...(shot.startMs === 0 && by < 0 ? { sourceEndMs: Math.round(shot.sourceStartMs + (shot.sourceEndMs - shot.sourceStartMs) * (shot.endMs + by) / shot.endMs) } : {}) })) };
}

/** A clip is slowed to half speed only with at least this many pictures a second, so that 24 are left. */
export const SLOW_FRAME_RATE = 48;

/**
 * Moves every cut onto a beat that the song really has.
 *
 * A reel is planned at one tempo, the average of the song. A band speeds up and slows down, and no song is at its
 * average to the millisecond, so some seconds on the cuts fall between the beats. Here every time in the reel is
 * counted in beats from one cut that is known to land on a beat of the song, and moved to where that beat is. The
 * song then starts where the first beat of the reel is. No clip changes its speed: a shot that gets longer starts a
 * little earlier in its clip, and one that gets shorter ends earlier.
 * `null` when the beats do not fit the tempo of the reel, or do not reach.
 */
export function onSongBeats(story: Storyboard, beatsMs: readonly number[], anchor: { /** In the reel. */ readonly atMs: number; /** In the song. */ readonly songMs: number }): { readonly story: Storyboard; /** Where in the song the reel starts. */ readonly startMs: number } | null {
  if (beatsMs.length < 9) return null;
  const beat = 60_000 / story.bpm, gaps = beatsMs.slice(1).map((at, index) => at - beatsMs[index]!).sort((left, right) => left - right), usual = gaps[gaps.length >> 1]!;
  // A reel is cut at half or double the tempo of a very fast or very slow song.
  const step = [0.5, 1, 2].find(value => Math.abs(beat / usual / value - 1) < 0.08);
  if (!step) return null;
  const last = beatsMs.length - 1, spacing = (to: number): number => (beatsMs[to]! - beatsMs[to - 8]!) / 8;
  // Past either end the song goes on as it was going.
  const timeAt = (index: number): number => {
    if (index <= 0) return beatsMs[0]! + index * spacing(8);
    if (index >= last) return beatsMs[last]! + (index - last) * spacing(last);
    const whole = Math.floor(index);
    return beatsMs[whole]! + (index - whole) * (beatsMs[whole + 1]! - beatsMs[whole]!);
  };
  const near = beatsMs.reduce((best, at, index) => Math.abs(at - anchor.songMs) < Math.abs(beatsMs[best]! - anchor.songMs) ? index : best, 0);
  const songAt = (ms: number): number => timeAt(near + (ms - anchor.atMs) / beat * step), startMs = Math.round(songAt(0));
  if (startMs < 0) return null;
  const at = (ms: number): number => Math.max(0, Math.round(songAt(ms) - startMs));
  const shots = story.shots.map(shot => {
    const startsAt = at(shot.startMs), endsAt = at(shot.endMs), was = shot.endMs - shot.startMs, now = endsAt - startsAt, speed = (shot.sourceEndMs - shot.sourceStartMs) / was;
    const more = Math.round((now - was) * speed), early = Math.min(shot.sourceStartMs, Math.max(0, more)), later = Math.round(early / speed);
    return { ...shot, startMs: startsAt, endMs: endsAt, sourceStartMs: shot.sourceStartMs - early, sourceEndMs: shot.sourceEndMs + more - early,
      ...(shot.speaks ? { speaks: { ...shot.speaks, fromMs: Math.min(now, shot.speaks.fromMs + later), toMs: Math.min(now, shot.speaks.toMs + later) } } : {}),
      ...(shot.follow ? { follow: shot.follow.map(point => ({ ...point, atMs: point.atMs + later })) } : {}) };
  });
  // Beats that were found wrongly would bend a shot out of shape. Then the reel stays as it was planned.
  if (shots.some((shot, index) => { const was = story.shots[index]!.endMs - story.shots[index]!.startMs, now = shot.endMs - shot.startMs; return now < 150 || Math.abs(now / was - 1) > 0.2; })) return null;
  return { startMs, story: { ...story, shots, durationMs: at(story.durationMs), dropMs: at(story.dropMs), accents: story.accents.map(at), ...(story.hush ? { hush: { fromMs: at(story.hush.fromMs), toMs: at(story.hush.toMs) } } : {}),
    texts: story.texts.map(text => ({ ...text, startMs: at(text.startMs), endMs: at(text.endMs) })) } };
}

export type ReelPlace =
  | { readonly kind: 'full' }
  | { readonly kind: 'row'; readonly row: number; readonly rows: number; readonly half?: 'left' | 'right' }
  /** The whole picture made small, placed by its middle in frame pixels from the centre. */
  | { readonly kind: 'tile'; readonly x: number; readonly y: number; readonly width: number }
  | { readonly kind: 'backdrop' };
export type ReelShot = {
  readonly id: string; readonly assetId: string; readonly layer: number;
  readonly startMs: number; readonly endMs: number; readonly sourceStartMs: number; readonly sourceEndMs: number;
  readonly point: PicturePoint; readonly place: ReelPlace; readonly zoom: number;
  /** Where the subject goes while the camera moves, by the time in the shot. The picture moves along. */ readonly follow?: readonly { readonly atMs: number; readonly x: number }[];
  readonly hit?: 'jolt' | 'push'; /** Dark and soft, to carry words. */ readonly dim?: true; /** Added brightness for a dark clip. */ readonly lift?: number; /** Filmed under lamps that flicker. */ readonly flickers?: true; /** Shown with left and right swapped back. */ readonly mirrored?: true; readonly heard: number; readonly reason: string;
  /** The stretch of the shot, counted from its start, in which its own sound says something. It is heard there and nowhere else, also in a clip that is otherwise steady noise, and the music steps back. */
  readonly speaks?: { readonly fromMs: number; readonly toMs: number; /** How far it comes up, 1 when left out. The music steps back by as much. */ readonly level?: number };
  /** One of two clips shown at once, one above the other. */
  readonly together?: true;
};
export type ReelTextRole = 'hook' | 'number' | 'count' | 'label' | 'name' | 'tile-number' | 'tile-name' | 'vote' | 'ending';
export type ReelText = { readonly id: string; readonly role: ReelTextRole; readonly text: string; readonly startMs: number; readonly endMs: number; readonly x?: number; readonly y?: number; /** The room for the words, when it is not the usual width. */ readonly width?: number; readonly height?: number };
export type Storyboard = {
  readonly template: ReelTemplateId; readonly durationMs: number; readonly sound: ReelSoundId; readonly bpm: number;
  /** When the full beat starts, and when it stops for good. */
  readonly dropMs: number; readonly look: string; readonly accents: readonly number[];
  /** When the music steps back for the sound of the clip. */ readonly hush?: { readonly fromMs: number; readonly toMs: number };
  readonly shots: readonly ReelShot[]; readonly texts: readonly ReelText[]; readonly warnings: readonly string[];
  /** The picture and the sound fade out over this long at the end. */
  readonly fadeMs?: number;
  /** The video is wide like the videos it is made of, 1920 by 1080, and not upright. Only without words and with nothing but wide videos. */
  readonly wide?: true;
};
export type TemplateChoices = { readonly hook?: string | undefined; /** The clip that the suggested opening words are about. */ readonly about?: string | undefined; readonly ending?: string | undefined; /** What was lifted, in the user's own words. */ readonly weight?: string | undefined; readonly sound?: ReelSoundId | undefined; readonly look?: string | undefined; /** The tempo of an imported song. */ readonly bpm?: number | undefined; /** Opening words that fit what is seen. */ readonly suggested?: string | undefined; /** Someone picked these clips by hand, so they belong together. */ readonly picked?: boolean | undefined; /** How many versions of this template were made before from the same clips. */ readonly turn?: number | undefined; /** How long the reel should be. Left out, it is as short as its format allows. */ readonly seconds?: number | undefined; /** Three wide videos will be shown below each other, so each cut can come sooner. */ readonly stacked?: boolean | undefined; /** A way of cutting a format that has several. */ readonly style?: ReelStyle | undefined; /** Set by a builder for itself while it looks for the count of moments that gives the asked length. */ readonly moments?: number | undefined; /** The moments in an order chosen for the song, in place of the order they were filmed in. Only a clean cut takes it. */ readonly arranged?: ReelArrangement | undefined; };
/** How much light a dark clip needs so its neighbours do not make it look dead. A bright one stays as it is. */
export function liftFor(clip: ClipFacts): number {
  const scene = clip.motion?.scene;
  if (!scene?.length) return 0;
  const light = scene.reduce((sum, value) => sum + value, 0) / scene.length / 255;
  return Math.round(Math.min(0.12, Math.max(0, (0.44 - light) * 0.6)) * 100) / 100;
}
export type StoryResult = { readonly success: true; readonly story: Storyboard } | { readonly success: false; readonly error: string };

const refuse = (error: string): StoryResult => ({ success: false, error });
const MIDDLE: PicturePoint = { x: 0.5, y: 0.5 };
/** Words over a wide window sit in the soft part above it. */
const ABOVE = { x: -15, y: -580, width: 860, height: 280 } as const;
/** Phones film 60 pictures a second and a reel shows 30, so below half speed pictures would repeat. */
const SPEED = { min: 0.5, max: 2.6 } as const;

/** Clips filmed from the same place, whoever stands in front. The largest group wins. */
export const SAME_PLACE = 0.6;
export function sameCamera(clips: readonly ClipFacts[]): readonly ClipFacts[] {
  const near = (one: ClipFacts, other: ClipFacts): boolean => one === other
    || one.width > one.height === other.width > other.height && sceneLikeness(one.motion?.scene ?? [], other.motion?.scene ?? []) >= SAME_PLACE;
  return clips.map(clip => clips.filter(other => near(clip, other))).reduce<readonly ClipFacts[]>((best, group) => group.length > best.length ? group : best, []);
}

type Lifter = { readonly clip: ClipFacts; readonly reps: readonly Rep[]; readonly point: PicturePoint };

/** The rest position is where a lifter stays longest between reps. */
function restsAtStart(clip: ClipFacts): number {
  const { reps = [], movement = [], rate = 12 } = clip.motion ?? {};
  let score = 0;
  for (const rep of reps) {
    const still = (ms: number): number => { let sum = 0; for (let step = -3; step <= 3; step += 1) sum += movement[Math.round(ms * rate / 1000) + step] ?? 0; return sum; };
    score += still(rep.turnMs) - (still(rep.startMs) + still(rep.endMs)) / 2;
  }
  return score / Math.max(1, reps.length);
}

/** Read every clip's reps from the same end of the movement, so one person's rep can continue in another's. */
export function lineUpLifters(clips: readonly ClipFacts[]): readonly Lifter[] {
  const lifters = clips.filter(clip => (clip.motion?.reps.length ?? 0) > 0);
  const lead = lifters[0];
  if (!lead) return [];
  const sign = lifters.map(clip => swingAgreement(lead.motion!.swing, clip.motion!.swing) < 0 ? -1 : 1);
  const votes = lifters.reduce((sum, clip, index) => sum + sign[index]! * restsAtStart(clip), 0);
  return lifters.map((clip, index) => {
    // A look at the picture settles it. How alike two clips move is only a guess, and spotters walking past spoil it.
    const flipped = clip.peak ? clip.peak === 'start' : sign[index]! * (votes < 0 ? -1 : 1) < 0;
    const other = flipped ? fromOtherEnd(clip.motion!.reps) : [];
    return { clip, reps: other.length ? other : clip.motion!.reps, point: clip.motion!.focus ?? MIDDLE };
  });
}

const length = (rep: Rep): number => rep.endMs - rep.startMs;
const middle = (values: readonly number[]): number => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)] ?? 0;
/** Reps that look unlike the rest are someone in the way, or getting on and off. In a clip where hardly two look alike that says nothing. */
const oddOnes = (reps: readonly Rep[]): readonly boolean[] => {
  const known = reps.flatMap(rep => rep.usual === undefined ? [] : [rep.usual]), clear = known.length >= 3 && middle(known) >= 0.6;
  return reps.map(rep => clear && (rep.usual ?? 1) < 0.5);
};
/** Clean reps first: a full swing at this person's usual pace, inside the set. The first one after a pause is mostly getting into place. */
export function bestReps(reps: readonly Rep[]): readonly Rep[] {
  const usual = middle(reps.map(length)) || 1, odd = oddOnes(reps);
  const score = (rep: Rep, index: number): number => rep.swing - Math.abs(length(rep) - 2_400) / 4_000 - Math.min(0.4, Math.abs(length(rep) / usual - 1) * 0.3)
    - (index === 0 || rep.startMs - reps[index - 1]!.endMs > 400 ? 0.3 : 0) - (index === reps.length - 1 ? 0.12 : 0) - (odd[index] ? 1 : 0) - 0.3 * Math.min(2.5, rep.passing ?? 0);
  return reps.map((rep, index) => ({ rep, score: score(rep, index) })).sort((left, right) => right.score - left.score).map(item => item.rep);
}

type Piece = { readonly fromMs: number; readonly toMs: number; readonly forMs: number };
/** Fit source stretches into timeline lengths without playing slower or faster than looks real. Too much footage loses its outer end. */
function lay(pieces: readonly Piece[], startMs: number, limitMs: number): readonly Pick<ReelShot, 'startMs' | 'endMs' | 'sourceStartMs' | 'sourceEndMs'>[] {
  let at = startMs;
  return pieces.filter(piece => Math.round(piece.forMs) > 0).map((piece, index) => {
    const startsAt = Math.round(at), endsAt = Math.round(at += piece.forMs), room = endsAt - startsAt;
    let from = piece.fromMs, to = piece.toMs;
    if (to - from > room * SPEED.max) { if (index === 0) from = to - room * SPEED.max; else to = from + room * SPEED.max; }
    if (to - from < room * SPEED.min) to = Math.min(limitMs, from + room * SPEED.min);
    if (to - from < room * SPEED.min) from = Math.max(0, to - room * SPEED.min);
    return { startMs: startsAt, endMs: endsAt, sourceStartMs: Math.round(from), sourceEndMs: Math.round(to) };
  });
}

/** A rep that rushes in, hangs at the top on the beat and rushes out. */
function velocityRep(rep: Rep, forMs: number, share = { rise: 0.32, hang: 0.4 }, /** Beyond this it looks sped up, so it starts later and ends earlier instead. */ fastest = Infinity): readonly Piece[] {
  const hang = forMs * share.hang, half = hang * 0.55 / 2;
  const [before, after] = [Math.max(rep.startMs, rep.turnMs - half), Math.min(rep.endMs, rep.turnMs + half)];
  const rise = forMs * share.rise, fall = forMs - rise - hang;
  return [{ fromMs: Math.max(rep.startMs, before - rise * fastest), toMs: before, forMs: rise }, { fromMs: before, toMs: after, forMs: hang }, { fromMs: after, toMs: Math.min(rep.endMs, after + fall * fastest), forMs: fall }];
}

/** The words above a wide window end here, so a larger picture grows downwards. */
const TOP_OF_WINDOW = 524;
/** Three lines at most. A tall block of short lines hides the picture that should stop people. */
const hookLines = (text: string): string => { const lines = evenLines(text, 13); return lines.split('\n').length > 3 ? evenLines(text, 16) : lines; };
/** Breaks big words into lines of about the same length, so no single short word is left at the end. */
export function evenLines(text: string, most = 11): string {
  const words = text.split(/\s+/u), longest = Math.max(most, ...words.map(word => word.length));
  if (text.includes('\n') || text.length <= most) return text;
  type Lines = { readonly lines: readonly string[]; readonly cost: number };
  // The fewest lines come first; among those, the ones that waste the least room.
  const best: (Lines | undefined)[] = [{ lines: [], cost: 0 }];
  for (let end = 1; end <= words.length; end += 1) for (let start = 0; start < end; start += 1) {
    const line = words.slice(start, end).join(' '), before = best[start];
    if (!before || line.length > longest) continue;
    const next = { lines: [...before.lines, line], cost: before.cost + 1_000 + (longest - line.length) ** 2 };
    if (!best[end] || next.cost < best[end]!.cost) best[end] = next;
  }
  return best[words.length]?.lines.join('\n') ?? text;
}

/** How the subject moves during a shot, in steps a quarter of a second apart. Nothing when it stays about where it is. */
function followed(shot: ReelShot, sharp: ReelLook['sharp']): NonNullable<ReelShot['follow']> | undefined {
  const path = sharp?.path, length = shot.endMs - shot.startMs, steps = Math.max(1, Math.round(length / 250));
  if (!sharp || !path?.length) return undefined;
  const found = Array.from({ length: steps + 1 }, (_, index) => {
    const atMs = Math.round(length * index / steps), frame = (shot.sourceStartMs + (shot.sourceEndMs - shot.sourceStartMs) * index / steps - sharp.fromMs) * 12 / 1000, from = Math.max(0, Math.min(path.length - 1, Math.floor(frame))), next = path[Math.min(path.length - 1, from + 1)]!;
    return { atMs, x: path[from]!.x + (next.x - path[from]!.x) * Math.max(0, Math.min(1, frame - from)) };
  });
  return found.some(({ x }) => Math.abs(x - shot.point.x) > 0.02) ? found : undefined;
}

/** One more piece of footage that a format can take when a longer reel was asked for. */
type Extra = { readonly beats: number; /** A moment can be held for longer when there are few of them. A repetition takes the time it takes. */ readonly stretchy?: true; /** Its place among the others that go in at the same spot. */ readonly order: number; readonly put: (fromBeat: number, beats: number) => void };
/**
 * Where a format can take more. Before someone's best moment and after a thing was introduced, the number and the
 * label stay for the whole turn. In between, nothing on the screen is about what is added.
 */
type Slot = { readonly at: number; readonly side: 'before' | 'after' | 'between'; readonly extras: () => readonly Extra[] };

class Board {
  readonly slots: Slot[] = [];
  readonly shots: ReelShot[] = [];
  readonly texts: ReelText[] = [];
  readonly accents: number[] = [];
  readonly warnings: string[] = [];
  hush: { readonly fromMs: number; readonly toMs: number } | undefined;
  constructor(readonly beat: number, /** The length that was asked for, in beats. */ readonly goal?: number) {}
  at(beats: number): number { return Math.round(beats * this.beat); }
  /** A moment the music marks: a new person, a reveal. */
  accent(beats: number): void { this.accents.push(this.at(beats)); }
  put(clip: ClipFacts, pieces: readonly Piece[], fromBeat: number, extra: Partial<Omit<ReelShot, 'id' | 'assetId'>> & { readonly reason: string; /** One zoom for each piece. */ readonly zooms?: readonly number[] }): void {
    const lift = liftFor(clip);
    for (const [index, piece] of lay(pieces, fromBeat * this.beat, clip.durationMs).entries()) {
      const { hit, zooms, ...rest } = extra;
      this.shots.push({ id: `s${this.shots.length + 1}`, assetId: clip.assetId, layer: 0, point: MIDDLE, place: { kind: 'full' }, zoom: 1, heard: 0, ...(lift ? { lift } : {}), ...((clip.flicker ?? 0) >= VISIBLE_FLICKER ? { flickers: true as const } : {}), ...(clip.mirrored ? { mirrored: true as const } : {}), ...rest, ...piece, ...(zooms?.[index] === undefined ? {} : { zoom: zooms[index] }), ...(hit && index === Math.min(1, pieces.length - 1) ? { hit } : {}) });
    }
  }
  /**
   * One moment. An upright cut keeps a third of a landscape picture, so it stays whole in a wide window
   * over a soft copy of itself. Returns whether it did.
   */
  show(clip: ClipFacts, look: Pick<ReelLook, 'point' | 'span' | 'sharp'>, pieces: Piece | readonly Piece[], fromBeat: number, extra: Partial<Omit<ReelShot, 'id' | 'assetId'>> & { readonly reason: string; readonly zooms?: readonly number[] }): boolean {
    const list = 'fromMs' in pieces ? [pieces] : pieces;
    const point = look.point ?? MIDDLE, wide = clip.width > clip.height * 1.2;
    if (!wide) { this.put(clip, list, fromBeat, { point, ...extra }); return false; }
    const { zoom = 1, heard, reason } = extra, width = Math.round(1080 * Math.max(1, Math.min(2.6, zoom * Math.min(1.9, Math.max(1.25, 0.92 / (look.span ?? 0.7)))))), room = (width - 1080) / 2;
    this.put(clip, list, fromBeat, { point, place: { kind: 'backdrop' }, heard: 0, reason: 'A soft copy that fills the frame' });
    this.put(clip, list, fromBeat, { layer: 1, point, place: { kind: 'tile', x: Math.round(Math.max(-room, Math.min(room, (0.5 - point.x) * width))), y: Math.max(20, Math.round(TOP_OF_WINDOW + width * clip.height / clip.width / 2 - 960)), width }, heard: heard ?? 0, reason });
    for (let index = this.shots.length - list.length; index < this.shots.length; index += 1) { const follow = followed(this.shots[index]!, look.sharp); if (follow) this.shots[index] = { ...this.shots[index]!, follow }; }
    return true;
  }
  say(role: ReelTextRole, text: string, fromBeat: number, toBeat: number, place?: { readonly x: number; readonly y: number; readonly width?: number; readonly height?: number }): void {
    if (text.trim()) this.texts.push({ id: `t${this.texts.length + 1}`, role, text: role === 'hook' && !place?.width ? hookLines(text.trim()) : text.trim(), startMs: this.at(fromBeat), endMs: this.at(toBeat), ...place });
  }
  /** Whether a good part of this stretch is on screen somewhere already. */
  shown(clip: ClipFacts, fromMs: number, toMs: number): boolean {
    return this.shots.some(shot => shot.assetId === clip.assetId && Math.min(toMs, shot.sourceEndMs) - Math.max(fromMs, shot.sourceStartMs) > (toMs - fromMs) * 0.3);
  }
  /** Turns take from what is left one after another, so nobody gets much more time than the others. Whole bars, so the music runs on. */
  private choose(wanted: number): readonly (readonly { readonly extra: Extra; readonly beats: number }[])[] {
    const stock = this.slots.map(slot => slot.extras()), rounds = Math.max(0, ...stock.map(extras => extras.length));
    let chosen: { extra: Extra; beats: number }[][] = [];
    for (const hold of [4, 6, 8]) {
      chosen = stock.map(() => []);
      let left = wanted, last: { extra: Extra; beats: number } | undefined;
      for (let round = 0; round < rounds && left > 0; round += 1) for (const [index, extras] of stock.entries()) {
        const extra = extras[round];
        if (!extra || left <= 0) continue;
        chosen[index]!.push(last = { extra, beats: extra.stretchy ? hold : extra.beats });
        left -= last.beats;
      }
      if (last && left === -2 && last.beats > 4) last.beats -= 2; else if (last && Math.abs(left) % 4 === 2) last.beats += 2;
      if (left <= 0) break;
    }
    return chosen;
  }
  /** Makes room at each spot and fills it. The opening, the big moment and the ending stay as they were designed. Returns by how much the reel became longer. */
  private grow(beats: number, dropMs: number): { readonly dropMs: number; readonly byMs: number } {
    const wanted = this.goal === undefined ? 0 : Math.round((this.goal - beats) / 4) * 4;
    if (wanted <= 0) return { dropMs, byMs: 0 };
    const chosen = this.choose(wanted);
    let byMs = 0;
    // From the end to the start, so the places that are still to come do not move.
    for (const { slot, extras } of this.slots.map((slot, index) => ({ slot, extras: chosen[index]! })).sort((left, right) => right.slot.at - left.slot.at)) {
      const added = extras.reduce((sum, item) => sum + item.beats, 0), at = this.at(slot.at), by = this.at(slot.at + added) - at, stays = slot.side === 'before';
      if (added === 0) continue;
      const later = (ms: number): number => ms > at || ms === at && !stays ? ms + by : ms;
      for (const [index, shot] of this.shots.entries()) if (shot.startMs >= at) this.shots[index] = { ...shot, startMs: shot.startMs + by, endMs: shot.endMs + by };
      const texts = this.texts.splice(0).flatMap((text): ReelText[] => {
        const turn = text.role === 'number' || text.role === 'label' || text.role === 'vote';
        if (turn && (slot.side === 'before' && text.startMs === at || slot.side === 'after' && text.endMs === at)) return [{ ...text, endMs: text.endMs + by }];
        if (text.endMs <= at) return [text];
        if (text.startMs >= at) return [{ ...text, startMs: text.startMs + by, endMs: text.endMs + by }];
        // Words that would stand there all the time come back when they matter again.
        return [{ ...text, endMs: at }, { ...text, id: `${text.id}b`, startMs: at + by, endMs: text.endMs + by }];
      });
      this.texts.push(...texts);
      this.accents.splice(0, this.accents.length, ...this.accents.map(later));
      if (this.hush && this.hush.fromMs >= at) this.hush = { fromMs: this.hush.fromMs + by, toMs: this.hush.toMs + by };
      dropMs = later(dropMs);
      byMs += by;
      let from = slot.at;
      for (const { extra, beats: own } of [...extras].sort((left, right) => left.extra.order - right.extra.order)) { extra.put(from, own); from += own; }
    }
    return { dropMs, byMs };
  }
  story(template: ReelTemplate, beats: number, dropBeat: number, sound: ReelSoundId, bpm: number, look: string): StoryResult {
    const { dropMs, byMs } = this.grow(beats, this.at(dropBeat));
    return { success: true, story: { template: template.id as ReelTemplateId, durationMs: this.at(beats) + byMs, sound, bpm, dropMs, look, accents: this.accents, ...(this.hush ? { hush: this.hush } : {}), shots: this.shots, texts: this.texts, warnings: this.warnings } };
  }
}

/** The length that was asked for, in beats. */
const goalOf = (choices: TemplateChoices, bpm: number): number | undefined => choices.seconds === undefined ? undefined : choices.seconds * bpm / 60;

/** Other repetitions that nobody saw yet, at about their real pace. People who share the screen do theirs in step. */
function moreReps(board: Board, people: readonly Lifter[], extra: (index: number) => Partial<Omit<ReelShot, 'id' | 'assetId'>>, label?: (rep: Rep, fromBeat: number, toBeat: number) => void): readonly Extra[] {
  const spare = people.map(({ clip, reps }) => { const odd = new Set(oddOnes(reps).flatMap((is, index) => is ? [reps[index]!] : [])); return bestReps(reps).filter(rep => !odd.has(rep) && (rep.passing ?? 0) < 1 && !board.shown(clip, rep.startMs, rep.endMs)); });
  return Array.from({ length: Math.min(...spare.map(reps => reps.length)) }, (_, index): Extra => {
    const own = spare.map(reps => reps[index]!), longest = Math.max(...own.map(length));
    return { beats: Math.max(4, Math.min(8, Math.round(longest / board.beat / 2) * 2)), order: people.length > 1 ? index : own[0]!.startMs, put: (from, beats) => {
      const forMs = beats * board.beat;
      for (const [place, { clip, point }] of people.entries()) {
        const rep = own[place]!, up = people.length > 1 ? forMs / 2 : forMs * (rep.turnMs - rep.startMs) / length(rep);
        board.put(clip, [{ fromMs: rep.startMs, toMs: rep.turnMs, forMs: up }, { fromMs: rep.turnMs, toMs: rep.endMs, forMs: forMs - up }], from, { point, heard: 0.4, ...extra(place), reason: 'Another repetition, for a longer reel' });
      }
      label?.(own[0]!, from, from + beats);
    } };
  });
}

/** One clip for each person. Without names every clip counts as someone else. */
function onePerPerson<Item extends Lifter>(lifters: readonly Item[], least: number, most: number): readonly Item[] {
  const quality = (lifter: Item): number => bestReps(lifter.reps)[0]!.swing + Math.min(4, lifter.reps.length) / 8 + (lifter.clip.clear ?? 5) / 5;
  const people = new Map<string, Item>();
  for (const lifter of lifters) {
    const who = lifter.clip.person ?? lifter.clip.assetId, known = people.get(who);
    if (!known || quality(lifter) > quality(known)) people.set(who, lifter);
  }
  // Nobody can judge a rep behind someone's back. Hidden people are left out while enough others remain.
  const everyone = [...people.values()], seen = everyone.filter(lifter => (lifter.clip.clear ?? 10) >= 4);
  return (seen.length >= least ? seen : everyone).slice(0, most);
}

const fill = (text: string, count: number): string => text.replaceAll('{count}', String(count));

type Tile = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
/**
 * Everyone at once, filling the frame. The grid follows the shape of the footage.
 *
 * A picture taller than its place runs on below it, where the next row is drawn
 * on top. So each place shows the top of its picture, which is where heads and
 * hands are. The closing words get the free place, or the seam between two rows.
 */
/** Apps put their buttons to the right of this and their text below it, from the middle of the frame. */
const SAFE_RIGHT = 420, SAFE_BOTTOM = 640, SAFE_TOP = 250;
export function crowdTiles(count: number, shape: number): { readonly tiles: readonly Tile[]; /** Where each picture stops being seen. */ readonly bottoms: readonly number[]; /** The place left over in the last row. */ readonly free?: Tile; readonly words: Tile; /** Where each number stands. */ readonly numbers: readonly { readonly x: number; readonly y: number }[]; /** The pictures leave room beside them that needs something behind it. */ readonly open: boolean } {
  const frame = { width: 1_080, height: 1_920 }, gap = 8;
  const columns = shape > 1 ? (count <= 5 ? 1 : 2) : count === 1 ? 1 : 2, rows = Math.ceil(count / columns);
  if (columns === 1 && count > 1) {
    // Whole landscape pictures below each other, clear of what the app covers above and below. The numbers stand beside them.
    const first = SAFE_TOP - frame.height / 2, step = (SAFE_BOTTOM - first) / rows, width = Math.min(frame.width, Math.floor((step - gap) * shape / 2) * 2), height = Math.round(width / shape), row = (index: number): number => first + index * step;
    return { tiles: Array.from({ length: count }, (_, index) => ({ width, height, x: 0, y: Math.round(row(index) + height / 2) })), bottoms: Array.from({ length: count }, (_, index) => Math.round(row(index) + Math.min(step, height))), open: width < frame.width,
      numbers: Array.from({ length: count }, (_, index) => ({ x: -468, y: Math.round(row(index) + Math.min(step, height) / 2) })), words: { x: 0, y: Math.round(row(Math.floor(rows / 2)) - gap / 2), width: 900, height: 110 } };
  }
  const across = (frame.width - gap * (columns - 1)) / columns, down = (frame.height - gap * (rows - 1)) / rows;
  // Losing a small part would cost exactly the weight at the bottom of a rep, so the picture is made a little smaller instead.
  const whole = across / shape <= down * 1.2 ? Math.min(across, down * shape) : across;
  const width = Math.ceil(whole / 2) * 2, height = Math.round(width / shape);
  const top = height < down ? Math.round((frame.height - rows * height - gap * (rows - 1)) / 2) : 0, step = Math.min(down, height) + gap;
  const place = (index: number): Tile => ({ width, height, x: Math.round((index % columns - (columns - 1) / 2) * (width + gap)), y: Math.round(top + Math.floor(index / columns) * step + height / 2 - frame.height / 2) });
  const free = count < columns * rows ? place(count) : null, topOf = (row: number): number => top + row * step - frame.height / 2;
  const bottoms = Array.from({ length: count }, (_, index) => Math.round(topOf(Math.floor(index / columns)) + Math.min(down, height)));
  return { tiles: Array.from({ length: count }, (_, index) => place(index)), bottoms, open: false, numbers: bottoms.map((bottom, index) => ({ x: Math.max(-540, place(index).x - width / 2) + 60, y: Math.min(SAFE_BOTTOM - 60, bottom - 120) })), ...(free ? { free } : {}),
    // App buttons cover the bottom, so words in the last row sit in its upper half.
    words: free ? { x: Math.round((free.x - free.width / 2 + SAFE_RIGHT) / 2), y: Math.min(498, Math.round(topOf(rows - 1) + 190)), width: SAFE_RIGHT - free.x + free.width / 2 - 40, height: 280 } : { x: 0, y: Math.round(rows > 1 ? topOf(Math.max(1, Math.floor(rows / 2))) : 420), width: 900, height: 100 } };
}

/** Both show the same pose at the hardest point, and nobody walks through only one of them. */
const sameTop = (one: Rep, other: Rep): boolean => (!one.poses || !other.poses || one.poses[1] === other.poses[1]) && Math.abs((one.passing ?? 0) - (other.passing ?? 0)) < 0.4;
/** A good rep and the one right after it, so the movement can go on without a jump. The same rep twice when there is none. */
export function repInARow(reps: readonly Rep[]): readonly [Rep, Rep] {
  const odd = new Set(oddOnes(reps).flatMap((is, index) => is ? [reps[index]!] : [])), best = bestReps(reps);
  const follows = (one: Rep | undefined, next: Rep | undefined): next is Rep => !!one && !!next && Math.abs(next.startMs - one.endMs) < 90 && !odd.has(one) && !odd.has(next) && sameTop(one, next);
  for (const rep of best.slice(0, 5)) {
    const index = reps.indexOf(rep), before = reps[index - 1], after = reps[index + 1];
    if (follows(rep, after)) return [rep, after];
    if (follows(before, rep)) return [before!, rep];
  }
  return [best[0]!, best[0]!];
}

/** One bar. With any other length the music stumbles when the video starts again. */
const TOGETHER_BEATS = 4;
/** Wide footage gets strips across the screen, one below the other. Side by side or whole, the pictures would be tiny. */
const allWide = (people: readonly Lifter[]): boolean => people.length <= STRIPS && people.every(({ clip }) => clip.width > clip.height * 1.2), STRIPS = 4;
/** The big number of a strip, at its left and clear of what an app covers. */
const stripNumber = (index: number, count: number): Tile => ({ x: -400, y: Math.round(index === 0 ? Math.max(120, 1_920 / count - 160) - 960 : index * 1_920 / count + (index === count - 1 ? 90 : 110) - 960), width: 300, height: 190 });
/** Just above the line between two rows, near the middle of the screen: heads and weights are at the top of a row. On the line itself the words would hide a bar that is pressed up. */
const seam = (count: number): Tile => ({ x: 0, y: Math.round(Math.floor(count / 2) * 1_920 / count - 960 - 45), width: 900, height: 110 });
/** How many people fit when they are shown together. */
const mostTogether = (lifters: readonly Lifter[], most: number): number => lifters.every(({ clip }) => clip.width > clip.height * 1.2) ? Math.min(STRIPS, most) : most;
/** The same person with only a number. */
const unnamed = ({ clip: { style: _said, ...clip }, ...person }: Lifter): Lifter => ({ ...person, clip });
/** Everyone doing the same rep at the same moment. It starts and ends at the hardest point, so the last frame leads back into the first. */
function together(board: Board, people: readonly Lifter[], fromBeat: number, words: string, total = TOGETHER_BEATS, /** One lift each instead: all go up together and stay there for two beats, because that is where people compare them. */ whole = false): void {
  const pace = total / TOGETHER_BEATS, grid = crowdTiles(people.length, people[0]!.clip.width / people[0]!.clip.height);
  const strips = allWide(people), behind = grid.open && !strips ? 1 : 0;
  if (behind) board.put(people[0]!.clip, [{ ...around(people[0]!.clip, bestReps(people[0]!.reps)[0]!.startMs, total * board.beat), forMs: total * board.beat }], fromBeat, { place: { kind: 'backdrop' }, reason: 'A soft copy that fills the frame' });
  const sets = people.map(({ reps }) => { const [rep, next] = repInARow(reps), from = Math.max(next.startMs, next.turnMs - 1.5 * pace * board.beat * SPEED.max); return { rep, next, from, runs: next !== rep && Math.abs(from - rep.endMs) < 120 }; });
  // Two reps that do not follow each other jump in the middle. Then everyone gets one unbroken take, and they all reach the top together on the last beat.
  const twice = sets.every(set => set.runs);
  for (const [index, tile] of grid.tiles.entries()) {
    const { clip, point } = people[index]!, { rep, next, from } = sets[index]!, held = Math.min(rep.turnMs - rep.startMs, board.beat * 0.6);
    board.put(clip, whole ? velocityRep(rep, total * board.beat, { rise: 1 / total, hang: 2 / total }, 1.8) : twice ? [{ fromMs: rep.turnMs - held, toMs: rep.turnMs, forMs: pace * board.beat }, { fromMs: rep.turnMs, toMs: rep.endMs, forMs: 1.5 * pace * board.beat }, { fromMs: from, toMs: next.turnMs, forMs: 1.5 * pace * board.beat }]
      : [{ fromMs: Math.max(0, rep.turnMs - total * board.beat * Math.max(0.7, Math.min(1.3, (rep.endMs - rep.startMs) / (total * board.beat)))), toMs: rep.turnMs, forMs: total * board.beat }], fromBeat,
      { layer: index + behind, point, place: strips ? { kind: 'row', row: index + 1, rows: people.length } : { kind: 'tile', x: tile.x, y: tile.y, width: tile.width }, reason: `Number ${index + 1} beside the others, in step` });
    // One corner for all, away from faces. The numbers land one after another.
    if (strips) {
      // Only the number: words this small, four at once, are not read in the time there is.
      board.say('number', String(index + 1), fromBeat, fromBeat + total, stripNumber(index, people.length));
    } else board.say('tile-number', String(index + 1), fromBeat, fromBeat + total, grid.numbers[index]);
    if (clip.style && !strips && !grid.open) {
      const spot = grid.numbers[index]!;
      // A weight is short enough to stand on the number, away from the arm that everyone should watch.
      if (clip.style === clip.load) board.say('tile-name', clip.style.toUpperCase(), fromBeat, fromBeat + total, { x: spot.x + 28, y: spot.y - 78, width: 150, height: 60 });
      // Nobody remembers names they saw for a second, so each stands beside its number, clear of the app's buttons.
      else {
      const { x, y } = spot, from = x + 65, width = Math.min(x - 60 + tile.width - 20, SAFE_RIGHT) - from;
      board.say('tile-name', evenLines(clip.style.toUpperCase(), 10), fromBeat, fromBeat + total, { x: Math.floor(from + width / 2), y, width, height: 120 });
      }
    }
  }
  if (grid.free) {
    // Hides what runs on below the picture above it. Soft and darker, so the words stand out without a hole in the picture.
    const { clip, reps, point } = people[0]!, rep = bestReps(reps)[0]!;
    board.put(clip, [{ fromMs: rep.startMs, toMs: rep.endMs, forMs: total * board.beat }], fromBeat, { layer: people.length, point, dim: true, place: { kind: 'tile', x: grid.free.x, y: grid.free.y, width: grid.free.width }, reason: 'Background for the closing words' });
  }
  // A tile is narrow, so short lines are large lines.
  board.say('vote', grid.free && !strips ? evenLines(words.replace(/\s+/gu, ' '), 8) : words, fromBeat, fromBeat + total, strips ? seam(people.length) : grid.words);
}

/** Clear of the app's own buttons and texts. */
const NUMBER_SPOTS = [{ x: -330, y: 440 }, { x: -330, y: 300 }, { x: 310, y: -430 }, { x: -330, y: -430 }] as const;
/**
 * Where a big number covers the least of anyone. The camera stands still, so what differs from the usual picture of all
 * clips is a person, and so is what moves. One place for all, so the eye learns where to look.
 */
export function numberSpot(people: readonly Lifter[], spots: readonly { readonly x: number; readonly y: number }[] = NUMBER_SPOTS): { readonly x: number; readonly y: number } {
  const scenes = people.map(({ clip }) => clip.motion?.scene ?? []), size = REP_PROFILE.width;
  if (people.length < 3 || scenes.some(scene => scene.length !== size * REP_PROFILE.height)) return spots[0]!;
  const usual = scenes[0]!.map((_, pixel) => middle(scenes.map(scene => scene[pixel]!)));
  const cost = spots.map(({ x, y }) => people.reduce((sum, { clip, point }, index) => {
    // An upright frame shows only a part of a landscape picture.
    const shown = Math.min(1, 9 / 16 / (clip.width / clip.height)), left = Math.max(0, Math.min(1 - shown, point.x - shown / 2)), across = left + (0.5 + x / 1080) * shown, down = 0.5 + y / 1920, swing = clip.motion!.swing, grid = Math.sqrt(swing.length);
    let apart = 0, count = 0, moves = 0;
    for (let row = Math.floor((down - 0.08) * size); row < (down + 0.08) * size; row += 1) for (let column = Math.floor((across - 0.13 * shown) * size); column < (across + 0.13 * shown) * size; column += 1) {
      const pixel = row * size + column;
      apart += Math.abs(scenes[index]![pixel]! - usual[pixel]!); count += 1;
      if (grid) moves += Math.abs(swing[Math.floor(row * grid / size) * grid + Math.floor(column * grid / size)] ?? 0);
    }
    return sum + (apart + moves / 50) / Math.max(1, count);
  }, 0));
  return spots[cost.indexOf(Math.min(...cost))]!;
}

/** The question opened the video. Asking it again adds nothing, so the last words say how to answer. */
const votingWords = (template: ReelTemplate, choices: TemplateChoices, count: number): string => fill(choices.ending ?? template.ending, count);
/** Weights are only fair when everyone's could be read. */
const allWeighed = (people: readonly Lifter[]): boolean => people.every(({ clip }) => clip.load);
const kilos = (load: string): number => parseFloat(load.replace(',', '.')) * (/lb/iu.test(load) ? 0.4536 : 1);
/** What everyone is judged on, when that is the same for all. */
const sharedTest = (people: readonly Lifter[]): string | undefined => people.every(({ clip }) => clip.style === people[0]!.clip.style) ? people[0]!.clip.style : undefined;
/** Wide footage fills the screen when two people share it, and a contest is best seen side by side. */
function headToHead(template: ReelTemplate, people: readonly Lifter[], choices: TemplateChoices, board: Board, bpm: number, sound: ReelSoundId): StoryResult {
  const count = people.length, rounds = count === 4 ? [people.slice(0, 2), people.slice(2)] : [people], rows = rounds[0]!.length, high = 1_920 / rows, asked = choices.hook ? undefined : tested(choices, people), weighed = allWeighed(people), test = asked ? undefined : sharedTest(people);
  const opening = 4, own = 4, vote = opening + rounds.length * own;
  const row = (index: number) => ({ layer: index, place: { kind: 'row', row: index + 1, rows } as const });
  for (const [index, round] of rounds.entries()) {
    // Words stand low, where the bench and the floor are. At the hardest point a bar passes the top.
    // Everyone goes for the hardest point right away, so the first second already shows the contest.
    const flash = opening / rounds.length, from = opening + index * own;
    for (const [place, { clip, reps, point }] of round.entries()) {
      const rep = repInARow(reps)[0], number = index * rows + place + 1, y = Math.round(Math.min(SAFE_BOTTOM - 65, (place + 1) * high - 960 - 90));
      board.put(clip, [{ fromMs: Math.max(rep.startMs, rep.turnMs - flash * board.beat), toMs: rep.turnMs + 80, forMs: flash * board.beat }], index * flash, { ...row(place), point, heard: 0.3, reason: `Opening, number ${number}` });
      board.put(clip, velocityRep(rep, own * board.beat, { rise: 1 / own, hang: 1 / own }, 1.8), from, { ...row(place), point, hit: 'jolt', heard: 0.4, reason: `Number ${number}: one full rep, in step with the other` });
      // Numbered from the first frame, so it is a contest right away.
      for (const [at, until] of [[index * flash, (index + 1) * flash], [from, from + own]] as const) board.say('number', String(number), at, until, { x: -430, y: y - 145, width: 200, height: 170 });
      // In the corner under the number. Any wider and it covers a face or a hand.
      const under = weighed ? clip.load : test || asked ? undefined : clip.style;
      if (under) board.say('label', under.toUpperCase(), from, from + own, { x: -365, y, width: 320, height: 130 });
    }
    // The same test for both needs one line, and between them there is room to make it large.
    if (test) board.say('vote', test.toUpperCase(), from, from + own, seam(rows));
    board.accent(from);
    board.slots.push({ at: from, side: 'before', extras: () => moreReps(board, round, row) });
  }
  board.say('hook', hookLines(fill(choices.hook ?? asked ?? template.hooks[0]!, count)), 0, opening, rows === 2 ? { x: 25, y: -145, width: 780, height: 270 } : { x: -15, y: Math.round(Math.floor(rows / 2) * high - 960), width: 860, height: 370 });
  board.accent(vote);
  together(board, people, vote, votingWords(template, choices, count), TOGETHER_BEATS, true);
  return board.story(template, vote + TOGETHER_BEATS, opening, sound, bpm, choices.look ?? 'muscle-pop');
}

/** Suggested opening words about one test for everyone. Without that test on the screen they would promise something that is never shown. */
const tested = (choices: TemplateChoices, people: readonly Lifter[]): string | undefined => choices.suggested && sharedTest(people) ? hookLines(choices.suggested.toUpperCase()) : undefined;

function whoDidItBest(template: ReelTemplate, lifters: readonly Lifter[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const found = onePerPerson(lifters, template.minClips, mostTogether(lifters, template.maxClips)), count = found.length, board = new Board(60_000 / bpm, goalOf(choices, bpm));
  // The heaviest comes last, so it builds up to something. Otherwise the order stays as it is.
  const people = allWeighed(found) ? [...found].sort((left, right) => kilos(left.clip.load!) - kilos(right.clip.load!)) : found;
  if (count < template.minClips) return refuse(`This template needs ${template.minClips} different people doing the same move. Only ${count} could be used. Add more clips of the same exercise, or try "Count the reps" with one clip.`);
  if (allWide(people)) return headToHead(template, people, choices, board, bpm, sound);
  // Opening: everyone at the hardest point, one per beat, so the first second already shows the contest. It starts on the way up, because someone who stands still stops nobody.
  let wide = false;
  for (const [index, { clip, reps, point }] of people.entries()) {
    const rep = repInARow(reps)[0];
    wide = board.show(clip, { point, span: LIFT_SPAN }, { fromMs: rep.turnMs - 240, toMs: rep.turnMs + 260, forMs: board.beat }, index, { reason: `Opening flash ${index + 1}` }) || wide;
  }
  const asked = choices.hook ? undefined : tested(choices, people), weighed = allWeighed(people);
  board.say('hook', fill(choices.hook ?? asked ?? template.hooks[0]!, count), 0, count, wide ? ABOVE_WINDOW : undefined);
  // Three people get a whole lift each. More of them would make a long row of the same thing, so then only the way up and the top count. The last one holds until the bar is full, so the music runs on when the video starts again.
  const each = count < 4 ? 3 : 2, start = count, spot = numberSpot(people), extra = (4 - (count + each * count + TOGETHER_BEATS) % 4) % 4;
  for (const [index, { clip, reps, point }] of people.entries()) {
    const rep = repInARow(reps)[0], from = start + index * each, own = each + (index === count - 1 ? extra : 0);
    // One unmoving picture, with most of the time for the way up. Coming closer halfway pushes the weight out of the picture.
    const lift = each === 3 ? velocityRep(rep, own * board.beat, { rise: 0.42, hang: 0.26 }, 1.8) : velocityRep(rep, own * board.beat, { rise: 1.1 / own, hang: 1 - 1.1 / own }, 1.8).slice(0, 2);
    const windowed = board.show(clip, { point, span: LIFT_SPAN }, lift, from, { point, hit: 'jolt', heard: 0.5, reason: `Number ${index + 1}: ${each === 3 ? 'one full rep, held' : 'the way up, held'} at the hardest point` });
    board.accent(from);
    board.say('number', String(index + 1), from, from + own, windowed ? ABOVE_NUMBER : spot);
    // Opening words that already name the test need no reminder, and a weight says something new. It stands below the number when that is high up. Down at the hips it would cover the weight in the very moment people should judge.
    const under = weighed ? clip.load! : asked ? undefined : clip.style;
    if (under) board.say('label', evenLines(under.toUpperCase(), windowed || spot.y > 0 ? 24 : 8), from, from + own, windowed ? ABOVE_LABEL : spot.y > 0 ? STYLE_PLACE : { x: spot.x > 0 ? 250 : -330, y: spot.y + 210, width: 320, height: 180 });
    board.slots.push({ at: from, side: 'before', extras: () => windowed ? windowedReps(board, people[index]!) : moreReps(board, [people[index]!], () => ({})) });
  }
  const vote = start + count * each + extra;
  board.accent(vote);
  // The questions were asked with each lift. Here only the lifts, the numbers and what is lifted count.
  together(board, people.map(person => weighed ? { ...person, clip: { ...person.clip, style: person.clip.load! } } : unnamed(person)), vote, votingWords(template, choices, count), TOGETHER_BEATS, true);
  return board.story(template, vote + TOGETHER_BEATS, start, sound, bpm, choices.look ?? 'muscle-pop');
}

/** A wide clip among upright ones keeps its window. */
const windowedReps = (board: Board, person: Lifter): readonly Extra[] => moreReps(board, [person], () => ({})).map((extra, index, all) => ({ ...extra, put: (from, beats) => {
  const rep = person.reps.find(item => item.startMs === all[index]!.order)!;
  board.show(person.clip, { point: person.point, span: LIFT_SPAN }, { fromMs: rep.startMs, toMs: rep.endMs, forMs: beats * board.beat }, from, { heard: 0.4, reason: 'Another repetition, for a longer reel' });
} }));

/** Over the soft part above a wide window, so words never cover the picture. */
const ABOVE_WINDOW = { x: -15, y: -580, width: 860, height: 270 } as const, ABOVE_NUMBER = { x: 0, y: -640, width: 300, height: 170 } as const, ABOVE_LABEL = { x: -15, y: -502, width: 860, height: 116 } as const;
/** The share of a landscape picture that shows a lifter with the weight. */
const LIFT_SPAN = 0.72;

/** Under the number and the opening words, above what the app covers. */
const STYLE_PLACE = { x: 0, y: 580, width: 860, height: 116 } as const;

/** Part of a rep by how far through it is: 0 the start, 0.5 the far end, 1 back again. Split at the far end so everyone is in step. */
function partOfRep(rep: Rep, from: number, to: number, forMs: number): readonly Piece[] {
  const at = (phase: number): number => phase <= 0.5 ? rep.startMs + (rep.turnMs - rep.startMs) * phase * 2 : rep.turnMs + (rep.endMs - rep.turnMs) * (phase - 0.5) * 2;
  const cuts = from < 0.5 && to > 0.5 ? [from, 0.5, to] : [from, to];
  return cuts.slice(1).map((phase, index) => ({ fromMs: at(cuts[index]!), toMs: at(phase), forMs: forMs * (phase - cuts[index]!) / (to - from) }));
}

/** Below the face, above what the app covers. */
const NAME_PLACE = { x: 0, y: 488, width: 860, height: 300 } as const;
/** How close to come so that a face is a quarter of the screen high. */
const closer = (tall: number | undefined): number => tall ? Math.max(1, Math.min(2, 0.27 / tall)) : 1.25;
/** Eyes sit above the middle, with the words below them. */
const aim = (at: PicturePoint, zoom: number): PicturePoint => ({ x: at.x, y: Math.max(0.5 / zoom, Math.min(1 - 0.5 / zoom, at.y + 0.14 / zoom)) });
const faceMs = (clip: ClipFacts, reps: readonly Rep[]): number => clip.face?.timeMs ?? bestReps(reps)[0]!.turnMs;
/** The sharpest part of this length with the face in it. The face matters, so it may not wander off to a calmer time. */
const nearFace = ({ clip, reps }: Lifter, length: number): { readonly fromMs: number; readonly toMs: number } => settle(clip, { timeMs: faceMs(clip, reps), seen: '', interest: 0, ...(clip.face?.sharp ? { sharp: { fromMs: clip.face.sharp.fromMs, values: clip.face.sharp.values } } : {}) }, length, 0.15, 4);

/** Everyone beside each other at the moment their face says most, with the numbers to vote with. */
function faceWall(board: Board, people: readonly Lifter[], at: number, wall: number, words: string): void {
  const { beat } = board;
  // Four faces stand two by two, large and all inside what the app leaves free. Three get a strip across the screen each.
  const count = people.length, square = count === 4;
  for (const [index, item] of people.entries()) {
    const { clip } = item, low = index > 1, tall = clip.face?.tall ?? 0.4, part = nearFace(item, wall / 2 * beat), { at: at0 } = headroom(item, part, 1);
    // As high as a third of its own part of the screen. Any closer and a head that moves is cut by the edge.
    const zoom = square ? Math.max(1, Math.min(2.5, 0.35 / tall)) : Math.max(1, Math.min(2, 0.62 * clip.width / clip.height / tall / (1_080 / (1_920 / count))));
    board.put(clip, [{ ...part, forMs: wall * beat }], at, { layer: index, zoom, reason: `Number ${index + 1} beside the others`,
      // The upper faces sit just above the question. The lower ones leave room for their hair below it.
      point: square ? { x: at0.x, y: Math.max(0, Math.min(1, at0.y + (low ? 0.03 : -0.06) / zoom)) } : at0,
      place: square ? { kind: 'row', row: low ? 2 : 1, rows: 2, half: index % 2 ? 'right' : 'left' } : { kind: 'row', row: index + 1, rows: count } });
    // Only the number, and all at once: people need the time to choose. Four names are too small to read, and everyone was just introduced.
    board.say('number', String(index + 1), at, at + wall, square ? { x: index % 2 ? 90 : -450, y: low ? 545 : -190, width: 170, height: 190 } : stripNumber(index, count));
  }
  board.say('vote', words, at, at + wall, square ? { x: 0, y: -44, width: 900, height: 100 } : seam(count)); // Above the line, on a shirt. Below it are the heads of the lower row.
}

/** Close, but with room for all the places the head goes to in this part. A head that moves out of the picture takes the joke with it. */
function headroom({ clip, point }: Lifter, part: { readonly fromMs: number; readonly toMs: number }, most: number): { readonly at: PicturePoint; readonly point: PicturePoint; readonly zoom: number } {
  const { at = point, tall = 0.2, sharp } = clip.face ?? {}, index = (ms: number): number => Math.round((ms - (sharp?.fromMs ?? 0)) * 12 / 1000), way = part.fromMs >= (sharp?.fromMs ?? Infinity) ? sharp?.path?.slice(index(part.fromMs), index(part.toMs) + 1) ?? [] : [];
  if (way.length === 0) return { at, point: aim(at, most), zoom: most };
  const [left, right, top, bottom] = [Math.min(...way.map(spot => spot.x)), Math.max(...way.map(spot => spot.x)), Math.min(...way.map(spot => spot.y)), Math.max(...way.map(spot => spot.y))], middle = { x: (left + right) / 2, y: (top + bottom) / 2 };
  // With the eyes above the middle, a bit more than a third of the picture is left for the upper half of the head and its way up.
  const zoom = Math.max(1, Math.min(most, 0.36 / (tall / 2 + (bottom - top) / 2 + 0.02)));
  return { at: middle, point: aim(middle, zoom), zoom };
}

/** Left, unless a head dips down to there. One place for all, so the eye learns where to look. */
function besideFaces(people: readonly (Lifter & { readonly close: number })[], beat: number): { readonly x: number; readonly y: number } {
  const spots = [{ x: -330, y: 208 }, { x: 330, y: 208 }], covered = ({ x, y }: typeof spots[number]): number => people.reduce((sum, item) => {
    const { clip } = item, { sharp, tall, at } = clip.face ?? {}, part = nearFace(item, 2 * beat), { point, zoom } = headroom(item, part, item.close);
    const index = (ms: number): number => Math.round((ms - (sharp?.fromMs ?? 0)) * 12 / 1000), way = part.fromMs >= (sharp?.fromMs ?? Infinity) ? sharp?.path?.slice(index(part.fromMs), index(part.toMs) + 1) ?? [] : [], places = way.length ? way : at ? [at] : [];
    // On the screen in pixels from the middle. A picture fills the height, and a face is about three quarters as wide as it is high.
    const high = 1_920 * zoom, half = (tall ?? 0.2) / 2 * high;
    const hits = places.filter(face => Math.abs((face.y - point.y) * high - y) < half + 95 && Math.abs((face.x - point.x) * high * clip.width / clip.height - x) < half * 0.75 + 85).length;
    return sum + hits / Math.max(1, places.length);
  }, 0);
  return covered(spots[1]!) < covered(spots[0]!) ? spots[1]! : spots[0]!;
}

function whichOneAreYou(template: ReelTemplate, lifters: readonly Lifter[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  // The face matters here, not the weight that moves.
  const named = lifters.filter(lifter => lifter.clip.style).map(lifter => ({ ...lifter, close: closer(lifter.clip.face?.tall), point: aim(lifter.clip.face?.at ?? lifter.point, closer(lifter.clip.face?.tall)) })), lively = (item: Lifter): number => item.clip.face?.lively ?? 0, everyone = onePerPerson(named, template.minClips, template.maxClips);
  // Four faces fill one screen and leave each of them time. The liveliest stay, and the best one comes last.
  const best = new Set([...everyone].sort((left, right) => lively(right) - lively(left)).slice(0, 4)), people = everyone.filter(item => best.has(item)).sort((left, right) => lively(left) - lively(right)), count = people.length, board = new Board(60_000 / bpm, goalOf(choices, bpm)), { beat } = board;
  if (count < template.minClips) return refuse(named.length === 0 ? 'This template needs a model that can see faces. Choose one in the model menu, or try "Who did it best?".' : `This template needs ${template.minClips} different people. Only ${count} could be used.`);
  const spot = besideFaces(people, beat), star = people.at(-1)!, starMs = faceMs(star.clip, star.reps);
  // The liveliest face opens the video, and the slow ending leads right back into it.
  const opening = [star, ...people.filter(item => item !== star)];
  for (const [index, item] of opening.entries()) {
    const { clip, close } = item, part = index ? nearFace(item, beat / 2) : around(clip, starMs + beat / 2, beat);
    board.put(clip, [{ ...part, forMs: beat }], index, { point: headroom(item, part, close).point, zoom: headroom(item, part, close).zoom, heard: 0.5, reason: `Opening face ${index + 1}` });
  }
  // Naming the thing makes the question clear to someone who sees one picture without sound.
  board.say('hook', fill(choices.hook ?? choices.suggested?.toUpperCase() ?? template.hooks[0]!, count), 0, count);
  const next = star.clip.face?.next, vote = (from: number, beats: number): number => { board.accent(from); faceWall(board, people, from, beats, fill(choices.ending ?? template.ending, count)); return from + beats; };
  let at = count;
  board.accent(at);
  for (const [index, item] of people.entries()) {
    // The calmest face comes first and has the least to show, so it gives a beat to the joke.
    const last = next !== undefined && item === star, each = index || !next ? 3 : 2;
    // The name only makes sense with the expression, so that comes at once. Then it slows down and comes closer. The one before the joke starts a bit earlier, before the weight is up in front of the face.
    const { clip } = item, near = nearFace(item, 2 * beat), part = last ? around(clip, near.fromMs - 0.4 * beat, 2 * beat) : near, { fromMs: from } = part, { point, zoom: close } = headroom(item, part, item.close);
    board.put(clip, [{ fromMs: from, toMs: from + beat, forMs: beat }, { fromMs: from + beat, toMs: from + 2 * beat, forMs: (each - 1) * beat }], at, { point, zooms: [Math.max(1, close / 1.25), close], hit: 'jolt', heard: 0.6, reason: `Number ${index + 1}: ${clip.style}` });
    board.say('number', String(index + 1), at, at + each, spot);
    board.say('name', evenLines(clip.style!.toUpperCase(), 13), at, at + each, NAME_PLACE);
    board.accent(at + 1);
    // The work first and then the face it leads to. The name waits for that face.
    board.slots.push({ at, side: 'before', extras: () => moreReps(board, [{ ...item, point: clip.motion?.focus ?? MIDDLE }], () => ({})) });
    at += each;
  }
  if (next) {
    // The same person again with the opposite face. Nothing stands between a joke and its answer, and a breath of silence before it makes people look up.
    const own = 2, zoom = Math.min(2.2, closer(next.tall ?? star.clip.face?.tall) * 1.25);
    board.hush = { fromMs: board.at(at - 1), toMs: board.at(at) };
    board.accent(at);
    board.put(star.clip, [{ ...around(star.clip, next.timeMs - 0.4 * beat, own / 2 * beat), forMs: own * beat }], at, { point: aim(next.at ?? star.clip.face?.at ?? star.point, zoom), zoom, hit: 'jolt', heard: 0.6, reason: 'Another face of the liveliest person, right after the first' });
    if (next.name) {
      // It is the same person, so the number stays the same too.
      board.say('number', String(count), at, at + own, spot);
      board.say('name', evenLines(next.name.toUpperCase(), 13), at, at + own, NAME_PLACE);
    }
    at += own;
  }
  // Only now everyone is known, so people can choose. After a joke that takes no more than three beats: the last line says something new and needs time to be read.
  at = vote(at, next ? 3 : 4);
  board.accent(at);
  // Then the picture the video starts with.
  const again = 4;
  board.put(star.clip, [{ ...around(star.clip, starMs - (again / 2 - 0.5) * beat, again / 2 * beat), forMs: again * beat }], at, { point: star.point, zoom: star.close, ...(next ? {} : { hit: 'jolt' as const }), heard: 0.4, reason: 'The liveliest face in slow motion. It leads back into the first picture' });
  if (choices.ending !== '') board.say('name', star.clip.face?.tag ? evenLines(`TAG THE ONE WHO ${star.clip.face.tag.toUpperCase()}`, 15) : `TAG YOUR\nNUMBER ${count}`, at, at + again, NAME_PLACE);
  return board.story(template, at + again, count, sound, bpm, choices.look ?? 'muscle-pop');
}

/** Which repetition of its clip a moment belongs to, counted from one. */
const repAt = (reps: readonly Rep[], timeMs: number): number => Math.max(1, reps.filter(rep => rep.startMs <= timeMs).length);

/** The same person fresh and finished. What changed between the two is the joke, and every person brings a new one. */
function firstRepLastRep(template: ReelTemplate, lifters: readonly Lifter[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  type Pair = Lifter & { readonly late: { readonly timeMs: number; readonly at?: PicturePoint; readonly tall?: number }; readonly rep: number; readonly fun: number };
  const pairs = lifters.flatMap((lifter): Pair[] => {
    const { clip: { face }, reps } = lifter;
    if (reps.length < 4) return [];
    // An early laugh is no last repetition. The other face will do when that came later, and otherwise the last repetition itself.
    const late = [face, face?.next].find(moment => moment && repAt(reps, moment.timeMs) >= 4), last = late ?? { timeMs: reps.at(-1)!.turnMs, ...(face?.at ? { at: face.at } : {}), ...(face?.tall ? { tall: face.tall } : {}) };
    return [{ ...lifter, late: last, rep: repAt(reps, last.timeMs), fun: late ? face!.lively : 2 }];
  });
  const found = onePerPerson(pairs, template.minClips, template.maxClips), board = new Board(60_000 / bpm, goalOf(choices, bpm)), { beat } = board;
  if (found.length < template.minClips) return refuse(`This template needs ${template.minClips} different people with at least four repetitions each. Only ${found.length} could be used.`);
  const people = [...found].sort((left, right) => left.fun - right.fun).slice(-4), count = people.length, star = people.at(-1)!;
  /** Half speed. `share` says how far into the shot the face says most. */
  const slow = (clip: ClipFacts, timeMs: number, beats: number, share: number) => ({ ...around(clip, timeMs - beats * beat / 2 * share, beats * beat / 2), forMs: beats * beat });
  const fresh = ({ reps }: Pair, beats: number, speed = 1.5) => { const rep = reps[0]!; return { fromMs: Math.max(rep.startMs, rep.turnMs - beats * beat * speed), toMs: rep.turnMs, forMs: beats * beat }; };
  // The best face is kept for the end. Someone else opens when theirs is fun enough to stop a thumb.
  const second = people.at(-2), lead = second && count > 2 && second.fun >= 6 ? second : star;
  // Both at once and with the numbers in between: one picture without sound tells the whole joke.
  const { width, height } = lead.clip, tall = (lead.late.tall ?? 0.2) * height * Math.max(1_080 / width, 960 / height), near = Math.max(1, Math.min(2.2, 400 / tall)), face = lead.late.at ?? lead.point;
  for (const [index, part] of [fresh(lead, 4, 0.55), slow(lead.clip, lead.late.timeMs, 4, 0.12)].entries()) board.put(lead.clip, [part], 0, { layer: index, place: { kind: 'row', row: index + 1, rows: 2 }, point: { x: face.x, y: Math.min(1, face.y + 0.04) }, zoom: near, heard: index * 0.5, reason: index ? `Repetition ${lead.rep} of someone with a lively face` : 'The same person at the first repetition' });
  board.say('hook', fill(choices.hook ?? (choices.turn ? template.hooks[0]! : `REP 1 VS REP ${lead.rep}`), count), 0, 4, { x: 0, y: 0, width: 940, height: 200 });
  // The first pair explains the joke. After that the calm half is quickly understood, so the face gets the time, and the best one the most. Together they fill whole bars.
  const others = 3 * (count - 1) + 1, last = Math.ceil((others + 5) / 4) * 4 - others - 1;
  let at = 4;
  for (const person of people) {
    const { clip, late, rep, point } = person, zoom = closer(late.tall), held = person === star ? last : 2, calm = person === people[0] && count > 1 ? 2 : 1;
    board.put(clip, [fresh(person, calm)], at, { point, heard: 0.4, reason: 'The first repetition' });
    board.say('name', 'REP 1', at, at + calm, NAME_PLACE);
    board.put(clip, [slow(clip, late.timeMs, held, person === star ? 0.35 : 0.5)], at + calm, { point: aim(late.at ?? point, zoom), zoom, hit: 'jolt', heard: 0.8, reason: `Repetition ${rep}, slowed down` });
    board.say('count', `REP ${rep}`, at + calm, at + calm + held, NAME_PLACE);
    board.accent(at + calm);
    // What happened in between, counted up to the one that hurts.
    board.slots.push({ at: at + calm, side: 'between', extras: () => moreReps(board, [{ ...person, reps: person.reps.slice(1, Math.max(1, rep - 1)) }], () => ({}), (shown, from, to) => board.say('name', `REP ${repAt(person.reps, shown.startMs)}`, from, to, NAME_PLACE)) });
    at += calm + held;
  }
  board.accent(at);
  faceWall(board, people.map(({ late, ...person }) => ({ ...person, clip: { ...person.clip, face: { lively: person.fun, ...late } } })), at, 4, fill(choices.ending ?? template.ending, count));
  at += 4;
  return board.story(template, at, 4, sound, bpm, choices.look ?? 'muscle-pop');
}

/** The rep in which the face says what the name says. Any other one would make the name look wrong. */
const shownFace = (clip: ClipFacts, reps: readonly Rep[], like: Rep): Rep | undefined => clip.face && reps.find(rep => rep.startMs <= clip.face!.timeMs && rep.endMs >= clip.face!.timeMs && sameTop(rep, like));

function repRelay(template: ReelTemplate, lifters: readonly Lifter[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const everyone = onePerPerson(lifters, template.minClips, mostTogether(lifters, template.maxClips)), count = everyone.length, board = new Board(60_000 / bpm, goalOf(choices, bpm));
  if (count < template.minClips) return refuse(`This template needs at least ${template.minClips} people doing the same move from the same camera position. Only ${count} could be used.`);
  // One turn each to meet everyone, then a run that is four times as fast. A slower second round would only repeat the first. The movement keeps one steady pace of four beats a rep. It opens at the hardest point, where the grid also ends.
  // The liveliest face is the best thing in it, so half of the fast run makes room for that at the end.
  const joker = [...everyone].sort((left, right) => (right.clip.face?.lively ?? 0) - (left.clip.face?.lively ?? 0))[0]!, laughs = (joker.clip.face?.lively ?? 0) >= 6 ? 3 : 0, quick = laughs ? 4 : 8;
  // That person comes last and keeps their name a secret until then. It gives people a reason to stay, and the name appears with the face it is about.
  const people = laughs ? [...everyone.filter(item => item !== joker), { ...joker, clip: { ...joker.clip, ...(joker.clip.style ? { style: '???' } : {}) } }] : everyone;
  // A longer relay goes round more often, as long as everyone still has a repetition that was not shown.
  const once = count % 2 === 0 ? count : count + 1, usual = once * 2 + quick / 2 + TOGETHER_BEATS + (laughs ? laughs - 1 : 0), fresh = Math.min(...people.map(({ reps }) => { const best = bestReps(reps); return best.filter(rep => sameTop(rep, best[0]!)).length; }));
  const more = Math.max(0, Math.min(Math.round(((board.goal ?? 0) - usual) / 4) * 2, Math.floor((count * fresh - once) / 2) * 2)), rounds = Math.ceil((once + more) / count);
  const turns = [...Array<number>(once + more).fill(2), ...Array<number>(quick).fill(0.5)], spot = numberSpot(people, NUMBER_SPOTS.filter(place => place.y < 0));
  // Four known words need one person. Own words may be longer, and without labels nothing waits for the space.
  const asking = choices.hook || !people.some(item => item.clip.style) ? 4 : 2;
  let at = 0, who = 0;
  for (const beats of turns) {
    // When arms take turns, only the reps that look like the best one keep the illusion of one movement.
    const { clip, reps, point } = people[who % count]!, best = bestReps(reps), alike = best.filter(rep => sameTop(rep, best[0]!)).slice(0, Math.max(3, more ? rounds : 0)), round = Math.floor(who / count), rep = (round === 0 ? shownFace(clip, reps, best[0]!) : undefined) ?? alike[round % alike.length]!, phase = (at + 2) % 4 / 4;
    // Half a beat is too short to see a slow part of a rep, so the fast run is only the way up, over and over.
    const part = beats < 1 ? partOfRep(rep, 0.25, 0.5, beats * board.beat) : partOfRep(rep, phase, phase + beats / 4, beats * board.beat);
    const windowed = board.show(clip, { point, span: LIFT_SPAN }, part, at, { point, zoom: 1 + Math.min(0.2, round * 0.05), heard: at < 4 ? 0.5 : 0, reason: 'The same rep goes on with someone else' });
    // Everyone keeps one number, so the opening question has an answer.
    board.say('number', String(who % count + 1), at, at + beats, windowed ? ABOVE_NUMBER : spot);
    // Below the question it needs its number, or it reads as a part of it. Without the question there is room to make the joke the largest thing to read.
    const named = clip.style?.toUpperCase(), alone = at >= asking && !windowed;
    if (named && beats >= 1) board.say(alone ? 'name' : 'label', alone ? evenLines(named, 13) : `${who % count + 1}: ${named}`, at, at + beats, windowed ? ABOVE_LABEL : alone ? NAME_PLACE : STYLE_PLACE);
    at += beats; who += 1;
  }
  const fast = turns.length - quick, build = turns.slice(0, fast).reduce((sum, beats) => sum + beats, 0);
  board.accent(build);
  board.accent(at);
  // Everyone was just introduced, so the laugh gets a beat of it. That leaves time for numbers, not for names as well.
  const vote = laughs ? TOGETHER_BEATS - 1 : TOGETHER_BEATS;
  together(board, laughs ? people.map(unnamed) : people, at, fill(choices.ending ?? template.ending, count), vote);
  at += vote;
  if (laughs) {
    // A breath of silence before it makes people look up.
    board.hush = { fromMs: board.at(at - 1), toMs: board.at(at) };
    const { clip, point } = joker, zoom = closer(clip.face!.tall), name = clip.style;
    board.put(clip, [{ ...nearFace(joker, laughs / 2 * board.beat), forMs: laughs * board.beat }], at, { point: aim(clip.face!.at ?? point, zoom), zoom, hit: 'jolt', heard: 0.6, reason: 'The liveliest face has the last word' });
    board.say('number', String(count), at, at + laughs, { x: -330, y: 208 });
    // The face first. Words that come with it explain the joke before anyone has seen it.
    if (name) board.say('name', evenLines(name.toUpperCase(), 13), at + 1, at + laughs, NAME_PLACE);
    board.accent(at);
    at += laughs;
  }
  // The names stand right below it. It leaves together with a person, on the cut.
  board.say('hook', hookLines(fill(choices.hook ?? template.hooks[0]!, count)), 0, asking, { x: -15, y: 330, width: 860, height: 370 });
  return board.story(template, at, 4, sound, bpm, choices.look ?? 'muscle-pop');
}

/** The longest run of reps without a rest between them. */
function longestSet(reps: readonly Rep[]): readonly Rep[] {
  const sets: Rep[][] = [];
  for (const rep of reps) { const set = sets.at(-1); if (set && rep.startMs - set.at(-1)!.endMs < 1_500) set.push(rep); else sets.push([rep]); }
  return sets.reduce<readonly Rep[]>((best, set) => set.length > best.length ? set : best, []);
}

/** Faster than this and people see that it was sped up. */
const NATURAL = 1.9;

/** Whole beats for a rep at this many times its real speed. */
const paceOf = (rep: Rep, speed: number, beat: number): number => Math.max(2, Math.min(10, Math.round(length(rep) / speed / beat)));
/** How many of the last reps to count, and how fast, to come closest to a length. Real speed is best and leaving reps out comes before speeding them up. */
function countFor(all: readonly Rep[], goal: number, beat: number): { readonly set: readonly Rep[]; readonly pace: number } {
  let best = { set: all, pace: 1 }, least = Infinity;
  for (const [index, pace] of [1, 1.2, 1.4, 1.65, NATURAL].entries()) for (let count = Math.min(4, all.length); count <= all.length; count += 1) {
    // The first and the last rep take about fourteen beats together.
    const set = all.slice(-count), beats = set.slice(1, -1).reduce((sum, rep) => sum + paceOf(rep, pace, beat), 14), cost = Math.max(0, Math.abs(beats - goal) - 3) + index * 2;
    if (cost < least) { best = { set, pace }; least = cost; }
  }
  return best;
}

function countTheReps(template: ReelTemplate, lifters: readonly Lifter[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const counted = lifters.map(lifter => {
    // Getting on or off is no rep. In a clip where no two reps look alike, that likeness says nothing, so all of them stay.
    const odd = oddOnes(lifter.reps), kept = lifter.reps.filter((_, index) => !odd[index]), clean = kept.filter(rep => (rep.usual ?? 1) >= 0.5);
    return { ...lifter, reps: longestSet(clean).length >= 4 ? clean : kept };
  });
  // Reps that look like each other and that nobody walks through say more than many reps.
  const goal = goalOf(choices, bpm), most = goal === undefined ? 12 : 60, worth = ({ reps }: Lifter): number => { const set = longestSet(reps).slice(-most); return set.reduce((sum, rep) => sum + (rep.usual ?? 1) - Math.min(1, rep.passing ?? 0) * 0.8, 0) + (set.length >= 4 ? 10 : 0); };
  const lifter = [...counted].sort((left, right) => worth(right) - worth(left))[0];
  const whole = lifter ? longestSet(lifter.reps).slice(-most) : [], board = new Board(60_000 / bpm), { set, pace } = goal === undefined ? { set: whole, pace: undefined } : countFor(whole, goal, board.beat);
  if (!lifter || set.length < 4) return refuse('This template needs a clip with at least four repetitions in a row. Choose a clip of a whole set.');
  // Every number lands at the hardest point, when the rep counts. The last one is the payoff, so it comes no sooner.
  // Together they fill whole bars, and the last ones take longer and longer.
  const tops: number[] = [], ending = set.at(-1)!;
  // A quick rep has too few pictures for eight slow beats. It would stutter, or go on into letting go of the bar.
  const slow = (ending.endMs - ending.startMs) * 0.9 >= 8 * board.beat * SPEED.min ? { beats: 8, top: 4, rise: 0.375, words: 3 } : { beats: 6, top: 3, rise: 0.4, words: 2 };
  // Every rep is shown from hang to hang. A cut inside one looks like a half rep, and then nobody believes the count.
  // A long set has no time for that much rest, so its reps go by faster.
  const middle = set.slice(1, -1), longest = middle.length * 4 <= 20 ? 4 : middle.length * 3 <= 20 ? 3 : 2;
  /** The number lands on a beat, so an uneven rep is longer on the side that took longer. */
  const upBeats = (rep: Rep, beats: number): number => beats % 2 === 0 ? beats / 2 : (beats + (rep.turnMs - rep.startMs > rep.endMs - rep.turnMs ? 1 : -1)) / 2;
  const speed = (rep: Rep, beats: number): number => Math.max((rep.turnMs - rep.startMs) / upBeats(rep, beats), (rep.endMs - rep.turnMs) / (beats - upBeats(rep, beats))) / board.beat;
  const paces = middle.map((rep, index) => pace ? Math.max(index === middle.length - 1 ? 4 : 2, paceOf(rep, pace, board.beat)) : index === middle.length - 1 ? 4 : [2, 3].find(beats => beats <= longest && speed(rep, beats) <= NATURAL) ?? longest);
  // The first one has the opening words to carry and makes the whole fill bars.
  const rest = paces.reduce((sum, beats) => sum + beats, slow.beats), first = [5, 6, 7, 4].find(beats => (beats + rest) % 4 === 0)!;
  let at = 0;
  for (const [index, rep] of set.entries()) {
    const left = set.length - index, beats = left === 1 ? slow.beats : index === 0 ? first : paces[index - 1]!, zoom = left === 1 ? 1.15 : left % 2 === 0 || index === 0 ? 1 : 1.1;
    const up = index === 0 ? Math.ceil(beats / 2) : upBeats(rep, beats), down = beats - up;
    const shown = [{ fromMs: Math.max(rep.startMs, rep.turnMs - up * board.beat * SPEED.max), toMs: rep.turnMs, forMs: up * board.beat }, { fromMs: rep.turnMs, toMs: Math.min(rep.endMs, rep.turnMs + down * board.beat * SPEED.max), forMs: down * board.beat }];
    // Slowed down, the still start of a rep would look like a frozen picture.
    const late = { ...rep, startMs: rep.startMs + (rep.turnMs - rep.startMs) * 0.2 };
    board.put(lifter.clip, left === 1 ? velocityRep(late, beats * board.beat, { rise: slow.rise, hang: slow.beats === 8 ? 0.25 : 0.2 }) : shown, at, { point: { x: lifter.point.x, y: Math.min(lifter.point.y, 0.5 / zoom) }, zoom, heard: left <= 2 ? 0.8 : 0.3, ...(left === 1 ? { hit: 'push' as const } : {}), reason: left === 1 ? 'The last rep, slowed down' : `Rep ${index + 1}` });
    tops.push(at + (left === 1 ? slow.top : up));
    at += beats;
  }
  // The last rep takes long. A question keeps people there until the number lands.
  const last = at - slow.beats;
  for (const [index, top] of tops.entries()) board.say('count', String(index + 1), top, tops[index + 1] ?? /* The answer to the opening question stays. */ at, { x: -330, y: 160 });
  board.accent(tops.at(-1)!);
  board.say('name', 'ONE MORE?', last + 1, tops.at(-1)!, { x: 0, y: 400, width: 860, height: 260 });
  // A question about the weight says more than one about the number, but only when it could be read.
  const typed = choices.weight?.trim().toUpperCase(), load = typed || choices.suggested?.match(/\+?\d+(?:[.,]\d+)?\s*(?:kg|lbs?)\b/iu)?.[0].toUpperCase(), weighed = typed ? `${typed}.\nHOW MANY?` : choices.suggested && /\d\s*(?:kg|lbs?)\b/iu.test(choices.suggested) ? choices.suggested.toUpperCase() : undefined;
  board.say('hook', choices.hook ?? weighed ?? template.hooks[0]!, 0, tops[0]!);
  // In the place of the opening words, which come next when it starts again.
  board.say('ending', fill(choices.ending ?? (load ? `BEAT {count}\nWITH ${load}?` : template.ending), set.length), at - slow.words, at, { x: 0, y: 400, width: 900, height: 260 });
  // The music holds back until the last number lands. Any sooner and its biggest hit falls on someone who hangs still.
  return board.story(template, at, tops.at(-1)!, sound, bpm, choices.look ?? 'muscle-pop');
}

type Moment = { readonly clip: ClipFacts; readonly look: ReelLook };
const moments = (clips: readonly ClipFacts[]): readonly Moment[] => clips.flatMap(clip => (clip.looks ?? []).map(look => ({ clip, look })));
const around = (clip: ClipFacts, fromMs: number, lengthMs: number): { readonly fromMs: number; readonly toMs: number } => {
  const from = Math.max(0, Math.min(fromMs, clip.durationMs - lengthMs)); return { fromMs: from, toMs: Math.min(clip.durationMs, from + lengthMs) };
};

/** The part around a moment in which the picture changes least, so the camera does not leave what was found there. */
export function settle(clip: ClipFacts, look: ReelLook, lengthMs: number, /** How far into the part the moment itself should come, and how much that matters. */ share0 = 0.45, pull = 0.05): { readonly fromMs: number; readonly toMs: number } {
  const movement = clip.motion?.movement ?? [], rate = clip.motion?.rate ?? 12, at = Math.round(look.timeMs * rate / 1000), usual = around(clip, look.timeMs - lengthMs * 0.45, lengthMs);
  // How sharp the moment itself is. Falling far below that is what people notice.
  const place = Math.round((look.timeMs - (look.sharp?.fromMs ?? 0)) * rate / 1000), own = Math.max(0, ...look.sharp?.values.slice(Math.max(0, place - 2), place + 3) ?? []);
  const soft = (frame: number): number => {
    const index = Math.round(frame - (look.sharp?.fromMs ?? 0) * rate / 1000), value = look.sharp?.values[index], seen = look.sharp?.followed;
    // Where the subject could not be followed it is probably not there.
    return value === undefined ? 0 : 1 - value + (value < own * 0.6 ? 2 : 0) + (seen && seen[1] - seen[0] > 2 && (index < seen[0] || index > seen[1]) ? 1 : 0);
  };
  // Far to one side the subject leaves the picture, however sharp it is there.
  const aside = (frame: number): number => { const spot = look.sharp?.path?.[Math.round(frame - look.sharp.fromMs * rate / 1000)]; return spot ? Math.max(0, Math.abs(spot.x - 0.5) - 0.12) + Math.max(0, Math.abs(spot.y - 0.5) - 0.15) : 0; };
  let best = usual, least = Infinity;
  const { path, followed } = look.sharp ?? {}, first = Math.round((look.sharp?.fromMs ?? 0) * rate / 1000);
  if (path && followed && (followed[1] - followed[0]) * 1000 / rate >= lengthMs) {
    // The subject was followed, so any stretch with it in view will do: sharp, near the middle and calm.
    for (let start = followed[0]; start + lengthMs * rate / 1000 <= followed[1] + 0.5; start += 1) {
      const part = around(clip, (first + start) * 1000 / rate, lengthMs), last = Math.min(path.length - 1, Math.round(start + lengthMs * rate / 1000));
      let cost = Math.abs((part.fromMs + part.toMs) / 2 - look.timeMs) / 1000 * 0.04 * (last - start);
      for (let index = start; index <= last; index += 1) cost += 2 * soft(first + index) + 6 * aside(first + index) + 10 * Math.hypot(path[index]!.x - path[Math.max(0, index - 1)]!.x, path[index]!.y - path[Math.max(0, index - 1)]!.y);
      if (cost < least) { best = part; least = cost; }
    }
    return best;
  }
  if (movement.length === 0) return usual;
  // How much has changed between each picture and the moment itself. A hand that sways comes back, so the usual movement hardly counts.
  const sway = middle(movement), change = movement.map(value => Math.max(value * 0.1, value - sway)), away = new Array<number>(movement.length).fill(0);
  for (let frame = at + 1; frame < movement.length; frame += 1) away[frame] = away[frame - 1]! + change[frame]!;
  for (let frame = Math.min(at, movement.length) - 1; frame >= 0; frame -= 1) away[frame] = (away[frame + 1] ?? 0) + (change[frame + 1] ?? 0);
  const near = away.slice(Math.max(0, Math.floor((look.timeMs - lengthMs) * rate / 1000)), Math.ceil((look.timeMs + lengthMs) * rate / 1000) + 1), farthest = Math.max(1e-6, sway * lengthMs * rate / 2_000, ...near);
  // A moment on the edge of a blur is best shown by what comes right before it.
  const blurred = (look.sharp?.values[place] ?? 1) < own * 0.6;
  for (let share = 0.1; share < (blurred ? 1.3 : 0.95); share += 0.05) {
    const part = around(clip, look.timeMs - lengthMs * share, lengthMs), from = Math.ceil(part.fromMs * rate / 1000), to = Math.floor(part.toMs * rate / 1000);
    // Between equals the usual place wins.
    let cost = Math.abs(share - share0) * pull;
    for (let frame = from; frame <= to; frame += 1) cost += (away[frame] ?? 0) / farthest + 2 * soft(frame) + 6 * aside(frame);
    if (cost < least) { best = part; least = cost; }
  }
  return best;
}

/** Moments that nobody saw yet, best first, each away from the others. */
function moreLooks(board: Board, found: readonly Moment[], order: (moment: Moment) => number): readonly Extra[] {
  const spare: Moment[] = [];
  for (const { clip, look } of found) if (!board.shown(clip, look.timeMs - 700, look.timeMs + 700) && spare.every(other => other.clip !== clip || Math.abs(other.look.timeMs - look.timeMs) >= 1_800)) spare.push({ clip, look });
  return spare.map((moment): Extra => ({ beats: 4, stretchy: true, order: order(moment), put: (from, beats) => {
    const { clip, look } = moment;
    board.show(clip, look, { ...settle(clip, look, beats * board.beat), forMs: beats * board.beat }, from, { hit: 'push', heard: 0.6, reason: `Another moment, for a longer reel: ${look.seen}` });
  } }));
}

/** From this level a clip's own sound is someone laughing, talking or something falling, not a quiet room. */
const HEARD_DB = -26;

function waitForIt(template: ReelTemplate, clips: readonly ClipFacts[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const board = new Board(60_000 / bpm, goalOf(choices, bpm)), all = moments(clips);
  const best = [...all].sort((left, right) => right.look.interest - left.look.interest || right.look.timeMs / right.clip.durationMs - left.look.timeMs / left.clip.durationMs)[0];
  if (!best || best.clip.durationMs < 4_000) return refuse('No clear moment to build up to was found. Choose a clip with a reveal, a reaction or a surprise in it.');
  // What else there is comes first and raises the stakes. After the best moment it would only be a disappointment.
  const others = all.filter((item, _, list) => item.clip !== best.clip && list.filter(other => other.clip === item.clip).every(other => other.look.interest <= item.look.interest))
    .filter((item, index, list) => list.findIndex(other => other.clip === item.clip || other.look.thing !== undefined && other.look.thing === item.look.thing) === index && (!item.look.thing || item.look.thing !== best.look.thing))
    .sort((left, right) => right.look.interest - left.look.interest).slice(0, 2);
  const { clip, look } = best, lead = (look.startsMs ?? look.timeMs) - 200;
  // The best picture has to be in it. When the surprise takes longer to unfold, it goes straight there.
  // It also has to be in view right on the drop, not a moment later.
  const { followed, values = [] } = look.sharp ?? {}, clear = 0.5 * Math.max(0, ...followed ? values.slice(followed[0], followed[1] + 1) : []);
  const arrives = followed ? look.sharp!.fromMs + values.findIndex((value, index) => index >= followed[0] && value >= clear) * 1000 / 12 : 0;
  // The best moment itself has to be in it, also when the sharpest pictures come after it. Only when it is still a blur does the clear view decide alone.
  const place = followed ? Math.round((look.timeMs - look.sharp!.fromMs) * 12 / 1000) : 0, there = followed ? middle(values.slice(Math.max(0, place - 1), place + 2)) >= clear * 0.66 : false;
  const appears = there ? Math.min(arrives, look.timeMs - 600) : arrives, reveal = appears > lead && appears < look.timeMs + 800 ? appears : lead;
  const pay = Math.min(2 * board.beat, clip.durationMs - reveal), from = look.timeMs - reveal > pay - 300 ? Math.max(reveal, Math.min(look.timeMs - pay / 2, clip.durationMs - pay)) : reveal;
  // Half a second after it comes into view the head is still and the camera has found it. Later a hand goes up or the head turns away.
  const slow = 2 * board.beat * STAY, still = arrives && from < look.timeMs - 100 ? Math.min(from + 450, look.timeMs - 100) : 0, fresh = still ? { ...look, timeMs: still + slow / 2 } : look;
  // A glimpse of the reaction first: a face stops people, they see who it is about, and the ending leads back into it. What caused it stays open.
  const teaser = others.length > 0 && still > 0 && clip.width > clip.height * 1.2, opens = teaser ? 1 : 0;
  // The first of the others carries the opening words, so it stays a beat longer.
  const start = others.length ? opens + others.length * 2 + 1 : 0, longest = start ? 8 - start : 6, buildBeats = start && lead / board.beat >= longest ? longest : Math.min(longest, Math.floor(lead / board.beat / 2) * 2), build = buildBeats * board.beat;
  if (buildBeats < 2) return refuse('The best moment is at the very start of its clip, so there is nothing to build up to. Choose a clip that starts earlier.');
  // What causes it makes the best build-up. The seconds right before are often only a camera on its way.
  const cause = clip.looks?.find(other => other !== look && other.timeMs < lead - 300);
  // A longer reel first takes more of what really happened before. Without other clips that is all there is to take.
  const spareMs = cause ? lead - cause.timeMs - build * STAY : lead - build, run = board.goal === undefined ? 0 : Math.max(0, Math.min(Math.floor((board.goal - start - buildBeats - 4) / 2), start ? 4 : Infinity, Math.floor(spareMs / board.beat / 2)) * 2), drop = start + buildBeats + run, runUp = run * board.beat;
  // Pictures that follow each other keep one size, the one in which all of them are whole.
  const spans = [...others.map(other => other.look.span ?? 0.7), (cause ?? look).span ?? 0.7], span = start ? Math.max(...spans) : undefined, even = (seen: ReelLook): ReelLook => span === undefined ? seen : { ...seen, span };
  if (teaser) board.show(clip, fresh, { ...around(clip, still, board.beat * STAY), forMs: board.beat }, 0, { zoom: 1.08, heard: 0.6, reason: 'A glimpse of the reaction, to start with a face' });
  for (const [index, other] of others.entries()) {
    const beats = index ? 2 : 3;
    board.show(other.clip, even(other.look), { ...settle(other.clip, other.look, beats * board.beat * STAY), forMs: beats * board.beat }, index ? opens + 3 : opens, { zoom: 1, hit: 'push', heard: 0.6, reason: other.look.seen });
  }
  const windowed = board.show(clip, even(cause ?? look), { ...(cause ? settle(clip, cause, build * STAY) : { fromMs: lead - build - runUp, toMs: lead }), forMs: cause ? build : build + runUp }, start, { zoom: start ? 1 : 0.85, hit: 'push', heard: 0.9, reason: 'The build-up, with the ending held back' });
  if (cause && run) board.show(clip, even(look), { fromMs: lead - runUp, toMs: lead, forMs: runUp }, start + buildBeats, { zoom: start ? 1 : 0.85, heard: 0.9, reason: 'What happens right before it, with the ending held back' });
  if (start) {
    // Everything else the clips have raises the stakes, the best of it last. Nothing may give the ending away.
    const known = (moment: Moment): boolean => moment.clip === clip ? moment.look.timeMs > lead - build - runUp - 1_500 : look.thing !== undefined && moment.look.thing === look.thing;
    const rest = all.filter(moment => !known(moment)).sort((left, right) => right.look.interest - left.look.interest), rank = (moment: Moment): number => -rest.findIndex(other => other.look === moment.look);
    board.slots.push({ at: start, side: 'between', extras: () => moreLooks(board, rest, rank) });
  }
  // Someone who opened the video gets one unbroken take that slows down. Going back to what was just seen would look like a mistake.
  const eased = 2 * board.beat * 0.7, unbroken = teaser && from + eased + slow <= clip.durationMs;
  if (unbroken) board.show(clip, look, [{ fromMs: from, toMs: from + eased, forMs: 2 * board.beat }, { fromMs: from + eased, toMs: from + eased + slow, forMs: 2 * board.beat }], drop, { zooms: [1.08, 1.2], hit: 'jolt', heard: 1, reason: look.seen });
  else board.show(clip, look, { fromMs: from, toMs: from + pay, forMs: 2 * board.beat }, drop, { zoom: 1.08, hit: 'jolt', heard: 1, reason: look.seen });
  // It ends on the best moment itself, slow and close.
  if (!unbroken) board.show(clip, fresh, { ...(fresh === look ? settle(clip, look, Math.min(slow, clip.durationMs), 0.5, 4) : around(clip, still, slow)), forMs: 2 * board.beat }, drop + 2, { zoom: 1.35, hit: 'jolt', heard: 0.4, reason: 'The same moment closer and in slow motion' });
  board.accent(drop); board.accent(drop + 2);
  // Short on purpose: another look at the same laugh adds nothing, and a video that ends early gets watched twice.
  const at = drop + 4, above = windowed ? ABOVE : undefined, counting = start > 0 && above !== undefined, tease = choices.suggested && !choices.hook ? counting ? drop : start || (buildBeats >= 4 ? buildBeats / 2 : 0) : 0;
  // Over a wide window the words go above it, so they never cover what everyone waits for.
  if (tease) board.say('hook', choices.suggested!.toUpperCase(), 0, tease, above);
  // Words that stand over a long build-up all the time hide it, so they leave and come back.
  if (tease < drop) for (const [from, to] of drop - tease > 12 ? [[tease, tease + 6], [drop - 4, drop]] as const : [[tease, drop]] as const) board.say('hook', choices.hook ?? template.hooks[0]!, from, to, above);
  // Counting up tells people that something is coming, and gives them a number to answer with.
  if (counting) for (const [index, from] of [opens, ...others.length > 1 ? [opens + 3] : [], start].entries()) board.say('number', String(index + 1), from, index === others.length ? drop : index || others.length === 1 ? start : opens + 3, { x: -430, y: -330, width: 180, height: 170 });
  // A question gets its answer. It is the last one: that comes from the same clip as the reaction.
  const answer = counting && cause && !choices.ending && !choices.hook && /^which\b/iu.test(choices.suggested ?? '') ? `NUMBER ${others.length + 1}!` : '';
  if (answer) board.say('hook', answer, drop, at - 2, above);
  // After an answer people want to say theirs.
  board.say(above ? 'hook' : 'ending', choices.ending ?? (answer ? 'WHICH ONE\nGETS YOU?' : template.ending), answer ? at - 2 : at - 4, at, above);
  // A real laugh is worth more than any beat.
  if ((look.soundDb ?? -100) > HEARD_DB) board.hush = { fromMs: board.at(drop + 0.5), toMs: board.at(drop + 2) };
  return board.story(template, at, drop, sound, bpm, choices.look ?? 'vivid');
}

/** What the viewer chooses from: the best moment of each clip, each thing once, in the order the clips were given. */
export function thingsToChoose(template: ReelTemplate, clips: readonly ClipFacts[]): readonly Moment[] {
  const found = clips.flatMap(clip => { const look = (clip.looks ?? []).filter(item => !item.reaction).sort((left, right) => right.interest - left.interest)[0]; return look ? [{ clip, look }] : []; });
  const ranked = [...found].sort((left, right) => right.look.interest - left.look.interest), name = (item: Moment): string | undefined => item.look.thing?.toLowerCase();
  const once = ranked.filter((item, index) => !name(item) || ranked.findIndex(other => name(other) === name(item)) === index);
  // The same thing twice stays when there would be too little to choose from without it.
  const kept = new Set((once.length >= template.minClips ? once : ranked).slice(0, template.maxClips));
  return found.filter(item => kept.has(item));
}

/** A little slower than real, so the picture does not wander off what is to be chosen. */
const STAY = 0.5;

function pickOne(template: ReelTemplate, clips: readonly ClipFacts[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const items = thingsToChoose(template, clips), count = items.length, board = new Board(60_000 / bpm, goalOf(choices, bpm));
  if (count < template.minClips) return refuse(`This template needs at least ${template.minClips} clips to choose from. Only ${count} could be used.`);
  // Everything was in view once already, so two beats are enough to read it.
  const each = 2, vote = count + count * each, verdict = Math.ceil((vote + 3) / 4) * 4, end = verdict + 4;
  /** The same thing in another clip, such as on someone who wears it. */
  const again = ({ clip, look }: Moment): Moment | undefined => look.thing ? clips.flatMap(other => other === clip ? [] : (other.looks ?? []).filter(seen => !seen.reaction).slice(0, 1).map(seen => ({ clip: other, look: seen }))).find(other => other.look.thing?.toLowerCase() === look.thing!.toLowerCase()) : undefined;
  const pull = (item: Moment): number => item.look.interest + (again(item) ? 1.5 : 0), favourite = items.reduce((best, item) => pull(item) > pull(best) ? item : best);
  /** Another moment of the same clip, so its turn does not look like a repeat. */
  const glimpse = ({ clip, look }: Moment): ReelLook => clip.looks?.find(other => !other.reaction && Math.abs(other.timeMs - look.timeMs) > 1_500 && other.interest >= look.interest - 2) ?? look;
  let wide = false;
  // The strongest one stops the scrolling.
  for (const [index, item] of [favourite, ...items.filter(item => item !== favourite)].entries()) { const { clip } = item, look = index ? glimpse(item) : item.look; wide = board.show(clip, look, { ...settle(clip, look, board.beat * STAY), forMs: board.beat }, index, { heard: 0.3, reason: `Opening flash ${index + 1}` }) || wide; }
  board.say('hook', evenLines(fill(choices.hook ?? choices.suggested?.toUpperCase() ?? template.hooks[0]!, count), wide ? 22 : 13), 0, count, wide ? ABOVE_WINDOW : undefined);
  for (const [index, { clip, look }] of items.entries()) {
    const from = count + index * each, windowed = board.show(clip, look, { ...settle(clip, look, each * board.beat * STAY), forMs: each * board.beat }, from, { hit: 'push', heard: 0.6, reason: `Number ${index + 1}: ${look.seen}` });
    board.accent(from);
    board.say('number', String(index + 1), from, from + each, windowed ? look.label ? ABOVE_NUMBER : { x: 0, y: -560 } : { x: -330, y: -430 });
    if (look.label) board.say('label', look.label.toUpperCase(), from, from + each, windowed ? ABOVE_LABEL : undefined);
    // The same thing from more sides, also in other clips that show it.
    const same = moments(clips).filter(item => !item.look.reaction && (item.clip === clip || look.thing !== undefined && item.look.thing?.toLowerCase() === look.thing.toLowerCase())).sort((left, right) => right.look.interest - left.look.interest);
    board.slots.push({ at: from + each, side: 'after', extras: () => moreLooks(board, same, item => (item.clip === clip ? 0 : 1e9) + item.look.timeMs) });
  }
  board.accent(vote);
  // Tiles must share one shape. The one most clips have loses the least.
  const shape = middle(items.map(({ clip }) => clip.width / clip.height)), grid = crowdTiles(count, shape), strips = count <= STRIPS && items.every(({ clip }) => clip.width > clip.height * 1.2), behind = grid.open || strips ? 1 : 0;
  // Whole pictures below each other: a strip across the screen would cut off what people have to choose between. The question stands above all of them, because in between it splits the list.
  // All of it stays inside what the app leaves free, because this is the picture people answer to.
  const gap = 10, words = 120, top = SAFE_TOP - 960, tall = Math.min(450, (SAFE_BOTTOM - top - words - gap * (count - 1)) / count), wideTile = Math.min(720, tall * shape), across = SAFE_RIGHT - wideTile / 2, first = top + (SAFE_BOTTOM - top - count * tall - (count - 1) * gap - words) / 2;
  const beside = (index: number): Tile => ({ x: Math.round((across - wideTile / 2 - 540) / 2 - 10), y: Math.round(first + words + (index + 0.5) * tall + index * gap), width: 540 + across - wideTile / 2 - 30, height: 260 });
  if (behind) board.put(favourite.clip, [{ ...around(favourite.clip, favourite.look.timeMs - board.beat, (verdict - vote) * board.beat * STAY), forMs: (verdict - vote) * board.beat }], vote, { place: { kind: 'backdrop' }, reason: 'A soft copy that fills the frame' });
  for (const [index, tile] of grid.tiles.entries()) {
    const { clip, look } = items[index]!;
    board.put(clip, [{ ...settle(clip, look, (verdict - vote) * board.beat * STAY), forMs: (verdict - vote) * board.beat }], vote, { layer: index + behind, point: look.point ?? MIDDLE, place: strips ? { kind: 'tile', x: across, y: beside(index).y, width: wideTile } : { kind: 'tile', x: tile.x, y: tile.y, width: tile.width }, reason: `Number ${index + 1} beside the others` });
    if (strips) board.say('number', String(index + 1), vote, verdict, beside(index));
    else board.say('tile-number', String(index + 1), vote, verdict, grid.numbers[index]);
  }
  if (grid.free && !strips) board.put(items[0]!.clip, [{ ...around(items[0]!.clip, items[0]!.look.timeMs - 2 * board.beat, (verdict - vote) * board.beat), forMs: (verdict - vote) * board.beat }], vote, { layer: count, dim: true, place: { kind: 'tile', x: grid.free.x, y: grid.free.y, width: grid.free.width }, reason: 'Background for the closing words' });
  board.say('vote', fill(choices.ending ?? template.ending, count), vote, verdict, strips ? { x: -30, y: Math.round(first + words / 2), width: 880, height: 110 } : grid.words);
  // An opinion to argue with brings more answers than a question alone.
  board.accent(verdict);
  // Another take of it, when there is one, so the end shows something new.
  const worn = again(favourite), { point, span } = favourite.look, last: ReelLook = worn?.look ?? { ...(point ? { point } : {}), ...(span ? { span } : {}), ...(favourite.clip.looks?.find(look => !look.reaction && Math.abs(look.timeMs - favourite.look.timeMs) > 1_500) ?? favourite.look) }, taken = worn?.clip ?? favourite.clip;
  // Things make people look, faces make them share. A real laugh is the best answer to the winner.
  const laugh = moments(clips).filter(item => item.look.reaction && item.clip.width > item.clip.height === taken.width > taken.height).sort((left, right) => Number(right.clip === favourite.clip) - Number(left.clip === favourite.clip) || right.look.interest - left.look.interest)[0], shown = laugh ? 2 : 4;
  // It comes just before the answer, and the winner has the last word: that is the thing the video starts with, so it leads back into it.
  const answer = end - shown, above = board.show(taken, last, { ...settle(taken, last, shown * board.beat * STAY), forMs: shown * board.beat }, answer, { zoom: 1.08, hit: 'jolt', heard: 0.6, reason: 'A verdict to argue with' });
  if (laugh) { board.show(laugh.clip, laugh.look, { ...settle(laugh.clip, laugh.look, 2 * board.beat * STAY, 0.5, 4), forMs: 2 * board.beat }, verdict, { zoom: 1.08, hit: 'jolt', heard: 1, reason: 'Someone who cannot keep a straight face about it' }); board.accent(answer); board.hush = { fromMs: board.at(answer - 1), toMs: board.at(answer) }; }
  if (choices.ending !== '') {
    const place = above ? ABOVE_WINDOW : undefined;
    if (laugh) board.say(above ? 'hook' : 'ending', 'AND THE\nWINNER IS...', verdict, answer, place);
    board.say(above ? 'hook' : 'ending', `IT'S ${items.indexOf(favourite) + 1}.\nFIGHT ME.`, answer, end, place);
  }
  return board.story(template, end, count, sound, bpm, choices.look ?? 'vivid');
}

/**
 * Fills a longer day. Every clip gets its best moment before any gets a second one, dull ones only come in when the rest
 * is not enough, and livelier ones stay longer. Nothing stays longer than eight beats or runs into the next moment of its clip.
 */
function fillDay(found: readonly (Moment & { readonly turn: number })[], beats: number, beat: number): readonly { readonly moment: Moment; readonly beats: number }[] {
  const ideal = beats * beat > 40_000 ? 4 : 3, most = 8, order = [...found].sort((left, right) => left.turn - right.turn || right.look.interest - left.look.interest), good = order.filter(item => item.look.interest > 3), pool = good.length * 6 >= beats ? good : [...good, ...order.filter(item => item.look.interest <= 3)];
  const taken: Moment[] = [];
  for (const item of pool) if (taken.length < Math.ceil(beats / ideal) && taken.every(other => other.clip !== item.clip || Math.abs(other.look.timeMs - item.look.timeMs) >= 3 * beat)) taken.push(item);
  // In the order of the clips, and inside a clip as it happened.
  const clips = [...new Set(found.map(item => item.clip))], shown = [...taken].sort((left, right) => clips.indexOf(left.clip) - clips.indexOf(right.clip) || left.look.timeMs - right.look.timeMs);
  const room = shown.map(item => Math.max(1, Math.min(most, Math.floor(item.clip.durationMs / beat), ...shown.filter(other => other !== item && other.clip === item.clip).map(other => Math.floor(Math.abs(other.look.timeMs - item.look.timeMs) / beat))))), lengths = room.map(own => Math.min(2, own)), middling = middle(shown.map(item => item.look.interest));
  for (let left = beats - lengths.reduce((sum, own) => sum + own, 0); left > 0; left -= 1) {
    const weight = (index: number): number => lengths[index]! / (shown[index]!.look.interest > middling ? 1.4 : 1), open = shown.flatMap((_, index) => lengths[index]! < room[index]! ? [index] : []);
    if (open.length === 0) break;
    lengths[open.reduce((least, index) => weight(index) < weight(least) ? index : least)]! += 1;
  }
  return shown.map((moment, index) => ({ moment, beats: lengths[index]! }));
}

function dayInSeconds(template: ReelTemplate, clips: readonly ClipFacts[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const board = new Board(60_000 / bpm), goal = goalOf(choices, bpm), seen = clips.filter(clip => clip.looks?.length), promised = choices.hook && !choices.turn ? undefined : choices.about,
    most = (clip: ClipFacts): number => clip.assetId === promised ? Infinity : Math.max(...clip.looks!.map(look => look.interest)), thing = (clip: ClipFacts): string | undefined => clip.looks![0]!.thing?.toLowerCase();
  // The same view twice looks like a mistake. The better one stays, as long as enough others are left.
  const once = seen.filter((clip, index) => !thing(clip) || !seen.some((other, place) => other !== clip && thing(other) === thing(clip) && (most(other) > most(clip) || most(other) === most(clip) && place < index))), used = (once.length >= Math.max(5, template.minClips) ? once : seen).slice(0, goal === undefined ? template.maxClips : undefined);
  if (used.length < template.minClips) return refuse(`Choose at least ${template.minClips} clips.`);
  const ranked = (clip: ClipFacts): readonly ReelLook[] => [...clip.looks!].sort((left, right) => right.interest - left.interest);
  // What the opening words promise has to be in the picture. Otherwise it is the best moment of the day.
  const strongest = used.map(clip => ({ clip, look: ranked(clip)[0]! })).sort((left, right) => Number(right.clip.assetId === promised) - Number(left.clip.assetId === promised) || right.look.interest - left.look.interest)[0]!;
  const shot = (moment: Moment, at: number, beats: number, reason = moment.look.seen, zoom = 1): void => board.put(moment.clip, [{ ...around(moment.clip, moment.look.timeMs - beats * board.beat * 0.5, beats * board.beat), forMs: beats * board.beat }], at, { point: moment.look.point ?? MIDDLE, zoom, hit: 'push', heard: 0.35, reason });
  // The thing on one line and the joke about it on the next, larger and quicker to read than a line that breaks anywhere.
  const label = ({ look }: Moment, at: number, beats: number): void => { if (look.label) board.say('label', /^.{2,16}: \S/u.test(look.label) ? look.label.toUpperCase().replace(': ', ':\n') : evenLines(look.label.toUpperCase(), 20), at, at + beats, { x: -15, y: -590, width: 900, height: 220 }); };
  // The best second first, then the day from its beginning. Two pieces of one clip look like a mistake, so with enough clips each gets one.
  shot(strongest, 0, 4, `Opens on what it is about: ${strongest.look.seen}`);
  const rounds = used.length >= 5 ? 1 : 3, all: Moment[] = [];
  // The clip that opens and closes the day stays out of the middle, unless there is little else.
  for (const clip of used.filter(item => item !== strongest.clip || used.length < 5)) for (const look of ranked(clip).filter(item => item !== strongest.look).slice(0, rounds).sort((left, right) => left.timeMs - right.timeMs)) all.push({ clip, look });
  // Dull pictures only slow the day down. They go while enough others remain, and the rest pass quickly.
  const byInterest = [...all].sort((left, right) => right.look.interest - left.look.interest), dull = new Set(byInterest.slice(10).concat(byInterest.slice(4).filter(item => item.look.interest <= 3)));
  const list = all.filter(item => !dull.has(item)), lively = new Set(byInterest.slice(0, Math.ceil(list.length / 3)));
  let at = 4;
  const closing = ranked(strongest.clip)[1], longer = goal === undefined || goal - 8 <= list.length * 1.5 ? undefined : fillDay(used.flatMap(clip => ranked(clip).flatMap((look, turn) => look === strongest.look || look === closing ? [] : [{ clip, look, turn: clip === strongest.clip ? turn + 10 : turn }])), Math.round((goal - 8) / 4) * 4, board.beat);
  if (longer) for (const [index, { moment, beats }] of longer.entries()) {
    shot(moment, at, beats);
    // One label for all pictures of a clip that follow each other, and not for longer than it takes to read.
    if (longer[index - 1]?.moment.clip !== moment.clip) { const next = longer.findIndex((item, place) => place > index && item.moment.clip !== moment.clip), own = longer.slice(index, next < 0 ? undefined : next).reduce((sum, item) => sum + item.beats, 0); label(moment, at, Math.min(6, own)); }
    at += beats;
  }
  const lengths = longer ? [] : list.map((moment, index) => lively.has(moment) ? 2 : moment.look.label ? 1.5 : index % 2 ? 1 : 1.5), total = lengths.reduce((sum, beats) => sum + beats, 0);
  // The last picture has to start on a beat.
  if (lengths.length) lengths[lengths.length - 1]! += Math.ceil(total) - total;
  for (const [index, beats] of lengths.entries()) { const moment = list[index]!; shot(moment, at, beats); label(moment, at, beats); at += beats; }
  // The same thing in another clip is a better ending than the same clip again. It has to be what the clip shows, not something behind a passing boat, and that is what its description starts with.
  const shows = (clip: ClipFacts): boolean => { const names = new Set(thing(clip)!.split(/\W+/u).filter(word => word.length > 3)); return ranked(clip)[0]!.seen.toLowerCase().split(/\W+/u).slice(0, 4).some(word => names.has(word)); };
  const again = seen.filter(clip => clip !== strongest.clip && thing(clip) && thing(clip) === thing(strongest.clip) && shows(clip) && !list.some(item => item.clip === clip)).sort((left, right) => most(right) - most(left))[0];
  const last = again ? { clip: again, look: ranked(again)[0]! } : { clip: strongest.clip, look: ranked(strongest.clip)[1] ?? strongest.look };
  shot(last, at, 4, 'Comes back to what it is about, closer. It leads into the first picture', 1.3);
  // The label of the clip that the opening words are about is their answer, also when another clip of it closes the day.
  label(strongest.look.label ? { ...last, look: { ...last.look, label: strongest.look.label } } : last, at, 4);
  board.accent(at);
  at += 4;
  // Words in the middle would hide what they are about, so they go into the sky when that is low in the picture.
  board.say('hook', (choices.hook ?? choices.suggested?.toUpperCase() ?? template.hooks[0]!).replaceAll('{seconds}', String(Math.round(at * board.beat / 1000))), 0, 4, (strongest.look.point?.y ?? 0) > 0.4 ? { x: -15, y: -470, width: 880, height: 460 } : undefined);
  board.say('ending', choices.ending ?? template.ending, at - 4, at);
  return board.story(template, at, 4, sound, bpm, choices.look ?? 'vivid');
}

/** Ten levels of a clip's voices and knocks a second. */
export const VOICE_HOP_MS = 100;
/** This far above what a clip usually sounds like, a voice or a knock is something to hear. */
const TELLING_DB = 7;
/** Between two times a clip's own sound comes up. */
const HEARD_APART_MS = 8_000;
/** How long a clip's own sound is up for: the shout or the knock, and what follows it. */
const TELLING_MS = { before: 250, after: 950 } as const;

/** When, in a stretch of a clip, something is heard over its usual sound: a shout, a laugh, plates. Null where it is one steady wall. */
function telling(clip: ClipFacts, fromMs: number, toMs: number, leastDb = TELLING_DB): { readonly atMs: number; readonly by: number } | null {
  const levels = clip.voice;
  if (!levels?.length) return null;
  const usual = middle(levels);
  let best: { readonly atMs: number; readonly by: number } | null = null;
  // With room around it in the shot, or it would be cut off as it starts.
  for (let index = Math.max(0, Math.ceil((fromMs + TELLING_MS.before) / VOICE_HOP_MS)); index < Math.min(levels.length, Math.floor((toMs - TELLING_MS.after / 2) / VOICE_HOP_MS)); index += 1) {
    const by = levels[index]! - usual;
    if (by >= leastDb && (!best || by > best.by)) best = { atMs: index * VOICE_HOP_MS, by };
  }
  return best;
}

/** How light the person in a clip is, 0 to 1: where the movement is, or else where a moment was found. The window behind someone does not count. */
function subjectLight(clip: ClipFacts): number | null {
  const scene = clip.motion?.scene;
  if (!scene || scene.length !== REP_PROFILE.width * REP_PROFILE.height) return null;
  const focus = clip.motion?.focus, point = clip.looks?.[0]?.point;
  const room = focus ? { x: focus.x, y: focus.y, width: Math.max(0.3, focus.width), height: Math.max(0.4, focus.height) } : { x: point?.x ?? 0.5, y: point?.y ?? 0.5, width: 0.45, height: 0.7 };
  let sum = 0, count = 0;
  for (let row = 0; row < REP_PROFILE.height; row += 1) for (let column = 0; column < REP_PROFILE.width; column += 1) {
    const x = (column + 0.5) / REP_PROFILE.width, y = (row + 0.5) / REP_PROFILE.height;
    if (Math.abs(x - room.x) > room.width / 2 || Math.abs(y - room.y) > room.height / 2) continue;
    sum += scene[row * REP_PROFILE.width + column]!; count += 1;
  }
  return count ? sum / count / 255 : null;
}

/** Clips that follow each other and were filmed from the same place belong to one part of the day. */
function partsOf(clips: readonly ClipFacts[]): readonly number[] {
  let part = 0;
  return clips.map((clip, index) => {
    const before = clips[index - 1];
    if (before && !(before.width > before.height === clip.width > clip.height && sceneLikeness(before.motion?.scene ?? [], clip.motion?.scene ?? []) >= SAME_PLACE)) part += 1;
    return part;
  });
}

/** One turn of a clean cut: a moment, or two clips of the same exercise at once. */
type CleanTurn = { readonly moment: Moment; /** What was said about it when the order was chosen. */ readonly asked?: ArrangedTurn | undefined } & ({ readonly with?: undefined } | { readonly with: { readonly one: Lifter; readonly oneRep: Rep; readonly other: Lifter; readonly otherRep: Rep } });

/** Below this share of how much its video usually moves, nothing happens in a shot: somebody gets ready, waits or has just left. */
const DEAD_SHARE = 0.7;
const usualMovement = new WeakMap<ClipFacts, number>();
/**
 * How much the picture moves in a part of a video, as a share of what is usual for that video. 1 when that was not
 * measured, and for a video that moves about as much from start to end: a view, or one long set.
 */
export function liveliness(clip: ClipFacts, fromMs: number, toMs: number): number {
  const movement = clip.motion?.movement ?? [], rate = clip.motion?.rate ?? 12;
  if (movement.length < rate * 4) return 1;
  let usual = usualMovement.get(clip);
  if (usual === undefined) {
    const sorted = [...movement].sort((left, right) => left - right), at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
    usual = at(0.75) >= at(0.25) * 2 && at(0.5) > 0 ? at(0.5) : 0;
    usualMovement.set(clip, usual);
  }
  const part = movement.slice(Math.max(0, Math.round(fromMs * rate / 1000)), Math.max(1, Math.round(toMs * rate / 1000)));
  return usual === 0 || part.length === 0 ? 1 : part.reduce((sum, value) => sum + value, 0) / part.length / usual;
}

type LivelyPart = { readonly fromMs: number; readonly toMs: number; readonly dead: boolean };
/** The part of a video that shows a moment. Where nothing moves around it, the liveliest part that still has the moment in it, and `dead` when that is no better. */
export function livelyPart(clip: ClipFacts, look: ReelLook, lengthMs: number): LivelyPart {
  const length = Math.min(lengthMs, clip.durationMs), usual = settle(clip, look, length);
  let best = usual, alive = liveliness(clip, usual.fromMs, usual.toMs);
  if (alive >= DEAD_SHARE) return { ...usual, dead: false };
  for (let from = look.timeMs - length + 250; from <= look.timeMs - 250; from += 250) {
    const part = around(clip, from, length), value = liveliness(clip, part.fromMs, part.toMs);
    if (value > alive) { best = part; alive = value; }
  }
  return { ...best, dead: alive < DEAD_SHARE };
}

/** How many beats of a song come nearest to a time that suits a shot. */
const nearestBeats = (beatMs: number, wantedMs: number): number => [2, 4, 8].reduce((best, value) => Math.abs(value * beatMs - wantedMs) < Math.abs(best * beatMs - wantedMs) ? value : best);
/** The usual length of a shot in a calm clean cut. A film is longer than 40 seconds. */
const calmShotMs = (stacked: boolean, film: boolean): number => stacked ? film ? 2_000 : 1_400 : film ? 3_000 : 2_200;
/** How long a short, a usual and a long shot of a calm clean cut stay for a song of this tempo, and two at once. */
export function calmStays(bpm: number, { stacked = false, film = false }: { readonly stacked?: boolean; readonly film?: boolean } = {}): Readonly<Record<ArrangedTurn['stay'] | 'pair', number>> {
  const beatMs = 60_000 / bpm, usual = nearestBeats(beatMs, calmShotMs(stacked, film)), pair = [usual * 2, usual * 1.5].find(value => value * beatMs <= 4_000) ?? usual, short = usual / 2 * beatMs >= 600 ? usual / 2 : usual;
  return { short: short * beatMs, usual: usual * beatMs, long: (stacked ? usual : pair) * beatMs, pair: pair * beatMs };
}

/**
 * The day in the order it was filmed, without a word on screen.
 *
 * It opens on the best moment and then goes through the clips as they were filmed, at their real speed. The cuts are
 * calm until the song lifts and quick after it. Two clips of the same exercise from the same place are shown at once
 * for a moment, with a repetition of each reaching its far end together. A laugh or a look at the camera is kept as a
 * breather. Where a voice or a knock stands out of a clip's sound, that is heard and the music steps back. Every
 * person is about as light as in the other clips, and the picture and the sound fade at the end.
 * A moment in which nothing moves, because somebody is getting ready or waiting, is passed over for one in which something happens.
 * When there are more clips than the length allows, the dullest go first, but every part of the day keeps one.
 */
function cleanCut(template: ReelTemplate, clips: readonly ClipFacts[], choices: TemplateChoices, bpm: number, sound: ReelSoundId): StoryResult {
  const board = new Board(60_000 / bpm), seen = clips.filter(clip => clip.looks?.length);
  if (seen.length < template.minClips) return refuse(`Choose at least ${template.minClips} clips.`);
  const byInterest = (clip: ClipFacts): readonly ReelLook[] => [...clip.looks!].sort((left, right) => right.interest - left.interest);
  // A shot stays long enough to be taken in. Below each other three are in view at once, so each turn can be shorter.
  // Longer than a reel usually is, it is watched more like a film: every shot gets more time.
  const style = choices.style ?? 'calm', film = (choices.seconds ?? 0) > 40;
  // Restless turns about every second. Faces and Composed give every shot time, whatever the length of the reel.
  const calm = style === 'kinetic' ? (choices.stacked ? 900 : 1_100) : style === 'faces' || style === 'composed' ? (choices.stacked ? 2_000 : 3_200) : calmShotMs(choices.stacked === true, film && style !== 'converging'), usual = nearestBeats(board.beat, calm);
  // A long reel with few moments to show turns half as often, instead of ending early.
  const wanted = goalOf(choices, bpm), beats = !choices.arranged && wanted !== undefined && seen.reduce((sum, clip) => sum + clip.looks!.length, 0) * usual < wanted * 0.9 ? usual * 2 : usual;
  // The liveliest moments stay longer, so the reel breathes instead of ticking. Not when three are in view. To a slow song twice as long is too long, and half as long again is enough.
  const long = choices.stacked ? beats : [beats * 2, beats * 1.5].find(value => value * board.beat <= 4_000) ?? beats;
  const goal = wanted, parts = partsOf(seen), part = (clip: ClipFacts): number => parts[seen.indexOf(clip)]!;
  // Half the usual length, for a burst of quick cuts, where that is still long enough to see.
  const short = beats >= 2 && beats / 2 * board.beat >= 600 ? beats / 2 : beats;
  // One shot that is held for much longer than the others: six seconds at most, and less in a short reel.
  const held = [beats * 4, beats * 3, beats * 2, beats * 1.5].find(value => value * board.beat <= Math.min(6_000, Math.max(3_000, (goal ?? 0) * board.beat / 7))) ?? beats;
  // Chapters: how many parts of the day open with a long take, and how many beats of black stand between the parts.
  const takes = Math.max(1, Math.round((goal ?? 0) * board.beat / 15_000)), black = style === 'chapters' && !choices.stacked ? (board.beat >= 450 ? 1 : 2) : 0;
  // The best moment opens the reel and the last clip of the day ends it, however short the reel is.
  const ending = seen.at(-1)!;
  // The ending is what it is.
  const partOf = (clip: ClipFacts, look: ReelLook, lengthMs: number): LivelyPart => { const shown = livelyPart(clip, look, lengthMs); return clip === ending ? { ...settle(clip, look, Math.min(lengthMs, clip.durationMs)), dead: false } : shown; };
  // A moment that was chosen for what is in it has to be in its shot. The calmest part nearby can be the one after somebody has left.
  const chosenPart = (clip: ClipFacts, look: ReelLook, lengthMs: number): LivelyPart => {
    const length = Math.min(lengthMs, clip.durationMs), shown = partOf(clip, look, length), share = (look.timeMs - shown.fromMs) / length;
    return share >= MOMENT_IN_SHOT.from && share <= MOMENT_IN_SHOT.to ? shown : { ...around(clip, look.timeMs - length * 0.6, length), dead: shown.dead };
  };
  /** Where the shots of a chosen order start in their videos. */
  const placed = new Map<CleanTurn, number>();
  const deadOnes = new Map<ReelLook, boolean>(), dead = (clip: ClipFacts, look: ReelLook): boolean => { if (!deadOnes.has(look)) deadOnes.set(look, partOf(clip, look, beats * board.beat).dead); return deadOnes.get(look)!; };
  // The moments of a video, the ones in which something happens first.
  // Two threads only tightens, so a smile comes after everything else there. Faces looks for them first.
  const late = (clip: ClipFacts, look: ReelLook): number => Number(dead(clip, look)) * 4 + (clip === ending ? 0 : style === 'converging' ? Number(look.reaction === true) * 2 : style === 'faces' ? Number(look.reaction !== true) : 0);
  const ranked = (clip: ClipFacts): readonly ReelLook[] => { const all = byInterest(clip); return [0, 1, 2, 3, 4, 5, 6].flatMap(rank => all.filter(look => late(clip, look) === rank)); }, most = (clip: ClipFacts): number => ranked(clip)[0]!.interest;
  const opener = seen.slice(0, -1).reduce((best, clip) => most(clip) > most(best) ? clip : best, seen[0]!);

  // Two clips that follow each other, filmed from the same place, each with repetitions: the same exercise, by two people or in two sets.
  const together = (goal === undefined ? long : Math.max(long, [beats * 2, beats * 1.5].find(value => value * board.beat <= 4_000) ?? beats)), togetherMs = together * board.beat, meet = Math.floor(together / 2) * board.beat;
  const pairs = seen.slice(0, -1).flatMap((clip, index) => {
    const next = seen[index + 1]!;
    if (next === ending || part(clip) !== part(next)) return [];
    const [one, other] = lineUpLifters([clip, next]);
    if (!one || !other || one.clip !== clip || other.clip !== next) return [];
    // The last clean repetition of a set is the hard one.
    // Getting off a machine moves as much as a repetition. With three or more that look alike, the hard one is among those.
    const hard = (lifter: Lifter): Rep | undefined => { const odd = oddOnes(lifter.reps), alike = lifter.reps.filter(rep => (rep.usual ?? 0) >= 0.8); return (alike.length >= 3 ? alike : lifter.reps.filter((_, at) => !odd[at])).at(-1); }, oneRep = hard(one), otherRep = hard(other);
    // Both far ends at the same instant, and enough of both clips around them.
    if (!oneRep || !otherRep || [[clip, oneRep] as const, [next, otherRep] as const].some(([shown, rep]) => rep.turnMs < meet || shown.durationMs - rep.turnMs < togetherMs - meet)) return [];
    return [{ one, oneRep, other, otherRep, interest: most(clip) + most(next) }];
  }).sort((left, right) => right.interest - left.interest);
  const paired: (typeof pairs)[number][] = [];
  for (const pair of pairs) {
    // Two threads meet once, at the end. Faces is about people, not about repetitions.
    if (paired.length >= (goal === undefined || style === 'converging' || style === 'faces' ? 1 : Math.max(1, Math.floor(goal * board.beat / (style === 'chapters' ? 20_000 : 15_000))))) break;
    if (paired.every(other => other.one.clip !== pair.one.clip && other.one.clip !== pair.other.clip && other.other.clip !== pair.one.clip && other.other.clip !== pair.other.clip)) paired.push(pair);
  }
  const inPair = (clip: ClipFacts): boolean => paired.some(pair => pair.one.clip === clip || pair.other.clip === clip);

  // What Chapters spends before any quick cut: the glimpse, the long takes, the first shot of every other part and the black.
  const places = new Set(parts).size, chapters = style === 'chapters' ? Math.max(2, short) + Math.min(takes, places) * (held - short) + Math.max(0, places - takes) * (beats - short) + (places + 1) * black : 0;
  // How many moments fit: the length less the two at once and the longer ending, at about one long shot in three.
  const count = choices.moments ?? Math.max(template.minClips, goal === undefined ? Math.min(seen.length, template.maxClips) - paired.length : Math.round((goal - 2 * beats - paired.length * together - chapters) / (style === 'kinetic' ? beats * 1.1 : style === 'chapters' ? short : style === 'converging' ? (long + beats * 1.5) / 3 : beats + (long - beats) / 3)) + 1);
  // A clip with a light moment is worth more than its best picture says.
  const worth = (clip: ClipFacts): number => most(clip) + (clip.looks!.some(look => look.reaction) ? 2 : 0) - (dead(clip, ranked(clip)[0]!) ? 3 : 0);
  let kept = [...seen];
  while (kept.length > count) {
    const free = kept.filter(clip => clip !== ending && clip !== opener && !inPair(clip));
    if (free.length === 0) break;
    // A part of the day with one clip left keeps it while others have more.
    const spare = free.filter(clip => kept.some(other => other !== clip && part(other) === part(clip))), from = spare.length ? spare : free;
    const dullest = from.reduce((worst, clip) => worth(clip) <= worth(worst) ? clip : worst);
    kept = kept.filter(clip => clip !== dullest);
  }
  const chosen: Moment[] = kept.map(clip => ({ clip, look: ranked(clip)[0]! }));
  // Two moments close together would show the same thing twice.
  const apart = (moment: Moment): boolean => chosen.every(other => other.clip !== moment.clip || Math.abs(other.look.timeMs - moment.look.timeMs) >= beats * board.beat * 1.5);
  // A laugh or a look at the camera is a breather between the work: one for each part of the day, before anything else gets a second moment.
  // How many light moments there is room for. Two threads has none: it only tightens. Faces is made of them.
  const lightest = style === 'converging' ? 0 : Math.max(1, Math.round(count / (style === 'faces' ? 2 : 5)));
  // Seen from far away, a smile on somebody who stands still looks like waiting, so in a light moment something moves as well.
  const easy = kept.flatMap(clip => clip === ending ? [] : clip.looks!.filter(look => look.reaction && !dead(clip, look)).slice(0, 1).map(look => ({ clip, look })));
  for (const moment of easy) {
    if (chosen.filter(other => other.look.reaction).length >= lightest) break;
    if (chosen.some(other => other.look === moment.look)) continue;
    if (apart(moment) && !chosen.some(other => other.look.reaction && part(other.clip) === part(moment.clip)) && chosen.length < count + 1) chosen.push(moment);
  }
  // What stands out of a clip's sound is worth going to: a shout on the last repetition, the bar going back. The moment nearest to it moves there, or it becomes a moment of its own.
  const said = new Map<ReelLook, number>();
  for (const { clip, atMs } of kept.flatMap(clip => { const found = telling(clip, 0, clip.durationMs); return found ? [{ clip, ...found }] : []; }).sort((left, right) => right.by - left.by).slice(0, Math.max(1, Math.round(count * beats * board.beat / 15_000)))) {
    const near = chosen.find(moment => moment.clip === clip && Math.abs(moment.look.timeMs - atMs) < beats * board.beat * 1.5);
    if (near) { said.set(near.look, atMs); continue; }
    const look: ReelLook = { timeMs: atMs, seen: 'Something is heard over the room here', interest: Math.max(0, most(clip) - 2), ...(ranked(clip)[0]!.point ? { point: ranked(clip)[0]!.point! } : {}) };
    chosen.push({ clip, look });
    said.set(look, atMs);
  }
  // With room left, the liveliest clips show a second and a third moment. More than that only when a long reel has few clips to fill it.
  const each = Math.max(3, Math.ceil(count / kept.length) + 1);
  const further = kept.flatMap(clip => ranked(clip).slice(1, each).filter(look => !dead(clip, look)).map(look => ({ clip, look }))).sort((left, right) => right.look.interest - left.look.interest);
  for (const moment of further) {
    if (chosen.length >= count) break;
    if (apart(moment)) chosen.push(moment);
  }
  if (goal !== undefined) {
    // Still short of the length: every other moment that is not dead, also one that is closer to another than usual.
    const close = (moment: Moment): boolean => chosen.every(other => other.clip !== moment.clip || Math.abs(other.look.timeMs - moment.look.timeMs) >= beats * board.beat);
    for (const moment of kept.flatMap(clip => ranked(clip).filter(look => !dead(clip, look)).map(look => ({ clip, look }))).sort((left, right) => right.look.interest - left.look.interest)) {
      if (chosen.length >= count) break;
      if (!chosen.some(other => other.look === moment.look) && close(moment)) chosen.push(moment);
    }
    // What was heard and the light moments came on top of the count, and the reel would run over. The weakest go that are not needed: a second moment of a clip first, then a clip whose part of the day has another.
    while (chosen.length > count) {
      const free = chosen.filter(moment => !said.has(moment.look) && !moment.look.reaction && moment.clip !== ending && !inPair(moment.clip) || chosen.filter(other => other.clip === moment.clip).length > 1 && !said.has(moment.look) && !moment.look.reaction && moment.clip !== ending);
      const second = free.filter(moment => chosen.some(other => other !== moment && other.clip === moment.clip)), shared = free.filter(moment => chosen.some(other => other.clip !== moment.clip && part(other.clip) === part(moment.clip)));
      const from = second.length ? second : shared;
      if (from.length === 0) break;
      const weakest = from.reduce((worst, moment) => moment.look.interest <= worst.look.interest ? moment : worst);
      chosen.splice(chosen.indexOf(weakest), 1);
    }
  }
  const inOrder = [...chosen].sort((left, right) => kept.indexOf(left.clip) - kept.indexOf(right.clip) || left.look.timeMs - right.look.timeMs);
  // The first second decides whether someone stays, so the best moment comes first. Never a moment of the last clip: the ending would be given away, and seen twice. Another version opens on the next best.
  const openings = inOrder.filter(moment => moment.clip !== ending).sort((left, right) => Number(dead(left.clip, left.look)) - Number(dead(right.clip, right.look)) || right.look.interest - left.look.interest), strongest = openings[(choices.turn ?? 0) % Math.max(1, openings.length)] ?? inOrder[0]!;
  const turns: CleanTurn[] = [strongest, ...inOrder.filter(moment => moment !== strongest)].map(moment => ({ moment }));
  // Two at once come right after the second of them was seen alone: one, the other, then both.
  for (const pair of paired) {
    const after = turns.reduce((last, turn, index) => !turn.with && index > 0 && turn.moment.clip === pair.other.clip ? index : last, -1), at = after >= 0 ? after : turns.reduce((last, turn, index) => !turn.with && index > 0 && turn.moment.clip === pair.one.clip ? index : last, 0);
    turns.splice(Math.min(at + 1, turns.length - 1), 0, { moment: { clip: pair.other.clip, look: ranked(pair.other.clip)[0]! }, with: pair });
  }

  // An order chosen for the song takes the place of all of that. What it names and this does not have was checked before it came here.
  const arranged = choices.arranged;
  if (arranged) turns.splice(0, turns.length, ...arranged.turns.map((asked): CleanTurn => {
    const pair = asked.with ? pairs.find(item => item.one.clip.assetId === asked.with && item.other.clip.assetId === asked.assetId) : undefined, clip = seen.find(item => item.assetId === asked.assetId) ?? seen[0]!;
    if (pair) return { moment: { clip: pair.other.clip, look: ranked(pair.other.clip)[0]! }, with: pair, asked };
    return { moment: { clip, look: clip.looks!.reduce((best, look) => Math.abs(look.timeMs - asked.timeMs) < Math.abs(best.timeMs - asked.timeMs) ? look : best) }, asked };
  }));
  if (!arranged && style === 'converging' && turns.length > 4) {
    // Two threads: the first half of the day and the second, a moment of each in turn. What they have in common, two at once, is kept for the end.
    const solo = turns.slice(1, -1).filter(turn => !turn.with), both = turns.slice(1, -1).filter(turn => turn.with), half = kept.length / 2;
    const early = solo.filter(turn => kept.indexOf(turn.moment.clip) < half), late = solo.filter(turn => kept.indexOf(turn.moment.clip) >= half);
    const woven = Array.from({ length: Math.max(early.length, late.length) }, (_, index) => [early[index], late[index]]).flat().flatMap((turn): CleanTurn[] => turn ? [turn] : []);
    turns.splice(1, turns.length - 2, ...woven, ...both);
  }
  // Where the song lifts: on the first two at once, or else on the liveliest moment of the middle. Calm before it, quick after it.
  const middleOnes = turns.map((_, index) => index).filter(index => index >= Math.max(1, Math.ceil(turns.length * 0.3)) && index <= Math.min(turns.length - 2, Math.floor(turns.length * 0.75)));
  const firstPair = turns.findIndex(turn => turn.with), peak = arranged ? Math.min(arranged.hit, turns.length - 1) : firstPair >= 0 ? firstPair : middleOnes.reduce((best, index) => turns[index]!.moment.look.interest > turns[best]!.moment.look.interest ? index : best, middleOnes[0] ?? Math.min(1, turns.length - 1));
  const lengths = turns.map((turn, index) => turn.with ? together : index === turns.length - 1 ? beats * 2 : beats), total = (): number => lengths.reduce((sum, value) => sum + value, 0);
  // Which ones stay long: the opening first, then what comes before the lift by how much there is to see, and after it only when the length asks for more. Without a length a third of them.
  const lively = turns.map((_, index) => index).slice(0, -1).filter(index => !turns[index]!.with && !turns[index]!.moment.look.reaction)
    .sort((left, right) => (left === 0 ? -1 : right === 0 ? 1 : 0) || Number(left > peak) - Number(right > peak) || turns[right]!.moment.look.interest - turns[left]!.moment.look.interest);
  for (const [turn, index] of lively.entries()) {
    if (long === beats || (goal === undefined ? turn >= Math.floor((turns.length - 1) / 3) : total() + long - beats > goal + beats / 2)) break;
    lengths[index] = long;
  }
  const alone = turns.map((_, index) => index).slice(1, -1).filter(index => !turns[index]!.with);
  let slowed = -1;
  if (arranged) {
    for (const [index, turn] of turns.slice(0, -1).entries()) if (!turn.with) lengths[index] = turn.asked?.stay === 'short' ? short : turn.asked?.stay === 'long' ? long : beats;
  } else if (style === 'converging') {
    // Faster and faster: long at first, then as usual, then twice as fast before the two threads meet.
    for (const [order, index] of alone.entries()) lengths[index] = order < alone.length / 3 ? long : order < alone.length * 2 / 3 ? beats : short;
  } else if (style === 'kinetic') {
    // Every shot the same short length, but for one long take in the middle.
    for (const index of alone) lengths[index] = beats;
    const breath = alone.filter(index => middleOnes.includes(index) && !turns[index]!.moment.look.reaction).reduce<number | undefined>((best, index) => best === undefined || turns[index]!.moment.look.interest > turns[best]!.moment.look.interest ? index : best, undefined);
    if (breath !== undefined) lengths[breath] = held;
  } else if (style === 'chapters') {
    // Each part of the day opens on a shot of its own and goes on in a burst. The parts with most to see open on a long take.
    const opens = alone.filter((index, order) => order === 0 || part(turns[index]!.moment.clip) !== part(turns[alone[order - 1]!]!.moment.clip));
    const long2 = new Set([...opens].sort((left, right) => turns[right]!.moment.look.interest - turns[left]!.moment.look.interest).slice(0, takes));
    for (const index of alone) lengths[index] = long2.has(index) ? held : opens.includes(index) ? beats : short;
  }
  if (style === 'kinetic' || style === 'composed') {
    // The best moment after the lift is slowed down to half speed, when it is long enough to take that.
    // Only a clip with enough pictures a second: at half speed one filmed at 25 shows twelve, and stutters.
    slowed = alone.filter(index => index > peak && lengths[index]! * board.beat >= 1_200 && !said.has(turns[index]!.moment.look) && !turns[index]!.moment.look.reaction && (turns[index]!.moment.clip.frameRate ?? 0) >= SLOW_FRAME_RATE).reduce((best, index) => best < 0 || turns[index]!.moment.look.interest > turns[best]!.moment.look.interest ? index : best, -1);
  }
  // The last picture of Composed stays, six seconds at most.
  if (style === 'composed') lengths[turns.length - 1] = Math.max(beats * 2, [beats * 3, beats * 2.5].find(value => value * board.beat <= 6_000) ?? beats * 2);
  // Shown and then shown closer: how much closer, in the styles that do that.
  const closer = style === 'kinetic' ? 1.35 : style === 'composed' ? 1.5 : style === 'faces' ? 1.3 : 0;

  // Everybody about as light as the others: dark against a window comes up, and a very bright clip comes down a little.
  const lights = new Map((arranged ? seen : kept).flatMap(clip => { const light = subjectLight(clip); return light === null ? [] : [[clip, light] as const]; })), usualLight = middle([...lights.values()]);
  const even = (clip: ClipFacts): { readonly lift?: number } => {
    const light = lights.get(clip);
    if (light === undefined || lights.size < 2) return {};
    const lift = Math.round(Math.max(-0.05, Math.min(0.12, (usualLight - light) * 0.5)) * 100) / 100;
    return Math.abs(lift) >= 0.02 ? { lift } : { lift: 0 };
  };

  let at = 0, dropBeat = 0;
  const heard: { readonly atMs: number; readonly by: number; readonly shot: number }[] = [];
  // Black between the parts of Chapters: a beat, or two of a fast song. Not with three below each other, where a picture never goes dark alone.
  if (style === 'chapters') {
    // A glimpse of how it ends, before it starts.
    const glimpse = Math.max(2, short), first = ranked(ending)[0]!, shown = partOf(ending, first, glimpse * board.beat);
    board.put(ending, [{ fromMs: shown.fromMs, toMs: shown.toMs, forMs: glimpse * board.beat }], 0, { point: first.point ?? MIDDLE, heard: 0.35, ...even(ending), reason: 'A glimpse of the ending' });
    at = glimpse;
  }
  if (arranged) {
    const before = lengths.slice(0, turns.length - 1).reduce((sum, value) => sum + value, 0), end = lengths[turns.length - 1]!, forBeats = (index: number): number => index === turns.length - 1 ? end + (4 - (before + end) % 4) % 4 : lengths[index]!;
    for (const clip of new Set(turns.map(turn => turn.moment.clip))) {
      const own = turns.flatMap((turn, index) => !turn.with && turn.moment.clip === clip ? [{ turn, timeMs: turn.moment.look.timeMs, lengthMs: Math.min(forBeats(index) * board.beat, clip.durationMs) }] : []);
      const starts = own.length > 1 ? placeApart(own.map(shot => ({ ...shot, fromMs: chosenPart(clip, shot.turn.moment.look, shot.lengthMs).fromMs })), clip.durationMs) : null;
      starts?.forEach((fromMs, order) => { placed.set(own[order]!.turn, fromMs); });
    }
  }
  for (const [index, turn] of turns.entries()) {
    if (black && !turn.with && (index === 0 || index < turns.length - 1 && part(turn.moment.clip) !== part(turns[index - 1]!.moment.clip))) at += black;
    // The reel ends on a whole bar.
    const last = index === turns.length - 1, own = lengths[index]! + (last ? (4 - (at + lengths[index]!) % 4) % 4 : 0), length = own * board.beat, { clip, look } = turn.moment;
    if (index === peak) dropBeat = at;
    if (index > 0 && part(clip) !== part(turns[index - 1]!.moment.clip)) board.accent(at);
    if (turn.with) {
      // Both repetitions reach their far end on the same beat, in the middle of the shot.
      for (const [row, lifter, rep] of [[1, turn.with.one, turn.with.oneRep], [2, turn.with.other, turn.with.otherRep]] as const) {
        board.put(lifter.clip, [{ ...around(lifter.clip, rep.turnMs - meet, length), forMs: length }], at, { layer: row - 1, place: { kind: 'row', row, rows: 2 }, point: lifter.point, together: true, heard: 0.35, ...even(lifter.clip), reason: turn.asked && row === 1 ? turn.asked.why : row === 1 ? 'Two at once, with a repetition of each reaching its far end together' : 'The other of the two' });
      }
      board.accent(at + Math.floor(together / 2));
    } else {
      // What is to be heard comes a third into the shot, so it is neither cut off nor over before anyone listens.
      // Slowed down, half as much of the video fills the same time.
      const slow = index === slowed, piece = placed.has(turn) ? around(clip, placed.get(turn)!, Math.min(length, clip.durationMs)) : said.has(look) ? around(clip, said.get(look)! - Math.max(TELLING_MS.before, length * 0.35), Math.min(length, clip.durationMs)) : (turn.asked ? chosenPart : partOf)(clip, look, slow ? length / 2 : length), loud = slow ? null : telling(clip, piece.fromMs, piece.toMs);
      if (loud) heard.push({ ...loud, atMs: loud.atMs - piece.fromMs, shot: board.shots.length });
      // Shown and then shown closer, on a beat: the same moment goes on, only nearer. Not what is heard, which would be cut in two.
      const nearer = closer > 0 && !slow && !loud && (!look.reaction || style === 'faces') && index > 0 && !last && own >= 2 && length >= 1_000 && !(style === 'kinetic' && own === held && held > beats), firstMs = Math.floor(own / 2) * board.beat, cutMs = piece.fromMs + (piece.toMs - piece.fromMs) * firstMs / length;
      // The long take of a chapter is heard as it was, with the music behind it.
      const take = style === 'chapters' && !loud && own === held && held > beats && (clip.voice?.length ?? 0) > 0;
      board.put(clip, nearer ? [{ fromMs: piece.fromMs, toMs: cutMs, forMs: firstMs }, { fromMs: cutMs, toMs: piece.toMs, forMs: length - firstMs }] : [{ fromMs: piece.fromMs, toMs: piece.toMs, forMs: length }], at, { point: look.point ?? MIDDLE, heard: 0.35, ...even(clip), ...(nearer ? { zooms: [1, closer] } : {}), ...(style === 'faces' && !last ? { hit: 'push' as const } : {}), ...(take ? { speaks: { fromMs: 0, toMs: length, level: 0.6 } } : {}), reason: turn.asked ? turn.asked.why : slow ? `Slowed down: ${look.seen}` : index === 0 && inOrder[0] !== strongest ? `Opens on the best moment: ${look.seen}` : look.reaction && look.seen !== 'A light moment' ? `A light moment: ${look.seen}` : look.seen });
    }
    at += own;
  }
  // A clip's own sound comes up where a voice or a knock stands out of it, and the music steps back for that. Rarely, so it stays an event.
  const most2 = Math.max(1, Math.round(at * board.beat / 15_000));
  const up: number[] = [];
  for (const loud of [...heard].sort((left, right) => right.by - left.by)) {
    const shot = board.shots[loud.shot]!, room = shot.endMs - shot.startMs, when = shot.startMs + loud.atMs;
    // Two of them close together are one long interruption.
    if (up.length >= most2 || up.some(other => Math.abs(other - when) < HEARD_APART_MS)) continue;
    up.push(when);
    board.shots[loud.shot] = { ...shot, speaks: { fromMs: Math.max(0, loud.atMs - TELLING_MS.before), toMs: Math.min(room, loud.atMs + TELLING_MS.after) } };
  }
  const way = REEL_STYLES.find(item => item.id === style)!;
  const made = board.story(template, at, Math.min(dropBeat || beats, at), sound, bpm, choices.look ?? way.look);
  if (!made.success) return made;
  const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
  const spoken = made.story.shots.filter(shot => shot.speaks), shown = made.story.shots.filter(shot => shot.together && shot.place.kind === 'row' && shot.place.row === 1);
  // Two threads and Chapters stop on a cut. Composed fades for longer.
  const fadeMs = style === 'converging' || style === 'chapters' ? 0 : Math.round(style === 'composed' ? Math.min(1_200, 3 * board.beat) : Math.min(900, 2 * board.beat));
  const result: StoryResult & { readonly success: true } = { success: true, story: { ...made.story, ...(fadeMs ? { fadeMs } : {}), warnings: [...made.story.warnings,
    ...(style === 'calm' ? [] : [`Cut the "${way.label}" way. ${way.hint}`]),
    ...((style === 'kinetic' || style === 'composed') && slowed < 0 && seen.every(clip => (clip.frameRate ?? 0) < SLOW_FRAME_RATE) ? [`Nothing is slowed down: ${seen.some(clip => clip.frameRate) ? `your clips have ${Math.round(Math.max(...seen.map(clip => clip.frameRate ?? 0)))} pictures a second, and at half speed they would stutter` : 'how many pictures a second your clips have is not known'}. Film at 50 or more for slow motion.`] : []),
    ...(shown.length ? [`Two clips of the same exercise are shown at once at ${shown.map(shot => clock(shot.startMs)).join(' and ')}, with a repetition of each lined up.`] : []),
    ...(spoken.length ? [`${HEARD_NOTE} ${spoken.map(shot => clock(shot.startMs + shot.speaks!.fromMs)).join(' and ')}, where a voice or a knock stands out, and the music steps back for it.`] : [])] } };
  if (goal === undefined || choices.moments !== undefined || arranged) return result;
  // The count of moments is an estimate, and every style spends its time differently. When the reel comes out more than a shot off, the same reel is planned with one moment more or fewer until it fits best.
  const wantedMs = goal * board.beat, off = (story: Storyboard): number => Math.abs(story.durationMs - wantedMs), step = result.story.durationMs > wantedMs ? -1 : 1;
  let best = result;
  for (let moments = count + step, tries = 0; off(best.story) > beats * board.beat && moments >= template.minClips && tries < 16; moments += step, tries += 1) {
    const other = cleanCut(template, clips, { ...choices, moments }, bpm, sound);
    if (!other.success) break;
    if (off(other.story) < off(best.story)) best = other;
    // Past the length on the other side: nothing nearer will come.
    if ((other.story.durationMs > wantedMs ? -1 : 1) !== step) break;
  }
  return best;
}

const turned = <Item>(list: readonly Item[], by: number): readonly Item[] => list.map((_, index) => list[(index + by) % list.length]!);
/** The beat for another version. */
export const turnedSound = (sound: ReelSoundId, turn: number): ReelSoundId => REEL_SOUNDS[(REEL_SOUNDS.findIndex(item => item.id === sound) + turn) % REEL_SOUNDS.length]!.id;

/** Another version of the same clips and choices: other opening words, and someone or something else first. Whatever the user chose stays. */
function anotherTake(template: ReelTemplate, clips: readonly ClipFacts[], choices: TemplateChoices): readonly [ReelTemplate, readonly ClipFacts[], TemplateChoices] {
  const turn = choices.turn ?? 0;
  if (!turn) return [template, clips, choices];
  if (template.id === 'day-in-seconds') {
    // The clip that the words name has to be in view with them. Words that name none would promise something else, so they go.
    const names = (text: string): readonly string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3), wanted = names(choices.suggested ?? '');
    const seen = clips.filter(clip => clip.looks?.length), named = seen.find(clip => clip.looks!.some(look => names(`${look.thing ?? ''} ${look.seen}`).some(word => wanted.includes(word))));
    const most = (clip: ClipFacts): number => Math.max(...clip.looks!.map(look => look.interest)), next = turned([...seen].sort((left, right) => most(right) - most(left)), turn)[0];
    return [template, clips, { ...choices, about: (choices.hook ? next : named ?? next)?.assetId, suggested: named ? choices.suggested : undefined }];
  }
  const ordered = template.id === 'who-did-it-best' || template.id === 'rep-relay' || template.id === 'pick-one';
  return [{ ...template, hooks: turned(template.hooks, turn) }, ordered ? turned(clips, turn) : clips, choices];
}

export function planReelTemplate(id: string, given: readonly ClipFacts[], wanted: TemplateChoices = {}): StoryResult {
  const usual = reelTemplate(id);
  if (!usual) return refuse(`Choose a template: ${REEL_TEMPLATES.map(item => item.id).join(', ')}.`);
  const [template, clips, choices] = anotherTake(usual, given, wanted);
  const sound = choices.sound ?? template.sound, bpm = choices.bpm ?? REEL_SOUNDS.find(item => item.id === sound)?.bpm ?? 120;
  if (template.finds === 'moments') return (template.id === 'wait-for-it' ? waitForIt : template.id === 'pick-one' ? pickOne : template.id === 'clean-cut' ? cleanCut : dayInSeconds)(template, clips, choices, bpm, sound);
  const withReps = clips.filter(clip => clip.motion?.reps.length);
  if (withReps.length === 0) return refuse('No repeated movement was found in these clips. Choose clips where someone does an exercise in front of a camera that stays still.');
  if (template.id === 'count-the-reps') return countTheReps(template, lineUpLifters(withReps), choices, bpm, sound);
  // Who someone is does not depend on where the camera stood.
  const together = template.id === 'which-one-are-you' || template.id === 'first-rep-last-rep' || choices.picked && withReps.length <= template.maxClips ? withReps : sameCamera(withReps), result = (template.id === 'rep-relay' ? repRelay : template.id === 'which-one-are-you' ? whichOneAreYou : template.id === 'first-rep-last-rep' ? firstRepLastRep : whoDidItBest)(template, lineUpLifters(together), choices, bpm, sound);
  if (!result.success) return result;
  const shown = new Set(result.story.shots.map(shot => shot.assetId)), left = clips.filter(clip => !shown.has(clip.assetId)).length;
  return left === 0 ? result : { success: true, story: { ...result.story, warnings: [...result.story.warnings, `${left} of the chosen clips ${left === 1 ? 'was' : 'were'} left out: ${template.id === 'pick-one' ? 'another clip shows the same thing better' : 'a different exercise, the same person again, or no clear repetition'}.`] } };
}
