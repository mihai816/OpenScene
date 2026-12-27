// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { TimelineEditorController } from '../src/renderer/src/editor/useTimelineEditor';
import { setLanguage } from '../src/renderer/src/i18n';

const chat = { reasoningEffort: undefined, setReasoningEffort: vi.fn(), setLocalChatRuntime: vi.fn(), isBusy: false, pendingApproval: null, selectedModel: { id: 'local_ollama/qwen3.8:27b', label: 'qwen3.8' }, modelReady: true, localChatRuntime: null, localChatModel: null };
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => chat }));
vi.mock('../src/renderer/src/AgentModelPicker', () => ({ AgentModelPicker: () => 'model picker' }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ providerConfig: { ollamaBaseUrl: 'http://localhost:11434' } }) }));
const { ReelTemplateStudio } = await import('../src/renderer/src/ReelTemplateStudio');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {};
afterEach(async () => { await cleanup(); vi.useRealTimers(); });

const video = (index: number) => ({ id: `v${index}`, projectId: 'gym', kind: 'video', displayName: `curl ${index}.mp4`, metadata: { durationMs: 20_000, width: 1080, height: 1920 } });
async function mount(assets: readonly unknown[], start = vi.fn()) {
  setLanguage('en');
  const done = { id: 'job', projectId: 'gym', state: 'done', result: { projectId: 'reel', name: 'Who did it best?', durationMs: 11_500, summary: '11.5 seconds, upright.\nClips: 008-00.00.42.000_deflickered.mp4.\nSuggested post text: Vote below #gym', words: { hooks: ['WHO WINS?'], caption: 'Vote below', hashtags: ['#gym'] } } };
  start.mockResolvedValue({ ok: true, value: { id: 'job', projectId: 'gym', state: 'running', stage: 'planning' } });
  Object.assign(window, { videoTool: { reelTemplateStart: start, reelTemplateGet: vi.fn().mockResolvedValue({ ok: true, value: done }), reelTemplateCancel: vi.fn() } });
  const importAssets = vi.fn().mockResolvedValue([]), onOpen = vi.fn();
  const editor = { project: { id: 'gym', assets }, isBusy: false, hasUnsavedTimeline: false, metadataProbeFailuresByAssetId: { broken: 'unreadable' }, importAssets, refreshProjects: vi.fn() } as unknown as TimelineEditorController;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(ReelTemplateStudio, { editor, onOpenResult: onOpen })));
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.startsWith(name))!;
  return { host, button, start, importAssets, onOpen };
}

it('says what is missing before a reel can be made, and takes dropped files', async () => {
  const { host, button, start, importAssets } = await mount([]);
  expect(button('Make reel').disabled).toBe(true);
  expect(host.textContent).toContain('Add your clips first.');
  const file = new File(['x'], 'curl.mp4', { type: 'video/mp4' }), drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(drop, { dataTransfer: { files: [file], types: ['Files'] } });
  await act(async () => { host.querySelector('.reel-clips, .reel-drop, [class*="drop"]')!.dispatchEvent(drop); });
  expect(importAssets).toHaveBeenCalledWith(undefined, { files: [file] });
  expect(start).not.toHaveBeenCalled();
});

it('waits until the length of a new file is known, and names a file that cannot be read', async () => {
  const fresh = await mount([video(1), video(2), { ...video(3), metadata: null }]);
  expect(fresh.button('Make reel').disabled).toBe(true);
  expect(fresh.host.textContent).toContain('Reading your files…');
  await cleanup();
  const broken = await mount([video(1), video(2), { ...video(3), id: 'broken', metadata: null }]);
  expect(broken.host.textContent).toContain('curl 3.mp4 cannot be read.');
});

