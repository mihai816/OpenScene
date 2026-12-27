import { clipTimelineEndMs } from './timelineClipGeometry';
import { keyframedValue } from './clipKeyframes';
import type { PicturePoint, SourceSize } from './clipFraming';
import type { OutputFrame } from './outputFrame';
import type { PersistedTimelineClip } from './timelineTypes';

/** Where a point of the source file is once the clip is mirrored, and the other way around. */
export const mirroredPoint = <Point extends PicturePoint>(clip: Pick<PersistedTimelineClip, 'effects'>, point: Point): Point => clip.effects.mirrored ? { ...point, x: 1 - point.x } : point;

/**
 * Swap left and right, for footage filmed through a mirror or a front camera.
 *
 * A picture that fills the frame is flipped about the middle of the frame, so whoever stands in the middle stays there.
 * A smaller one, such as a sticker, a face in a corner or a panel row, is flipped where it is.
 */
export function mirrorClip(clip: PersistedTimelineClip, source: SourceSize | null | undefined, frame: OutputFrame, mirrored: boolean): PersistedTimelineClip {
  if (mirrored === (clip.effects.mirrored === true)) return clip;
  const { mirrored: _before, ...effects } = clip.effects, flagged = { ...effects, ...(mirrored ? { mirrored: true as const } : {}) };
  const times = [clip.timelineStartMs, clipTimelineEndMs(clip), ...clip.keyframes.filter(item => item.property === 'scale').map(item => item.timelineTimeMs)];
  const fills = !clip.effects.panel && !clip.effects.mask && Math.min(...times.map(atMs => keyframedValue(clip, 'scale', atMs))) * (source?.width ?? 0) >= frame.width - 1;
  if (!fills) return { ...clip, effects: flagged };
  // Adding zero turns -0 into 0, which a saved project would otherwise lose.
  return { ...clip, effects: { ...flagged, positionX: -effects.positionX + 0 }, keyframes: clip.keyframes.map(item => item.property === 'positionX' ? { ...item, value: -item.value + 0 } : item) };
}
