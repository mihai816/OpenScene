// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
const sessions = vi.hoisted(() => ({
  startNewSession: vi.fn(),
  switchSession: vi.fn(async () => {}),
  sessions: [{ conversationId: 'session-a', title: 'First cut', updatedAt: '', isActive: true }]
}));
vi.mock('../src/renderer/src/AgentChatContext', () => ({
  useAgentChat: () => ({ ...sessions, isBusy: false, pendingApproval: null })
}));
const sidebarPath = '../src/renderer/src/ProjectSidebar';
const { ProjectSidebar } = await import(sidebarPath);
const i18nPath = '../src/renderer/src/i18n';
// A closing menu or dialog returns focus in a timer; real pointer input always arrives after it.
const settleFocus = (): Promise<void> => act(async () => { await new Promise(done => setTimeout(done, 5)); });
const { setLanguage } = await import(i18nPath) as { setLanguage: (language: 'ko' | 'en') => void };
// These assertions use the Korean labels; the app itself defaults to English.
setLanguage('ko');
const bridge = { getEditPicture: vi.fn(async () => ({ ok: true, value: { dataUrl: null } })) };
Object.assign(window, { videoTool: bridge });
it('lists edits newest first without nesting, says what each was made from, and keeps one folder per AutoClip run', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const open = vi.fn();
  setLanguage('en');
  try {
    await act(async () => root.render(createElement(ProjectSidebar, {
      projects: [
        { id: 'root', name: 'Project' },
        { id: 'third', name: 'Made from a child', durationMs: 28_400, clipCount: 19, editVersion: { rootProjectId: 'root', parentProjectId: 'second', number: 3 } },
        { id: 'second', name: 'First Child', durationMs: 0, clipCount: 0, exportedAt: '2026-12-28T10:00:00.000Z', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } },
        { id: 'short-a', name: 'Short A', editVersion: { rootProjectId: 'root', parentProjectId: 'second', number: 4, kind: 'shorts', autoClipRunId: 'run-a' } },
        { id: 'short-b', name: 'Short B', editVersion: { rootProjectId: 'root', parentProjectId: 'gone', number: 5, kind: 'shorts', autoClipRunId: 'run-a' } }
      ], activeProjectId: 'third', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(),
      onOpenChat: vi.fn(), onOpenVideoChat: open, onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: vi.fn()
    })));
    expect(host.querySelectorAll('.desktop-project-row__select')).toHaveLength(1);
    const rows = [...host.querySelectorAll<HTMLButtonElement>('[data-chat-tab]')];
    expect(rows.map(row => row.title)).toEqual(['Short B', 'Short A', 'Made from a child', 'First Child', 'Edit 1']);
    expect(rows[2]!.textContent).toBe('Made from a child0:28 · 19 clipsfrom First Child');
    expect(rows[3]!.textContent).toBe('First ChildEmptyExportedfrom the original');
    expect(rows[0]!.textContent).toBe('Short B');
    expect(rows[2]!.closest('ul')).toBe(rows[4]!.closest('ul'));
    const groups = host.querySelectorAll('.desktop-project-autoclip');
    expect(groups).toHaveLength(1);
    expect(groups[0]!.querySelectorAll('[data-chat-tab]')).toHaveLength(2);
    await act(async () => rows[1]!.click());
    expect(open).toHaveBeenLastCalledWith(expect.objectContaining({ projectId: 'short-a' }));
  } finally { setLanguage('ko'); act(() => root.unmount()); host.remove(); }
});

