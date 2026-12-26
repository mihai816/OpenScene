import { useEffect, useRef, type ReactElement } from 'react';

/** Seeking is heard as a click, so sound that is already close is left alone. */
const TOLERANCE_SECONDS = 0.12;

/** One file for the whole edit, held to the playhead. */
export function FinishedSoundAudio({ url, playheadMs, playing, muted, level }: { readonly url: string; readonly playheadMs: number; readonly playing: boolean; readonly muted: boolean; readonly level: number }): ReactElement {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (audio && Math.abs(audio.currentTime - playheadMs / 1000) > (playing ? TOLERANCE_SECONDS : 0.001)) audio.currentTime = playheadMs / 1000;
  }, [url, playheadMs, playing]);
  useEffect(() => {
    const audio = ref.current;
    if (!audio || !playing) return;
    void audio.play().catch(() => undefined);
    return () => audio.pause();
  }, [url, playing]);
  useEffect(() => { if (ref.current) ref.current.volume = level; }, [url, level]);
  return <audio hidden ref={ref} src={url} muted={muted} preload="auto" />;
}
