import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { clipSpeed } from '../../../shared/timelineClipGeometry';
import { panelRowStyle } from './clipEffectControls';
import { createTimelineMediaFollower, syncTimelineMediaPlayback, syncTimelineMediaVolume } from './programMonitorMediaSync';
import type { ProgramMonitorVisualLayer } from './programMonitorPreview';

/** A picture shown together with the main one, such as another row of a stacked layout. */
export function ProgramMonitorPicture({ projectId, layer, stretch, frame, playing, muted, level, standby = false, style: placed }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorVisualLayer;
  /** Counts the left-out parts already jumped over. */
  readonly stretch: number;
  readonly frame: { readonly width: number; readonly height: number };
  readonly playing: boolean;
  readonly muted: boolean;
  /** Turns every sound of the edit down together. */
  readonly level: number;
  /** Loaded ahead of its cut: ready at its first frame, but not shown or heard yet. */
  readonly standby?: boolean;
  /** Placement and look, worked out by the monitor as for its own picture. */
  readonly style: CSSProperties;
}): ReactElement | null {
  const assetId = layer.asset?.id;
  const [url, setUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [follow] = useState(createTimelineMediaFollower);
  const speed = clipSpeed(layer.clip);
  const running = playing && !standby;
  useEffect(() => {
    if (assetId === undefined) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then(response => {
      if (active && response.ok) setUrl(response.value.url);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [assetId, projectId]);

  useEffect(() => {
    follow(videoRef.current, { sourceTimeMs: layer.sourceTimeMs, speed, playing: running, stretch });
  }, [follow, url, layer.sourceTimeMs, speed, running, stretch]);

  useEffect(() => {
    syncTimelineMediaVolume({ media: videoRef.current, volume: Math.min(1, layer.effects.volume * level) });
  }, [url, layer.effects.volume, level]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    syncTimelineMediaPlayback({ media: video, shouldPlay: running, onPlayRejected: () => undefined });
    return () => video.pause();
  }, [url, running]);

  if (url === null || !layer.asset) return null;
  const { panel } = layer.effects;
  const full: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'hidden' };
  const style: CSSProperties = {
    ...(panel ? {} : { width: '100%', height: '100%', objectFit: 'contain' }),
    ...placed
  };
  return (
    <div aria-hidden={standby || undefined} data-standby={standby || undefined} style={{ ...(panel ? panelRowStyle(panel, frame, layer.effects) : full), ...(standby ? { visibility: 'hidden' } : {}) }}>
      {layer.asset.kind === 'image'
        ? <img src={url} alt={`Image preview: ${layer.asset.displayName}`} style={style} />
        : <video ref={videoRef} src={url} aria-label={`Video preview: ${layer.asset.displayName}`} muted={muted || standby} playsInline preload="auto" style={style} />}
    </div>
  );
}