it('stars an edit, keeps it on top, and cleans up only what was ticked in the list', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const star = vi.fn(async () => true), removeEdits = vi.fn(async () => true);
  const edit = (number: number, over: object = {}) => ({ id: `e${number}`, name: `Edit ${number}`, editVersion: { rootProjectId: 'root', parentProjectId: 'root', number }, ...over });
  const render = (projects: readonly object[]) => act(async () => root.render(createElement(ProjectSidebar, {
    projects: [{ id: 'root', name: 'Project' }, ...projects], activeProjectId: 'e5', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(), onOpenChat: vi.fn(),
    onOpenVideoChat: vi.fn(), onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: vi.fn(), onRemoveEdits: removeEdits, onGroupEdits: vi.fn(), onStarEdit: star
  })));
  const cleanUp = async (): Promise<Element> => {
    await settleFocus();
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Clean up…')!.click());
    return document.querySelector('[role="dialog"]')!;
  };
  const ticked = (dialog: Element) => [...dialog.querySelectorAll('fieldset label')].filter(label => label.querySelector('input')!.checked).map(label => label.querySelector('span')!.textContent);
  const button = (dialog: Element) => dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  setLanguage('en');
  try {
    await render([edit(2), edit(3), edit(4), edit(5)]);
    // The original has its own place, so it has no star.
    expect(host.querySelectorAll('.edit-card__star')).toHaveLength(4);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Star Edit 2"]')!.click());
    expect(star).toHaveBeenCalledWith('e2', true);
    // Nothing is starred yet, so nothing is picked for deletion.
    let dialog = await cleanUp();
    expect(ticked(dialog)).toEqual([]);
    expect(button(dialog).disabled).toBe(true);
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));

    await render([edit(2, { starred: true }), edit(3), edit(4, { exportedAt: '2026-12-28T10:00:00.000Z' }), edit(5), edit(6)]);
    expect([...host.querySelectorAll<HTMLElement>('[data-chat-tab]')].map(row => row.title)).toEqual(['Edit 2', 'Edit 6', 'Edit 5', 'Edit 4', 'Edit 3', 'Edit 1']);
    dialog = await cleanUp();
    expect(ticked(dialog)).toEqual(['Edit 6', 'Edit 3']);
    expect([...dialog.querySelectorAll('small')].map(note => note.textContent)).toEqual(['Starred', '', 'Open now', 'Exported', '']);
    expect(button(dialog).textContent).toBe('Delete 2 edits');
    await act(async () => dialog.querySelectorAll<HTMLInputElement>('input')[1]!.click());
    expect(button(dialog).textContent).toBe('Delete 1 edit');
    expect(removeEdits).not.toHaveBeenCalled();
    await act(async () => button(dialog).click());
    expect(removeEdits).toHaveBeenCalledWith('root', ['e3']);

    star.mockResolvedValue(false);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Star Edit 2"]')!.click());
    expect(star).toHaveBeenLastCalledWith('e2', false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('The star could not be saved');
    await settleFocus();
  } finally { setLanguage('ko'); act(() => root.unmount()); host.remove(); }
});

