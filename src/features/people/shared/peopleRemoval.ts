import { joinRanges, outsideRanges, rangesLength } from '../../../shared/leftOut';
import type { TimelineRange } from '../../../shared/retainTimelineRanges';
import type { MediaAsset } from '../../../shared/timelineTypes';
import { hasAllowedKeys, isPlainRecord } from '../../../shared/timelineValidationPrimitives';

/** How often a clip is looked at. */
export const LOOKS_PER_SECOND = 4;
export const PEOPLE_SCAN_CLIPS = 200, PEOPLE_SHOWN = 60;
/** A face may show between two looks. More than one look of room on each side also covers a head that is just turning. */
const ROOM_MS = 400;
/** Somebody who sits down or walks off is still half in the picture for a moment. */
const STAY_ROOM_MS = 1_000;
/** What is left between two moments of somebody who was taken out is mostly still them, and too short to use. */
const SHORTEST_BETWEEN_MS = 6_000;
/** A shorter piece at the start or end of a clip is of no use either. */
const SHORTEST_KEPT_MS = 1_500;
/** A short moment of somebody by themselves is no material for a video. */
const SHORTEST_ALONE_MS = 2_500;
/** Height of a face as a share of the short side of the picture. Somebody filmed from head to toe has about 0.07 and more.
 * Strangers who walk past further back are larger than that, so among others than the chosen people only somebody close counts. */
const BACKGROUND_FACE = 0.05, OTHERS_FACE = 0.11;
/** The same for a whole body, as a share of the height of the picture. */
const BACKGROUND_BODY = 0.45, OTHERS_BODY = 0.75;

/** A stretch in which one face stays in view. Times are in the clip's own time. */
export type FaceStretch = { readonly clip: number; readonly startMs: number; readonly endMs: number; /** Its largest height, as a share of the short side of the picture. */ readonly size: number; /** False when the face is too blurred or turned to be sure who it is. */ readonly sure: boolean };
/** A stretch in which somebody is in the picture, also with their face turned away. */
export type PersonStay = { readonly clip: number; readonly startMs: number; readonly endMs: number; /** The largest height of the body, as a share of the picture. */ readonly size: number };
export type FoundPerson = {
  readonly id: string;
  /** Small JPEG pictures as data URLs, the clearest first. */
  readonly pictures: readonly string[];
  /** How they look in each clip, by its place in the scan. */
  readonly looks: readonly { readonly clip: number; readonly picture: string }[];
  readonly stretches: readonly FaceStretch[]; readonly stays: readonly PersonStay[];
};
export type ScannedClip = { readonly assetId: string; readonly name: string; /** Null for a photo. */ readonly durationMs: number | null };
export type PeopleScan = { readonly id: string; readonly clips: readonly ScannedClip[]; readonly people: readonly FoundPerson[]; readonly notes: readonly string[] };
export type PeopleChoice = {
  /** `without` takes people out of the clips named with them. `only` keeps nothing but the moments of the people in `people`. */
  readonly mode: 'without' | 'only';
  readonly clips: readonly { readonly assetId: string; readonly people: readonly string[] }[];
  readonly people: readonly string[];
  /** With `only`: keep a moment also when somebody else is seen in it. */
  readonly withOthers: boolean;
  /** Their whole time in the picture instead of only the moments with their face. */
  readonly whole: boolean;
  /** Also where their face is small and far away. */
  readonly background: boolean;
  /** Also where a face may be theirs but cannot be told for sure. */
  readonly doubtful: boolean;
};
export const FRESH_CHOICE: PeopleChoice = { mode: 'without', clips: [], people: [], withOthers: false, whole: true, background: true, doubtful: false };
/** What goes and what stays of a clip. The whole clip stays when nothing is cut; nothing stays when all of it goes. */
export type ClipRemoval = { readonly assetId: string; readonly cuts: readonly TimelineRange[]; readonly kept: readonly TimelineRange[] };

export type PeopleProjectInput = { readonly projectId: string };
/** `unsearched` names the files the user was told about that came after the search, so nobody was looked for in them. */
export type PeopleApplyInput = { readonly projectId: string; readonly scanId: string; readonly choice: PeopleChoice; readonly unsearched: readonly string[] };
/** What was found before, and what was chosen then. */
export type PeopleMemory = { readonly scan: PeopleScan; readonly choice: PeopleChoice };
/** The files of the project with their new marks. */
export type PeopleApplied = { readonly projectId: string; readonly assets: readonly MediaAsset[]; readonly cutMs: number; readonly keptMs: number };
export type PeopleJob = {
  readonly id: string; readonly projectId: string; readonly state: 'running' | 'done' | 'failed' | 'cancelled';
  readonly stage: 'looking' | 'grouping'; readonly percent?: number; readonly error?: string; readonly memory?: PeopleMemory;
};

