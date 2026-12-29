// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const still = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('../src/renderer/src/editor/clipThumbnails', () => ({ useClipStill: () => still.value }));
import { ClipPicture } from '../src/renderer/src/editor/clipPicture';

let root: Root, host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, { videoTool: { getAssetPlaybackUrl: async () => ({ ok: true, value: { url: 'asset://clip' } }) } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

async function show(value: string | null): Promise<void> {
  still.value = value;
  await act(async () => { root.render(createElement(ClipPicture, { projectId: 'p', assetId: 'a', durationMs: 10_000 })); });
}

// A paused player keeps its decoder: 29 of them in 4K held 4 GB of graphics memory.
it('lists a video as a picture, without a player behind it', async () => {
  await show('data:image/jpeg;base64,AA==');
  expect(host.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AA==');
  expect(host.querySelector('video')).toBeNull();
});

it('opens no player while the picture is still being read', async () => {
  await show(null);
  expect(host.querySelector('img, video')).toBeNull();
});

it('falls back to the player when the picture cannot be read', async () => {
  await show('');
  expect(host.querySelector('video')?.getAttribute('src')).toBe('asset://clip#t=5');
});
