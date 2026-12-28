import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { ProgramMonitorDissolve, ProgramMonitorDissolveLayer } from './programMonitorPreview';
import { createTimelineMediaFollower, syncTimelineMediaPlayback, syncTimelineMediaTime } from './programMonitorMediaSync';

function DissolvePicture({ projectId, layer, stretch, playing, style, onReady }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorDissolveLayer;
  readonly stretch: number;
  readonly playing: boolean;
  readonly style: CSSProperties;
  readonly onReady: (clipId: string) => void;
}): ReactElement | null {
  const assetId = layer.asset?.id;
  const clipId = layer.clip.id;
  const [url, setUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (assetId === undefined) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then(response => {
      if (active && response.ok) setUrl(response.value.url);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [assetId, projectId]);

  const [follow] = useState(createTimelineMediaFollower);
  const shouldPlay = playing && !layer.held;
  useEffect(() => {
    follow(videoRef.current, { sourceTimeMs: layer.sourceTimeMs, speed: layer.speed, playing: shouldPlay, stretch });
  }, [follow, url, layer.sourceTimeMs, layer.speed, shouldPlay, stretch]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    syncTimelineMediaPlayback({ media: video, shouldPlay, onPlayRejected: () => undefined });
    return () => video.pause();
  }, [url, shouldPlay]);

  if (url === null) return null;
  if (layer.asset?.kind === 'image') return <img src={url} alt="" style={style} onLoad={() => onReady(clipId)} />;
  // Muted always: the program monitor's own element carries the sound.
  return <video ref={videoRef} src={url} muted playsInline preload="auto" style={style}
    onLoadedData={event => {
      syncTimelineMediaTime(event.currentTarget, layer.sourceTimeMs);
      if (!event.currentTarget.seeking) onReady(clipId);
    }}
    onSeeked={() => onReady(clipId)} />;
}

/**
 * Both pictures of a crossfade, over the monitor's single one.
 *
 * Mounted a little before the crossfade so both are decoded when it starts. It
 * stays hidden until they are, which leaves a plain cut rather than a flash of
 * black, and it outlives the crossfade only until the monitor has the next
 * picture on screen.
 */
export function ProgramMonitorDissolvePreview({ projectId, dissolve, stretch, playing, covering, styleFor }: {
  readonly projectId: string;
  readonly dissolve: ProgramMonitorDissolve;
  readonly stretch: number;
  readonly playing: boolean;
  /** The monitor has nothing to show yet, so a finished crossfade keeps its last picture up. */
  readonly covering: boolean;
  readonly styleFor: (layer: ProgramMonitorDissolveLayer) => CSSProperties;
}): ReactElement {
  const [ready, setReady] = useState<ReadonlySet<string>>(new Set());
  const onReady = useCallback((clipId: string) => setReady(current => current.has(clipId) ? current : new Set(current).add(clipId)), []);
  const { from, to, phase } = dissolve;
  const visible = ready.has(to.clip.id) && (phase === 'during' ? ready.has(from.clip.id) : phase === 'after' && covering);
  return (
    <div className="program-monitor__dissolve" data-crossfade={visible ? 'visible' : 'hidden'} aria-hidden="true" style={{ visibility: visible ? 'visible' : 'hidden' }}>
      {[from, to].map(layer => <DissolvePicture key={layer.clip.id} projectId={projectId} layer={layer} stretch={stretch} playing={playing} style={styleFor(layer)} onReady={onReady} />)}
    </div>
  );
}