it('offers one create/open action and confirms external removal without claiming to delete files', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const openChat = vi.fn();
  const openFolder = vi.fn();
  const remove = vi.fn(async () => false);
  try {
    await act(async () => root.render(createElement(ProjectSidebar, { projects: [{ id: 'a', name: 'Fixture', storage: 'external' }], activeProjectId: 'a', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: openFolder, onOpenChat: openChat, onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: remove })));
    expect(host.querySelectorAll('[aria-label="새 프로젝트"]')).toHaveLength(1);
    expect(host.querySelectorAll('.desktop-projects__actions button')).toHaveLength(1);
    await act(async () => host.querySelector('.desktop-projects__actions button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('input')).not.toBeNull();
    expect(dialog.querySelector('button[type="submit"]')?.textContent).toBe('폴더 선택');
    await act(async () => [...dialog.querySelectorAll('button')].find(button => button.textContent === '프로젝트 폴더 열기')!.click());
    expect(openFolder).toHaveBeenCalledOnce();
    const session = host.querySelector<HTMLButtonElement>('.desktop-project-sessions__session')!;
    expect(session.textContent).toBe('First cut');
    expect(session.getAttribute('aria-current')).toBe('true');
    await act(async () => session.click());
    expect(sessions.switchSession).toHaveBeenCalledWith('session-a');
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="새 채팅 세션"]')!.click());
    expect(sessions.startNewSession).toHaveBeenCalledOnce();
    expect(openChat).toHaveBeenCalledTimes(2);
    const menuTrigger = host.querySelector<HTMLButtonElement>('.desktop-project-row [aria-haspopup="menu"]')!;
    const openMenu = async (): Promise<void> => { await act(async () => { menuTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); }); };
    await openMenu();
    expect(document.querySelector('[role="menu"]')).not.toBeNull();
    expect(host.querySelector('[role="menu"]')).toBeNull(); // Portaled: opening it cannot move the project list.
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(document.querySelector('[role="menu"]')).toBeNull();
    await settleFocus();
    await openMenu();
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === '삭제')!.click());
    expect(document.body.textContent).toContain('폴더와 파일은 보존');
    expect(remove).not.toHaveBeenCalled();
    await act(async () => [...document.querySelectorAll('button')].find(button => button.textContent === '목록에서 제거')!.click());
    expect(remove).toHaveBeenCalledWith('a');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('삭제하지 못했습니다');
    // FocusScope restores focus asynchronously. Await that semantic event,
    // within the existing test deadline, instead of racing a fixed 10 ms sleep.
    let focused!: (event: FocusEvent) => void;
    const restored = new Promise<void>(resolve => {
      focused = event => { if (event.target === menuTrigger) resolve(); };
      document.addEventListener('focusin', focused);
    });
    try {
      await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="프로젝트 작업 닫기"]')!.click());
      await restored;
      expect(document.activeElement).toBe(menuTrigger);
    } finally { document.removeEventListener('focusin', focused); }
  } finally { act(() => root.unmount()); host.remove(); }
});

it('opens the row menu on right-click for a project and for the edit under the pointer', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(ProjectSidebar, {
      projects: [
        { id: 'root', name: 'Project' },
        { id: 'second', name: 'Child', editVersion: { rootProjectId: 'root', parentProjectId: 'root', number: 2 } }
      ], activeProjectId: 'root', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(),
      onOpenChat: vi.fn(), onOpenVideoChat: vi.fn(), onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: vi.fn()
    })));
    const rightClick = async (target: Element): Promise<boolean> => {
      await settleFocus();
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      await act(async () => { target.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    for (const [selector, label] of [
      ['.desktop-project-row__select', 'Project 프로젝트 메뉴'],
      ['[data-chat-tab][title="Child"] span', 'Child 프로젝트 메뉴']
    ] as const) {
      expect(await rightClick(host.querySelector(selector)!)).toBe(true);
      expect(document.querySelectorAll('[role="menu"]')).toHaveLength(1);
      expect(host.querySelector('[aria-haspopup="menu"][aria-expanded="true"]')?.getAttribute('aria-label')).toBe(label);
      await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(document.querySelector('[role="menu"]')).toBeNull();
    }
    // A chat row has no menu, so the event is left alone.
    expect(await rightClick(host.querySelector('.desktop-project-sessions__title')!)).toBe(false);
  } finally { act(() => root.unmount()); host.remove(); }
});

