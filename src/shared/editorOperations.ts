import { CLIP_MASK_SIZE, clipMaskOffset, DEFAULT_CLIP_MASK, MASK_CORNERS, MASK_WIDTH, maskInCorner, parseClipMask, type MaskCorner } from './clipMask';
import { RESTYLE_CAPTION_FIELDS, restyleCaptions, type RestyleCaptionsInput } from './captionWords';
import { insertTimelineGap } from './timelineInsertGap';
import { parseTimelineDocument } from './timelineDocumentValidators';
import { addTrack, removeTrack, renameTrack } from './timelineLogic';
import { deleteClip, moveClip, placeClip, reorderClips, splitClip, trimClipLeft, trimClipRight, updateClipEffects } from './timelineClipLogic';
import { clipDurationMs, clipTimelineEndMs } from './timelineClipGeometry';
import { setTrackSound } from './trackSound';
import { setTitlesHidden, setTrackHidden } from './trackVisibility';
import { updateAudioTrackMix, addClipKeyframe, removeClipKeyframe, updateClipKeyframe } from './timelineMetadataLogic';
import { addTitle, removeTitle, updateTitle } from './timelineTitleLogic';
import { CAPTION_ANIMATIONS, applyCaptionPreset, applyTitleAppearanceToAutomaticCaptions, parseTimelineTitleStyle, resolvedTitleStyle, CAPTION_STYLE_PRESETS, type CaptionPresetId } from './captionStyle';
import { CLIP_PANEL_RANGES, PANEL_REPLACED_EFFECTS, movePanelFraming, parseClipPanel } from './clipPanel';
import { visualEffectValues, type VisualEffectPresetId } from './visualEffectPresets';
import { canvasDefaultInputCount } from './canvasBlockCatalog';
import { CANVAS_BLOCK_KINDS, CANVAS_BLOCK_LIMIT, EMPTY_CANVAS_GRAPH, canvasSourceTimeline, connectCanvasInput, type CanvasBlockKind } from './videoCanvasGraph';
import { applyCanvasBlock } from './videoCanvasBlocks';
import { createCanvasTemplate, CANVAS_TEMPLATES, type CanvasTemplateId } from './canvasTemplates';
import { cutNearest, movesAcrossPanel, PANEL_TRANSITION_REFUSAL, removeTransitionAtCut, setTransitionAtCut } from './timelineTransitionLogic';
import { isPlainRecord, hasAllowedKeys } from './timelineValidationPrimitives';
import { CLIP_EFFECT_PROPERTIES, CLIP_EFFECT_RANGES, DEFAULT_CLIP_EFFECTS, KEYFRAME_INTERPOLATIONS, LOUDNESS_RANGE, TRANSITION_TYPES, type ClipKeyframe, type ClipEffectProperty, type MediaAsset, type PersistedTimelineClip, type TimelineDocument, type TransitionType } from './timelineTypes';
import { STILL_DEFAULT_HOLD_MS } from './timelineStills';
import { rampClip } from './clipRetime';
import { DEFAULT_PROGRESS_BAR, parseProgressBar, PROGRESS_BAR_HEIGHT } from './progressBar';
import { mirrorClip, mirroredPoint } from './clipMirror';
import { CLIP_FIT_MODES, fitClipToFrame, followInFrame, punchIn, withoutFramingKeyframes, PUNCH_ZOOM, SHAKE_RANGES, shakeClip, type ClipFitMode, type PathPoint, type PicturePoint } from './clipFraming';
import { OUTPUT_SHAPES, outputFrameFor, parseOutputFrame } from './outputFrame';
import { DEFAULT_TITLE_SHADOW, isTitleFontFamily, TITLE_FONT_FAMILIES, UNKNOWN_TITLE_FONT } from './titleTypography';
import { CANVAS_LAYOUT_MODES, layoutCanvas, type CanvasLayoutMode } from './canvasLayout';

export const EDITOR_OPERATION_FIELDS = {
  'timeline.insertGap': ['atMs', 'durationMs', 'idPrefix'],
  'canvas.add': ['id', 'kind', 'inputCount', 'x', 'y', 'settings'], 'canvas.configure': ['id', 'settings'],
  'canvas.connect': ['fromId', 'toId', 'input'], 'canvas.disconnect': ['id', 'input'], 'canvas.remove': ['id'],
  'canvas.inputs': ['id', 'inputCount'], 'canvas.move': ['id', 'x', 'y'], 'canvas.template': ['templateId', 'prefix', 'sourceIds'],
  'canvas.apply': ['id'], 'canvas.refreshSources': [],
  'canvas.layout': ['mode', 'ids'],
  'clip.add': ['id', 'assetId', 'trackId', 'startMs', 'sourceStartMs', 'sourceEndMs'],
  'output.set': ['shape', 'width', 'height'], 'clip.fit': ['clipId', 'mode', 'pointX', 'pointY', 'path'], 'clip.punch': ['clipId', 'atMs', 'endMs', 'zoom', 'pointX', 'pointY', 'rampMs'], 'timeline.progressBar': ['color', 'heightPx', 'edge'], 'clip.ramp': ['clipId', 'id', 'atMs', 'endMs', 'speed', 'rampMs'], 'clip.shake': ['clipId', 'atMs', 'durationMs', 'strength'],
  'clip.reorder': ['clipIds'], 'clip.move': ['clipId', 'trackId', 'startMs'], 'clip.duplicate': ['clipId', 'id', 'trackId', 'startMs'], 'clip.delete': ['clipId'],
  'clip.split': ['clipId', 'id', 'atMs'], 'clip.trim': ['clipId', 'edge', 'atMs'], 'clip.effects': ['clipId', 'effects'], 'clip.panel': ['clipId', 'row', 'rows', 'half', 'area', 'enter', 'leave', 'focusX', 'focusY', 'zoom', 'remove'], 'panel.reframe': ['row', 'moveX', 'moveY', 'zoom'], 'clip.mask': ['clipId', 'shape', 'focusX', 'focusY', 'size', 'corner', 'width'], 'clip.mirror': ['clipId', 'mirrored'], 'clip.look': ['clipId', 'preset', 'amount'],
  'clip.keyframe.add': ['clipId', 'keyframe'], 'clip.keyframe.update': ['clipId', 'property', 'atMs', 'keyframe'], 'clip.keyframe.remove': ['clipId', 'property', 'atMs'],
  'track.add': ['id', 'kind', 'name'], 'track.remove': ['trackId'], 'track.rename': ['trackId', 'name'], 'track.mix': ['trackId', 'mix'], 'track.sound': ['trackId', 'muted', 'solo'], 'track.visibility': ['trackId', 'hidden'], 'track.reorder': ['trackIds'],
  'title.add': ['id', 'atMs', 'text', 'changes'], 'title.update': ['titleId', 'changes'], 'title.remove': ['titleId'], 'title.visibility': ['hidden'], 'title.preset': ['titleId', 'preset'], 'title.applyCaptions': ['titleId'], 'captions.restyle': RESTYLE_CAPTION_FIELDS,
  'audio.loudness': ['lufs'],
  'transition.set': ['atMs', 'type', 'durationMs'], 'transition.remove': ['atMs']
} as const;
export type EditorOperationName = keyof typeof EDITOR_OPERATION_FIELDS;
export const EDITOR_OPERATION_NAMES = Object.keys(EDITOR_OPERATION_FIELDS) as EditorOperationName[];

