import { sliceKeyframes } from './clipKeyframes';
import { retainTimelineRanges, type TimelineRange } from './retainTimelineRanges';
import { clipTimelineEndMs, timelineTimeMsAt } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import { hasAllowedKeys, isPlainRecord } from './timelineValidationPrimitives';
import type { MediaAsset, PersistedTimelineClip, TimelineDocument } from './timelineTypes';

/** How often a clip is looked at. */
export const LOOKS_PER_SECOND = 4;
export const PEOPLE_SCAN_CLIPS = 200, PEOPLE_SHOWN = 60;
/** A face may show between two looks. More than one look of room on each side also covers a head that is just turning. */
const ROOM_MS = 350;
/** Between two moments with their face the person is mostly still there, seen from the side or behind something. */
const SHORTEST_BETWEEN_MS = 3_000;
/** A shorter piece at the start or end of a clip is of no use. */
const SHORTEST_KEPT_MS = 1_000;
/** Height of a face as a share of the short side of the picture. Somebody filmed from head to toe has about 0.07 and more. */
const BACKGROUND_FACE = 0.05;
const MOST_CUTS = 2_000;

/** A stretch in which one face stays in view. Times are in the clip's own time. */
export type FaceStretch = { readonly clip: number; readonly startMs: number; readonly endMs: number; /** Its largest height, as a share of the short side of the picture. */ readonly size: number; /** False when the face is too blurred or turned to be sure who it is. */ readonly sure: boolean };
export type FoundPerson = { readonly id: string; /** Small JPEG pictures as data URLs, the clearest first. */ readonly pictures: readonly string[]; /** How they look in each clip, by its place in the scan. */ readonly looks: readonly { readonly clip: number; readonly picture: string }[]; readonly stretches: readonly FaceStretch[] };
export type ScannedClip = { readonly assetId: string; readonly name: string; /** Null for a photo. */ readonly durationMs: number | null };
export type PeopleScan = { readonly id: string; readonly projectId: string; readonly clips: readonly ScannedClip[]; readonly people: readonly FoundPerson[]; readonly notes: readonly string[] };
export type RemovalChoice = {
  /** Who goes from which clip. A clip that is not named stays whole. */
  readonly clips: readonly { readonly assetId: string; readonly people: readonly string[] }[];
  /** Also cut where their face is small and far away. */
  readonly background: boolean;
  /** Also cut where a face may be theirs but cannot be told for sure. */
  readonly doubtful: boolean;
};
export type ClipRemoval = { readonly assetId: string; readonly cuts: readonly TimelineRange[]; /** What stays. The whole clip when nothing is cut, empty when all of it goes. */ readonly kept: readonly TimelineRange[] };

export type PeopleScanInput = { readonly projectId: string };
export type PeopleRemoveInput = { readonly scanId: string; readonly choice: RemovalChoice };
export type PeopleJob = {
  readonly id: string; readonly projectId: string; readonly kind: 'scan' | 'remove'; readonly state: 'running' | 'done' | 'failed' | 'cancelled';
  readonly stage: 'looking' | 'grouping' | 'cutting' | 'saving'; readonly percent?: number; readonly error?: string;
  readonly scan?: PeopleScan;
  readonly result?: { readonly projectId: string; readonly name: string; readonly clips: number; readonly cutMs: number; readonly keptMs: number; readonly leftOut: readonly string[] };
};

const ID = /^[A-Za-z0-9_-]{1,128}$/u;
export function parsePeopleScanInput(value: unknown): PeopleScanInput | null {
  return isPlainRecord(value) && hasAllowedKeys(value, ['projectId']) && typeof value.projectId === 'string' && ID.test(value.projectId) ? { projectId: value.projectId } : null;
}
export function parsePeopleRemoveInput(value: unknown): PeopleRemoveInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['scanId', 'choice']) || typeof value.scanId !== 'string' || !ID.test(value.scanId)) return null;
  const { choice } = value;
  if (!isPlainRecord(choice) || !hasAllowedKeys(choice, ['clips', 'background', 'doubtful']) || typeof choice.background !== 'boolean' || typeof choice.doubtful !== 'boolean') return null;
  const asked: unknown = choice.clips;
  if (!Array.isArray(asked) || asked.length < 1 || asked.length > PEOPLE_SCAN_CLIPS) return null;
  const clips = new Map<string, readonly string[]>();
  for (const clip of asked as unknown[]) {
    if (!isPlainRecord(clip) || !hasAllowedKeys(clip, ['assetId', 'people']) || typeof clip.assetId !== 'string' || !ID.test(clip.assetId) || clips.has(clip.assetId)) return null;
    const people: unknown = clip.people;
    if (!Array.isArray(people) || people.length < 1 || people.length > PEOPLE_SHOWN || !people.every((id): id is string => typeof id === 'string' && ID.test(id))) return null;
    clips.set(clip.assetId, people);
  }
  return { scanId: value.scanId, choice: { clips: [...clips].map(([assetId, people]) => ({ assetId, people })), background: choice.background, doubtful: choice.doubtful } };
}

const isCut = (stretch: FaceStretch, choice: Omit<RemovalChoice, 'clips'>): boolean => (choice.background || stretch.size >= BACKGROUND_FACE) && (choice.doubtful || stretch.sure);

