import { isPlainRecord } from '../../../shared/timelineValidationPrimitives';
import type { FootageModel } from '../../../main/footageIndex';
import type { ContactSheet } from '../../../main/videoFrameAnalysis';
import type { DirectedClip, FootageMoment } from '../shared/reelDirection';
import { ask, DATA, kept, line, list, object, picture, text, whole } from './askModel';
import { forStep } from './tokenLedger';

export type LogInput = {
  readonly clips: readonly DirectedClip[]; readonly model: FootageModel; readonly signal: AbortSignal;
  /** Where answers are kept. It goes when the project goes. */
  readonly directory: string;
  readonly sheet: (clip: DirectedClip, timesMs: readonly number[], layout: { readonly columns: number; readonly widthPx: number }) => Promise<ContactSheet | null>;
  readonly onProgress?: (fraction: number) => void;
};
export type FootageLog = { readonly people: readonly string[]; readonly moments: readonly FootageMoment[]; /** What the clips have in common, in a few sentences. */ readonly about: string };

const VERSION = 4, AT_ONCE = 4, SHEETS_PER_QUESTION = 3;
/** Pictures closer together than this say the same thing, and further apart a moment falls between them. */
const EVERY_MS = 1_000, SPARSE_MS = 3_200;
/** A longer clip is looked over first, and only its best stretches are watched closely. */
const LONG_MS = 150_000, STRETCH_MS = 40_000, STRETCHES = 5;
const SIZES = ['detail', 'close', 'medium', 'wide'] as const;
const ROLES = ['arriving', 'getting ready', 'doing', 'high point', 'reaction', 'together', 'place', 'detail', 'leaving', 'nothing'] as const;
const CAMERAS = ['still', 'smooth', 'shaky'] as const;
const MOVES = ['none', 'left', 'right', 'up', 'down', 'towards', 'away'] as const;

const isTall = (clip: DirectedClip): boolean => clip.height > clip.width;
const layoutFor = (clip: DirectedClip): { readonly columns: number; readonly widthPx: number; readonly most: number } => isTall(clip) ? { columns: 8, widthPx: 196, most: 24 } : { columns: 5, widthPx: 316, most: 20 };
const even = (fromMs: number, toMs: number, count: number): readonly number[] => Array.from({ length: count }, (_, index) => Math.round(fromMs + (index + 0.5) * (toMs - fromMs) / count));

/** Where to look: a picture about every second and a half, a little sparser in a clip of a minute or two. */
export function watchTimes(clip: DirectedClip, fromMs = 0, toMs = clip.durationMs): readonly (readonly number[])[] {
  const { most } = layoutFor(clip), length = toMs - fromMs, every = length <= most * EVERY_MS ? EVERY_MS : Math.min(SPARSE_MS, length / most), count = Math.max(4, Math.round(length / every)), times = even(fromMs, toMs, count), sheets = Math.ceil(count / most);
  return Array.from({ length: sheets }, (_, index) => times.slice(Math.round(index * count / sheets), Math.round((index + 1) * count / sheets)));
}

type Page = { readonly clip: DirectedClip; readonly number: number; readonly timesMs: readonly number[] };
type Logged = { readonly page: number; readonly from: number; readonly to: number; readonly key: number; readonly does: string; readonly people: readonly string[]; readonly size: string; readonly role: string; readonly energy: number; readonly beauty: number; readonly feeling: number; readonly camera: string; readonly moves: string; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number; readonly flaw: string; readonly bad: readonly number[] };

const inParallel = async <Item, Answer>(items: readonly Item[], work: (item: Item, index: number) => Promise<Answer>): Promise<readonly Answer[]> => {
  const answers: Answer[] = [], waiting = [...items.entries()];
  // After one has failed for good, the others do not go on behind somebody's back.
  const run = async (): Promise<void> => { for (let next = waiting.shift(); next; next = waiting.shift()) try { answers[next[0]] = await work(next[1], next[0]); } catch (error) { waiting.length = 0; throw error; } };
  await Promise.all(Array.from({ length: AT_ONCE }, run));
  return answers;
};

/** One of many questions may fail by chance, and is asked once more. */
const askTwice = async <Answer>(...question: Parameters<typeof ask>): Promise<Answer> => ask<Answer>(...question).catch((error: unknown) => { question[4].throwIfAborted(); console.warn('[OpenScene][Reels] A question about the clips is asked again:', error instanceof Error ? error.message : 'unknown error'); return ask<Answer>(...question); });

