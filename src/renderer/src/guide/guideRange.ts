import { clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import type { TimelineClip, TimelineDocument } from '../../../shared/timelineTypes';

export type GuideRange = {
  readonly startMs: number;
  readonly endMs: number;
  readonly totalMs: number;
  /** Null when these are example times rather than the selected clip's. */
  readonly clip: { readonly name: string; readonly kind: 'video' | 'audio' } | null;
};

type Selection = {
  readonly clip: TimelineClip;
  readonly asset: { readonly displayName: string } | null;
  readonly track: { readonly kind: 'video' | 'audio' };
};

const EXAMPLE_TOTAL_MS = 30_000;

/** The selected clip's place on the timeline, or the middle third as an example. */
export function guideRange(timeline: TimelineDocument | null, selection: Selection | null): GuideRange {
  const ends = timeline?.tracks.flatMap(track => track.clips.map(clipTimelineEndMs)) ?? [];
  const totalMs = Math.max(0, ...ends) || EXAMPLE_TOTAL_MS;
  if (selection === null) return { startMs: totalMs / 3, endMs: totalMs * 2 / 3, totalMs, clip: null };
  return {
    startMs: selection.clip.timelineStartMs, endMs: clipTimelineEndMs(selection.clip), totalMs,
    clip: { name: selection.asset?.displayName ?? '', kind: selection.track.kind }
  };
}
