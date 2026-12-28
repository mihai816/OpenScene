// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ExportFolderRow } from '../src/renderer/src/ExportFolderRow';
import { setLanguage } from '../src/renderer/src/i18n';

let host: HTMLElement, root: Root;
const api = { getExportFolder: vi.fn(), chooseExportFolder: vi.fn(), resetExportFolder: vi.fn() };
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent === name);
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setLanguage('en');
  Object.assign(window, { videoTool: api });
  api.getExportFolder.mockResolvedValue({ ok: true, value: { name: null } });
  api.chooseExportFolder.mockResolvedValue({ ok: true, value: { name: 'My videos' } });
  api.resetExportFolder.mockResolvedValue({ ok: true, value: { name: null } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(createElement(Fragment, null, createElement(ExportFolderRow), createElement(ExportFolderRow))));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('shows the project folder first, then the chosen one in every place, and goes back', async () => {
  expect(host.textContent).toContain('Save to: the project folder');
  expect(button('Use project folder')).toBeUndefined();
  await act(async () => button('Choose folder…')!.click());
  expect(host.textContent!.match(/Save to: My videos/gu)).toHaveLength(2);
  await act(async () => button('Use project folder')!.click());
  expect(host.textContent!.match(/Save to: the project folder/gu)).toHaveLength(2);
});

it('says why a folder was refused', async () => {
  api.chooseExportFolder.mockResolvedValue({ ok: false, error: { code: 'UNKNOWN_ERROR', message: 'OpenScene cannot save files in this folder. Choose another one.' } });
  await act(async () => button('Choose folder…')!.click());
  expect(host.querySelector('[role=alert]')!.textContent).toContain('cannot save files');
});
