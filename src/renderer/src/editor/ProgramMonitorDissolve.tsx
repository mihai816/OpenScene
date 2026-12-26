import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import type { ProgramMonitorDissolve, ProgramMonitorDissolveLayer } from './programMonitorPreview';
import { syncTimelineMediaPlayback, syncTimelineMediaTime, syncTimelineMediaVolume } from './programMonitorMediaSync';

const ignoreReady = (): void => undefined;

/** A clip on a lower video track, under the monitor's own picture, with the sound it carries. */
export function ProgramMonitorUnderlay({ muted, ...picture }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorDissolveLayer;
  readonly playing: boolean;
  readonly style: CSSProperties;
  readonly muted: boolean;
}): ReactElement | null {
  return <DissolvePicture {...picture} onReady={ignoreReady} volume={muted ? 0 : picture.layer.effects.volume} />;
}

function DissolvePicture({ projectId, layer, playing, style, onReady, volume = 0 }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorDissolveLayer;
  readonly playing: boolean;
  readonly style: CSSProperties;
  readonly onReady: (clipId: string) => void;
  /** Silent unless asked: in a crossfade the program monitor's own element carries the sound. */
  readonly volume?: number;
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

  useEffect(() => { syncTimelineMediaTime(videoRef.current, layer.sourceTimeMs); }, [url, layer.sourceTimeMs]);

  const shouldPlay = playing && !layer.held;
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    video.playbackRate = layer.speed;
    syncTimelineMediaPlayback({ media: video, shouldPlay, onPlayRejected: () => undefined });
    return () => video.pause();
  }, [url, shouldPlay, layer.speed]);

  useEffect(() => { syncTimelineMediaVolume({ media: videoRef.current, volume: Math.min(1, Math.max(0, volume)) }); }, [url, volume]);

  if (url === null) return null;
  if (layer.asset?.kind === 'image') return <img src={url} alt="" style={style} onLoad={() => onReady(clipId)} />;
  return <video ref={videoRef} src={url} muted={volume <= 0} playsInline preload="auto" style={style}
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
export function ProgramMonitorDissolvePreview({ projectId, dissolve, playing, covering, styleFor }: {
  readonly projectId: string;
  readonly dissolve: ProgramMonitorDissolve;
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
      {[from, to].map(layer => <DissolvePicture key={layer.clip.id} projectId={projectId} layer={layer} playing={playing} style={styleFor(layer)} onReady={onReady} />)}
    </div>
  );
}
