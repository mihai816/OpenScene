import { clipDurationMs, clipTimelineEndMs } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import type { TimelineDocument } from './timelineTypes';
import { trackIsHidden } from './trackVisibility';

/**
 * The moment that stands for an edit in a list, or null when there is nothing to see.
 *
 * A third of the way in: openings fade in and are often shared by every version
 * of a reel. When nothing is on screen then, the middle of the nearest clip.
 */
export function editPictureTimeMs(timeline: TimelineDocument): number | null {
  const clips = timeline.tracks.filter(track => track.kind === 'video' && !trackIsHidden(track)).flatMap(track => track.clips);
  if (clips.length === 0) return null;
  const wanted = Math.round(timelineDurationMs(timeline) / 3);
  if (clips.some(clip => clip.timelineStartMs <= wanted && wanted < clipTimelineEndMs(clip))) return wanted;
  const middle = (clip: typeof clips[number]): number => Math.round(clip.timelineStartMs + clipDurationMs(clip) / 2);
  return clips.map(middle).sort((left, right) => Math.abs(left - wanted) - Math.abs(right - wanted))[0]!;
}
