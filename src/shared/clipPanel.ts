import { isPlainRecord, hasAllowedKeys } from './timelineValidationPrimitives';
import type { ClipEffects, TimelineDocument } from './timelineTypes';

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
  /** Any other place in the frame, as parts of it, such as a column or a large picture next to two small ones. It counts instead of the row. */
  readonly area?: PanelArea;
  /** The side of the frame it slides in from when the clip starts, and out to before the clip ends. */
  readonly enter?: PanelSide;
  readonly leave?: PanelSide;
  readonly focusX: number;
  readonly focusY: number;
  readonly zoom: number;
};

export type PanelArea = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
export const PANEL_SIDES = ['left', 'right', 'top', 'bottom'] as const;
export type PanelSide = (typeof PANEL_SIDES)[number];
/** How long a panel takes to slide in or out. */
export const PANEL_SLIDE_MS = 700;
/** The smallest side of a panel, as a part of the frame. Less than this and nobody sees what is in it. */
const SMALLEST_AREA = 0.15;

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

function parseArea(value: unknown): PanelArea | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['x', 'y', 'width', 'height'])) return null;
  const { x, y, width, height } = value;
  // A third is never exact, so the far edge may miss 1 by a hair.
  if (!within(x, 0, 1) || !within(y, 0, 1) || !within(width, SMALLEST_AREA, 1) || !within(height, SMALLEST_AREA, 1) || x + width > 1.001 || y + height > 1.001) return null;
  return { x, y, width, height };
}

const isSide = (value: unknown): value is PanelSide => (PANEL_SIDES as readonly unknown[]).includes(value);

export function parseClipPanel(value: unknown): ClipPanel | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['row', 'rows', 'half', 'area', 'enter', 'leave', 'focusX', 'focusY', 'zoom'])) return null;
  const { row = 1, rows = 2, half, enter, leave, focusX = 0.5, focusY = 0.5, zoom = 1 } = value;
  if (!within(rows, CLIP_PANEL_RANGES.rows.min, CLIP_PANEL_RANGES.rows.max) || !Number.isInteger(rows)) return null;
  if (!within(row, 1, rows) || !Number.isInteger(row)) return null;
  if (!within(focusX, 0, 1) || !within(focusY, 0, 1) || !within(zoom, CLIP_PANEL_RANGES.zoom.min, CLIP_PANEL_RANGES.zoom.max)) return null;
  if (half !== undefined && half !== 'left' && half !== 'right') return null;
  const area = value.area === undefined ? undefined : parseArea(value.area);
  if (area === null || (enter !== undefined && !isSide(enter)) || (leave !== undefined && !isSide(leave))) return null;
  // A place of its own is not also a row.
  if (value.area === undefined && (value.row === undefined || value.rows === undefined)) return null;
  return { row, rows, ...(half ? { half } : {}), ...(area ? { area } : {}), ...(enter ? { enter } : {}), ...(leave ? { leave } : {}), focusX, focusY, zoom };
}

export function clipPanelsEqual(left: ClipPanel | undefined, right: ClipPanel | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left.row === right.row && left.rows === right.rows && left.half === right.half && left.enter === right.enter && left.leave === right.leave &&
    left.area?.x === right.area?.x && left.area?.y === right.area?.y && left.area?.width === right.area?.width && left.area?.height === right.area?.height &&
    left.focusX === right.focusX && left.focusY === right.focusY && left.zoom === right.zoom;
}

/** Row edges come from one grid. Even numbers, because H.264 stores colour in 2x2 blocks. */
export function clipPanelRect(panel: ClipPanel, frame: Frame): PanelRect {
  if (panel.area) {
    const even = (part: number, side: number): number => part >= 0.999 ? side : 2 * Math.round(part * side / 2), { area } = panel;
    const x = even(area.x, frame.width), y = even(area.y, frame.height);
    return { x, y, width: even(area.x + area.width, frame.width) - x, height: even(area.y + area.height, frame.height) - y };
  }
  const edge = (row: number): number => row === panel.rows ? frame.height : 2 * Math.round(row * frame.height / panel.rows / 2);
  const y = edge(panel.row - 1);
  const middle = 2 * Math.round(frame.width / 4);
  return { x: panel.half === 'right' ? middle : 0, y, width: panel.half === 'left' ? middle : panel.half === 'right' ? frame.width - middle : frame.width, height: edge(panel.row) - y };
}

