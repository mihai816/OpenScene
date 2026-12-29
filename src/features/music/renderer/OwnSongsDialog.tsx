import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { MusicFolderSong } from '../shared/musicFolder';
import { Button, Dialog, DialogContent, DialogTitle, Input } from '../../../renderer/components/ui';
import { useI18n } from '../../../renderer/src/i18n';
import { MusicFolderRow } from './InstagramSongsDialog';
import { songFileTitle } from './ownSongPreference';
import type { TimelineEditorController } from '../../../renderer/src/editor/useTimelineEditor';
import './music.css';

/** A folder can hold thousands. The search finds the rest. */
const SHOWN = 200;
type Row = { readonly key: string; readonly title: string; readonly by?: string | undefined; readonly assetId?: string | undefined; readonly songId?: string | undefined };

function OwnSongs({ editor, chosenId, onChoose, onDone }: { readonly editor: TimelineEditorController; readonly chosenId: string | null; readonly onChoose: (assetId: string | null) => void; readonly onDone: () => void }): ReactElement {
  const { t } = useI18n();
  const projectId = editor.project!.id, assets = editor.project!.assets.filter(asset => asset.kind === 'audio');
  const [songs, setSongs] = useState<readonly MusicFolderSong[] | null>(null), [search, setSearch] = useState('');
  const [playing, setPlaying] = useState<{ readonly key: string; readonly url: string | null } | null>(null);
  const [failed, setFailed] = useState<{ readonly key: string; readonly why: string } | null>(null), [adding, setAdding] = useState('');
  const turn = useRef(0);

  const load = useCallback((): void => {
    void window.videoTool.listMusicFolderSongs().then(response => { if (response.ok) setSongs(response.value); }).catch(() => undefined);
  }, []);
  useEffect(() => () => { turn.current += 1; }, []);
  const url = playing?.url ?? null;
  useEffect(() => url?.startsWith('blob:') ? () => URL.revokeObjectURL(url) : undefined, [url]);

  // A song of the folder that was used before is in the project too. It is listed once.
  const files = new Set(songs?.map(song => song.file));
  const rows: readonly Row[] = [
    ...assets.filter(asset => !files.has(asset.displayName)).map(asset => ({ key: asset.id, title: songFileTitle(asset.displayName), assetId: asset.id })),
    ...(songs ?? []).map(song => ({ key: song.id, title: song.title, by: song.by, songId: song.id, assetId: assets.find(asset => asset.displayName === song.file)?.id }))
  ];
  const wanted = search.trim().toLocaleLowerCase(), found = rows.filter(row => `${row.title} ${row.by ?? ''}`.toLocaleLowerCase().includes(wanted));

  const play = async (row: Row): Promise<void> => {
    const own = ++turn.current;
    setFailed(null);
    if (playing?.key === row.key) { setPlaying(null); return; }
    setPlaying({ key: row.key, url: null });
    const stop = (why: string): void => { if (own === turn.current) { setPlaying(null); setFailed({ key: row.key, why }); } };
    try {
      if (row.songId) {
        const response = await window.videoTool.playMusicFolderSong(row.songId);
        if (!response.ok) stop(response.error.message);
        else if (own === turn.current) setPlaying({ key: row.key, url: URL.createObjectURL(new Blob([new Uint8Array(response.value.bytes)], { type: response.value.mimeType })) });
      } else {
        const response = await window.videoTool.getAssetPlaybackUrl({ projectId, assetId: row.assetId! });
        if (!response.ok) stop(response.error.message);
        else if (own === turn.current) setPlaying({ key: row.key, url: response.value.url });
      }
    } catch { stop('This song could not be read. Choose another one.'); }
  };
  const use = async (row: Row): Promise<void> => {
    setFailed(null);
    if (row.assetId) { onChoose(row.assetId === chosenId ? null : row.assetId); return; }
    setAdding(row.key);
    try {
      const response = await window.videoTool.useMusicFolderSong({ projectId, songId: row.songId! });
      if (response.ok) { editor.mergeAssetsIntoProject(projectId, [response.value]); onChoose(response.value.id); }
      else setFailed({ key: row.key, why: response.error.message });
    } catch { setFailed({ key: row.key, why: 'This song could not be added. Choose another one.' }); }
    finally { setAdding(''); }
  };
  const pickFile = async (): Promise<void> => {
    setFailed(null);
    setAdding('file');
    // Nothing comes back when it failed, and an empty list when somebody closed the window for choosing files.
    const added = await editor.importAssets(['audio']).catch(() => undefined);
    setAdding('');
    if (!added) setFailed({ key: 'file', why: 'The files could not be added.' });
    else if (added[0]) { onChoose(added[0].id); onDone(); }
  };

  return <div className="instagram-songs">
    <MusicFolderRow onChange={load} empty="Choose the folder with your songs once. They are then listed here." />
    <div className="instagram-songs__search">
      <Input type="search" maxLength={100} value={search} aria-label={t('Search my songs')} placeholder={t('Search my songs')} onChange={event => setSearch(event.target.value)} />
      <Button size="sm" disabled={editor.isBusy || adding !== ''} title={t('Use one song file from this computer, wherever it is.')} onClick={() => void pickFile()}>{t('Choose a file…')}</Button>
    </div>
    {failed?.key === 'file' && <p role="alert">{t(failed.why)}</p>}
    {songs !== null && found.length === 0 && <p>{t(rows.length === 0 ? 'No songs yet. Choose your music folder or a file.' : 'No song has these words in its name.')}</p>}
    <ul className="instagram-songs__list" aria-label={t('Songs')}>
      {found.slice(0, SHOWN).map(row => {
        const selected = row.assetId !== undefined && row.assetId === chosenId, active = playing?.key === row.key;
        return <li key={row.key} data-selected={selected || undefined}>
          <div className="instagram-songs__name">
            <strong>{row.title}</strong>
            {row.by && <span>{row.by}</span>}
            {failed?.key === row.key && <span role="alert">{t(failed.why)}</span>}
          </div>
          <Button size="sm" aria-busy={active && !playing.url} aria-label={t(active ? 'Stop {title}' : 'Play {title}', { title: row.title })} onClick={() => void play(row)}>{t(active ? playing.url ? 'Stop' : 'Loading…' : 'Play')}</Button>
          <Button size="sm" variant={selected ? 'primary' : 'default'} disabled={adding !== '' || editor.isBusy} aria-pressed={selected} aria-label={t(selected ? 'Chosen: {title}' : 'Use {title}', { title: row.title })}
            onClick={() => void use(row)}>{t(adding === row.key ? 'Adding…' : selected ? 'Chosen' : 'Use')}</Button>
        </li>;
      })}
    </ul>
    {found.length > SHOWN && <p>{t('Showing {count} of {total} songs. Search to find the others.', { count: SHOWN, total: found.length })}</p>}
    {url && <audio src={url} autoPlay onEnded={() => setPlaying(null)} onError={() => { if (playing) setFailed({ key: playing.key, why: 'This song cannot be played.' }); setPlaying(null); }} />}
  </div>;
}

/** Songs that are files on this computer. Unlike one from Instagram, the chosen song becomes part of the video. */
export function OwnSongsDialog({ editor, onClose, chosenId, onChoose }: { readonly editor: TimelineEditorController; readonly onClose: () => void; readonly chosenId: string | null; readonly onChoose: (assetId: string | null) => void }): ReactElement {
  const { t } = useI18n();
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="instagram-songs-dialog" aria-describedby={undefined}>
      <DialogTitle>{t('My songs')}</DialogTitle>
      <p className="instagram-songs__note">{t('The song you use is put into every short and is in the saved file. Only post music you may use.')}</p>
      {editor.project && <OwnSongs editor={editor} chosenId={chosenId} onChoose={onChoose} onDone={onClose} />}
    </DialogContent>
  </Dialog>;
}
