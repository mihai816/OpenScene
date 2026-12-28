import { LeftOutBands } from './LeftOutBands';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactElement, type ReactNode } from 'react';

import { useCanvasNavigation } from './useCanvasNavigation';
import { Button } from '../../components/ui';
import { formatDuration } from '../format';
import { EditorEditPointNavigation } from './workbench/EditorEditPointNavigation';
import { PlayheadScrubber } from './workbench/PlayheadScrubber';
import { useI18n } from '../i18n';
import { buildTimelineView, clientXToTimelineMs, isTextEditingShortcutTarget } from './editorTimelineView';
import { buildRulerTicks } from './timelineRulerTicks';
import { useClipThumbnails } from './clipThumbnails';
import { useClipWaveform } from './clipWaveform';
import type { ThumbnailClip } from '../../../shared/clipThumbnails';
import { clipDurationMs, playheadForClipSelection } from '../../../shared/timelineClipGeometry';
import { timelineDurationMs } from '../../../shared/timelineLogic';
import { nextVisualBoundaryMs, previousVisualBoundaryMs } from '../../../shared/timelinePlayback';
import { snapTimelinePosition } from '../../../shared/timelineSnapping';
import { trackIsHeard, trackIsMuted } from '../../../shared/trackSound';
import { trackIsHidden } from '../../../shared/trackVisibility';
import {
  computeClipDropPositionMs,
  computeTrimPositionMs,
  hasExceededDragThreshold,
  resolveTargetLane,
  type LaneBounds,
  type TimelineDragPreview,
  type TimelinePointerDragSession
} from './timelinePointerDrag';
import type { TimelineEditorController } from './useTimelineEditor';

type TimelineCanvasProps = {
  readonly editor: TimelineEditorController;
  readonly id?: string;
  readonly showHistoryControls?: boolean;
};

type TimelineDragPayload =
  | { readonly kind: 'asset'; readonly assetId: string }
  | { readonly kind: 'clip'; readonly clipId: string; readonly offsetMs: number }
  | { readonly kind: 'trim'; readonly clipId: string; readonly edge: 'left' | 'right' };

const TIMELINE_DRAG_TYPE = 'application/x-window-loom-timeline';

function readTimelineDrag(event: DragEvent): TimelineDragPayload | null {
  const raw = event.dataTransfer.getData(TIMELINE_DRAG_TYPE);
  if (raw.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || !('kind' in parsed)) return null;
    return parsed as TimelineDragPayload;
  } catch {
    return null;
  }
}

export function writeTimelineDrag(event: DragEvent, payload: TimelineDragPayload): void {
  // A trim handle lives inside a draggable clip. Do not overwrite its payload.
  event.stopPropagation();
  event.dataTransfer.setData(TIMELINE_DRAG_TYPE, JSON.stringify(payload));
  event.dataTransfer.effectAllowed = 'move';
}

function toolIcon(path: ReactNode, size = 14): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {path}
    </svg>
  );
}

