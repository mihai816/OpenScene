import type { OutputFrame } from './outputFrame';
import { CLIP_EFFECT_RANGES, type ClipEffects, type MediaAsset } from './timelineTypes';

export const CLIP_FIT_MODES = ['contain', 'cover'] as const;
export type ClipFitMode = (typeof CLIP_FIT_MODES)[number];

export type SourceSize = { readonly width?: number | undefined; readonly height?: number | undefined };

export type ClipFit =
  | { readonly success: true; readonly effects: Pick<ClipEffects, 'scale' | 'positionX' | 'positionY'> }
  | { readonly success: false; readonly error: string };

/**
 * The scale at which a source meets the frame: just inside it, or just over it.
 *
 * The export draws a clip at its own pixel size times its scale, so this is
 * relative to source pixels. Null when the source was never measured.
 */
export function fitScale(source: SourceSize | null | undefined, frame: OutputFrame, mode: ClipFitMode): number | null {
  const width = source?.width, height = source?.height;
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return null;
  const ratios = [frame.width / width, frame.height / height];
  const scale = mode === 'contain' ? Math.min(...ratios) : Math.max(...ratios);
  // FFmpeg truncates to whole pixels, so 1080 × 1.7777… would come out 1919 and
  // leave a black line along the edge. Rounding up by a millionth lands on 1920.
  return Math.ceil(scale * 1_000_000) / 1_000_000;
}

/** The effects that centre a clip in the frame, whole or filling it. */
export function fitClipToFrame(asset: MediaAsset | undefined, frame: OutputFrame, mode: ClipFitMode): ClipFit {
  const scale = fitScale(asset?.metadata, frame, mode);
  if (scale === null) return { success: false, error: 'The source size is unknown, so it cannot be fitted. Open the project in the editor to read it.' };
  if (scale > CLIP_EFFECT_RANGES.scale.max) {
    return { success: false, error: `The source is too small for a ${frame.width}×${frame.height} frame (needs ${scale.toFixed(1)}×, limit ${CLIP_EFFECT_RANGES.scale.max}×).` };
  }
  return { success: true, effects: { scale, positionX: 0, positionY: 0 } };
}
