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
const { ReelTemplateStudio } = await import('../src/features/reels/renderer/ReelTemplateStudio');
const { forgetReelChoices } = await import('../src/features/reels/renderer/reelChoices');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {};
afterEach(async () => { await cleanup(); forgetReelChoices(); vi.useRealTimers(); localStorage.clear(); });

const video = (index: number) => ({ id: `v${index}`, projectId: 'gym', kind: 'video', displayName: `curl ${index}.mp4`, metadata: { durationMs: 20_000, width: 1080, height: 1920 } });
async function mount(assets: readonly unknown[], template = '', start = vi.fn()) {
  setLanguage('en');
  const done = { id: 'job', projectId: 'gym', state: 'done', results: [{ opening: 'WHO WINS?', projectId: 'reel', name: 'Who did it best?', durationMs: 11_500, summary: '11.5 seconds, upright.\nClips: 008-00.00.42.000_deflickered.mp4.\nSuggested post text: Vote below #gym', words: { hooks: ['WHO WINS?'], caption: 'Vote below', hashtags: ['#gym'] } }] };
  start.mockResolvedValue({ ok: true, value: { id: 'job', projectId: 'gym', state: 'running', stage: 'planning', results: [] } });
  Object.assign(window, { videoTool: { reelTemplateStart: start, reelTemplateGet: vi.fn(async () => start.mock.calls.length ? { ok: true, value: done } : /* The page remembers the job of the test before. */ { ok: false, error: { message: 'Gone.' } }), reelTemplateCancel: vi.fn(), getClaudeFootageAllowed: vi.fn(async () => ({ ok: true, value: true })), getClaudeSongWordsAllowed: vi.fn(async () => ({ ok: true, value: false })) } });
  const importAssets = vi.fn().mockResolvedValue([]), onOpen = vi.fn();
  const editor = { project: { id: 'gym', assets }, isBusy: false, hasUnsavedTimeline: false, metadataProbeFailuresByAssetId: { broken: 'unreadable' }, importAssets, refreshProjects: vi.fn() } as unknown as TimelineEditorController;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(ReelTemplateStudio, { editor, onOpenResult: onOpen })));
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.startsWith(name))!;
  const pick = (name: string) => act(async () => [...host.querySelectorAll<HTMLButtonElement>('.reel-template')].find(item => item.textContent?.includes(name))!.click());
  const type = (field: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
  const field = (name: string) => [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (template) await pick(template);
  return { host, button, start, importAssets, onOpen, pick, type, field };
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
  expect(broken.host.textContent).toContain('curl 3.mp4 cannot be read. It is left out.');
  await broken.pick('Who did it best?');
  expect(broken.button('Make reel').disabled).toBe(true);
  expect(broken.host.textContent).toContain('curl 3.mp4 cannot be read. Take it out');
});

it('makes a reel from the chosen clips and offers to export it and copy its text', async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
  const { host, button, start, onOpen } = await mount([video(1), video(2), video(3)], 'Who did it best?');
  expect(host.querySelector('.reel-film')!.textContent).toContain('Put the phone on a stand');
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenCalledWith({ projectId: 'gym', templateId: 'who-did-it-best', assetIds: ['v1', 'v2', 'v3'], seconds: 30, modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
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
  const { host, button, start } = await mount([video(1), video(2)], 'Rep relay'), field = () => [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith('Weight'))?.querySelector('input');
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
  api.reelTemplateGet.mockResolvedValue({ ok: true, value: { id: 'job', projectId: 'gym', state: 'running', stage: 'planning', results: [] } });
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
  expect(picked()).toBe('Your own words');
  // Each project has its own choices, and they are still there.
  await show({ id: 'new', name: 'New', assets: [video(1)] });
  expect(picked()).toBe('Rep relay');
  await act(async () => root.unmount());
});

it('offers Cancel again when the reel could not be stopped', async () => {
  const { button } = await mount([video(1), video(2), video(3)]);
  const running = { id: 'job', projectId: 'gym', state: 'running', stage: 'planning', results: [] }, cancel = vi.fn().mockResolvedValue({ ok: true, value: { accepted: false } });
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
    const { host, button, pick } = await mount([video(1), video(2), video(3)]);
    // Own words need somebody who watches.
    expect(button('Make reel').disabled).toBe(true);
    expect(host.textContent).toContain('Choose a model first');
    await pick('Who did it best?');
    expect(button('Make reel').disabled).toBe(false);
    expect(host.textContent).toContain('each clip counts as a different person');
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.textContent?.includes('Which one are you?'))!.click());
    expect(button('Make reel').disabled).toBe(true);
    expect(host.textContent).toContain('This template needs a model that can see pictures.');
    expect(host.textContent).not.toContain('each clip counts as a different person');
  } finally { chat.modelReady = true; }
});

