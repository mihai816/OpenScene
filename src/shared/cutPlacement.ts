import type { TimeRange } from './audioRhythm';
import { touchesLeftOut } from './leftOut';
import { clipSpeed, clipTimelineEndMs, sortTimelineClips, sourceTimeMsAt, timelineTimeMsAt } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import type { MediaAsset, PersistedTimelineClip, TimelineDocument, TimelineTitle } from './timelineTypes';
import { parseTimelineDocument } from './timelineValidators';

/**
 * Where exactly a cut lands.
 *
 * A model is good at choosing what to keep and bad at saying when it starts to
 * the tenth of a second. So it chooses, and measured sound, picture and music
 * put the edge where a cut is not noticed. Pure; the measuring lives in main.
 */
export const CUT_REACH = { /** A kept part of the timeline, where everything after it moves along. */ rangeMs: 1_000, /** A clip among others, whose neighbours give or take the difference. */ clipMs: 600, /** Where two clips meet, after both ends of the first one moved. */ meetingMs: 1_000,
  /** Leftover frames of the shot before or after. */ sceneMs: 250, beatMs: 250 } as const;
const SAME_MS = 20, SHORTEST_MS = 200;
/** Breath left after the last word and before the first. */
const PAD = { out: 120, in: 80 } as const;

export type SourceEvidence = {
  /** Where the sound rests, in source time. */
  readonly pauses: readonly TimeRange[];
  /** Where somebody speaks nearby and `pauses` can be trusted. */
  readonly heard: readonly TimeRange[];
  /** Where the picture jumps on its own. */
  readonly scenes: readonly number[];
};
export type CutEvidence = {
  readonly sources: ReadonlyMap<string, SourceEvidence>;
  /** Clips whose sound is in the edit and is not music. */
  readonly voices: ReadonlySet<string>;
  /** Of the music in the edit, in timeline time. */
  readonly beatsMs: readonly number[];
};
export type CutTarget = 'pause' | 'scene' | 'beat';
export type CutMove = { readonly atMs: number; readonly byMs: number; readonly to: CutTarget };
export type CutEdge = { readonly assetId: string; readonly clipId: string; readonly sourceMs: number };
export type PlacedRange = TimeRange & { /** Its length was asked for, so it moves as a whole. */ readonly fixed?: boolean };
type Side = 'in' | 'out';

/** Null when nobody speaks there. The same time when it is quiet already, or when no pause is near enough. */
function quietSpot(evidence: SourceEvidence | undefined, atMs: number, side: Side, reachMs: number): number | null {
  if (!evidence?.heard.some(range => range.startMs <= atMs && atMs <= range.endMs)) return null;
  if (evidence.pauses.some(pause => pause.startMs <= atMs && atMs <= pause.endMs)) return atMs;
  let best = atMs, bestCost = Infinity;
  for (const pause of evidence.pauses) {
    const half = (pause.endMs - pause.startMs) / 2;
    const spot = Math.round(side === 'out' ? pause.startMs + Math.min(PAD.out, half) : pause.endMs - Math.min(PAD.in, half));
    const away = Math.abs(spot - atMs);
    // Finishing a phrase beats dropping its last word, and starting it whole beats starting inside it.
    const cost = away * ((side === 'out') === (spot > atMs) ? 1 : 1.4);
    if (away <= reachMs && cost < bestCost) { best = spot; bestCost = cost; }
  }
  return best;
}

/** The jump inside a clip that leaves only a flash of another shot at its edge. */
function flashAt(evidence: SourceEvidence | undefined, atMs: number, side: Side): number | null {
  const near = evidence?.scenes.filter(scene => side === 'in' ? scene > atMs && scene <= atMs + CUT_REACH.sceneMs : scene < atMs && scene >= atMs - CUT_REACH.sceneMs) ?? [];
  return near.length === 0 ? null : side === 'in' ? Math.max(...near) : Math.min(...near);
}

