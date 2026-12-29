// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_CLIP_EFFECTS, type LocalProjectSnapshot } from '../src/shared/timelineTypes';

vi.mock('../src/renderer/src/editor/useTimelineEditor', async importOriginal => {
  const mod = await importOriginal<{ useTimelineEditor: () => EditorProbe }>();
  return { ...mod, useTimelineEditor: () => { editor = mod.useTimelineEditor(); return editor; } };
});
vi.mock('../src/renderer/src/AppShell', async () => {
  const contextPath = '../src/renderer/src/ApplicationMenuContext';
  const { ApplicationMenuProvider } = await import(contextPath);
  return { AppShell: ({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) =>
    createElement(ApplicationMenuProvider, { children: createElement('div', {}, sidebar, children) }) };
});
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/ProjectSettingsDialog', () => ({ ProjectSettingsDialog: () => null }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({ isBusy: false, pendingApproval: null, sessions: [] }) }));
vi.mock('../src/renderer/src/editor/AssetMetadataProbeHost', () => ({ AssetMetadataProbeHost: () => null }));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({ ExportPanel: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/editor/VideoConnectionCanvas', () => ({ VideoConnectionCanvas: () => null }));
vi.mock('../src/renderer/src/editor/ReaEditorAnalysisHost', () => ({ ReaEditorAnalysisHost: () => null }));
vi.mock('../src/renderer/src/editor/clipThumbnails', () => ({ useClipThumbnails: () => [], useClipStill: () => null }));
vi.mock('../src/renderer/src/editor/clipWaveform', () => ({ useClipWaveform: () => [] }));
vi.mock('../src/renderer/src/editor/ProgramMonitor', () => ({ ProgramMonitor: () => createElement('div', { 'data-preview': 'edit' }) }));
vi.mock('../src/renderer/src/editor/SourceMediaPreview', () => ({ SourceMediaPreview: () => createElement('div', { 'data-preview': 'original' }) }));

type EditorProbe = { openProject: (id: string) => Promise<boolean>; placeAssetOnTrack: (assetId: string, trackId: string, startMs: number) => void };
let editor: EditorProbe;
let root: Root;
let node: HTMLDivElement;

const at = '2026-12-26T00:00:00.000Z';
function project(id: string, placed: boolean): LocalProjectSnapshot {
  return { schemaVersion: 4, id, name: id, createdAt: at, updatedAt: at, ai: {} as LocalProjectSnapshot['ai'],
    assets: [{ id: 'asset', displayName: 'Lift', kind: 'video', mimeType: 'video/mp4', projectRelativePath: 'assets/lift.mp4', byteLength: 1, createdAt: at, updatedAt: at, metadata: { durationMs: 24_000, width: 640, height: 360 } }],
    timeline: { schemaVersion: 3, transitions: [], tracks: [{ id: 'video', name: 'Video', kind: 'video', clips: placed
      ? [{ id: 'clip', assetId: 'asset', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 5_000, sourceDurationMs: 24_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] : [] }] } };
}
const shown = () => [...node.querySelectorAll('[data-preview]')].filter(item => item.closest('[hidden]') === null).map(item => item.getAttribute('data-preview'));
async function openView(label: string): Promise<void> {
  const target = [...node.querySelectorAll<HTMLButtonElement>('.desktop-editor-modes button')].find(item => item.textContent === label);
  expect(target, `Missing view button: ${label}`).toBeDefined();
  await act(async () => target!.click());
}

beforeEach(async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() };
  vi.stubGlobal('localStorage', storage);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  const ok = <T,>(value: T) => ({ ok: true as const, value });
  const disk = new Map([['empty', project('empty', false)], ['edited', project('edited', true)]]);
  Object.defineProperty(window, 'videoTool', { configurable: true, value: {
    listProjects: async () => ok([...disk.values()]),
    openProject: async ({ projectId }: { projectId: string }) => ok(disk.get(projectId)!),
    listTitleFonts: async () => ok([]),
    getSubjectTracking: async () => ok('off'),
    getAssetPlaybackUrl: async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'No media in this test' } }),
    onProjectTimelineChanged: () => () => {},
    onTimelineMenuCommand: () => () => {},
    updateTimelineMenuState: () => {},
    shortsList: async () => ok([])
  } });
  const appPath = '../src/renderer/src/App';
  const { App } = await import(appPath) as { App: ComponentType };
  node = document.createElement('div');
  document.body.appendChild(node);
  root = createRoot(node);
  await act(async () => root.render(createElement(App)));
});
afterEach(() => { act(() => root.unmount()); node.remove(); vi.unstubAllGlobals(); });

it('keeps the original video playable in Edit, and back in Chat, until a clip is placed', async () => {
  await act(async () => { await editor.openProject('empty'); });
  expect(shown()).toEqual(['original']);
  await openView('Edit');
  expect(shown()).toEqual(['original']);
  await openView('Chat');
  expect(shown()).toEqual(['original']);

  await openView('Edit');
  act(() => editor.placeAssetOnTrack('asset', 'video', 0));
  expect(shown()).toEqual(['edit']);
});

it('shows the edit in both views when the timeline has clips', async () => {
  await act(async () => { await editor.openProject('edited'); });
  expect(shown()).toEqual(['edit']);
  await openView('Edit');
  expect(shown()).toEqual(['edit']);
  await openView('Chat');
  expect(shown()).toEqual(['edit']);
});