/** What goes and what stays of every clip. The page shows this before anything is changed, and the cutting uses the same. */
export function planRemoval(scan: Pick<PeopleScan, 'clips' | 'people'>, choice: RemovalChoice): readonly ClipRemoval[] {
  const chosen = new Map(choice.clips.map(clip => [clip.assetId, clip.people]));
  return scan.clips.map(({ assetId, durationMs }, index): ClipRemoval => {
    const gone = chosen.get(assetId) ?? [];
    const seen = scan.people.filter(person => gone.includes(person.id)).flatMap(person => person.stretches).filter(stretch => stretch.clip === index && isCut(stretch, choice)).sort((left, right) => left.startMs - right.startMs);
    if (durationMs === null) return { assetId, cuts: seen.length ? [{ startMs: 0, endMs: 1 }] : [], kept: seen.length ? [] : [{ startMs: 0, endMs: 1 }] };
    const end = Math.floor(durationMs), cuts: { startMs: number; endMs: number }[] = [];
    for (const stretch of seen) {
      const startMs = Math.max(0, Math.round(stretch.startMs - ROOM_MS)), endMs = Math.min(end, Math.round(stretch.endMs + ROOM_MS)), last = cuts.at(-1);
      if (last && startMs - last.endMs < SHORTEST_BETWEEN_MS) last.endMs = Math.max(last.endMs, endMs); else cuts.push({ startMs: startMs < SHORTEST_KEPT_MS ? 0 : startMs, endMs });
    }
    const last = cuts.at(-1);
    if (last && end - last.endMs < SHORTEST_KEPT_MS) last.endMs = end;
    return { assetId, cuts, kept: outside(cuts, end) };
  });
}

function outside(cuts: readonly TimelineRange[], end: number): readonly TimelineRange[] {
  const kept: TimelineRange[] = [];
  let from = 0;
  for (const { startMs, endMs } of cuts) { if (startMs > from) kept.push({ startMs: from, endMs: startMs }); from = Math.max(from, endMs); }
  if (from < end) kept.push({ startMs: from, endMs: end });
  return kept;
}

/** One piece of a clip that became a file of its own. */
export type CleanPiece = TimelineRange & { readonly asset: MediaAsset };

/**
 * The same edit without the parts that were cut, playing the new files.
 *
 * `pieces` names every changed clip; an empty list means that nothing of it is left. All tracks close up together, as they do when pauses are cut.
 */
export function timelineWithoutPeople(timeline: TimelineDocument, pieces: ReadonlyMap<string, readonly CleanPiece[]>): TimelineDocument {
  const end = timelineDurationMs(timeline), gone: { startMs: number; endMs: number }[] = [];
  for (const track of timeline.tracks) for (const clip of track.clips) {
    const kept = pieces.get(clip.assetId);
    if (!kept) continue;
    const from = clip.timelineStartMs, to = clipTimelineEndMs(clip), at = (sourceMs: number): number => Math.min(to, Math.max(from, timelineTimeMsAt(clip, sourceMs)));
    let open = from;
    for (const piece of kept) {
      const startMs = at(piece.startMs), endMs = at(piece.endMs);
      if (endMs <= startMs) continue;
      if (startMs > open) gone.push({ startMs: open, endMs: startMs });
      open = endMs;
    }
    if (open < to) gone.push({ startMs: open, endMs: to });
  }
  // Whole milliseconds, rounded so that nothing that was cut comes back.
  const cuts: { startMs: number; endMs: number }[] = [];
  for (const range of gone.map(({ startMs, endMs }) => ({ startMs: Math.floor(startMs), endMs: Math.min(end, Math.ceil(endMs)) })).sort((left, right) => left.startMs - right.startMs)) {
    const last = cuts.at(-1);
    if (last && range.startMs - last.endMs < 100) last.endMs = Math.max(last.endMs, range.endMs); else cuts.push(range);
  }
  const kept = outside(cuts, Math.floor(end)).filter(range => range.endMs - range.startMs >= 100), video = (range: TimelineRange): boolean => timeline.tracks.some(track => track.kind === 'video' && track.clips.some(clip => clip.timelineStartMs < range.endMs && clipTimelineEndMs(clip) > range.startMs));
  if (!kept.some(video)) return { ...timeline, transitions: [], titles: [], tracks: timeline.tracks.map(track => ({ ...track, clips: [] })) };
  const music = new Set(timeline.tracks.filter(track => track.kind === 'audio' && (track.mix.duckDb ?? 0) > 0).map(track => track.id));
  const closed = cuts.length ? retainTimelineRanges(timeline, kept, { maxRanges: MOST_CUTS, continuousTrackIds: music }) : timeline;
  return { ...closed, tracks: closed.tracks.map(track => ({ ...track, clips: track.clips.map(clip => onPiece(clip, pieces.get(clip.assetId))) })) };
}

function onPiece(clip: PersistedTimelineClip, pieces: readonly CleanPiece[] | undefined): PersistedTimelineClip {
  if (!pieces) return clip;
  const middle = (clip.sourceStartMs + clip.sourceEndMs) / 2, piece = pieces.find(item => middle >= item.startMs && middle <= item.endMs);
  if (!piece) throw new Error('A cut clip no longer matches its footage.');
  // A new file can end a frame before the piece it was made from.
  const length = piece.asset.metadata?.durationMs ?? piece.endMs - piece.startMs, sourceStartMs = Math.min(Math.max(0, clip.sourceStartMs - piece.startMs), Math.max(0, length - 1)), sourceEndMs = Math.min(length, clip.sourceEndMs - piece.startMs);
  const moved = { ...clip, assetId: piece.asset.id, sourceStartMs, sourceEndMs, sourceDurationMs: length };
  return { ...moved, keyframes: sliceKeyframes(clip.keyframes, moved.timelineStartMs, clipTimelineEndMs(moved)) };
}
