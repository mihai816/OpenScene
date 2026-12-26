import { isPlainRecord, hasAllowedKeys } from './timelineValidationPrimitives';
import type { TimelineDocument } from './timelineTypes';

/**
 * One row of a frame split into equal horizontal rows.
 *
 * The picture always fills its row: it is enlarged until it covers the row and
 * the rest is cropped away. `focusX`/`focusY` choose which part survives the
 * crop, from 0 (left/top) to 1 (right/bottom). `zoom` moves closer.
 *
 * Rows rather than pixels, so the same project fits any output size and rows
 * can never leave a gap or overlap by a rounding error.
 */
export type ClipPanel = {
  /** 1 is the top row. */
  readonly row: number;
  readonly rows: number;
  readonly focusX: number;
  readonly focusY: number;
  readonly zoom: number;
};

export const CLIP_PANEL_RANGES = {
  rows: { min: 2, max: 4 },
  focus: { min: 0, max: 1 },
  zoom: { min: 1, max: 4 }
} as const;

/** A panel owns placement, so these clip settings have no effect while it is on. */
export const PANEL_REPLACED_EFFECTS = ['scale', 'positionX', 'positionY', 'rotation', 'motionIn', 'motionInMs', 'motionOut', 'motionOutMs', 'motionPreset'] as const;

/** Stacked rows have no source shape of their own; they are made for a phone. */
export const PANEL_OUTPUT_FRAME = Object.freeze({ width: 1080, height: 1920 });

type Frame = { readonly width: number; readonly height: number };
type PanelRect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function parseClipPanel(value: unknown): ClipPanel | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['row', 'rows', 'focusX', 'focusY', 'zoom'])) return null;
  const { row, rows, focusX = 0.5, focusY = 0.5, zoom = 1 } = value;
  if (!within(rows, CLIP_PANEL_RANGES.rows.min, CLIP_PANEL_RANGES.rows.max) || !Number.isInteger(rows)) return null;
  if (!within(row, 1, rows) || !Number.isInteger(row)) return null;
  if (!within(focusX, 0, 1) || !within(focusY, 0, 1) || !within(zoom, CLIP_PANEL_RANGES.zoom.min, CLIP_PANEL_RANGES.zoom.max)) return null;
  return { row, rows, focusX, focusY, zoom };
}

export function clipPanelsEqual(left: ClipPanel | undefined, right: ClipPanel | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.row === right.row && left.rows === right.rows && left.focusX === right.focusX && left.focusY === right.focusY && left.zoom === right.zoom;
}

/** Row edges come from one grid. Even numbers, because H.264 stores colour in 2x2 blocks. */
export function clipPanelRect(panel: ClipPanel, frame: Frame): PanelRect {
  const edge = (row: number): number => row === panel.rows ? frame.height : 2 * Math.round(row * frame.height / panel.rows / 2);
  const y = edge(panel.row - 1);
  return { x: 0, y, width: frame.width, height: edge(panel.row) - y };
}

/** Enlarge to cover the row, then keep the focused part. */
export function clipPanelFilters(panel: ClipPanel, frame: Frame): readonly string[] {
  const { width, height } = clipPanelRect(panel, frame);
  return [
    `scale=w=${Math.ceil(width * panel.zoom / 2) * 2}:h=${Math.ceil(height * panel.zoom / 2) * 2}:force_original_aspect_ratio=increase:force_divisible_by=2`,
    'setsar=1',
    'format=rgba',
    `crop=w=${width}:h=${height}:x='(iw-ow)*${panel.focusX}':y='(ih-oh)*${panel.focusY}'`
  ];
}

export function hasClipPanels(timeline: TimelineDocument): boolean {
  return timeline.tracks.some(track => track.kind === 'video' && track.clips.some(clip => clip.effects.panel !== undefined));
}
