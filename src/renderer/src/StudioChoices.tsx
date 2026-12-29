import { useState, type ReactElement } from 'react';
import { Button } from '../components/ui';
import { useAgentChat } from './AgentChatContext';
import { AgentModelPicker } from './AgentModelPicker';
import { InstagramSongsDialog } from '../../features/music/renderer/InstagramSongsDialog';
import { useInstagramSong } from '../../features/music/renderer/instagramSongPreference';
import { OwnSongsDialog } from '../../features/music/renderer/OwnSongsDialog';
import { songFileTitle, useOwnSong } from '../../features/music/renderer/ownSongPreference';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import { useI18n } from './i18n';
import { openSettings } from './openSettings';
import './studioChoices.css';

/** Which model does the work of this page, and the place to change it. It is the same choice as in the chat. */
export function StudioModel({ note }: { readonly note?: string }): ReactElement {
  const { t } = useI18n();
  const { isBusy, pendingApproval, reasoningEffort, setReasoningEffort, localChatRuntime, localChatModel, setLocalChatRuntime } = useAgentChat();
  return <div className="studio-choice" role="group" aria-label={t('Model')}>
    <strong>{t('Model')}</strong>
    <div className="studio-choice__picker">
      <AgentModelPicker reasoningEffort={reasoningEffort} onReasoningEffortChange={setReasoningEffort} onOpenSettings={() => openSettings('providers')}
        localChatRuntime={localChatRuntime} localChatModel={localChatModel} onLocalChatRuntimeChange={setLocalChatRuntime} runtimeLocked={isBusy || !!pendingApproval} />
    </div>
    <span>{t(note ?? 'Does the work on this page. The chat uses the same one.')}</span>
  </div>;
}

/** The song for everything made from this project. Instagram adds its songs when the video is published, so those never end up in a file. A song from this computer does. */
export function StudioMusic({ projectId, without, narrow, editor }: { /** For pages that can put a song from this computer into what they make. */ readonly editor?: TimelineEditorController; /** For the tool panel of the editor. */ readonly narrow?: boolean; readonly projectId: string | undefined; /** What is heard when no song is chosen. */ readonly without: string }): ReactElement {
  const { t } = useI18n();
  const { song, choose } = useInstagramSong(projectId);
  const { ownSong: ownChoice, chooseOwn } = useOwnSong(editor?.project), ownSong = song ? null : ownChoice;
  const [open, setOpen] = useState<'' | 'instagram' | 'own'>('');
  return <div className={`studio-choice${narrow ? ' studio-choice--narrow' : editor ? ' studio-choice--stacked' : ''}`} role="group" aria-label={t('Music')}>
    <strong>{t('Music')}</strong>
    <div className="studio-choice__picker">
      {song && <span className="studio-choice__song" title={song.title}>♪ {song.by ? `${song.title} · ${song.by}` : song.title}</span>}
      {ownSong && <span className="studio-choice__song" title={ownSong.displayName}>♪ {songFileTitle(ownSong.displayName)}</span>}
      {editor && <Button size="sm" disabled={projectId === undefined} title={t('Songs from your music folder, or any song file. Only post music you may use.')} onClick={() => setOpen('own')}>{t(ownSong ? 'Change my song' : 'Choose a song from this computer')}</Button>}
      <Button size="sm" disabled={projectId === undefined} title={t(projectId === undefined ? 'Add your videos first.' : 'Songs that are popular on Instagram now, or search for one.')} onClick={() => setOpen('instagram')}>{t(song ? 'Change song' : 'Choose a song from Instagram')}</Button>
      {(song ?? ownSong) && <Button size="sm" variant="ghost" onClick={() => { choose(null); chooseOwn(null); }}>{t('Remove song')}</Button>}
    </div>
    <span>{t(song ? 'You hear it in the preview, and Instagram adds it when you publish from here. A saved file has no song in it.' : ownSong ? 'It plays from the start of every short and is in the saved file. It gets quieter while somebody speaks.' : without)}</span>
    {open === 'instagram' && <InstagramSongsDialog open onOpenChange={next => { if (!next) setOpen(''); }} chosen={song} onChoose={next => { choose(next); if (next) chooseOwn(null); }} />}
    {open === 'own' && editor && <OwnSongsDialog editor={editor} onClose={() => setOpen('')} chosenId={ownSong?.id ?? null} onChoose={next => { chooseOwn(next); if (next) choose(null); }} />}
  </div>;
}