it('makes a reel from own words, with every other choice still there', async () => {
  const { host, button, start, type, field } = await mount([video(1), video(2), video(3)]);
  await type(host.querySelector('textarea')!, 'Something funny');
  await act(async () => button('Make reel').click());
  // All clips and nothing filled in: it decides the rest.
  expect(start).toHaveBeenLastCalledWith({ projectId: 'gym', templateId: 'auto', wish: 'Something funny', seconds: 30, modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
  await vi.waitFor(() => expect(host.querySelector('.reel-make .reel-result')).not.toBeNull());
  await act(async () => host.querySelector<HTMLButtonElement>('.reel-clip')!.click());
  await type(field('Opening words')!, 'My words');
  await type(field('Closing words')!, 'The end');
  await type(field('Weight')!, '20 kg');
  const choose = (name: string, value: string) => act(async () => { const select = [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))!.querySelector('select')!; select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await choose('Sound', 'tension');
  await choose('Look', 'vivid');
  // Left alone, the picture fills the screen and nothing about it is sent.
  expect(start.mock.lastCall![0]).not.toHaveProperty('framing');
  await choose('Picture', 'soft');
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: 'auto', wish: 'Something funny', assetIds: ['v2', 'v3'], hook: 'My words', ending: 'The end', weight: '20 kg', sound: 'tension', look: 'vivid', framing: 'soft' }));
});

it('makes a clean cut without words: the fields for words are switched off and say why', async () => {
  const { host, button, start, type, field } = await mount([video(1), video(2), video(3)]);
  // Words typed for another format are not sent for this one.
  await type(field('Opening words')!, 'My words');
  const card = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.querySelector('strong')?.textContent === 'Clean cut')!;
  expect(card.textContent).toContain('whole and without words');
  await act(async () => card.click());
  for (const name of ['Opening words', 'Closing words']) {
    expect(field(name)!.disabled).toBe(true);
    expect(field(name)!.closest('label')!.title).toBe('This format shows no words on screen.');
  }
  expect(host.querySelector('.reel-template__hooks')).toBeNull();
  // It keeps the whole picture by itself, and plays the clips' own sound until a song is chosen.
  const select = (name: string) => [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))!.querySelector('select')!;
  expect(select('Picture').selectedOptions[0]!.textContent).toBe('Whole picture, soft behind');
  expect(select('Sound').selectedOptions[0]!.textContent).toBe('The sound of your clips');
  await act(async () => button('Make reel').click());
  const sent = start.mock.lastCall![0];
  expect(sent).toMatchObject({ projectId: 'gym', templateId: 'clean-cut' });
  for (const key of ['hook', 'ending', 'framing', 'sound']) expect(sent).not.toHaveProperty(key);
  // Filling the screen is now a choice of its own.
  await act(async () => { const picture = select('Picture'); picture.value = 'fill'; picture.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => button('Make reel').click());
  expect(start.mock.lastCall![0]).toMatchObject({ templateId: 'clean-cut', framing: 'fill' });
});

