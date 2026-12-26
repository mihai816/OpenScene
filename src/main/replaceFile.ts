import { rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const BUSY_CODES: ReadonlySet<unknown> = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_WINDOW_MS = 5_000;
const replacing = new Map<string, Promise<void>>();

/** Lets a save that is waiting for the file go first. Call it before opening a file that `replaceFile` publishes. */
export async function afterReplacement(file: string): Promise<void> {
  await replacing.get(resolve(file))?.catch(() => undefined);
}

/**
 * Puts a finished temporary file in place of the current one.
 *
 * Windows refuses while anything has the old file open, including this app
 * reading it or a virus scanner. That clears in milliseconds, so it is tried
 * again rather than losing a save. `guard` runs right before every attempt.
 */
export async function replaceFile(temporaryFile: string, targetFile: string, guard?: () => void): Promise<void> {
  const key = resolve(targetFile);
  const work = publish(temporaryFile, targetFile, guard);
  replacing.set(key, work);
  try {
    await work;
  } finally {
    if (replacing.get(key) === work) replacing.delete(key);
  }
}

async function publish(temporaryFile: string, targetFile: string, guard?: () => void): Promise<void> {
  const deadline = Date.now() + RETRY_WINDOW_MS;
  for (let waitMs = 2; ; waitMs = Math.min(waitMs * 2, 100)) {
    guard?.();
    try {
      return await rename(temporaryFile, targetFile);
    } catch (error) {
      if (process.platform !== 'win32' || !BUSY_CODES.has((error as NodeJS.ErrnoException).code) || Date.now() >= deadline) throw error;
    }
    await delay(waitMs);
  }
}
