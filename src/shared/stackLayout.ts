import { CLIP_PANEL_RANGES } from './clipPanel';
import { clipTimelineEndMs } from './timelineClipGeometry';
import type { ClipEffects, PersistedTimelineClip, TimelineDocument } from './timelineTypes';

type StackRow = { readonly row: number; readonly rows: number };

/**
 * Which row each clip would take. Clips that play at the same time on different
 * video tracks share the frame, in track order from the top. A clip that plays
 * alone keeps the whole frame. Null means more tracks overlap than there are rows.
 */
function stackRows(timeline: TimelineDocument): ReadonlyMap<string, StackRow> | null {
  const placed = timeline.tracks.flatMap((track, trackIndex) => track.kind === 'video' ? track.clips.map((clip) => ({ clip, trackIndex })) : [])
    .sort((a, b) => a.clip.timelineStartMs - b.clip.timelineStartMs);
  const groups: { endMs: number; members: typeof placed }[] = [];
  for (const entry of placed) {
    const endMs = clipTimelineEndMs(entry.clip), group = groups.at(-1);
    if (group === undefined || entry.clip.timelineStartMs >= group.endMs) groups.push({ endMs, members: [entry] });
    else {
      group.members.push(entry);
      group.endMs = Math.max(group.endMs, endMs);
    }
  }
  const result = new Map<string, StackRow>();
  for (const { members } of groups) {
    const tracks = [...new Set(members.map((entry) => entry.trackIndex))].sort((a, b) => a - b);
    if (tracks.length < CLIP_PANEL_RANGES.rows.min) continue;
    if (tracks.length > CLIP_PANEL_RANGES.rows.max) return null;
    for (const { clip, trackIndex } of members) result.set(clip.id, { row: tracks.indexOf(trackIndex) + 1, rows: tracks.length });
  }
  return result;
}

function withEffects(timeline: TimelineDocument, change: (clip: PersistedTimelineClip) => ClipEffects): TimelineDocument {
  return { ...timeline, tracks: timeline.tracks.map((track) => track.kind === 'video' ? { ...track, clips: track.clips.map((clip) => ({ ...clip, effects: change(clip) })) } : track) };
}

/** Every clip that shares its time with another already has the row it would be given. */
export function isStacked(timeline: TimelineDocument): boolean {
  const rows = stackRows(timeline);
  if (rows === null || rows.size === 0) return false;
  return timeline.tracks.every((track) => track.clips.every((clip) => {
    const place = rows.get(clip.id);
    return place === undefined || (clip.effects.panel?.row === place.row && clip.effects.panel.rows === place.rows && !clip.effects.panel.half && !clip.effects.panel.area);
  }));
}

export type StackResult = { readonly success: true; readonly timeline: TimelineDocument; readonly rows: number } | { readonly success: false; readonly error: string };

/** Shows videos that play at the same time as equal rows. Framing already chosen for a row is kept. */
export function stackVideos(timeline: TimelineDocument): StackResult {
  const rows = stackRows(timeline);
  if (rows === null) return { success: false, error: `Stack fits up to ${CLIP_PANEL_RANGES.rows.max} videos at the same time. Move or remove a track first.` };
  if (rows.size === 0) return { success: false, error: 'Nothing to stack yet. Put 2 to 4 videos on separate tracks so they play at the same time.' };
  return {
    success: true,
    rows: Math.max(...[...rows.values()].map((place) => place.rows)),
    timeline: withEffects(timeline, (clip) => {
      const place = rows.get(clip.id);
      if (place === undefined) return clip.effects;
      const { half: _half, area: _area, enter: _enter, leave: _leave, ...framing } = clip.effects.panel ?? { focusX: 0.5, focusY: 0.5, zoom: 1 };
      return { ...clip.effects, panel: { ...framing, ...place } };
    })
  };
}

export function unstackVideos(timeline: TimelineDocument): TimelineDocument {
  return withEffects(timeline, ({ effects: { panel: _panel, ...effects } }) => effects);
}