/** Correct operations for the edits people ask for most. IDs are placeholders. */
export const EDITOR_OPERATION_EXAMPLES: Partial<Record<keyof typeof EDITOR_OPERATION_FIELDS, Readonly<Record<string, unknown>>>> = {
  'clip.trim': { action: 'clip.trim', clipId: 'existing-clip-id', edge: 'right', atMs: 3000 },
  'clip.move': { action: 'clip.move', clipId: 'existing-clip-id', trackId: 'existing-track-id', startMs: 2000 },
  'clip.fit': { action: 'clip.fit', clipId: 'existing-clip-id', mode: 'cover' },
  'output.set': { action: 'output.set', shape: 'portrait' },
  'clip.panel': { action: 'clip.panel', clipId: 'existing-clip-id', row: 2, rows: 3, focusX: 0.4 },
  'panel.reframe': { action: 'panel.reframe', row: 2, moveX: -0.1 },
  'clip.mask': { action: 'clip.mask', clipId: 'existing-clip-id', shape: 'circle', focusX: 0.5, focusY: 0.3, corner: 'bottomRight' },
  'clip.mirror': { action: 'clip.mirror', clipId: 'existing-clip-id' },
  'clip.reorder': { action: 'clip.reorder', clipIds: ['third-clip-id', 'first-clip-id', 'second-clip-id'] },
  'clip.split': { action: 'clip.split', clipId: 'existing-clip-id', id: 'new-right-clip-id', atMs: 5000 },
  'clip.delete': { action: 'clip.delete', clipId: 'existing-clip-id' },
  'clip.duplicate': { action: 'clip.duplicate', clipId: 'existing-clip-id', id: 'new-clip-id', startMs: 30000 },
  'clip.add': { action: 'clip.add', id: 'new-clip-id', assetId: 'existing-asset-id', trackId: 'existing-track-id', startMs: 0, sourceStartMs: 0, sourceEndMs: 5000 },
  'clip.effects': { action: 'clip.effects', clipId: 'existing-clip-id', effects: { volume: 0.5, fadeInMs: 500 } },
  'title.add': { action: 'title.add', id: 'new-title-id', atMs: 2000, text: 'Hello' },
  'title.update': { action: 'title.update', titleId: 'existing-title-id', changes: { text: 'New text', timelineStartMs: 2000, timelineEndMs: 4000 } },
  'title.remove': { action: 'title.remove', titleId: 'existing-title-id' },
  'track.add': { action: 'track.add', id: 'new-track-id', kind: 'video', name: 'Overlay' },
  'transition.set': { action: 'transition.set', atMs: 5000, type: 'crossfade', durationMs: 400 },
  'timeline.insertGap': { action: 'timeline.insertGap', atMs: 0, durationMs: 4000, idPrefix: 'gap' }
};

export type EditorOperationIssue = {
  readonly code: 'missing_action' | 'unknown_action' | 'unsupported_fields' | 'invalid_field';
  readonly operationIndex: number;
  readonly path: string;
  readonly allowed?: readonly string[];
  readonly expected?: string;
};

type OperationInputIssue = Omit<EditorOperationIssue, 'operationIndex' | 'path'> & { readonly field?: string };

class OperationInputError extends Error {
  constructor(message: string, readonly issue: OperationInputIssue) { super(message); }
}

function badField(message: string, field: string | undefined, expected: string): never {
  if (field) throw new OperationInputError(message, { code: 'invalid_field', field, expected });
  throw new Error(message);
}

function id(value: unknown, field?: string): string {
  if (typeof value !== 'string' || value.length > 128 || !/^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)) {
    return badField('Use an existing or unique opaque id (up to 128 characters).', field, 'opaque identifier');
  }
  return value;
}
function number(value: unknown, fallback?: number, field?: string): number {
  if (value === undefined && fallback !== undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) return badField('A finite numeric value is required.', field, 'finite number');
  return value;
}
const MASK_STAYS = 'This clip is cut to a shape. Use clip.mask with corner, width, focusX, focusY or size to place it.';
const PANEL_STAYS = 'This clip fills a panel row, and moving it would cover the rows next to it. Use clip.panel with focusX, focusY or zoom to reframe it.';
/** A place in the source picture, or null when neither side was given. */
function picturePoint(value: Record<string, unknown>): PicturePoint | null {
  if (value.pointX === undefined && value.pointY === undefined) return null;
  const x = number(value.pointX, 0.5, 'pointX'), y = number(value.pointY, 0.5, 'pointY');
  if (x < 0 || x > 1 || y < 0 || y > 1) return badField('pointX and pointY run from 0 (left, top) to 1 (right, bottom) of the picture.', x < 0 || x > 1 ? 'pointX' : 'pointY', 'number from 0 to 1');
  return { x, y };
}
function subjectPath(value: unknown): readonly PathPoint[] {
  if (!Array.isArray(value) || value.length > 64) return badField('Give path as a list of up to 64 points.', 'path', 'list of {atMs,pointX,pointY}');
  return value.map((entry) => {
    const point = record(entry, 'path');
    if (!hasAllowedKeys(point, ['atMs', 'pointX', 'pointY'])) return badField('Each path point takes atMs, pointX and pointY.', 'path', 'list of {atMs,pointX,pointY}');
    return { atMs: number(point.atMs, undefined, 'path'), ...(picturePoint(point) ?? { x: 0.5, y: 0.5 }) };
  });
}
function replaceClip(timeline: TimelineDocument, next: PersistedTimelineClip | string): TimelineDocument {
  if (typeof next === 'string') throw new Error(next);
  return { ...timeline, tracks: timeline.tracks.map(track => track.clips.some(clip => clip.id === next.id)
    ? { ...track, clips: track.clips.map(clip => clip.id === next.id ? next : clip) } : track) };
}
function record(value: unknown, field?: string): Record<string, unknown> {
  if (!isPlainRecord(value)) return badField('An object is required.', field, 'object');
  return value;
}
function updateTitleChanges(timeline: TimelineDocument, titleId: string, raw: unknown): TimelineDocument | null {
  const title = timeline.titles?.find(title => title.id === titleId);
  if (!title) throw new Error('Choose an existing title.');
  const changes = record(raw);
  if (!hasAllowedKeys(changes, ['text', 'timelineStartMs', 'timelineEndMs', 'sizePx', 'color', 'positionX', 'positionY', 'style'])) throw new Error('Unknown title setting.');
  if (changes.style !== undefined) {
    const incoming = record(changes.style), previous = resolvedTitleStyle(title);
    if (incoming.fontFamily !== undefined && !isTitleFontFamily(incoming.fontFamily)) throw new Error(UNKNOWN_TITLE_FONT);
    const style = parseTimelineTitleStyle({ ...previous, ...incoming,
      ...(incoming.shadow === undefined ? {} : { shadow: { ...(previous.shadow ?? DEFAULT_TITLE_SHADOW), ...record(incoming.shadow) } }) });
    if (!style) throw new Error('Invalid typography settings.');
    return updateTitle(timeline, titleId, { ...changes, style });
  }
  return updateTitle(timeline, titleId, changes);
}

