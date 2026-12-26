import type { OutputFrame } from './outputFrame';
import { socialSafeArea } from './socialSafeArea';
import { hasAllowedKeys, isPlainRecord } from './timelineValidationPrimitives';
import type { ClipEffects } from './timelineTypes';

/**
 * Cuts a clip to a circle or a rounded square, such as a round face camera.
 *
 * The shape is measured in the source picture, so it stays on the same face at
 * any size. Once cut, position and rotation belong to the middle of the shape
 * instead of the middle of the picture.
 */
export const CLIP_MASK_SHAPES = ['circle', 'rounded'] as const;
export type ClipMaskShape = (typeof CLIP_MASK_SHAPES)[number];
export type ClipMask = {
  readonly shape: ClipMaskShape;
  /** Width of the shape as a part of the picture's short side. */
  readonly size: number;
  /** Where its middle is in the picture, from 0 (left, top) to 1 (right, bottom). */
  readonly focusX: number;
  readonly focusY: number;
};
export const CLIP_MASK_SIZE = { min: 0.1, max: 1 } as const;
export const DEFAULT_CLIP_MASK: ClipMask = Object.freeze({ shape: 'circle', size: 0.6, focusX: 0.5, focusY: 0.5 });
/** Corner radius of the rounded square, as a part of its width. */
const ROUNDING = 0.18;

type Size = { readonly width: number; readonly height: number };
const within = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export function parseClipMask(value: unknown): ClipMask | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['shape', 'size', 'focusX', 'focusY'])) return null;
  const { shape, size, focusX, focusY } = value;
  if (!(CLIP_MASK_SHAPES as readonly unknown[]).includes(shape) || !within(size, CLIP_MASK_SIZE.min, CLIP_MASK_SIZE.max) || !within(focusX, 0, 1) || !within(focusY, 0, 1)) return null;
  return { shape: shape as ClipMaskShape, size, focusX, focusY };
}

export function clipMasksEqual(left: ClipMask | undefined, right: ClipMask | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.shape === right.shape && left.size === right.size && left.focusX === right.focusX && left.focusY === right.focusY;
}

/** The square of source pixels the shape is cut from. It never reaches past the picture. */
export function clipMaskRect(mask: ClipMask, source: Size): { readonly x: number; readonly y: number; readonly side: number } {
  const side = 2 * Math.floor(Math.min(source.width, source.height) * mask.size / 2);
  const along = (size: number, focus: number): number => Math.min(Math.max(size * focus - side / 2, 0), size - side);
  return { x: along(source.width, mask.focusX), y: along(source.height, mask.focusY), side };
}

/** The same square, worked out by FFmpeg from the file itself. */
export function clipMaskCropFilter({ size, focusX, focusY }: ClipMask): string {
  const side = `2*floor(min(iw,ih)*${size}/2)`;
  return `crop=w='${side}':h='${side}':x='min(max(iw*${focusX}-ow/2,0),iw-ow)':y='min(max(ih*${focusY}-oh/2,0),ih-oh)'`;
}

/** Clears everything outside the shape, with an edge one pixel soft. */
export function clipMaskAlphaFilter({ shape }: ClipMask): string {
  const inside = shape === 'circle' ? 'W/2-hypot(X-(W-1)/2,Y-(H-1)/2)'
    : `W*${ROUNDING}-hypot(max(abs(X-(W-1)/2)-W*${0.5 - ROUNDING},0),max(abs(Y-(H-1)/2)-H*${0.5 - ROUNDING},0))`;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*clip(${inside}+0.5,0,1)'`;
}

/** The shape as a CSS clip, around a middle given in the element's own pixels. */
export function clipMaskCss(shape: ClipMaskShape, side: number, centre: { readonly x: number; readonly y: number }, element: Size): string {
  const px = (value: number): string => `${Number(value.toFixed(3))}px`;
  return shape === 'circle' ? `circle(${px(side / 2)} at ${px(centre.x)} ${px(centre.y)})`
    : `inset(${px(centre.y - side / 2)} ${px(element.width - centre.x - side / 2)} ${px(element.height - centre.y - side / 2)} ${px(centre.x - side / 2)} round ${px(side * ROUNDING)})`;
}

/** Offset from the middle of the picture to the middle of the shape, in source pixels. */
export function clipMaskOffset(mask: ClipMask | undefined, source: Size): { readonly x: number; readonly y: number } {
  if (mask === undefined) return { x: 0, y: 0 };
  const { x, y, side } = clipMaskRect(mask, source);
  return { x: x + side / 2 - source.width / 2, y: y + side / 2 - source.height / 2 };
}

export const MASK_CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
export type MaskCorner = (typeof MASK_CORNERS)[number];
export const MASK_WIDTH = { min: 0.1, max: 1, default: 0.32 } as const;
const CORNER_MARGIN = 0.04;

/** Place a cut shape in a corner of the frame, clear of the buttons social apps draw over vertical video. */
export function maskInCorner(mask: ClipMask, source: Size, frame: OutputFrame, corner: MaskCorner, width: number): Pick<ClipEffects, 'scale' | 'positionX' | 'positionY'> {
  const side = width * frame.width, margin = CORNER_MARGIN * frame.width;
  const area = socialSafeArea(frame) ?? { left: margin, top: margin, right: frame.width - margin, bottom: frame.height - margin };
  const left = corner.endsWith('Left') ? area.left : area.right - side, top = corner.startsWith('top') ? area.top : area.bottom - side;
  return {
    scale: side / clipMaskRect(mask, source).side,
    // A shape wider than the clear area goes as far in as it can without leaving the frame.
    positionX: Math.round(Math.min(Math.max(left, 0), frame.width - side) + side / 2 - frame.width / 2),
    positionY: Math.round(Math.min(Math.max(top, 0), Math.max(0, frame.height - side)) + side / 2 - frame.height / 2)
  };
}
