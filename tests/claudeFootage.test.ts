import { AIMessage, HumanMessage } from '@langchain/core/messages';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeFootageModel, isClaudeCodeModel } from '../src/main/claudeFootageModel';
import { createFootageModels } from '../src/main/footageModels';
import type { FootageModel } from '../src/main/footageIndex';
import { FootageSharingStore, registerFootageSharingIpc } from '../src/main/footageSharing';
import { findCueClips, VisualCueError } from '../src/main/visualCueFinder';
import { FOOTAGE_SHARING_CHANNELS } from '../src/shared/footageSharing';

let directory: string;
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'footage-sharing-')); });
afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

const reopened = async (): Promise<boolean> => { const store = new FootageSharingStore(directory); await store.load(); return store.claudeAllowed; };

describe('letting Claude look at footage', () => {
  it('is off until the user turns it on, and is remembered', async () => {
    expect(await reopened()).toBe(false);
    const store = new FootageSharingStore(directory);
    await store.set(true);
    expect(store.claudeAllowed).toBe(true);
    expect(await reopened()).toBe(true);
    await store.set(false);
    expect(await reopened()).toBe(false);
  });

  it.each(['not json', '{"claude":"true"}', '[]', '{}'])('reads %s as no', async saved => {
    writeFileSync(join(directory, 'footage-sharing.json'), saved);
    expect(await reopened()).toBe(false);
  });

  it('does not count a yes that could not be saved, but a no takes effect at once', async () => {
    writeFileSync(join(directory, 'file'), '');
    const blocked = new FootageSharingStore(join(directory, 'file'));
    await expect(blocked.set(true)).rejects.toThrow();
    expect(blocked.claudeAllowed).toBe(false);
    const store = new FootageSharingStore(directory);
    await store.set(true);
    const saving = store.set(false);
    expect(store.claudeAllowed).toBe(false);
    await saving;
  });

  it('asks for the words of songs apart, and lets them go only together with the pictures', async () => {
    const store = new FootageSharingStore(directory);
    await store.set(true);
    expect(store.songWordsAllowed).toBe(false);
    await store.setSongWords(true);
    expect(store.songWordsAllowed).toBe(true);
    await store.set(false);
    expect(store.songWordsAllowed).toBe(false);
    await store.set(true);
    const again = new FootageSharingStore(directory);
    await again.load();
    expect([again.claudeAllowed, again.songWordsAllowed]).toEqual([true, true]);
    const saving = again.setSongWords(false);
    expect(again.songWordsAllowed).toBe(false);
    await saving;
    expect(again.claudeAllowed).toBe(true);
  });

  it('takes the choice only from the app window and only as yes or no', async () => {
    const mainFrame = {}, webContents = { mainFrame, isDestroyed: () => false };
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>>();
    const store = new FootageSharingStore(directory);
    registerFootageSharingIpc({ ipcMain: { handle: (channel: string, handler: never) => { handlers.set(channel, handler); } } as unknown as Pick<IpcMain, 'handle'>,
      getOwnWindow: () => ({ webContents, isDestroyed: () => false }) as unknown as BrowserWindow, store });
    const own = { sender: webContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
    const set = handlers.get(FOOTAGE_SHARING_CHANNELS.set)!;
    expect(await set({ sender: webContents, senderFrame: {} } as unknown as IpcMainInvokeEvent, true)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await set(own, 'true')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(store.claudeAllowed).toBe(false);
    expect(await set(own, true)).toEqual({ ok: true, value: true });
    expect(await handlers.get(FOOTAGE_SHARING_CHANNELS.get)!(own)).toEqual({ ok: true, value: true });
    expect(await handlers.get(FOOTAGE_SHARING_CHANNELS.getSongWords)!(own)).toEqual({ ok: true, value: false });
    expect(await handlers.get(FOOTAGE_SHARING_CHANNELS.setSongWords)!({ sender: webContents, senderFrame: {} } as unknown as IpcMainInvokeEvent, true)).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await handlers.get(FOOTAGE_SHARING_CHANNELS.setSongWords)!(own, true)).toEqual({ ok: true, value: true });
  });
});

describe('Claude as the model that looks at footage', () => {
  const find = (model: FootageModel, onLook?: () => void) => findCueClips({ filePath: 'gym.mp4', durationMs: 120_000, width: 1920, height: 1080, cue: 'every set' }, {
    ffmpegPath: 'ffmpeg', model, measureActivity: async () => [],
    extractFrames: async ({ timestampsMs }) => { onLook?.(); return timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'AAAA' })) as never; } }, new AbortController().signal);

  it('is only used for Claude Code, and refuses before anything is sent when it is off', () => {
    const invoke = vi.fn();
    expect(isClaudeCodeModel('local-cli:claude-code/sonnet')).toBe(true);
    expect(isClaudeCodeModel('local-cli:codex')).toBe(false);
    expect(isClaudeCodeModel('anthropic/claude-sonnet-5-6')).toBe(false);
    expect(claudeFootageModel('local-cli:claude-code/sonnet', () => false, invoke)).toMatch(/only after you allow it/);
    expect(claudeFootageModel('local-cli:claude-code/--bad', () => true, invoke)).toMatch(/Choose a Claude model/);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('asks the chosen model for an answer in the required shape', async () => {
    const invoke = vi.fn(async () => new AIMessage('{}'));
    const model = claudeFootageModel('local-cli:claude-code/sonnet', () => true, invoke) as FootageModel;
    await model.handle.invoke([new HumanMessage('look')], { localOllamaJsonSchema: { type: 'object' }, localOllamaSteady: true });
    expect(invoke).toHaveBeenCalledExactlyOnceWith('claude-code', [expect.objectContaining({ content: expect.stringContaining('{"type":"object"}') }), expect.anything()], { jsonSchema: { type: 'object' } }, 'sonnet');
  });

  it('stops a running search when sharing is turned off', async () => {
    let allowed = true;
    const invoke = vi.fn(async () => { allowed = false; return new AIMessage('{}'); });
    await expect(find(claudeFootageModel('local-cli:claude-code', () => allowed, invoke) as FootageModel)).rejects.toThrow(/only after you allow it/);
    expect(invoke).toHaveBeenCalledOnce();
  });

  it.each([
    ['Sign in to Claude Code from a terminal with claude auth login, then retry.', /then retry\.$/],
    ['Claude Code could not finish. Check the local CLI version and sign-in status.', /usage limit\.$/]
  ])('gives up after two failures in a row and says why: %s', async (message, shown) => {
    const invoke = vi.fn(async () => { throw new Error(message); });
    const search = find(claudeFootageModel('local-cli:claude-code', () => true, invoke) as FootageModel);
    await expect(search).rejects.toBeInstanceOf(VisualCueError);
    await expect(search).rejects.toThrow(shown);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('is wired to the saved choice in the app', () => {
    const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8');
    const startup = source.slice(source.indexOf('app.whenReady().then(async () => {'));
    expect(startup.indexOf('await footageSharing.load();')).toBeGreaterThan(0);
    expect(startup.indexOf('await installIpcHandlers();')).toBeGreaterThan(startup.indexOf('await footageSharing.load();'));
    expect(source).toContain('footage: createFootageModels(credentials, footageSharing)');
  });

  it('asks for the saved choice each time a model is chosen, and never offers Claude as a model on this computer', () => {
    const sharing = { claudeAllowed: false, songWordsAllowed: false }, models = createFootageModels({} as never, sharing);
    expect(models.chosen({ modelId: 'local-cli:claude-code' })).toContain('only after you allow it');
    expect(models.songWordsAllowed).toBe(false);
    sharing.claudeAllowed = sharing.songWordsAllowed = true;
    expect(models.songWordsAllowed).toBe(true);
    expect(models.chosen({ modelId: 'local-cli:claude-code' })).toMatchObject({ identity: 'local-cli:claude-code' });
    expect(models.local({ modelId: 'local-cli:claude-code' })).toContain('needs a local Ollama model');
  });
});
