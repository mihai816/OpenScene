import { useCallback, useEffect, useState, type ReactElement } from 'react';
import type { ExportFolderStatus } from '../../shared/exportFolder';
import type { ApiResponse } from '../../shared/models';
import { Button } from '../components/ui';
import { useI18n } from './i18n';

const CHANGE_EVENT = 'openscene-export-folder-change';

/** Where exported videos are saved, and how to change it. */
export function ExportFolderRow(): ReactElement {
  const { t } = useI18n();
  const [status, setStatus] = useState<ExportFolderStatus | null>(null), [error, setError] = useState('');
  const run = useCallback(async (ask: () => Promise<ApiResponse<ExportFolderStatus>>): Promise<void> => {
    setError('');
    try {
      const response = await ask();
      // Export and Settings can both be open. Each one shows the same choice.
      if (response.ok) window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: response.value }));
      else setError(response.error.message);
    } catch { setError('The export folder could not be changed. Try again.'); }
  }, []);
  useEffect(() => {
    const changed = (event: Event): void => setStatus((event as CustomEvent<ExportFolderStatus>).detail);
    window.addEventListener(CHANGE_EVENT, changed);
    void run(() => window.videoTool.getExportFolder());
    return () => window.removeEventListener(CHANGE_EVENT, changed);
  }, [run]);
  const name = status?.name ?? null;
  return <div className="export-folder" role="group" aria-label={t('Export folder')}>
    <span role="status">{status === null ? t('Save to') : name === null ? t('Save to: the project folder')
      : status.missing ? t('The folder {name} cannot be found. Is its drive connected?', { name }) : t('Save to: {name}, for all projects', { name })}</span>
    <Button size="sm" title={t('Choose one folder where the exported videos of all projects are saved.')}
      onClick={() => void run(() => window.videoTool.chooseExportFolder())}>{t(name === null ? 'Choose folder…' : 'Change…')}</Button>
    {name !== null && <Button size="sm" variant="ghost" title={t('Save each video in the "exports" folder inside its project again.')}
      onClick={() => void run(() => window.videoTool.resetExportFolder())}>{t('Use project folder')}</Button>}
    {error && <span role="alert">{t(error)}</span>}
  </div>;
}
