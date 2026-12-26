// @vitest-environment jsdom
import { act, createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

it('keeps playing the same video, with a working button, when the layout changes', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const play = vi.fn(async function (this: HTMLMediaElement) { this.dispatchEvent(new Event('play')); });
  const pause = vi.fn(function (this: HTMLMediaElement) { this.dispatchEvent(new Event('pause')); });
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: play });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: pause });
  Object.defineProperty(window, 'videoTool', { configurable: true, value: { getAssetPlaybackUrl: async () => ({ ok: true, value: { url: 'media://lift' } }) } });
  const path = '../src/renderer/src/editor/SourceMediaPreview';
  const { SourceMediaPreview } = await import(path) as { SourceMediaPreview: ComponentType<Record<string, unknown>> };
  const props = { projectId: 'p', assets: [{ id: 'a', kind: 'video', displayName: 'Lift', metadata: { durationMs: 20_000 } }], selectedAssetId: 'a',
    active: true, showTracks: false, playbackPositions: new Map<string, number>(), onSelectAsset: () => {} };
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const show = (reviewMode: boolean) => act(async () => root.render(createElement(SourceMediaPreview, { ...props, reviewMode })));
  const video = () => host.querySelector('video')!;
  const button = (label: string) => host.querySelector<HTMLButtonElement>(`.playback-transport button[aria-label="${label}"]`);
  try {
    await show(true);
    await act(async () => { video().dispatchEvent(new Event('loadedmetadata')); });
    await act(async () => button('Play')!.click());
    expect(button('Pause')).not.toBeNull();
    await act(async () => { video().currentTime = 4; video().dispatchEvent(new Event('timeupdate')); });

    const playing = video();
    for (const reviewMode of [false, true]) {
      await show(reviewMode);
      expect(video()).toBe(playing);
      expect(video().currentTime).toBe(4);
      expect(button('Pause')).not.toBeNull();
    }
    await act(async () => button('Pause')!.click());
    expect(pause).toHaveBeenCalledOnce();
    await act(async () => button('Play')!.click());
    expect(play).toHaveBeenCalledTimes(2);
  } finally { act(() => root.unmount()); host.remove(); }
});