it('offers a style for the format that has several, and the clips\' sound for every format', async () => {
  const { host, button, start } = await mount([video(1), video(2), video(3)]);
  const select = (name: string) => [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))!.querySelector('select')!;
  const pick = async (name: string, value: string) => act(async () => { const input = select(name); input.value = value; input.dispatchEvent(new Event('change', { bubbles: true })); });
  // Another format has one way of cutting. The control is there and says so.
  expect(select('Style').disabled).toBe(true);
  expect(select('Style').closest('label')!.title).toBe('This format has one way of cutting. Clean cut has several.');
  expect([...select('Your clips\' sound').options].map(option => option.textContent)).toEqual(['Usual for this format', 'Where something stands out', 'Follows the action', 'Not heard']);
  await pick('Your clips\' sound', 'follow');
  expect(select('Your clips\' sound').title).toContain('lower where little happens');
  await act(async () => button('Make reel').click());
  expect(start.mock.lastCall![0]).toMatchObject({ clipSound: 'follow' });
  expect(start.mock.lastCall![0]).not.toHaveProperty('style');
  // Clean cut has six, each with what it does on hover.
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.querySelector('strong')?.textContent === 'Clean cut')!.click());
  expect(select('Style').disabled).toBe(false);
  expect([...select('Style').options].map(option => option.textContent)).toEqual(['Calm', 'Two threads', 'Restless', 'Faces', 'Chapters', 'Composed']);
  await act(async () => button('Make reel').click());
  expect(start.mock.lastCall![0]).not.toHaveProperty('style');
  await pick('Style', 'chapters');
  expect(select('Style').title).toContain('Starts with a glimpse of the ending');
  await act(async () => button('Make reel').click());
  expect(start.mock.lastCall![0]).toMatchObject({ templateId: 'clean-cut', style: 'chapters', clipSound: 'follow' });
});

it('makes a feel-good reel from its own card, with every other choice still there', async () => {
  const { host, button, start, type, field } = await mount([video(1), video(2), video(3)]);
  const card = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(item => item.querySelector('strong')?.textContent === 'Feel-good reel')!;
  expect(card.textContent).toContain('An uplifting video in a warm voice');
  expect(card.title).toContain('What you fill in is used as it is.');
  await act(async () => card.click());
  expect(host.querySelector('[role="radio"][aria-checked="true"] strong')!.textContent).toBe('Feel-good reel');
  expect([...host.querySelectorAll('.reel-templates [role="radio"][aria-checked="true"]')]).toHaveLength(1);
  // It says what it does with the words, and what to film for it.
  expect(host.textContent).toContain('OpenScene picks the format that carries a warm feeling');
  expect(host.querySelector('.reel-film summary')!.textContent).toBe('What to film for it: Feel-good reel');
  expect(host.querySelectorAll('.reel-film li')).toHaveLength(3);
  await type(host.querySelector('textarea')!, 'Our Sunday run');
  await act(async () => button('Make reel').click());
  // All clips and nothing filled in: it decides the rest, as with own words.
  expect(start).toHaveBeenLastCalledWith({ projectId: 'gym', templateId: 'feel-good', wish: 'Our Sunday run', seconds: 30, modelId: 'local_ollama/qwen3.8:27b', ollamaBaseUrl: 'http://localhost:11434' });
  await vi.waitFor(() => expect(host.querySelector('.reel-make .reel-result')).not.toBeNull());
  await type(field('Closing words')!, 'See you Sunday');
  await type(field('Weight')!, '20 kg');
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: 'feel-good', wish: 'Our Sunday run', ending: 'See you Sunday', weight: '20 kg' }));
});

it('keeps what was typed when another format is chosen, and uses it for a template too', async () => {
  const { host, button, start, type, field, pick } = await mount([video(1), video(2), video(3)]);
  await type(host.querySelector('textarea')!, 'Something funny');
  await type(field('Opening words')!, 'My words');
  await pick('Who did it best?');
  expect(field('Opening words')!.value).toBe('My words');
  // An idea of one template says nothing in another.
  await act(async () => button('ONLY ONE DID IT RIGHT').click());
  await pick('Rep relay');
  expect(field('Opening words')!.value).toBe('');
  await act(async () => button('Make reel').click());
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'rep-relay', wish: 'Something funny', assetIds: ['v1', 'v2', 'v3'] }));
});

