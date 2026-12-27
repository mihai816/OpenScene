import { useState, type ReactElement } from 'react';
import { Button } from '../components/ui';
import { useAgentChat } from './AgentChatContext';
import { AgentModelPicker } from './AgentModelPicker';
import { InstagramSongsDialog } from './editor/InstagramSongsDialog';
import { useInstagramSong } from './editor/instagramSongPreference';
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

/** The song for everything made from this project. Instagram adds it when the video is published, so it never ends up in a file. */
export function StudioMusic({ projectId, without, narrow }: { /** For the tool panel of the editor. */ readonly narrow?: boolean; readonly projectId: string | undefined; /** What is heard when no song is chosen. */ readonly without: string }): ReactElement {
  const { t } = useI18n();
  const { song, choose } = useInstagramSong(projectId);
  const [open, setOpen] = useState(false);
  return <div className={`studio-choice${narrow ? ' studio-choice--narrow' : ''}`} role="group" aria-label={t('Music')}>
    <strong>{t('Music')}</strong>
    <div className="studio-choice__picker">
      {song && <span className="studio-choice__song" title={song.title}>♪ {song.by ? `${song.title} · ${song.by}` : song.title}</span>}
      <Button size="sm" disabled={projectId === undefined} title={t(projectId === undefined ? 'Add your videos first.' : 'Songs that are popular on Instagram now, or search for one.')} onClick={() => setOpen(true)}>{t(song ? 'Change song' : 'Choose a song from Instagram')}</Button>
      {song && <Button size="sm" variant="ghost" onClick={() => choose(null)}>{t('Remove song')}</Button>}
    </div>
    <span>{t(song ? 'You hear it in the preview, and Instagram adds it when you publish from here. A saved file has no song in it.' : without)}</span>
    {open && <InstagramSongsDialog open onOpenChange={setOpen} chosen={song} onChoose={choose} />}
  </div>;
}