/** How far a panel starts from its place, just outside the frame on that side. */
function outside(side: PanelSide, rect: PanelRect, frame: Frame): { readonly x: number; readonly y: number } {
  return side === 'left' ? { x: -(rect.x + rect.width), y: 0 } : side === 'right' ? { x: frame.width - rect.x, y: 0 } : side === 'top' ? { x: 0, y: -(rect.y + rect.height) } : { x: 0, y: frame.height - rect.y };
}

type PanelSlide = { readonly from: { readonly x: number; readonly y: number }; readonly startMs: number; readonly ms: number; readonly leaving: boolean };
/** A slide in and one out never meet: each gets at most half of the clip. */
function panelSlides(panel: ClipPanel, frame: Frame, clipMs: number): readonly PanelSlide[] {
  const rect = clipPanelRect(panel, frame), ms = Math.min(PANEL_SLIDE_MS, clipMs / 2);
  return ms <= 0 ? [] : [...(panel.enter ? [{ from: outside(panel.enter, rect, frame), startMs: 0, ms, leaving: false }] : []), ...(panel.leave ? [{ from: outside(panel.leave, rect, frame), startMs: clipMs - ms, ms, leaving: true }] : [])];
}

/** A piece of a clip comes in only where the clip began, and goes out only where it ended. */
export function panelOfPiece(effects: ClipEffects, begins: boolean, ends: boolean): ClipEffects {
  if (!effects.panel || (begins || !effects.panel.enter) && (ends || !effects.panel.leave)) return effects;
  const { enter, leave, ...panel } = effects.panel;
  return { ...effects, panel: { ...panel, ...(begins && enter ? { enter } : {}), ...(ends && leave ? { leave } : {}) } };
}

/** Where a panel is against its place, `elapsedMs` into its clip. It arrives softly and leaves gathering speed. */
export function panelSlideAt(panel: ClipPanel, frame: Frame, elapsedMs: number, clipMs: number): { readonly x: number; readonly y: number } {
  let x = 0, y = 0;
  for (const slide of panelSlides(panel, frame, clipMs)) {
    const share = clamp((elapsedMs - slide.startMs) / slide.ms, 0, 1), part = (slide.leaving ? share : 1 - share) ** 3;
    x += slide.from.x * part; y += slide.from.y * part;
  }
  return { x, y };
}

/** `panelSlideAt` for FFmpeg, in seconds of the timeline. Null where the panel stands still. */
export function panelSlideExprs(panel: ClipPanel, frame: Frame, clipStartMs: number, clipMs: number): { readonly x: string | null; readonly y: string | null } {
  const terms = panelSlides(panel, frame, clipMs).map(({ from, startMs, ms, leaving }) => {
    const share = `clip((t-${((clipStartMs + startMs) / 1000).toFixed(3)})/${(ms / 1000).toFixed(3)},0,1)`;
    return { from, part: `pow(${leaving ? share : `1-${share}`},3)` };
  });
  const along = (side: 'x' | 'y'): string | null => terms.filter(({ from }) => from[side] !== 0).map(({ from, part }) => `(${from[side]}*${part})`).join('+') || null;
  return { x: along('x'), y: along('y') };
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
function visibleShare(panel: Pick<ClipPanel, 'row' | 'rows' | 'half' | 'area' | 'zoom'>, source: Frame, frame: Frame = PANEL_OUTPUT_FRAME): Frame {
  const row = clipPanelRect({ focusX: 0.5, focusY: 0.5, ...panel }, frame);
  const cover = Math.max(row.width / source.width, row.height / source.height) * panel.zoom;
  return { width: Math.min(1, row.width / (source.width * cover)), height: Math.min(1, row.height / (source.height * cover)) };
}

/** Focus values that bring a point of the picture (0..1 from its left and top) as near the row's centre as the crop allows. */
export function panelFocusForPoint(panel: Pick<ClipPanel, 'row' | 'rows' | 'half' | 'area' | 'zoom'>, source: Frame, point: { readonly x: number; readonly y: number }, frame: Frame = PANEL_OUTPUT_FRAME): { focusX: number; focusY: number } {
  const visible = visibleShare(panel, source, frame);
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
