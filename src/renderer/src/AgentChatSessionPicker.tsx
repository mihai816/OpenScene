import { useRef, useState, type ReactElement } from 'react';

import {
  Button, Dialog, DialogContent, DialogDescription, DialogTitle,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger
} from '../components/ui';
import { NumberedName } from './NumberedName';
import { SidebarIcon } from './SidebarIcon';
import { useAgentChat } from './AgentChatContext';
import { formatAgentChatTime } from './agentChatHistoryView';
import { localizedVideoTabLabel, type AgentChatSessionRow, type VideoChatFolder, type VideoChatTab, type VideoChatTreeNode } from './agentChatSessions';
import { useI18n } from './i18n';

type Props = {
  readonly busy: boolean;
  readonly onOpenChat: () => void;
  readonly videoChatTabs?: readonly VideoChatTreeNode[];
  readonly onOpenVideoChat?: (tab: VideoChatTab) => void;
  /** What a row shows. Without it, an icon and the name. */
  readonly renderVideoCard?: (tab: VideoChatTab, open: boolean) => ReactElement | null;
  readonly renderVideoActions?: (projectId: string) => ReactElement | null;
  readonly renderFolderActions?: (folder: VideoChatFolder) => ReactElement | null;
};

export function AgentChatSessionPicker({ busy, onOpenChat, videoChatTabs, onOpenVideoChat, renderVideoCard, renderVideoActions, renderFolderActions }: Props): ReactElement {
  const { t } = useI18n();
  const { sessions, activeProject, startNewSession, switchSession, deleteSession, isBusy, pendingApproval } = useAgentChat();
  const [doomed, setDoomed] = useState<AgentChatSessionRow | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const newSessionButton = useRef<HTMLButtonElement>(null);
  const menuOpensDialog = useRef(false);
  const disabled = busy || isBusy || pendingApproval !== null;

  if (videoChatTabs && onOpenVideoChat) {
    const renderBranches = (tabs: readonly VideoChatTreeNode[]): ReactElement =>
      <ul className="desktop-project-sessions__list">
          {tabs.map(tab => {
            if ('runId' in tab) {
              return <li key={tab.runId} className="desktop-project-folder">
                <details className="desktop-project-autoclip" open>
                  <summary className="desktop-project-sessions__session"><SidebarIcon name="folder" /><span className="desktop-project-sessions__title" title={tab.group ?? 'AutoClip'}>{tab.group ?? 'AutoClip'}</span></summary>
                  {renderBranches(tab.children)}
                </details>
                {renderFolderActions?.(tab)}
              </li>;
            }
            const current = activeProject?.projectId === tab.projectId && activeProject.chatTab === tab.chatTab;
            return (
              <li key={`${tab.projectId}:${tab.chatTab}`}>
                <div className="desktop-project-video-row">
                <Button variant="navigation" size="sm" className="desktop-project-sessions__session"
                  title={renderVideoCard ? localizedVideoTabLabel(tab.label, t) : undefined} data-chat-tab={tab.chatTab} aria-current={current ? 'true' : undefined}
                  disabled={disabled} onClick={() => onOpenVideoChat(tab)}>
                  {renderVideoCard?.(tab, current) ?? <>
                    <SidebarIcon name="video" />
                    <span className="desktop-project-sessions__tab" title={localizedVideoTabLabel(tab.label, t)}><NumberedName name={localizedVideoTabLabel(tab.label, t)} /></span>
                  </>}
                </Button>
                {renderVideoActions?.(tab.projectId)}
                </div>
              </li>
            );
          })}
      </ul>;
    return <section className="desktop-project-sessions" aria-label={t('Video versions')}>{renderBranches(videoChatTabs)}</section>;
  }

  return (
    <section className="desktop-project-sessions" aria-label={t('채팅 세션')}>
      <div className="desktop-project-sessions__heading">
        <span>{t('채팅 세션')}</span>
        <Button
          ref={newSessionButton}
          type="button"
          variant="ghost" size="icon" className="desktop-icon-button"
          disabled={disabled}
          title={t('새 채팅 세션')}
          aria-label={t('새 채팅 세션')}
          onClick={() => { startNewSession(); onOpenChat(); }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </Button>
      </div>
      <ul className="desktop-project-sessions__list">
        {sessions.map(session => (
          <li key={session.conversationId} className="desktop-project-video-row">
            <Button
              type="button"
              variant="navigation" size="sm" className="desktop-project-sessions__session"
              aria-current={session.isActive ? 'true' : undefined}
              title={session.updatedAt ? formatAgentChatTime(session.updatedAt) : undefined}
              disabled={disabled}
              onClick={() => { void switchSession(session.conversationId); onOpenChat(); }}
            >
              <SidebarIcon name="chat" />
              <span className="desktop-project-sessions__title">{session.title}</span>
              {session.updatedAt && <time className="desktop-project-sessions__time" dateTime={session.updatedAt}>{formatAgentChatTime(session.updatedAt)}</time>}
            </Button>
            {session.messageCount > 0 && <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon" className="desktop-icon-button" disabled={disabled}
                  title={t('Chat menu')} aria-label={t('Chat menu for {title}', { title: session.title })}>⋯</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" onCloseAutoFocus={event => {
                if (menuOpensDialog.current) event.preventDefault();
                menuOpensDialog.current = false;
              }}>
                <DropdownMenuItem variant="destructive" disabled={disabled} onSelect={() => {
                  menuOpensDialog.current = true;
                  setDeleteFailed(false); setDoomed(session); setConfirming(true);
                }}>{t('Delete chat')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>}
          </li>
        ))}
      </ul>
      <Dialog open={confirming} onOpenChange={open => { if (!open && !isBusy) setConfirming(false); }}>
        <DialogContent closeLabel={t('Close')} onCloseAutoFocus={event => { event.preventDefault(); newSessionButton.current?.focus(); }}>
          <DialogTitle>{t('Delete chat')}</DialogTitle>
          <DialogDescription>{t('This permanently deletes the messages. Your videos and edits stay as they are.')}</DialogDescription>
          <form className="desktop-projects__form" onSubmit={event => {
            event.preventDefault();
            if (doomed === null || disabled) return;
            setDeleteFailed(false);
            void deleteSession(doomed.conversationId).then(deleted => { if (deleted) setConfirming(false); else setDeleteFailed(true); });
          }}>
            <strong>{doomed?.title}</strong>
            {deleteFailed && <p role="alert">{t('The chat could not be deleted. Try again.')}</p>}
            <Button variant="primary" type="submit" disabled={disabled}>{t('영구 삭제')}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
