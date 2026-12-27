import type { AudioTimelineTrack, TimelineDocument } from './timelineTypes';

export const MAX_EXCLUDED_AUDIO_TRACKS = 64;

/** The audio tracks somebody would hear in the exported file, and so could want to leave out. */
export function exportableAudioTracks(timeline: TimelineDocument): readonly AudioTimelineTrack[] {
  return timeline.tracks.filter((track): track is AudioTimelineTrack => track.kind === 'audio' && track.clips.length > 0 && !track.mix.muted);
}

/**
 * The timeline as one export will render it, or `null` when a named track is not
 * an audio track of this timeline. A wrong name must not quietly export a song
 * somebody asked to leave out.
 */
export function timelineWithoutAudioTracks(timeline: TimelineDocument, excluded: readonly string[]): TimelineDocument | null {
  if (excluded.length === 0) return timeline;
  const audio = new Set(timeline.tracks.filter((track) => track.kind === 'audio').map((track) => track.id));
  if (!excluded.every((id) => audio.has(id))) return null;
  return { ...timeline, tracks: timeline.tracks.filter((track) => !excluded.includes(track.id)) };
}