it('makes the reel again with other opening words from the same settings', async () => {
  const { host, button, start, pick } = await mount([video(1), video(2), video(3)], 'Who did it best?');
  await act(async () => button('Make reel').click());
  await vi.waitFor(() => expect(host.textContent).toContain('Your reel is ready'));
  await pick('Rep relay');
  await act(async () => button('WHO WINS?').click());
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: 'who-did-it-best', hook: 'WHO WINS?' }));
});

it('makes several versions to watch and choose from, and deletes the others only after asking', async () => {
  const { host, button, start, onOpen } = await mount([video(1), video(2), video(3)]), api = window.videoTool as unknown as Record<string, ReturnType<typeof vi.fn>>;
  const reel = (number: number) => ({ projectId: `reel-${number}`, name: `Reel ${number}`, durationMs: 9_000, opening: `HOOK ${number}`, summary: 'Nine seconds.', words: null });
  const job = { id: 'job', projectId: 'gym', stage: 'planning', making: { version: 3, of: 3 } };
  api.reelTemplateGet!.mockResolvedValueOnce({ ok: true, value: { ...job, state: 'running', making: { version: 2, of: 3 }, results: [reel(1)] } }).mockResolvedValue({ ok: true, value: { ...job, state: 'done', results: [reel(1), reel(2), reel(3)] } });
  const remove = vi.fn().mockResolvedValue({ ok: true, value: { deletedIds: ['reel-1', 'reel-3'], failedIds: [] } }), draw = vi.fn(async (id: string) => id === 'reel-3' ? { ok: false, error: { message: 'No picture.' } } : { ok: true, value: { url: `video-tool-asset://reel-preview/${id}` } });
  Object.assign(api, { reelPreview: draw, deleteProjectEdits: remove });
  await act(async () => [...host.querySelectorAll<HTMLButtonElement>('[aria-label="How many versions"] button')][2]!.click());
  await act(async () => button('Make 3 versions').click());
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ versions: 3 }));
  // The first one can be watched while the others are made.
  await vi.waitFor(() => expect(host.querySelectorAll('.reel-version')).toHaveLength(1));
  expect(host.textContent).toContain('Version 2 of 3');
  await vi.waitFor(() => expect(host.querySelectorAll('.reel-version')).toHaveLength(3));
  await vi.waitFor(() => expect([...host.querySelectorAll('.reel-version video')].map(item => item.getAttribute('src'))).toEqual(['video-tool-asset://reel-preview/reel-1', 'video-tool-asset://reel-preview/reel-2']));
  await vi.waitFor(() => expect(host.textContent).toContain('No picture.'));
  expect(host.querySelector('.reel-result')).toBeNull();
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.reel-version button')[1]!.click());
  await act(async () => button('Export video').click());
  expect(onOpen).toHaveBeenCalledWith('reel-2', 'export');
  await act(async () => button('Keep only this version').click());
  expect(remove).not.toHaveBeenCalled();
  await act(async () => button('Delete the others').click());
  expect(remove).toHaveBeenCalledExactlyOnceWith({ rootProjectId: 'gym', projectIds: ['reel-1', 'reel-3'] });
  expect([...host.querySelectorAll('.reel-version')].map(item => item.textContent)).toEqual([expect.stringContaining('Version 2')]);
});

