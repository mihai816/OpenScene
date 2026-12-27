// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EditorToolRail } from '../src/renderer/src/editor/workbench/EditorToolRail';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = ''; });

describe('tool tabs of the right panel', () => {
  it('shows every tool by name, with nothing behind a menu', () => {
    const chosen = vi.fn(), host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
    act(() => root!.render(createElement(EditorToolRail, { activeTabId: 'media', onActiveTabChange: chosen, includeProject: false, includeProperties: true })));
    const tabs = [...host.querySelectorAll<HTMLElement>('[role=tab]')];
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['Files', 'Audio', 'Subtitles', 'Effects', 'Properties']);
    expect(host.querySelectorAll('[aria-haspopup]')).toHaveLength(0);
    act(() => tabs[4]!.click());
    expect(chosen).toHaveBeenCalledWith('properties');
  });
});