/** One atomic, bounded command surface for the UI and both agents. Nothing is persisted here. */
export function applyEditorOperations(timeline: TimelineDocument, operations: readonly unknown[], assets: readonly MediaAsset[] = []):
  { readonly success: true; readonly timeline: TimelineDocument; readonly outputIds: readonly string[] } |
  { readonly success: false; readonly error: string; readonly operationIndex?: number; readonly issue?: EditorOperationIssue } {
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 64) return { success: false, error: 'Use between 1 and 64 operations.' };
  let next = timeline;
  const outputIds: string[] = [];
  try {
    for (const [index, raw] of operations.entries()) {
      try {
        const op = record(raw);
        const failure = 'Unknown operation or unsupported fields.';
        if (!Object.hasOwn(op, 'action')) {
          throw new OperationInputError(failure, { code: 'missing_action', field: 'action', allowed: EDITOR_OPERATION_NAMES });
        }
        if (typeof op.action !== 'string') {
          throw new OperationInputError(failure, { code: 'invalid_field', field: 'action', expected: 'string' });
        }
        if (!Object.hasOwn(EDITOR_OPERATION_FIELDS, op.action)) {
          throw new OperationInputError(failure, { code: 'unknown_action', field: 'action', allowed: EDITOR_OPERATION_NAMES });
        }
        const action = op.action as keyof typeof EDITOR_OPERATION_FIELDS;
        const allowed = ['action', ...EDITOR_OPERATION_FIELDS[action]];
        if (!hasAllowedKeys(op, allowed)) throw new OperationInputError(failure, { code: 'unsupported_fields', allowed });
        const graph = next.canvas ?? EMPTY_CANVAS_GRAPH;
        let changed: TimelineDocument | null = null;
        const findClip = () => {
          const clipId = id(op.clipId, 'clipId');
          for (const track of next.tracks) { const clip = track.clips.find(clip => clip.id === clipId); if (clip) return { clip, track }; }
          throw new Error('Choose an existing timeline clip.');
        };
        switch (action) {
          case 'timeline.insertGap': {
            changed = insertTimelineGap(next, number(op.atMs), number(op.durationMs), id(op.idPrefix)); break;
          }
          case 'canvas.layout': {
            if (op.ids !== undefined && (!Array.isArray(op.ids) || op.ids.some(value => typeof value !== 'string'))) throw new Error('List existing node ids.');
            changed = { ...next, canvas: layoutCanvas(next, graph, op.mode as CanvasLayoutMode, op.ids as string[] | undefined) }; break;
          }
          case 'canvas.add': {
            const kind = op.kind as CanvasBlockKind, blockId = id(op.id);
            if (!CANVAS_BLOCK_KINDS.includes(kind) || graph.blocks.length >= CANVAS_BLOCK_LIMIT || graph.blocks.some(block => block.id === blockId) || canvasSourceTimeline(next, graph).tracks.some(track => track.clips.some(clip => clip.id === blockId))) throw new Error('Choose a supported block and a unique id, within the block limit.');
            changed = { ...next, canvas: { ...graph, blocks: [...graph.blocks, { id: blockId, kind, inputCount: number(op.inputCount, canvasDefaultInputCount(kind)), position: { x: number(op.x, 380), y: number(op.y, 48) }, ...(op.settings === undefined ? {} : { settings: record(op.settings) as Record<string, number | string> }) }] } };
            outputIds.push(blockId); break;
          }
          case 'canvas.configure': case 'canvas.move': case 'canvas.inputs': {
            const block = graph.blocks.find(block => block.id === id(op.id));
            if (!block) {
              if (action !== 'canvas.move' || !canvasSourceTimeline(next, graph).tracks.some(track => track.clips.some(clip => clip.id === op.id))) throw new Error('Choose an existing block or source node.');
              changed = { ...next, canvas: { ...graph, sourcePositions: { ...graph.sourcePositions, [id(op.id)]: { x: number(op.x), y: number(op.y) } } } }; break;
            }
            const updated = action === 'canvas.configure' ? { ...block, settings: { ...block.settings, ...record(op.settings) } as Record<string, number | string> }
              : action === 'canvas.move' ? { ...block, position: { x: number(op.x), y: number(op.y) } } : { ...block, inputCount: number(op.inputCount) };
            changed = { ...next, canvas: { ...graph, blocks: graph.blocks.map(item => item.id === block.id ? updated : item), connections: graph.connections.filter(edge => edge.toId !== block.id || edge.input < updated.inputCount) } }; break;
          }
          case 'canvas.connect': {
            const result = connectCanvasInput(next, graph, { fromId: id(op.fromId), toId: id(op.toId), input: number(op.input) });
            if (!result.success) throw new Error(result.error);
            changed = { ...next, canvas: result.graph }; break;
          }
          case 'canvas.disconnect': case 'canvas.remove': {
            const blockId = id(op.id);
            const block = graph.blocks.find(block => block.id === blockId);
            if (!block) throw new Error('Choose an existing block.');
            const input = action === 'canvas.disconnect' ? number(op.input) : undefined;
            if (input !== undefined && (!Number.isInteger(input) || input < 0 || input >= block.inputCount)) {
              throw new Error('Choose an input on an existing block.');
            }
            changed = { ...next, canvas: { ...graph, blocks: action === 'canvas.remove' ? graph.blocks.filter(block => block.id !== blockId) : graph.blocks,
              connections: graph.connections.filter(edge => action === 'canvas.remove' ? edge.toId !== blockId && edge.fromId !== blockId : edge.toId !== blockId || edge.input !== input) } }; break;
          }
          case 'canvas.template': {
            if (op.sourceIds !== undefined && (!Array.isArray(op.sourceIds) || op.sourceIds.some(value => typeof value !== 'string'))) throw new Error('Source ids must be an array.');
            const prefix = id(op.prefix); if (prefix.length > 100) throw new Error('Use a workflow prefix of up to 100 characters.');
            const result = createCanvasTemplate(next, graph, op.templateId as CanvasTemplateId, prefix, op.sourceIds as string[] | undefined);
            changed = { ...next, canvas: result.graph }; outputIds.push(result.rootId); break;
          }
          case 'canvas.apply': {
            const result = applyCanvasBlock(next, graph, id(op.id)); if (!result.success) throw new Error(result.error); changed = result.timeline; break;
          }
          case 'canvas.refreshSources': { const { canvas: _canvas, ...sourceTimeline } = next; changed = { ...next, canvas: { ...graph, sourceTimeline } }; break; }
          case 'clip.delete': { const { clip } = findClip(); changed = deleteClip(next, clip.id); break; }
          case 'clip.reorder': {
            const clipIds = op.clipIds;
            if (!Array.isArray(clipIds) || !clipIds.length) throw new OperationInputError('List the clip ids in their new order.', { code: 'invalid_field', field: 'clipIds', expected: 'list of clip ids' });
            const track = next.tracks.find(track => track.clips.some(clip => clip.id === clipIds[0]));
            if (!track) throw new Error('Choose existing timeline clips.');
            const present = track.clips.map(clip => clip.id), missing = present.filter(clipId => !clipIds.includes(clipId));
            if (missing.length) throw new Error(`List every clip on the track once. Missing: ${missing.join(', ')}. Delete a clip first to leave it out.`);
            if (clipIds.length !== present.length || new Set(clipIds).size !== present.length) throw new Error(`List each clip of one track exactly once. This track has: ${present.join(', ')}.`);
            // Measured before this batch, so deleting the opening clip does not leave black in its place.
            const startedMs = Math.min(...(timeline.tracks.find(candidate => candidate.id === track.id)?.clips ?? []).map(clip => clip.timelineStartMs));
            changed = reorderClips(next, track.id, clipIds as string[], startedMs); break;
          }
          case 'clip.move': changed = moveClip(next, { clipId: id(op.clipId, 'clipId'), targetTrackId: id(op.trackId, 'trackId'), timelineStartMs: number(op.startMs, undefined, 'startMs') }); break;
          case 'clip.split': changed = splitClip(next, { clipId: id(op.clipId), rightClipId: id(op.id), atMs: number(op.atMs) }); break;
          case 'clip.trim': {
            if (op.edge !== 'left' && op.edge !== 'right') {
              throw new OperationInputError('Choose the left or right trim edge.', { code: 'invalid_field', field: 'edge', allowed: ['left', 'right'] });
            }
            const clipId = id(op.clipId, 'clipId');
            const atMs = number(op.atMs, undefined, 'atMs');
            changed = op.edge === 'left' ? trimClipLeft(next, { clipId, timelineStartMs: atMs }) : trimClipRight(next, { clipId, timelineEndMs: atMs }); break;
          }
          case 'clip.effects': {
            const { clip } = findClip(), effects = record(op.effects, 'effects');
            const replaced = clip.effects.panel === undefined ? undefined : PANEL_REPLACED_EFFECTS.find(key => Object.hasOwn(effects, key));
            if (replaced) badField(`This clip fills a panel row, so ${replaced} has no effect. Use clip.panel with focusX, focusY or zoom to reframe it.`, 'effects', 'settings other than placement');
            changed = updateClipEffects(next, { clipId: clip.id, effects }); break;
          }
          case 'clip.panel': {
            const { clip, track } = findClip();
            if (track.kind !== 'video') badField('Only a picture clip can fill a panel row.', 'clipId', 'clip on a video track');
            if (op.remove !== undefined) {
              if (op.remove !== true || Object.keys(op).length !== 3) badField('Send remove: true on its own to take the clip out of its row.', 'remove', 'true');
              changed = updateClipEffects(next, { clipId: clip.id, effects: { panel: undefined } }); break;
            }
            const panel = parseClipPanel({ ...clip.effects.panel, ...Object.fromEntries(['row', 'rows', 'half', 'area', 'enter', 'leave', 'focusX', 'focusY', 'zoom'].filter(key => op[key] !== undefined).map(key => [key, op[key] === 'none' ? undefined : op[key]])),
              // Naming a row takes the clip out of a place of its own.
              ...(op.row !== undefined && op.area === undefined ? { area: undefined } : {}) });
            if (!panel) badField(`Use rows ${CLIP_PANEL_RANGES.rows.min} to ${CLIP_PANEL_RANGES.rows.max}, row 1 (top) to rows, half left, right or none, or area {x, y, width, height} as parts of the frame that stay inside it, enter and leave left, right, top, bottom or none, focusX and focusY 0 to 1, and zoom ${CLIP_PANEL_RANGES.zoom.min} to ${CLIP_PANEL_RANGES.zoom.max}.`, 'row', 'panel row inside rows');
            changed = updateClipEffects(next, { clipId: clip.id, effects: { panel } }); break;
          }
          case 'clip.mask': {
            const { clip, track } = findClip(), source = assets.find(asset => asset.id === clip.assetId)?.metadata;
            if (track.kind !== 'video') badField('Only a picture clip can be cut to a shape.', 'clipId', 'clip on a video track');
            if (clip.effects.panel) badField(PANEL_STAYS, 'clipId', 'clip that is not in a panel');
            if (!source?.width || !source.height) throw new Error('The source size is unknown, so it cannot be cut to a shape. Open the project in the editor to read it.');
            const size = { width: source.width, height: source.height };
            const mask = op.shape === 'none' ? undefined : parseClipMask({ ...DEFAULT_CLIP_MASK, ...clip.effects.mask, ...Object.fromEntries(['shape', 'focusX', 'focusY', 'size'].filter(key => op[key] !== undefined).map(key => [key, op[key]])) });
            if (mask === null) badField(`Use shape circle, rounded or none, focusX and focusY from 0 to 1, and size from ${CLIP_MASK_SIZE.min} to ${CLIP_MASK_SIZE.max}.`, 'shape', 'circle, rounded or none');
            if (mask && (op.corner !== undefined || op.width !== undefined)) {
              const width = number(op.width, MASK_WIDTH.default, 'width'), corner = op.corner ?? 'bottomRight';
              if (!(MASK_CORNERS as readonly unknown[]).includes(corner)) badField(`Use corner ${MASK_CORNERS.join(', ')}.`, 'corner', 'corner of the frame');
              if (width < MASK_WIDTH.min || width > MASK_WIDTH.max) badField(`width runs from ${MASK_WIDTH.min} to ${MASK_WIDTH.max} of the frame.`, 'width', 'number from 0.1 to 1');
              const placed = maskInCorner(mask, size, outputFrameFor({ timeline: next, assets }), corner as MaskCorner, width);
              if (placed.scale > CLIP_EFFECT_RANGES.scale.max) throw new Error('That part of the picture is too small to show so large. Use a larger size or a smaller width.');
              changed = replaceClip(next, withoutFramingKeyframes(clip));
              changed = updateClipEffects(changed, { clipId: clip.id, effects: { mask, ...placed } }); break;
            }
            // The shape brings its own middle, so the picture is moved to stay where it was.
            const before = clipMaskOffset(clip.effects.mask, size), after = clipMaskOffset(mask, size);
            changed = updateClipEffects(next, { clipId: clip.id, effects: { mask, positionX: Math.round(clip.effects.positionX + (after.x - before.x) * clip.effects.scale), positionY: Math.round(clip.effects.positionY + (after.y - before.y) * clip.effects.scale) } }); break;
          }
          case 'clip.mirror': {
            const { clip, track } = findClip();
            if (track.kind !== 'video') badField('Only a picture clip can be mirrored.', 'clipId', 'clip on a video track');
            if (op.mirrored !== undefined && typeof op.mirrored !== 'boolean') badField('mirrored is true or false. Leave it out to swap left and right.', 'mirrored', 'true or false');
            changed = replaceClip(next, mirrorClip(clip, assets.find(asset => asset.id === clip.assetId)?.metadata, outputFrameFor({ timeline: next, assets }), op.mirrored ?? true)); break;
          }
          case 'panel.reframe': {
            const row = number(op.row, undefined, 'row'), moveX = number(op.moveX, 0, 'moveX'), moveY = number(op.moveY, 0, 'moveY');
            const clips = next.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips).filter(clip => clip.effects.panel?.row === row);
            if (clips.length === 0) badField('No clip fills that row. Row 1 is the top.', 'row', 'row used by a clip');
            if (Math.abs(moveX) > 1 || Math.abs(moveY) > 1) badField('Use moveX and moveY from -1 to 1. -0.1 is slightly left or up.', 'moveX', 'number from -1 to 1');
            if (moveX === 0 && moveY === 0 && op.zoom === undefined) badField('Send moveX, moveY or zoom.', 'moveX', 'a change to the framing');
            let moved = false;
            changed = next;
            for (const clip of clips) {
              const zoomed = parseClipPanel({ ...clip.effects.panel, ...(op.zoom === undefined ? {} : { zoom: op.zoom }) });
              if (!zoomed) badField(`Use zoom ${CLIP_PANEL_RANGES.zoom.min} to ${CLIP_PANEL_RANGES.zoom.max}.`, 'zoom', 'number from 1 to 4');
              const { width, height } = assets.find(asset => asset.id === clip.assetId)?.metadata ?? {};
              if (!width || !height) throw new Error('Read the video size before reframing its panel.');
              const panel = moveX === 0 && moveY === 0 ? zoomed : movePanelFraming(zoomed, { width, height }, { x: clip.effects.mirrored ? -moveX : moveX, y: moveY }) ?? zoomed;
              if (panel.focusX !== clip.effects.panel!.focusX || panel.focusY !== clip.effects.panel!.focusY || panel.zoom !== clip.effects.panel!.zoom) moved = true;
              changed = changed && updateClipEffects(changed, { clipId: clip.id, effects: { panel } });
            }
            if (!moved) badField('That row already shows the edge of the picture in that direction.', 'moveX', 'a direction with hidden picture');
            break;
          }
          case 'clip.keyframe.add': case 'clip.keyframe.update': case 'clip.keyframe.remove': {
            const clipId = id(op.clipId);
            if (action !== 'clip.keyframe.add' && !CLIP_EFFECT_PROPERTIES.includes(op.property as ClipEffectProperty)) throw new Error('Choose a supported animated property.');
            if (action === 'clip.keyframe.remove') changed = removeClipKeyframe(next, { clipId, property: op.property as ClipEffectProperty, timelineTimeMs: number(op.atMs) });
            else {
              const keyframe = record(op.keyframe);
              if (!hasAllowedKeys(keyframe, ['timelineTimeMs', 'property', 'value', 'interpolation'])) throw new Error('Invalid keyframe fields.');
              changed = action === 'clip.keyframe.add' ? addClipKeyframe(next, { clipId, keyframe: keyframe as unknown as ClipKeyframe })
                : updateClipKeyframe(next, { clipId, property: op.property as ClipEffectProperty, timelineTimeMs: number(op.atMs), keyframe: keyframe as unknown as ClipKeyframe });
            } break;
          }
          case 'audio.loudness': {
            const { loudnessLufs: _loudness, ...rest } = next;
            if (op.lufs === null) { changed = rest; break; }
            const lufs = number(op.lufs);
            if (lufs < LOUDNESS_RANGE.min || lufs > LOUDNESS_RANGE.max) throw new Error(`Use ${LOUDNESS_RANGE.min} to ${LOUDNESS_RANGE.max} LUFS, or null to leave levels as mixed.`);
            changed = { ...rest, loudnessLufs: lufs }; break;
          }
          case 'output.set': {
            const { output: _output, ...rest } = next;
            if (op.shape !== undefined) {
              if (op.width !== undefined || op.height !== undefined) throw new Error('Give either a shape or width and height, not both.');
              if (op.shape === 'source') { changed = rest; break; }
              if (typeof op.shape !== 'string' || !Object.hasOwn(OUTPUT_SHAPES, op.shape)) throw new Error(`Choose a shape: ${Object.keys(OUTPUT_SHAPES).join(', ')} or source.`);
              changed = { ...rest, output: OUTPUT_SHAPES[op.shape as keyof typeof OUTPUT_SHAPES] }; break;
            }
            const output = parseOutputFrame({ width: op.width, height: op.height });
            if (!output) throw new Error('Give a shape, or an even width and height from 16 to 7680 pixels.');
            changed = { ...rest, output }; break;
          }
          case 'clip.fit': {
            if (!CLIP_FIT_MODES.includes(op.mode as ClipFitMode)) throw new Error('Choose contain (whole picture) or cover (fill the frame).');
            if (op.clipId !== undefined && findClip().clip.effects.panel) badField('This clip fills a panel row, which already crops it to fit. Use clip.panel with focusX, focusY or zoom to reframe it.', 'clipId', 'clip that is not in a panel');
            const clips = op.clipId === undefined ? next.tracks.flatMap(track => track.kind === 'video' ? track.clips.filter(clip => !clip.effects.panel && !clip.effects.mask) : []) : [findClip().clip];
            if (op.clipId !== undefined && clips[0]?.effects.mask) badField(MASK_STAYS, 'clipId', 'clip that is not cut to a shape');
            if (!clips.length) throw new Error('Add a video clip before fitting.');
            const frame = outputFrameFor({ timeline: next, assets }), point = picturePoint(op);
            if (op.path !== undefined) {
              if (op.clipId === undefined || point) throw new Error('A path follows the subject of one clip: give clipId and path, without pointX or pointY.');
              const { clip } = findClip();
              changed = replaceClip(next, followInFrame(clip, assets.find(asset => asset.id === clip.assetId), frame, op.mode as ClipFitMode, subjectPath(op.path))); break;
            }
            changed = next;
            for (const clip of clips) {
              if (point) changed = changed && replaceClip(changed, withoutFramingKeyframes(clip));
              const fit = fitClipToFrame(assets.find(asset => asset.id === clip.assetId), frame, op.mode as ClipFitMode, point ? mirroredPoint(clip, point) : undefined);
              if (!fit.success) throw new Error(`Clip ${clip.id}: ${fit.error}`);
              changed = changed && updateClipEffects(changed, { clipId: clip.id, effects: fit.effects });
            } break;
          }
          case 'clip.punch': {
            const { clip, track } = findClip();
            if (track.kind !== 'video') throw new Error('Choose a video clip to punch in on.');
            if (clip.effects.panel) badField(PANEL_STAYS, 'clipId', 'clip that is not in a panel');
            if (clip.effects.mask) badField(MASK_STAYS, 'clipId', 'clip that is not cut to a shape');
            const atMs = number(op.atMs, undefined, 'atMs'), zoom = number(op.zoom, 1.2, 'zoom');
            if (zoom < PUNCH_ZOOM.min || zoom > PUNCH_ZOOM.max) return badField(`zoom runs from ${PUNCH_ZOOM.min} to ${PUNCH_ZOOM.max}.`, 'zoom', `number from ${PUNCH_ZOOM.min} to ${PUNCH_ZOOM.max}`);
            changed = replaceClip(next, punchIn(clip, assets.find(asset => asset.id === clip.assetId), outputFrameFor({ timeline: next, assets }),
              { atMs, endMs: number(op.endMs, clipTimelineEndMs(clip), 'endMs'), zoom, rampMs: number(op.rampMs, 0, 'rampMs'), point: picturePoint(op) })); break;
          }
          case 'timeline.progressBar': {
            const { progressBar: _bar, ...rest } = next;
            if (op.color === null) { changed = rest; break; }
            const progressBar = parseProgressBar({ color: op.color ?? DEFAULT_PROGRESS_BAR.color, heightPx: op.heightPx ?? DEFAULT_PROGRESS_BAR.heightPx, edge: op.edge ?? DEFAULT_PROGRESS_BAR.edge });
            if (!progressBar) throw new Error(`Give color as #rrggbb, heightPx as a whole number from ${PROGRESS_BAR_HEIGHT.min} to ${PROGRESS_BAR_HEIGHT.max}, and edge top or bottom. color null removes the bar.`);
            changed = { ...rest, progressBar }; break;
          }
          case 'clip.ramp': {
            const { clip, track } = findClip();
            if (assets.find(asset => asset.id === clip.assetId)?.kind === 'image') throw new Error('A still has no speed to change.');
            const ramped = rampClip(next, clip, { atMs: number(op.atMs, clip.timelineStartMs, 'atMs'), endMs: number(op.endMs, clipTimelineEndMs(clip), 'endMs'), speed: number(op.speed, undefined, 'speed'), rampMs: number(op.rampMs, 200, 'rampMs'),
              // A whole clip stays in one piece, so there is nothing to name.
              idPrefix: op.id === undefined && op.atMs === undefined && op.endMs === undefined ? clip.id : id(op.id, 'id') });
            if (typeof ramped === 'string') throw new Error(ramped);
            const known = new Set(track.clips.map(candidate => candidate.id));
            outputIds.push(...ramped.tracks.find(candidate => candidate.id === track.id)!.clips.map(candidate => candidate.id).filter(clipId => !known.has(clipId)));
            changed = ramped; break;
          }
          case 'clip.shake': {
            const { clip, track } = findClip();
            if (track.kind !== 'video') throw new Error('Choose a video clip to shake.');
            if (clip.effects.panel) badField(PANEL_STAYS, 'clipId', 'clip that is not in a panel');
            const durationMs = number(op.durationMs, 400, 'durationMs'), strength = number(op.strength, 0.5, 'strength');
            for (const [field, value] of [['durationMs', durationMs], ['strength', strength]] as const) {
              const { min, max } = SHAKE_RANGES[field];
              if (value < min || value > max) return badField(`${field} runs from ${min} to ${max}.`, field, `number from ${min} to ${max}`);
            }
            changed = replaceClip(next, shakeClip(clip, outputFrameFor({ timeline: next, assets }), { atMs: number(op.atMs, undefined, 'atMs'), durationMs, strength })); break;
          }
          case 'clip.look': changed = updateClipEffects(next, { clipId: id(op.clipId), effects: visualEffectValues(op.preset as VisualEffectPresetId, number(op.amount, 1)) }); break;
          case 'clip.duplicate': {
            const { clip, track } = findClip(), destination = next.tracks.find(candidate => candidate.id === (op.trackId ?? track.id));
            if (!destination || destination.kind !== track.kind) throw new Error('Choose a track with the same media type.');
            const startMs = number(op.startMs, Math.max(0, ...destination.clips.map(clipTimelineEndMs)));
            changed = placeClip(next, { trackId: destination.id, clip: { ...clip, id: id(op.id), timelineStartMs: startMs, keyframes: clip.keyframes.map(key => ({ ...key, timelineTimeMs: key.timelineTimeMs + startMs - clip.timelineStartMs })) } });
            outputIds.push(id(op.id)); break;
          }
          case 'clip.add': {
            const assetId = id(op.assetId, 'assetId');
            const asset = assets.find(asset => asset.id === assetId);
            if (!asset) throw new Error('Choose an imported asset id.');
            const trackId = id(op.trackId, 'trackId');
            const track = next.tracks.find(track => track.id === trackId);
            if (!track || track.kind !== (asset.kind === 'audio' ? 'audio' : 'video')) throw new Error('Choose a compatible track.');
            const duration = asset.kind === 'image' ? number(op.sourceEndMs, STILL_DEFAULT_HOLD_MS, 'sourceEndMs') : asset.metadata?.durationMs;
            if (!duration) throw new Error('Read the asset duration before placing it.');
            const clipId = id(op.id, 'id');
            changed = placeClip(next, { trackId: track.id, clip: { id: clipId, assetId: asset.id, timelineStartMs: number(op.startMs, 0, 'startMs'), sourceStartMs: number(op.sourceStartMs, 0, 'sourceStartMs'), sourceEndMs: number(op.sourceEndMs, duration, 'sourceEndMs'), sourceDurationMs: duration, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] } });
            outputIds.push(clipId); break;
          }
          case 'track.add': {
            if ((op.kind !== 'video' && op.kind !== 'audio') || typeof op.name !== 'string') throw new Error('Choose a video/audio track and a name.');
            changed = addTrack(next, { id: id(op.id), kind: op.kind, name: op.name }); break;
          }
          case 'track.remove': changed = removeTrack(next, id(op.trackId)); break;
          case 'track.rename': { if (typeof op.name !== 'string') throw new Error('A track name is required.'); changed = renameTrack(next, id(op.trackId), op.name); break; }
          case 'track.mix': changed = updateAudioTrackMix(next, { trackId: id(op.trackId), mix: record(op.mix) }); break;
          case 'track.sound': {
            if ((op.muted === undefined && op.solo === undefined) || [op.muted, op.solo].some(value => value !== undefined && typeof value !== 'boolean')) throw new Error('Send muted or solo as true or false.');
            changed = setTrackSound(next, id(op.trackId), { ...(op.muted === undefined ? {} : { muted: op.muted as boolean }), ...(op.solo === undefined ? {} : { solo: op.solo as boolean }) }); break;
          }
          case 'track.visibility': {
            if (typeof op.hidden !== 'boolean') throw new Error('Send hidden as true or false.');
            changed = setTrackHidden(next, id(op.trackId), op.hidden);
            if (!changed) throw new Error('Choose a video track. Silence an audio track with track.sound.'); break;
          }
          case 'title.visibility': {
            if (typeof op.hidden !== 'boolean') throw new Error('Send hidden as true or false.');
            changed = setTitlesHidden(next, op.hidden);
            if (!changed) throw new Error('This edit has no titles or captions.'); break;
          }
          case 'track.reorder': {
            if (!Array.isArray(op.trackIds) || op.trackIds.length !== next.tracks.length || new Set(op.trackIds).size !== next.tracks.length || op.trackIds.some(value => !next.tracks.some(track => track.id === value))) throw new Error('List every track id exactly once.');
            changed = { ...next, tracks: op.trackIds.map(value => next.tracks.find(track => track.id === value)!) }; break;
          }
          case 'title.add': {
            if (typeof op.text !== 'string' || next.titles?.some(title => title.id === id(op.id))) throw new Error('Use title text and a unique title id.');
            const added = addTitle(next, { id: id(op.id), atMs: number(op.atMs), text: op.text });
            changed = op.changes === undefined ? added : updateTitleChanges(added, id(op.id), op.changes); outputIds.push(id(op.id)); break;
          }
          case 'title.update': changed = updateTitleChanges(next, id(op.titleId), op.changes); break;
          case 'title.remove': changed = removeTitle(next, id(op.titleId)); break;
          case 'title.preset': {
            const title = next.titles?.find(title => title.id === id(op.titleId));
            if (!title || !CAPTION_STYLE_PRESETS.some(preset => preset.id === op.preset)) throw new Error('Choose an existing title and style preset.');
            changed = updateTitle(next, title.id, applyCaptionPreset(title, op.preset as CaptionPresetId)); break;
          }
          case 'captions.restyle': {
            if (op.titleIds !== undefined && (!Array.isArray(op.titleIds) || op.titleIds.some(value => typeof value !== 'string'))) throw new Error('List existing caption ids.');
            const { action: _action, ...restyle } = op;
            changed = restyleCaptions(next, restyle as RestyleCaptionsInput); break;
          }
          case 'title.applyCaptions': changed = applyTitleAppearanceToAutomaticCaptions(next, id(op.titleId)); break;
          case 'transition.set': case 'transition.remove': {
            const cut = cutNearest(next, number(op.atMs), 500); if (!cut) throw new Error('Choose a cut between touching video clips.');
            if (action === 'transition.remove') changed = removeTransitionAtCut(next, cut);
            else {
              if (!(TRANSITION_TYPES as readonly unknown[]).includes(op.type)) throw new Error('Choose a supported transition.');
              if (movesAcrossPanel(next, cut, op.type)) throw new Error(PANEL_TRANSITION_REFUSAL);
              changed = setTransitionAtCut(next, cut, { type: op.type as TransitionType, durationMs: number(op.durationMs, 400) });
            } break;
          }
        }
        const parsed = changed && parseTimelineDocument(changed);
        if (!parsed) throw new Error('This edit would violate media, timing or graph limits.');
        next = parsed;
      } catch (error: unknown) {
        const message = `Operation ${index + 1}: ${error instanceof Error ? error.message : 'Invalid edit.'}`;
        if (!(error instanceof OperationInputError)) return { success: false, error: message, operationIndex: index + 1 };
        const { field, ...issue } = error.issue;
        return { success: false, error: message, operationIndex: index + 1,
          issue: { ...issue, operationIndex: index + 1, path: `operations[${index}]${field ? `.${field}` : ''}` } };
      }
    }
    return { success: true, timeline: next, outputIds };
  } catch (error: unknown) {
    return { success: false, error: error instanceof Error ? error.message : 'The edits could not be applied.' };
  }
}

