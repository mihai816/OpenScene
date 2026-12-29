import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { afterReplacement, replaceFile } from './replaceFile';

const fileSchema = z.object({ starred: z.array(z.string()), exportedAt: z.record(z.string(), z.string()) });
type Saved = z.infer<typeof fileSchema>;

const receiptSchema = z.object({ projectRevision: z.object({ projectId: z.string() }), delivery: z.object({ exportedAt: z.iso.datetime() }) });

/** When each project was last exported, from the receipts beside finished videos. The videos themselves are not read. */
export async function pastExports(directories: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const latest = new Map<string, string>();
  for (const directory of new Set(directories)) {
    for (const name of await readdir(directory).catch(() => [])) {
      if (!name.endsWith('.provenance.json')) continue;
      const path = join(directory, name);
      try {
        if ((await stat(path)).size > 4 * 1024 * 1024) continue;
        const { projectRevision: { projectId }, delivery: { exportedAt } } = receiptSchema.parse(JSON.parse(await readFile(path, 'utf8')));
        if ((latest.get(projectId) ?? '') < exportedAt) latest.set(projectId, exportedAt);
      } catch { /* Not a receipt of this app. */ }
    }
  }
  return latest;
}

/**
 * Which edits the user starred, and when each one was last exported.
 *
 * Kept beside the projects rather than in them: a project file with a key that
 * an older OpenScene does not know cannot be opened there.
 */
export class EditMarks {
  private readonly file: string;
  private saved: Promise<Saved> | null = null;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: {
    readonly directory: string;
    /** Videos exported before marks were kept. Asked once, when there is no file yet. */
    readonly pastExports?: () => Promise<ReadonlyMap<string, string>>;
  }) {
    this.file = join(deps.directory, 'edit-marks.json');
  }

  async of(projectId: string): Promise<{ readonly starred?: true; readonly exportedAt?: string }> {
    const { starred, exportedAt } = await this.load();
    const at = Object.hasOwn(exportedAt, projectId) ? exportedAt[projectId] : undefined;
    return { ...(starred.includes(projectId) ? { starred: true as const } : {}), ...(at === undefined ? {} : { exportedAt: at }) };
  }

  setStarred(projectId: string, starred: boolean): Promise<void> {
    return this.change(saved => ({ ...saved, starred: [...saved.starred.filter(id => id !== projectId), ...(starred ? [projectId] : [])] }));
  }

  markExported(projectId: string, at: Date): Promise<void> {
    return this.change(saved => ({ ...saved, exportedAt: { ...saved.exportedAt, [projectId]: at.toISOString() } }));
  }

  async forget(projectIds: readonly string[]): Promise<void> {
    const gone = new Set(projectIds), { starred, exportedAt } = await this.load();
    if (![...starred, ...Object.keys(exportedAt)].some(id => gone.has(id))) return;
    await this.change(saved => ({
      starred: saved.starred.filter(id => !gone.has(id)),
      exportedAt: Object.fromEntries(Object.entries(saved.exportedAt).filter(([id]) => !gone.has(id)))
    }));
  }

  private load(): Promise<Saved> {
    this.saved ??= this.read().catch((error: unknown) => { this.saved = null; throw error; });
    return this.saved;
  }

  private async read(): Promise<Saved> {
    await afterReplacement(this.file);
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const past = await this.deps.pastExports?.().catch(() => undefined);
      return { starred: [], exportedAt: Object.fromEntries(past ?? []) };
    }
    try {
      return fileSchema.parse(JSON.parse(text));
    } catch {
      console.warn('[OpenScene] The stars and export marks of edits could not be read. They start again empty.');
      return { starred: [], exportedAt: {} };
    }
  }

  private change(update: (saved: Saved) => Saved): Promise<void> {
    const changed = this.work.then(async () => {
      const next = update(await this.load());
      const temporary = join(this.deps.directory, `.edit-marks.${randomUUID()}.tmp`);
      await mkdir(this.deps.directory, { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify(next), { flag: 'wx', mode: 0o600 });
        await replaceFile(temporary, this.file);
      } finally { await rm(temporary, { force: true }); }
      this.saved = Promise.resolve(next);
    });
    this.work = changed.catch(() => undefined);
    return changed;
  }
}
