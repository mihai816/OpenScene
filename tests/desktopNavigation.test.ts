// @vitest-environment jsdom
import { readFileSync, writeFileSync } from 'node:fs';
import { act, createElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const approval = vi.hoisted(() => ({ pending: null as object | null }));
vi.mock('../src/renderer/src/AgentChatContext', () => ({ AgentChatProvider: ({ children }: { children: ReactNode }) => children, useAgentChat: () => ({ isBusy: false, pendingApproval: approval.pending }) }));
vi.mock('../src/renderer/src/AgentChatPanel', () => ({ AgentChatPanel: () => createElement('textarea', { 'aria-label': 'Chat draft', defaultValue: '' }) }));
vi.mock('../src/renderer/src/editor/TimelineEditorLeftDock', () => ({ TimelineEditorLeftDock: () => null }));
vi.mock('../src/renderer/src/editor/ExportPanel', () => ({ ExportPanel: () => null }));
vi.mock('../src/renderer/src/LlmProviderContext', () => ({ useLlmModel: () => ({ credentialStatus: {}, accountRevision: 0 }) }));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({ useChatGptAuth: () => ({ isConnected: false }) }));
const tabsPath = '../src/renderer/src/EditVersionTabs';
const { EditVersionTabs } = await import(tabsPath);
const shellPath = '../src/renderer/src/AppShell';
const { AppShell } = await import(shellPath);
const i18nPath = '../src/renderer/src/i18n';
const { setLanguage } = await import(i18nPath) as { setLanguage: (language: 'ko' | 'en') => void };
// These assertions use the Korean labels; the app itself defaults to English.
setLanguage('ko');

it('keeps the natural chat draft mounted but hides chat and its toggle in detail modes', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const props = { activePage: { id: 'edit', chromeLabel: 'Editor' }, hasActiveProject: true, onPageChange: vi.fn(), activeProjectContext: null } as any;
  try {
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    const draft = host.querySelector('textarea')!; draft.value = 'Keep my cut request';
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: false }, 'Workspace')));
    expect(draft.closest('[hidden]')).not.toBeNull();
    expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Assistant')).toBe(false);
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('textarea')).toBe(draft);
    expect(draft.value).toBe('Keep my cut request');
    expect(draft.closest('[hidden]')).toBeNull();
    approval.pending = { toolCallId: 'awaiting-edit' };
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('inert')).toBe(true);
    approval.pending = null;
    await act(async () => root.render(createElement(AppShell, { ...props, inlineAgentChat: true }, 'Workspace')));
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('inert')).toBe(false);
  } finally { approval.pending = null; act(() => root.unmount()); host.remove(); }
});

