import { parentPort, workerData } from 'node:worker_threads';

import { copyAssetFile, type CopyAssetFileInput } from './assetFileCopy';

/** How a copy is going, and how it ended. */
export type CopyAnswer = { readonly bytes: number } | { readonly size: number } | { readonly error: string; readonly code?: string; readonly refused: boolean };

const REPORT_EVERY_MS = 100;

if (parentPort) {
  const port = parentPort, tell = (answer: CopyAnswer): void => port.postMessage(answer);
  let waiting = 0, toldAt = 0;
  copyAssetFile(workerData as CopyAssetFileInput, bytes => {
    waiting += bytes;
    if (Date.now() - toldAt < REPORT_EVERY_MS) return;
    tell({ bytes: waiting });
    waiting = 0; toldAt = Date.now();
  }).then(size => { tell({ bytes: waiting }); tell({ size }); }, (error: unknown) => {
    const { name, message, code } = error as NodeJS.ErrnoException;
    tell({ error: message, refused: name === 'ProjectStoreError', ...(typeof code === 'string' ? { code } : {}) });
  });
}
