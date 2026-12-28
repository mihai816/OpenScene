import { PlaybackTransport, ReviewPlaybackTransport } from './PlaybackTransport';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode, type SyntheticEvent } from 'react';

import type { TimelineEditorController } from './useTimelineEditor';
import { clipDetailPreview, clipMaskPreview, effectCssFilter, effectCssTransform, panelPictureStyle, panelRowStyle, type PreviewGeometry } from './clipEffectControls';
import { ClipDetailFilter } from './ClipDetailFilter';
import { buildTimelineView } from './editorTimelineView';
import {
  programMonitorPreviewLoadState,
  type ProgramMonitorPreviewLoadState
} from './mediaLoadFailures';
import {
  createTimelineMediaFollower,
  syncTimelineMediaPlayback,
  syncTimelineMediaVolume,
  type TimelineMediaEffectsElement
} from './programMonitorMediaSync';
import { buildProgramMonitorPreview, programMonitorPlayerKey, upcomingProgramMonitorPreview, type ProgramMonitorAudioLayer, type ProgramMonitorVisualLayer } from './programMonitorPreview';
import { REEL_VOLUME } from '../../../shared/publishing';
import type { ClipEffects, MediaAsset } from '../../../shared/timelineTypes';
import { ProgramMonitorDissolvePreview } from './ProgramMonitorDissolve';
import { chromaKeySvg } from '../../../shared/chromaKey';
import { ProgramMonitorAudio } from './ProgramMonitorAudio';
import { FinishedSoundAudio } from './FinishedSoundAudio';
import { SubjectPickLayer } from './SubjectPickLayer';
import { InstagramSongPreview } from './InstagramSongPreview';
import { useInstagramSong } from './instagramSongPreference';
import { useFinishedSound } from './useFinishedSound';
import { ProgramMonitorPicture } from './ProgramMonitorPicture';
import { activeCaptionWord, captionLineRuns, captionPose, captionWords } from '../../../shared/captionWords';
import { titlePreviewLayout, titlesAt } from '../../../shared/titlePreviewLayout';
import { resolvedTitleStyle } from '../../../shared/captionStyle';
import { titleFontCssFamily, titleShadowColor } from '../../../shared/titleTypography';
import { useTitleFontFaces } from './useTitleFontFaces';
import { shownTimeline } from '../../../shared/trackVisibility';
import { socialSafeArea } from '../../../shared/socialSafeArea';
import { leftOutOnTimeline } from '../../../shared/leftOut';
import { useSmoothPlayhead } from './useSmoothPlayhead';
import { clipSpeed } from '../../../shared/timelineClipGeometry';
import { useExportFrame } from './exportFramePreference';
import { useI18n } from '../i18n';

type ProgramMonitorProps = {
  readonly editor: TimelineEditorController;
  readonly exportControl?: ReactNode;
  readonly reviewMode?: boolean;
};

type ProgramMonitorMediaElement = (HTMLAudioElement | HTMLVideoElement) & TimelineMediaEffectsElement;

type PreviewRequestAttempt = {
  completed: boolean;
  readonly id: number;
  timeoutId: number | null;
};

const PREVIEW_REQUEST_TIMEOUT_MS = 8_000;

function clearPreviewRequestTimeout(attempt: PreviewRequestAttempt): void {
  if (attempt.timeoutId === null) return;
  window.clearTimeout(attempt.timeoutId);
  attempt.timeoutId = null;
}

function firstPreviewLayerAsset(
  visualLayer: ProgramMonitorVisualLayer | null,
  audioLayer: ProgramMonitorAudioLayer | undefined
) {
  return visualLayer?.asset ?? audioLayer?.asset ?? null;
}

/** A caption with the word being said in its own colour. */
function LitCaption({ text, words, active, color }: { readonly text: string; readonly words: ReturnType<typeof captionWords>; readonly active: number; readonly color: string }): ReactElement {
  const lines = text.split('\n');
  const runs = captionLineRuns(lines, words);
  return <>{lines.map((line, lineIndex) => {
    let shown = 0;
    const parts = runs[lineIndex]!.map((run) => {
      const gap = line.slice(shown, run.start);
      shown = run.start + run.text.length;
      return <span key={run.start}>{gap}<span style={run.word === active ? { color } : undefined}>{run.text}</span></span>;
    });
    return <span key={lineIndex}>{lineIndex > 0 && '\n'}{parts}</span>;
  })}</>;
}