it('keeps the brand menu in the title bar and settings in the sidebar footer while the native overlay owns caption buttons', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onPageChange = vi.fn();
  try {
    await act(async () => root.render(createElement(AppShell, {
      activePage: { id: 'edit', chromeLabel: 'Editor' } as any, hasActiveProject: true,
      onPageChange, activeProjectContext: null, children: 'Workspace'
    })));
    const chrome = host.querySelector('.desktop-shell__chrome-content')!;
    expect(chrome.getAttribute('data-has-tabs')).toBe('false');
    expect(chrome.querySelector(':scope > .desktop-shell__drag-space')).not.toBeNull();
    const leading = chrome.querySelector('.desktop-shell__chrome-leading')!;
    expect(leading.children[0]?.className).toBe('application-menu');
    expect(leading.children[1]?.getAttribute('aria-controls')).toBe('desktop-sidebar');
    expect(leading.querySelector('#application-menu-trigger')?.textContent).toBe('OpenScene');
    const menu = chrome.querySelector<HTMLButtonElement>('#application-menu-trigger')!;
    expect(chrome.querySelector('[role="menu"]')).toBeNull();
    await act(async () => menu.click());
    expect(chrome.querySelector('[role="menu"] [aria-label="파일"]')).not.toBeNull();
    await act(async () => chrome.querySelector<HTMLButtonElement>('[aria-label="파일"]')!.click());
    expect(chrome.querySelector('[role="menu"][aria-label="파일"] [aria-label="타임라인 저장"]')).not.toBeNull();
    await act(async () => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(chrome.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(menu);
    expect(chrome.querySelector('.desktop-window-controls')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('.desktop-sidebar__footer [aria-label="설정"]')!.click());
    expect(onPageChange).toHaveBeenCalledWith('settings');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it('keeps project actions left, resource tools right and settings at the sidebar bottom', async () => {
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(AppShell, {
      activePage: { id: 'edit', chromeLabel: 'Editor' } as any, hasActiveProject: true,
      onPageChange: vi.fn(), activeProjectContext: null, children: 'Editor', exportEditor: { project: null, isBusy: false } as any,
      editorTabs: createElement(EditVersionTabs, { versions: [{ id: 'one', label: 'Video 1' }, { id: 'two', label: 'Video 2' }], activeId: 'one', closedIds: [], busy: false, onSelect: vi.fn(), onClose: vi.fn(), onCreate: vi.fn() })
    })));
    expect(host.querySelector('.desktop-shell__chrome-leading .desktop-shell__settings')).toBeNull();
    expect(host.querySelector('.desktop-shell__chrome-trailing .desktop-shell__settings')).toBeNull();
    expect(host.querySelector('.desktop-sidebar__footer .desktop-shell__settings')).not.toBeNull();
    // The tools stand inside their own panel with their names. See compactInspectorSidebar.test.ts.
    expect(host.querySelector('.desktop-shell__chrome-trailing [role=tab]')).toBeNull();
    expect(host.querySelector('.desktop-shell__chrome-trailing [aria-controls="desktop-resource-sidebar"]')).not.toBeNull();
    if (process.env.OPENSCENE_THEME_SNAPSHOTS) {
      const styles = ['src/renderer/src/desktopNavigation.css', 'src/renderer/src/styles.css', 'src/renderer/styles/ui-tokens.css', 'src/renderer/styles/ui-primitives.css'];
      writeFileSync('/tmp/openscene-real-shell.html', `<!doctype html><html><head>${styles.map(path => `<link rel="stylesheet" href="file://${process.cwd()}/${path}">`).join('')}</head><body>${host.innerHTML.replace(/src="[^"]*icon-128[^"]*"/, `src="data:image/png;base64,${readFileSync('resources/icon-128.png').toString('base64')}"`)}</body></html>`);
    }
    expect(host.querySelector('.desktop-shell__chrome-leading [aria-controls="desktop-sidebar"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-controls="desktop-sidebar"]')!.click());
    expect(host.querySelector('.desktop-shell')?.getAttribute('data-sidebar-open')).toBe('false');
    expect(host.querySelector('#desktop-sidebar')?.hasAttribute('hidden')).toBe(true);
  } finally { await act(async () => root.unmount()); host.remove(); }
});

it('shows undo, redo, save state and a labelled export for an open project', async () => {
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const editor = {
    project: { id: 'p', assets: [] }, isBusy: false, isSavingTimeline: false, canUndoTimeline: true, canRedoTimeline: false,
    undoTimeline: vi.fn(), redoTimeline: vi.fn(), saveTimeline: vi.fn(async () => true)
  };
  const render = (hasUnsavedTimeline: boolean, inlineAgentChat = false, override = {}) => act(async () => root.render(createElement(AppShell, {
    activePage: { id: 'edit', chromeLabel: 'Editor' } as any, hasActiveProject: true, onPageChange: vi.fn(), activeProjectContext: null,
    children: 'Workspace', exportEditor: { ...editor, ...override } as any, hasUnsavedTimeline, inlineAgentChat
  })));
  const undo = () => host.querySelector<HTMLButtonElement>('.desktop-shell__chrome-leading [aria-label="실행 취소"]')!;
  const save = () => host.querySelector<HTMLButtonElement>('.desktop-sidebar__save')!;
  try {
    await render(true);
    expect(undo().disabled).toBe(false);
    expect(host.querySelector<HTMLButtonElement>('.desktop-shell__chrome-leading [aria-label="다시 실행"]')!.disabled).toBe(true);
    await act(async () => undo().click());
    expect(editor.undoTimeline).toHaveBeenCalledOnce();
    expect(save().textContent).toBe('저장');
    await act(async () => save().click());
    expect(editor.saveTimeline).toHaveBeenCalledOnce();
    expect(host.querySelector('.desktop-sidebar__footer [aria-label="영상 내보내기"]')?.textContent).toBe('내보내기');
    await render(false, true);
    expect(undo()).not.toBeNull(); // Chat edits can be undone without leaving Chat.
    expect(save().textContent).toBe('저장됨');
    expect(save().disabled).toBe(true);
    await render(true, false, { isSavingTimeline: true });
    expect(save().textContent).toBe('저장 중…');
    expect(save().disabled).toBe(true);
    approval.pending = { toolCallId: 'awaiting-edit' };
    await render(true);
    expect(undo().disabled).toBe(true);
  } finally { approval.pending = null; act(() => root.unmount()); host.remove(); }
});