it('makes the reel for the chosen Instagram song and hands the song over to it', async () => {
  const store = await import('../src/features/music/renderer/instagramSongPreference');
  localStorage.setItem('openscene.instagram.song.v1', JSON.stringify({ gym: { id: '123', title: 'Big Drop', by: 'Someone', songVolume: 90, videoVolume: 40, chosenAt: '2026-01-01T00:00:00.000Z' } }));
  try {
    const { host, button, start } = await mount([video(1), video(2), video(3)]);
    expect(host.textContent).toContain('Big Drop · Someone');
    expect(host.textContent).toContain('model picker');
    await act(async () => button('Make reel').click());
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

it('makes the reel as long as asked, in every format, and remembers the choice', async () => {
  const first = await mount([video(1), video(2), video(3)]), group = () => document.querySelector('[role="radiogroup"][aria-label="How long"]')!, chosen = () => group().querySelector('[aria-checked="true"]')!.textContent;
  expect([...group().querySelectorAll('button')].map(item => item.textContent)).toEqual(['Shortest', '15 s', '30 s', '45 s', '60 s', '90 s']);
  expect(chosen()).toBe('30 s');
  await act(async () => first.button('60 s').click());
  await first.pick('Pick one');
  expect(chosen()).toBe('60 s');
  await act(async () => first.button('Make reel').click());
  expect(first.start).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: 'pick-one', seconds: 60 }));
  await cleanup();
  const again = await mount([video(1), video(2), video(3)]);
  expect(chosen()).toBe('60 s');
  await act(async () => again.button('Shortest').click());
  await act(async () => again.button('Make reel').click());
  expect(again.start.mock.lastCall![0]).not.toHaveProperty('seconds');
});

it('keeps every choice when somebody leaves the page and comes back', async () => {
  const song = { id: 's1', projectId: 'gym', kind: 'audio', displayName: 'song.mp3', metadata: { durationMs: 60_000 } }, clips = [video(1), video(2), video(3)];
  const choose = (host: HTMLElement, name: string, value: string) => act(async () => { const select = [...host.querySelectorAll('label')].find(label => label.textContent?.startsWith(name))!.querySelector('select')!; select.value = value; select.dispatchEvent(new Event('change', { bubbles: true })); });
  const first = await mount([...clips, song], 'Rep relay');
  await first.type(first.host.querySelector('textarea')!, 'Something funny');
  await act(async () => first.host.querySelector<HTMLButtonElement>('.reel-clip')!.click());
  await first.type(first.field('Opening words')!, 'My words');
  await first.type(first.field('Closing words')!, 'The end');
  await choose(first.host, 'Sound', 'song:s1');
  await choose(first.host, 'Look', 'vivid');
  await act(async () => [...first.host.querySelectorAll<HTMLButtonElement>('[aria-label="How many versions"] button')][1]!.click());
  await cleanup();
  const wanted = { templateId: 'rep-relay', wish: 'Something funny', assetIds: ['v2', 'v3'], hook: 'My words', ending: 'The end', look: 'vivid', versions: 2 };
  const second = await mount([...clips, song]);
  await act(async () => second.button('Make 2 versions').click());
  expect(second.start).toHaveBeenCalledWith(expect.objectContaining({ ...wanted, musicAssetId: 's1' }));
  await cleanup();
  // A song that was taken out of the project meanwhile cannot be used.
  const third = await mount(clips);
  await act(async () => third.button('Make 2 versions').click());
  expect(third.start).toHaveBeenCalledWith(expect.objectContaining(wanted));
  expect(third.start.mock.calls[0]![0]).not.toHaveProperty('musicAssetId');
});

it('makes the reel again from its own settings after somebody left the page and came back', async () => {
  const clips = [video(1), video(2), video(3)], first = await mount(clips, 'Who did it best?');
  await first.type(first.field('Closing words')!, 'The end');
  await act(async () => first.button('45 s').click());
  await act(async () => first.button('Make reel').click());
  await vi.waitFor(() => expect(first.host.textContent).toContain('Your reel is ready'));
  await cleanup();
  // The page finds the finished reel again, whatever is chosen on it now.
  const second = await mount(clips, '', first.start);
  await vi.waitFor(() => expect(second.host.textContent).toContain('Your reel is ready'));
  await second.pick('Rep relay');
  await second.type(second.field('Closing words')!, 'Another end');
  await act(async () => second.button('90 s').click());
  await act(async () => second.button('WHO WINS?').click());
  expect(first.start).toHaveBeenCalledTimes(2);
  expect(first.start).toHaveBeenLastCalledWith(expect.objectContaining({ templateId: 'who-did-it-best', ending: 'The end', hook: 'WHO WINS?', seconds: 45 }));
});