/** Null when neither sound nor picture has anything to say about this place. */
function settleAt(voice: SourceEvidence | undefined, source: SourceEvidence | undefined, atMs: number, side: Side, reachMs: number): { readonly at: number; readonly to: CutTarget | null; readonly spoken: boolean } | null {
  const quiet = quietSpot(voice, atMs, side, reachMs), at = quiet ?? atMs, flash = flashAt(source, at, side);
  // A jump in the picture is worth following only where that does not bring a word back.
  if (flash !== null && (quiet === null || quietSpot(voice, flash, side, 0) === null || voice!.pauses.some(pause => pause.startMs <= flash && flash <= pause.endMs))) return { at: flash, to: 'scene', spoken: quiet !== null };
  return quiet === null ? null : { at, to: at === atMs ? null : 'pause', spoken: true };
}

const near = (left: number, right: number): boolean => Math.abs(left - right) < SAME_MS;
const videoTracks = (timeline: TimelineDocument) => timeline.tracks.filter(track => track.kind === 'video');
/** The same stretch of the same file on another track, which is a clip's own sound after it was detached. */
const isPartner = (clip: PersistedTimelineClip, other: PersistedTimelineClip): boolean => other.id !== clip.id && other.assetId === clip.assetId && near(other.timelineStartMs, clip.timelineStartMs)
  && near(other.sourceStartMs, clip.sourceStartMs) && near(other.sourceEndMs, clip.sourceEndMs) && clipSpeed(other) === clipSpeed(clip);
const carriesOn = (first: PersistedTimelineClip | undefined, second: PersistedTimelineClip | undefined): boolean => first !== undefined && second !== undefined && first.assetId === second.assetId
  && near(first.sourceEndMs, second.sourceStartMs) && near(clipTimelineEndMs(first), second.timelineStartMs) && clipSpeed(first) === clipSpeed(second);

/** Which edges of a track's clips this edit made. An edge that was there before is somebody's decision. */
function madeEdges(before: TimelineDocument, clips: readonly PersistedTimelineClip[]): readonly { readonly in: boolean; readonly out: boolean }[] {
  const old = videoTracks(before).flatMap(track => track.clips);
  return clips.map((clip, index) => ({
    in: clip.sourceStartMs > SAME_MS && !carriesOn(clips[index - 1], clip) && !old.some(other => other.assetId === clip.assetId && near(other.sourceStartMs, clip.sourceStartMs)),
    out: clip.sourceEndMs < clip.sourceDurationMs - SAME_MS && !carriesOn(clip, clips[index + 1]) && !old.some(other => other.assetId === clip.assetId && near(other.sourceEndMs, clip.sourceEndMs))
  }));
}

/** The places of the source that have to be measured before `settleClips` can work. */
export function clipEdges(before: TimelineDocument, after: TimelineDocument): readonly CutEdge[] {
  return videoTracks(after).flatMap(track => {
    const clips = sortTimelineClips(track.clips), made = madeEdges(before, clips);
    return clips.flatMap((clip, index) => [...(made[index]!.in ? [clip.sourceStartMs] : []), ...(made[index]!.out ? [clip.sourceEndMs] : [])].map(sourceMs => ({ assetId: clip.assetId, clipId: clip.id, sourceMs })));
  });
}

/**
 * Settle the clips an edit placed, trimmed or split.
 *
 * Neighbours share the difference, so nothing drifts further than `meetingMs` from
 * where it was put, and titles and music stay in step.
 */