it('makes a reel from the chosen clips and offers to export it and copy its text', async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
  const { host, button, start, onOpen } = await mount([video(1), video(2), video(3)]);
  expect(host.querySelector('.reel-film')!.textContent).toContain('Put the phone on a stand');
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenCalledWith({ projectId: 'gym', templateId: 'who-did-it-best', assetIds: ['v1', 'v2', 'v3'], modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
  await vi.waitFor(() => expect(host.textContent).toContain('Your reel is ready'));
  // The post text has its own box, and file names help nobody here.
  expect(host.querySelector('.reel-result')!.textContent).not.toMatch(/deflickered|Suggested post text/u);
  await act(async () => button('Copy post text').click());
  expect(write).toHaveBeenCalledWith('Vote below\n#gym');
  expect(host.textContent).toContain('Copied');
  await act(async () => button('Export video').click());
  expect(onOpen).toHaveBeenCalledWith('reel', 'export');
});

it('asks for the weight only when reps are counted, and shows no code in the examples', async () => {
  const { host, button, start } = await mount([video(1), video(2)]), field = () => [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith('Weight'))?.querySelector('input');
  expect(field()).toBeUndefined();
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.textContent?.includes('Count the reps'))!.click());
  expect([...host.querySelectorAll<HTMLInputElement>('input, textarea')].map(item => item.placeholder).join(' ')).not.toContain('{');
  const input = field()!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' +20 kg ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'count-the-reps', assetIds: ['v1'], weight: '+20 kg' }));
});

it('says that it is stopping as soon as someone cancels', async () => {
  const { button } = await mount([video(1), video(2), video(3)]), api = window.videoTool as unknown as { reelTemplateGet: ReturnType<typeof vi.fn>; reelTemplateCancel: ReturnType<typeof vi.fn> };
  api.reelTemplateGet.mockResolvedValue({ ok: true, value: { id: 'job', projectId: 'gym', state: 'running', stage: 'planning' } });
  api.reelTemplateCancel.mockResolvedValue({ ok: true, value: { accepted: true } });
  await act(async () => button('Make reel').click());
  await act(async () => button('Cancel').click());
  expect(api.reelTemplateCancel).toHaveBeenCalledExactlyOnceWith('job');
  expect(button('Stopping').disabled).toBe(true);
});

it('reviews a finished reel and says when something is wrong', async () => {
  const { host, button } = await mount([video(1), video(2), video(3)]), review = vi.fn().mockResolvedValueOnce({ ok: true, value: { score: 62, works: 'A clear question.', problems: [{ timeMs: 1_600, what: 'Nothing moves.', fix: 'Start later.' }] } }).mockResolvedValueOnce({ ok: false, error: { message: 'The model stopped.' } });
  Object.assign(window.videoTool, { reelReview: review });
  await act(async () => button('Make reel').click());
  await vi.waitFor(() => expect(host.textContent).toContain('Your reel is ready'));
  await act(async () => button('Review this reel').click());
  expect(review).toHaveBeenCalledWith({ projectId: 'reel', modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
  expect(host.querySelector('.reel-review')!.textContent).toMatch(/62 of 100.*A clear question\..*1\.6 s.*Nothing moves\..*Start later\./u);
  await act(async () => button('Review again').click());
  expect(host.querySelector('.reel-review [role="alert"]')!.textContent).toBe('The model stopped.');
  expect(button('Review this reel').disabled).toBe(false);
});

it('keeps the choices when the first clips make the project, and starts fresh for another project', async () => {
  const { ProductionStudio } = await import('../src/renderer/src/ProductionStudio');
  const { host } = await mount([]), root = createRoot(host.appendChild(document.createElement('div')));
  const show = (project: { id: string; name: string; assets: readonly unknown[] } | null) => act(async () => root.render(createElement(ProductionStudio, { mode: 'reelTemplates', onOpenResult: vi.fn(), editor: { project, isBusy: false, metadataProbeFailuresByAssetId: {}, importAssets: vi.fn() } } as unknown as Parameters<typeof ProductionStudio>[0])));
  const page = host.lastElementChild!, picked = () => page.querySelector('[role="radio"][aria-checked="true"] strong')!.textContent;
  await show(null);
  await act(async () => [...page.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.textContent?.includes('Rep relay'))!.click());
  await show({ id: 'new', name: 'New', assets: [video(1)] });
  expect(picked()).toBe('Rep relay');
  await show({ id: 'other', name: 'Other', assets: [] });
  expect(picked()).toBe('Who did it best?');
  await act(async () => root.unmount());
});

it('offers Cancel again when the reel could not be stopped', async () => {
  const { button } = await mount([video(1), video(2), video(3)]);
  const running = { id: 'job', projectId: 'gym', state: 'running', stage: 'planning' }, cancel = vi.fn().mockResolvedValue({ ok: true, value: { accepted: false } });
  Object.assign(window.videoTool, { reelTemplateGet: vi.fn().mockResolvedValue({ ok: true, value: running }), reelTemplateCancel: cancel });
  await act(async () => button('Make reel').click());
  await act(async () => button('Cancel').click());
  expect(cancel).toHaveBeenCalledWith('job');
  expect(button('Cancel').disabled).toBe(false);
});

it('says that files are being added, and why when they are refused', async () => {
  const { host, button, importAssets } = await mount([]);
  let finish!: (value: unknown) => void;
  importAssets.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => button('Add clips').click());
  expect(host.querySelector('.reel-drop [role="status"]')!.textContent).toBe('Adding your files…');
  await act(async () => finish(undefined));
  expect(host.querySelector('.reel-drop [role="alert"]')!.textContent).toContain('The files could not be added.');
  // Closing the window for choosing files is no failure.
  importAssets.mockResolvedValueOnce([]);
  await act(async () => button('Add clips').click());
  expect(host.querySelector('.reel-drop [role="alert"]')).toBeNull();
});

it('says before making it that a template about faces needs a model', async () => {
  chat.modelReady = false;
  try {
    const { host, button } = await mount([video(1), video(2), video(3)]);
    expect(button('Make reel').disabled).toBe(false);
    expect(host.textContent).toContain('each clip counts as a different person');
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.textContent?.includes('Which one are you?'))!.click());
    expect(button('Make reel').disabled).toBe(true);
    expect(host.textContent).toContain('This template needs a model that can see pictures.');
    expect(host.textContent).not.toContain('each clip counts as a different person');
  } finally { chat.modelReady = true; }
});

