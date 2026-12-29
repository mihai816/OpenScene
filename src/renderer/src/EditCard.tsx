import { useEffect, useRef, useState, type ReactElement } from 'react';

import { Button } from '../components/ui';
import { useI18n } from './i18n';
import { NumberedName } from './NumberedName';
import { SidebarIcon } from './SidebarIcon';
import type { ListedEdit } from './editList';

/** Minutes and seconds, as a player shows them. */
export function editLength(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The time for today, otherwise the day. */
export function editDate(iso: string | undefined, language: string, now = new Date()): string {
  const date = new Date(iso ?? '');
  if (!Number.isFinite(date.getTime())) return '';
  if (date.toDateString() === now.toDateString()) return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  return date.toLocaleDateString(language, { day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** Drawn when the row comes into view. The open edit keeps its picture until it is left, so working on it never waits for one. */
function EditPicture({ projectId, revision, open }: { readonly projectId: string; readonly revision: string | undefined; readonly open: boolean }): ReactElement {
  const frame = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const [picture, setPicture] = useState<string | null>(null);
  const shown = useRef<{ readonly revision: string | undefined; readonly empty: boolean } | null>(null);

  useEffect(() => {
    if (seen || !frame.current) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setSeen(true); });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen || (shown.current && (shown.current.revision === revision || (open && !shown.current.empty)))) return;
    let live = true;
    void window.videoTool.getEditPicture?.({ projectId }).then(response => {
      if (!live || !response.ok) return;
      shown.current = { revision, empty: response.value.dataUrl === null };
      setPicture(response.value.dataUrl);
    }, () => undefined);
    return () => { live = false; };
  }, [seen, projectId, revision, open]);

  return <span className="edit-card__picture" ref={frame}>{picture === null ? <SidebarIcon name="video" /> : <img src={picture} alt="" draggable={false} />}</span>;
}

/** What tells one edit from another: how it looks, how long it is, and where it came from. */
export function EditCard({ edit, label, madeFrom, open }: {
  readonly edit: ListedEdit;
  readonly label: string;
  /** The name of the edit it was made from. */
  readonly madeFrom?: string | undefined;
  readonly open: boolean;
}): ReactElement {
  const { t, language } = useI18n();
  const { durationMs, clipCount, updatedAt, exportedAt } = edit;
  const size = durationMs === undefined ? '' : durationMs === 0 ? t('Empty') : editLength(durationMs);
  const facts = [size, clipCount ? t(clipCount === 1 ? '1 clip' : '{count} clips', { count: clipCount }) : '', editDate(updatedAt, language)].filter(Boolean).join(' · ');
  return <>
    <EditPicture projectId={edit.id} revision={updatedAt} open={open} />
    <span className="edit-card__text">
      <span className="desktop-project-sessions__tab"><NumberedName name={label} /></span>
      {facts && <span className="edit-card__facts">{facts}</span>}
      {(exportedAt !== undefined || madeFrom !== undefined) && <span className="edit-card__facts edit-card__origin">
        {exportedAt !== undefined && <span className="edit-card__exported">{t('Exported')}</span>}
        {madeFrom !== undefined && <span className="edit-card__from">{t('from {edit}', { edit: madeFrom })}</span>}
      </span>}
    </span>
  </>;
}

export function StarButton({ label, starred, onChange }: { readonly label: string; readonly starred: boolean; readonly onChange: (starred: boolean) => void }): ReactElement {
  const { t } = useI18n();
  return <Button variant="ghost" size="icon" className="desktop-icon-button edit-card__star" aria-pressed={starred}
    aria-label={t('Star {edit}', { edit: label })} title={t(starred ? 'Remove the star' : 'Star this edit: it stays at the top, and Clean up keeps it')} onClick={() => onChange(!starred)}>
    <svg viewBox="0 0 24 24" fill={starred ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true"><path d="m12 4 2.5 5.100 5.600.8-4 3.950.9 5.550-5-2.600-5 2.600.9-5.550-4-3.950 5.600-.8z" /></svg>
  </Button>;
}
