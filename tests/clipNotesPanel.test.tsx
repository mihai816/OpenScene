// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLanguage } from '../src/renderer/src/i18n';
import type { ClipNotesStatus } from '../src/features/clip-notes/shared/clipNotes';

const llm = { providerConfig: { ollamaBaseUrl: '' }, connectOllama: vi.fn(), ollama: { status: 'connected', models: [{ name: 'qwen3.5:9b', tools: true, vision: true }, { name: 'coder:7b', tools: true, vision: false }] } };
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => llm }));
const { ClipNotesSettings } = await import('../src/features/clip-notes/renderer/ClipNotesSettings');
const { ClipNoteLabel, ClipNotesBar, useClipNotes } = await import('../src/features/clip-notes/renderer/clipNotes');
const { OPEN_SETTINGS_EVENT } = await import('../src/renderer/src/openSettings');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => { setLanguage('en'); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const show = (element: ReactElement) => act(async () => root.render(element));
const click = (name: string) => act(async () => [...host.querySelectorAll('button')].find(item => item.textContent === name)!.click());

it('offers Claude models and the local ones that can see, and saves the choice', async () => {
  const save = vi.fn(async (value: unknown) => ({ ok: true, value }));
  Object.assign(window, { videoTool: { getClipNotesSettings: async () => ({ ok: true, value: { enabled: true, modelId: 'local-cli:claude-code/haiku' } }), saveClipNotesSettings: save,
    localChatModels: async () => ({ ok: true, value: [{ id: 'sonnet', label: 'Sonnet 5.6' }, { id: 'haiku', label: 'Haiku 5.5' }] }), getClaudeFootageAllowed: async () => ({ ok: true, value: false }), getClaudeSongWordsAllowed: async () => ({ ok: true, value: false }) } });
  await show(createElement(ClipNotesSettings));
  const select = host.querySelector('select')!;
  expect([...select.options].map(option => option.textContent)).toEqual(['Sonnet 5.6', 'Haiku 5.5', 'qwen3.5:9b']);
  expect(select.value).toBe('local-cli:claude-code/haiku');
  expect(host.textContent).toContain('Let Claude look at my footage');
  await act(async () => { select.value = 'local_ollama/qwen3.5:9b'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(save).toHaveBeenLastCalledWith({ enabled: true, modelId: 'local_ollama/qwen3.5:9b', ollamaBaseUrl: 'http://localhost:11434' });
  expect(host.textContent).toContain('The pictures stay on this computer.');
  expect(host.textContent).not.toContain('Let Claude look at my footage');
  const speech = [...host.querySelectorAll('label')].find(label => label.textContent === 'Also use what is said in the video')!.querySelector('input')!;
  expect(speech.checked).toBe(false);
  await act(async () => speech.click());
  expect(save).toHaveBeenLastCalledWith({ enabled: true, modelId: 'local_ollama/qwen3.5:9b', ollamaBaseUrl: 'http://localhost:11434', speech: true });
  // Allowed for a model on this computer, not for Anthropic.
  await act(async () => { select.value = 'local-cli:claude-code/sonnet'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(save).toHaveBeenLastCalledWith({ enabled: true, modelId: 'local-cli:claude-code/sonnet' });
  await act(async () => { select.value = 'local_ollama/qwen3.5:9b'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false, modelId: 'local_ollama/qwen3.5:9b' }));
  expect(select.disabled).toBe(true);
});

it('keeps a chosen local model visible while Ollama is not running, and says what to do', async () => {
  const before = llm.ollama;
  llm.ollama = { status: 'error', models: [] };
  Object.assign(window, { videoTool: { getClipNotesSettings: async () => ({ ok: true, value: { enabled: true, modelId: 'local_ollama/qwen3.5:9b' } }), localChatModels: async () => ({ ok: false, error: { message: 'x' } }) } });
  await show(createElement(ClipNotesSettings));
  expect(host.querySelector('select')!.selectedOptions[0]!.textContent).toBe('qwen3.5:9b');
  expect(host.textContent).toContain('Ollama did not answer. Start it, then look again.');
  await click('Look for local models');
  expect(llm.connectOllama).toHaveBeenCalled();
  llm.ollama = before;
});

const status = (extra: Partial<ClipNotesStatus>): ClipNotesStatus => ({ state: 'idle', described: 5, queued: 0, missing: 0, notes: {}, failed: [], ...extra });
it.each([
  [status({ state: 'working', queued: 23 }), 'Describing your videos: 5 of 28 done', 'Pause', 'pause'],
  [status({ state: 'busy', queued: 23 }), 'Your computer is busy, so describing videos waits: 5 of 28 done', 'Describe now', 'now'],
  [status({ state: 'paused', queued: 23 }), 'Describing videos is paused: 5 of 28 done', 'Resume', 'resume'],
  [status({ state: 'stopped', queued: 23, message: 'Ollama is off.' }), 'Ollama is off.', 'Try again', 'resume'],
  [status({ missing: 3 }), 'Videos without notes: 3.', 'Describe them', 'describe'],
  [status({ missing: 1, failed: ['a'] }), 'Videos that could not be described: 1', 'Try again', 'describe']
])('says what happens and offers the next step: %#', async (value, text, button, action) => {
  const act_ = vi.fn();
  await show(createElement(ClipNotesBar, { status: value, act: act_ }));
  expect(host.textContent).toContain(text);
  await click(button);
  expect(act_).toHaveBeenCalledExactlyOnceWith(action);
});

it('is quiet when there is nothing to do, and leads to its settings', async () => {
  for (const value of [null, status({}), status({ state: 'off', missing: 3 })]) { await show(createElement(ClipNotesBar, { status: value, act: vi.fn() })); expect(host.textContent).toBe(''); }
  const opened = vi.fn();
  window.addEventListener(OPEN_SETTINGS_EVENT, event => opened((event as CustomEvent).detail), { once: true });
  await show(createElement(ClipNotesBar, { status: status({ missing: 3 }), act: vi.fn() }));
  await click('Clip notes settings');
  expect(opened).toHaveBeenCalledWith('clip-notes');
});

it('offers another look where the videos are, even when every one has a note', async () => {
  const again = vi.fn();
  await show(createElement(ClipNotesBar, { status: status({}), act: again, always: true }));
  expect(host.textContent).toContain('Videos with notes: 5');
  await click('Describe again');
  expect(again).toHaveBeenCalledExactlyOnceWith('again');
});

it('lets the user correct a label, and says when that failed', async () => {
  const correct = vi.fn(async () => false), again = vi.fn();
  const note = { assetId: 'a', what: 'Barbell row', kind: 'action', summary: 'Someone rows.', people: '', moments: [], bestAtMs: 0, model: 'm' } as const;
  await show(createElement(ClipNoteLabel, { note, onCorrect: correct, onAgain: again }));
  const open = () => act(async () => host.querySelector<HTMLButtonElement>('.clip-note-label')!.click());
  await open();
  const input = host.querySelector('input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Dips '); input.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('Save');
  expect(correct).toHaveBeenCalledExactlyOnceWith('Dips');
  expect(host.textContent).toContain('The label could not be saved.');
  correct.mockResolvedValue(true);
  await click('Save');
  expect(host.querySelector('input')).toBeNull();
  await open();
  await click('Look again');
  expect(again).toHaveBeenCalledOnce();
});

it('reads the notes of the open project and shows the answer to a click', async () => {
  const read = vi.fn(async () => ({ ok: true, value: status({ missing: 3 }) })), send = vi.fn(async () => ({ ok: true, value: status({ state: 'working', queued: 3 }) }));
  Object.assign(window, { videoTool: { clipNotesStatus: read, clipNotesAct: send } });
  const Page = ({ id }: { id: string | null }) => createElement(ClipNotesBar, useClipNotes(id));
  await show(createElement(Page, { id: null }));
  expect(read).not.toHaveBeenCalled();
  await show(createElement(Page, { id: 'p' }));
  read.mockResolvedValue({ ok: true, value: status({ state: 'working', queued: 3 }) });
  await click('Describe them');
  expect(send).toHaveBeenCalledWith('p', 'describe', undefined);
  expect(host.textContent).toContain('5 of 8 done');
});
