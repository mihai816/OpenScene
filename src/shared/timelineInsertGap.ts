import { sliceCaption } from './captionWords';
import { splitClip } from './timelineClipLogic';
import { clipTimelineEndMs } from './timelineClipGeometry';
import { pruneInvalidTransitions } from './timelineMetadataLogic';
import { timelineDurationMs } from './timelineLogic';
import { type PersistedTimelineClip, type TimelineDocument } from './timelineTypes';

function clampClipKeyframesToBounds(clip: PersistedTimelineClip): PersistedTimelineClip {
  if (clip.keyframes.length === 0) return clip;
  const endMs = clipTimelineEndMs(clip);
  let changed = false;
  const keyframes = clip.keyframes.map((key) => {
    const clamped = Math.min(endMs, Math.max(clip.timelineStartMs, key.timelineTimeMs));
    if (clamped === key.timelineTimeMs) return key;
    changed = true;
    return { ...key, timelineTimeMs: clamped };
  });
  return changed ? { ...clip, keyframes } : clip;
}

/** Ripple the current timeline clock; canvas source snapshots change only on explicit refresh. */
export function insertTimelineGap(timeline: TimelineDocument, atMs: number, durationMs: number, idPrefix: string): TimelineDocument {
  if (!Number.isSafeInteger(atMs) || atMs < 0 || atMs > timelineDurationMs(timeline) || !Number.isSafeInteger(durationMs) || durationMs <= 0 || timelineDurationMs(timeline) + durationMs > Number.MAX_SAFE_INTEGER
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/u.test(idPrefix)) throw new Error('Choose a timeline insertion time, positive duration and unique ID prefix.');
  const existing = new Set([
    ...timeline.tracks.flatMap(track => track.clips.map(clip => clip.id)),
    ...(timeline.titles ?? []).map(title => title.id),
    ...(timeline.canvas?.blocks ?? []).map(block => block.id)
  ]);
  let serial = 0;
  const freshId = () => {
    const id = `${idPrefix}-${serial++}`;
    if (existing.has(id)) throw new Error('Choose an insertion prefix that does not collide with existing IDs.');
    existing.add(id); return id;
  };
  let next = timeline;
  for (const clip of timeline.tracks.flatMap(track => track.clips)) {
    if (clip.timelineStartMs >= atMs || clipTimelineEndMs(clip) <= atMs) continue;
    const rightClipId = freshId();
    const split = splitClip(next, { clipId: clip.id, atMs, rightClipId });
    if (!split) throw new Error('The insertion boundary could not be split.');
    next = {
      ...split,
      tracks: split.tracks.map(track => ({
        ...track,
        clips: track.clips.map(item =>
          item.id === clip.id || item.id === rightClipId ? clampClipKeyframesToBounds(item) : item
        )
      }))
    };
  }
  return pruneInvalidTransitions({ ...next,
    tracks: next.tracks.map(track => ({ ...track, clips: track.clips.map(clip => clip.timelineStartMs >= atMs
      ? clampClipKeyframesToBounds({ ...clip, timelineStartMs: clip.timelineStartMs + durationMs, keyframes: clip.keyframes.map(key => ({ ...key, timelineTimeMs: key.timelineTimeMs + durationMs })) }) : clip) })),
    titles: (next.titles ?? []).flatMap(title => {
      if (title.timelineStartMs >= atMs) return [{ ...title, timelineStartMs: title.timelineStartMs + durationMs, timelineEndMs: title.timelineEndMs + durationMs }];
      if (title.timelineEndMs <= atMs) return [title];
      const rest = sliceCaption(title, atMs, title.timelineEndMs);
      return [sliceCaption(title, title.timelineStartMs, atMs), { ...rest, id: freshId(), timelineStartMs: atMs + durationMs, timelineEndMs: title.timelineEndMs + durationMs }];
    })
  });
}
