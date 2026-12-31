import { isPlainRecord } from '../../../shared/timelineValidationPrimitives';
import type { FootageModel } from '../../../main/footageIndex';
import type { ContactSheet } from '../../../main/videoFrameAnalysis';
import { isReelApproach, REEL_APPROACHES, reelApproach, type ReelApproachId } from '../shared/reelApproaches';
import { directReel, HEARD, mendReel, HOLDS, JOINS, LAYOUTS, PUSHES, freeSeconds, type DirectedClip, type DirectedReel, type DirectionFacts, type DirectionProblem, type Heard, type Join, type LayoutId, type WantedReel } from '../shared/reelDirection';
import { freshSignatures, REEL_SIGNATURES, isReelSignature, type ReelSignatureId } from '../shared/reelSignatures';
import { describeSounds } from '../shared/clipSounds';
import { describeSong } from '../shared/songMap';
import { ask, DATA, kept, line, list, object, picture, text, whole } from './askModel';
import { forStep } from './tokenLedger';
import type { ReelTokenStep } from '../shared/reelTokens';
import type { FootageLog } from './footageLog';

export type DirectInput = DirectionFacts & {
  readonly log: FootageLog; readonly model: FootageModel; readonly signal: AbortSignal; readonly directory: string;
  readonly wish: string; readonly songName: string;
  /** The approaches of the versions that were made before from the same clips. */
  readonly made: readonly ReelApproachId[];
  /** The bold ideas of the reels that were saved last. This one gets another. */
  readonly recent: readonly ReelSignatureId[];
  /** How they were told. Another way is better when the clips are just as good for it. */
  readonly lately: readonly ReelApproachId[];
  /** Whether a reel can be built and saved, or what is in the way. */
  readonly builds: (reel: DirectedReel) => string | null;
  /** Five moments of every shot as the export would draw them, a row for each shot, or null when they cannot be drawn. */
  readonly draft: (reel: DirectedReel) => Promise<readonly ContactSheet[] | null>;
  readonly onProgress?: (fraction: number) => void;
};
export type Directed = { readonly reel: DirectedReel; readonly caption: string; readonly hashtags: readonly string[]; readonly why: string };

const VERSION = 9, ATTEMPTS = 4, REVISIONS = 2, THINK_MS = 290_000;

const CRAFT = `You are a film editor with taste, and you direct a short reel from somebody's own clips. It has no words on screen and no narrator: pictures, the order of pictures, and sound carry it. A stranger should want to stay, and the people in it should be moved to see themselves like this. The spirit is warm, alive and honest. Never bait, never mock anybody.

What every good edit has in common, whatever it is about:
1. One idea. Say in one sentence what this reel is about, beyond a list of what happened. Every shot serves it, and a good shot that does not is left out.
2. The first two seconds are a promise. Begin with a picture that is striking or a person who is about to do something, already in movement. It has to be understood in half a second by somebody who knows nobody in it: a full laugh, a splash, a jump, something odd. A person who is half hidden, a small smirk, a soft or dark picture, or two things that have nothing to do with each other do not hold anybody. Never begin with equipment, waiting, or a shot that only explains. The second shot carries on what the first one began.
3. It goes somewhere. Calm, growing, one high point, letting go. The high point is prepared: what comes just before it is quieter or closer. After it, show what it did to people.
4. Real before perfect. A true laugh, a look between two people, an effort that shows in the face are worth more than a clean but empty picture.
5. Finish what you begin. Start a shot just before the action starts and leave it after the action has landed and somebody has reacted. A cut before the landing, the smile or the splash is the most common mistake. So is a shot that waits: two seconds before anything happens are too many, except when the waiting is the point.
6. Contrast. Neighbouring shots differ clearly in one thing, such as size, place, speed or number of people, while something carries over: a direction, a colour, a shape, a person. A face after a wide view, stillness after movement. When everything changes it feels random. When nothing changes it feels like a mistake.
7. Rhythm has breath. Most shots have a length at which one can take them in. A few are quicker where energy rises. One or two stay much longer, because they deserve it. Equal lengths in a row are what a machine does.
8. The viewer's eye. A close and simple picture is read quickly and can be short. A wide or full one needs longer. Faces need at least a second and a half.
9. One signature. A clean edit is respected, and one bold idea in it is remembered. Give the reel one of those listed further down, the one for which these clips have the best material. Plan it before the shot list and give it its best place, which is not always the moment before the high point. Everything else stays plain, so that it stands out.
10. Restraint in everything else. A plain cut is the best change nearly always. Anything more marks a new chapter and is worth noticing because it is rare. No effect is used to rescue a weak shot. The colours stay as they were filmed.
11. Clean pictures. A person's head is never cut off by the edge of the picture, not even for a moment while the camera moves, unless the shot is about hands or a detail. No picture is blurred, blocked or empty while it waits.
12. People matter equally unless the person says otherwise. Whoever is a main person gets about the same time, and everybody gets a moment in which they look good.
13. The ending completes something, and most reels fail here. Best is something that happens between people and is finished: they meet, clap hands, embrace, answer each other, laugh together. A last gesture to the camera, or somebody walking away to the end of their way, works too. A face that only looks, somebody who is still turning round, one more action like those before, or a view with nobody in it feels as if the reel had simply stopped. Let its own sound be heard under the song. It stays longer than you think. Find the ending before you plan the middle.
14. People carry it. A view, a road or a building is a breath between two pictures of people, short and never two in a row. What moves with force, such as a car in a river or a wave, counts as somebody.
15. Variety without tricks. Use different clips, sizes and places. Do not show the same kind of picture three times, and never use a clip only because it is there.
16. A camera that rests. A picture that shakes tires the eye, however good the moment is. Prefer the steady ones, and never open, peak or end on a shaking one unless the shaking belongs to the action.
17. What people say to each other is worth more than the music. When a clip has real talk in it, with answers, teasing and laughter, let one or two such passages be heard whole, next to each other, while the song is almost gone. The music is there to hold the pictures together, not to cover the people.`;

