import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FOOTAGE_SHARING_CHANNELS } from '../shared/footageSharing';
import type { ApiResponse } from '../shared/models';
import { isPlainRecord } from '../shared/timelineValidationPrimitives';

/** The user's own answer, kept in the main process so neither the agent nor a page can stand in for it. */
export class FootageSharingStore {
  private allowed = false;
  private words = false;
  private work: Promise<unknown> = Promise.resolve();
  private readonly path: string;

  constructor(private readonly directory: string) { this.path = join(directory, 'footage-sharing.json'); }

  get claudeAllowed(): boolean { return this.allowed; }
  /** The words of a song go nowhere without the pictures. */
  get songWordsAllowed(): boolean { return this.allowed && this.words; }

  /** A missing or unreadable answer counts as no. */
  async load(): Promise<void> {
    try {
      const saved: unknown = JSON.parse(await readFile(this.path, 'utf8'));
      this.allowed = isPlainRecord(saved) && saved.claude === true;
      this.words = isPlainRecord(saved) && saved.songWords === true;
    } catch { this.allowed = false; this.words = false; }
  }

  set(allowed: boolean): Promise<boolean> {
    // A no takes effect at once, even if it cannot be saved. A yes counts only when it is.
    if (!allowed) this.allowed = false;
    return this.save(() => ({ claude: allowed, songWords: this.words }), () => { this.allowed = allowed; return allowed; });
  }

  setSongWords(allowed: boolean): Promise<boolean> {
    if (!allowed) this.words = false;
    return this.save(() => ({ claude: this.allowed, songWords: allowed }), () => { this.words = allowed; return allowed; });
  }

  private save(answers: () => { readonly claude: boolean; readonly songWords: boolean }, done: () => boolean): Promise<boolean> {
    const saved = this.work.then(async () => {
      const temporary = join(this.directory, `.footage-sharing.${randomUUID()}.tmp`);
      await mkdir(this.directory, { recursive: true });
      try {
        await writeFile(temporary, JSON.stringify(answers()), { flag: 'wx', mode: 0o600 });
        await rename(temporary, this.path);
      } finally { await rm(temporary, { force: true }); }
      return done();
    });
    this.work = saved.catch(() => undefined);
    return saved;
  }
}

export function registerFootageSharingIpc({ ipcMain, getOwnWindow, store }: {
  readonly ipcMain: Pick<IpcMain, 'handle'>;
  readonly getOwnWindow: () => BrowserWindow | null;
  readonly store: Pick<FootageSharingStore, 'claudeAllowed' | 'set' | 'songWordsAllowed' | 'setSongWords'>;
}): void {
  const handle = (channel: string, run: (args: readonly unknown[]) => Promise<ApiResponse<boolean>>): void => {
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, ...args: unknown[]): Promise<ApiResponse<boolean>> => {
      const own = getOwnWindow();
      if (!own || own.isDestroyed() || own.webContents.isDestroyed() || event.sender !== own.webContents || !event.senderFrame || event.senderFrame !== own.webContents.mainFrame) {
        return { ok: false, error: { code: 'PERMISSION_DENIED', message: 'Footage sharing access denied.' } };
      }
      return run(args);
    });
  };
  handle(FOOTAGE_SHARING_CHANNELS.get, async () => ({ ok: true, value: store.claudeAllowed }));
  handle(FOOTAGE_SHARING_CHANNELS.getSongWords, async () => ({ ok: true, value: store.songWordsAllowed }));
  for (const [channel, set] of [[FOOTAGE_SHARING_CHANNELS.set, (allowed: boolean) => store.set(allowed)], [FOOTAGE_SHARING_CHANNELS.setSongWords, (allowed: boolean) => store.setSongWords(allowed)]] as const) handle(channel, async ([allowed, ...rest]) => {
    if (typeof allowed !== 'boolean' || rest.length > 0) return { ok: false, error: { code: 'INVALID_INPUT', message: 'Invalid footage sharing choice.' } };
    try { return { ok: true, value: await set(allowed) }; }
    catch { return { ok: false, error: { code: 'UNKNOWN_ERROR', message: 'This choice could not be saved. Try again.' } }; }
  });
}
