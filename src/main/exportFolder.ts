import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { ExportFolderStatus } from '../shared/exportFolder';
import { savedProjectRoot } from './projectEditFamily';
import type { ProjectStore } from './projectStore';
import { afterReplacement, replaceFile } from './replaceFile';

/** The folder inside a project that finished videos go to. */
export const PROJECT_EXPORTS_DIRECTORY = 'exports';

/** Says what is wrong with the folder in words the user can act on. */
export class ExportFolderError extends Error {
  override readonly name = 'ExportFolderError';
}

const fileSchema = z.object({ folder: z.string().refine(isAbsolute).nullable(), used: z.array(z.string().refine(isAbsolute)) });
type Saved = z.infer<typeof fileSchema>;

const isDirectory = (path: string): Promise<boolean> => stat(path).then(stats => stats.isDirectory(), () => false);
const exists = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false);

/** Decides where finished videos are saved: the project's folder, or one folder the user chose for all projects. */
export class ExportFolder {
  private readonly file: string;
  private saved: Saved | null = null;
  private work: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: {
    /** Where the choice is kept. */
    readonly directory: string;
    /** The app's own exports folder. It takes the videos of projects that are deleted from the app. */
    readonly appExports: string;
    readonly projects: Pick<ProjectStore, 'open' | 'resolveDirectory'>;
  }) {
    this.file = join(deps.directory, 'export-folder.json');
  }

  async status(): Promise<ExportFolderStatus> {
    const { folder } = await this.load();
    return folder === null ? { name: null } : { name: basename(folder) || folder, ...(await isDirectory(folder) ? {} : { missing: true as const }) };
  }

  async choose(folder: string): Promise<void> {
    if (!isAbsolute(folder)) throw new ExportFolderError('Choose a folder on this computer.');
    let real: string;
    try {
      real = await realpath(folder);
      // Finding out now is better than after the video was made.
      await rm(await mkdtemp(join(real, '.openscene-')), { recursive: true });
    } catch {
      throw new ExportFolderError('OpenScene cannot save files in this folder. Choose another one.');
    }
    await this.change(saved => ({ ...saved, folder: real }));
  }

  /** Back to each project's own folder. */
  async reset(): Promise<void> {
    await this.change(saved => ({ ...saved, folder: null }));
  }

  /** The folder for a new video of this project. An edit's videos go to the project it belongs to, so they stay when the edit is deleted. */
  async directoryFor(projectId: string): Promise<string> {
    const { folder } = await this.load();
    if (folder !== null && !await isDirectory(folder)) {
      // Not created again: on an unplugged drive that would put the video somewhere else.
      throw new ExportFolderError(`The export folder ${basename(folder) || folder} cannot be found. Connect its drive, or choose another folder under Save to.`);
    }
    const directory = folder ?? join(
      await this.deps.projects.resolveDirectory(await savedProjectRoot(this.deps.projects, projectId) ?? projectId), PROJECT_EXPORTS_DIRECTORY);
    await this.change(saved => saved.used.includes(directory) ? saved : { ...saved, used: [...saved.used, directory] })
      .catch((error: unknown) => console.warn('[OpenScene][Export] The folder of this export could not be remembered:', error));
    return directory;
  }

  /** Every folder that videos were saved in, so older ones can still be opened after the choice changed. */
  async usedDirectories(): Promise<readonly string[]> {
    return (await this.load()).used;
  }

  /** Moves finished videos out of a project folder that is about to be deleted. */
  async keepExports(projectDirectory: string): Promise<void> {
    const directory = join(projectDirectory, PROJECT_EXPORTS_DIRECTORY);
    if (!(await lstat(directory).catch(() => null))?.isDirectory()) return;
    const names = await readdir(directory);
    if (names.length === 0) return;
    await mkdir(this.deps.appExports, { recursive: true, mode: 0o700 });
    for (const name of names) {
      const target = join(this.deps.appExports, name);
      await rename(join(directory, name), await exists(target) ? join(this.deps.appExports, `${randomUUID()}-${name}`) : target);
    }
  }

  private async load(): Promise<Saved> {
    await this.work.catch(() => undefined);
    return this.read();
  }
  private async read(): Promise<Saved> {
    if (this.saved) return this.saved;
    await afterReplacement(this.file);
    // A file that cannot be read right now is an error: the default would quietly save videos somewhere else.
    const text = await readFile(this.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    let saved: Saved = { folder: null, used: [] };
    try { saved = fileSchema.parse(JSON.parse(text)); } catch { /* No choice yet, or a damaged file. */ }
    return this.saved = saved;
  }
  private change(update: (saved: Saved) => Saved): Promise<void> {
    const next = this.work.catch(() => undefined).then(async () => {
      const before = await this.read(), after = update(before);
      if (after === before) return;
      const temporary = join(dirname(this.file), `.export-folder.${randomUUID()}.tmp`);
      await mkdir(dirname(this.file), { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify(after), { flag: 'wx', mode: 0o600 });
        await replaceFile(temporary, this.file);
        this.saved = after;
      } finally { await rm(temporary, { force: true }).catch(() => undefined); }
    });
    this.work = next;
    return next;
  }
}
