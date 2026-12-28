import { useEffect, useRef, useState, type ReactElement } from 'react';
import { clipSpeed } from '../../../shared/timelineClipGeometry';
import type { ProgramMonitorAudioLayer } from './programMonitorPreview';
import { createTimelineMediaFollower, syncTimelineMediaPlayback, syncTimelineMediaVolume } from './programMonitorMediaSync';

export function ProgramMonitorAudio({ projectId, layer, stretch, playing, muted, level }: {
  readonly projectId: string;
  readonly layer: ProgramMonitorAudioLayer;
  /** Counts the left-out parts already jumped over. */
  readonly stretch: number;
  readonly playing: boolean;
  readonly muted: boolean;
  /** Turns every sound of the edit down together. */
  readonly level: number;
}): ReactElement | null {
  const assetId = layer.asset?.id;
  const [url, setUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const [follow] = useState(createTimelineMediaFollower);
  const speed = clipSpeed(layer.clip);
  useEffect(() => {
    if (assetId === undefined) return;
    let active = true;
    void window.videoTool.getAssetPlaybackUrl({ projectId, assetId }).then(response => {
      if (active && response.ok) setUrl(response.value.url);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [assetId, projectId]);

  useEffect(() => {
    follow(audioRef.current, { sourceTimeMs: layer.sourceTimeMs, speed, playing, stretch });
  }, [follow, url, layer.sourceTimeMs, speed, playing, stretch]);

  useEffect(() => {
    syncTimelineMediaVolume({ media: audioRef.current, volume: layer.mediaVolume * level });
  }, [url, layer.mediaVolume, level]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio === null) return;
    syncTimelineMediaPlayback({ media: audio, shouldPlay: playing, onPlayRejected: () => undefined });
    return () => audio.pause();
  }, [url, playing]);

  return url === null ? null : <audio hidden ref={audioRef} src={url} muted={muted} preload="auto" />;
}
