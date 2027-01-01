// @vitest-environment jsdom
import { act, createElement, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIP_EFFECTS, type LocalProjectSnapshot } from '../src/shared/timelineTypes';

type Editor = { project: LocalProjectSnapshot | null; hasUnsavedTimeline: boolean; openProject: (id: string) => Promise<boolean>; setSelectedClipId: (id: string) => void; updateSelectedClipEffects: (effects: { positionX: number }) => void };
let editor: Editor;
vi.mock('../src/renderer/src/editor/useTimelineEditor', async importOriginal => {
  const actual = await importOriginal<{ useTimelineEditor: () => Editor }>();
  return { ...actual, useTimelineEditor: () => { editor = actual.useTimelineEditor(); return editor; } };
});
vi.mock('../src/renderer/src/AppShell', async () => {
  const path = '../src/renderer/src/ApplicationMenuContext', { ApplicationMenuProvider } = await import(path);
  return { AppShell: ({ sidebar, editorTabs, children }: { sidebar: ReactNode; editorTabs: ReactNode; children: ReactNode }) =>
    createElement(ApplicationMenuProvider, { children: createElement('div', {}, editorTabs, sidebar, children) }) };
});
vi.mock('../src/renderer/src/SettingsWorkspace', () => ({ SettingsWorkspace: () => null }));
vi.mock('../src/renderer/src/FirstRunOnboarding', () => ({ FirstRunOnboarding: () => null }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ useAgentChat: () => ({ isBusy: false, pendingApproval: null, sessions: [] }) }));
vi.mock('../src/renderer/src/editor/useTimelineShortcuts', () => ({ useTimelineShortcuts: () => {} }));
vi.mock('../src/renderer/src/editor/AssetMetadataProbeHost', () => ({ AssetMetadataProbeHost: () => null }));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({ ExportPanel: () => null }));
vi.mock('../src/renderer/src/editor/InspectorPanel', () => ({ InspectorPanel: () => null }));
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/editor/EditorPreview', () => ({ EditorPreview: () => null }));
vi.mock('../src/renderer/src/editor/TimelineCanvas', () => ({ TimelineCanvas: () => null }));
vi.mock('../src/renderer/src/editor/VideoConnectionCanvas', () => ({ VideoConnectionCanvas: () => null }));

const project = (id: string, editOf?: string): LocalProjectSnapshot => ({ schemaVersion: 4, id, name: id, createdAt: '1', updatedAt: '1', ai: {} as LocalProjectSnapshot['ai'],
  ...(editOf ? { editVersion: { rootProjectId: editOf, parentProjectId: editOf, number: 2 } } : {}),
  assets: [{ id: 'asset', displayName: 'Clip', kind: 'video', mimeType: 'video/mp4', projectRelativePath: 'assets/clip.mp4', byteLength: 1, createdAt: '1', updatedAt: '1', metadata: { durationMs: 24_000, width: 1920, height: 1080 } }],
  timeline: { schemaVersion: 3, transitions: [], tracks: [{ id: 'video', name: 'Video', kind: 'video', clips: [{ id: 'clip', assetId: 'asset', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 4_000, sourceDurationMs: 24_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] }] } } as unknown as LocalProjectSnapshot);
const ok = <T,>(value: T) => ({ ok: true as const, value });
let root: Root, node: HTMLDivElement, disk: Map<string, LocalProjectSnapshot>, saveTimeline: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  const values = new Map<string, string>(), storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); }, clear: () => values.clear() };
  vi.stubGlobal('localStorage', storage);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  Element.prototype.scrollIntoView = () => {};
  disk = new Map([project('Gym'), project('Reel', 'Gym'), project('Second reel', 'Gym'), project('Holiday')].map(item => [item.id, item]));
  saveTimeline = vi.fn(async ({ projectId, timeline }) => { const value = { ...disk.get(projectId)!, timeline }; disk.set(projectId, value); return ok(value); });
  Object.defineProperty(window, 'videoTool', { configurable: true, value: {
    listProjects: vi.fn(async () => ok([...disk.values()])), openProject: vi.fn(async ({ projectId }: { projectId: string }) => ok(disk.get(projectId)!)), saveTimeline,
    setClosedProjects: vi.fn(async ({ projectIds }: { projectIds: string[] }) => ok({ closed: projectIds.length })), releaseMemory: vi.fn(),
    onProjectTimelineChanged: () => () => {}, onTimelineMenuCommand: () => () => {}, updateTimelineMenuState: () => {}, shortsList: async () => ok([]) } });
  const path = '../src/renderer/src/App', { App } = await import(path) as { App: ComponentType };
  node = document.createElement('div'); document.body.append(node); root = createRoot(node);
  await act(async () => root.render(createElement(App)));
});
afterEach(() => { act(() => root.unmount()); node.remove(); vi.restoreAllMocks(); });

const open = async (...ids: string[]): Promise<void> => { for (const id of ids) await act(async () => { await editor.openProject(id); }); };
const menuOf = async (name: string): Promise<HTMLElement | undefined> => {
  const trigger = node.querySelector<HTMLButtonElement>(`[aria-label="Project menu for ${name}"]`)!;
  expect(trigger, `no menu for ${name}`).not.toBeNull();
  await act(async () => { trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => /^Close/u.test(item.textContent ?? ''));
};
const close = async (name: string): Promise<void> => { const item = await menuOf(name); await act(async () => { item!.click(); }); };

const listed = (): string[] => [...node.querySelectorAll<HTMLElement>('.desktop-project-row .desktop-project-row__select')].map(item => item.title);
const recentButton = (): HTMLButtonElement | undefined => [...node.querySelectorAll('button')].find(item => /^Recent/u.test(item.textContent ?? ''));
const recent = async (): Promise<readonly HTMLElement[]> => {
  await act(async () => { recentButton()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); });
  return [...document.querySelectorAll<HTMLElement>('.desktop-projects__recent [role="menuitem"]')];
};
const tool = () => (window as unknown as { videoTool: Record<'setClosedProjects' | 'releaseMemory', ReturnType<typeof vi.fn>> }).videoTool;
const closedInMain = (): unknown => tool().setClosedProjects.mock.calls.at(-1)?.[0];

