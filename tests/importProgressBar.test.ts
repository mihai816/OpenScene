// @vitest-environment jsdom
import { act, createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AssetImportProgress } from '../src/shared/assetImportProgress';

const GB = 1_024 ** 3;
const at = (filesDone: number, gigabytes: number): AssetImportProgress => ({ projectId: 'p', filesDone, filesTotal: 50, bytesDone: gigabytes * GB, bytesTotal: 25 * GB });
let root: Root, node: HTMLDivElement, Bar: ComponentType<{ progress: AssetImportProgress | null }>, now = 1_000;
const show = (progress: AssetImportProgress | null): void => act(() => root.render(createElement(Bar, { progress })));
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const path = '../src/renderer/src/editor/ImportProgress';
  Bar = (await import(path) as { ImportProgress: typeof Bar }).ImportProgress;
  now = 1_000; vi.spyOn(performance, 'now').mockImplementation(() => now);
  node = document.createElement('div'); root = createRoot(node);
});
afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); });

it('shows which file, how much and how long, and goes away at the end', () => {
  show(null); expect(node.textContent).toBe('');
  show(at(0, 0));
  expect(node.textContent).toBe('Adding file 1 of 50…0% · 0.0 of 25.0 GB');
  now += 30_000; show(at(12, 6.25));
  expect(node.textContent).toBe('Adding file 13 of 50…25% · 6.3 of 25.0 GB · about 2 min left');
  expect(node.querySelector('progress')!.value).toBe(25);
  now += 75_000; show(at(49, 24));
  expect(node.textContent).toContain('less than a minute left');
  show(null); expect(node.textContent).toBe('');
});
it('names a single file without counting', () => {
  show({ projectId: 'p', filesDone: 0, filesTotal: 1, bytesDone: 1_024 ** 2, bytesTotal: 4 * 1_024 ** 2 });
  expect(node.textContent).toBe('Adding your file…25% · 1 of 4 MB');
});