it('starts with a reel directed by Claude when Claude Code is the model, and asks for little', async () => {
  Object.assign(chat, { localChatRuntime: 'claude-code', localChatModel: { id: 'opus' }, selectedModel: { id: 'local-cli:claude-code', label: 'Claude Code' } });
  try {
    const { host, button, start, type } = await mount([video(1), video(2), video(3), { id: 'one', projectId: 'gym', kind: 'audio', displayName: 'one.mp3', metadata: { durationMs: 200_000 } }, { id: 'two', projectId: 'gym', kind: 'audio', displayName: 'two.mp3', metadata: { durationMs: 200_000 } }]);
    expect(host.querySelector('.reel-template[aria-checked="true"]')!.textContent).toContain('Directed by Claude');
    // Nothing about words on screen, looks or styles, which it does not use.
    for (const label of ['Opening words', 'Closing words', 'Look', 'Picture', 'Style', 'Weight']) expect([...host.querySelectorAll('.reel-fields label')].some(item => item.textContent?.startsWith(label))).toBe(false);
    expect(host.querySelector('.reel-fields')!.textContent).toContain('The one of your songs that fits');
    await type(host.querySelector('textarea')!, 'I want an engaging reel with the best moments');
    if (process.env.REEL_PAGE_SHOT) (await import('node:fs')).writeFileSync(process.env.REEL_PAGE_SHOT, host.innerHTML);
    await act(async () => button('Make reel').click());
    expect(start).toHaveBeenCalledWith({ projectId: 'gym', templateId: 'directed', wish: 'I want an engaging reel with the best moments', modelId: 'local-cli:claude-code/opus', ollamaBaseUrl: 'http://localhost:11434' });
    await cleanup();
    const again = await mount([video(1), video(2)]);
    await act(async () => again.button('Quiet moments').click());
    expect(again.host.querySelector('.reel-ways')!.textContent).toContain('Calm and warm.');
    await act(async () => again.button('45 s').click());
    again.start.mockClear();
    await act(async () => again.button('Make reel').click());
    expect(again.start).toHaveBeenCalledWith(expect.objectContaining({ approach: 'quiet', seconds: 45 }));
  } finally { Object.assign(chat, { localChatRuntime: null, localChatModel: null, selectedModel: { id: 'local_ollama/qwen3.8:27b', label: 'qwen3.8' } }); }
});

it('says why a directed reel cannot be made with another model', async () => {
  const { host, button } = await mount([video(1), video(2)], 'Directed by Claude');
  expect(button('Make reel').disabled).toBe(true);
  expect(host.textContent).toContain('A directed reel needs Claude Code.');
});

it('needs clips, a sentence and one press: the rest is closed, and says what was changed in it', async () => {
  Object.assign(chat, { localChatRuntime: 'claude-code', localChatModel: { id: 'opus' }, selectedModel: { id: 'local-cli:claude-code', label: 'Claude Code' } });
  try {
    const { host, button, start } = await mount([video(1), video(2), video(3)]), folds = () => [...host.querySelectorAll<HTMLDetailsElement>('.reel-fold')], fold = (name: string) => folds().find(item => item.querySelector('summary')!.textContent!.startsWith(name))!;
    expect(folds().map(item => [item.querySelector('summary strong')!.textContent, item.open])).toEqual([['Guide', false], ['More options', false], ['Other formats', false]]);
    // Outside the closed menus there are three choices of music and nothing else to set.
    expect([...host.querySelectorAll('[role="radio"], select')].filter(item => !item.closest('details')).map(item => item.textContent)).toEqual(['Let Claude choose a song', 'Choose a song…', 'No music']);
    // The guide fills in the sentence, the way to tell it and the length, and what is hidden is named.
    await act(async () => button('Friends and talk').click());
    await act(async () => button('Use these settings').click());
    expect(host.querySelector('textarea')!.value).toContain('Let people be heard');
    expect(fold('More options').querySelector('summary')!.textContent).toContain('Being there · 45 s');
    await act(async () => button('No music').click());
    await act(async () => button('Make reel').click());
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ templateId: 'directed', approach: 'companion', seconds: 45, sound: 'none', wish: expect.stringContaining('Let people be heard') }));
    // Own words are never replaced.
    await act(async () => button('Gym and sport').click());
    await act(async () => { const box = host.querySelector('textarea')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'Mine'); box.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => button('Use these settings').click());
    expect(host.querySelector('textarea')!.value).toBe('Mine');
    expect(fold('More options').querySelector('summary')!.textContent).not.toContain('Being there');
  } finally { Object.assign(chat, { localChatRuntime: null, localChatModel: null, selectedModel: { id: 'local_ollama/qwen3.8:27b', label: 'qwen3.8' } }); }
});

