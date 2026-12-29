import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../../renderer/components/ui';
import { CLIP_NOTE_LENGTHS, type ClipNote, type ClipNotesAction, type ClipNotesStatus } from '../shared/clipNotes';
import { useI18n } from '../../../renderer/src/i18n';
import { openSettings } from '../../../renderer/src/openSettings';
import './clipNotes.css';

const ACTIVE_POLL_MS = 2_000, QUIET_POLL_MS = 6_000;

/** Follows the background look at the videos of one project. */
export function useClipNotes(projectId: string | null): { readonly status: ClipNotesStatus | null; readonly act: (action: ClipNotesAction, assetId?: string) => void; readonly correct: (assetId: string, what: string) => Promise<boolean> } {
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
  const act = (action: ClipNotesAction, assetId?: string): void => {
    if (projectId === null) return;
    void window.videoTool.clipNotesAct(projectId, action, assetId).then(response => { if (response.ok) setLatest({ projectId, status: response.value }); }).catch(() => undefined).finally(() => setRevision(value => value + 1));
  };
  const correct = async (assetId: string, what: string): Promise<boolean> => {
    if (projectId === null) return false;
    const response = await window.videoTool.clipNotesCorrect(projectId, assetId, what).catch(() => null);
    if (response?.ok) setLatest({ projectId, status: response.value });
    return response?.ok === true;
  };
  return { status: latest?.projectId === projectId ? latest!.status : null, act, correct };
}

/** What a video shows, in its own words under its tile. A click opens it, because a model gets some of them wrong. */
export function ClipNoteLabel({ note, onCorrect, onAgain }: { readonly note: ClipNote; readonly onCorrect: (what: string) => Promise<boolean>; readonly onAgain: () => void }): ReactElement {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const close = (): void => { setDraft(null); setFailed(false); };
  if (draft === null) return <button type="button" className="clip-note-label" aria-label={`${note.what}. ${t('Click to correct this label')}`} title={`${[note.summary, note.people].filter(Boolean).join(' · ')}\n${t('Click to correct this label')}`} onClick={() => setDraft(note.what)}>
    <span>{note.what}</span><span aria-hidden="true">✎</span>
  </button>;
  const save = async (): Promise<void> => { if (await onCorrect(draft.trim())) close(); else setFailed(true); };
  return <form className="clip-note-label__form" onSubmit={event => { event.preventDefault(); if (draft.trim()) void save(); }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
    <input autoFocus aria-label={t('What this video shows')} value={draft} maxLength={CLIP_NOTE_LENGTHS.what} onChange={event => setDraft(event.target.value)} />
    <Button type="submit" size="sm" disabled={!draft.trim()}>{t('Save')}</Button>
    <Button type="button" size="sm" variant="ghost" title={t('Asks the model chosen in Settings, Clip notes to look at this video again')} onClick={() => { onAgain(); close(); }}>{t('Look again')}</Button>
    <Button type="button" size="sm" variant="ghost" onClick={close}>{t('Cancel')}</Button>
    {failed && <p role="alert">{t('The label could not be saved. Try again.')}</p>}
  </form>;
}

/** One line about the notes. Unless `always`, only while there is something to know or to do. */
export function ClipNotesBar({ status, act, always = false }: { readonly status: ClipNotesStatus | null; readonly act: (action: ClipNotesAction) => void; readonly always?: boolean }): ReactElement | null {
  const { t } = useI18n();
  if (!status || status.state === 'off') return null;
  const total = status.described + status.queued, counts = { done: status.described, total };
  const button = (label: string, action: ClipNotesAction, title?: string): ReactElement => <Button type="button" size="sm" variant="ghost" title={title} onClick={() => act(action)}>{label}</Button>;
  const settings = <Button type="button" size="sm" variant="ghost" onClick={() => openSettings('clip-notes')}>{t('Clip notes settings')}</Button>;
  const describe = t('Sends pictures of each video to the model chosen in Settings, Clip notes');
  const line = (text: string, actions: ReactElement, problem = false): ReactElement => <div className="clip-notes-bar" data-problem={problem || undefined} role="status">
    <span title={status.current}>{text}</span><span className="clip-notes-bar__actions">{actions}</span>
  </div>;
  switch (status.state) {
    case 'working': return line(t('Describing your videos: {done} of {total} done', counts), button(t('Pause'), 'pause'));
    case 'busy': return line(t('Your computer is busy, so describing videos waits: {done} of {total} done', counts), <>{button(t('Describe now'), 'now')}{button(t('Pause'), 'pause')}</>);
    case 'paused': return line(t('Describing videos is paused: {done} of {total} done', counts), button(t('Resume'), 'resume'));
    case 'stopped': return line(t(status.message ?? 'Describing the videos stopped.'), <>{button(t('Try again'), 'resume')}{settings}</>, true);
  }
  if (status.missing === 0) return always && status.described > 0 ? line(t('Videos with notes: {count}. Click a label to correct it.', { count: status.described }),
    <>{button(t('Describe again'), 'again', t('Looks at every video again with the model chosen in Settings, Clip notes. Labels you corrected stay.'))}{settings}</>) : null;
  return status.failed.length === status.missing
    ? line(t('Videos that could not be described: {count}', { count: status.missing }), <>{button(t('Try again'), 'describe', describe)}{settings}</>, true)
    : line(t('Videos without notes: {count}. Notes help the agent find the right clips.', { count: status.missing }), <>{button(t('Describe them'), 'describe', describe)}{settings}</>);
}
