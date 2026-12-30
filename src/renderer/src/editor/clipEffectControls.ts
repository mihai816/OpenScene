import { chromaKeySvg } from '../../../shared/chromaKey';
import { clipMaskCss, clipMaskOffset, clipMaskRect } from '../../../shared/clipMask';
import { CLIP_EFFECT_RANGES } from '../../../shared/timelineTypes';
import { fitScale, type SourceSize } from '../../../shared/clipFraming';
import type { OutputFrame } from '../../../shared/outputFrame';
import { clipColour, isGraded, type ClipColour } from '../../../shared/clipColour';
import { clipDetailSvg, pictureShortSide } from '../../../shared/clipDetail';
import type { ClipEffects } from '../../../shared/timelineTypes';
import { clipPanelRect, type ClipPanel } from '../../../shared/clipPanel';
import type { CSSProperties } from 'react';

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
  const middle = clipMaskPreview(effects, geometry)?.offset;
  return `translate(${effects.positionX * pixel}px, ${effects.positionY * pixel}px) scale(${scale}) rotate(${effects.rotation}deg)${effects.mirrored ? ' scaleX(-1)' : ''}${middle ? ` translate(${-middle.x}px, ${-middle.y}px)` : ''}`;
}

/** A clip's shape in the pane, where the picture sits contained and centred before it is transformed. */
export function clipMaskPreview(effects: ClipEffects, geometry?: PreviewGeometry): { readonly clipPath: string; readonly offset: { readonly x: number; readonly y: number } } | null {
  const width = geometry?.source?.width, height = geometry?.source?.height;
  const contained = geometry === undefined ? null : fitScale(geometry.source, geometry.output, 'contain');
  if (effects.mask === undefined || effects.panel || geometry === undefined || contained === null || !width || !height || geometry.paneWidth <= 0) return null;
  const pixel = contained * geometry.paneWidth / geometry.output.width, source = { width, height };
  const pane = { width: geometry.paneWidth, height: geometry.paneWidth * geometry.output.height / geometry.output.width };
  const middle = clipMaskOffset(effects.mask, source), offset = { x: middle.x * pixel, y: middle.y * pixel };
  return { offset, clipPath: clipMaskCss(effects.mask.shape, clipMaskRect(effects.mask, source).side * pixel, { x: pane.width / 2 + offset.x, y: pane.height / 2 + offset.y }, pane) };
}

/** The row's place in the frame. Percentages of the export frame, so the pane can be any size; the half pixel closes the seam a fractional edge leaves. */
export function panelRowStyle(panel: ClipPanel, frame: { readonly width: number; readonly height: number }, slide: { readonly positionX: number; readonly positionY: number } = { positionX: 0, positionY: 0 }): CSSProperties {
  const row = clipPanelRect(panel, frame);
  return { position: 'absolute', left: `${(row.x + slide.positionX) / frame.width * 100}%`, width: row.width === frame.width ? '100%' : `calc(${row.width / frame.width * 100}% + 0.5px)`, top: `${(row.y + slide.positionY) / frame.height * 100}%`, height: `calc(${row.height / frame.height * 100}% + 0.5px)`, overflow: 'hidden' };
}

/**
 * The picture inside its row, cropped the way the export crops it.
 *
 * The box is the row enlarged by `zoom`; `cover` fills that box. Offsetting both
 * by the same focus gives (picture - row) * focus, which is FFmpeg's crop offset.
 */
export function panelPictureStyle(panel: ClipPanel, mirrored = false): CSSProperties {
  const focusX = `${panel.focusX * 100}%`, focusY = `${panel.focusY * 100}%`;
  return {
    position: 'absolute', width: `${panel.zoom * 100}%`, height: `${panel.zoom * 100}%`, maxWidth: 'none', maxHeight: 'none',
    // The box is flipped about its own middle, so it sits on the other side to show the same part.
    ...(mirrored ? { transform: 'scaleX(-1)' } : {}), left: `${(1 - panel.zoom) * (mirrored ? 1 - panel.focusX : panel.focusX) * 100}%`, top: `${(1 - panel.zoom) * panel.focusY * 100}%`,
    objectFit: 'cover', objectPosition: `${focusX} ${focusY}`
  };
}

/** Definition and sharpness at the size the pane draws the picture, before its transform enlarges both together. */
export function clipDetailPreview(effects: ClipEffects, geometry?: PreviewGeometry): ReturnType<typeof clipDetailSvg> {
  if (geometry === undefined || geometry.paneWidth <= 0) return null;
  const contained = fitScale(geometry.source, geometry.output, 'contain') ?? 1;
  return clipDetailSvg(effects, pictureShortSide(effects, geometry.source, geometry.output, contained) * geometry.paneWidth / geometry.output.width);
}

/**
 * Brightness, contrast and saturation in CSS, as the export computes them.
 *
 * The export turns brightness `y` into `contrast × y + lift`, on video levels
 * where black is 16 of 255. CSS can only multiply, or pivot around mid grey, so
 * the two are combined to give that same line; which goes first depends on the
 * sign of the lift, so that nothing is cut off halfway. Both strengthen colour
 * as well, which the export does not, so saturation takes that back out.
 */
export function gradeCssFilter({ brightness, contrast, saturation }: Pick<ClipColour, 'brightness' | 'contrast' | 'saturation'>): string {
  const lift = (112 * (1 - contrast) + 256 * brightness) / 219;
  const number = (value: number): number => Number(value.toFixed(4));
  const pivot = 1 - 2 * lift, gain = contrast + 2 * lift;
  const line = lift < 0
    ? `brightness(${number(contrast / pivot)}) contrast(${number(pivot)})`
    : `contrast(${number(gain === 0 ? 1 : contrast / gain)}) brightness(${number(gain)})`;
  return `${line} saturate(${number(saturation / (contrast || 1))})`;
}

/** The export blurs in output pixels, after scaling. CSS blurs in pane pixels, and its transform then enlarges the blur too. */
function blurPixel(effects: ClipEffects, geometry?: PreviewGeometry): number {
  if (geometry === undefined || geometry.paneWidth <= 0) return 1;
  const pixel = geometry.paneWidth / geometry.output.width;
  return effects.panel ? pixel : pixel * (fitScale(geometry.source, geometry.output, 'contain') ?? 1) / effects.scale;
}

/**
 * A clip's look, as a CSS filter for the program monitor. Empty when the clip
 * is neutral, which keeps the monitor free of a filter that does nothing.
 */
export function effectCssFilter(effects: ClipEffects, geometry?: PreviewGeometry): string | undefined {
  const filters: string[] = [];
  const key = chromaKeySvg(effects);
  if (key !== null) filters.push(`url(#${key.id})`);
  if (effects.blur) filters.push(`blur(${Number((effects.blur * blurPixel(effects, geometry)).toFixed(3))}px)`);
  const detail = clipDetailPreview(effects, geometry);
  if (detail !== null) filters.push(`url(#${detail.id})`);
  if (isGraded(effects)) {
    const colour = clipColour(effects);
    filters.push(gradeCssFilter(colour));
    if (colour.hue !== 0) filters.push(`hue-rotate(${colour.hue}deg)`);
  }
  return filters.length ? filters.join(' ') : undefined;
}