it('asks to let Claude see the clips before anything is made', async () => {
  Object.assign(chat, { localChatRuntime: 'claude-code', localChatModel: { id: 'opus' } });
  try {
    const mounted = mount([video(1), video(2)]);
    // The page asks as soon as it is there.
    Object.assign(window.videoTool, { getClaudeFootageAllowed: vi.fn(async () => ({ ok: true, value: false })), setClaudeFootageAllowed: vi.fn(async () => ({ ok: true, value: true })) });
    const page = await mounted;
    expect(page.button('Make reel').disabled).toBe(true);
    expect(page.host.textContent).toContain('Tick the box above');
    await act(async () => page.host.querySelector<HTMLInputElement>('.claude-footage-consent input')!.click());
    expect(page.button('Make reel').disabled).toBe(false);
  } finally { Object.assign(chat, { localChatRuntime: null, localChatModel: null }); }
});

it('has a guide whose every text is translated, and whose settings exist', async () => {
  const [{ REEL_GUIDE, REEL_GUIDE_ALWAYS }, { REEL_APPROACHES }, { REEL_SECONDS }, { translations }] = await Promise.all([import('../src/features/reels/shared/reelGuide'), import('../src/features/reels/shared/reelApproaches'), import('../src/features/reels/shared/reelTemplateTypes'), import('../src/renderer/src/translations')]);
  for (const guide of REEL_GUIDE) {
    for (const text of [guide.name, guide.wish, guide.music, guide.avoid, ...guide.film]) expect(translations, text).toHaveProperty([text]);
    if (guide.approach) expect(REEL_APPROACHES.map(item => item.id)).toContain(guide.approach);
    if (guide.seconds) expect(REEL_SECONDS.choices as readonly number[]).toContain(guide.seconds);
  }
  for (const text of REEL_GUIDE_ALWAYS) expect(translations).toHaveProperty([text]);
});

it('says what a reel used, step by step, when somebody opens it', async () => {
  const [{ renderToStaticMarkup }, { ReelTokens }, { reelTokens, REEL_TOKEN_STEPS }, { translations }] = await Promise.all([import('react-dom/server'), import('../src/features/reels/renderer/ReelTokens'), import('../src/features/reels/shared/reelTokens'), import('../src/renderer/src/translations')]);
  const call = { ms: 1, answered: true, pictures: 1, pictureKb: 1, letters: 1, use: { fresh: 2, cacheWrite: 1_000, cacheRead: 98, output: 400, thinking: 100, costUsd: 0.5 } };
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(createElement(ReelTokens, { tokens: reelTokens([{ ...call, step: 'clips' }, { ...call, step: 'plan' }, { ...call, step: 'clips' }]) }));
  expect(page.querySelector('details')!.open).toBe(false);
  expect(page.querySelector('summary')!.textContent).toBe('Tokens used: 4,500');
  expect([...page.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent))).toEqual([['Watching the clips', '2', '2,200', '800', '$1.00'], ['Planning the cuts', '1', '1,100', '400', '$0.50']]);
  expect(page.textContent).toContain('At list prices this would be $1.50');
  // A model on this computer has no price.
  expect(renderToStaticMarkup(createElement(ReelTokens, { tokens: reelTokens([{ ...call, step: 'plan', use: { ...call.use, costUsd: null } }]) }))).not.toContain('$');
  for (const { name } of REEL_TOKEN_STEPS) expect(translations).toHaveProperty([name]);
});