const LANGUAGE = (wide: boolean): string => `How you say what you want:
- pictures: which moments, by their id, each with fromSeconds, the time in its clip at which the shot starts. Choose it so that the key instant of the moment falls well inside the shot, at a third or two thirds rather than at the edge. closer: true cuts into the picture so that the subject is larger, up to twice as large when somebody is small in it. Use it for faces and feeling, for people who are far away, or to make the same clip look different a second time.
- layout: ${Object.entries(LAYOUTS).map(([id, layout]) => `${id} (${layout[wide ? 'wide' : 'tall'].length}: ${layout.says})`).join(', ')}. The reel is ${wide ? 'wide, 16:9. Upright clips fill it badly on their own, so show two or three of them side by side, or choose one in which the subject is small enough to survive a wide cut' : 'upright, 9:16. A wide clip on its own loses two thirds of its width, so choose ones in which the subject is narrow, or stack two or three of them'}. Several pictures at once must show things that belong together and be readable in their small place.
- beats: how long the shot lasts, in beats of the song. It starts and ends on a beat by itself. Think in 2, 4, 6, 8, 12 beats, and use the uneven ones where a moment needs it.
- join: how the shot comes in. cut nearly always. dissolve for time that passes or two calm pictures that melt together, defocus for a dreamy change of place, a slide when the movement in both pictures goes that way. For a layout with several pictures, anything but cut lets the pictures glide in one after the other.
- push: closer moves in very slowly over the whole shot. It suits a still picture with a face or a view, once or twice in a reel. Otherwise none.
- slow: half speed. Only where the list says a clip allows it, once or twice, for one beautiful instant.
- hold: stop lets the picture stand still for about a second at its key instant, on the beat, and then go on. It presents somebody: a face or a whole person at their best instant, sharp and well lit, with some room beside them. Once for each main person, or once in the reel. Never on an awkward face or in the middle of a hard effort. The shot needs a second before the key instant and half a second after the stop, and beats includes the stop. Otherwise none.
- hear: the clip's own sound. off is silence under the song. under lets it live quietly under the song, which makes pictures feel real: use it often where there is sound that belongs to the picture. over brings it up and the song steps back, for a laugh or a shout. talk is for people who say something worth hearing: the song goes on so quietly that it is only felt, and every word is clear. Use it for one to three shots, side by side and not spread over the reel, each from just before somebody begins until they have finished or somebody has laughed, even when that takes 10 to 16 beats. Where the list says talk, under would be only a mumble, so decide: talk when it matters, off when it does not. Where the list says music, the clip has music of its own: with the song that would be two songs at once, so it is off, or alone when what happens there has to be heard. alone stops the song for this shot, so that only the real sound is left, and the song comes back with the next shot. That is the strongest thing you can do with sound: use it once at most, for 5 to 9 beats, just before or on the high point, and only where the list says that something is heard. The last shot is best with its own sound under the song.
- why: in a few words, what this shot does for the reel and how it follows from the last one.`;

