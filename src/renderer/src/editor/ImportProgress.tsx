import { useEffect, useRef, type ReactElement } from 'react';

import type { AssetImportProgress } from '../../../shared/assetImportProgress';
import { useI18n } from '../i18n';

const GIGABYTE = 1_024 ** 3, MEGABYTE = 1_024 ** 2;

/** Both sizes in the unit of the whole, so they can be compared. */
export function importSizes({ bytesDone, bytesTotal }: AssetImportProgress): readonly [string, string] {
  const [unit, name, digits] = bytesTotal >= GIGABYTE ? [GIGABYTE, 'GB', 1] as const : [MEGABYTE, 'MB', 0] as const;
  return [(bytesDone / unit).toFixed(digits), `${(bytesTotal / unit).toFixed(digits)} ${name}`];
}

/** Null while it is too early to say. */
export function secondsLeft({ bytesDone, bytesTotal }: AssetImportProgress, elapsedMs: number): number | null {
  if (elapsedMs < 3_000 || bytesDone < bytesTotal * 0.02) return null;
  return Math.ceil(elapsedMs / bytesDone * (bytesTotal - bytesDone) / 1_000);
}

/** Files are copied into the project, which takes minutes for a card full of 4K video. */
export function ImportProgress({ progress }: { readonly progress?: AssetImportProgress | null | undefined }): ReactElement | null {
  const { t } = useI18n(), startedAt = useRef(0), running = progress != null;
  useEffect(() => { if (running) startedAt.current = performance.now(); }, [running]);
  if (progress == null) return null;
  const [done, total] = importSizes(progress), left = startedAt.current === 0 ? null : secondsLeft(progress, performance.now() - startedAt.current);
  const number = Math.min(progress.filesTotal, progress.filesDone + 1), percent = progress.bytesTotal === 0 ? 0 : Math.floor(progress.bytesDone / progress.bytesTotal * 100);
  return <div className="import-progress">
    <strong role="status">{progress.filesTotal === 1 ? t('Adding your file…') : t('Adding file {number} of {count}…', { number, count: progress.filesTotal })}</strong>
    <progress max={100} value={percent} aria-label={t('Adding files to the project')} />
    <span>{[`${percent}%`, t('{done} of {total}', { done, total }),
      left === null ? '' : left < 60 ? t('less than a minute left') : t('about {count} min left', { count: Math.ceil(left / 60) })].filter(Boolean).join(' · ')}</span>
  </div>;
}
