import type { PersistedTimelineClip, TimelineDocument, TimelineTrack } from './timelineTypes';

export function trackIsMuted(track: TimelineTrack): boolean {
  return track.kind === 'audio' ? track.mix.muted : track.muted === true;
}

/** Any solo track silences the ones that are not. A muted track stays silent even when it is solo. */
export function trackIsHeard(timeline: Pick<TimelineDocument, 'tracks'>, track: TimelineTrack): boolean {
  return !trackIsMuted(track) && (track.solo === true || !timeline.tracks.some((candidate) => candidate.solo === true));
}

export function setTrackSound(timeline: TimelineDocument, trackId: string, change: { readonly muted?: boolean; readonly solo?: boolean }): TimelineDocument | null {
  if (!timeline.tracks.some((track) => track.id === trackId)) return null;
  return {
    ...timeline,
    tracks: timeline.tracks.map((track) => {
      if (track.id !== trackId) return track;
      const { solo: wasSolo, ...rest } = track;
      const solo = change.solo ?? wasSolo === true;
      const muted = change.muted ?? trackIsMuted(track);
      if (rest.kind === 'audio') return { ...rest, mix: { ...rest.mix, muted }, ...(solo ? { solo } : {}) };
      const { muted: _muted, ...picture } = rest;
      return { ...picture, ...(muted ? { muted } : {}), ...(solo ? { solo } : {}) };
    })
  };
}

export function silentClip(clip: PersistedTimelineClip): PersistedTimelineClip {
  return { ...clip, effects: { ...clip.effects, volume: 0 }, keyframes: clip.keyframes.filter((keyframe) => keyframe.property !== 'volume') };
}

const heardTimelines = new WeakMap<TimelineDocument, TimelineDocument>();

/**
 * The same edit with mute and solo already applied: a silent video track keeps
 * its picture at volume 0, and a silent audio track is muted. Everything that
 * plays, renders or measures sound reads this, so they cannot disagree.
 */
export function heardTimeline(timeline: TimelineDocument): TimelineDocument {
  if (!timeline.tracks.some((track) => track.solo === true || (track.kind === 'video' && track.muted === true))) return timeline;
  const known = heardTimelines.get(timeline);
  if (known !== undefined) return known;
  const heard: TimelineDocument = {
    ...timeline,
    tracks: timeline.tracks.map((track): TimelineTrack => {
      const audible = trackIsHeard(timeline, track);
      const { solo: _solo, ...rest } = track;
      if (rest.kind === 'audio') return { ...rest, mix: { ...rest.mix, muted: !audible } };
      const { muted: _muted, ...picture } = rest;
      return audible ? picture : { ...picture, clips: picture.clips.map(silentClip) };
    })
  };
  heardTimelines.set(timeline, heard);
  return heard;
}