const pace = (approach: { readonly usual: readonly [number, number]; readonly shortest: number }, beatMs: number): string => `Most shots stay ${approach.usual[0]} to ${approach.usual[1]} seconds, which is ${Math.round(approach.usual[0] * 1000 / beatMs)} to ${Math.round(approach.usual[1] * 1000 / beatMs)} beats of this song. None is shorter than ${approach.shortest} seconds.`;

/** When something can be heard in a clip that stands out of the rest of it: a voice, a laugh, a knock. */
function heardIn(voice: readonly number[] | undefined, fromMs: number, toMs: number): string {
  if (!voice?.length) return '';
  const sorted = [...voice].sort((left, right) => left - right), usual = sorted[Math.floor(sorted.length * 0.4)]!, part = voice.slice(Math.floor(fromMs / 100), Math.ceil(toMs / 100)), loudest = Math.max(...part), at = part.indexOf(loudest);
  return loudest - usual >= 9 ? `, something is heard clearly at ${((fromMs + at * 100) / 1000).toFixed(1)} s` : '';
}

const heardSounds = (sounds: DirectedClip['sounds'], fromMs: number, toMs: number): string => { const says = describeSounds(sounds, fromMs, toMs); return says && `, ${says}`; };

function describeMoments(facts: DirectionFacts): string {
  const clips = new Map(facts.clips.map(clip => [clip.assetId, clip])), lines: string[] = [];
  let last = '';
  for (const moment of facts.moments) {
    const clip = clips.get(moment.assetId)!;
    if (clip.assetId !== last) lines.push(`Clip ${moment.clip}, ${clip.height > clip.width ? 'upright' : 'wide'}, ${Math.round(clip.durationMs / 1000)} s${(clip.frameRate ?? 0) >= 48 ? ', allows slow' : ''}:`);
    last = clip.assetId;
    lines.push(`  ${moment.id} | ${(moment.fromMs / 1000).toFixed(1)}-${(moment.toMs / 1000).toFixed(1)} s, key ${(moment.keyMs / 1000).toFixed(1)}${heardSounds(clip.sounds, moment.fromMs, moment.toMs)}${heardIn(clip.voice, moment.fromMs, moment.toMs)} | ${moment.size}, ${moment.role} | ${JSON.stringify(moment.does)} | ${moment.people.join(', ') || 'nobody'} | energy ${moment.energy}, beauty ${moment.beauty}, feeling ${moment.feeling} | camera ${moment.camera}${moment.moves === 'none' ? '' : `, moves ${moment.moves}`} | takes ${Math.round((moment.box.right - moment.box.left) * 100)}% of the width and ${Math.round((moment.box.bottom - moment.box.top) * 100)}% of the height${moment.flaw ? ` | flaw: ${moment.flaw}` : ''}${moment.badMs?.length ? ` | not usable at ${moment.badMs.map(at => (at / 1000).toFixed(1)).join(', ')} s` : ''}`);
  }
  return lines.join('\n');
}

function wantedFrom(value: unknown): WantedReel | null {
  if (!isPlainRecord(value) || !isReelApproach(value.approach) || typeof value.songFrom !== 'string' || !Number.isFinite(value.peakShot) || !Array.isArray(value.shots)) return null;
  const shots = value.shots.flatMap((shot: unknown) => {
    if (!isPlainRecord(shot) || !Array.isArray(shot.pictures) || !Object.hasOwn(LAYOUTS, String(shot.layout)) || typeof shot.beats !== 'number') return [];
    const pictures = shot.pictures.flatMap((item: unknown) => isPlainRecord(item) && typeof item.moment === 'string' && typeof item.fromSeconds === 'number' ? [{ moment: item.moment, fromSeconds: item.fromSeconds, closer: item.closer === true }] : []);
    return [{ pictures, layout: shot.layout as LayoutId, beats: shot.beats, join: JOINS.includes(shot.join as Join) ? shot.join as Join : 'cut' as const, push: shot.push === 'closer' ? 'closer' as const : 'none' as const, slow: shot.slow === true, hold: shot.hold === 'stop' ? 'stop' as const : 'none' as const, hear: HEARD.includes(shot.hear as Heard) ? shot.hear as Heard : 'off' as const, why: line(shot.why, 200) }];
  });
  return shots.length === value.shots.length ? { approach: value.approach, ...(isReelSignature(value.signature) ? { signature: value.signature } : {}), idea: line(value.idea, 300), songFrom: value.songFrom, peakShot: Math.round(value.peakShot as number), shots } : null;
}