it('makes a first draft from all videos and a wish, without choosing anything', async () => {
  const { host, button, start } = await mount([video(1), video(2)]), box = host.querySelector<HTMLTextAreaElement>('.reel-draft textarea')!;
  expect(host.querySelector('.reel-draft')!.textContent).toContain('Uses all 2 videos.');
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'Something funny'); box.dispatchEvent(new Event('input', { bubbles: true })); });
  await act(async () => button('Make a first draft').click());
  expect(start).toHaveBeenCalledWith({ projectId: 'gym', templateId: 'auto', wish: 'Something funny', modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
  // The result stands right below the button that was pressed.
  await vi.waitFor(() => expect(host.querySelector('.reel-draft .reel-result')).not.toBeNull());
  expect(host.querySelector('.reel-make .reel-result')).toBeNull();
});

it('makes the reel for the chosen Instagram song and hands the song over to it', async () => {
  const store = await import('../src/renderer/src/editor/instagramSongPreference');
  localStorage.setItem('openscene.instagram.song.v1', JSON.stringify({ gym: { id: '123', title: 'Big Drop', by: 'Someone', songVolume: 90, videoVolume: 40, chosenAt: '2026-01-01T00:00:00.000Z' } }));
  try {
    const { host, button, start } = await mount([video(1), video(2), video(3)]);
    expect(host.querySelector('.reel-draft')!.textContent).toContain('Big Drop · Someone');
    expect(host.querySelector('.reel-draft')!.textContent).toContain('model picker');
    await act(async () => button('Make a first draft').click());
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'auto', instagramSongId: '123' }));
    const songs = () => store.parseInstagramSongs(localStorage.getItem('openscene.instagram.song.v1'));
    await vi.waitFor(() => expect(songs().reel).toMatchObject({ id: '123', songVolume: 90 }));
    // Taken off the reel by hand, it stays off. Something made before the song was chosen keeps its own sound.
    localStorage.setItem('openscene.instagram.song.v1', JSON.stringify({ gym: songs().gym }));
    store.takeSongOver('gym', 'reel');
    store.takeSongOver('gym', 'older', '2025-12-31T00:00:00.000Z');
    expect(Object.keys(songs())).toEqual(['gym']);
    store.takeSongOver('gym', 'newer', '2026-01-02T00:00:00.000Z');
    expect(songs().newer).toMatchObject({ id: '123' });
  } finally { localStorage.clear(); }
});
