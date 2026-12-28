import { retainTimelineRanges, type TimelineRange } from './retainTimelineRanges';
import { clipTimelineEndMs, timelineTimeMsAt } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import type { MediaAsset, TimelineClip, TimelineDocument } from './timelineTypes';

/**
 * Parts of a video that nobody should see, kept as times beside the untouched file.
 *
 * The timeline still shows them, the preview jumps over them and an export leaves them out. Whatever chooses footage by itself
 * has to stay outside them.
 */
export const MOST_LEFT_OUT = 2_000;
const MOST_RANGES = 4_000, SHORTEST_MS = 40;

export function parseLeftOut(value: unknown): readonly TimelineRange[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MOST_LEFT_OUT) return null;
  const ranges: TimelineRange[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null || Object.keys(item).length !== 2) return null;
    const { startMs, endMs } = item as Record<string, unknown>;
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || (startMs as number) < (ranges.at(-1)?.endMs ?? 0) || (endMs as number) <= (startMs as number)) return null;
    ranges.push({ startMs: startMs as number, endMs: endMs as number });
  }
  return ranges;
}

/** In order, without overlaps. Gaps shorter than `joinMs` close. */
export function joinRanges(ranges: readonly TimelineRange[], joinMs = 0): readonly TimelineRange[] {
  const joined: { startMs: number; endMs: number }[] = [];
  for (const { startMs, endMs } of [...ranges].sort((left, right) => left.startMs - right.startMs)) {
    const last = joined.at(-1);
    if (last && startMs - last.endMs <= joinMs) last.endMs = Math.max(last.endMs, endMs); else if (endMs > startMs) joined.push({ startMs, endMs });
  }
  return joined;
}
/** What lies between ordered ranges. */
export function outsideRanges(ranges: readonly TimelineRange[], endMs: number): readonly TimelineRange[] {
  const outside: TimelineRange[] = [];
  let from = 0;
  for (const range of ranges) { if (range.startMs > from) outside.push({ startMs: from, endMs: Math.min(endMs, range.startMs) }); from = Math.max(from, range.endMs); }
  if (from < endMs) outside.push({ startMs: from, endMs });
  return outside.filter(range => range.endMs > range.startMs);
}
export const rangesLength = (ranges: readonly TimelineRange[]): number => ranges.reduce((sum, range) => sum + range.endMs - range.startMs, 0);

/** The parts of a video that may be used. All of it when nothing was left out. */
export const usableRanges = (asset: Pick<MediaAsset, 'leftOut' | 'metadata'>): readonly TimelineRange[] => outsideRanges(asset.leftOut ?? [], Math.floor(asset.metadata?.durationMs ?? 0));
export const touchesLeftOut = (asset: Pick<MediaAsset, 'leftOut'> | undefined, startMs: number, endMs: number): boolean => asset?.leftOut?.some(range => range.startMs < endMs && range.endMs > startMs) ?? false;

/** Where a clip plays something that was left out, in the time of the timeline. */
export function leftOutInClip(clip: TimelineClip, asset: Pick<MediaAsset, 'kind' | 'leftOut'>): readonly TimelineRange[] {
  const from = clip.timelineStartMs, to = clipTimelineEndMs(clip);
  if (!asset.leftOut?.length || asset.kind === 'audio') return [];
  if (asset.kind === 'image') return [{ startMs: Math.floor(from), endMs: Math.ceil(to) }];
  // Whole milliseconds, outwards, so nothing of it shows.
  return asset.leftOut.filter(range => range.startMs < clip.sourceEndMs && range.endMs > clip.sourceStartMs)
    .map(range => ({ startMs: Math.floor(Math.max(from, timelineTimeMsAt(clip, Math.max(clip.sourceStartMs, range.startMs)))), endMs: Math.ceil(Math.min(to, timelineTimeMsAt(clip, Math.min(clip.sourceEndMs, range.endMs)))) }));
}
/** The same for all video tracks of a timeline together. */
export function leftOutOnTimeline(timeline: TimelineDocument, assets: readonly MediaAsset[]): readonly TimelineRange[] {
  const marked = new Map(assets.filter(asset => asset.leftOut?.length).map(asset => [asset.id, asset]));
  if (marked.size === 0) return [];
  return joinRanges(timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips.flatMap(clip => { const asset = marked.get(clip.assetId); return asset ? leftOutInClip(clip, asset) : []; })), SHORTEST_MS);
}

/** Where playing really is when it reaches `ms`: past a left-out part instead of in it. */
export const afterLeftOut = (gone: readonly TimelineRange[], ms: number): number => gone.find(range => ms >= range.startMs && ms < range.endMs)?.endMs ?? ms;
/** How much is played before `ms`, not counting what is jumped over. */
export const playedMsAt = (gone: readonly TimelineRange[], ms: number): number => gone.reduce((played, range) => played - Math.max(0, Math.min(ms, range.endMs) - range.startMs), ms);
/** The other way round: where the playhead is after playing that much. */
export const timelineMsAfterPlaying = (gone: readonly TimelineRange[], playedMs: number): number => gone.reduce((ms, range) => ms >= range.startMs ? ms + range.endMs - range.startMs : ms, playedMs);

/**
 * The timeline as it is exported: without the parts that were left out, everything after them moved up. The same timeline when
 * there are none, null when nothing would remain. Music that ducks under speech plays on.
 */
export function timelineWithoutLeftOut(timeline: TimelineDocument, assets: readonly MediaAsset[]): TimelineDocument | null {
  const gone = leftOutOnTimeline(timeline, assets);
  if (gone.length === 0) return timeline;
  const kept = outsideRanges(gone, Math.floor(timelineDurationMs(timeline))).filter(range => range.endMs - range.startMs >= SHORTEST_MS);
  const seen = kept.some(range => timeline.tracks.some(track => track.kind === 'video' && track.clips.some(clip => clip.timelineStartMs < range.endMs && clipTimelineEndMs(clip) > range.startMs)));
  if (!seen) return null;
  const music = new Set(timeline.tracks.filter(track => track.kind === 'audio' && (track.mix.duckDb ?? 0) > 0).map(track => track.id));
  return retainTimelineRanges(timeline, kept, { maxRanges: MOST_RANGES, continuousTrackIds: music });
}
