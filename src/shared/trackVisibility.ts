import type { PersistedTimelineClip, TimelineDocument, TimelineTitle, TimelineTrack } from './timelineTypes';

export function trackIsHidden(track: TimelineTrack): boolean {
  return track.kind === 'video' && track.hidden === true;
}

/** Hides or shows the picture of one video track. Null for an audio track, which has no picture: mute it instead. */
export function setTrackHidden(timeline: TimelineDocument, trackId: string, hidden: boolean): TimelineDocument | null {
  if (!timeline.tracks.some((track) => track.id === trackId && track.kind === 'video')) return null;
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      if (track.id !== trackId || track.kind !== 'video') return track;
      const { hidden: _hidden, ...shown } = track;
      return hidden ? { ...shown, hidden } : shown;
    })
  };
}

/** Hides or shows every title and caption. Null when there are none. */
export function setTitlesHidden(timeline: TimelineDocument, hidden: boolean): TimelineDocument | null {
  if (!timeline.titles?.length) return null;
  const { titlesHidden: _hidden, ...shown } = timeline;
  return hidden ? { ...shown, titlesHidden: true } : shown;
}

/** The edit with words added to it. They are shown even when the text was hidden, or adding them would seem to do nothing. */
export function withAddedTitles(timeline: TimelineDocument, titles: readonly TimelineTitle[]): TimelineDocument {
  const { titlesHidden: _hidden, ...shown } = timeline;
  return { ...shown, titles };
}

function unseenClip(clip: PersistedTimelineClip): PersistedTimelineClip {
  return { ...clip, effects: { ...clip.effects, opacity: 0 }, keyframes: clip.keyframes.filter((keyframe) => keyframe.property !== 'opacity') };
}

const shownTimelines = new WeakMap<TimelineDocument, TimelineDocument>();

/**
 * The same edit with hidden tracks and hidden text already applied: a hidden
 * track keeps its sound and length with nothing to see, and hidden text is not
 * there. Everything that draws or measures the picture reads this, so the
 * preview and the export cannot disagree.
 */
export function shownTimeline(timeline: TimelineDocument): TimelineDocument {
  const hiddenTracks = timeline.tracks.filter(trackIsHidden);
  if (hiddenTracks.length === 0 && timeline.titlesHidden !== true) return timeline;
  const known = shownTimelines.get(timeline);
  if (known !== undefined) return known;
  const unseen = new Set(hiddenTracks.flatMap((track) => track.clips.map((clip) => clip.id)));
  const { titlesHidden, titles, ...rest } = timeline;
  const shown: TimelineDocument = {
    ...rest,
    ...(titles === undefined || titlesHidden === true ? {} : { titles }),
    // A dip to black covers the whole frame, so one on a hidden track would still black out the tracks below.
    transitions: timeline.transitions.filter((transition) => !unseen.has(transition.fromClipId)),
    tracks: timeline.tracks.map((track): TimelineTrack => {
      if (track.kind !== 'video' || track.hidden !== true) return track;
      const { hidden: _hidden, ...picture } = track;
      return { ...picture, clips: picture.clips.map(unseenClip) };
    })
  };
  shownTimelines.set(timeline, shown);
  return shown;
}
