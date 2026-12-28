import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../components/ui';
import type { ClipNotesAction, ClipNotesStatus } from '../../shared/clipNotes';
import { useI18n } from './i18n';
import { openSettings } from './openSettings';

const ACTIVE_POLL_MS = 2_000, QUIET_POLL_MS = 6_000;

/** Follows the background look at the videos of one project. */
export function useClipNotes(projectId: string | null): { readonly status: ClipNotesStatus | null; readonly act: (action: ClipNotesAction) => void } {
  const [latest, setLatest] = useState<{ readonly projectId: string; readonly status: ClipNotesStatus } | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (projectId === null || typeof window.videoTool?.clipNotesStatus !== 'function') return;
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      let active = false;
      try {
        // Nobody reads it in a hidden window.
        const response = document.hidden ? null : await window.videoTool.clipNotesStatus(projectId);
        if (live && response?.ok) { setLatest({ projectId, status: response.value }); active = response.value.state === 'working' || response.value.state === 'busy'; }
      } catch { /* The next look may work. */ }
      if (live) timer = setTimeout(() => { void read(); }, active ? ACTIVE_POLL_MS : QUIET_POLL_MS);
    };
    void read();
    return () => { live = false; clearTimeout(timer); };
  }, [projectId, revision]);
  const act = (action: ClipNotesAction): void => {
    if (projectId === null) return;
    void window.videoTool.clipNotesAct(projectId, action).then(response => { if (response.ok) setLatest({ projectId, status: response.value }); }).catch(() => undefined).finally(() => setRevision(value => value + 1));
  };
  return { status: latest?.projectId === projectId ? latest!.status : null, act };
}

/** One line about the notes, only while there is something to know or to do. */
export function ClipNotesBar({ status, act }: { readonly status: ClipNotesStatus | null; readonly act: (action: ClipNotesAction) => void }): ReactElement | null {
  const { t } = useI18n();
  if (!status || status.state === 'off') return null;
  const total = status.described + status.queued, counts = { done: status.described, total };
  const button = (label: string, action: ClipNotesAction, title?: string): ReactElement => <Button type="button" size="sm" variant="ghost" title={title} onClick={() => act(action)}>{label}</Button>;
  const settings = <Button type="button" size="sm" variant="ghost" onClick={() => openSettings('clip-notes')}>{t('Clip notes settings')}</Button>;
  const describe = t('Sends a few small pictures of each video to the model chosen in Settings, Clip notes');
  const line = (text: string, actions: ReactElement, problem = false): ReactElement => <div className="clip-notes-bar" data-problem={problem || undefined} role="status">
    <span title={status.current}>{text}</span><span className="clip-notes-bar__actions">{actions}</span>
  </div>;
  switch (status.state) {
    case 'working': return line(t('Describing your videos: {done} of {total} done', counts), button(t('Pause'), 'pause'));
    case 'busy': return line(t('Your computer is busy, so describing videos waits: {done} of {total} done', counts), <>{button(t('Describe now'), 'now')}{button(t('Pause'), 'pause')}</>);
    case 'paused': return line(t('Describing videos is paused: {done} of {total} done', counts), button(t('Resume'), 'resume'));
    case 'stopped': return line(t(status.message ?? 'Describing the videos stopped.'), <>{button(t('Try again'), 'resume')}{settings}</>, true);
  }
  if (status.missing === 0) return null;
  return status.failed.length === status.missing
    ? line(t('Videos that could not be described: {count}', { count: status.missing }), <>{button(t('Try again'), 'describe', describe)}{settings}</>, true)
    : line(t('Videos without notes: {count}. Notes help the agent find the right clips.', { count: status.missing }), <>{button(t('Describe them'), 'describe', describe)}{settings}</>);
}