export function settleClips(before: TimelineDocument, after: TimelineDocument, assets: readonly MediaAsset[], evidence: CutEvidence): { readonly timeline: TimelineDocument; readonly moves: readonly CutMove[] } {
  const moves: CutMove[] = [], changed = new Map<string, PersistedTimelineClip>(), boundaries: { readonly from: number; readonly to: number }[] = [];
  const everyClip = after.tracks.flatMap(track => track.clips), joined = new Set(after.transitions.flatMap(item => [`${item.fromClipId}>`, `>${item.toClipId}`]));
  for (const track of videoTracks(after)) {
    const clips = sortTimelineClips(track.clips), made = madeEdges(before, clips);
    const partners = new Map(clips.map(clip => [clip.id, everyClip.filter(other => isPartner(clip, other))]));
    const own = new Set(clips.flatMap(clip => [clip.id, ...partners.get(clip.id)!.map(other => other.id)]));
    const others = everyClip.filter(clip => !own.has(clip.id));
    const othersEnd = Math.max(0, ...others.map(clipTimelineEndMs), ...(after.titles ?? []).map(title => title.timelineEndMs));
    // Times of keyframes belong to the timeline, so their clip stays where it is.
    const rigid = (clip: PersistedTimelineClip): boolean => clip.keyframes.length > 0;
    let oldEnd = -Infinity, newEnd = -Infinity;
    for (const [index, clip] of clips.entries()) {
      const next = clips[index + 1], speed = clipSpeed(clip), start = clip.timelineStartMs, end = clipTimelineEndMs(clip), length = end - start;
      const touching = near(start, oldEnd), nextTouches = next !== undefined && near(end, next.timelineStartMs);
      const asset = assets.find(item => item.id === clip.assetId), source = evidence.sources.get(clip.assetId);
      const voice = [clip, ...partners.get(clip.id)!].some(item => evidence.voices.has(item.id)) ? source : undefined;
      const locked = rigid(clip) || (nextTouches && rigid(next)) || joined.has(`${clip.id}>`) || others.some(other => near(other.timelineStartMs, end) || near(clipTimelineEndMs(other), end));
      const mayEndAt = (at: number): boolean => Math.abs(at - end) <= CUT_REACH.meetingMs && (!locked || Math.abs(at - end) < 0.5)
        && (next === undefined ? at >= end - 0.5 || at >= othersEnd : nextTouches ? at - end <= (clipTimelineEndMs(next) - next.timelineStartMs) * 0.4 : at <= next.timelineStartMs);
      const exposes = (from: number, to: number): boolean => to > from && touchesLeftOut(asset, from, to);

      let startAt = touching ? newEnd : start, sourceIn = clip.sourceStartMs, sourceOut = clip.sourceEndMs;
      let inTo: CutTarget | null = null, outTo: CutTarget | null = null;
      if (made[index]!.in && !rigid(clip) && !joined.has(`>${clip.id}`)) {
        const wanted = settleAt(voice, source, sourceIn, 'in', CUT_REACH.clipMs);
        if (wanted !== null && wanted.to !== null && !exposes(wanted.at, sourceIn)) { sourceIn = wanted.at; inTo = wanted.to; }
      }
      const outFor = (at: number): number => sourceIn + (at - startAt) * speed;
      if (rigid(clip)) { sourceIn = clip.sourceStartMs; }
      else if (made[index]!.out) {
        const wanted = settleAt(voice, source, clip.sourceEndMs, 'out', CUT_REACH.clipMs);
        const endFor = (out: number): number => startAt + (out - sourceIn) / speed;
        sourceOut = outFor(end);
        if (wanted?.spoken) {
          // When the start used up the room, the nearest pause to where the clip now ends will do.
          const spot = [wanted, settleAt(voice, source, sourceOut, 'out', CUT_REACH.clipMs)].find(item => item !== null && item.at > sourceIn && mayEndAt(endFor(item.at)));
          if (spot) { sourceOut = spot.at; if (spot.at !== clip.sourceEndMs) outTo = spot.to ?? 'pause'; }
        } else {
          const beat = evidence.beatsMs.reduce<number | null>((best, at) => Math.abs(at - end) <= CUT_REACH.beatMs && (best === null || Math.abs(at - end) < Math.abs(best - end)) ? at : best, null);
          if (beat !== null && mayEndAt(beat)) { sourceOut = outFor(beat); if (Math.abs(beat - end) >= 1) outTo = 'beat'; }
          const flash = flashAt(source, sourceOut, 'out');
          if (flash !== null && flash > sourceIn && mayEndAt(endFor(flash))) { sourceOut = flash; outTo = 'scene'; }
        }
        if (exposes(clip.sourceEndMs, sourceOut)) { sourceOut = outFor(end); outTo = null; }
      } else if (inTo !== null && !touching && start > SAME_MS && start + (sourceIn - clip.sourceStartMs) / speed >= newEnd) {
        // A trimmed start: the picture stays where it was and only begins earlier or later.
        startAt = start + (sourceIn - clip.sourceStartMs) / speed;
      } else if (!mayEndAt(startAt + (sourceOut - sourceIn) / speed)) {
        // The end has to stay, so the start takes up the difference.
        sourceIn = sourceOut - (end - startAt) * speed; inTo = null;
      }
      // Not enough footage, or too little left of the clip: keep the room it has and forget the finer points.
      const playedMs = (sourceOut - sourceIn) / speed;
      if (sourceIn < 0 || sourceOut > clip.sourceDurationMs || playedMs < Math.max(SHORTEST_MS, length / 2) && playedMs < length || exposes(sourceIn, clip.sourceStartMs) || exposes(clip.sourceEndMs, sourceOut)) {
        inTo = null; outTo = null;
        sourceIn = Math.max(0, Math.min(clip.sourceStartMs, clip.sourceDurationMs - (end - startAt) * speed));
        sourceOut = Math.min(clip.sourceDurationMs, outFor(end));
      }
      sourceIn = Math.max(0, Math.round(sourceIn * 1_000) / 1_000); sourceOut = Math.min(clip.sourceDurationMs, Math.round(sourceOut * 1_000) / 1_000);
      const settled = { ...clip, timelineStartMs: startAt, sourceStartMs: sourceIn, sourceEndMs: sourceOut };
      oldEnd = end; newEnd = clipTimelineEndMs(settled);
      if (inTo !== null) moves.push({ atMs: Math.round(startAt), byMs: Math.round(sourceIn - clip.sourceStartMs), to: inTo });
      if (outTo !== null) moves.push({ atMs: Math.round(newEnd), byMs: Math.round(outTo === 'beat' ? newEnd - end : sourceOut - clip.sourceEndMs), to: outTo });
      if (Math.abs(newEnd - end) >= 1) boundaries.push({ from: end, to: newEnd });
      for (const item of [clip, ...partners.get(clip.id)!]) changed.set(item.id, { ...item, timelineStartMs: startAt, sourceStartMs: sourceIn, sourceEndMs: sourceOut });
    }
  }
  if (moves.length === 0) return { timeline: after, moves };
  // A title that appears or leaves with a cut keeps doing so.
  const follow = (at: number): number => boundaries.find(item => Math.abs(item.from - at) <= 40)?.to ?? at;
  const titles = after.titles?.map((title): TimelineTitle => {
    const from = follow(title.timelineStartMs), to = follow(title.timelineEndMs);
    return to - from >= SHORTEST_MS ? { ...title, timelineStartMs: from, timelineEndMs: to } : title;
  });
  const timeline = parseTimelineDocument({ ...after, ...(titles === undefined ? {} : { titles }), tracks: after.tracks.map(track => ({ ...track, clips: track.clips.map(clip => changed.get(clip.id) ?? clip) })) });
  // Two panels of one split screen cut together, which is one cut to anybody watching.
  const once = moves.filter((move, index) => moves.findIndex(other => other.atMs === move.atMs && other.byMs === move.byMs && other.to === move.to) === index);
  return timeline === null ? { timeline: after, moves: [] } : { timeline, moves: once };
}

