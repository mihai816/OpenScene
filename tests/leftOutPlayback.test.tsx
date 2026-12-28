// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LeftOutBands } from '../src/renderer/src/editor/LeftOutBands';
import { useTimelinePlayback } from '../src/renderer/src/editor/useTimelinePlayback';
import { setLanguage } from '../src/renderer/src/i18n';
import { DEFAULT_CLIP_EFFECTS, type LocalProjectSnapshot } from '../src/shared/timelineTypes';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => { vi.useFakeTimers(); setLanguage('en'); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

const clip = { id: 'c', assetId: 'a', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 10_000, sourceDurationMs: 10_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] };
const project = (leftOut: readonly { startMs: number; endMs: number }[]) => ({ id: 'p', assets: [{ id: 'a', kind: 'video', leftOut, metadata: { durationMs: 10_000, width: 1920, height: 1080 } }], timeline: { schemaVersion: 3, transitions: [], tracks: [{ id: 'v', kind: 'video', name: 'V', clips: [clip] }] } }) as unknown as LocalProjectSnapshot;

async function play(leftOut: readonly { startMs: number; endMs: number }[], from: number) {
  let now: ReturnType<typeof useTimelinePlayback>;
  const Player = () => { now = useTimelinePlayback(shown); return null; }, shown = project(leftOut), root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(Player)));
  await act(async () => { now.setPlayheadMs(from); });
  const start = now!.playheadMs;
  await act(async () => { now.setIsPlaying(true); });
  const seen: number[] = [];
  for (let tick = 0; tick < 20; tick += 1) { await act(async () => { vi.advanceTimersByTime(100); }); seen.push(now!.playheadMs); }
  await act(async () => root.unmount());
  return { start, seen, playing: now!.isPlaying };
}

it('jumps over a left-out part while playing, and stops when nothing follows it', async () => {
  const inside = (ms: number) => ms >= 1_000 && ms < 6_000, { seen, playing } = await play([{ startMs: 1_000, endMs: 6_000 }], 500);
  expect(seen.some(inside)).toBe(false);
  expect(seen.at(-1)).toBeGreaterThan(7_000);
  expect(playing).toBe(true);
  expect(await play([{ startMs: 1_000, endMs: 10_000 }], 500)).toMatchObject({ playing: false });
});

it('still shows such a part when the playhead is put there by hand', async () => {
  expect((await play([{ startMs: 1_000, endMs: 6_000 }], 3_000)).start).toBe(3_000);
});

it('draws a band where a clip is left out', async () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(createElement(LeftOutBands, { clip, assets: project([{ startMs: 1_000, endMs: 6_000 }]).assets })));
  const [band, ...others] = document.querySelectorAll<HTMLElement>('.timeline-clip__left-out');
  expect(others).toEqual([]);
  expect(band!.style.inlineSize).toBe('50%');
  expect(band!.title).toContain('exporting skip this part');
  await act(async () => root.unmount());
});