const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const isId = (value: unknown): value is string => typeof value === 'string' && ID.test(value);
const isPeople = (value: unknown): value is readonly string[] => Array.isArray(value) && value.length <= PEOPLE_SHOWN && value.every(isId);
export function parsePeopleProjectInput(value: unknown): PeopleProjectInput | null {
  return isPlainRecord(value) && hasAllowedKeys(value, ['projectId']) && isId(value.projectId) ? { projectId: value.projectId } : null;
}
export function parsePeopleChoice(choice: unknown): PeopleChoice | null {
  if (!isPlainRecord(choice) || !hasAllowedKeys(choice, ['mode', 'clips', 'people', 'withOthers', 'whole', 'background', 'doubtful']) || (choice.mode !== 'without' && choice.mode !== 'only')) return null;
  const { mode, clips: asked, people, withOthers, whole, background, doubtful } = choice;
  if (typeof withOthers !== 'boolean' || typeof whole !== 'boolean' || typeof background !== 'boolean' || typeof doubtful !== 'boolean' || !isPeople(people) || !Array.isArray(asked) || asked.length > PEOPLE_SCAN_CLIPS) return null;
  const clips = new Map<string, readonly string[]>();
  for (const clip of asked as unknown[]) {
    if (!isPlainRecord(clip) || !hasAllowedKeys(clip, ['assetId', 'people']) || !isId(clip.assetId) || clips.has(clip.assetId) || !isPeople(clip.people)) return null;
    clips.set(clip.assetId, clip.people);
  }
  return { mode, clips: [...clips].map(([assetId, chosen]) => ({ assetId, people: chosen })), people, withOthers, whole, background, doubtful };
}
export const choosesNobody = (choice: PeopleChoice): boolean => choice.mode === 'only' ? choice.people.length === 0 : choice.clips.every(clip => clip.people.length === 0);
export function parsePeopleApplyInput(value: unknown): PeopleApplyInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['projectId', 'scanId', 'choice', 'unsearched']) || !isId(value.projectId) || !isId(value.scanId) || !Array.isArray(value.unsearched) || !value.unsearched.every(isId)) return null;
  const choice = parsePeopleChoice(value.choice);
  return choice && !choosesNobody(choice) ? { projectId: value.projectId, scanId: value.scanId, choice, unsearched: value.unsearched } : null;
}

/** When somebody is seen in a clip, as far as the choice says it counts, with `room` around it. */
function seenIn(person: FoundPerson, clip: number, choice: PeopleChoice, room: boolean, face = BACKGROUND_FACE, body = BACKGROUND_BODY): readonly TimelineRange[] {
  const faces = person.stretches.filter(stretch => stretch.clip === clip && (choice.background || stretch.size >= face) && (choice.doubtful || stretch.sure));
  const stays = choice.whole ? person.stays.filter(stay => stay.clip === clip && (choice.background || stay.size >= body)) : [];
  const wider = (range: TimelineRange, by: number): TimelineRange => ({ startMs: range.startMs - by, endMs: range.endMs + by });
  return [...faces.map(face => wider(face, ROOM_MS)), ...stays.map(stay => wider(stay, room ? STAY_ROOM_MS : 0))];
}

const within = (ranges: readonly TimelineRange[], end: number): readonly TimelineRange[] => ranges.map(range => ({ startMs: Math.max(0, Math.round(range.startMs)), endMs: Math.min(end, Math.round(range.endMs)) }));
function without(ranges: readonly TimelineRange[], end: number): readonly TimelineRange[] {
  const cuts = joinRanges(within(ranges, end), SHORTEST_BETWEEN_MS).map(cut => ({ ...cut })), [first] = cuts, last = cuts.at(-1);
  if (first && first.startMs < SHORTEST_KEPT_MS) first.startMs = 0;
  if (last && end - last.endMs < SHORTEST_KEPT_MS) last.endMs = end;
  return cuts;
}