type Answer = Record<string, unknown>;
type Built = { readonly answer: Answer; readonly wanted: WantedReel; readonly reel: DirectedReel; readonly problems: readonly DirectionProblem[] };
const told = (problems: readonly DirectionProblem[]): string => problems.map(problem => `- ${problem.must ? 'Has to change: ' : ''}${problem.text}`).join('\n');

/**
 * Directs a reel from what was seen in the clips.
 *
 * It is asked for in the order in which an editor works: what is this footage about, how could it be told, and only then
 * which shot follows which. What comes back is built on the beats of the song and checked. Then the director sees the
 * draft as the export would draw it and improves it, because an edit that reads well does not always look well.
 */
export async function direct(input: DirectInput): Promise<Directed> {
  const { log, model, signal, directory, wish, song, wide, seconds, onProgress } = input, beatMs = 60_000 / song.bpm, free = freeSeconds(input.moments);
  // Another version is another way to tell it, not the same one again.
  const open = REEL_APPROACHES.filter(item => !input.made.includes(item.id)), offered = input.approach ? [reelApproach(input.approach)!] : open.length ? open : REEL_APPROACHES;
  const signatures = freshSignatures(input.recent), rested = REEL_SIGNATURES.filter(item => !signatures.includes(item));
  const often = [...new Set(input.lately)].filter(id => offered.some(item => item.id === id));
  const system = `${CRAFT}\n\n${LANGUAGE(wide)}\n\n${DATA}`;
  const request = `${wish ? `What the person asks for: "${wish}". This counts more than anything below.\n\n` : ''}What the clips are: ${log.about}\nThe people: ${log.people.join('; ') || 'nobody in particular'}.

${offered.length === 1 ? `Tell it this way: ${offered[0]!.name} (${offered[0]!.id}). ${offered[0]!.recipe} ${pace(offered[0]!, beatMs)}` : `Ways to tell it. Choose the one for which these clips have everything it needs, and that brings out the best in them:\n${offered.map(item => `${item.id}: ${item.name}. It needs: ${item.needs} How: ${item.recipe} ${pace(item, beatMs)} At most ${item.softJoins} changes that are more than a cut, and several pictures at once ${item.panels} times at most.`).join('\n')}${often.length ? `\nThe last reels of this person were told as ${often.join(' and ')}. When the clips have what another way needs, take that one: it is a surprise, and a reel that is told like the last one is not.` : ''}`}${input.approach && input.made.length || !input.approach && input.made.length ? `\n${input.made.length} other version${input.made.length === 1 ? ' was' : 's were'} made from these clips before. Make this one clearly different: another opening, another high point, another idea.` : ''}

${song.kind === 'song' ? `The song: ${JSON.stringify(line(input.songName, 160))}, ${Math.round(song.bpm)} beats a minute, so 4 beats are ${(beatMs * 4 / 1000).toFixed(1)} s. The reel can start at these places in it (songFrom). The beginning of the song or a place soon after it feels most natural.\n${describeSong(song)}\nPut the high point where the song gets louder. Its key instant should fall exactly there: the beats of all shots before it, and the beats from its start to its key instant, together have to add up to one of the numbers given for the place you start from. Calm pictures belong on quiet parts. The high point feels right at about two thirds of the reel, so choose songFrom and the rise with that in mind.` : song.kind === 'beat' ? `The music is a simple beat of ${Math.round(song.bpm)} a minute that is made to fit: it builds up and gets loud where your high point has its key instant. songFrom is S1. 4 beats are ${(beatMs * 4 / 1000).toFixed(1)} s.` : `There is no music. The clips are heard as they are, so hear is over for every shot in which something is heard, and under for the others. Talk has to be finished before a cut. songFrom is S1. For the lengths, 4 beats are ${(beatMs * 4 / 1000).toFixed(1)} s.`}

The reel lasts ${seconds === undefined ? `as long as the clips are good for, between ${free.least + 2} and ${free.most - (free.most > 40 ? 5 : 1)} seconds (${Math.round((free.least + 2) * 1000 / beatMs)} to ${Math.round((free.most - (free.most > 40 ? 5 : 1)) * 1000 / beatMs)} beats). Rather shorter and strong than longer and thin` : `about ${seconds} seconds, which is ${Math.round(seconds * 1000 / beatMs)} beats altogether`}.${input.mute ? ' The clips are not to be heard: hear is off everywhere.' : ''}

The signature (signature) is one of these:
${signatures.map(item => `${item.id}: ${item.says}`).join('\n')}${wish && rested.length ? `\nThe last reels of this person had these, so leave them out. Only when their own words ask for exactly that, choose it: ${rested.map(item => `${item.id} (${item.says.split('. ')[0]})`).join('; ')}.` : ''}

The moments:
${describeMoments(input)}`;
  const ids = input.moments.map(moment => moment.id), enumOf = (values: readonly string[]): Record<string, unknown> => ({ type: 'string', enum: values });
  const shot = object({ pictures: list(object({ moment: enumOf(ids), fromSeconds: { type: 'number' }, closer: { type: 'boolean' } })), layout: enumOf(Object.keys(LAYOUTS)), beats: { type: 'integer', minimum: 1, maximum: 40 }, join: enumOf(JOINS), push: enumOf(PUSHES), slow: { type: 'boolean' }, hold: enumOf(HOLDS), hear: enumOf(HEARD), why: text });
  const reelShape = { approach: enumOf(offered.map(item => item.id)), signature: enumOf([...signatures, ...(wish ? rested : [])].map(item => item.id)), idea: text, songFrom: enumOf(song.entries.map(entry => entry.id)), shots: list(shot), peakShot: whole };
  const plan = object({ bold: { ...text, description: 'The signature of this reel in one sentence: which of the listed ones, with which moments, where it comes, and why these clips are good for it.' }, best: { ...text, description: 'The five to eight strongest moments in these clips, by id, and what makes each strong.' }, story: { ...text, description: 'How the reel goes, in three to six sentences: opening, how it grows, the high point, how it lets go.' }, ...reelShape, caption: { ...text, description: 'One short, natural sentence to post with it.' }, hashtags: list(text) });
  const review = object({ seen: { ...text, description: 'What a demanding viewer who has never met these people would say about the draft, shot by shot where something is off: weak or repeated pictures, cuts that come too early or too late, heads cut off, people too small, soft or dark pictures, a dull opening, a high point that does not stand out, a camera that shakes too often, talk that is cut off, a stretch in which nobody is seen, people who are tiny just when they matter, an ending that just stops.' }, keep: { ...text, description: 'What is good and stays.' }, ...reelShape, caption: text, hashtags: list(text), score: { type: 'integer', minimum: 1, maximum: 10, description: 'How good the draft was that you were shown, before your changes. 5 is an ordinary automatic edit, 8 is the work of somebody with taste.' } });

  const build = (answer: unknown): Built | { readonly problems: readonly DirectionProblem[] } => {
    const wanted = wantedFrom(answer);
    if (!wanted) return { problems: [{ must: true, text: 'It does not have the shape that was asked for.' }] };
    const { reel, problems } = directReel(wanted, input), wrong = reel && input.builds(reel);
    if (wrong) return { problems: [...problems, { must: true, text: `The edit cannot be built like this (${wrong}). Use plain cuts around short shots and around the shot that stops.` }] };
    return reel ? { answer: answer as Answer, wanted, reel, problems } : { problems };
  };
  let refused: readonly string[] = [];
  const musts = (built: { readonly problems: readonly DirectionProblem[] }): number => built.problems.filter(problem => problem.must).length;
  /** Asks until it can be built. What is only a matter of taste is told with the next look at the draft, and asked about once more when there is none. */
  const settle = async (step: ReelTokenStep, content: (wrong: string) => unknown, schema: Record<string, unknown>, tries: number, looksAgain: boolean): Promise<Built | null> => {
    let wrong = '', best: Built | null = null;
    const answers: Answer[] = [];
    for (let attempt = 0; attempt < tries; attempt += 1) {
      const answer = await ask<unknown>(forStep(model, step), system, content(wrong), schema, signal, THINK_MS).catch((error: unknown) => { signal.throwIfAborted(); if (attempt === tries - 1 && !best) throw error; return null; }), built = build(answer);
      if (isPlainRecord(answer)) answers.push(answer);
      refused = built.problems.filter(problem => problem.must).map(problem => problem.text);
      if ('reel' in built && (!best || musts(built) < musts(best) || musts(built) === musts(best) && built.problems.length < best.problems.length)) best = built;
      if (built.problems.length === 0 || best && musts(best) === 0 && (looksAgain || attempt >= 1)) break;
      wrong = `\n\nYour last answer was:\n${JSON.stringify(answer)}\nIt was built and checked:\n${told(built.problems)}\nChange what is needed for that, keep what was good, and answer with the whole reel again.`;
    }
    if (best && musts(best) === 0) return best;
    // There is no earlier draft to go back to, so the best of the plans is mended.
    if (schema === plan) for (const answer of answers.reverse()) {
      const wanted = wantedFrom(answer), mended = wanted && mendReel(wanted, input);
      if (!mended) continue;
      const built = build({ ...answer, songFrom: mended.songFrom, shots: mended.shots, peakShot: mended.peakShot });
      if ('reel' in built) return built;
    }
    return null;
  };

  const drafted = await kept(directory, 'direction', [VERSION, model.identity, system, request], async () => {
    let current = await settle('plan', wrong => request + wrong, plan, ATTEMPTS, true);
    onProgress?.(0.45);
    if (!current) return null;
    // From here on there is a reel. What goes wrong while it is improved never costs it.
    const keep = (): null => { signal.throwIfAborted(); return null; };
    for (let round = 0; round < REVISIONS; round += 1) {
      const sheets: readonly ContactSheet[] | null = await input.draft(current.reel).catch(keep);
      signal.throwIfAborted();
      if (!sheets?.length) break;
      const { reel, answer, problems }: Built = current, timing = reel.shots.map((item, index) => `${index + 1}. ${(item.startMs / 1000).toFixed(1)}-${(item.endMs / 1000).toFixed(1)} s, ${item.pictures.map(part => `${part.moment} from ${(part.sourceStartMs / 1000).toFixed(1)}`).join(' + ')}`).join('\n');
      const next: Built | null = await settle('improve', wrong => [{ type: 'text', text: `${request}\n\nThis is your draft:\n${JSON.stringify(answer)}\n\nAs it was built, on the beats:\n${timing}\n${problems.length ? `\nWhat the check says about it:\n${told(problems)}\n` : ''}\nThe pictures show it as it really looks: five moments of every shot in a row, from its first to its last instant, one row for each shot in order${sheets.length > 1 ? ', continued on the next sheet' : ''}. The last sheets show one small part of every numbered shot at its full size, at the instant that matters: use them to see whether faces are sharp. Haze and dim light are fine. A face that is out of focus or smeared is not, least of all in a long or important shot. Look at it as a stranger would, then as a master editor would. The first instant of a shot must already be good, and its last instant must not cut anything off. Be strict: replace what is weak with something better from the list, move the start of a shot when the best instant is missing, and change the order when it does not build. Do not change what is good, and do not add effects to improve it. Answer with the whole reel.${wrong}` }, ...sheets.map(picture)], review, 3, round < REVISIONS - 1).catch(keep);
      onProgress?.(0.45 + 0.5 * (round + 1) / REVISIONS);
      if (!next) break;
      const same = JSON.stringify(next.wanted.shots.map(({ why: _why, ...rest }) => rest)) === JSON.stringify(current.wanted.shots.map(({ why: _why, ...rest }) => rest));
      current = next;
      if (same) break;
    }
    return current.answer;
  });
  const built = drafted && build(drafted);
  if (!built || !('reel' in built)) throw new Error(`No reel could be directed. ${refused.join(' ')}`.trim());
  const tags = Array.isArray(drafted.hashtags) ? drafted.hashtags.flatMap(tag => typeof tag === 'string' && /^#?[\p{L}\p{N}_]{2,40}$/u.test(tag) ? [`#${tag.replace(/^#/u, '')}`] : []).slice(0, 6) : [];
  const short = input.seconds !== undefined && built.reel.durationMs < input.seconds * 880;
  return { reel: short ? { ...built.reel, notes: [...built.reel.notes, `It is shorter than the ${input.seconds} seconds you asked for, because the clips did not have more to show.`] } : built.reel, caption: line(drafted.caption, 200), hashtags: tags, why: built.wanted.idea };
}