const ICONS = {
  select: toolIcon(<path d="M5 3l14 8.5-6.2 1.4L10 19z" />),
  razor: toolIcon(<><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="6.5" cy="17.5" r="2.5" /><path d="M8.7 8.2L20 19M8.7 15.8L20 5" /></>),
  hand: toolIcon(<path d="M8 12V6.5a1.5 1.5 0 013 0V11m0-5.5v-1a1.5 1.5 0 013 0V11m0-4.5a1.5 1.5 0 013 0V13c0 4-2.5 7-6.5 7-3 0-4.6-1.6-6-4.5L3.4 12c-.6-1.3.9-2.5 2-1.6L8 13" />),
  text: toolIcon(<path d="M5 6V4h14v2M12 4v16m-3 0h6" />),
  splitAtPlayhead: toolIcon(<><path d="M12 3v18" strokeDasharray="2.5 2.5" /><path d="M4 7h5M4 12h5M4 17h5M15 7h5M15 12h5M15 17h5" /></>),
  splitLeft: toolIcon(<><path d="M14 3v18" /><path d="M17 7h4M17 12h4M17 17h4M10 12H3m0 0l3-3m-3 3l3 3" /></>),
  splitRight: toolIcon(<><path d="M10 3v18" /><path d="M3 7h4M3 12h4M3 17h4M14 12h7m0 0l-3-3m3 3l-3 3" /></>),
  duplicate: toolIcon(<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" /></>),
  trash: toolIcon(<><path d="M4 7h16M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m3 0l-.8 12a2 2 0 01-2 1.9H8.8a2 2 0 01-2-1.9L6 7" /><path d="M10 11v6M14 11v6" /></>),
  stack: toolIcon(<><rect x="5" y="3" width="14" height="5" rx="1" /><rect x="5" y="9.5" width="14" height="5" rx="1" /><rect x="5" y="16" width="14" height="5" rx="1" /></>),
  separateAudio: toolIcon(<><path d="M4 14v-4M8 17V7M12 20V4M16 17V7M20 14v-4" /></>),
  freeze: toolIcon(<><path d="M12 2v20M4 6l16 12M20 6L4 18" /></>),
  magnet: toolIcon(<><path d="M6 4v7a6 6 0 0012 0V4" /><path d="M6 4h4v5H6zM14 4h4v5h-4z" fill="currentColor" stroke="none" /></>),
  fitTimeline: toolIcon(<><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><path d="M8 12h8" /></>),
  volumeOn: toolIcon(<><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11" /></>, 12),
  volumeOff: toolIcon(<><path d="M4 9v6h4l5 4V5L8 9H4z" /><path d="M16 9l5 6M21 9l-5 6" /></>, 12),
  headphones: toolIcon(<><path d="M4 14v-2a8 8 0 0116 0v2" /><rect x="3" y="14" width="4" height="6" rx="1.5" /><rect x="17" y="14" width="4" height="6" rx="1.5" /></>, 12),
  shown: toolIcon(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>, 12),
  hidden: toolIcon(<><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><path d="M4 20L20 4" /></>, 12),
  lock: toolIcon(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 018 0v3" /></>, 12),
  unlock: toolIcon(<><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 017.8-1.3" /></>, 12),
  undo: toolIcon(<><path d="M9 14L4 9l5-5" /><path d="M20 20v-7a4 4 0 00-4-4H4" /></>),
  redo: toolIcon(<><path d="M15 14l5-5-5-5" /><path d="M4 20v-7a4 4 0 014-4h12" /></>)
} as const;

/**
 * The track rail is one shared coordinate: the ruler, every track row, and the
 * playhead's left offset all measure from it. It lives in one constant because
 * it was previously written out five times, and any one of them drifting puts
 * the ruler out of step with the clips underneath it.
 */
export const TRACK_RAIL_WIDTH = '168px';

const TRACK_GRID_TEMPLATE = `${TRACK_RAIL_WIDTH} minmax(0, 1fr)`;

/**
 * The frames drawn inside a clip.
 *
 * Its own component because it holds state — the frames arrive after a decode —
 * and a clip that re-rendered the whole canvas each time one landed would make
 * the timeline stutter while it filled in.
 *
 * Width comes from the lane, because the clip is sized as a percentage of it and
 * how many frames fit is a question about pixels.
 */
/**
 * The playback URL for an asset, and never the one before it.
 *
 * Held as `{assetId, url}` rather than as a bare string on purpose. A clip
 * changing which asset it points at leaves the previous URL in state while the
 * next lookup is in flight, and the reader downstream caches what it decodes
 * under the *new* id — so one stale render is enough to remember the wrong file
 * against the right clip, and it stays wrong until the cache is evicted. Pairing
 * the two makes the mismatch unrepresentable: until the answer matches the asked
 * question, the answer is null.
 */
export function useAssetPlaybackUrl(projectId: string, assetId: string): string | null {
  const [resolved, setResolved] = useState<{ readonly assetId: string; readonly url: string } | null>(null);

  useEffect(() => {
    let live = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then((response) => {
      if (live && response.ok) setResolved({ assetId, url: response.value.url });
    });
    return () => {
      live = false;
    };
  }, [assetId, projectId]);

  return resolved?.assetId === assetId ? resolved.url : null;
}

function ClipFilmstrip({
  assetId,
  clip,
  laneWidthPx,
  projectId,
  widthPercent
}: {
  readonly assetId: string;
  // Only the source window matters here — which frames to show is a question
  // about the clip's window into its media, not about its effects.
  readonly clip: ThumbnailClip;
  readonly laneWidthPx: number;
  readonly projectId: string;
  readonly widthPercent: number;
}): ReactElement | null {
  const url = useAssetPlaybackUrl(projectId, assetId);

  const frames = useClipThumbnails({
    assetId,
    url,
    clip,
    widthPx: (laneWidthPx * widthPercent) / 100
  });
  if (frames.length === 0) return null;

  return (
    <span aria-hidden="true" className="timeline-clip__filmstrip">
      {frames.map((frame: string, index: number) => (
        <img key={`${index}-${frame.length}`} src={frame} alt="" />
      ))}
    </span>
  );
}

/**
 * The shape of a sound, on an audio clip.
 *
 * An audio clip was a coloured block with a filename on it, which is nothing to
 * aim at — the phone drew this first and the desktop kept scrubbing to find a
 * beat. What to draw comes from `shared/audioPeaks`, so one clip has one shape
 * on both surfaces; how it is read is each surface's own business.
 */
function ClipWaveform({
  assetId,
  clip,
  laneWidthPx,
  overFrames,
  projectId,
  widthPercent
}: {
  readonly assetId: string;
  readonly clip: { readonly sourceStartMs: number; readonly sourceEndMs: number };
  readonly laneWidthPx: number;
  /** A video clip keeps its frames; the sound sits in a band along the bottom. */
  readonly overFrames: boolean;
  readonly projectId: string;
  readonly widthPercent: number;
}): ReactElement | null {
  const url = useAssetPlaybackUrl(projectId, assetId);

  const peaks = useClipWaveform({
    assetId,
    url,
    clip,
    widthPx: (laneWidthPx * widthPercent) / 100
  });
  if (peaks.length === 0) return null;

  return (
    <span
      aria-hidden="true"
      className={overFrames ? 'timeline-clip__waveform timeline-clip__waveform--strip' : 'timeline-clip__waveform'}
    >
      {peaks.map((height: number, index: number) => (
        // Mirrored about the middle, the way every waveform is drawn: the eye
        // reads the envelope rather than the individual bar.
        <span key={index} style={{ height: `${Math.round(height * 90)}%` }} />
      ))}
    </span>
  );
}

/** Takes one row out of the picture and brings it back. Named after what pressing it does. */
function HideButton({ hidden, disabled, name, hint, onToggle }: { readonly hidden: boolean; readonly disabled: boolean; readonly name: string; readonly hint: string; readonly onToggle: () => void }): ReactElement {
  const { t } = useI18n();
  return (
    <Button variant="navigation" size="icon" className="timeline-track-button" type="button" disabled={disabled} title={hint}
      aria-label={t(hidden ? 'Show {name}' : 'Hide {name}', { name })} data-labelled data-tone="warning" data-on={hidden}
      onClick={(event) => { event.stopPropagation(); onToggle(); }}>
      {hidden ? ICONS.hidden : ICONS.shown}{t(hidden ? 'Show' : 'Hide')}
    </Button>
  );
}

export function TimelineCanvas({ editor, id, showHistoryControls = true }: TimelineCanvasProps): ReactElement {
  const { t } = useI18n();
  const project = editor.project;
  const view = project === null ? null : buildTimelineView(project.timeline, project.assets);
  const titles = project?.timeline.titles ?? [];
  const textHidden = project?.timeline.titlesHidden === true;
  const scrubberDurationMs = project === null ? 0 : timelineDurationMs(project.timeline);
  const playheadPercent = view === null ? 0 : (editor.playheadMs / view.durationMs) * 100;

  // UI/UX Enhancements: Zoom level, Track Mute/Solo/Lock, and active tool selection
  const [zoomLevel, setZoomLevel] = useState(1.5);
  const [activeTool, setActiveTool] = useState<'select' | 'razor' | 'hand' | 'text'>('select');
  const [editingTitle, setEditingTitle] = useState<{ readonly id: string; readonly text: string; readonly added: boolean } | null>(null);
  const discardTitleRef = useRef(false);
  const [lockedTracks, setLockedTracks] = useState<Record<string, boolean>>({});
  const [dragOverTrackId, setDragOverTrackId] = useState<string | null>(null);
  const [newTrackTargeted, setNewTrackTargeted] = useState(false);
  const newTrackRowRef = useRef<HTMLDivElement | null>(null);
  const [dragPreview, setDragPreview] = useState<TimelineDragPreview | null>(null);
  const [snappingEnabled, setSnappingEnabled] = useState(true);
  const snapMs = 1;
  const selectedClip = editor.selectedClip;
  const laneElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pointerDragRef = useRef<TimelinePointerDragSession | null>(null);
  const suppressNextClickClipIdRef = useRef<string | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const dragContextRef = useRef({ project, view, editor, snappingEnabled, lockedTracks });
  dragContextRef.current = { project, view, editor, snappingEnabled, lockedTracks };

  useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const tool = ({ v: 'select', c: 'razor', h: 'hand', t: 'text' } as const)[event.key.toLowerCase()];
      if (tool === undefined || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isTextEditingShortcutTarget(target) || target?.closest('[role="menu"], [role="menubar"], [role="dialog"]')) return;
      event.preventDefault();
      setActiveTool(tool);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Type tool: click a time, then type there.
  const addTitleFromClick = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (activeTool !== 'text' || view === null || editor.isBusy) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const id = editor.addTitleAt(clientXToTimelineMs({ clientX: event.clientX, laneLeft: rect.left, laneWidth: rect.width, durationMs: view.durationMs, snapMs: 10 }));
    if (id === null) return;
    setActiveTool('select');
    setEditingTitle({ id, text: '', added: true });
  };

  const finishTitle = (): void => {
    const discard = discardTitleRef.current, text = editingTitle?.text.trim() ?? '';
    discardTitleRef.current = false;
    setEditingTitle(null);
    if (editingTitle === null) return;
    if (!discard && text.length > 0) editor.editTitle(editingTitle.id, { text });
    // Nothing was typed, so the click leaves no stray title behind.
    else if (editingTitle.added) editor.deleteTitle(editingTitle.id);
  };

  const readLaneBounds = (): LaneBounds[] => {
    const bounds: LaneBounds[] = [];
    laneElementsRef.current.forEach((element, trackId) => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        bounds.push({ trackId, top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width });
      }
    });
    return bounds;
  };

  const overNewTrackRow = (clientY: number): boolean => {
    const rect = newTrackRowRef.current?.getBoundingClientRect();
    return rect !== undefined && clientY >= rect.top && clientY <= rect.bottom;
  };

  const startPointerDrag = (session: TimelinePointerDragSession, captureTarget?: HTMLElement | null): void => {
    dragCleanupRef.current?.();
    pointerDragRef.current = session;
    let aborted = false;

    if (captureTarget != null && typeof captureTarget.setPointerCapture === 'function') {
      try {
        captureTarget.setPointerCapture(session.pointerId);
      } catch {
        // Synthetic or detached targets may decline pointer capture; window listeners remain active.
      }
    }

    const releaseCapture = (): void => {
      if (captureTarget == null || typeof captureTarget.releasePointerCapture !== 'function') return;
      try {
        if (typeof captureTarget.hasPointerCapture !== 'function' || captureTarget.hasPointerCapture(session.pointerId)) {
          captureTarget.releasePointerCapture(session.pointerId);
        }
      } catch {
        // Ignore already-released capture.
      }
    };


    const detach = (): void => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('keydown', onWindowKeyDown);
      releaseCapture();
      dragCleanupRef.current = null;
    };

    const cancelDrag = (): void => {
      aborted = true;
      detach();
      pointerDragRef.current = null;
      setDragOverTrackId(null);
      setNewTrackTargeted(false);
      setDragPreview(null);
    };

    // Register synchronous module-level rollback handler so renderer Stop or
    // main-process `stopping` cancels this drag BEFORE synthetic `mouseUp` lands.

    const onWindowKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        cancelDrag();
      }
    };

    const onWindowPointerMove = (event: PointerEvent): void => {
      if (aborted) {
        cancelDrag();
        return;
      }
      const active = pointerDragRef.current;
      if (active === null || active.pointerId !== event.pointerId) return;
      const ctx = dragContextRef.current;
      if (ctx.project === null || ctx.view === null) {
        cancelDrag();
        return;
      }

      if (!active.moved) {
        if (!hasExceededDragThreshold(active.startClientX, active.startClientY, event.clientX, event.clientY)) return;
        pointerDragRef.current = { ...active, moved: true };
      }

      const lanes = readLaneBounds();
      if (active.kind === 'clip') {
        const targetLane = resolveTargetLane(lanes, event.clientY, active.sourceTrackId, ctx.lockedTracks);
        if (targetLane === null) return;
        const previewStartMs = computeClipDropPositionMs({
          timeline: ctx.project.timeline,
          clipId: active.clipId,
          clientX: event.clientX,
          laneLeft: targetLane.left,
          laneWidth: targetLane.width,
          durationMs: ctx.view.durationMs,
          offsetMs: active.offsetMs,
          playheadMs: ctx.editor.playheadMs,
          snappingEnabled: ctx.snappingEnabled,
          altKey: event.altKey,
          snapMs
        });
        const toNewTrack = overNewTrackRow(event.clientY);
        setNewTrackTargeted(toNewTrack);
        setDragOverTrackId(toNewTrack ? null : targetLane.trackId);
        setDragPreview({
          kind: 'clip',
          clipId: active.clipId,
          targetTrackId: targetLane.trackId,
          previewStartMs,
          deltaMs: previewStartMs - active.originalStartMs
        });
        return;
      }

      const trimLane = lanes.find((lane) => lane.trackId === active.trackId && !ctx.lockedTracks[lane.trackId]);
      if (trimLane === undefined) return;
      const previewTimeMs = computeTrimPositionMs({
        timeline: ctx.project.timeline,
        clipId: active.clipId,
        clientX: event.clientX,
        laneLeft: trimLane.left,
        laneWidth: trimLane.width,
        durationMs: ctx.view.durationMs,
        playheadMs: ctx.editor.playheadMs,
        snappingEnabled: ctx.snappingEnabled,
        altKey: event.altKey,
        snapMs
      });
      setDragPreview({
        kind: 'trim',
        clipId: active.clipId,
        trackId: active.trackId,
        edge: active.edge,
        previewTimeMs
      });
    };

    const onWindowPointerUp = (event: PointerEvent): void => {
      const active = pointerDragRef.current;
      if (active === null || active.pointerId !== event.pointerId) return;
      // Synchronous check BEFORE any commit: if Stop/cancel aborted this drag,
      // discard the synthetic mouseUp release with zero timeline or Undo mutation.
      const wasAborted = aborted;
      const ctx = dragContextRef.current;
      detach();
      pointerDragRef.current = null;
      setDragOverTrackId(null);
      setNewTrackTargeted(false);
      setDragPreview(null);

      if (wasAborted) return;

      (() => {
        if (!active.moved || ctx.project === null || ctx.view === null) return;

        suppressNextClickClipIdRef.current = active.clipId;
        window.setTimeout(() => {
          if (suppressNextClickClipIdRef.current === active.clipId) {
            suppressNextClickClipIdRef.current = null;
          }
        }, 0);

        const lanes = readLaneBounds();
        if (active.kind === 'clip') {
          const targetLane = resolveTargetLane(lanes, event.clientY, active.sourceTrackId, ctx.lockedTracks);
          if (targetLane === null) return;
          const position = computeClipDropPositionMs({
            timeline: ctx.project.timeline,
            clipId: active.clipId,
            clientX: event.clientX,
            laneLeft: targetLane.left,
            laneWidth: targetLane.width,
            durationMs: ctx.view.durationMs,
            offsetMs: active.offsetMs,
            playheadMs: ctx.editor.playheadMs,
            snappingEnabled: ctx.snappingEnabled,
            altKey: event.altKey,
            snapMs
          });
          if (overNewTrackRow(event.clientY)) ctx.editor.moveClipToNewTrack(active.clipId, position);
          else ctx.editor.moveClipToTrack(active.clipId, targetLane.trackId, position);
          return;
        }

        const trimLane = lanes.find((lane) => lane.trackId === active.trackId && !ctx.lockedTracks[lane.trackId]);
        if (trimLane === undefined) return;
        const position = computeTrimPositionMs({
          timeline: ctx.project.timeline,
          clipId: active.clipId,
          clientX: event.clientX,
          laneLeft: trimLane.left,
          laneWidth: trimLane.width,
          durationMs: ctx.view.durationMs,
          playheadMs: ctx.editor.playheadMs,
          snappingEnabled: ctx.snappingEnabled,
          altKey: event.altKey,
          snapMs
        });
        ctx.editor.trimClipTo(active.clipId, active.edge, position);
      })();
    };

    const onWindowPointerCancel = (event: PointerEvent): void => {
      const active = pointerDragRef.current;
      if (active === null || active.pointerId !== event.pointerId) return;
      cancelDrag();
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('keydown', onWindowKeyDown);
    dragCleanupRef.current = detach;
  };

  /** A null track is anywhere in the timeline outside an unlocked lane. */
  const onTimelineDrop = (event: DragEvent<HTMLDivElement>, trackId: string | null): void => {
    if (view === null || project === null) return;
    event.preventDefault();
    event.stopPropagation();
    setDragOverTrackId(null);
    setNewTrackTargeted(false);
    const files = [...event.dataTransfer.files];
    const payload = files.length > 0 ? null : readTimelineDrag(event);
    if ((payload === null && files.length === 0) || editor.isBusy) return;
    // Every lane shares one horizontal scale, so any of them can turn the pointer into a time.
    const lane = trackId === null ? laneElementsRef.current.values().next().value : event.currentTarget;
    if (lane === undefined) return;
    const rect = lane.getBoundingClientRect();
    const atMs = clientXToTimelineMs({ clientX: event.clientX, laneLeft: rect.left, laneWidth: rect.width, durationMs: view.durationMs, snapMs });
    const clip = payload === null || payload.kind === 'asset' ? undefined
      : project.timeline.tracks.flatMap((track) => track.clips).find((item) => item.id === payload.clipId);
    const position = snapTimelinePosition({
      timeline: project.timeline,
      positionMs: payload?.kind === 'clip' ? atMs - payload.offsetMs : atMs,
      pixelsPerMs: rect.width / view.durationMs,
      playheadMs: editor.playheadMs,
      enabled: snappingEnabled && !event.altKey,
      ...(clip === undefined ? {} : { excludeClipId: clip.id }),
      ...(payload?.kind === 'clip' && clip !== undefined ? { movingDurationMs: clipDurationMs(clip) } : {})
    });
    if (payload === null) {
      void editor.dropFilesOnTimeline(files, trackId, position);
      return;
    }
    if (payload.kind === 'asset') editor.placeAssetOnTrack(payload.assetId, trackId, position);
    if (trackId === null) return;
    if (payload.kind === 'clip') editor.moveClipToTrack(payload.clipId, trackId, position);
    if (payload.kind === 'trim') editor.trimClipTo(payload.clipId, payload.edge, position);
  };

  const scrubLane = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (view === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    editor.setPlayheadMs(clientXToTimelineMs({ clientX: event.clientX, laneLeft: rect.left, laneWidth: rect.width, durationMs: view.durationMs, snapMs }));
  };

  // Ruler scrubbing: press to seek, drag while pressed to keep scrubbing.
  const scrubRuler = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (view === null) return;
    const rect = event.currentTarget.getBoundingClientRect();
    editor.setPlayheadMs(clientXToTimelineMs({ clientX: event.clientX, laneLeft: rect.left, laneWidth: rect.width, durationMs: view.durationMs, snapMs }));
  };

  const onRulerPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (editor.isBusy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    scrubRuler(event);
  };

  const onRulerPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (editor.isBusy) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    scrubRuler(event);
  };

  const trackMinHeight = (kind: string): string => (kind === 'video' ? '56px' : '42px');

  const clampZoom = (zoom: number): number => Math.min(5, Math.max(1, Math.round(zoom * 100) / 100));

  const zoomBy = (factor: number): void => {
    navigation.zoomTo(clampZoom(zoomLevel * factor));
  };

  const stepToEditPoint = (direction: 'previous' | 'next'): void => {
    if (project === null || view === null) return;
    const boundary = direction === 'previous'
      ? previousVisualBoundaryMs(project.timeline, editor.playheadMs)
      : nextVisualBoundaryMs(project.timeline, editor.playheadMs);
    editor.setPlayheadMs(boundary ?? (direction === 'previous' ? 0 : view.durationMs));
  };

  const fitTimeline = (): void => {
    navigation.resetView(1);
  };

  // Trackpad pinch or Ctrl/Command scroll zooms at the cursor; timeline keys and hand tool stay unchanged.
  const stackRef = useRef<HTMLDivElement | null>(null);
  /*
    The lane's width in pixels, watched rather than assumed.

    Clips are laid out as percentages of the lane, but how many frames fit
    inside one is a question about pixels — and the answer changes with every
    splitter drag and zoom step, so a value read once is wrong for the rest of
    the session.
  */
  const [laneWidthPx, setLaneWidthPx] = useState(0);
  const navigation = useCanvasNavigation({ viewport: stackRef, zoom: zoomLevel, setZoom: setZoomLevel, active: project !== null, fit: fitTimeline, surface: 'timeline', zoomRange: [1, 5] });

  // A layered edit starts with rows that are used later on. The row that is on screen first should not be the one below the fold.
  const openedId = project?.id ?? null;
  const firstRow = project?.timeline.tracks.find(track => track.kind === 'video' && track.clips.some(clip => clip.timelineStartMs === 0))?.id ?? null, firstRowRef = useRef(firstRow);
  firstRowRef.current = firstRow;
  useEffect(() => {
    const stack = stackRef.current, row = [...stack?.querySelectorAll<HTMLElement>('.timeline-track') ?? []].find(item => item.dataset.testid === `timeline-track-${firstRowRef.current}`);
    if (!stack || !row) return;
    const hidden = Math.ceil(row.getBoundingClientRect().bottom - stack.getBoundingClientRect().top - stack.clientHeight);
    if (hidden > 0) stack.scrollTop += hidden;
  }, [openedId]);

  // Adaptive ruler: measure the scale cell so tick/label intervals can follow
  // the real pixel density (re-measures on zoom and container resize).
  const rulerScaleRef = useRef<HTMLDivElement | null>(null);
  const [rulerWidthPx, setRulerWidthPx] = useState(0);

  useEffect(() => {
    const scale = rulerScaleRef.current;
    if (scale === null) return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setRulerWidthPx(width);
    });
    observer.observe(scale);
    return () => observer.disconnect();
  }, [project === null]);

  const rulerTicks = view === null ? [] : buildRulerTicks({ durationMs: view.durationMs, rulerWidthPx });

  // Hand tool: drag the track area to pan the timeline horizontally.
  const panOriginRef = useRef<{ pointerX: number; scrollLeft: number } | null>(null);

  const onStackPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (activeTool !== 'hand') return;
    const stack = stackRef.current;
    if (stack === null) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    panOriginRef.current = { pointerX: event.clientX, scrollLeft: stack.scrollLeft };
  };

  const onStackPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const origin = panOriginRef.current;
    const stack = stackRef.current;
    if (origin === null || stack === null || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    stack.scrollLeft = origin.scrollLeft + origin.pointerX - event.clientX;
  };

  const onStackPointerUp = (event: React.PointerEvent<HTMLDivElement>): void => {
    panOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  // Razor tool: clicking a clip splits it at the clicked timeline position.
  const razorSplitClip = (event: React.MouseEvent<HTMLButtonElement>, clipId: string): void => {
    if (view === null) return;
    const lane = event.currentTarget.parentElement;
    if (lane === null) return;
    const laneRect = lane.getBoundingClientRect();
    const atMs = clientXToTimelineMs({ clientX: event.clientX, laneLeft: laneRect.left, laneWidth: laneRect.width, durationMs: view.durationMs, snapMs: 10 });
    editor.splitClipAt(clipId, atMs);
  };

  return (
    <section
      id={id}
      className="timeline-panel editor-timeline-region"
      data-guide="timeline"
      data-testid="timeline-canvas"
      data-dirty={editor.hasUnsavedTimeline ? 'true' : 'false'}
      data-saving={editor.isSavingTimeline ? 'true' : 'false'}
      data-save-status={editor.timelineSaveStatus}
      data-save-error={editor.timelineSaveError ?? undefined}
      aria-labelledby="timeline-title"
      tabIndex={-1}
      style={{ display: 'grid', gridTemplateRows: 'auto minmax(0, 1fr)', gap: 0, padding: 0 }}
    >
      {/* Slim timeline toolbar: title + view tools on the left, zoom cluster on the right */}
      <div
        className="panel-heading timeline-toolbar"
      >
        <div className="timeline-toolbar__cluster">
          <h2 id="timeline-title" style={{ margin: 0, fontSize: 'var(--text-small)', fontWeight: 600, letterSpacing: 'var(--tracking-tight)' }}>
            Timeline
          </h2>
          <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)' }} />
          <div className="timeline-toolbar__tools" role="group" aria-label="Timeline view tools">
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => setActiveTool('select')}
              aria-pressed={activeTool === 'select'}
              aria-label="Selection tool"
              title={t('Selection Tool (V)')}
            >
              {ICONS.select}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => setActiveTool('razor')}
              aria-pressed={activeTool === 'razor'}
              aria-label="Razor tool"
              title={t('Razor Cut Tool (C)')}
            >
              {ICONS.razor}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => setActiveTool('hand')}
              aria-pressed={activeTool === 'hand'}
              aria-label="Hand tool"
              title={t('Hand Tool (H)')}
            >
              {ICONS.hand}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => setActiveTool('text')}
              aria-pressed={activeTool === 'text'}
              aria-label="Type tool"
              title={t('Type Tool (T)')}
            >
              {ICONS.text}
            </Button>
          </div>
          <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)' }} />
          {/* Clip tools (reference toolbar): act on the selected clip */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }} role="toolbar" aria-label="Selected clip tools">
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={editor.splitAtPlayhead}
              disabled={selectedClip === null}
              aria-label="Split selected clip at playhead"
              title={t('Split at playhead')}
            >
              {ICONS.splitAtPlayhead}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => selectedClip !== null && editor.trimClipTo(selectedClip.clip.id, 'left', editor.playheadMs)}
              disabled={selectedClip === null}
              aria-label="Trim selected clip start to playhead"
              title={t('Split left (keep right side)')}
            >
              {ICONS.splitLeft}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={() => selectedClip !== null && editor.trimClipTo(selectedClip.clip.id, 'right', editor.playheadMs)}
              disabled={selectedClip === null}
              aria-label="Trim selected clip end to playhead"
              title={t('Split right (keep left side)')}
            >
              {ICONS.splitRight}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={editor.duplicateSelectedClip}
              disabled={selectedClip === null}
              aria-label="Duplicate selected clip"
              title={t('Duplicate clip')}
            >
              {ICONS.duplicate}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              onClick={editor.deleteSelectedClip}
              disabled={selectedClip === null}
              aria-label="Delete selected clip"
              title={t('Delete clip')}
            >
              {ICONS.trash}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button" type="button" disabled={selectedClip?.asset?.kind !== 'video' || editor.isBusy} onClick={() => void editor.detachSelectedClipAudio()} aria-label="Detach selected clip audio" title={t('Detach audio to an aligned audio track')}>
              {ICONS.separateAudio}
            </Button>
            <Button variant="navigation" size="sm" className="timeline-stack-button" type="button" disabled={project === null || editor.isBusy}
              aria-pressed={editor.videosStacked} onClick={editor.toggleStackedVideos}
              title={t(editor.videosStacked ? 'Give each video the whole frame again' : 'Show videos that play at the same time as rows, one above the other')}>
              {ICONS.stack} {t(editor.videosStacked ? 'Unstack' : 'Stack')}
            </Button>
            <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)', margin: '0 2px' }} />
            {showHistoryControls && <><Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              data-testid="timeline-undo-btn"
              onClick={editor.undoTimeline}
              disabled={!editor.canUndoTimeline}
              aria-label="Undo timeline edit"
              title={t('Undo (Cmd/Ctrl+Z)')}
            >
              {ICONS.undo}
            </Button>
            <Button variant="navigation" size="icon" className="timeline-toolbar-button"
              type="button"
              data-testid="timeline-redo-btn"
              onClick={editor.redoTimeline}
              disabled={!editor.canRedoTimeline}
              aria-label="Redo timeline edit"
              title={t('Redo (Cmd/Ctrl+Shift+Z)')}
            >
              {ICONS.redo}
            </Button></>}
          </div>
        </div>

        {/* Right cluster: accessible playhead scrubber, edit-point navigation, snapping, and zoom */}
        <div className="timeline-toolbar__cluster">
          <PlayheadScrubber
            playheadMs={editor.playheadMs}
            durationMs={scrubberDurationMs}
            disabled={editor.isBusy || project === null}
            formatTime={formatDuration}
            onSeek={editor.setPlayheadMs}
          />
          <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)' }} />
          <EditorEditPointNavigation disabled={project === null || editor.isBusy} onPrevious={() => stepToEditPoint('previous')} onNext={() => stepToEditPoint('next')} />
          <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)' }} />
          <Button variant="navigation" size="icon" className="timeline-toolbar-button"
            type="button"
            onClick={() => setSnappingEnabled((enabled) => !enabled)}
            aria-pressed={snappingEnabled}
            aria-label="Toggle snapping"
            title={snappingEnabled ? 'Snap to clip edges and playhead (hold Alt to bypass)' : 'Snapping off'}
          >
            {ICONS.magnet}
          </Button>
          <span aria-hidden="true" style={{ width: '1px', height: '18px', background: 'var(--border)' }} />
          <Button variant="navigation" size="icon" className="timeline-toolbar-button"
            type="button"
            onClick={() => zoomBy(1 / 1.4)}
            aria-label="Zoom timeline out"
            title="Zoom out"
          >
            −
          </Button>
          <input
            type="range"
            min="1"
            max="5"
            step="0.1"
            value={zoomLevel}
            onChange={(e) => setZoomLevel(parseFloat(e.target.value))}
            style={{ width: '96px', accentColor: 'var(--primary)', cursor: 'ew-resize' }}
            aria-label="Timeline zoom level"
            title="Adjust timeline zoom level (pinch or Ctrl/Cmd + scroll on the tracks)"
          />
          <Button variant="navigation" size="icon" className="timeline-toolbar-button"
            type="button"
            onClick={() => zoomBy(1.4)}
            aria-label="Zoom timeline in"
            title="Zoom in"
          >
            +
          </Button>
          <Button variant="navigation" size="icon" className="timeline-toolbar-button"
            type="button"
            onClick={fitTimeline}
            disabled={project === null}
            aria-label="Fit the whole timeline"
            title="Fit the whole timeline"
          >
            {ICONS.fitTimeline}
          </Button>
        </div>
      </div>

      {project === null || view === null ? (
        <div className="timeline-empty">Open a project to see editable local tracks.</div>
      ) : (
        <div
          className="timeline-stack"
          ref={(element) => {
            stackRef.current = element;
            if (element !== null) setLaneWidthPx(element.clientWidth);
          }}
          onPointerDown={onStackPointerDown}
          onPointerMove={onStackPointerMove}
          onPointerUp={onStackPointerUp}
          onPointerCancel={onStackPointerUp}
          onDragOver={(event) => {
            if (editor.isBusy || !(event.dataTransfer.types.includes(TIMELINE_DRAG_TYPE) || event.dataTransfer.types.includes('Files'))) return;
            event.preventDefault();
            setNewTrackTargeted(true);
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setNewTrackTargeted(false);
          }}
          onDrop={(event) => onTimelineDrop(event, null)}
          style={{ overflowX: 'auto', position: 'relative', height: '100%', cursor: activeTool === 'hand' ? (panOriginRef.current === null ? 'grab' : 'grabbing') : undefined }}
        >
          {/* Scrollable Container based on zoomLevel */}
          {/* Column, not a content-height grid: the rows keep their natural
              heights and a trailing spacer takes whatever is left, so the
              surface reaches the bottom of the panel instead of stopping under
              the last track. The playhead is absolutely positioned against this
              element, so it runs the full height too. */}
          <div
            style={{
              width: `calc(100% * ${zoomLevel})`,
              minWidth: '100%',
              minHeight: '100%',
              // As tall as all rows, or the ruler and the playhead line stop halfway down.
              height: 'max-content',
              boxSizing: 'border-box',
              position: 'relative',
              display: 'flex',
              flexDirection: 'column',
              gap: '4px',
              padding: 'var(--space-2) var(--space-3)'
            }}
          >

            {/* Slim mono ruler. The scale cell mirrors the track grid (rail + lane),
                so the scrub dot, the lane playhead line, and seek mapping share the exact
                same horizontal coordinate space. */}
            <div
              className="timeline-ruler"
              style={{
                display: 'grid',
                gridTemplateColumns: TRACK_GRID_TEMPLATE,
                gap: 0,
                height: '20px',
                // Flex children shrink by default. In the old grid this row
                // could not be squashed; without this the ruler collapses.
                flexShrink: 0,
                // The time stays in view while many rows scroll by.
                position: 'sticky',
                top: 0,
                overflow: 'visible',
                padding: 0,
                border: 'none',
                background: 'var(--card)'
              }}
            >
              {/* Rail cell: current playhead readout, aligned over the track labels */}
              <strong style={{ alignSelf: 'center', padding: '0 var(--space-2)', fontSize: 'var(--text-micro)', color: 'var(--text-strong)', fontFamily: 'var(--font-mono)', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {formatDuration(editor.playheadMs)}
              </strong>

              {/* Scale cell: same width and left edge as the track lanes; ticks and
                  labels are real times chosen adaptively from the pixel density.
                  Pointer-only visual scrub surface — semantic slider semantics live on PlayheadScrubber. */}
              <div
                ref={rulerScaleRef}
                onPointerDown={onRulerPointerDown}
                onPointerMove={onRulerPointerMove}
                style={{
                  cursor: editor.isBusy ? 'not-allowed' : 'ew-resize',
                  position: 'relative',
                  minWidth: 0,
                  // Visible so the scrub dot can hang below the ruler and meet
                  // the continuous playhead line; edge labels self-suppress.
                  overflow: 'visible'
                }}
              >
                {rulerTicks.map((tick) => (
                  <span
                    key={tick.timeMs}
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      left: `${tick.percent}%`,
                      bottom: 0,
                      width: '1px',
                      height: tick.major ? '7px' : '4px',
                      background: tick.major ? 'var(--border-strong)' : 'var(--border)'
                    }}
                  />
                ))}
                {rulerTicks.map((tick) => {
                  if (tick.label === undefined) return null;
                  const nearRightEdge = rulerWidthPx > 0 && (rulerWidthPx * (100 - tick.percent)) / 100 < 56;
                  if (nearRightEdge && tick.timeMs !== 0) return null;
                  return (
                    <span
                      key={`label-${tick.timeMs}`}
                      aria-hidden="true"
                      style={{
                        position: 'absolute',
                        left: `${tick.percent}%`,
                        top: '1px',
                        transform: tick.timeMs === 0 ? 'none' : 'translateX(-50%)',
                        paddingLeft: tick.timeMs === 0 ? '3px' : 0,
                        fontSize: 'var(--text-micro)',
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-weaker)',
                        lineHeight: 1,
                        whiteSpace: 'nowrap',
                        pointerEvents: 'none'
                      }}
                    >
                      {tick.label}
                    </span>
                  );
                })}
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    right: 0,
                    top: '1px',
                    paddingRight: '3px',
                    fontSize: 'var(--text-micro)',
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--text-weak)',
                    lineHeight: 1,
                    whiteSpace: 'nowrap',
                    pointerEvents: 'none'
                  }}
                >
                  {formatDuration(view.durationMs)}
                </span>

                {/* Playhead scrub-dot handle — same percent space as the lane playhead line */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${playheadPercent}%`,
                    bottom: '-5px',
                    width: '11px',
                    height: '11px',
                    background: 'var(--foreground)',
                    border: '2px solid var(--card)',
                    borderRadius: '50%',
                    transform: 'translateX(-50%)',
                    cursor: 'ew-resize',
                    zIndex: 10,
                    boxShadow: 'var(--shadow-control)',
                    transition: 'left 80ms ease'
                  }}
                  title="Scrub timeline playhead"
                />
              </div>
            </div>

            {/* One continuous playhead line from the ruler dot down through every
                track. It lives at the container level so the 4px row gaps and the
                lanes' overflow clipping cannot break it; the horizontal math
                mirrors the shared rail + lane coordinate space. */}
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: 'calc(var(--space-2) + 17px)',
                bottom: 'var(--space-2)',
                left: `calc(var(--space-3) + ${TRACK_RAIL_WIDTH} + (100% - (2 * var(--space-3)) - ${TRACK_RAIL_WIDTH}) * ${playheadPercent / 100})`,
                width: '1.5px',
                background: 'var(--foreground)',
                zIndex: 4,
                pointerEvents: 'none',
                transition: 'left 80ms ease'
              }}
            />

            {titles.length > 0 && (
              <div className="timeline-track timeline-subtitle-track" style={{ gridTemplateColumns: TRACK_GRID_TEMPLATE }}>
                <div className="timeline-track__label">
                  <span className="timeline-track__name">{t('Text')}</span>
                  <HideButton hidden={textHidden} disabled={editor.isBusy} name={t('Text')} onToggle={() => editor.setTimelineTitlesHidden(!textHidden)}
                    hint={t(textHidden ? 'Show the text again, in the preview and in exports' : 'Hide all text to see the video without it. Nothing is deleted.')} />
                </div>
                <div className="timeline-track__lane timeline-subtitle-track__lane" data-hidden={textHidden || undefined} onClick={addTitleFromClick}>
                  {titles.filter(title => title.timelineStartMs < view.durationMs).map(title => {
                    const widthPercent = (Math.min(title.timelineEndMs, view.durationMs) - title.timelineStartMs) / view.durationMs * 100;
                    if (editingTitle?.id === title.id) return (
                      <input key={title.id} className="timeline-title-input" aria-label={t('Title text')} placeholder={title.text} autoFocus
                        style={{ insetInlineStart: `min(${title.timelineStartMs / view.durationMs * 100}%, calc(100% - 180px))` }}
                        value={editingTitle.text}
                        onChange={event => setEditingTitle({ ...editingTitle, text: event.currentTarget.value })}
                        onBlur={finishTitle}
                        onKeyDown={event => {
                          if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();
                          if (event.key === 'Escape') {
                            discardTitleRef.current = true;
                            event.currentTarget.blur();
                          }
                        }} />
                    );
                    return (
                    <button key={title.id} type="button" className="timeline-subtitle-cue"
                      onDoubleClick={() => setEditingTitle({ id: title.id, text: title.text, added: false })}
                      title={`${formatDuration(title.timelineStartMs)} – ${formatDuration(title.timelineEndMs)} · ${title.text}`}
                      onClick={() => editor.setPlayheadMs(title.timelineStartMs)}
                      style={{
                        insetInlineStart: `${title.timelineStartMs / view.durationMs * 100}%`,
                        inlineSize: `max(${widthPercent / 2}%, calc(${widthPercent}% - 1px))`
                      }}><span>{title.text}</span></button>
                    );
                  })}
                </div>
              </div>
            )}
            {/* On top because the top track is the front picture, which is where a new video track goes. */}
            <div className="timeline-new-track" ref={newTrackRowRef} data-testid="timeline-new-track" data-targeted={newTrackTargeted} style={{ gridTemplateColumns: TRACK_GRID_TEMPLATE }}>
              <div className="timeline-new-track__actions" role="group" aria-label={t('Add a track')}>
                <Button variant="default" size="sm" type="button" disabled={editor.isBusy} aria-label={t('Add video track')} title={t('Add video track')} onClick={() => editor.addTimelineTrack('video')}>+ {t('Video')}</Button>
                <Button variant="default" size="sm" type="button" disabled={editor.isBusy} aria-label={t('Add audio track')} title={t('Add audio track')} onClick={() => editor.addTimelineTrack('audio')}>+ {t('Audio')}</Button>
              </div>
              <div className="timeline-new-track__drop">{t(newTrackTargeted ? 'Release to add it on a new track' : 'Drop a video here for a new track')}</div>
            </div>
            {/* Tracks */}
            {project.timeline.tracks.map((track) => (
              <div
                className="timeline-track"
                data-testid={`timeline-track-${track.id}`}
                key={track.id}
                style={{
                  gridTemplateColumns: TRACK_GRID_TEMPLATE,
                  minHeight: trackMinHeight(track.kind),
                  // The lane inside is min-height 72px. Let the row shrink and
                  // the lane overflows it, painting its background over the
                  // clips on the row below.
                  flexShrink: 0,
                  opacity: trackIsHeard(project.timeline, track) ? 1 : 0.55
                }}
              >
                {/* Compact track rail: kind icon + name, quiet M/S/L toggles */}
                <div
                  className="timeline-track__label"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr)',
                    gridTemplateRows: 'auto auto',
                    gap: '3px',
                    alignContent: 'center',
                    padding: 'var(--space-2)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
                    <span aria-hidden="true" style={{ fontSize: '10px' }}>{track.kind === 'video' ? '🎬' : '🎵'}</span>
                    <strong style={{ fontSize: 'var(--text-micro)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 0', minWidth: 0 }}>
                      {track.name}
                    </strong>
                    {track.kind === 'video' && (
                      <HideButton hidden={trackIsHidden(track)} disabled={editor.isBusy} name={track.name} onToggle={() => editor.setTimelineTrackHidden(track.id, !trackIsHidden(track))}
                        hint={t(trackIsHidden(track) ? 'Show this track again, in the preview and in exports' : 'Hide this track to see the video without it. Its sound still plays.')} />
                    )}
                  </div>

                  {/* One row: the state toggles, then the lifecycle actions.
                      A third row overflowed the 42px audio track height. */}
                  <div style={{ display: 'flex', gap: '2px', alignItems: 'center' }}>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      disabled={editor.isBusy}
                      title={trackIsMuted(track) ? 'Unmute track: hear it again' : track.kind === 'video' ? 'Mute track: silence its sound, keep the picture' : 'Mute track: silence it'}
                      aria-label={trackIsMuted(track) ? 'Unmute track' : 'Mute track'}
                      aria-pressed={trackIsMuted(track)}
                      onClick={(e) => { e.stopPropagation(); editor.setTimelineTrackSound(track.id, { muted: !trackIsMuted(track) }); }}
                      data-tone="danger"
                    >
                      {trackIsMuted(track) ? ICONS.volumeOff : ICONS.volumeOn}
                    </Button>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      disabled={editor.isBusy}
                      title={track.solo ? 'Stop solo: hear every track again' : 'Solo track: hear only this one'}
                      aria-label="Solo track"
                      aria-pressed={track.solo === true}
                      onClick={(e) => { e.stopPropagation(); editor.setTimelineTrackSound(track.id, { solo: track.solo !== true }); }}
                      data-tone="warning"
                    >
                      {ICONS.headphones}
                    </Button>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      title={lockedTracks[track.id] ? 'Unlock track: allow changes again' : 'Lock track: protect its clips from changes'}
                      aria-label={lockedTracks[track.id] ? 'Unlock track' : 'Lock track'}
                      aria-pressed={Boolean(lockedTracks[track.id])}
                      onClick={(e) => { e.stopPropagation(); setLockedTracks(prev => ({ ...prev, [track.id]: !prev[track.id] })); }}
                    >
                      {lockedTracks[track.id] ? ICONS.lock : ICONS.unlock}
                    </Button>

                    {/* Separated because these change the document, not just
                        the view. Insert position is layer order: above means
                        over this track in the composite. */}
                    <span aria-hidden="true" style={{ width: '1px', height: '12px', margin: '0 2px', background: 'var(--line-subtle)' }} />

                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      title="Add a track above, shown in front of this one"
                      aria-label={`Add a track above ${track.name}`}
                      onClick={(e) => { e.stopPropagation(); editor.insertTimelineTrack(track.id, 'above'); }}
                      data-insert
                    >
                      +↑
                    </Button>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      title="Add a track below, shown behind this one"
                      aria-label={`Add a track below ${track.name}`}
                      onClick={(e) => { e.stopPropagation(); editor.insertTimelineTrack(track.id, 'below'); }}
                      data-insert
                    >
                      +↓
                    </Button>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      title="Rename track"
                      aria-label={`Rename ${track.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const next = window.prompt('Track name', track.name);
                        if (next !== null) editor.renameTimelineTrack(track.id, next);
                      }}
                    >
                      ✎
                    </Button>
                    <Button variant="navigation" size="icon" className="timeline-track-button"
                      type="button"
                      title="Remove track and its clips"
                      aria-label={`Remove ${track.name}`}
                      onClick={(e) => { e.stopPropagation(); editor.removeTimelineTrack(track.id); }}
                    >
                      ✕
                    </Button>
                  </div>
                </div>

                {/* Track Lane */}
                <div
                  className="timeline-track__lane"
                  data-testid={`timeline-lane-${track.id}`}
                  data-track-id={track.id}
                  ref={(element) => {
                    if (element === null) {
                      laneElementsRef.current.delete(track.id);
                    } else {
                      laneElementsRef.current.set(track.id, element);
                    }
                  }}
                  onDragOver={(event) => {
                    if (lockedTracks[track.id]) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setNewTrackTargeted(false);
                    setDragOverTrackId(track.id);
                  }}
                  onDragLeave={() => setDragOverTrackId((current) => (current === track.id ? null : current))}
                  onDrop={(event) => { if (!lockedTracks[track.id]) onTimelineDrop(event, track.id); }}
                  onClick={addTitleFromClick}
                  onPointerDown={(event) => {
                    if (activeTool !== 'hand' && !lockedTracks[track.id]) {
                      event.currentTarget.focus({ preventScroll: true });
                      scrubLane(event);
                    }
                  }}
                  tabIndex={-1}
                  role="application"
                  aria-label={`${track.name} lane. Drop assets or clips here.`}
                  style={{
                    minHeight: trackMinHeight(track.kind),
                    // Only the lane, so the button that brings the track back stays clear.
                    opacity: trackIsHidden(track) ? 0.55 : lockedTracks[track.id] ? 0.6 : 1,
                    outline: dragOverTrackId === track.id ? '1.5px dashed var(--ring)' : undefined,
                    outlineOffset: dragOverTrackId === track.id ? '-1.5px' : undefined,
                    background: dragOverTrackId === track.id ? 'color-mix(in srgb, var(--primary) 7%, var(--surface-inset))' : undefined,
                    backgroundImage: lockedTracks[track.id]
                      ? 'repeating-linear-gradient(45deg, var(--os-ui-pattern-line) 0px, var(--os-ui-pattern-line) 6px, transparent 6px, transparent 12px)'
                      : undefined,
                    cursor: lockedTracks[track.id] ? 'not-allowed' : activeTool === 'razor' ? 'crosshair' : activeTool === 'text' ? 'text' : 'default',
                    position: 'relative'
                  }}
                >
                  {/* Track Clips */}
                  {(view.blocksByTrackId[track.id] ?? []).map((block) => {
                    const isPointerDraggingClip = dragPreview?.kind === 'clip' && dragPreview.clipId === block.clip.id;
                    const renderedLeftPercent = isPointerDraggingClip
                      ? Math.max(0, (dragPreview.previewStartMs / Math.max(1, view.durationMs)) * 100)
                      : block.leftPercent;
                    return (
                    <button
                      className={`timeline-clip timeline-clip--${block.kind}${editor.selectedClipIds.includes(block.clip.id) || editor.selectedClipId === block.clip.id ? ' timeline-clip--selected' : ''}`}
                      data-testid={`timeline-clip-${block.clip.id}`}
                      data-clip-id={block.clip.id}
                      data-timeline-start-ms={block.clip.timelineStartMs}
                      key={block.clip.id}
                      type="button"
                      onClick={(event) => {
                        if (suppressNextClickClipIdRef.current === block.clip.id) {
                          suppressNextClickClipIdRef.current = null;
                          return;
                        }
                        if (lockedTracks[track.id] || activeTool === 'text') return;
                        if (activeTool === 'razor') {
                          razorSplitClip(event, block.clip.id);
                          return;
                        }
                        editor.setSelectedClipId(block.clip.id);
                        editor.setPlayheadMs(playheadForClipSelection(block.clip, editor.playheadMs));
                      }}
                      onPointerDown={(event) => {
                        if (event.button !== 0 || lockedTracks[track.id] || activeTool !== 'select') return;
                        event.stopPropagation();
                        const laneRect = event.currentTarget.parentElement?.getBoundingClientRect();
                        if (laneRect === undefined || laneRect.width <= 0) return;
                        const pointerMs = clientXToTimelineMs({
                          clientX: event.clientX,
                          laneLeft: laneRect.left,
                          laneWidth: laneRect.width,
                          durationMs: view.durationMs,
                          snapMs: 1
                        });
                        startPointerDrag({
                          kind: 'clip',
                          pointerId: event.pointerId,
                          clipId: block.clip.id,
                          sourceTrackId: track.id,
                          startClientX: event.clientX,
                          startClientY: event.clientY,
                          offsetMs: pointerMs - block.clip.timelineStartMs,
                          originalStartMs: block.clip.timelineStartMs,
                          moved: false
                        }, event.currentTarget);
                      }}
                      style={{
                        left: `${renderedLeftPercent}%`,
                        width: `${Math.max(block.widthPercent, 2)}%`,
                        cursor: activeTool === 'razor' ? 'crosshair' : activeTool === 'text' ? 'text' : isPointerDraggingClip ? 'grabbing' : undefined,
                        opacity: isPointerDraggingClip ? 0.82 : undefined,
                        outline: isPointerDraggingClip ? '1.5px solid var(--ring)' : undefined,
                        zIndex: isPointerDraggingClip ? 5 : undefined
                      }}
                      title={`${block.assetName} starts at ${formatDuration(block.clip.timelineStartMs)}`}
                      aria-label={`${block.assetName}, ${block.kind} clip from ${formatDuration(block.clip.timelineStartMs)} for ${formatDuration(clipDurationMs(block.clip))}`}
                    >
                      {track.kind === 'video' && editor.project !== null && (
                        <ClipFilmstrip
                          assetId={block.clip.assetId}
                          clip={block.clip}
                          laneWidthPx={laneWidthPx}
                          projectId={editor.project.id}
                          widthPercent={block.widthPercent}
                        />
                      )}
                      {/*
                        On both kinds, because a video clip's own sound is most
                        of the sound in a cut — the phone draws it the same way,
                        as a band along the bottom where the frames stay visible.
                      */}
                      {editor.project !== null && (
                        <ClipWaveform
                          assetId={block.clip.assetId}
                          clip={block.clip}
                          laneWidthPx={laneWidthPx}
                          overFrames={track.kind === 'video'}
                          projectId={editor.project.id}
                          widthPercent={block.widthPercent}
                        />
                      )}
                      <span
                        className="timeline-clip__handle timeline-clip__handle--left"
                        data-testid={`timeline-clip-${block.clip.id}-trim-left`}
                        onPointerDown={(event) => {
                          if (event.button !== 0 || lockedTracks[track.id] || activeTool !== 'select') return;
                          event.stopPropagation();
                          startPointerDrag({
                            kind: 'trim',
                            pointerId: event.pointerId,
                            clipId: block.clip.id,
                            trackId: track.id,
                            edge: 'left',
                            startClientX: event.clientX,
                            startClientY: event.clientY,
                            moved: false
                          }, event.currentTarget);
                        }}
                        aria-hidden="true"
                      />
                      <LeftOutBands clip={block.clip} assets={editor.project?.assets ?? []} />
                      <strong>{block.assetName}</strong>
                      <small>{formatDuration(clipDurationMs(block.clip))}</small>
                      <span
                        className="timeline-clip__handle timeline-clip__handle--right"
                        data-testid={`timeline-clip-${block.clip.id}-trim-right`}
                        onPointerDown={(event) => {
                          if (event.button !== 0 || lockedTracks[track.id] || activeTool !== 'select') return;
                          event.stopPropagation();
                          startPointerDrag({
                            kind: 'trim',
                            pointerId: event.pointerId,
                            clipId: block.clip.id,
                            trackId: track.id,
                            edge: 'right',
                            startClientX: event.clientX,
                            startClientY: event.clientY,
                            moved: false
                          }, event.currentTarget);
                        }}
                        aria-hidden="true"
                      />
                    </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {/* Takes the remaining height so the timeline fills its panel.
                Clicking it clears the selection, like empty space in any NLE. */}
            <div
              style={{ flex: '1 1 auto', minHeight: '16px' }}
              onPointerDown={(event) => {
                if (event.target === event.currentTarget) editor.clearSelection();
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