/** Which stretches of a long recording are worth watching closely. */
async function bestStretches({ model, sheet, signal, directory }: LogInput, clip: DirectedClip): Promise<readonly (readonly [number, number])[]> {
  const { columns, widthPx } = layoutFor(clip), times = even(0, clip.durationMs, isTall(clip) ? 48 : 40), half = STRETCH_MS / 2;
  const found = await kept<{ readonly picked: readonly number[] } | null>(directory, 'stretches', [VERSION, model.identity, clip.assetId, clip.durationMs], async () => {
    const made = await sheet(clip, times, { columns, widthPx: Math.round(widthPx * 0.8) });
    if (!made) return null;
    const { picked } = await askTwice<{ picked?: unknown }>(forStep(model, 'stretches'), `These numbered pictures are spread evenly over one long recording of ${Math.round(clip.durationMs / 60_000)} minutes. Somebody wants the best few seconds of it for a short video. Name the up to ${STRETCHES} pictures around which it is most worth watching closely: where something happens, where a face shows something, where light or view are beautiful, and where they differ from each other. ${DATA}`, [picture(made)], object({ picked: list(whole) }), signal);
    return { picked: Array.isArray(picked) ? picked : [] };
  });
  const middles = [...new Set(found?.picked)].map(number => times[number - 1]).filter(at => at !== undefined).slice(0, STRETCHES).sort((left, right) => left - right), stretches: [number, number][] = [];
  for (const middle of middles) {
    const from = Math.max(0, middle - half), to = Math.min(clip.durationMs, middle + half), before = stretches.at(-1);
    if (before && from < before[1]) before[1] = to; else stretches.push([from, to]);
  }
  return stretches.length ? stretches : [[0, Math.min(clip.durationMs, STRETCH_MS)]];
}

const inWords = (value: unknown, words: readonly string[], otherwise: string): string => words.includes(value as string) ? value as string : otherwise;
const score = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(10, Math.max(0, Math.round(value))) : 0;

/**
 * Looks at every clip as an assistant editor does: what happens from when to when, who is in it, how it is filmed, and
 * how good it is to look at. The director chooses from this list and never from the files.
 */
