// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { PeopleJob, PeopleScan } from '../src/shared/peopleRemoval';
import type { TimelineEditorController } from '../src/renderer/src/editor/useTimelineEditor';
import { setLanguage } from '../src/renderer/src/i18n';
import { PeopleStudio } from '../src/renderer/src/PeopleStudio';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {}, number = 0;
afterEach(async () => { await cleanup(); });

const video = (id: string) => ({ id, kind: 'video', displayName: `${id}.mp4`, metadata: { durationMs: 20_000, width: 1920, height: 1080 } });
async function mount(assets: readonly unknown[]) {
  setLanguage('en');
  // Choices are remembered for each project, so every test has its own.
  const projectId = `gym-${number += 1}`, picture = 'data:image/jpeg;base64,AA==';
  const scan: PeopleScan = { id: 'scan', projectId, notes: [], clips: [{ assetId: 'a', name: 'a.mp4', durationMs: 20_000 }, { assetId: 'b', name: 'b.mp4', durationMs: 20_000 }], people: [
    { id: 'person-1', pictures: [picture], looks: [{ clip: 0, picture }, { clip: 1, picture }], stretches: [{ clip: 0, startMs: 5_000, endMs: 7_000, size: 0.2, sure: true }, { clip: 1, startMs: 9_000, endMs: 10_000, size: 0.02, sure: true }] },
    { id: 'person-2', pictures: [], looks: [], stretches: [{ clip: 1, startMs: 0, endMs: 20_000, size: 0.2, sure: true }] }] };
  const done: Record<string, PeopleJob> = { scan: { id: 'scan-job', projectId, kind: 'scan', state: 'done', stage: 'grouping', scan }, remove: { id: 'remove-job', projectId, kind: 'remove', state: 'done', stage: 'saving', result: { projectId: 'clean', name: 'People removed', clips: 4, cutMs: 2_700, keptMs: 37_300, leftOut: [] } } };
  const running = (kind: 'scan' | 'remove') => vi.fn().mockResolvedValue({ ok: true, value: { id: `${kind}-job`, projectId, kind, state: 'running', stage: 'looking', percent: 10 } });
  const api = { peopleScan: running('scan'), peopleRemove: running('remove'), peopleCancel: vi.fn(), peopleGet: vi.fn(async (id: string) => ({ ok: true, value: done[id.split('-')[0]!] })) };
  Object.assign(window, { videoTool: api });
  const importAssets = vi.fn().mockResolvedValue([]), onOpenResult = vi.fn(), onMakeReel = vi.fn();
  const editor = { project: { id: projectId, assets }, isBusy: false, hasUnsavedTimeline: false, metadataProbeFailuresByAssetId: {}, importAssets, refreshProjects: vi.fn() } as unknown as TimelineEditorController;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => root.render(createElement(PeopleStudio, { editor, onOpenResult, onMakeReel })));
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent ?? '').startsWith(name))!;
  const press = (name: string) => act(async () => button(name).click());
  return { host, button, press, api, importAssets, onMakeReel };
}

it('asks for videos first and takes dropped files', async () => {
  const { host, button, importAssets } = await mount([]);
  expect(button('Find people').disabled).toBe(true);
  expect(host.textContent).toContain('Add your videos first.');
  const file = new File(['x'], 'set.mp4', { type: 'video/mp4' }), drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(drop, { dataTransfer: { files: [file], types: ['Files'] } });
  await act(async () => { host.querySelector('.reel-drop')!.dispatchEvent(drop); });
  expect(importAssets).toHaveBeenCalledWith(undefined, { files: [file] });
});

it('lets every video have its own choice, and goes on to a reel', async () => {
  const { host, button, press, api, onMakeReel } = await mount([video('a'), video('b')]);
  await press('Find people');
  expect(button('Cut them out').disabled).toBe(true);
  expect([...host.querySelectorAll('.people-video')].map(item => item.querySelectorAll('.person-card').length)).toEqual([1, 2]);
  await press('Remove Person 1 from a.mp4');
  expect(button('Keep Person 1 in a.mp4').getAttribute('aria-pressed')).toBe('true');
  // In the other video the same person stays until they are chosen there.
  expect(button('Remove Person 1 from b.mp4').getAttribute('aria-pressed')).toBe('false');
  expect([...host.querySelectorAll('.people-video__head small')].map(item => item.textContent)).toEqual(['00:17.3 of 00:20.0 stays', 'Stays as it is']);
  await press('Remove Person 2 from b.mp4');
  expect(host.querySelectorAll('.people-video__head small')[1]!.textContent).toBe('All of it goes');
  await press('Cut them out');
  expect(api.peopleRemove).toHaveBeenCalledWith({ scanId: 'scan', choice: { clips: [{ assetId: 'a', people: ['person-1'] }, { assetId: 'b', people: ['person-2'] }], background: true, doubtful: true } });
  await press('Make a reel from it');
  expect(onMakeReel).toHaveBeenCalledWith('clean');
});

it('can still take somebody out everywhere, and says when a setting leaves nothing to cut', async () => {
  const { host, button, press } = await mount([video('a'), video('b')]);
  await press('Find people');
  await press('Remove Person 1 from all videos');
  expect(host.textContent).toContain('00:04.4 of 00:40.0 goes');
  await press('Keep background faces');
  expect(host.textContent).toContain('00:02.7 of 00:40.0 goes');
  expect(host.querySelectorAll('.people-video__head small')[1]!.textContent).toBe('Nothing to cut with these settings');
  await press('Keep Person 1 in a.mp4');
  expect(button('Remove Person 1 from all videos').getAttribute('aria-pressed')).toBe('false');
  await press('Keep Person 1 in b.mp4');
  expect(button('Cut them out').disabled).toBe(true);
});

it('asks for a new search when the files are no longer the ones that were looked at', async () => {
  const { host, press } = await mount([video('a'), video('c')]);
  await press('Find people');
  expect(host.textContent).toContain('Find the people again.');
  expect(host.querySelector('.people-video')).toBeNull();
});
