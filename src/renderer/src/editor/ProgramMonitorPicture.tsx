import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { clipSpeed } from '../../../shared/timelineClipGeometry';
import { panelRowStyle } from './clipEffectControls';
import { syncTimelineMediaPlayback, syncTimelineMediaTime, syncTimelineMediaVolume } from './programMonitorMediaSync';
import type { ProgramMonitorVisualLayer } from './programMonitorPreview';

/** A picture shown together with the main one, such as another row of a stacked layout. */
export function ProgramMonitorPicture({ projectId, layer, frame, playing, muted, level, style: placed }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorVisualLayer;
  readonly frame: { readonly width: number; readonly height: number };
  readonly playing: boolean;
  readonly muted: boolean;
  /** Turns every sound of the edit down together. */
  readonly level: number;
  /** Placement and look, worked out by the monitor as for its own picture. */
  readonly style: CSSProperties;
}): ReactElement | null {
  const assetId = layer.asset?.id;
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

  useEffect(() => {
    syncTimelineMediaTime(videoRef.current, layer.sourceTimeMs);
    syncTimelineMediaVolume({ media: videoRef.current, volume: Math.min(1, layer.effects.volume * level) });
  }, [url, layer.sourceTimeMs, layer.effects.volume, level]);

  const speed = clipSpeed(layer.clip);
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    video.playbackRate = speed;
    syncTimelineMediaPlayback({ media: video, shouldPlay: playing, onPlayRejected: () => undefined });
    return () => video.pause();
  }, [url, playing, speed]);

  if (url === null || !layer.asset) return null;
  const { panel } = layer.effects;
  const full: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'hidden' };
  const style: CSSProperties = {
    ...(panel ? {} : { width: '100%', height: '100%', objectFit: 'contain' }),
    ...placed
  };
  return (
    <div style={panel ? panelRowStyle(panel, frame) : full}>
      {layer.asset.kind === 'image'
        ? <img src={url} alt={`Image preview: ${layer.asset.displayName}`} style={style} />
        : <video ref={videoRef} src={url} aria-label={`Video preview: ${layer.asset.displayName}`} muted={muted} playsInline preload="auto" style={style} />}
    </div>
  );
}
