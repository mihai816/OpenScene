import { useEffect, type ReactElement } from 'react';
import type { PicturePoint } from '../../../shared/clipFraming';
import { useI18n } from '../i18n';

/** Lies over the picture while the user points at what to follow. */
export function SubjectPickLayer({ status, onPick, onCancel }: { readonly status: 'picking' | 'following'; readonly onPick: (at: PicturePoint) => void; readonly onCancel: () => void }): ReactElement {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);
  return <div className="subject-pick" data-status={status} onClick={event => {
    if (status !== 'picking') return;
    const pane = event.currentTarget.getBoundingClientRect();
    onPick({ x: (event.clientX - pane.left) / pane.width, y: (event.clientY - pane.top) / pane.height });
  }}>
    <p role="status" onClick={event => event.stopPropagation()}>{t(status === 'picking' ? 'Click the subject to follow' : 'Following the subject…')}
      <button type="button" onClick={onCancel}>{t('Cancel')}</button></p>
  </div>;
}
