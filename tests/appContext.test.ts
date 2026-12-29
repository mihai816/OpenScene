import { afterEach, expect, it, vi } from 'vitest';

const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => handlers.set(channel, handler) } }));

import { handleFromWorkspace, setWorkspaceWindow } from '../src/main/appContext';

afterEach(() => setWorkspaceWindow(null));

it('answers the workspace window and refuses every other sender before touching the request', () => {
  const frame = {}, contents = { mainFrame: frame }, own = { webContents: contents, destroyed: false, isDestroyed() { return this.destroyed; } };
  const answer = vi.fn(() => 'answered'), denied = { ok: false, error: { code: 'PERMISSION_DENIED', message: 'No.' } };
  handleFromWorkspace('test', 'No.', answer);
  const ask = (event: unknown) => handlers.get('test')!(event, 'payload');
  expect(ask({ sender: contents, senderFrame: frame })).toEqual(denied);
  setWorkspaceWindow(own as never);
  for (const event of [{ sender: { mainFrame: frame }, senderFrame: frame }, { sender: contents, senderFrame: {} }, { sender: contents }, { sender: contents, senderFrame: null }]) expect(ask(event)).toEqual(denied);
  expect(answer).not.toHaveBeenCalled();
  expect(ask({ sender: contents, senderFrame: frame })).toBe('answered');
  expect(answer).toHaveBeenCalledExactlyOnceWith('payload');
  own.destroyed = true;
  expect(ask({ sender: contents, senderFrame: frame })).toEqual(denied);
});
