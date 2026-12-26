import { chromaKeySvg } from '../../../shared/chromaKey';
import { CLIP_EFFECT_RANGES } from '../../../shared/timelineTypes';
import { fitScale, type SourceSize } from '../../../shared/clipFraming';
import type { OutputFrame } from '../../../shared/outputFrame';
import { clipColour, isGraded } from '../../../shared/clipColour';
import type { ClipEffects } from '../../../shared/timelineTypes';

const PERCENT_SCALE = 100;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function effectUnitToPercent(value: number): number {
  return Math.round(value * PERCENT_SCALE);
}

export function effectPercentToOpacity(percent: number): ClipEffects['opacity'] {
  return clamp(percent / PERCENT_SCALE, CLIP_EFFECT_RANGES.opacity.min, CLIP_EFFECT_RANGES.opacity.max);
}

export function effectPercentToScale(percent: number): ClipEffects['scale'] {
  return clamp(percent / PERCENT_SCALE, CLIP_EFFECT_RANGES.scale.min, CLIP_EFFECT_RANGES.scale.max);
}

export function effectVolumeToDb(volume: number): number {
  const { min, max } = CLIP_EFFECT_RANGES.volumeDb;
  return Math.round(min + volume * (max - min));
}

export function effectDbToVolume(db: number): ClipEffects['volume'] {
  const { min, max } = CLIP_EFFECT_RANGES.volumeDb;
  return clamp((db - min) / (max - min), CLIP_EFFECT_RANGES.volume.min, CLIP_EFFECT_RANGES.volume.max);
}

export type PreviewGeometry = {
  readonly source: SourceSize | null | undefined;
  readonly output: OutputFrame;
  /** Width of the preview pane, in CSS pixels. Zero until it is measured. */
  readonly paneWidth: number;
};

/**
 * A clip's transform, drawn the way the export draws it.
 *
 * The pane shows media with `object-fit: contain`, so it arrives already scaled
 * to fit the frame. The export starts from the source's own pixels instead, so
 * that fit is divided back out here, and positions are brought from output
 * pixels to pane pixels.
 */
export function effectCssTransform(effects: ClipEffects, geometry?: PreviewGeometry): string {
  const contained = geometry === undefined ? null : fitScale(geometry.source, geometry.output, 'contain');
  const scale = contained === null ? effects.scale : effects.scale / contained;
  const pixel = geometry !== undefined && geometry.paneWidth > 0 ? geometry.paneWidth / geometry.output.width : 1;
  return `translate(${effects.positionX * pixel}px, ${effects.positionY * pixel}px) scale(${scale}) rotate(${effects.rotation}deg)`;
}

/**
 * The grade, as a CSS filter for the program monitor.
 *
 * `brightness` is added in the plan and multiplied in CSS, so the preview shows
 * `1 + b` — the same picture by a different route. Empty when the clip is
 * neutral, which keeps the monitor free of a filter that does nothing.
 */
export function effectCssFilter(effects: ClipEffects): string | undefined {
  const filters: string[] = [];
  const key = chromaKeySvg(effects);
  if (key !== null) filters.push(`url(#${key.id})`);
  if (effects.blur) filters.push(`blur(${effects.blur}px)`);
  if (isGraded(effects)) {
    const colour = clipColour(effects);
    filters.push(`brightness(${1 + colour.brightness}) contrast(${colour.contrast}) saturate(${colour.saturation})`);
    if (colour.hue !== 0) filters.push(`hue-rotate(${colour.hue}deg)`);
  }
  return filters.length ? filters.join(' ') : undefined;
}
