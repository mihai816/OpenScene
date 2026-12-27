// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { EditVersionTabs } from '../src/renderer/src/EditVersionTabs';

it('keeps the original, the newest versions and the open one as tabs, and brings the open one into view', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const seen: string[] = [], scroll = vi.fn(function (this: Element) { seen.push(this.textContent ?? ''); });
  Element.prototype.scrollIntoView = scroll as unknown as typeof Element.prototype.scrollIntoView;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const versions = Array.from({ length: 30 }, (_, index) => ({ id: `v${index + 1}`, label: `Reel ${index + 1}` }));
  const render = (activeId: string, closedIds: readonly string[] = [], count = 30) => act(async () => root.render(createElement(EditVersionTabs, { versions: versions.slice(0, count), activeId, closedIds, busy: false, onSelect: vi.fn(), onClose: vi.fn(), onCreate: vi.fn() })));
  const tabs = () => [...host.querySelectorAll('.edit-version-tabs__label')].map(tab => tab.textContent!.replace(/\D/gu, ''));
  try {
    await render('v12');
    expect(tabs()).toEqual(['1', '12', '23', '24', '25', '26', '27', '28', '29', '30']);
    expect(seen.at(-1)).toContain('12');
    // A closed tab makes room for the next older one.
    await render('v30', ['v29']);
    expect(tabs()).toEqual(['1', '22', '23', '24', '25', '26', '27', '28', '30']);
    expect(seen.at(-1)).toContain('30');
    // With a few versions nothing changes.
    await render('v2', [], 4);
    expect(tabs()).toEqual(['1', '2', '3', '4']);
    expect(host.querySelectorAll('.edit-version-tabs__actions button')).toHaveLength(1);
  } finally { await act(async () => root.unmount()); host.remove(); }
});