export function ProgramMonitor({ editor, exportControl, reviewMode = false }: ProgramMonitorProps): ReactElement {
  const { t } = useI18n();
  const [previewLoadState, setPreviewLoadState] = useState<ProgramMonitorPreviewLoadState>(
    programMonitorPreviewLoadState({ type: 'loading' })
  );
  const [previewRetryRevision, setPreviewRetryRevision] = useState(0);
  const [readyAttemptId, setReadyAttemptId] = useState(0);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [scale, setScale] = useState('Fit');
  const [resolution, setResolution] = useState('Full');
  const [showSafeMargins, setShowSafeMargins] = useState(false);
  const [readyAssetId, setReadyAssetId] = useState<string | null>(null);
  /** Files whose address is already known, so a cut to one does not wait for it. */
  const [knownUrls, setKnownUrls] = useState<ReadonlyMap<string, string>>(new Map());
  const [paintedPlayers, setPaintedPlayers] = useState<ReadonlySet<string>>(new Set());
  const [follow] = useState(createTimelineMediaFollower);
  /*
    The preview pane's size in CSS pixels, watched rather than assumed.

    A title's numbers are output-frame pixels, so drawing them needs to know how
    far the frame was shrunk to fit this pane — and the pane changes size every
    time a splitter moves, so a value read once is wrong for the rest of the
    session.
  */
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const frameRef = useRef<HTMLDivElement | null>(null);
  
  const mediaRef = useRef<ProgramMonitorMediaElement | null>(null);
  const currentPreviewAttemptRef = useRef<PreviewRequestAttempt | null>(null);
  const nextPreviewAttemptIdRef = useRef(0);
  const playbackRequestRevisionRef = useRef(0);
  const project = editor.project;
  const finishedSound = useFinishedSound(project);
  // The clips go quiet while the finished sound plays in their place.
  const clipsMuted = previewMuted || finishedSound.status === 'ready' || finishedSound.status === 'silent';
  const { song, setVolumes } = useInstagramSong(project?.id);
  const [songOn, setSongOn] = useState(true);
  // Instagram turns the whole video down by this when it joins the song.
  const soundLevel = song !== null && songOn ? song.videoVolume / REEL_VOLUME.max : 1;
  const titleReferenceFrame = useExportFrame(project);
  const safeArea = titleReferenceFrame === null ? null : socialSafeArea(titleReferenceFrame);
  // Evaluated in output pixels, like every saved position; the pane's own size
  // comes in once, when the result is drawn.
  const timeline = project?.timeline, assets = project?.assets;
  const timelineView = useMemo(() => timeline === undefined || assets === undefined ? null : buildTimelineView(timeline, assets), [timeline, assets]);
  const durationMs = timelineView?.durationMs ?? 0;
  const gone = useMemo(() => timeline === undefined || assets === undefined ? [] : leftOutOnTimeline(timeline, assets), [timeline, assets]);
  const playheadMs = useSmoothPlayhead(editor.playheadMs, editor.isPlaying, durationMs, gone);
  const stretch = gone.filter(range => range.endMs <= playheadMs).length;
  const previewInput = project === null ? null : {
    assets: project.assets,
    frameHeight: titleReferenceFrame?.height,
    frameWidth: titleReferenceFrame?.width,
    playheadMs,
    timeline: project.timeline
  };
  const previewState = previewInput === null ? null : buildProgramMonitorPreview(previewInput);
  const upcoming = previewInput === null || !editor.isPlaying ? null : upcomingProgramMonitorPreview(previewInput, gone);
  const primaryVisualLayer = previewState?.primaryVisualLayer ?? null;
  const primaryAudioLayer = previewState?.audioLayers[0];
  const asset = firstPreviewLayerAsset(primaryVisualLayer, primaryAudioLayer) ?? editor.selectedAsset;
  const assetId = asset?.id ?? null;
  const projectId = project?.id ?? null;
  const knownUrl = projectId === null || assetId === null ? undefined : knownUrls.get(JSON.stringify([projectId, assetId]));
  // A file loaded before its cut is shown on the very picture that reaches it.
  const loadState = readyAssetId !== assetId && knownUrl !== undefined ? programMonitorPreviewLoadState({ type: 'ready', url: knownUrl }) : previewLoadState;
  const readyPreviewAssetId = loadState.status === 'ready' && (readyAssetId === assetId || knownUrl !== undefined) ? assetId : null;
  const playerKeyOf = (layer: ProgramMonitorVisualLayer): string => `${projectId}/${previewRetryRevision}/${project === null ? '' : programMonitorPlayerKey(project.timeline, layer)}`;
  const playerKey = primaryVisualLayer === null ? `${projectId}/${previewRetryRevision}/${assetId}` : playerKeyOf(primaryVisualLayer);
  const nextLayer = upcoming?.primaryVisualLayer ?? null;
  const nextPlayerKey = nextLayer?.asset?.kind === 'video' ? playerKeyOf(nextLayer) : null;
  const nextUrl = nextLayer?.asset ? knownUrls.get(JSON.stringify([projectId, nextLayer.asset.id])) : undefined;
  const nextPlayer = nextLayer !== null && nextPlayerKey !== null && nextPlayerKey !== playerKey && nextUrl !== undefined ? { key: nextPlayerKey, layer: nextLayer, url: nextUrl } : null;
  const nextAssetId = nextLayer?.asset?.id ?? null;
  const activePreviewAssetId = primaryVisualLayer?.asset?.id ?? primaryAudioLayer?.asset?.id ?? null;
  const readyPreviewIsActivePlaybackClip = activePreviewAssetId !== null && readyPreviewAssetId === activePreviewAssetId;
  const activeClipEffects = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.effects ?? null : null;
  const mediaSourceTimeMs = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.sourceTimeMs ?? primaryAudioLayer?.sourceTimeMs ?? null : null;
  const clipVolume = readyPreviewIsActivePlaybackClip ? primaryVisualLayer?.effects.volume ?? primaryAudioLayer?.mediaVolume ?? null : null;
  const mediaSpeed = primaryVisualLayer === null ? 1 : clipSpeed(primaryVisualLayer.clip);
  const mediaVolume = clipVolume === null ? null : Math.min(1, clipVolume * soundLevel);
  const audioLayers = previewState?.audioLayers.slice(primaryVisualLayer === null ? 1 : 0) ?? [];
  const geometryOf = (source: MediaAsset | null | undefined): PreviewGeometry | undefined =>
    titleReferenceFrame === null ? undefined : { source: source?.metadata, output: titleReferenceFrame, paneWidth: frameSize.width };
  const pictureStyle = (effects: ClipEffects, source: MediaAsset | null | undefined): CSSProperties => {
    const geometry = geometryOf(source);
    return {
    opacity: effects.opacity,
    ...(effects.panel ? panelPictureStyle(effects.panel, effects.mirrored) : { transform: effectCssTransform(effects, geometry), clipPath: clipMaskPreview(effects, geometry)?.clipPath }),
    // The grade, shown where the change is meant to be visible. Undefined when
    // the clip is neutral, so the monitor carries no filter that does nothing.
    filter: effectCssFilter(effects, geometry)
    };
  };
  const activeVideoStyle = activeClipEffects === null ? undefined : pictureStyle(activeClipEffects, primaryVisualLayer?.asset);
  const dissolve = previewState?.dissolve ?? null;
  const shownLayers = [primaryVisualLayer, dissolve?.from, dissolve?.to, ...(previewState?.otherVisualLayers ?? []), nextPlayer?.layer, ...(upcoming?.otherVisualLayers ?? [])];
  const chromaKeys = [...new Map(shownLayers.flatMap(layer => {
    const key = layer ? chromaKeySvg(layer.effects) : null;
    return key === null ? [] : [[key.id, key] as const];
  })).values()];
  const details = [...new Map(shownLayers.flatMap(layer => {
    const detail = layer ? clipDetailPreview(layer.effects, geometryOf(layer.asset)) : null;
    return detail === null ? [] : [[detail.id, detail] as const];
  })).values()];
  const blackOverlayStyle: CSSProperties | undefined = previewState === null || previewState.blackOpacity === 0 ? undefined : {
    background: '#000',
    inset: 0,
    opacity: previewState.blackOpacity,
    pointerEvents: 'none',
    position: 'absolute',
    zIndex: 2
  };

  const setMediaElement = useCallback((element: ProgramMonitorMediaElement | null): void => {
    if (mediaRef.current === element) return;
    playbackRequestRevisionRef.current += 1;
    mediaRef.current = element;
  }, []);

  const rememberUrl = useCallback((project: string, asset: string, url: string | null): void => setKnownUrls(current => {
    const key = JSON.stringify([project, asset]);
    if ((current.get(key) ?? null) === url) return current;
    const next = new Map(current);
    if (url === null) next.delete(key); else next.set(key, url);
    return next;
  }), []);
  const knownUrlRef = useRef(knownUrl);
  useLayoutEffect(() => { knownUrlRef.current = knownUrl; });

  // The next clip's file, asked for while this one plays. A failure waits for the cut, which reports it.
  useEffect(() => {
    if (nextAssetId === null || projectId === null) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId: nextAssetId }).then(response => {
      if (active && response.ok) rememberUrl(projectId, nextAssetId, response.value.url);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [nextAssetId, projectId, rememberUrl]);

  const mountedPlayers = JSON.stringify(nextPlayer === null ? [playerKey] : [playerKey, nextPlayer.key]);
  useEffect(() => {
    // A player that was taken down has to load its picture again.
    const mounted = new Set(JSON.parse(mountedPlayers) as string[]);
    setPaintedPlayers(current => [...current].every(key => mounted.has(key)) ? current : new Set([...current].filter(key => mounted.has(key))));
  }, [mountedPlayers]);
  const markPainted = (key: string): void => setPaintedPlayers(current => current.has(key) ? current : new Set(current).add(key));

  // Before the picture is drawn, so a cut to a loaded file never shows a frame without it.
  useLayoutEffect(() => {
    if (assetId !== null && projectId !== null && knownUrlRef.current !== undefined) {
      const attempt: PreviewRequestAttempt = { completed: true, id: nextPreviewAttemptIdRef.current + 1, timeoutId: null };
      nextPreviewAttemptIdRef.current = attempt.id;
      currentPreviewAttemptRef.current = attempt;
      setReadyAttemptId(attempt.id);
      setReadyAssetId(assetId);
      setPreviewLoadState(programMonitorPreviewLoadState({ type: 'ready', url: knownUrlRef.current }));
      return () => { if (currentPreviewAttemptRef.current === attempt) currentPreviewAttemptRef.current = null; };
    }
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'loading' }));
    setReadyAttemptId(0);
    setReadyAssetId(null);
    if (assetId === null || projectId === null) return;

    const attempt: PreviewRequestAttempt = {
      completed: false,
      id: nextPreviewAttemptIdRef.current + 1,
      timeoutId: null
    };
    nextPreviewAttemptIdRef.current = attempt.id;
    currentPreviewAttemptRef.current = attempt;

    const reportRequestFailure = (): void => {
      if (currentPreviewAttemptRef.current !== attempt || attempt.completed) return;
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      currentPreviewAttemptRef.current = null;
      setReadyAssetId(null);
      setPreviewLoadState(programMonitorPreviewLoadState({ type: 'error' }));
    };

    attempt.timeoutId = window.setTimeout(reportRequestFailure, PREVIEW_REQUEST_TIMEOUT_MS);
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then((response) => {
      if (currentPreviewAttemptRef.current !== attempt || attempt.completed) return;
      if (!response.ok) {
        reportRequestFailure();
        return;
      }
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      setReadyAttemptId(attempt.id);
      setReadyAssetId(assetId);
      rememberUrl(projectId, assetId, response.value.url);
      setPreviewLoadState(programMonitorPreviewLoadState({ type: 'ready', url: response.value.url }));
    }, reportRequestFailure);

    return () => {
      attempt.completed = true;
      clearPreviewRequestTimeout(attempt);
      if (currentPreviewAttemptRef.current === attempt) currentPreviewAttemptRef.current = null;
    };
  }, [assetId, previewRetryRevision, projectId, rememberUrl]);

  const reportMediaFailure = useCallback((attemptId: number): void => {
    const attempt = currentPreviewAttemptRef.current;
    if (attempt === null || attempt.id !== attemptId) return;
    currentPreviewAttemptRef.current = null;
    if (projectId !== null && assetId !== null) rememberUrl(projectId, assetId, null);
    setReadyAssetId(null);
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'error' }));
    editor.setIsPlaying(false);
  }, [assetId, editor.setIsPlaying, projectId, rememberUrl]);

  // A file that failed while it was loading ahead has no more errors to send, so it is asked once it is on.
  useEffect(() => {
    const media = mediaRef.current;
    if (media !== null && media.error !== null && media.error !== undefined) reportMediaFailure(readyAttemptId);
  }, [playerKey, readyAttemptId, reportMediaFailure]);

  const moreToPlayRef = useRef(false);
  useLayoutEffect(() => { moreToPlayRef.current = durationMs - playheadMs > 250; });
  const handleMediaEnded = useCallback((event: SyntheticEvent<ProgramMonitorMediaElement>): void => {
    if (mediaRef.current !== event.currentTarget) return;
    // A clip can use the last frame of its file with more clips to come. The clock stops at the end of the edit.
    if (moreToPlayRef.current) return;
    playbackRequestRevisionRef.current += 1;
    editor.setIsPlaying(false);
  }, [editor.setIsPlaying]);

  useEffect(() => {
    follow(mediaRef.current, { sourceTimeMs: mediaSourceTimeMs, speed: mediaSpeed, playing: editor.isPlaying, stretch });
  }, [editor.isPlaying, follow, mediaSourceTimeMs, mediaSpeed, playerKey, readyAttemptId, stretch]);

  useEffect(() => {
    syncTimelineMediaVolume({ media: mediaRef.current, volume: mediaVolume });
  }, [mediaVolume, playerKey, readyAttemptId]);

  useEffect(() => {
    const media = mediaRef.current;
    const requestRevision = playbackRequestRevisionRef.current + 1;
    playbackRequestRevisionRef.current = requestRevision;

    syncTimelineMediaPlayback({
      media,
      shouldPlay: editor.isPlaying && readyPreviewIsActivePlaybackClip,
      onPlayRejected: () => {
        if (mediaRef.current !== media || playbackRequestRevisionRef.current !== requestRevision) return;
        editor.setIsPlaying(false);
      }
    });
  }, [editor.isPlaying, editor.setIsPlaying, playerKey, readyPreviewIsActivePlaybackClip, readyAttemptId]);

  const retryPreview = (): void => {
    if (asset === null || project === null || previewLoadState.status !== 'error') return;
    setPreviewLoadState(programMonitorPreviewLoadState({ type: 'loading' }));
    setReadyAssetId(null);
    setPreviewRetryRevision((current) => current + 1);
  };

  useEffect(() => {
    const element = frameRef.current;
    if (element === null) return;
    const updateFrameSize = (width: number, height: number): void => {
      if (width > 0 && height > 0) {
        setFrameSize(current => current.width === width && current.height === height ? current : { width, height });
      }
    };
    const observer = new ResizeObserver(([entry]) => {
      if (entry) updateFrameSize(entry.contentRect.width, entry.contentRect.height);
    });
    let frame = 0;
    const onVisibilityChange = (): void => {
      cancelAnimationFrame(frame);
      if (document.visibilityState !== 'visible') return;
      frame = requestAnimationFrame(() => {
        const rect = element.getBoundingClientRect();
        updateFrameSize(rect.width, rect.height);
      });
    };
    observer.observe(element);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  const visibleTitles = titlesAt(timeline === undefined ? undefined : shownTimeline(timeline).titles, playheadMs);
  const titleFonts = useTitleFontFaces(visibleTitles);

  let preview: ReactElement | null;
  let playerUrl: string | null = null;
  if (asset === null || project === null) {
    preview = <div className="preview-frame__empty">{t('Select an asset or place the playhead over a video clip.')}</div>;
  } else {
    switch (loadState.status) {
      case 'loading':
        preview = <div className="preview-frame__empty">{t('Preparing local preview.')}</div>;
        break;
      case 'error':
        preview = (
          <div className="preview-frame__empty" role="alert">
            <p>{loadState.message}</p>
            <button className="button" type="button" onClick={retryPreview}>{t('Retry preview')}</button>
          </div>
        );
        break;
      case 'ready': {
        if (readyPreviewAssetId !== asset.id) {
          preview = <div className="preview-frame__empty">{t('Preparing local preview.')}</div>;
          break;
        }

        const onMediaFailure = (event: SyntheticEvent<ProgramMonitorMediaElement>): void => {
          if (mediaRef.current !== event.currentTarget) return;
          reportMediaFailure(readyAttemptId);
        };
        const mediaLabel = `${asset.kind === 'image' ? 'Image' : 'Audio'} preview: ${asset.displayName}`;
        if (asset.kind === 'video') {
          playerUrl = loadState.url;
          preview = null;
        } else if (asset.kind === 'image') {
          preview = <img key={readyAttemptId} src={loadState.url} alt={mediaLabel} style={activeVideoStyle} onLoad={() => markPainted(playerKey)} onError={() => reportMediaFailure(readyAttemptId)} />;
        } else {
          preview = (
            <div className="preview-frame__empty">
              <span>{mediaLabel}</span>
              <audio muted={clipsMuted} ref={setMediaElement} key={readyAttemptId} src={loadState.url} aria-label={mediaLabel} controls={false} onAbort={onMediaFailure} onEnded={handleMediaEnded} onError={onMediaFailure} />
            </div>
          );
        }
        break;
      }
    }
  }

  // Rows below the first are drawn first, so the top track stays on top as it does in the export.
  const otherPictures = projectId === null || titleReferenceFrame === null ? [] : [...previewState?.otherVisualLayers ?? []].reverse();
  const waitingPictures = projectId === null || titleReferenceFrame === null || project === null ? [] : [...upcoming?.otherVisualLayers ?? []].reverse()
    .filter(layer => !otherPictures.some(shown => playerKeyOf(shown) === playerKeyOf(layer)));
  if (preview !== null && activeClipEffects?.panel && titleReferenceFrame) {
    preview = <div style={panelRowStyle(activeClipEffects.panel, titleReferenceFrame)}>{preview}</div>;
  }

  // The clip on screen and, just before a cut, the next one. The next keeps its element when its turn comes.
  const players = [
    ...(playerUrl === null || asset === null ? [] : [{ key: playerKey, url: playerUrl, name: asset.displayName, panel: activeClipEffects?.panel, style: activeVideoStyle, shown: true }]),
    ...(nextPlayer === null ? [] : [{ key: nextPlayer.key, url: nextPlayer.url, name: nextPlayer.layer.asset?.displayName ?? '', panel: nextPlayer.layer.effects.panel, style: pictureStyle(nextPlayer.layer.effects, nextPlayer.layer.asset), shown: false }])
  ];
  const nextStartSeconds = nextPlayer === null ? 0 : nextPlayer.layer.sourceTimeMs / 1_000;
  const onPlayerFailure = (event: SyntheticEvent<ProgramMonitorMediaElement>): void => {
    if (mediaRef.current === event.currentTarget) reportMediaFailure(readyAttemptId);
  };

  return (
    <section className="program-monitor clip-controls" data-review-mode={reviewMode} aria-labelledby="program-monitor-title">
      <h2 id="program-monitor-title" className="visually-hidden">{t('Program Monitor')}</h2>
      {projectId !== null && audioLayers.map(layer => (
        <ProgramMonitorAudio key={JSON.stringify([projectId, layer.trackId, layer.clip.id, layer.asset?.id])}
          projectId={projectId} layer={layer} stretch={stretch} playing={editor.isPlaying} muted={clipsMuted} level={soundLevel} />
      ))}
      {finishedSound.status === 'ready' && <FinishedSoundAudio key={finishedSound.url} url={finishedSound.url} playheadMs={editor.playheadMs} playing={editor.isPlaying} muted={previewMuted} level={soundLevel} />}

      <div className="monitor-container">
        {(finishedSound.status === 'preparing' || finishedSound.status === 'failed') && (
          <p className="program-monitor__sound-status" role="status" title={finishedSound.status === 'failed' ? finishedSound.message : undefined}>
            {t(finishedSound.status === 'failed' ? 'Playing the original sound. The finished sound could not be prepared.' : 'Preparing the finished sound…')}
          </p>
        )}
        <div className="program-monitor__picture">
          <div
            ref={frameRef}
            className="editor-preview-frame"
            role="group"
            aria-label="Selected asset and active clip preview"
            style={{ '--program-frame-ratio': titleReferenceFrame === null ? 16 / 9 : titleReferenceFrame.width / titleReferenceFrame.height } as CSSProperties}
          >
            {(chromaKeys.length > 0 || details.length > 0) && (
              <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}>
                {chromaKeys.map(key => <filter key={key.id} id={key.id} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={key.matrix} /></filter>)}
                {details.map(detail => <ClipDetailFilter key={detail.id} detail={detail} />)}
              </svg>
            )}
            {projectId !== null && titleReferenceFrame !== null && [...otherPictures, ...waitingPictures].map((layer, index) => (
              <ProgramMonitorPicture key={playerKeyOf(layer)} standby={index >= otherPictures.length}
                projectId={projectId} layer={layer} stretch={stretch} frame={titleReferenceFrame} playing={editor.isPlaying} muted={clipsMuted} level={soundLevel} style={pictureStyle(layer.effects, layer.asset)} />
            ))}
            {preview}
            {players.map(player => (
              <div key={player.key} className="program-monitor__player" data-standby={!player.shown || undefined} aria-hidden={!player.shown || undefined}
                style={{ ...(player.panel && titleReferenceFrame ? panelRowStyle(player.panel, titleReferenceFrame) : { display: 'contents' }), ...(player.shown ? {} : { visibility: 'hidden' }) }}>
                {player.shown
                  ? <video muted={clipsMuted} ref={setMediaElement} key="player" src={player.url} aria-label={`Video preview: ${player.name}`} controls={false} playsInline preload="auto" style={player.style}
                      onLoadedData={() => markPainted(player.key)} onAbort={onPlayerFailure} onEnded={handleMediaEnded} onError={onPlayerFailure} />
                  : <video muted ref={element => { if (element !== null && Math.abs(element.currentTime - nextStartSeconds) > 0.01) element.currentTime = nextStartSeconds; }} key="player" src={player.url} controls={false} playsInline preload="auto" style={player.style}
                      onLoadedData={() => markPainted(player.key)} />}
              </div>
            ))}
            {projectId !== null && dissolve !== null && (
              <ProgramMonitorDissolvePreview key={`${projectId}/${dissolve.from.clip.id}/${dissolve.to.clip.id}`} projectId={projectId} dissolve={dissolve} stretch={stretch} playing={editor.isPlaying}
                covering={!readyPreviewIsActivePlaybackClip || !paintedPlayers.has(playerKey)} styleFor={layer => pictureStyle(layer.effects, layer.asset)} />
            )}
            {blackOverlayStyle === undefined ? null : <div aria-hidden="true" style={blackOverlayStyle} />}
            {/*
              Titles, over the picture and under the safe margins — the margins
              exist to be checked against the words, so they have to stay on top.
            */}
            {project?.timeline.progressBar !== undefined && titleReferenceFrame !== null && durationMs > 0 && (
              <div aria-hidden="true" data-progress-bar style={{ position: 'absolute', left: 0, [project.timeline.progressBar.edge]: 0, zIndex: 4, pointerEvents: 'none',
                width: `${Math.min(100, playheadMs / durationMs * 100)}%`, height: `${project.timeline.progressBar.heightPx / titleReferenceFrame.height * 100}%`, background: project.timeline.progressBar.color }} />
            )}
            {titleFonts.error && <span role="alert">{titleFonts.error}</span>}
            {visibleTitles.length > 0 && titleFonts.ready && (
              <div className="preview-titles" aria-label="Titles at the playhead">
                {visibleTitles.map((title) => {
                  const layout = titlePreviewLayout(title, frameSize, titleReferenceFrame ?? undefined, titleFonts.fonts);
                  const titleStyle = resolvedTitleStyle(title);
                  const elapsedMs = playheadMs - title.timelineStartMs;
                  const pose = captionPose(titleStyle.animation, elapsedMs);
                  const words = titleStyle.highlightColor === undefined ? null : captionWords(title);
                  const background = titleStyle.backgroundOpacity <= 0
                    ? 'transparent'
                    : `${titleStyle.backgroundColor}${Math.round(titleStyle.backgroundOpacity * 255).toString(16).padStart(2, '0')}`;
                  return (
                    <span
                      key={title.id}
                      className="preview-title"
                      style={{
                        color: title.color,
                        fontSize: `${layout.fontSizePx}px`,
                        lineHeight: layout.lineHeight,
                        whiteSpace: 'pre',
                        width: layout.blockWidthPx === undefined ? undefined : `${layout.blockWidthPx}px`,
                        boxSizing: layout.blockWidthPx === undefined ? undefined : 'content-box',
                        fontWeight: titleStyle.fontWeight === 'bold' ? 700 : 400,
                        fontFamily: `"${titleFontCssFamily(titleStyle.fontFamily ?? 'sans')}"`,
                        fontSynthesis: 'none',
                        textShadow: titleStyle.shadow && titleStyle.shadow.opacity > 0
                          ? `${titleStyle.shadow.offsetX * layout.fontSizePx / title.sizePx}px ${titleStyle.shadow.offsetY * layout.fontSizePx / title.sizePx}px 0 ${titleShadowColor(titleStyle.shadow)}` : undefined,
                        backgroundColor: background,
                        padding: `${layout.paddingPx}px`,
                        WebkitTextStroke: layout.outlineWidthPx > 0 ? `${layout.outlineWidthPx}px ${titleStyle.outlineColor}` : undefined,
                        paintOrder: 'stroke fill',
                        opacity: pose.opacity,
                        transform: `translate(${layout.offsetXPx}px, ${layout.offsetYPx + pose.offsetY * layout.fontSizePx}px) scale(${pose.scale})`
                      }}
                    >
                      {words === null ? layout.text : <LitCaption text={layout.text} words={words} active={activeCaptionWord(words, elapsedMs)} color={titleStyle.highlightColor!} />}
                    </span>
                  );
                })}
              </div>
            )}
            {!reviewMode && editor.subjectPick && titleReferenceFrame !== null && (
              <SubjectPickLayer status={editor.subjectPick.status} onPick={at => void editor.followSubjectAt(at, titleReferenceFrame)} onCancel={editor.cancelSubjectPick} />
            )}
            {!reviewMode && showSafeMargins && (
              <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 5 }}>
                {/* Action Safe (90%) */}
                <div style={{ position: 'absolute', inset: '5%', border: '1px dashed rgba(6, 182, 212, 0.4)' }} />
                {/* Title Safe (80%) */}
                <div style={{ position: 'absolute', inset: '10%', border: '1px dashed rgba(99, 102, 241, 0.4)' }} />
                {/* What social apps leave uncovered on a vertical video */}
                {safeArea !== null && titleReferenceFrame !== null && (
                  <div data-social-safe-area style={{ position: 'absolute', left: `${safeArea.left / titleReferenceFrame.width * 100}%`, top: `${safeArea.top / titleReferenceFrame.height * 100}%`,
                    right: `${(1 - safeArea.right / titleReferenceFrame.width) * 100}%`, bottom: `${(1 - safeArea.bottom / titleReferenceFrame.height) * 100}%`, border: '1px solid var(--color-primary)' }} />
                )}
                {/* Center Crosshair */}
                <div style={{ position: 'absolute', top: '50%', left: '25%', right: '25%', height: '1px', background: 'var(--color-line-strong)', transform: 'translateY(-50%)' }} />
                <div style={{ position: 'absolute', left: '50%', top: '25%', bottom: '25%', width: '1px', background: 'var(--color-line-strong)', transform: 'translateX(-50%)' }} />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="monitor-controls">
        {reviewMode ? (
          <ReviewPlaybackTransport positionMs={editor.playheadMs} durationMs={durationMs} playing={editor.isPlaying} disabled={project === null || durationMs <= 0}
            seekDisabled={editor.isBusy} onSeek={editor.setPlayheadMs} onToggle={() => editor.setIsPlaying(!editor.isPlaying)} muted={previewMuted} onMute={() => setPreviewMuted(value => !value)} />
        ) : (
          <div className="program-monitor__transport">
            <PlaybackTransport positionMs={editor.playheadMs} durationMs={durationMs} playing={editor.isPlaying} disabled={project === null || durationMs <= 0}
              onSeek={editor.setPlayheadMs} onToggle={() => editor.setIsPlaying(!editor.isPlaying)} muted={previewMuted} onMute={() => setPreviewMuted(value => !value)} />
          </div>
        )}

        {/* Right: view options */}
        <div className="program-monitor__view-options">
          {/* Safe Margins Button */}
          <button
            type="button"
            aria-label="Toggle broadcast safe margins guide"
            aria-pressed={showSafeMargins}
            onClick={() => setShowSafeMargins(!showSafeMargins)}
            style={{
              background: showSafeMargins ? 'var(--surface-control-selected)' : 'transparent',
              border: 'none',
              color: showSafeMargins ? 'var(--color-primary)' : 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 8px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              height: '22px',
              transition: 'background var(--transition-fast), color var(--transition-fast)'
            }}
            title="Toggle Broadcast Safe Margins Guide"
          >
            Grid
          </button>
          {/* Zoom/Fit Selector */}
          <select
            value={scale}
            onChange={(e) => setScale(e.target.value)}
            aria-label="Preview scale"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 2px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer'
            }}
          >
            <option value="Fit">{t('Fit')}</option>
            <option value="50%">50%</option>
            <option value="100%">100%</option>
          </select>

          {/* Quality Selector */}
          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
            aria-label="Preview playback quality"
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--text-weak)',
              fontSize: 'var(--text-micro)',
              padding: '2px 2px',
              borderRadius: 'var(--radius-xs)',
              cursor: 'pointer'
            }}
          >
            <option value="Full">{t('Full')}</option>
            <option value="1/2">1/2</option>
            <option value="1/4">1/4</option>
          </select>
          {exportControl}
        </div>
      </div>
      {song !== null && <InstagramSongPreview song={song} on={songOn} onToggle={setSongOn} onVolumes={setVolumes}
        playheadMs={editor.playheadMs} durationMs={durationMs} playing={editor.isPlaying} muted={previewMuted} />}
    </section>
  );
}
