import { useEffect, useRef, useState, type ReactElement } from 'react';
import { REEL_VOLUME } from '../../publishing/shared/publishing';
import { formatDuration } from '../../../renderer/src/format';
import { useI18n } from '../../../renderer/src/i18n';
import type { ChosenSong, ReelVolumes } from './instagramSongPreference';
import './music.css';

/** Seeking is heard as a click, so a song that is already close is left alone. */
const TOLERANCE_SECONDS = 0.12;

type Loaded = { readonly id: string; readonly url: string | null; readonly error: string | null; readonly own?: boolean };

function useSongUrl({ id, title, by }: { readonly id: string; readonly title: string; readonly by?: string | undefined }): Loaded | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    let active = true, url: string | null = null;
    const settle = (next: Omit<Loaded, 'id'>): void => { if (active) setLoaded({ id, ...next }); };
    void window.videoTool.previewInstagramSound({ id, title, ...(by === undefined ? {} : { by }) }).then(response => {
      if (!active) return;
      if (!response.ok) { settle({ url: null, error: response.error.message }); return; }
      url = URL.createObjectURL(new Blob([new Uint8Array(response.value.bytes)], { type: response.value.mimeType }));
      settle({ url, error: null, own: response.value.courtesyOf === 'own' });
    }).catch(() => settle({ url: null, error: 'The preview could not be loaded. Check the connection and try again.' }));
    return () => { active = false; if (url !== null) URL.revokeObjectURL(url); };
  }, [id, title, by]);
  return loaded?.id === id ? loaded : null;
}

/**
 * The chosen Instagram song beside the edit, from the first frame. Only heard
 * here: it is not on the timeline and never in the MP4.
 */
export function InstagramSongPreview({ song, on, onToggle, onVolumes, playheadMs, durationMs, playing, muted }: {
  readonly song: ChosenSong;
  readonly on: boolean;
  readonly onToggle: (on: boolean) => void;
  readonly onVolumes: (volumes: Partial<ReelVolumes>) => void;
  readonly playheadMs: number;
  readonly durationMs: number;
  readonly playing: boolean;
  readonly muted: boolean;
}): ReactElement {
  const { t } = useI18n();
  const loaded = useSongUrl(song), url = loaded?.url ?? null;
  const ref = useRef<HTMLAudioElement>(null);
  const [length, setLength] = useState<{ readonly url: string; readonly ms: number } | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const lengthMs = length?.url === url && url !== null ? length.ms : null;
  const over = lengthMs !== null && playheadMs >= lengthMs, heard = on && playing && !over;

  useEffect(() => {
    const audio = ref.current;
    if (audio && !over && Math.abs(audio.currentTime - playheadMs / 1000) > (heard ? TOLERANCE_SECONDS : 0.001)) audio.currentTime = playheadMs / 1000;
  }, [url, playheadMs, heard, over, lengthMs]);
  useEffect(() => { if (ref.current) ref.current.volume = song.songVolume / REEL_VOLUME.max; }, [url, song.songVolume]);
  useEffect(() => {
    const audio = ref.current;
    if (!audio || !heard) return;
    void audio.play().catch(() => undefined);
    return () => audio.pause();
  }, [url, heard]);

  const error = loaded?.error ?? (url !== null && broken === url ? 'This preview cannot be played.' : null);
  return <div className="program-monitor__song" role="group" aria-label={t('Instagram song')}>
    {url !== null && <audio hidden ref={ref} src={url} muted={muted} preload="auto" onError={() => setBroken(url)}
      onLoadedMetadata={event => { const ms = event.currentTarget.duration * 1000; if (Number.isFinite(ms)) setLength({ url, ms }); }} />}
    <label className="program-monitor__song-name" title={t('Heard here from the first frame. Instagram may start the song at another point.')}>
      <input type="checkbox" checked={on} onChange={event => onToggle(event.target.checked)} />
      <span>{song.by === undefined ? song.title : `${song.title} · ${song.by}`}</span>
    </label>
    {error !== null ? <span role="alert">{t(error)} {t('Put this song in your music folder to hear it here.')}</span> : url === null ? <span role="status">{t('Loading song…')}</span> : <>
      <label>{t('Song')}<input type="range" aria-label={t('Song volume: {value}%', { value: song.songVolume })} title={`${song.songVolume}%`} disabled={!on}
        min={REEL_VOLUME.min} max={REEL_VOLUME.max} value={song.songVolume} onChange={event => onVolumes({ songVolume: Number(event.target.value) })} /></label>
      <label>{t('Video')}<input type="range" aria-label={t('Video volume: {value}%', { value: song.videoVolume })} title={`${song.videoVolume}%`} disabled={!on}
        min={REEL_VOLUME.min} max={REEL_VOLUME.max} value={song.videoVolume} onChange={event => onVolumes({ videoVolume: Number(event.target.value) })} /></label>
      {lengthMs !== null && lengthMs < durationMs - 100 && <span>{t('Preview ends at {time}', { time: formatDuration(lengthMs) })}</span>}
    </>}
  </div>;
}
