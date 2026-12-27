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
  /** Only this half of the row, so four pictures fit two by two. Absent is the whole row. */
  readonly half?: 'left' | 'right';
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
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['row', 'rows', 'half', 'focusX', 'focusY', 'zoom'])) return null;
  const { row, rows, half, focusX = 0.5, focusY = 0.5, zoom = 1 } = value;
  if (!within(rows, CLIP_PANEL_RANGES.rows.min, CLIP_PANEL_RANGES.rows.max) || !Number.isInteger(rows)) return null;
  if (!within(row, 1, rows) || !Number.isInteger(row)) return null;
  if (!within(focusX, 0, 1) || !within(focusY, 0, 1) || !within(zoom, CLIP_PANEL_RANGES.zoom.min, CLIP_PANEL_RANGES.zoom.max)) return null;
  if (half !== undefined && half !== 'left' && half !== 'right') return null;
  return { row, rows, ...(half ? { half } : {}), focusX, focusY, zoom };
}

export function clipPanelsEqual(left: ClipPanel | undefined, right: ClipPanel | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.row === right.row && left.rows === right.rows && left.half === right.half && left.focusX === right.focusX && left.focusY === right.focusY && left.zoom === right.zoom;
}

/** Row edges come from one grid. Even numbers, because H.264 stores colour in 2x2 blocks. */
export function clipPanelRect(panel: ClipPanel, frame: Frame): PanelRect {
  const edge = (row: number): number => row === panel.rows ? frame.height : 2 * Math.round(row * frame.height / panel.rows / 2);
  const y = edge(panel.row - 1);
  const middle = 2 * Math.round(frame.width / 4);
  return { x: panel.half === 'right' ? middle : 0, y, width: panel.half === 'left' ? middle : panel.half === 'right' ? frame.width - middle : frame.width, height: edge(panel.row) - y };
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

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const rounded = (value: number): number => Math.round(value * 1000) / 1000;

/** How much of the picture shows in its row, as a fraction of the picture on each side. */
function visibleShare(panel: Pick<ClipPanel, 'row' | 'rows' | 'half' | 'zoom'>, source: Frame): Frame {
  const row = clipPanelRect({ focusX: 0.5, focusY: 0.5, ...panel }, PANEL_OUTPUT_FRAME);
  const cover = Math.max(row.width / source.width, row.height / source.height) * panel.zoom;
  return { width: Math.min(1, row.width / (source.width * cover)), height: Math.min(1, row.height / (source.height * cover)) };
}

/** Focus values that bring a point of the picture (0..1 from its left and top) as near the row's centre as the crop allows. */
export function panelFocusForPoint(panel: Pick<ClipPanel, 'row' | 'rows' | 'half' | 'zoom'>, source: Frame, point: { readonly x: number; readonly y: number }): { focusX: number; focusY: number } {
  const visible = visibleShare(panel, source);
  const focus = (centre: number, share: number): number => 1 - share < 0.001 ? 0.5 : rounded(clamp((centre - share / 2) / (1 - share), 0, 1));
  return { focusX: focus(point.x, visible.width), focusY: focus(point.y, visible.height) };
}

/**
 * Move the crop window by a share of the row, so -0.1 shows a tenth more on the left.
 *
 * A picture as wide as its row has nothing hidden to move towards. It is
 * enlarged just enough to make the move real instead of silently doing nothing.
 * Null means the crop is already at that edge.
 */
export function movePanelFraming(panel: ClipPanel, source: Frame, move: { readonly x: number; readonly y: number }): ClipPanel | null {
  const before = visibleShare(panel, source);
  const centre = { x: before.width / 2 + (1 - before.width) * panel.focusX, y: before.height / 2 + (1 - before.height) * panel.focusY };
  const needed = (share: number, middle: number, distance: number): number =>
    distance === 0 || 1 - share > 0.001 ? 1 : share * (Math.abs(distance) + 0.5) / (distance < 0 ? middle : 1 - middle);
  const zoom = rounded(clamp(panel.zoom * Math.max(needed(before.width, centre.x, move.x), needed(before.height, centre.y, move.y)), 1, CLIP_PANEL_RANGES.zoom.max));
  const after = visibleShare({ ...panel, zoom }, source);
  const target = panelFocusForPoint({ ...panel, zoom }, source, { x: centre.x + move.x * after.width, y: centre.y + move.y * after.height });
  const next = {
    ...panel, zoom,
    focusX: move.x === 0 && zoom === panel.zoom ? panel.focusX : target.focusX,
    focusY: move.y === 0 && zoom === panel.zoom ? panel.focusY : target.focusY
  };
  return clipPanelsEqual(next, panel) ? null : next;
}
