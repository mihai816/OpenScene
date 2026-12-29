import { CLIP_PANEL_RANGES, PANEL_OUTPUT_FRAME, parseClipPanel, type ClipPanel } from '../../../shared/clipPanel';
import { applyEditorOperations } from '../../../shared/editorOperations';
import { clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import { timelineDurationMs } from '../../../shared/timelineLogic';
import type { MediaAsset, PersistedTimelineClip, TimelineDocument } from '../../../shared/timelineTypes';

/** Something seen or heard at a known time in one source. Times are measured by the app, never written by a model. */
export type FootageEvidence = {
  readonly id: string;
  readonly assetId: string;
  readonly kind: 'frame' | 'speech';
  readonly startMs: number;
  readonly endMs: number;
  /** The exact moment, for a frame. */
  readonly timeMs: number;
  readonly text: string;
  /** 0..10, the model's opinion. */
  readonly interest: number;
  /** 0..1, measured from the picture. */
  readonly activity: number;
  /** Where the main subject is, 0..1 from the left and top. */
  readonly subject?: { readonly x: number; readonly y: number };
};

export type ReelBrief = {
  readonly request: string;
  readonly durationMs: number;
  readonly panels: number;
  /** Top to bottom, one per panel. The same source may be used more than once. */
  readonly assetIds: readonly string[];
  /** The row that is heard, or null for a silent draft. */
  readonly audioRow: number | null;
};

export type ReelSegment = {
  readonly id: string;
  readonly row: number;
  readonly assetId: string;
  readonly timelineStartMs: number;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly focusX: number;
  readonly focusY: number;
  readonly zoom: number;
  readonly evidenceIds: readonly string[];
  readonly reason: string;
};

export type ReelPlan = {
  readonly version: 1;
  readonly id: string;
  readonly projectId: string;
  /** The saved project this was planned against. A later change makes the plan stale. */
  readonly revision: string;
  readonly createdAt: string;
  readonly brief: ReelBrief;
  readonly segments: readonly ReelSegment[];
  readonly evidence: readonly FootageEvidence[];
  readonly warnings: readonly string[];
  /** Set when only one row of an existing draft is replaced. Everything else is locked. */
  readonly replacesRow?: number;
};

export const REEL_LIMITS = { minDurationMs: 3_000, maxDurationMs: 60_000, minMomentMs: 1_000, maxMoments: 5, maxOperations: 64 } as const;

export type ReelResult<T> = { readonly success: true; readonly value: T } | { readonly success: false; readonly error: string };
const refuse = (error: string): { readonly success: false; readonly error: string } => ({ success: false, error });

export function panelName(row: number, rows: number): string {
  return row === 1 ? 'Top panel' : row === rows ? 'Bottom panel' : rows === 3 ? 'Middle panel' : `Panel ${row}`;
}

type RowClip = { readonly trackId: string; readonly clip: PersistedTimelineClip; readonly panel: ClipPanel };
export function clipsInPanelRow(timeline: TimelineDocument, row: number): readonly RowClip[] {
  return timeline.tracks.flatMap(track => track.kind !== 'video' ? [] : track.clips.flatMap(clip =>
    clip.effects.panel?.row === row ? [{ trackId: track.id, clip, panel: clip.effects.panel }] : []))
    .sort((left, right) => left.clip.timelineStartMs - right.clip.timelineStartMs);
}

/** Every rule a plan must meet before it is shown or saved. */
export function validateReelPlan(plan: ReelPlan, assets: readonly MediaAsset[]): ReelResult<ReelPlan> {
  const { brief, segments } = plan;
  if (!Number.isSafeInteger(brief.durationMs) || brief.durationMs < REEL_LIMITS.minDurationMs || brief.durationMs > REEL_LIMITS.maxDurationMs) {
    return refuse(`Choose a length from ${REEL_LIMITS.minDurationMs / 1000} to ${REEL_LIMITS.maxDurationMs / 1000} seconds.`);
  }
  if (!Number.isInteger(brief.panels) || brief.panels < CLIP_PANEL_RANGES.rows.min || brief.panels > CLIP_PANEL_RANGES.rows.max || brief.assetIds.length !== brief.panels) {
    return refuse(`Choose ${CLIP_PANEL_RANGES.rows.min} to ${CLIP_PANEL_RANGES.rows.max} panels with one source for each.`);
  }
  if (brief.audioRow !== null && (!Number.isInteger(brief.audioRow) || brief.audioRow < 1 || brief.audioRow > brief.panels)) return refuse('The sound must come from one of the panels.');
  if (new Set(segments.map(segment => segment.id)).size !== segments.length) return refuse('The plan repeats a segment.');
  const evidence = new Map(plan.evidence.map(item => [item.id, item]));
  for (const segment of segments) {
    const name = panelName(segment.row, brief.panels);
    const durationMs = assets.find(asset => asset.id === segment.assetId && asset.kind === 'video')?.metadata?.durationMs;
    if (!durationMs) return refuse(`${name}: choose an imported video whose length is known.`);
    if (![segment.timelineStartMs, segment.sourceStartMs, segment.sourceEndMs].every(Number.isSafeInteger) || segment.timelineStartMs < 0 ||
      segment.sourceStartMs < 0 || segment.sourceEndMs <= segment.sourceStartMs || segment.sourceEndMs > durationMs) return refuse(`${name}: the chosen moment is outside its video.`);
    if (!parseClipPanel({ row: segment.row, rows: brief.panels, focusX: segment.focusX, focusY: segment.focusY, zoom: segment.zoom })) return refuse(`${name}: the framing is not valid.`);
    if (segment.evidenceIds.length === 0) return refuse(`${name}: the chosen moment has no evidence.`);
    for (const id of segment.evidenceIds) {
      const item = evidence.get(id);
      if (!item || item.assetId !== segment.assetId || item.timeMs < segment.sourceStartMs || item.timeMs >= segment.sourceEndMs) return refuse(`${name}: the chosen moment cites evidence that is not in it.`);
    }
  }
  const rows = plan.replacesRow === undefined ? Array.from({ length: brief.panels }, (_, index) => index + 1) : [plan.replacesRow];
  if (segments.some(segment => !rows.includes(segment.row))) return refuse('The plan changes a panel that is locked.');
  if (plan.replacesRow === undefined) {
    for (const row of rows) {
      let at = 0;
      for (const segment of segments.filter(item => item.row === row).sort((left, right) => left.timelineStartMs - right.timelineStartMs)) {
        if (segment.timelineStartMs !== at) return refuse(`${panelName(row, brief.panels)}: the plan leaves a gap or overlap.`);
        at += segment.sourceEndMs - segment.sourceStartMs;
      }
      if (at !== brief.durationMs) return refuse(`${panelName(row, brief.panels)}: the panel does not fill the whole reel.`);
    }
  }
  return { success: true, value: plan };
}

/** Plan to editor operations. The same plan and timeline always give the same list. Nothing is saved here. */
export function compileReelPlan(plan: ReelPlan, timeline: TimelineDocument, assets: readonly MediaAsset[]): ReelResult<{ operations: readonly Record<string, unknown>[]; timeline: TimelineDocument }> {
  const valid = validateReelPlan(plan, assets);
  if (!valid.success) return valid;
  const prefix = `reel-${plan.id.slice(0, 8)}`;
  const operations: Record<string, unknown>[] = [];
  const ordered = [...plan.segments].sort((left, right) => left.row - right.row || left.timelineStartMs - right.timelineStartMs);
  const place = (segment: ReelSegment, trackId: string, volume: number): void => {
    operations.push(
      { action: 'clip.add', id: `${prefix}-${segment.id}`, assetId: segment.assetId, trackId, startMs: segment.timelineStartMs, sourceStartMs: segment.sourceStartMs, sourceEndMs: segment.sourceEndMs },
      { action: 'clip.panel', clipId: `${prefix}-${segment.id}`, row: segment.row, rows: plan.brief.panels, focusX: segment.focusX, focusY: segment.focusY, zoom: segment.zoom },
      ...(volume === 1 ? [] : [{ action: 'clip.effects', clipId: `${prefix}-${segment.id}`, effects: { volume } }])
    );
  };
  if (plan.replacesRow === undefined) {
    for (let row = 1; row <= plan.brief.panels; row += 1) {
      operations.push({ action: 'track.add', id: `${prefix}-row-${row}`, kind: 'video', name: panelName(row, plan.brief.panels) });
      for (const segment of ordered) if (segment.row === row) place(segment, `${prefix}-row-${row}`, plan.brief.audioRow === row ? 1 : 0);
    }
    // Rows default to an upright frame, but a shape the user chose before would still win.
    if (timeline.output && (timeline.output.width !== PANEL_OUTPUT_FRAME.width || timeline.output.height !== PANEL_OUTPUT_FRAME.height)) operations.push({ action: 'output.set', shape: 'portrait' });
    // The reel is a fresh composition. The version it came from keeps everything removed here.
    for (const title of timeline.titles ?? []) operations.push({ action: 'title.remove', titleId: title.id });
    const audio = timeline.tracks.filter(track => track.kind === 'audio');
    for (const track of timeline.tracks) {
      if (track.kind === 'video' || track !== audio[0]) operations.push({ action: 'track.remove', trackId: track.id });
      else for (const clip of track.clips) operations.push({ action: 'clip.delete', clipId: clip.id });
    }
  } else {
    const old = clipsInPanelRow(timeline, plan.replacesRow);
    if (old.length !== ordered.length || old.some((item, index) => item.panel.rows !== plan.brief.panels || item.clip.timelineStartMs !== ordered[index]!.timelineStartMs ||
      clipTimelineEndMs(item.clip) - item.clip.timelineStartMs !== ordered[index]!.sourceEndMs - ordered[index]!.sourceStartMs)) return refuse('That panel changed after this plan was made. Plan it again.');
    for (const item of old) operations.push({ action: 'clip.delete', clipId: item.clip.id });
    for (const [index, segment] of ordered.entries()) place(segment, old[index]!.trackId, old[index]!.clip.effects.volume);
  }
  if (operations.length > REEL_LIMITS.maxOperations) {
    return refuse(`This plan needs ${operations.length} changes and one edit holds ${REEL_LIMITS.maxOperations}. Use fewer moments per panel, or start from a version with fewer clips.`);
  }
  const applied = applyEditorOperations(timeline, operations, assets);
  if (!applied.success) return refuse(applied.error);
  if (plan.replacesRow === undefined) {
    if (timelineDurationMs(applied.timeline) !== plan.brief.durationMs) return refuse('The finished timeline does not match the planned length.');
  } else {
    const locked = (document: TimelineDocument): string => JSON.stringify({ ...document, tracks: document.tracks.map(track => ({ ...track, clips: track.clips.filter(clip => clip.effects.panel?.row !== plan.replacesRow) })) });
    if (locked(applied.timeline) !== locked(timeline)) return refuse('This plan would change more than the chosen panel.');
  }
  return { success: true, value: { operations, timeline: applied.timeline } };
}

function clock(ms: number): string {
  const seconds = Math.round(ms / 100) / 10;
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(seconds % 1 === 0 ? 0 : 1).padStart(seconds % 1 === 0 ? 2 : 4, '0')}`;
}

/** What a person reads before approving. */
export function describeReelPlan(plan: ReelPlan, assets: readonly MediaAsset[]): string {
  const name = (assetId: string): string => assets.find(asset => asset.id === assetId)?.displayName ?? 'Unknown video';
  const { brief } = plan;
  const rows = plan.replacesRow === undefined ? Array.from({ length: brief.panels }, (_, index) => index + 1) : [plan.replacesRow];
  const lines = [plan.replacesRow === undefined
    ? `${brief.durationMs / 1000}-second vertical reel with ${brief.panels} stacked panels.`
    : `Replace only the ${panelName(plan.replacesRow, brief.panels).toLowerCase()}. Everything else stays the same.`];
  for (const row of rows) {
    const segments = plan.segments.filter(segment => segment.row === row).sort((left, right) => left.timelineStartMs - right.timelineStartMs);
    lines.push(`${panelName(row, brief.panels)}: ${name(segments[0]!.assetId)}`);
    for (const segment of segments) lines.push(`  ${clock(segment.sourceStartMs)} to ${clock(segment.sourceEndMs)}: ${segment.reason}`);
  }
  if (plan.replacesRow === undefined) lines.push(brief.audioRow === null ? 'Sound: none.' : `Sound: ${name(brief.assetIds[brief.audioRow - 1]!)} (${panelName(brief.audioRow, brief.panels).toLowerCase()}).`);
  for (const warning of plan.warnings) lines.push(`Note: ${warning}`);
  return lines.join('\n');
}
