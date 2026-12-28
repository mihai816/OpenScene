// @vitest-environment jsdom
import { act, createElement, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { programMonitorPlayerKey, upcomingProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { DEFAULT_CLIP_EFFECTS, type ClipEffects, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const at = '2026-12-28T00:00:00.000Z';
const assets: MediaAsset[] = ['a', 'b'].map(id => ({ id, displayName: id, projectRelativePath: `assets/${id}/x.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 60_000, width: 3840, height: 2160 }, createdAt: at, updatedAt: at }));
const clip = (id: string, assetId: string, startMs: number, sourceStartMs: number, sourceEndMs: number, effects: Partial<ClipEffects> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: startMs, sourceStartMs, sourceEndMs, sourceDurationMs: 60_000, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] });
const timelineOf = (...rows: PersistedTimelineClip[][]): TimelineDocument => ({ schemaVersion: 3, transitions: [], tracks: rows.map((clips, index) => ({ id: `v${index}`, name: `V${index}`, kind: 'video' as const, clips })) });

describe('players ahead of a cut', () => {
  it('shares a player between pieces that follow on, and gives every real cut its own', () => {
    const first = clip('one', 'a', 0, 1_000, 2_000, { speed: 0.5 }), split = clip('two', 'a', 2_001, 2_000, 3_000), cut = clip('three', 'a', 3_001, 9_000, 9_500);
    const timeline = timelineOf([first, split, cut]);
    const key = (value: PersistedTimelineClip) => programMonitorPlayerKey(timeline, { trackId: 'v0', clip: value });
    expect(key(split)).toBe(key(first));
    expect(key(cut)).not.toBe(key(first));
  });

  it('names the next pictures only when their cut is near', () => {
    const timeline = timelineOf([clip('one', 'a', 0, 0, 5_000), clip('two', 'b', 5_000, 7_000, 9_000)], [clip('under', 'a', 5_000, 100, 2_000)]);
    expect(upcomingProgramMonitorPreview({ assets, timeline, playheadMs: 1_000 })).toBeNull();
    const next = upcomingProgramMonitorPreview({ assets, timeline, playheadMs: 4_000 });
    expect([next?.primaryVisualLayer?.clip.id, next?.primaryVisualLayer?.sourceTimeMs, next?.otherVisualLayers.map(layer => layer.clip.id)]).toEqual(['two', 7_000, ['under']]);
    expect(upcomingProgramMonitorPreview({ assets, timeline, playheadMs: 5_000 })).toBeNull();
  });
});

it('moves the picture evenly when the editor clock is late, and at once for a jump', async () => {
  const path = '../src/renderer/src/editor/useSmoothPlayhead.ts';
  const { estimatedPlayheadMs, nextPlayheadEstimate } = await import(path);
  const estimate = { playheadMs: 1_000, atMs: 0 };
  expect(estimatedPlayheadMs(estimate, 60)).toBe(1_060);
  expect(nextPlayheadEstimate(estimate, 1_080, 100)).toEqual({ playheadMs: 1_098, atMs: 100 });
  expect(nextPlayheadEstimate(estimate, 4_000, 100)).toEqual({ playheadMs: 4_000, atMs: 100 });
});

describe('the monitor across a cut', () => {
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} disconnect() {} } });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    Object.assign(window, { videoTool: new Proxy({ getAssetPlaybackUrl: async ({ assetId }: { assetId: string }) => ({ ok: true, value: { url: `video-tool-asset://playback/p/${assetId}` } }) } as Record<string, unknown>,
      { get: (target, name: string) => target[name] ?? (async () => ({ ok: false, error: { message: 'not here' } })) }) });
  });
  afterEach(() => { document.body.replaceChildren(); });

  it.each([1, 2])('loads the next clip early and keeps its element when the cut comes, with %i rows', async rows => {
    const path = '../src/renderer/src/editor/ProgramMonitor.tsx';
    const { ProgramMonitor } = await import(path) as { ProgramMonitor: ComponentType<Record<string, unknown>> };
    const row = (name: string, effects: Partial<ClipEffects>) => [clip(`${name}1`, 'a', 0, 0, 3_000, effects), clip(`${name}2`, 'b', 3_000, 7_000, 9_000, { ...effects, speed: 0.5 })];
    const panel = (index: number): Partial<ClipEffects> => rows === 1 ? {} : { panel: { row: index, rows: 2, focusX: 0.5, focusY: 0.5, zoom: 1 } };
    const project = { id: 'p', name: 'P', assets, timeline: { ...timelineOf(...[row('top', panel(1)), row('low', panel(2))].slice(0, rows)), output: { width: 1080, height: 1920 } } };
    const setIsPlaying = vi.fn();
    const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
    const show = async (playheadMs: number) => act(async () => {
      root.render(createElement(ProgramMonitor, { editor: { project, playheadMs, isPlaying: true, setIsPlaying, setPlayheadMs: vi.fn(), selectedAsset: null, selectedClip: null, subjectPick: null, isBusy: false } }));
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    const videos = (standby: boolean) => [...host.querySelectorAll('video')].filter(video => (video.closest('[data-standby]') !== null) === standby);
    try {
      await show(1_000);
      expect([videos(false).length, videos(true).length]).toEqual([rows, 0]);
      await show(2_000);
      await show(2_010);
      const waiting = videos(true);
      expect(waiting.map(video => [video.currentTime, video.muted])).toEqual(Array.from({ length: rows }, () => [7, true]));
      await show(3_000);
      expect(new Set(videos(false))).toEqual(new Set(waiting));
      expect(videos(false).map(video => video.playbackRate)).toEqual(Array.from({ length: rows }, () => 0.5));
      expect(host.textContent).not.toContain('Preparing local preview.');
      // A file that ends exactly at a cut does not stop the edit.
      act(() => { videos(false)[0]!.dispatchEvent(new Event('ended')); });
      expect(setIsPlaying).not.toHaveBeenCalled();
    } finally { act(() => root.unmount()); }
  });
});
