import { useState, type ReactElement } from 'react';
import type { TimelineEditorController } from '../../../renderer/src/editor/useTimelineEditor';
import { Button } from '../../../renderer/components/ui';
import { useI18n } from '../../../renderer/src/i18n';
import { MusicFolderRow } from '../../music/renderer/InstagramSongsDialog';
import { OwnSongsDialog } from '../../music/renderer/OwnSongsDialog';
import { songFileTitle } from '../../music/renderer/ownSongPreference';

/**
 * The music of a reel in one row: chosen for you, one of your songs, or none. A song from Instagram and the built-in
 * beats are set further down, and are named here so that nobody wonders what they will hear.
 */
export function ReelMusic({ editor, directed, sound, instagram, other, usual, inProject, disabled, onChoose }: { readonly editor: TimelineEditorController; readonly directed: boolean; readonly sound: string; /** The song from Instagram that is used. */ readonly instagram: string | null; /** The built-in beat that was chosen. */ readonly other: string | null; /** What is heard when nothing is chosen, for the formats that do not look for a song. */ readonly usual: string; /** Songs of the project that Claude can choose from. */ readonly inProject: readonly string[]; readonly disabled: boolean; readonly onChoose: (sound: string) => void }): ReactElement {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const songId = sound.startsWith('song:') ? sound.slice(5) : null, own = editor.project?.assets.find(asset => asset.id === songId), automatic = !sound && !instagram;
  return <div className="reel-music">
    <div className="reel-studio__row" role="radiogroup" aria-label={t('Music')}>
      <Button size="sm" role="radio" variant={automatic ? 'primary' : 'default'} aria-checked={automatic} disabled={disabled} title={t(directed ? 'Claude takes the song that fits your clips best, and another one next time.' : 'The music this format is made for.')} onClick={() => onChoose('')}>{t(directed ? 'Let Claude choose a song' : 'Automatic')}</Button>
      <Button size="sm" role="radio" variant={own ? 'primary' : 'default'} aria-checked={Boolean(own)} disabled={disabled || !editor.project} title={t(editor.project ? 'Songs from your music folder, or any song file. Only post music you may use.' : 'Add your videos first.')} onClick={() => setOpen(true)}>{own ? `♪ ${songFileTitle(own.displayName)}` : t('Choose a song…')}</Button>
      <Button size="sm" role="radio" variant={sound === 'none' ? 'primary' : 'default'} aria-checked={sound === 'none'} disabled={disabled} title={t('Only the sound of your clips is heard.')} onClick={() => onChoose('none')}>{t('No music')}</Button>
      {(instagram ?? other) !== null && <span>♪ {instagram ?? other}</span>}
    </div>
    {automatic && !directed && <p>{usual}</p>}
    {automatic && directed && (inProject.length > 0 ? <p>{inProject.length === 1 ? t('Uses the song in this project: {name}', { name: songFileTitle(inProject[0]!) }) : t('Claude takes the one of the {count} songs in this project that fits best.', { count: inProject.length })}</p>
      : <><MusicFolderRow onChange={() => undefined} empty="Choose the folder with your songs once. Claude then finds the one that fits each reel. Without it, a simple beat is made." /><p>{t('Claude gets the names of these songs to choose one. The songs themselves stay on this computer.')}</p></>)}
    {open && <OwnSongsDialog editor={editor} onClose={() => setOpen(false)} chosenId={songId} onChoose={id => onChoose(id ? `song:${id}` : '')} />}
  </div>;
}
