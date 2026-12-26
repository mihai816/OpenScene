import { hasAllowedKeys, isPlainRecord } from './timelineValidationPrimitives';

/** A line that fills as the video plays, telling a viewer how much is left. */
export type ProgressBar = { readonly color: string; readonly heightPx: number; readonly edge: 'top' | 'bottom' };
export const PROGRESS_BAR_HEIGHT = { min: 2, max: 80 } as const;
export const DEFAULT_PROGRESS_BAR: ProgressBar = Object.freeze({ color: '#ffffff', heightPx: 12, edge: 'top' });

export function parseProgressBar(value: unknown): ProgressBar | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['color', 'heightPx', 'edge'])) return null;
  const { color, heightPx, edge } = value;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || (edge !== 'top' && edge !== 'bottom')) return null;
  if (typeof heightPx !== 'number' || !Number.isInteger(heightPx) || heightPx < PROGRESS_BAR_HEIGHT.min || heightPx > PROGRESS_BAR_HEIGHT.max) return null;
  return { color, heightPx, edge };
}
