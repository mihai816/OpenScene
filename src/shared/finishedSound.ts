import { clipSpeed } from './timelineClipGeometry';
import { heardTimeline } from './trackSound';
import { shownTimeline } from './trackVisibility';
import { DEFAULT_CLIP_EFFECTS, type ClipEffects, type PersistedTimelineClip, type TimelineDocument } from './timelineTypes';

/**
 * Whether the clips played as recorded would sound different from the export.
 *
 * A media element can only be made quieter. Everything else the export does to
 * sound has to be rendered to be heard.
 */
export function needsFinishedSound(timeline: TimelineDocument): boolean {
  const { tracks, loudnessLufs } = heardTimeline(timeline);
  const sounding = tracks.filter((track) => track.clips.length > 0);
  if (sounding.length === 0) return false;
  return loudnessLufs !== undefined || sounding.some((track) =>
    (track.kind === 'audio' && !track.mix.muted && ((track.mix.duckDb ?? 0) > 0 || track.mix.pan !== 0 || track.mix.gainDb > 0)) ||
    track.clips.some((clip) => (clip.effects.denoise ?? 0) > 0 || clipSpeed(clip) !== 1));
}

const SOUND_EFFECTS = ['volume', 'speed', 'denoise', 'fadeInMs', 'fadeOutMs', 'easing'] as const satisfies readonly (keyof ClipEffects)[];

/** The edit with everything that cannot be heard left out, so a change to the picture alone keeps the same sound. */
export function finishedSoundTimeline(timeline: TimelineDocument): TimelineDocument {
  const { schemaVersion, tracks, loudnessLufs } = heardTimeline(shownTimeline(timeline));
  const heard = <Clip extends PersistedTimelineClip>(clip: Clip): Clip => ({
    ...clip,
    effects: { ...DEFAULT_CLIP_EFFECTS, ...Object.fromEntries(SOUND_EFFECTS.flatMap((name) => clip.effects[name] === undefined ? [] : [[name, clip.effects[name]]])) },
    keyframes: clip.keyframes.filter((keyframe) => keyframe.property === 'volume')
  });
  return {
    schemaVersion,
    tracks: tracks.map((track) => ({ ...track, clips: track.clips.map(heard) })) as TimelineDocument['tracks'],
    transitions: [],
    ...(loudnessLufs === undefined ? {} : { loudnessLufs })
  };
}
