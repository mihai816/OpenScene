import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { ApiResponse } from '../../../shared/models';
import type { MusicFolderStatus } from '../shared/musicFolder';
import type { InstagramSoundKind, InstagramSoundListing, SoundName, SoundTrend } from '../shared/instagramSounds';
import { Button, Dialog, DialogContent, DialogTitle, Input } from '../../../renderer/components/ui';
import { formatDuration } from '../../../renderer/src/format';
import { useI18n, type Translate } from '../../../renderer/src/i18n';
import { openSettings } from '../../../renderer/src/openSettings';
import './music.css';

function trendText(trend: SoundTrend | undefined, t: Translate): string | null {
  if (trend === undefined || trend.kind === 'first-check') return null;
  return trend.kind === 'new' ? t('New') : t('Listed on {count} days', { count: trend.days });
}

const NOT_CONNECTED = 'Connect Instagram in Publishing Accounts to see its songs.';
const soundLabel = ({ title, by }: SoundName): string => by === undefined ? title : `${title} · ${by}`;

/** Where the user's own songs are, and how many were found. */
export function MusicFolderRow({ onChange, empty = 'Have some of these songs as files? Choose their folder once. They then play in full with your video.' }: { readonly onChange: () => void; /** What is said before a folder is chosen. */ readonly empty?: string }): ReactElement {
  const { t } = useI18n();
  const [status, setStatus] = useState<MusicFolderStatus | null>(null), [error, setError] = useState('');
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; }, [onChange]);
  const run = useCallback(async (ask: () => Promise<ApiResponse<MusicFolderStatus>>): Promise<void> => {
    setError('');
    try { const response = await ask(); if (response.ok) setStatus(response.value); else setError(response.error.message); } catch { setError('The music folder could not be used. Choose another one.'); }
  }, []);
  // New files since last time are found when the list is opened.
  useEffect(() => { void run(() => window.videoTool.refreshMusicFolder()); }, [run]);
  const reading = status?.reading === true, songs = status?.songs ?? 0, name = status?.name ?? null;
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => void run(() => window.videoTool.getMusicFolder()), 700);
    return () => clearInterval(timer);
  }, [reading, run]);
  useEffect(() => { changed.current(); }, [reading, songs, name]);
  return <div className="instagram-songs__folder" role="group" aria-label={t('My music folder')}>
    <span>{name === null ? t(empty)
      : status?.missing ? t('The folder {name} cannot be found. Is its drive connected?', { name })
      : reading && songs === 0 ? t('Reading {name}…', { name }) : t(songs === 1 ? 'My music folder: {name}, 1 song' : 'My music folder: {name}, {count} songs', { name, count: songs })}</span>
    <Button size="sm" onClick={() => void run(() => window.videoTool.chooseMusicFolder())}>{t(name === null ? 'Choose my music folder…' : 'Change…')}</Button>
    {name !== null && <Button size="sm" variant="ghost" title={t('OpenScene forgets the folder. Your files stay where they are.')} onClick={() => void run(() => window.videoTool.forgetMusicFolder())}>{t('Forget')}</Button>}
    {error && <span role="alert">{t(error)}</span>}
  </div>;
}

