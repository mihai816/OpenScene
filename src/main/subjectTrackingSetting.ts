import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ApiResponse } from '../shared/models';
import { isSubjectTrackingMode, type SubjectTrackingMode } from '../shared/subjectTrackingMode';
import { isPlainRecord } from '../shared/timelineValidationPrimitives';
import { fail, ok } from './ipcResponses';

/** Kept in the main process, so the agent cannot turn it on. A missing or unreadable choice counts as off. */
export class SubjectTrackingSetting {
  private chosen: SubjectTrackingMode = 'off';
  private work: Promise<unknown> = Promise.resolve();
  constructor(private readonly directory: string) {}

  get mode(): SubjectTrackingMode { return this.chosen; }

  async load(): Promise<void> {
    try {
      const saved: unknown = JSON.parse(await readFile(join(this.directory, 'subject-tracking.json'), 'utf8'));
      this.chosen = isPlainRecord(saved) && isSubjectTrackingMode(saved.mode) ? saved.mode : 'off';
    } catch { this.chosen = 'off'; }
  }

  set(mode: unknown): Promise<ApiResponse<SubjectTrackingMode>> {
    if (!isSubjectTrackingMode(mode)) return Promise.resolve(fail('INVALID_INPUT', 'Choose off, on or auto.'));
    const saved = this.work.then(async (): Promise<ApiResponse<SubjectTrackingMode>> => {
      const temporary = join(this.directory, `.subject-tracking.${randomUUID()}.tmp`);
      try {
        await mkdir(this.directory, { recursive: true });
        await writeFile(temporary, JSON.stringify({ mode }), { flag: 'wx' });
        await rename(temporary, join(this.directory, 'subject-tracking.json'));
      } catch { return fail('UNKNOWN_ERROR', 'This choice could not be saved. Try again.'); }
      finally { await rm(temporary, { force: true }).catch(() => undefined); }
      this.chosen = mode;
      return ok(mode);
    });
    this.work = saved;
    return saved;
  }
}