it('groups edits in a named folder, and deletes the whole group only after listing it', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const group = vi.fn(async () => true), removeEdits = vi.fn(async () => true), remove = vi.fn();
  const edit = (id: string, number: number, parentProjectId: string, name?: string) =>
    ({ id, name: `Edit ${number}`, editVersion: { rootProjectId: 'root', parentProjectId, number, ...(name ? { group: name } : {}) } });
  const menu = async (target: Element, label: string): Promise<void> => {
    await settleFocus();
    await act(async () => { target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    await act(async () => {
      const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const item = items.find(candidate => candidate.textContent === label);
      if (!item) throw new Error(`${target.textContent}: no ${label} in ${items.map(candidate => candidate.textContent).join(', ')}`);
      item.click();
    });
  };
  const submit = async (): Promise<void> => act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click());
  setLanguage('en');
  try {
    await act(async () => root.render(createElement(ProjectSidebar, {
      projects: [{ id: 'root', name: 'Project' }, edit('b', 2, 'root', 'Fast'), edit('c', 3, 'b', 'Fast'), edit('d', 4, 'b'), edit('e', 5, 'd', 'Fast')],
      activeProjectId: 'root', busy: false, onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(), onOpenChat: vi.fn(), onOpenVideoChat: vi.fn(),
      onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: remove, onRemoveEdits: removeEdits, onGroupEdits: group
    })));
    const folder = host.querySelector('.desktop-project-folder')!;
    expect(host.querySelectorAll('.desktop-project-folder')).toHaveLength(1);
    // The folder holds its members only; an ungrouped edit made from one stays outside.
    expect([...folder.querySelectorAll('[data-chat-tab]')].map(item => (item as HTMLElement).title)).toEqual(['Edit 5', 'Edit 3', 'Edit 2']);
    await menu(folder.querySelector('summary')!, 'Edit group…');
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')];
    expect(boxes.map(box => box.checked)).toEqual([true, false, true, true]);
    await act(async () => boxes[1]!.click());
    await submit();
    expect(group).toHaveBeenLastCalledWith({ rootProjectId: 'root', name: 'Fast', projectIds: ['e', 'c', 'b', 'd'], previousName: 'Fast' });
    await menu(folder.querySelector('summary')!, 'Ungroup (keep edits)');
    expect(group).toHaveBeenLastCalledWith({ rootProjectId: 'root', name: 'Fast', projectIds: [], previousName: 'Fast' });

    await menu(folder.querySelector('summary')!, 'Delete group and its edits');
    expect([...document.querySelectorAll('[role="dialog"] li')].map(item => item.textContent)).toEqual(['Edit 5', 'Edit 3', 'Edit 2']);
    expect(removeEdits).not.toHaveBeenCalled();
    await submit();
    expect(removeEdits).toHaveBeenLastCalledWith('root', ['e', 'c', 'b']);

    await menu([...host.querySelectorAll('[data-chat-tab]')].find(item => (item as HTMLElement).title === 'Edit 4')!, 'Delete');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Delete edit');
    await submit();
    expect(removeEdits).toHaveBeenLastCalledWith('root', ['d']);
    expect(remove).not.toHaveBeenCalled();
  } finally { setLanguage('ko'); act(() => root.unmount()); host.remove(); }
});

it('deletes a saved chat after confirmation and keeps the dialog open when it fails', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const deleteSession = vi.fn(async () => false), before = sessions.sessions;
  Object.assign(sessions, { deleteSession, sessions: [{ conversationId: 'gibberish', title: 'Nonsense', updatedAt: '', isActive: true, messageCount: 2 }] });
  setLanguage('en');
  try {
    await act(async () => root.render(createElement(ProjectSidebar, { projects: [{ id: 'a', name: 'Fixture' }], activeProjectId: 'a', busy: false,
      onSelect: vi.fn(), onCreate: vi.fn(), onOpen: vi.fn(), onOpenChat: vi.fn(), onRename: vi.fn(), onCloseProject: vi.fn(), onRemove: vi.fn() })));
    await act(async () => { host.querySelector('.desktop-project-sessions__title')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); });
    await act(async () => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
    expect(deleteSession).not.toHaveBeenCalled();
    const confirm = async (): Promise<void> => act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click());
    await confirm();
    expect(deleteSession).toHaveBeenCalledWith('gibberish');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be deleted');
    deleteSession.mockResolvedValue(true);
    await confirm();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  } finally { setLanguage('ko'); Object.assign(sessions, { sessions: before }); act(() => root.unmount()); host.remove(); }
});