function InstagramSongs({ chosen, onChoose }: { readonly chosen: SoundName | null; readonly onChoose?: ((song: SoundName | null) => void) | undefined }): ReactElement {
  const { t } = useI18n();
  const [kind, setKind] = useState<InstagramSoundKind>('music');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [listing, setListing] = useState<InstagramSoundListing | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState<{ readonly id: string; readonly url: string | null; readonly apple?: boolean } | null>(null);
  /** The song that could not be played, so its row can say so. */
  const [silent, setSilent] = useState<{ readonly id: string; readonly why: string } | null>(null);
  const latest = useRef(0), latestPreview = useRef(0);

  const listed = useRef(false);
  const load = useCallback(async (refresh: boolean, quiet = false): Promise<void> => {
    const turn = ++latest.current;
    if (!quiet) { setLoading(true); setError(''); }
    if (!refresh && !quiet) setListing(null);
    try {
      const response = await window.videoTool.listInstagramSounds({ kind, ...(query ? { query } : {}), ...(refresh ? { refresh } : {}) });
      if (turn !== latest.current) return;
      if (response.ok) { setListing(response.value); listed.current = true; }
      else setError(response.error.message);
    } catch {
      if (turn === latest.current) setError('Instagram could not be reached. Check the connection and try again.');
    } finally {
      if (turn === latest.current) setLoading(false);
    }
  }, [kind, query]);
  useEffect(() => { void load(false); return () => { latest.current += 1; }; }, [load]);
  useEffect(() => { latestPreview.current += 1; setPlaying(null); setSilent(null); }, [kind, query]);
  useEffect(() => () => { latestPreview.current += 1; }, []);
  const playingUrl = playing?.url ?? null;
  useEffect(() => playingUrl === null ? undefined : () => URL.revokeObjectURL(playingUrl), [playingUrl]);

  const play = async (id: string, notInstagram = false): Promise<void> => {
    const turn = ++latestPreview.current;
    if (playing?.id === id && !notInstagram) { setPlaying(null); return; }
    setPlaying({ id, url: null });
    setSilent(null);
    try {
      const response = await window.videoTool.previewInstagramSound({ id, listen: true, ...(notInstagram ? { notInstagram } : {}) });
      if (turn !== latestPreview.current) return;
      if (response.ok) setPlaying({ id, url: URL.createObjectURL(new Blob([new Uint8Array(response.value.bytes)], { type: response.value.mimeType })), apple: response.value.courtesyOf === 'apple' });
      else { setPlaying(null); setSilent({ id, why: response.error.message }); }
    } catch {
      if (turn === latestPreview.current) { setPlaying(null); setSilent({ id, why: 'The preview could not be loaded. Check the connection and try again.' }); }
    }
  };

  const folderChanged = useCallback((): void => { if (listed.current) void load(false, true); }, [load]);
  return <div className="instagram-songs">
    <MusicFolderRow onChange={folderChanged} />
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
    {error === NOT_CONNECTED && <div className="instagram-songs__connect"><p>{t('Instagram gives its songs only to professional accounts, which are free: in the Instagram app, open Settings and switch to a creator or business account.')}</p>
      <Button size="sm" variant="primary" onClick={() => openSettings('publishing')}>{t('Connect Instagram')}</Button></div>}
    {loading && <p role="status">{t('Loading songs…')}</p>}
    {!loading && !error && listing?.sounds.length === 0 && <p>{t('Instagram returned no songs.')}</p>}
    <ul className="instagram-songs__list" aria-label={t('Songs')}>
      {listing?.sounds.map(sound => {
        const trend = trendText(sound.trend, t), selected = chosen?.id === sound.id, active = playing?.id === sound.id;
        return <li key={sound.id} data-selected={selected || undefined}>
          <div className="instagram-songs__name">
            <strong>{sound.title}{sound.own && <em className="instagram-songs__own" title={t('Plays in full from your own file.')}>{t('In my folder')}</em>}</strong>
            <span>{[sound.by, sound.durationMs === undefined ? undefined : formatDuration(sound.durationMs), trend].filter(Boolean).join(' · ')}</span>
            {active && playing.apple && <span className="instagram-songs__source">{t('Sample provided courtesy of iTunes. Instagram may play another part.')} <Button size="sm" variant="ghost" onClick={() => void window.videoTool.openInstagramSound({ id: sound.id, where: 'apple' })}>{t('Listen on Apple Music')}</Button></span>}
            {silent?.id === sound.id && <span role="alert">{t(silent.why)}</span>}
          </div>
          {sound.onInstagram && (silent?.id === sound.id || !sound.canPreview) && <Button size="sm" variant="ghost" aria-label={t('Hear {title} on Instagram', { title: sound.title })} onClick={() => void window.videoTool.openInstagramSound({ id: sound.id, where: 'instagram' })}>{t('Hear on Instagram')}</Button>}
          <Button size="sm" aria-busy={active && !playing.url} aria-label={t(active ? 'Stop {title}' : 'Play {title}', { title: sound.title })}
            onClick={() => void play(sound.id)}>{t(active ? playing.url ? 'Stop' : 'Loading…' : 'Play')}</Button>
          {onChoose && <Button size="sm" variant={selected ? 'primary' : 'default'} aria-pressed={selected} aria-label={t(selected ? 'Chosen: {title}' : 'Use {title}', { title: sound.title })}
            onClick={() => onChoose(selected ? null : sound)}>{t(selected ? 'Chosen' : 'Use')}</Button>}
        </li>;
      })}
    </ul>
    {listing !== null && listing.droppedOff.length > 0 && <details>
      <summary>{t('No longer trending ({count})', { count: listing.droppedOff.length })}</summary>
      <p>{listing.droppedOff.map(soundLabel).join(', ')}</p>
    </details>}
    {playingUrl && <audio src={playingUrl} autoPlay onEnded={() => setPlaying(null)} onError={() => {
      // A file the player cannot read. The same song may be there in another form.
      if (playing && !playing.apple) void play(playing.id, true);
      else if (playing) { setSilent({ id: playing.id, why: 'This preview cannot be played.' }); setPlaying(null); }
    }} />}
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