describe('closing a project', () => {
  it('makes it disappear, also after a restart, until it is opened again from Recent', async () => {
    await open('Gym'); expect(listed()).toEqual(['Gym', 'Holiday']);
    expect(recentButton()).toBeUndefined();
    await close('Gym');
    expect(listed()).toEqual(['Holiday']);
    expect(node.textContent).not.toContain('Gym');
    // It is still closed the next time the app starts.
    act(() => root.unmount()); root = createRoot(node);
    const path = '../src/renderer/src/App', { App } = await import(path) as { App: ComponentType };
    await act(async () => root.render(createElement(App)));
    expect(listed()).toEqual(['Holiday']);
    const [item, ...others] = await recent();
    expect(item!.textContent).toBe('Gym'); expect(others).toEqual([]);
    await act(async () => { item!.click(); });
    expect(editor.project?.id).toBe('Gym');
    expect(listed()).toEqual(['Gym', 'Holiday']);
    expect(recentButton()).toBeUndefined();
  });
  it('lists the one closed last first', async () => {
    await close('Gym'); await close('Holiday');
    expect(listed()).toEqual([]);
    expect((await recent()).map(item => item.textContent)).toEqual(['Holiday', 'Gym']);
  });
  it('closes the project with its last tab', async () => {
    await open('Holiday');
    const tab = node.querySelector<HTMLButtonElement>('button[aria-label^="Close"]')!;
    await act(async () => { tab.click(); });
    expect(editor.project).toBeNull();
    expect(listed()).toEqual(['Gym']);
  });
  it('stops the background work for it and its edits, and starts it again when it is opened', async () => {
    await open('Gym'); await close('Gym');
    expect(closedInMain()).toEqual({ projectIds: ['Gym', 'Reel', 'Second reel'] });
    await vi.waitFor(() => expect(tool().releaseMemory).toHaveBeenCalled());
    await open('Reel');
    expect(closedInMain()).toEqual({ projectIds: [] });
  });
  it('empties the players that went away with it and gives the memory back', async () => {
    const path = '../src/renderer/src/releaseProject', { releaseProject } = await import(path) as { releaseProject: (close: () => void) => void };
    const player = document.createElement('video'), load = vi.spyOn(player, 'load').mockImplementation(() => {}); player.src = 'file:///clip.mp4'; node.append(player);
    const staying = document.createElement('audio'), stays = vi.spyOn(staying, 'load').mockImplementation(() => {}); staying.src = 'file:///song.mp3'; document.body.append(staying);
    releaseProject(() => player.remove());
    // An earlier test may still be giving back its own memory, so wait for this player.
    await vi.waitFor(() => expect(player.hasAttribute('src')).toBe(false));
    expect(tool().releaseMemory).toHaveBeenCalled(); expect(load).toHaveBeenCalledOnce();
    expect(staying.hasAttribute('src')).toBe(true); expect(stays).not.toHaveBeenCalled();
    staying.remove();
  });
  it('takes a project out of the list that is not open, and leaves the open one alone', async () => {
    await open('Gym', 'Reel'); await close('Holiday');
    expect(listed()).toEqual(['Gym']);
    expect(editor.project?.id).toBe('Reel');
  });
  it('closes the project while its original is open', async () => {
    await open('Gym'); await close('Gym');
    expect(editor.project).toBeNull();
  });
  it('closes the project while one of its edits is open', async () => {
    await open('Gym', 'Reel'); await close('Gym');
    expect(editor.project).toBeNull();
  });
  it('does not jump to another edit or project that was opened before', async () => {
    await open('Holiday', 'Reel', 'Second reel', 'Gym'); await close('Gym');
    expect(editor.project).toBeNull();
  });
  it('saves what was changed first, and stays open when that fails', async () => {
    const change = (positionX: number): void => { act(() => editor.setSelectedClipId('clip')); act(() => editor.updateSelectedClipEffects({ positionX })); };
    await open('Gym', 'Reel'); change(30);
    saveTimeline.mockResolvedValueOnce({ ok: false, error: { code: 'STORAGE_FAILED', message: 'The disk is full.' } });
    await close('Gym');
    expect(editor.project?.id).toBe('Reel');
    expect(editor.hasUnsavedTimeline).toBe(true);
    expect(node.querySelector('[role="alert"]')?.textContent).toBe('The disk is full.');
    await close('Gym');
    expect(editor.project).toBeNull();
    expect(disk.get('Reel')!.timeline.tracks[0]!.clips[0]!.effects.positionX).toBe(30);
  });
  it('closes only the edit when that is asked for, and offers nothing for an edit that is not open', async () => {
    await open('Gym', 'Reel'); await close('Reel');
    expect(editor.project?.id).toBe('Gym');
    expect(listed()).toEqual(['Gym', 'Holiday']);
    expect(await menuOf('Second reel')).toBeUndefined();
  });
  it('can open the project again', async () => {
    await open('Reel'); await close('Gym'); await open('Gym');
    expect(editor.project?.id).toBe('Gym');
  });
});