/** Edges of the kept parts that are new cuts, not places where two clips already met or where nothing is taken out. */
function rangeCuts(timeline: TimelineDocument, ranges: readonly PlacedRange[]): readonly { readonly in: boolean; readonly out: boolean }[] {
  const duration = timelineDurationMs(timeline), cuts = videoTracks(timeline).flatMap(track => track.clips.flatMap(clip => [clip.timelineStartMs, clipTimelineEndMs(clip)]));
  const fresh = (at: number, neighbour: number | undefined): boolean => at > SAME_MS && at < duration - SAME_MS && (neighbour === undefined || !near(at, neighbour)) && !cuts.some(cut => near(cut, at));
  return ranges.map((range, index) => ({ in: fresh(range.startMs, ranges[index - 1]?.endMs), out: fresh(range.endMs, ranges[index + 1]?.startMs) }));
}
const clipsAt = (timeline: TimelineDocument, atMs: number): readonly PersistedTimelineClip[] => timeline.tracks.flatMap(track => track.clips).filter(clip => clip.timelineStartMs < atMs && clipTimelineEndMs(clip) > atMs);

/** The places of the source that have to be measured before `settleRanges` can work. */
export function rangeEdges(timeline: TimelineDocument, ranges: readonly PlacedRange[]): readonly CutEdge[] {
  const cuts = rangeCuts(timeline, ranges);
  return ranges.flatMap((range, index) => [...(cuts[index]!.in ? [range.startMs] : []), ...(cuts[index]!.out ? [range.endMs] : [])])
    .flatMap(atMs => clipsAt(timeline, atMs).map(clip => ({ assetId: clip.assetId, clipId: clip.id, sourceMs: sourceTimeMsAt(clip, atMs) })));
}