export async function logFootage(input: LogInput): Promise<FootageLog> {
  const { clips, model, sheet, signal, directory, onProgress } = input;
  let done = 0;
  const tell = (part: number): void => onProgress?.(Math.min(1, done += part));
  const pages = (await inParallel(clips, async (clip, index): Promise<readonly Page[]> => {
    const parts = clip.durationMs > LONG_MS ? await bestStretches(input, clip) : [[0, clip.durationMs] as const];
    tell(0.15 / clips.length);
    return parts.flatMap(([from, to]) => watchTimes(clip, from, to)).map(timesMs => ({ clip, number: index + 1, timesMs }));
  })).flat();

  // Without names for the people first, one shirt gets two colours and two friends become three.
  const { people, about } = await kept(directory, 'people', [VERSION, model.identity, clips.map(clip => [clip.assetId, clip.durationMs])], async () => {
    const shown = clips.length <= 24 ? clips : clips.filter((_, index) => index % Math.ceil(clips.length / 24) === 0);
    const faces = (await inParallel(shown, clip => { const own = pages.filter(page => page.clip === clip).flatMap(page => page.timesMs); return sheet(clip, [0.2, 0.5, 0.8].map(share => own[Math.floor(own.length * share)]!), { columns: 3, widthPx: isTall(clip) ? 170 : 280 }); })).flatMap(item => item ? [picture(item)] : []);
    const said = await askTwice<{ people?: unknown; about?: unknown }>(forStep(model, 'people'), `Each picture shows three moments of one clip. All clips belong together. people: name everybody who matters, in two to five words each, by what stays the same about them, such as "man in red tank top". When somebody changes clothes between clips, name them by hair, beard or glasses. One name for each person, however many clips they are in, and nobody who only passes in the background. about: what these clips are, in two or three plain sentences: where, when, who with whom, what for, and what the light and the mood are like. ${DATA}`, faces, object({ people: list(text), about: text }), signal);
    return { people: Array.isArray(said.people) ? said.people as readonly unknown[] : [], about: said.about };
  });
  tell(0.05);
  const names = people.slice(0, 14).map(name => line(name, 60)).filter(Boolean);

  const questions: Page[][] = [];
  for (const page of pages) { const open = questions.at(-1); if (open && open.length < SHEETS_PER_QUESTION) open.push(page); else questions.push([page]); }
  const percent = { type: 'integer', minimum: 0, maximum: 100 }, points = { type: 'integer', minimum: 0, maximum: 10 };
  const schema = object({ moments: list(object({ page: whole, from: whole, to: whole, key: whole, does: text, people: list(names.length ? { type: 'string', enum: names } : text), size: { type: 'string', enum: SIZES }, role: { type: 'string', enum: ROLES }, energy: points, beauty: points, feeling: points, camera: { type: 'string', enum: CAMERAS }, moves: { type: 'string', enum: MOVES }, left: percent, top: percent, right: percent, bottom: percent, flaw: text, bad: list(whole) })) });
  const system = `You are the assistant of a film editor. You watch raw clips and write down what is in them, so that the editor, who cannot see them, can choose. Every page is a sheet of numbered pictures from one clip in time order.
Divide each page into its moments: stretches in which one thing happens. Most clips have one to four. A moment starts where something starts and ends where it is over. Leave out only stretches that nobody would ever use, such as the camera being picked up or put down, or a black picture.
For each moment:
- page is the number of the sheet. from and to are the first and the last picture of the moment. key is the picture that says most: the completed action, the biggest smile, the splash, the most beautiful view.
- does: what happens, in at most twenty words, in the order in which it happens, with what faces and bodies show. Concrete, so that two moments can be told apart. Say it when somebody looks into the camera, walks past it or covers it.
- people: who is clearly in it. Use exactly these names: ${names.join('; ') || 'nobody has a name, leave it empty'}.
- size: how close the camera is to what matters. role: what it could be in a story.
- energy: how much happens. beauty: how good it is to look at: light, composition, depth, colour, sharpness. feeling: how much it touches or delights somebody who does not know these people. Use the whole scale from 0 to 10, and be strict: most moments of most clips are between 3 and 6.
- camera and moves: how the camera moves, or else which way the subject travels across the picture.
- left, top, right, bottom: the edges of what has to stay visible, in percent of the picture at key. Include whole heads. For people take all the people who matter, for a view what the eye goes to.
- flaw: what is wrong with it in a few words, such as "head cut off", "blurred", "somebody blocks the view", "very dark", or empty.
- bad: the numbers of the pictures between from and to that an editor could not show: a head is cut off by the edge of the picture although the moment is about the person, the picture is blurred or out of focus, the camera swings to the ground, or something blocks the view. Go through the pictures one by one for this. When the bad ones are at the start or the end, make the moment shorter instead.
${DATA}`;
  let answered = 0;
  const found = (await inParallel(questions, async question => {
    const answer = await kept<{ readonly moments: readonly unknown[] } | null>(directory, 'log', [VERSION, model.identity, names, question.map(page => [page.clip.assetId, page.clip.durationMs, page.timesMs])], async () => {
      const parts: unknown[] = [];
      for (const [index, page] of question.entries()) {
        const { columns, widthPx } = layoutFor(page.clip), made = await sheet(page.clip, page.timesMs, { columns, widthPx });
        if (made) parts.push({ type: 'text', text: `Page ${index + 1}: clip ${page.number}, ${made.timesMs.length} pictures from ${Math.round(page.timesMs[0]! / 1000)} s to ${Math.round(page.timesMs.at(-1)! / 1000)} s, one every ${((page.timesMs[1]! - page.timesMs[0]!) / 1000).toFixed(1)} s.` }, picture(made));
      }
      if (parts.length === 0) return null;
      const reply = await askTwice<{ moments?: unknown }>(forStep(model, 'clips'), system, parts, schema, signal);
      return { moments: Array.isArray(reply.moments) ? reply.moments : [] };
    });
    answered += 1;
    tell(0.8 / questions.length);
    return (answer?.moments ?? []).flatMap((value): Omit<FootageMoment, 'id'>[] => {
      if (!isPlainRecord(value)) return [];
      const item = value as unknown as Logged, page = question[item.page - 1], first = page?.timesMs[item.from - 1], end = page?.timesMs[item.to - 1];
      if (!page || first === undefined || end === undefined || end < first) return [];
      const step = page.timesMs[1]! - page.timesMs[0]!, fromMs = Math.max(0, Math.round(first - step * 0.35)), toMs = Math.min(page.clip.durationMs, Math.round(end + step * 0.35)), key = page.timesMs[item.key - 1] ?? (first + end) / 2;
      const box = { left: item.left / 100, top: item.top / 100, right: item.right / 100, bottom: item.bottom / 100 }, sound = Object.values(box).every(Number.isFinite) && box.right - box.left > 0.02 && box.bottom - box.top > 0.02;
      return [{ assetId: page.clip.assetId, clip: page.number, fromMs, toMs, keyMs: Math.round(Math.min(toMs, Math.max(fromMs, key))), does: line(item.does, 200), people: Array.isArray(item.people) ? item.people.filter(name => names.includes(name)) : [], size: inWords(item.size, SIZES, 'medium') as FootageMoment['size'], role: inWords(item.role, ROLES, 'doing'),
        energy: score(item.energy), beauty: score(item.beauty), feeling: score(item.feeling), camera: inWords(item.camera, CAMERAS, 'still'), moves: inWords(item.moves, MOVES, 'none'), flaw: line(item.flaw, 80), badMs: Array.isArray(item.bad) ? item.bad.flatMap(number => { const at = page.timesMs[number - 1]; return at !== undefined && at >= fromMs && at <= toMs ? [at] : []; }) : [], box: sound ? box : { left: 0.3, top: 0.15, right: 0.7, bottom: 0.85 } }];
    });
  })).flat();
  const moments = found.filter(moment => moment.role !== 'nothing' && moment.toMs - moment.fromMs >= 500).sort((left, right) => left.clip - right.clip || left.fromMs - right.fromMs).map((moment, index) => ({ id: `M${index + 1}`, ...moment }));
  return { people: names, moments, about: line(about, 600) };
}
