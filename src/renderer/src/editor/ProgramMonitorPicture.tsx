import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react';
import { effectCssFilter, effectCssTransform, panelPictureStyle, panelRowStyle } from './clipEffectControls';
import { syncTimelineMediaPlayback, syncTimelineMediaTime, syncTimelineMediaVolume } from './programMonitorMediaSync';
import type { ProgramMonitorVisualLayer } from './programMonitorPreview';

/** A picture shown together with the main one, such as another row of a stacked layout. */
export function ProgramMonitorPicture({ projectId, layer, frame, playing, muted }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorVisualLayer;
  readonly frame: { readonly width: number; readonly height: number };
  readonly playing: boolean;
  readonly muted: boolean;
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
    syncTimelineMediaVolume({ media: videoRef.current, volume: layer.effects.volume });
  }, [url, layer.sourceTimeMs, layer.effects.volume]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    syncTimelineMediaPlayback({ media: video, shouldPlay: playing, onPlayRejected: () => undefined });
    return () => video.pause();
  }, [url, playing]);

  if (url === null || !layer.asset) return null;
  const { panel } = layer.effects;
  const full: CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', overflow: 'hidden' };
  const style: CSSProperties = {
    opacity: layer.effects.opacity,
    filter: effectCssFilter(layer.effects),
    ...(panel ? panelPictureStyle(panel) : { width: '100%', height: '100%', objectFit: 'contain', transform: effectCssTransform(layer.effects) })
  };
  return (
    <div style={panel ? panelRowStyle(panel, frame) : full}>
      {layer.asset.kind === 'image'
        ? <img src={url} alt={`Image preview: ${layer.asset.displayName}`} style={style} />
        : <video ref={videoRef} src={url} aria-label={`Video preview: ${layer.asset.displayName}`} muted={muted} playsInline preload="auto" style={style} />}
    </div>
  );
}
