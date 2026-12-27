// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { NumberedName } from '../src/renderer/src/NumberedName';

it('keeps the number apart from the words that may be cut off, and the text unchanged', () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div'), root = createRoot(host), show = (name: string) => { act(() => root.render(createElement(NumberedName, { name }))); return host; };
  expect(show('Which one are you? 34').textContent).toBe('Which one are you? 34');
  expect(host.querySelector('.numbered-name__number')?.textContent).toBe(' 34');
  expect(host.querySelector('.numbered-name__words')?.textContent).toBe('Which one are you?');
  for (const name of ['My trip', '2026', 'Set2']) { expect(show(name).textContent).toBe(name); expect(host.querySelector('.numbered-name__number')).toBeNull(); }
  act(() => root.unmount());
});