/** What goes and what stays of every clip. The page shows this before anything is changed, and the project remembers the same. */
export function planPeople(scan: Pick<PeopleScan, 'clips' | 'people'>, choice: PeopleChoice): readonly ClipRemoval[] {
  const chosen = new Map(choice.clips.map(clip => [clip.assetId, clip.people]));
  return scan.clips.map(({ assetId, durationMs }, index): ClipRemoval => {
    const end = durationMs === null ? 1 : Math.floor(durationMs), seen = (people: readonly FoundPerson[]): readonly TimelineRange[] => people.flatMap(person => seenIn(person, index, choice, true));
    let cuts: readonly TimelineRange[];
    if (choice.mode === 'without') {
      const gone = seen(scan.people.filter(person => chosen.get(assetId)?.includes(person.id)));
      cuts = durationMs === null ? gone.length ? [{ startMs: 0, endMs: end }] : [] : without(gone, end);
    } else {
      // They may be small in the picture or not quite certain. The settings are about the others.
      const wanted = scan.people.filter(person => choice.people.includes(person.id)).flatMap(person => seenIn(person, index, { ...choice, background: true, doubtful: false }, false)), others = choice.withOthers ? [] : scan.people.filter(person => !choice.people.includes(person.id)).flatMap(person => seenIn(person, index, { ...choice, background: false }, true, OTHERS_FACE, OTHERS_BODY));
      if (durationMs === null) cuts = wanted.length && !others.length ? [] : [{ startMs: 0, endMs: end }];
      else {
        const theirs = joinRanges(within(wanted, end), SHORTEST_BETWEEN_MS);
        const gone = joinRanges([...outsideRanges(theirs, end), ...without(others, end)]), kept = outsideRanges(gone, end).filter(range => range.endMs - range.startMs >= SHORTEST_ALONE_MS);
        cuts = outsideRanges(kept, end);
      }
    }
    return { assetId, cuts, kept: outsideRanges(cuts, end) };
  });
}

/** Lengths of the videos in a plan. Photos have none. */
export function planLengths(scan: Pick<PeopleScan, 'clips'>, plan: readonly ClipRemoval[]): { readonly cutMs: number; readonly keptMs: number } {
  const videos = plan.filter((_, index) => scan.clips[index]!.durationMs !== null);
  return { cutMs: videos.reduce((sum, clip) => sum + rangesLength(clip.cuts), 0), keptMs: videos.reduce((sum, clip) => sum + rangesLength(clip.kept), 0) };
}

/** The part of a scan that is about files a project still has. */
export function scanOfFiles(scan: PeopleScan, assetIds: ReadonlySet<string>): PeopleScan {
  const kept = scan.clips.filter(clip => assetIds.has(clip.assetId)), place = new Map(scan.clips.map((clip, index) => [index, kept.indexOf(clip)]));
  if (kept.length === scan.clips.length) return scan;
  const moved = <T extends { readonly clip: number }>(items: readonly T[]): readonly T[] => items.flatMap(item => { const clip = place.get(item.clip)!; return clip < 0 ? [] : [{ ...item, clip }]; });
  return { ...scan, clips: kept, people: scan.people.map(person => ({ ...person, looks: moved(person.looks), stretches: moved(person.stretches), stays: moved(person.stays) })).filter(person => person.stretches.length > 0) };
}

/** The same choice after another search. People are the same when their faces were seen at the same times. */
export function carryChoice(before: PeopleMemory, scan: PeopleScan): PeopleChoice {
  const names = new Map<string, string>();
  for (const old of before.scan.people) {
    const shared = scan.people.map(person => ({ person, ms: old.stretches.reduce((sum, stretch) => sum + person.stretches.reduce((all, other) => all + (stretch.sure && other.sure && before.scan.clips[stretch.clip]!.assetId === scan.clips[other.clip]!.assetId
      ? Math.max(0, Math.min(stretch.endMs, other.endMs) - Math.max(stretch.startMs, other.startMs) + 1) : 0), 0), 0) })).sort((left, right) => right.ms - left.ms)[0];
    if (shared && shared.ms > 0) names.set(old.id, shared.person.id);
  }
  const renamed = (people: readonly string[]): readonly string[] => [...new Set(people.flatMap(id => names.get(id) ?? []))], known = new Set(scan.clips.map(clip => clip.assetId));
  return { ...before.choice, people: renamed(before.choice.people), clips: before.choice.clips.filter(clip => known.has(clip.assetId)).map(clip => ({ ...clip, people: renamed(clip.people) })) };
}
