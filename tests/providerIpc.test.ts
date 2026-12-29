import { beforeEach, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>();
vi.mock('electron', () => ({
  app: { getPath: () => '', isPackaged: false }, shell: {}, BrowserWindow: { getAllWindows: () => [] }, safeStorage: {},
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => handlers.set(channel, handler) }
}));

import { VIDEO_GENERATION_CREDENTIAL_PREFIX } from '../src/features/ai-video/main/videoGenerationService';
import { PUBLISH_CREDENTIAL_PREFIX } from '../src/features/publishing/main/publishingService';
import { registerProviderIpc } from '../src/main/providerIpc';
import { IPC_CHANNELS } from '../src/shared/ipc';

const guarded = [`${VIDEO_GENERATION_CREDENTIAL_PREFIX}seedance`, `${PUBLISH_CREDENTIAL_PREFIX}youtube`, 'minimax-video-payg', 'typesafe-jev'];
const store = { setCredential: vi.fn(async () => undefined), getCredentialStatus: vi.fn(async () => ({ openAiApiKey: true, ...Object.fromEntries(guarded.map(slot => [slot, true])) })) };
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);

beforeEach(() => { vi.clearAllMocks(); registerProviderIpc(store as never, {} as never); });

it('writes chat provider keys only, never the slots other parts of the app look after', async () => {
  for (const slot of [...guarded, '@accounts/openai']) {
    expect(await call(IPC_CHANNELS.setProviderCredential, slot, 'fake-key'), slot).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
  }
  for (const slot of [[guarded[0]], null, {}, { toString: () => guarded[0] }]) {
    expect(await call(IPC_CHANNELS.setProviderCredential, slot, 'fake-key')).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  }
  expect(store.setCredential).not.toHaveBeenCalled();
  expect(await call(IPC_CHANNELS.setProviderCredential, 'openAiApiKey', 'fake-key')).toEqual({ ok: true, value: { updated: true } });
  expect(store.setCredential).toHaveBeenCalledWith('openAiApiKey', 'fake-key');
});

it('shows whether chat provider keys exist and leaves the other slots out', async () => {
  expect(await call(IPC_CHANNELS.getProviderCredentials)).toEqual({ ok: true, value: { openAiApiKey: true } });
});

it('reads usage only for the workspace window', async () => {
  expect(await call(IPC_CHANNELS.getProviderUsage)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
});
