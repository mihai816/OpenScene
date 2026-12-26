import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { finishedSoundTimeline } from '../shared/finishedSound';
import { finishedSoundUrl } from '../shared/mediaPlaybackUrls';
import type { ApiResponse } from '../shared/models';
import { parseTimelineDocument } from '../shared/timelineValidators';
import type { LocalProjectSnapshot } from '../shared/timelineTypes';
import { isPlainRecord } from '../shared/timelineValidationPrimitives';
import type { OpenedAssetPlaybackSource } from './assetLibraryStore';
import { PerceptionError, type EditPerception } from './editPerception';
import { fail, ok } from './ipcResponses';

/** Enough for undo and redo around the current edit. A minute of sound is about 12 MB. */
const KEPT_SOUNDS = 4;

/** The sound of an edit as the export will carry it, rendered for the preview and thrown away with the app. */
export class FinishedSoundService {
  private readonly sounds = new Map<string, { readonly id: string; readonly path: string }>();
  private current: { readonly key: string; readonly controller: AbortController; readonly work: Promise<ApiResponse<{ readonly url: string } | null>> } | null = null;
  private emptied: Promise<void> | null = null;

  constructor(
    private readonly directory: string,
    private readonly openProject: (projectId: string) => Promise<LocalProjectSnapshot | null>,
    private readonly perception: Pick<EditPerception, 'renderSound'>
  ) {}

  /** Null means the edit has no sound. A newer request for something else ends the one before it. */
  prepare(payload: unknown): Promise<ApiResponse<{ readonly url: string } | null>> {
    const timeline = isPlainRecord(payload) ? parseTimelineDocument(payload.timeline) : null;
    if (!isPlainRecord(payload) || typeof payload.projectId !== 'string' || timeline === null) return Promise.resolve(fail('INVALID_INPUT', 'This edit cannot be played.'));
    const { projectId } = payload, heard = finishedSoundTimeline(timeline);
    const key = createHash('sha256').update(JSON.stringify([projectId, heard])).digest('hex');
    if (this.current?.key === key) return this.current.work;
    this.current?.controller.abort();
    this.current = null;
    const known = this.sounds.get(key);
    if (known) {
      this.sounds.delete(key);
      this.sounds.set(key, known);
      return Promise.resolve(ok({ url: finishedSoundUrl(known.id) }));
    }
    const controller = new AbortController();
    const work = this.render(key, projectId, heard, controller.signal).finally(() => { if (this.current?.controller === controller) this.current = null; });
    this.current = { key, controller, work };
    return work;
  }

  private async render(key: string, projectId: string, timeline: LocalProjectSnapshot['timeline'], signal: AbortSignal): Promise<ApiResponse<{ readonly url: string } | null>> {
    const id = randomUUID(), path = join(this.directory, `${id}.wav`);
    try {
      // Whatever a crash left behind belongs to nobody now.
      await (this.emptied ??= rm(this.directory, { recursive: true, force: true }).then(async () => { await mkdir(this.directory, { recursive: true }); }));
      const project = await this.openProject(projectId);
      if (project === null) return fail('PROJECT_NOT_FOUND', 'This project could not be opened.');
      if (!await this.perception.renderSound({ ...project, timeline }, path, signal)) return ok(null);
      signal.throwIfAborted();
      this.sounds.set(key, { id, path });
      for (const [old, { path: stale }] of [...this.sounds].slice(0, -KEPT_SOUNDS)) {
        this.sounds.delete(old);
        await rm(stale, { force: true }).catch(() => undefined);
      }
      return ok({ url: finishedSoundUrl(id) });
    } catch (error) {
      await rm(path, { force: true }).catch(() => undefined);
      return fail('UNKNOWN_ERROR', signal.aborted ? 'The edit changed.' : error instanceof PerceptionError ? error.message : 'The finished sound could not be prepared.');
    }
  }

  async open(id: string): Promise<OpenedAssetPlaybackSource | null> {
    const sound = [...this.sounds.values()].find((entry) => entry.id === id);
    if (sound === undefined) return null;
    try {
      const file = await open(sound.path, 'r');
      return { file, filePath: sound.path, byteLength: (await file.stat()).size, mimeType: 'audio/wav' };
    } catch { return null; }
  }

  async dispose(): Promise<void> {
    this.current?.controller.abort();
    await this.current?.work;
    this.sounds.clear();
    if (this.emptied) await rm(this.directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
