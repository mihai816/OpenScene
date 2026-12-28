import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClipNotesService, noteTimes, parseClipNote, parseClipNotesSettings, registerClipNotesIpc } from '../src/main/clipNotes';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { VisualCueError } from '../src/main/visualCueFinder';
import { CLIP_NOTES_CHANNELS, DEFAULT_CLIP_NOTES_SETTINGS } from '../src/shared/clipNotes';
import type { LocalProjectSnapshot, MediaAsset } from '../src/shared/timelineTypes';

const ANSWER = { what: 'Bench press', kind: 'action', summary: 'Someone presses a barbell, then rests.', people: 'one person in a black shirt', moments: [{ picture: 2, seen: 'bar at the chest' }, { picture: 1, seen: 'lifting off' }], best: 2 };
let directory: string, services: ClipNotesService[];
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'clip-notes-')); services = []; });
afterEach(async () => { await Promise.all(services.map(service => service.shutdown())); await rm(directory, { recursive: true, force: true }); });

const video = (id: string, extra: Partial<MediaAsset> = {}): MediaAsset => ({ id, displayName: `${id}.mp4`, projectRelativePath: `assets/${id}.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 10, metadata: { durationMs: 20_000 }, createdAt: '', updatedAt: '', ...extra }) as MediaAsset;
const project = (id: string, assets: readonly MediaAsset[], extra: Partial<LocalProjectSnapshot> = {}): LocalProjectSnapshot => ({ id, name: id, assets, timeline: { tracks: [], transitions: [], titles: [] }, ...extra }) as unknown as LocalProjectSnapshot;

function setup(projects: readonly LocalProjectSnapshot[], options: { reply?: (messages: readonly BaseMessage[]) => Promise<unknown>; busy?: () => boolean; model?: () => string | undefined; content?: (assetId: string) => string } = {}) {
  const invoke = vi.fn(async (messages: BaseMessage[]) => new AIMessage(JSON.stringify(options.reply ? await options.reply(messages) : ANSWER)));
  const sheet = vi.fn(async ({ timestampsMs }: { timestampsMs: readonly number[] }) => ({ jpegBase64: 'AAAA', timesMs: timestampsMs }));
  const resolveModel = vi.fn(async () => options.model?.() ?? { identity: 'test-model', handle: { invoke } });
  const service = new ClipNotesService({
    directory: join(directory, 'index'), settingsPath: join(directory, 'clip-notes.json'), openProject: async id => projects.find(item => item.id === id) ?? null,
    openAsset: async (_projectId, assetId) => { const filePath = join(directory, assetId); writeFileSync(filePath, options.content?.(assetId) ?? assetId); return { filePath, file: await open(filePath) }; },
    measure: async () => ({ durationMs: 20_000 }), ffmpegPath: async () => 'ffmpeg', sheet, resolveModel, isBusy: async () => options.busy?.() ?? false, busyRetryMs: 10
  });
  services.push(service);
  return { service, invoke, sheet, resolveModel };
}
const settled = (service: ClipNotesService, projectId: string, state = 'idle') => vi.waitFor(async () => { const status = await service.status(projectId); expect(status.state).toBe(state); return status; }, { timeout: 5_000 });

describe('notes about new videos', () => {
  it('describes every added video once, from one picture, and shares it with the edits of the project', async () => {
    const assets = [video('a'), video('b'), video('song', { kind: 'audio' })], root = project('root', assets);
    const edit = project('edit', assets, { editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 1 } } as Partial<LocalProjectSnapshot>);
    const { service, invoke, resolveModel } = setup([root, edit]);
    service.add('root', assets);
    service.add('root', assets);
    const status = await settled(service, 'root');
    expect(status).toMatchObject({ described: 2, queued: 0, missing: 0, failed: [] });
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(resolveModel).toHaveBeenCalledTimes(1);
    expect((invoke.mock.calls[0]![0][1]!.content as { type: string }[]).filter(part => part.type === 'image_url')).toHaveLength(1);
    // Pictures become times of the file, in order.
    expect((await service.status('edit')).notes.a).toMatchObject({ what: 'Bench press', bestAtMs: 5_000, moments: [{ atMs: 1_666, seen: 'lifting off' }, { atMs: 5_000, seen: 'bar at the chest' }] });
    // A later start reads them again and asks nobody.
    const later = setup([root, edit]);
    await later.service.load();
    expect(await later.service.status('root')).toMatchObject({ described: 2, missing: 0 });
    expect(later.invoke).not.toHaveBeenCalled();
  });

  it('does not describe the same file twice, also in another project', async () => {
    const { service, invoke } = setup([project('one', [video('a')]), project('two', [video('b')])], { content: () => 'same file' });
    service.add('one', [video('a')]);
    await settled(service, 'one');
    service.add('two', [video('b')]);
    expect((await settled(service, 'two')).notes.b).toMatchObject({ assetId: 'b', what: 'Bench press' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('adds nothing by itself for older projects, but describes them when asked', async () => {
    const { service, invoke } = setup([project('old', [video('a')])]);
    await service.load();
    expect(await service.status('old')).toMatchObject({ state: 'idle', missing: 1 });
    expect(invoke).not.toHaveBeenCalled();
    await service.act('old', 'describe');
    expect(await settled(service, 'old')).toMatchObject({ described: 1, missing: 0 });
  });

  it('waits for a busy computer until it is quiet or the user does not want to wait', async () => {
    let busy = true;
    const { service, invoke } = setup([project('p', [video('a'), video('b')])], { busy: () => busy });
    service.add('p', [video('a')]);
    await settled(service, 'p', 'busy');
    expect(invoke).not.toHaveBeenCalled();
    await service.act('p', 'now');
    await settled(service, 'p');
    service.add('p', [video('b')]);
    await settled(service, 'p', 'busy');
    busy = false;
    expect(await settled(service, 'p')).toMatchObject({ described: 2 });
  });

  it('pauses at once, remembers it, and goes on where it was after a restart', async () => {
    const { service, invoke } = setup([project('p', [video('a')])], { reply: () => new Promise(() => undefined) });
    invoke.mockImplementation((_messages, options?: { signal?: AbortSignal }) => new Promise((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(new Error('stopped')))));
    service.add('p', [video('a')]);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    expect(await service.act('p', 'pause')).toMatchObject({ state: 'paused', queued: 1 });
    await service.shutdown();
    const later = setup([project('p', [video('a')])]);
    await later.service.load();
    expect(await later.service.status('p')).toMatchObject({ state: 'paused', queued: 1 });
    expect(later.invoke).not.toHaveBeenCalled();
    await later.service.act('p', 'resume');
    expect(await settled(later.service, 'p')).toMatchObject({ described: 1 });
  });

  it('stops with the reason when the model may not or cannot look, and goes on after the user changed it', async () => {
    let refusal: string | undefined = 'Turn on "Let Claude look at my footage".';
    const { service, invoke } = setup([project('p', [video('a')])], { model: () => refusal });
    service.add('p', [video('a')]);
    expect(await settled(service, 'p', 'stopped')).toMatchObject({ message: refusal, queued: 1 });
    expect(invoke).not.toHaveBeenCalled();
    refusal = undefined;
    service.retry();
    expect(await settled(service, 'p')).toMatchObject({ described: 1 });
  });

  it('keeps the whole list when the model stops answering instead of failing video after video', async () => {
    const { service, invoke } = setup([project('p', [video('a'), video('b'), video('c')])], { reply: async () => { throw new VisualCueError('Your plan may have reached its usage limit.'); } });
    service.add('p', [video('a'), video('b'), video('c')]);
    expect(await settled(service, 'p', 'stopped')).toMatchObject({ message: 'Your plan may have reached its usage limit.', queued: 3 });
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('goes on to the next video when one gives no usable answer', async () => {
    let calls = 0;
    const { service } = setup([project('p', [video('a'), video('b')])], { reply: async () => (calls += 1) <= 2 ? { nothing: true } : ANSWER });
    service.add('p', [video('a'), video('b')]);
    expect(await settled(service, 'p')).toMatchObject({ described: 1, missing: 1, failed: ['a'] });
  });

  it('does nothing when it is off, and uses the newly chosen model for the rest', async () => {
    const { service, resolveModel } = setup([project('p', [video('a')])]);
    await service.saveSettings({ enabled: false, modelId: 'local-cli:claude-code/haiku' });
    service.add('p', [video('a')]);
    expect(await service.status('p')).toMatchObject({ state: 'off', queued: 0 });
    const local = { enabled: true, modelId: 'local_ollama/qwen3.5:9b', ollamaBaseUrl: 'http://localhost:11434' };
    await service.saveSettings(local);
    service.add('p', [video('a')]);
    await settled(service, 'p');
    expect(resolveModel).toHaveBeenCalledExactlyOnceWith(local);
    const later = setup([]);
    await later.service.load();
    expect(later.service.settings).toEqual(local);
  });

  it('forgets a deleted project', async () => {
    const { service } = setup([project('p', [video('a')])]);
    service.add('p', [video('a')]);
    await settled(service, 'p');
    expect(existsSync(join(directory, 'index', 'p', 'note-a.json'))).toBe(true);
    await service.forget('p');
    expect(existsSync(join(directory, 'index', 'p', 'note-a.json'))).toBe(false);
    expect(await service.status('p')).toMatchObject({ described: 0, missing: 1 });
  });

  it('never looks at what was left out', () => {
    expect(noteTimes(20_000, [{ startMs: 0, endMs: 10_000 }]).every(time => time >= 10_000 && time < 20_000)).toBe(true);
    expect(noteTimes(20_000, [{ startMs: 0, endMs: 20_000 }])).toEqual([]);
    expect([noteTimes(8_000, undefined).length, noteTimes(25_000, undefined).length, noteTimes(80_000, undefined).length]).toEqual([4, 6, 9]);
  });

  const without = (asset: MediaAsset, startMs: number, endMs: number): MediaAsset => ({ ...asset, leftOut: [{ startMs, endMs }] });
  const change = (target: LocalProjectSnapshot, assets: readonly MediaAsset[]): void => { (target as { assets: readonly MediaAsset[] }).assets = assets; };
  it('does not pass on a note from before somebody was taken out, until the rest was looked at again', async () => {
    const asset = video('a'), edited = project('p', [asset]);
    const { service, sheet, invoke } = setup([edited]);
    service.add('p', [asset]);
    await settled(service, 'p');
    change(edited, [without(asset, 4_000, 20_000)]);
    expect((await service.notesFor(edited)).size).toBe(0);
    expect(await service.status('p')).toMatchObject({ described: 0, missing: 1, notes: {} });
    await service.act('p', 'describe');
    await settled(service, 'p');
    expect(sheet.mock.lastCall![0].timestampsMs.every(time => time < 4_000)).toBe(true);
    expect((await service.notesFor(edited)).size).toBe(1);
    // Everybody is back: the first note is right again and nobody is asked.
    change(edited, [asset]);
    expect(await service.status('p')).toMatchObject({ described: 1 });
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('keeps versions with different people apart', async () => {
    const asset = video('a'), root = project('root', [asset]), edit = project('edit', [without(asset, 0, 5_000)], { editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 1 } } as Partial<LocalProjectSnapshot>);
    const { service } = setup([root, edit]);
    service.add('root', [asset]);
    await settled(service, 'root');
    expect(await service.status('edit')).toMatchObject({ described: 0, missing: 1 });
  });

  it('looks at the video as it is after waiting, not as it was before', async () => {
    let busy = true;
    const asset = video('a'), edited = project('p', [asset]);
    const { service, sheet } = setup([edited], { busy: () => busy });
    service.add('p', [asset]);
    await settled(service, 'p', 'busy');
    change(edited, [without(asset, 0, 15_000)]);
    busy = false;
    await vi.waitFor(async () => expect((await service.status('p')).described).toBe(1));
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(sheet.mock.lastCall![0].timestampsMs.every(time => time >= 15_000)).toBe(true);
  });

  it('sends nothing when somebody was taken out while the pictures were made', async () => {
    const asset = video('a'), edited = project('p', [asset]);
    const { service, sheet, invoke } = setup([edited]);
    sheet.mockImplementationOnce(async ({ timestampsMs }) => { change(edited, [without(asset, 0, 15_000)]); return { jpegBase64: 'OLD', timesMs: timestampsMs }; });
    service.add('p', [asset]);
    await vi.waitFor(async () => expect((await service.status('p')).described).toBe(1));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('OLD');
  });

  it('leaves nothing behind when a project is deleted during a look, and goes on with the others', async () => {
    const projects = [project('gone', [video('a')]), project('kept', [video('b')])];
    let answer: (value: unknown) => void = () => undefined;
    const { service, invoke } = setup(projects, { reply: () => invoke.mock.calls.length === 1 ? new Promise(resolve => { answer = resolve; }) : Promise.resolve(ANSWER) });
    service.add('gone', [video('a')]);
    service.add('kept', [video('b')]);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    projects.shift();
    const forgotten = service.forget('gone');
    answer(ANSWER);
    await forgotten;
    expect(existsSync(join(directory, 'index', 'gone', 'note-a.json'))).toBe(false);
    expect(await settled(service, 'kept')).toMatchObject({ described: 1 });
    expect(existsSync(join(directory, 'index', 'gone', 'note-a.json'))).toBe(false);
  });
});

describe('answers and choices', () => {
  it('takes only answers about pictures that exist', () => {
    expect(parseClipNote('```json\n' + JSON.stringify(ANSWER) + '\n```', [0, 1_000])).toMatchObject({ what: 'Bench press', bestAtMs: 1_000 });
    for (const wrong of ['no', '{}', JSON.stringify({ ...ANSWER, best: 9 }), JSON.stringify({ ...ANSWER, kind: 'sport' }), JSON.stringify({ ...ANSWER, what: ' ' })]) expect(parseClipNote(wrong, [0, 1_000])).toBeNull();
  });

  it('accepts Claude or an Ollama model and nothing else', () => {
    expect(parseClipNotesSettings(DEFAULT_CLIP_NOTES_SETTINGS)).toEqual(DEFAULT_CLIP_NOTES_SETTINGS);
    expect(parseClipNotesSettings({ enabled: true, modelId: 'local_ollama/qwen3.5:9b' })).toEqual({ enabled: true, modelId: 'local_ollama/qwen3.5:9b', ollamaBaseUrl: 'http://localhost:11434' });
    for (const modelId of ['local-cli:codex', 'openai/gpt', 'local-cli:claude-code/--bad', 'local-cli:claude-code/a/b', 'local_ollama/', '']) expect(parseClipNotesSettings({ enabled: true, modelId })).toBeNull();
    expect(parseClipNotesSettings({ enabled: true, modelId: 'local_ollama/qwen3.5:9b', ollamaBaseUrl: 'file:///etc' })).toBeNull();
  });

  it('answers only the app window and only valid requests', async () => {
    const mainFrame = {}, webContents = { mainFrame, isDestroyed: () => false }, handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>();
    const { service } = setup([project('p', [video('a')])]);
    registerClipNotesIpc({ ipcMain: { handle: (channel: string, handler: never) => { handlers.set(channel, handler); } } as unknown as Pick<IpcMain, 'handle'>,
      getOwnWindow: () => ({ webContents, isDestroyed: () => false }) as unknown as BrowserWindow, service });
    const own = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ask = (channel: string, ...args: unknown[]) => handlers.get(channel)!(own, ...args);
    expect(await handlers.get(CLIP_NOTES_CHANNELS.status)!({ sender: {}, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, 'p')).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await ask(CLIP_NOTES_CHANNELS.status, '../p')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await ask(CLIP_NOTES_CHANNELS.act, 'p', 'delete')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await ask(CLIP_NOTES_CHANNELS.saveSettings, { enabled: true, modelId: 'openai/gpt' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await ask(CLIP_NOTES_CHANNELS.status, 'p')).toMatchObject({ ok: true, value: { missing: 1 } });
  });
});

it('gives the agent the notes with the project, and still answers without them', async () => {
  const source = project('p', [video('a'), video('b')]), server = new OpenVideoMcpServer();
  server.setServices({ open: async () => source } as never);
  server.clipNotes = async () => new Map([['a', { assetId: 'a', what: 'Cable row', kind: 'action', summary: 'Rows.', people: '', moments: [{ atMs: 1_000, seen: 'pull' }], bestAtMs: 1_000, model: 'm' }]]);
  const read = async () => (await server.getProjectTimeline({ projectId: 'p' }) as { project: { assets: Record<string, unknown>[] } }).project.assets;
  expect((await read())[0]!.note).toEqual({ what: 'Cable row', kind: 'action', summary: 'Rows.', moments: [{ atMs: 1_000, seen: 'pull' }], bestAtMs: 1_000 });
  expect((await read())[1]).not.toHaveProperty('note');
  server.clipNotes = async () => { throw new Error('unreadable'); };
  expect(await read()).toHaveLength(2);
});

it('starts after imports, stops with the app, and follows the footage switch', () => {
  const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
  for (const part of ['onAssetsImported: (projectId, assets) => clipNotes.add(projectId, assets)', 'void clipNotes.load();', 'clipNotes.shutdown(),', 'clipNotes.retry();', 'claudeFootageModel(modelId, () => footageSharing.claudeAllowed, invokeLocalChat)']) expect(source).toContain(part);
});
