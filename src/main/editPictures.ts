import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { editPictureTimeMs } from '../shared/editPicture';
import type { LocalProjectSnapshot } from '../shared/timelineTypes';
import type { EditedFramesResult } from './editedFrameRenderer';
import { replaceFile } from './replaceFile';

/**
 * One small picture of every edit, drawn by the export's own graph so it shows
 * the crop, colours and words of that edit rather than its footage.
 *
 * Drawing one decodes full-size video, so pictures are made one at a time and
 * kept until the edit changes.
 */
export class EditPictures {
  private work: Promise<unknown> = Promise.resolve();
  private readonly pending = new Map<string, Promise<string | null>>();

  constructor(private readonly deps: {
    readonly directory: string;
    readonly open: (projectId: string) => Promise<LocalProjectSnapshot | null>;
    readonly render: (project: LocalProjectSnapshot, timeMs: number) => Promise<EditedFramesResult>;
    /** A small JPEG of a full-size one. */
    readonly shrink: (jpeg: Buffer) => Buffer;
  }) {}

  /** The picture as a data URL. Null when the edit has nothing to show or could not be drawn. */
  get(projectId: string): Promise<string | null> {
    const waiting = this.pending.get(projectId);
    if (waiting) return waiting;
    const picture: Promise<string | null> = this.work.then(() => {
      if (this.pending.get(projectId) !== picture) return null;
      // From here on the edit may be read. A later request has to see later changes.
      this.pending.delete(projectId);
      return this.make(projectId);
    });
    this.pending.set(projectId, picture);
    this.work = picture.catch(() => undefined);
    return picture;
  }

  /** Pictures nobody is waiting for any more, because their project was closed. */
  drop(projectIds: readonly string[]): void {
    for (const id of projectIds) this.pending.delete(id);
  }

  async forget(projectIds: readonly string[]): Promise<void> {
    const names = await this.names();
    await Promise.all(names.filter(name => projectIds.includes(name.split('_')[0]!)).map(name => rm(join(this.deps.directory, name), { force: true })));
  }

  private async make(projectId: string): Promise<string | null> {
    const project = await this.deps.open(projectId);
    if (project === null) return null;
    const timeMs = editPictureTimeMs(project.timeline);
    if (timeMs === null) return null;
    const { canvas: _canvas, ...drawn } = project.timeline;
    const key = createHash('sha256').update(JSON.stringify([timeMs, drawn])).digest('hex').slice(0, 32);
    const name = `${projectId}_${key}.jpg`, names = await this.names();
    // A new edit starts as a copy, so its picture is already there under the other name.
    const known = names.includes(name) ? name : names.find(other => other.endsWith(`_${key}.jpg`));
    let jpeg: Buffer | null = known === undefined ? null : await readFile(join(this.deps.directory, known)).catch(() => null);
    if (jpeg === null) {
      const result = await this.deps.render(project, timeMs);
      const frame = result.success ? result.frames[0] : undefined;
      if (frame === undefined) return null;
      jpeg = this.deps.shrink(Buffer.from(frame.jpegBase64, 'base64'));
    }
    if (known !== name) await this.keep(projectId, name, jpeg, names).catch(error => console.warn('[OpenScene] The picture of an edit could not be kept:', error));
    return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  }

  private async keep(projectId: string, name: string, jpeg: Buffer, names: readonly string[]): Promise<void> {
    await mkdir(this.deps.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.deps.directory, `.${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, jpeg, { flag: 'wx', mode: 0o600 });
      await replaceFile(temporary, join(this.deps.directory, name));
    } finally { await rm(temporary, { force: true }); }
    for (const old of names) if (old !== name && old.startsWith(`${projectId}_`)) await rm(join(this.deps.directory, old), { force: true });
  }

  private names(): Promise<readonly string[]> {
    return readdir(this.deps.directory).catch(() => []);
  }
}
