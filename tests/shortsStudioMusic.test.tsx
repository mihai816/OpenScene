// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TimelineEditorController } from '../src/renderer/src/editor/useTimelineEditor';
import { setLanguage } from '../src/renderer/src/i18n';

const chat = { reasoningEffort: undefined, setReasoningEffort: vi.fn(), setLocalChatRuntime: vi.fn(), isBusy: false, pendingApproval: null, selectedModel: { id: 'local_ollama/qwen3.8:27b', label: 'qwen3.8' }, modelReady: true, localChatRuntime: null, localChatModel: null };
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => chat }));
vi.mock('../src/renderer/src/AgentModelPicker', () => ({ AgentModelPicker: () => 'model picker' }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ providerConfig: {} }) }));
const { ProductionStudio } = await import('../src/renderer/src/ProductionStudio');

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {};
beforeEach(() => window.localStorage.clear());
afterEach(async () => { await cleanup(); });

const video = { id: 'v1', projectId: 'gym', kind: 'video', displayName: 'curl.mp4', metadata: { durationMs: 20_000, width: 1080, height: 1920 } };
const audio = (id: string, displayName: string, metadata: unknown = { durationMs: 180_000 }) => ({ id, projectId: 'gym', kind: 'audio', displayName, metadata });

async function mount(added: unknown, picked: readonly unknown[] = []) {
  setLanguage('en');
  const ok = (value: unknown) => vi.fn().mockResolvedValue({ ok: true, value }), folder = { name: 'Openscene', songs: 1, reading: false };
  const api = { shortsList: ok([]), shortsStart: vi.fn().mockResolvedValue({ ok: false, error: { message: 'stop here' } }), getAssetPlaybackUrl: ok({ url: 'media://x' }), refreshMusicFolder: ok(folder), getMusicFolder: ok(folder),
    listMusicFolderSongs: ok([{ id: 'f1', title: 'Trage de fiare', file: 'Trage de fiare.mp3' }]), useMusicFolderSong: ok(added) };
  Object.assign(window, { videoTool: api });
  function Page() {
    const [assets, setAssets] = useState<readonly unknown[]>([video]);
    const editor = { project: { id: 'gym', name: 'Gym', assets, timeline: { tracks: [] } }, projects: [], isBusy: false, hasUnsavedTimeline: false, metadataProbeFailuresByAssetId: {},
      importAssets: async () => { setAssets(current => [...current, ...picked]); return picked; }, mergeAssetsIntoProject: (_id: string, more: readonly unknown[]) => setAssets(current => [...current, ...more]) } as unknown as TimelineEditorController;
    return createElement(ProductionStudio, { editor, mode: 'shortStudio', onOpenResult: vi.fn(), onOpenGenerationSettings: vi.fn(), onOpenReels: vi.fn() });
  }
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(Page)));
  // The list of songs is in a dialog, outside the page itself.
  const button = (name: string) => [...document.body.querySelectorAll('button')].find(item => item.textContent === name)!;
  const press = (name: string) => act(async () => button(name).click());
  return { host, api, button, press };
}

it('puts a song from the music folder into the shorts', async () => {
  const { host, api, press } = await mount(audio('a1', 'Trage de fiare.mp3'));
  await press('Choose a song from this computer');
  expect(document.body.textContent).toContain('My music folder: Openscene, 1 song');
  await press('Use');
  expect(api.useMusicFolderSong).toHaveBeenCalledWith({ projectId: 'gym', songId: 'f1' });
  // The song is now in the project as well, and still listed once.
  expect([...document.body.querySelectorAll('.instagram-songs__list li')].map(row => row.getAttribute('data-selected'))).toEqual(['true']);
  expect(host.textContent).toContain('♪ Trage de fiare');
  await press('Create Shorts');
  expect(api.shortsStart).toHaveBeenCalledWith(expect.objectContaining({ musicAssetId: 'a1' }));
  await press('Remove song');
  await press('Create Shorts');
  expect(api.shortsStart.mock.lastCall![0]).not.toHaveProperty('musicAssetId');
});

it('takes any song file, and waits until its length is known', async () => {
  const { host, button, press } = await mount(null, [audio('a2', 'other.mp3', null)]);
  await press('Choose a song from this computer');
  await press('Choose a file…');
  expect(host.textContent).toContain('♪ other');
  expect(host.textContent).toContain('Reading your song…');
  expect(button('Create Shorts').disabled).toBe(true);
});

it('leaves the file out when a song from Instagram is chosen', async () => {
  window.localStorage.setItem('openscene.own.song.v1', JSON.stringify({ gym: 'a1' }));
  window.localStorage.setItem('openscene.instagram.song.v1', JSON.stringify({ gym: { id: '1', title: 'Trend' } }));
  const { host, api, press } = await mount(null, []);
  expect(host.textContent).toContain('♪ Trend');
  await press('Create Shorts');
  expect(api.shortsStart.mock.lastCall![0]).not.toHaveProperty('musicAssetId');
});