/** Settle the parts of a timeline that are kept. What follows moves along, so their lengths may change. */
export function settleRanges(timeline: TimelineDocument, ranges: readonly PlacedRange[], evidence: CutEvidence): { readonly ranges: readonly TimeRange[]; readonly moves: readonly CutMove[] } {
  const cuts = rangeCuts(timeline, ranges), duration = Math.floor(timelineDurationMs(timeline)), pictures = new Set(videoTracks(timeline).flatMap(track => track.clips.map(clip => clip.id)));
  const settle = (atMs: number, side: Side): { readonly at: number; readonly to: CutTarget | null } | null => {
    const here = clipsAt(timeline, atMs);
    // A place inside the same clip; past its edge there is something else.
    const inside = (clip: PersistedTimelineClip, sourceMs: number): number => Math.round(Math.max(clip.timelineStartMs, Math.min(clipTimelineEndMs(clip), timelineTimeMsAt(clip, sourceMs))));
    const found = here.flatMap(clip => {
      const source = evidence.sources.get(clip.assetId);
      const place = settleAt(evidence.voices.has(clip.id) ? source : undefined, pictures.has(clip.id) ? source : undefined, sourceTimeMsAt(clip, atMs), side, CUT_REACH.rangeMs * clipSpeed(clip));
      return place === null ? [] : [{ ...place, at: inside(clip, place.at) }];
    });
    return found.find(place => place.spoken) ?? found[0] ?? null;
  };
  const moves: CutMove[] = [], settled: TimeRange[] = [];
  let shift = 0;
  for (const [index, range] of ranges.entries()) {
    const from = settled.at(-1)?.endMs ?? 0, until = ranges[index + 1]?.startMs ?? duration, length = range.endMs - range.startMs;
    const first = cuts[index]!.in ? settle(range.startMs, 'in') : null, last = cuts[index]!.out ? settle(range.endMs, 'out') : null;
    let startMs = range.startMs, endMs = range.endMs, startTo = first?.to ?? undefined, endTo = last?.to ?? undefined;
    if (range.fixed) {
      const by = first !== null && first.at !== startMs ? first.at - startMs : last !== null ? last.at - endMs : 0;
      if (startMs + by >= from && endMs + by <= until) { startMs += by; endMs += by; }
      if (first !== null && first.at !== range.startMs) endTo = undefined; else startTo = undefined;
    } else {
      if (first !== null) startMs = first.at;
      if (last !== null) endMs = last.at;
      startMs = Math.max(from, startMs); endMs = Math.min(until, endMs);
      if (endMs - startMs < Math.max(SHORTEST_MS, length / 2) && endMs - startMs < length) { startMs = Math.max(from, range.startMs); endMs = range.endMs; }
    }
    if (startTo && startMs !== range.startMs) moves.push({ atMs: startMs - (shift + startMs - from), byMs: startMs - range.startMs, to: startTo });
    shift += startMs - from;
    if (endTo && endMs !== range.endMs) moves.push({ atMs: endMs - shift, byMs: endMs - range.endMs, to: endTo });
    settled.push({ startMs, endMs });
  }
  return { ranges: settled, moves };
}
