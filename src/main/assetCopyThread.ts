import { Worker } from 'node:worker_threads';

import type { CopyAnswer } from './assetCopyWorker';
import { copyAssetFile, type CopyAssetFile } from './assetFileCopy';
import { ProjectStoreError } from './projectStoreSupport';

/** Starting a thread takes longer than copying a small file. */
const SMALL_FILE_BYTES = 8 * 1_024 * 1_024;

/**
 * Copies on a thread of its own. Copying and checking 50 videos takes minutes of
 * computing, and on the main thread that made the whole window stop answering.
 */
export function copyOnThread(workerPath: string, smallFileBytes = SMALL_FILE_BYTES): CopyAssetFile {
  return (input, onBytes) => input.expectedBytes !== undefined && input.expectedBytes <= smallFileBytes ? copyAssetFile(input, onBytes)
    : new Promise((resolve, reject) => {
      const worker = new Worker(workerPath, { workerData: input });
      // Settled only once the thread is gone, so nothing holds the file when a failed import is cleaned up.
      let end = (): void => reject(new Error('Copying the file stopped.'));
      worker.on('message', (answer: CopyAnswer) => {
        if ('bytes' in answer) onBytes?.(answer.bytes);
        else if ('size' in answer) end = () => resolve(answer.size);
        else end = () => reject(answer.refused ? new ProjectStoreError(answer.error) : Object.assign(new Error(answer.error), answer.code === undefined ? {} : { code: answer.code }));
      });
      worker.on('error', error => { end = () => reject(error); });
      worker.on('exit', () => end());
    });
}
