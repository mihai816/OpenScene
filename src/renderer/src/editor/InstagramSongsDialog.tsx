import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { InstagramSoundKind, InstagramSoundListing, SoundName, SoundTrend } from '../../../shared/instagramSounds';
import { Button, Dialog, DialogContent, DialogTitle, Input } from '../../components/ui';
import { formatDuration } from '../format';
import { useI18n, type Translate } from '../i18n';

function trendText(trend: SoundTrend | undefined, t: Translate): string | null {
  if (trend === undefined || trend.kind === 'first-check') return null;
  return trend.kind === 'new' ? t('New') : t('Listed on {count} days', { count: trend.days });
}

const soundLabel = ({ title, by }: SoundName): string => by === undefined ? title : `${title} · ${by}`;

function InstagramSongs({ chosen, onChoose }: { readonly chosen: SoundName | null; readonly onChoose?: ((song: SoundName | null) => void) | undefined }): ReactElement {
  const { t } = useI18n();
  const [kind, setKind] = useState<InstagramSoundKind>('music');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [listing, setListing] = useState<InstagramSoundListing | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState<{ readonly id: string; readonly url: string | null } | null>(null);
  const latest = useRef(0), latestPreview = useRef(0);

  const load = useCallback(async (refresh: boolean): Promise<void> => {
    const turn = ++latest.current;
    setLoading(true);
    setError('');
    if (!refresh) setListing(null);
    try {
      const response = await window.videoTool.listInstagramSounds({ kind, ...(query ? { query } : {}), ...(refresh ? { refresh } : {}) });
      if (turn !== latest.current) return;
      if (response.ok) setListing(response.value);
      else setError(response.error.message);
    } catch {
      if (turn === latest.current) setError('Instagram could not be reached. Check the connection and try again.');
    } finally {
      if (turn === latest.current) setLoading(false);
    }
  }, [kind, query]);
  useEffect(() => { void load(false); return () => { latest.current += 1; }; }, [load]);
  useEffect(() => { latestPreview.current += 1; setPlaying(null); }, [kind, query]);
  useEffect(() => () => { latestPreview.current += 1; }, []);
  const playingUrl = playing?.url ?? null;
  useEffect(() => playingUrl === null ? undefined : () => URL.revokeObjectURL(playingUrl), [playingUrl]);

  const play = async (id: string): Promise<void> => {
    const turn = ++latestPreview.current;
    if (playing?.id === id) { setPlaying(null); return; }
    setPlaying({ id, url: null });
    setError('');
    try {
      const response = await window.videoTool.previewInstagramSound({ id });
      if (turn !== latestPreview.current) return;
      if (response.ok) setPlaying({ id, url: URL.createObjectURL(new Blob([new Uint8Array(response.value.bytes)], { type: response.value.mimeType })) });
      else { setPlaying(null); setError(response.error.message); }
    } catch {
      if (turn === latestPreview.current) { setPlaying(null); setError('The preview could not be loaded. Check the connection and try again.'); }
    }
  };

  return <div className="instagram-songs">
    <form className="instagram-songs__search" role="search" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); }}>
      <select className="os-ui-input" aria-label={t('Kind of sound')} value={kind} onChange={event => setKind(event.target.value as InstagramSoundKind)}>
        <option value="music">{t('Music')}</option>
        <option value="original_sound">{t('Original sounds')}</option>
      </select>
      <Input type="search" maxLength={100} value={search} aria-label={t('Search Instagram songs')} placeholder={t('Search Instagram songs')}
        onChange={event => { setSearch(event.target.value); if (event.target.value === '') setQuery(''); }} />
      <Button size="sm" type="submit">{t('Search')}</Button>
      <Button size="sm" disabled={loading} onClick={() => void load(true)}>{t('Refresh')}</Button>
    </form>
    <p className="instagram-songs__note">{query ? t('Results for “{query}”', { query })
      : listing?.trackedSince ? t('Trending now. Compared with the lists saved since {date}.', { date: listing.trackedSince })
        : t('Trending now. OpenScene saves this list once a day while it is open, and shows what is new from the second day.')}</p>
    {error && <p role="alert">{t(error)}</p>}
    {loading && <p role="status">{t('Loading songs…')}</p>}
    {!loading && !error && listing?.sounds.length === 0 && <p>{t('Instagram returned no songs.')}</p>}
    <ul className="instagram-songs__list" aria-label={t('Songs')}>
      {listing?.sounds.map(sound => {
        const trend = trendText(sound.trend, t), selected = chosen?.id === sound.id, active = playing?.id === sound.id;
        return <li key={sound.id} data-selected={selected || undefined}>
          <div className="instagram-songs__name">
            <strong>{sound.title}</strong>
            <span>{[sound.by, sound.durationMs === undefined ? undefined : formatDuration(sound.durationMs), trend].filter(Boolean).join(' · ')}</span>
          </div>
          <Button size="sm" disabled={!sound.canPreview} aria-label={t(active ? 'Stop {title}' : 'Play {title}', { title: sound.title })}
            title={sound.canPreview ? undefined : t('Instagram gave no preview for this song.')} onClick={() => void play(sound.id)}>{t(active ? 'Stop' : 'Play')}</Button>
          {onChoose && <Button size="sm" variant={selected ? 'primary' : 'default'} aria-pressed={selected} aria-label={t(selected ? 'Chosen: {title}' : 'Use {title}', { title: sound.title })}
            onClick={() => onChoose(selected ? null : sound)}>{t(selected ? 'Chosen' : 'Use')}</Button>}
        </li>;
      })}
    </ul>
    {listing !== null && listing.droppedOff.length > 0 && <details>
      <summary>{t('No longer trending ({count})', { count: listing.droppedOff.length })}</summary>
      <p>{listing.droppedOff.map(soundLabel).join(', ')}</p>
    </details>}
    {playingUrl && <audio src={playingUrl} autoPlay onEnded={() => setPlaying(null)} onError={() => { setPlaying(null); setError('This preview cannot be played.'); }} />}
  </div>;
}

export function InstagramSongsDialog({ open, onOpenChange, chosen, onChoose }: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly chosen: SoundName | null;
  /** Absent without a project: there is nothing to pick a song for. */
  readonly onChoose?: ((song: SoundName | null) => void) | undefined;
}): ReactElement {
  const { t } = useI18n();
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="instagram-songs-dialog" aria-describedby={undefined}>
      <DialogTitle>{t('Instagram songs')}</DialogTitle>
      <p className="instagram-songs__note">{t(onChoose ? 'The song you use plays with the video in the preview, and is added when you publish this project as a reel. It is not in the timeline or the MP4.' : 'Open a project to use one of these songs.')}</p>
      <InstagramSongs chosen={chosen} onChoose={onChoose} />
    </DialogContent>
  </Dialog>;
}