export function editingCapabilities() {
  return { operations: EDITOR_OPERATION_FIELDS, layouts: CANVAS_LAYOUT_MODES, templates: CANVAS_TEMPLATES, timeUnit: 'milliseconds', maximumOperations: 64,
    conventions: { ids: 'Opaque identifiers from the project; new IDs must be unique. Omit layout ids, or use an empty list, to arrange all nodes.',
      inputs: 'Zero-based port numbers. Template sourceIds preserves selection order. Apply a final block to update the timeline.',
      trim: 'clip.trim atMs is an absolute timeline edge. Canvas trim startMs/endMs is relative to its input; endMs=0 means input end.',
      order: 'clip.reorder clipIds lists every clip of one track in its new order and places them back to back from where the track starts, closing gaps. Use it instead of several clip.move operations. Other tracks, titles and captions keep their times.',
      framing: 'Clips are drawn at source pixel size × scale, centred in the output frame. output.set fixes that frame: shape portrait (1080x1920), landscape (1920x1080), square (1080x1080), or an even width and height; shape source follows the leading clip again. clip.fit then sets scale and recentres: contain shows the whole picture with black bars, cover fills the frame and crops the overflow equally from both sides. Omit clipId to fit every video clip, including overlays. For sources of different sizes, use output.set first, add clips, then clip.fit in the same batch. To choose what a cover crop keeps, give pointX and pointY: where the subject is in the source picture, 0 at its left/top edge and 1 at its right/bottom, as seen with watchProjectVideo. The crop centres there without showing a black edge. For a subject that moves, give clipId and path=[{atMs,pointX,pointY}] with rising timeline times; both replace earlier scale and position keyframes. clip.punch jumps closer to a point from atMs until endMs (default the end of the clip): zoom 1.1-1.2 to vary a talking shot, up to 1.5 for emphasis; rampMs 0 cuts in hard, 150-400 pushes in. Without a point it zooms on what is already centred. clip.shake jolts the picture from atMs and dies away over durationMs (100-2000, default 400), strength 0.1-1; use it on an impact or a beat drop, not throughout. Fits do not follow later output changes, and canvas.apply restores source framing, so fit again after either.',
      sourceRanges: 'Canvas processing keeps original source ranges. Reapply safely; canvas.refreshSources deliberately takes current timeline edits as fresh input.',
      keyframes: 'keyframe={property,timelineTimeMs,value,interpolation}; interpolation is linear, hold, easeIn, easeOut or easeInOut and shapes the segment starting at that keyframe. Before the first and after the last keyframe the value holds. Keyframes render in the exported video. update/remove identify the old property and atMs.',
      insertion: 'timeline.insertGap pauses every video/audio lane and timed text together. Insert latest chapter times first, then earlier times and intro, using the original edit clock. clip.add fills each gap. Original source ranges/speed remain; canvas snapshots refresh only with explicit canvas.refreshSources.',
      speed: 'clip.ramp with only clipId and speed retimes a whole clip in one piece and moves later clips on its track to stay against it; clip.effects speed does so without moving them. clip.ramp can also change part of a clip: from atMs to endMs it plays at speed times its present rate, easing over rampMs (default 200, 0 for a hard change) at each side. 0.4-0.6 dwells on a moment, 2-3 skips dull footage. The clip becomes several clips named from id, and later clips on its track move to stay in place; other tracks and titles keep their times, so ramp before adding captions or cues. Its own sound is retimed too, so avoid speech or set volume 0. freezeProjectFrame holds one frame.',
      overlays: 'A clip on a higher video track lies over the ones below it; the first video track is on top. Pictures with transparency (PNG, WebP) work as stickers: size and place them with clip.effects scale, positionX, positionY. clip.effects chromaKey (green, blue or none) makes a studio screen transparent, with chromaKeyStrength 0-1 (default 0.5): raise it if the screen still shows, lower it if the subject thins out. Bright yellow or cyan clothing suffers. timeline.progressBar draws a line that fills as the video plays: color #rrggbb, heightPx 2-80, edge top or bottom; color null removes it.',
      visibility: 'track.visibility with hidden true takes a video track out of the picture and keeps its sound; title.visibility does so for all titles and captions together. Preview and export both leave hidden things out, and hidden false brings them back. Use it to compare with and without; to get rid of something for good, remove it. Adding a title or captions shows the text again.',
      fades: 'clip.effects fadeInMs/fadeOutMs are 0..30000 timeline milliseconds. Video fades affect picture and embedded sound; audio fades affect gain. Zero disables. Windows scale proportionally to fit after trim/speed; timings stay unchanged.',
      motion: 'clip.effects easing (linear, easeIn, easeOut, easeInOut) shapes fades and motion. motionIn/motionOut (none, slideLeft, slideRight, slideUp, slideDown, zoomIn, zoomOut, pop) with motionInMs/motionOutMs (0..30000ms) animate entrance/exit; motionPreset (none, kenBurnsIn, kenBurnsOut, panLeft, panRight) adds continuous camera motion.',
      colour: 'clip.effects brightness (added, 0 neutral), contrast and saturation (multiplied, 1 neutral), hue (degrees) and blur (pixels) adjust one clip precisely; clip.look applies a named preset instead. definition (0-1) deepens the shading around shapes, so muscles stand out, and sharpness (0-1) brings out fine detail such as veins; the looks muscle-pop, shredded, stage-light and iron use them. deflicker (0-1, 0.5 is usual) evens out lamps that change brightness or colour from frame to frame; it shows in the exported video only.',
      transitions: 'crossfade dissolves directly between the two pictures, using footage trimmed off each side and holding the edge frame where there is none. fade and dipToBlack pass through black. zoom and whip keep a hard cut and carry a fast push in, or a blurred sideways swing, across it; 200-400 ms suits both, on a change of scene rather than on every cut. The slides (slideLeft, slideRight, slideUp, slideDown: the next picture pushes the last one out that way) and defocus (out of focus and back) are slow and calm: 700 to 1200 ms, on a change of scene.',
      captions: 'captions.restyle changes every speech caption at once (or only titleIds): preset, maxWords 1-12 to break them into short word-timed groups, highlightColor to light the word being said (null removes it), animation, uppercase, sizePx, placement, fontFamily. title.update style also accepts highlightColor and animation for one title. Short vertical videos usually read best with 2-4 words, a bold preset and one highlight colour. placement lower sits low in the picture but clear of the buttons social apps draw over vertical video; bottom does not.',
      audio: 'track.sound with muted or solo silences whole tracks, video tracks included, and keeps their picture; while any track is solo only solo tracks are heard. track.mix mix={gainDb,pan,muted,duckDb}. duckDb (0-30) on a music track lowers it by up to that much whenever another track or a video clip is heard; 10-14 suits music under speech. clip.effects denoise (0-1) cleans steady background noise from one clip; start near 0.4, since high values make voices sound hollow. audio.loudness brings the whole export to one loudness: -14 LUFS suits social platforms, null turns it off.',
      masks: 'clip.mask cuts a clip to a circle or rounded square around focusX, focusY of its own picture, such as a face; size (0.1-1) is how much of the short side it takes. corner (topLeft, topRight, bottomLeft, bottomRight) and width (share of the frame, default 0.32) then place it, clear of app buttons. For a face camera, put that clip on a video track above the footage it covers. shape none brings back the whole picture.',
      mirror: 'clip.mirror swaps left and right in one clip, for footage filmed through a mirror; mirrored: false shows it as filmed again. Points such as pointX always mean the source file.',
      panels: 'clip.panel shows several videos at once. row and rows stack them as equal horizontal rows for the whole frame: row 1 is the top and rows is 2..4. half: "left" or "right" takes only that half of the row, so rows 2 with halves shows four videos two by two; "none" gives the whole row back. The picture is cropped to fill its row. focusX/focusY (0 left/top, 0.5 centre, 1 right/bottom) choose what stays visible and zoom (1..4) moves closer; send only the fields to change. To adjust a whole existing row at once, use panel.reframe with row and moveX/moveY as a share of the row: -0.1 moves the framing slightly left (or up), 0.1 slightly right (or down). It changes every clip in that row and nothing else, and zooms in slightly if there is no hidden picture to move towards. area {x, y, width, height}, each a part of the frame from 0 to 1, puts the clip anywhere else instead of a row: three columns are x 0, 0.3333 and 0.6667 with width 0.3333 and height 1, and one large picture beside two small ones is width 0.6667 next to two of width 0.3333 and height 0.5. enter and leave (left, right, top, bottom, none) slide a panel in when its clip starts and out before it ends, in 0.7 seconds, over whatever is on the tracks below. Put each row on its own video track over the same time. Set clip.effects volume 0 on the rows that should be silent. remove: true returns the clip to full frame.',
      titles: 'changes accepts text,timelineStartMs,timelineEndMs,sizePx,color,positionX,positionY,style. Partial style/shadow changes preserve other settings.' },
    clipEffectProperties: [...Object.keys(DEFAULT_CLIP_EFFECTS), 'speed', 'brightness', 'contrast', 'saturation', 'hue', 'blur', 'definition', 'sharpness', 'deflicker', 'denoise', 'chromaKey', 'chromaKeyStrength', 'fadeInMs', 'fadeOutMs', 'easing', 'motionIn', 'motionInMs', 'motionOut', 'motionOutMs', 'motionPreset'], animatedProperties: CLIP_EFFECT_PROPERTIES,
    keyframeInterpolations: KEYFRAME_INTERPOLATIONS, transitionTypes: TRANSITION_TYPES,
    clipEffectRanges: Object.fromEntries(Object.entries(CLIP_EFFECT_RANGES).filter(([name]) => name !== 'volumeDb')),
    titleFonts: TITLE_FONT_FAMILIES, captionPresets: CAPTION_STYLE_PRESETS, captionAnimations: CAPTION_ANIMATIONS, defaultShadow: DEFAULT_TITLE_SHADOW,
    examples: [...Object.values(EDITOR_OPERATION_EXAMPLES),
      { action: 'canvas.add', id: 'trim-1', kind: 'trim', settings: { startMs: 1000, endMs: 3000 } }, { action: 'canvas.connect', fromId: 'existing-clip-id', toId: 'trim-1', input: 0 }, { action: 'canvas.apply', id: 'trim-1' },
      { action: 'title.update', titleId: 'existing-title-id', changes: { style: { fontFamily: 'korean', shadow: { color: '#000000', opacity: 0.7, offsetX: 4, offsetY: 4 } } } }] };
}
