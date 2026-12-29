// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { FRESH_CHOICE, planPeople, type PeopleApplyInput, type PeopleMemory, type PeopleScan } from '../src/features/people/shared/peopleRemoval';
import type { TimelineEditorController } from '../src/renderer/src/editor/useTimelineEditor';
import { setLanguage } from '../src/renderer/src/i18n';
import { PeopleStudio } from '../src/features/people/renderer/PeopleStudio';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let cleanup = async (): Promise<void> => {}, number = 0;
afterEach(async () => { await cleanup(); });

const video = (id: string) => ({ id, kind: 'video', displayName: `${id}.mp4`, metadata: { durationMs: 20_000, width: 1920, height: 1080 } });
async function mount(assets: readonly unknown[], known: PeopleMemory | null = null) {
  setLanguage('en');
  // Choices are remembered for each project, so every test has its own.
  const projectId = `gym-${number += 1}`, job = { id: 'scan-job', projectId, stage: 'looking' as const };
  const applied = (cuts: ReadonlyMap<string, unknown>) => ({ projectId, assets: (editor.project!.assets as { id: string }[]).map(asset => ({ ...asset, leftOut: cuts.get(asset.id) })), cutMs: 1_000, keptMs: 39_000 });
  const api = {
    peopleMemory: vi.fn().mockResolvedValue({ ok: true, value: known }), peopleScan: vi.fn().mockResolvedValue({ ok: true, value: { ...job, state: 'running', percent: 10 } }), peopleCancel: vi.fn(),
    peopleGet: vi.fn().mockResolvedValue({ ok: true, value: { ...job, state: 'done', memory: { scan, choice: FRESH_CHOICE } } }),
    peopleApply: vi.fn(async ({ choice }: PeopleApplyInput) => ({ ok: true, value: applied(new Map(planPeople(scan, choice).filter(clip => clip.cuts.length).map(clip => [clip.assetId, clip.cuts]))) })),
    peopleClear: vi.fn(async () => ({ ok: true, value: applied(new Map()) }))
  };
  Object.assign(window, { videoTool: api });
  const importAssets = vi.fn().mockResolvedValue([]), onMakeReel = vi.fn();
  const mergeAssetsIntoProject = vi.fn((_id: string, next: unknown) => { editor = { ...editor, project: { id: projectId, assets: next } } as unknown as TimelineEditorController; draw(); });
  let editor = { project: { id: projectId, assets }, isBusy: false, hasUnsavedTimeline: false, metadataProbeFailuresByAssetId: {}, importAssets, mergeAssetsIntoProject } as unknown as TimelineEditorController;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host), draw = () => root.render(createElement(PeopleStudio, { editor, onMakeReel }));
  cleanup = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => draw());
  const button = (name: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent ?? '').startsWith(name))!;
  const press = (name: string) => act(async () => button(name).click());
  const lengths = () => [...host.querySelectorAll('.people-video__head small')].map(item => item.textContent);
  return { projectId, host, button, press, lengths, api, importAssets, onMakeReel };
}
const picture = 'data:image/jpeg;base64,AA==';
const scan: PeopleScan = { id: 'scan', notes: [], clips: [{ assetId: 'a', name: 'a.mp4', durationMs: 20_000 }, { assetId: 'b', name: 'b.mp4', durationMs: 20_000 }], people: [
  { id: 'person-1', pictures: [picture], looks: [{ clip: 0, picture }, { clip: 1, picture }], stretches: [{ clip: 0, startMs: 8_000, endMs: 9_000, size: 0.2, sure: true }, { clip: 1, startMs: 9_000, endMs: 10_000, size: 0.02, sure: true }], stays: [{ clip: 0, startMs: 8_000, endMs: 12_000, size: 0.9 }] },
  { id: 'person-2', pictures: [], looks: [], stretches: [{ clip: 1, startMs: 0, endMs: 20_000, size: 0.2, sure: true }], stays: [] }] };

it('asks for videos first and takes dropped files', async () => {
  const { host, button, importAssets } = await mount([]);
  expect(button('Find people').disabled).toBe(true);
  expect(host.textContent).toContain('Add your videos first.');
  const file = new File(['x'], 'set.mp4', { type: 'video/mp4' }), drop = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(drop, { dataTransfer: { files: [file], types: ['Files'] } });
  await act(async () => { host.querySelector('.reel-drop')!.dispatchEvent(drop); });
  expect(importAssets).toHaveBeenCalledWith(undefined, { files: [file] });
});

it('lets every video have its own choice, marks it, and goes on to a reel', async () => {
  const { projectId, host, button, press, lengths, api, onMakeReel } = await mount([video('a'), video('b')]);
  await press('Find people');
  expect(button('Leave these parts out').disabled).toBe(true);
  expect([...host.querySelectorAll('.people-video')].map(item => item.querySelectorAll('.person-card').length)).toEqual([1, 2]);
  await press('Remove Person 1 from a.mp4');
  expect(button('Keep Person 1 in a.mp4').getAttribute('aria-pressed')).toBe('true');
  // In the other video the same person stays until they are chosen there.
  expect(button('Remove Person 1 from b.mp4').getAttribute('aria-pressed')).toBe('false');
  expect(lengths()).toEqual(['00:14.0 of 00:20.0 stays', 'Stays as it is']);
  await press('Only while their face shows');
  expect(lengths()[0]).toBe('00:18.2 of 00:20.0 stays');
  await press('Their whole time in the picture');
  await press('Remove Person 2 from b.mp4');
  expect(lengths()[1]).toBe('All of it goes');
  await press('Leave these parts out');
  expect(api.peopleApply).toHaveBeenCalledWith({ projectId, scanId: 'scan', unsearched: [], choice: { ...FRESH_CHOICE, clips: [{ assetId: 'a', people: ['person-1'] }, { assetId: 'b', people: ['person-2'] }] } });
  expect(host.textContent).toContain('00:14.0 of 00:40.0 is used.');
  expect(button('In use').disabled).toBe(true);
  await press('Keep Person 2 in b.mp4');
  expect(button('Use this choice instead').disabled).toBe(false);
  await press('Make a reel');
  expect(onMakeReel).toHaveBeenCalledWith(projectId);
  await press('Use everything again');
  expect(host.textContent).toContain('Everything is used again.');
  expect(button('Use everything again')).toBeUndefined();
});

it('makes a video with only the people who are chosen', async () => {
  const { host, button, press, lengths, api } = await mount([video('a'), video('b')]);
  await press('Find people');
  await press('Only these people');
  expect(lengths()).toEqual(['Stays as it is', 'Stays as it is']);
  await press('Make the video with Person 1');
  expect(button('Make the video without Person 1').textContent).toContain('In the video');
  expect(lengths()).toEqual(['00:04.4 of 00:20.0 stays', 'Not used']);
  // With somebody else beside them is a setting, and then nothing is left to say about the others.
  expect(host.textContent).toContain('When does somebody else count?');
  await act(async () => host.querySelector<HTMLInputElement>('.people-check input')!.click());
  expect(host.textContent).not.toContain('When does somebody else count?');
  await press('Leave these parts out');
  expect(api.peopleApply.mock.calls[0]![0].choice).toMatchObject({ mode: 'only', people: ['person-1'], withOthers: true });
});

it('can still take somebody out everywhere, and says when a setting leaves nothing out', async () => {
  const { host, button, press, lengths } = await mount([video('a'), video('b')]);
  await press('Find people');
  await press('Remove Person 1 from all videos');
  expect(host.textContent).toContain('00:07.8 of 00:40.0 is left out');
  await press('Keep them in the background');
  expect(host.textContent).toContain('00:06.0 of 00:40.0 is left out');
  expect(lengths()[1]).toBe('Nothing to leave out with these settings');
  await press('Keep Person 1 in a.mp4');
  expect(button('Remove Person 1 from all videos').getAttribute('aria-pressed')).toBe('false');
  await press('Keep Person 1 in b.mp4');
  expect(button('Leave these parts out').disabled).toBe(true);
});

it('brings back what was found before, and names files that came later', async () => {
  const marked = { ...video('a'), leftOut: [{ startMs: 7_000, endMs: 13_000 }] }, choice = { ...FRESH_CHOICE, clips: [{ assetId: 'a', people: ['person-1'] }] };
  const { host, button, press, api } = await mount([marked, video('c')], { scan, choice });
  expect(api.peopleScan).not.toHaveBeenCalled();
  expect(button('Keep Person 1 in a.mp4').getAttribute('aria-pressed')).toBe('true');
  expect(button('In use')).toBeDefined();
  // b.mp4 is no longer in the project.
  expect(host.querySelectorAll('.people-video')).toHaveLength(1);
  expect(host.querySelector('.people-warning')!.textContent).toContain('c.mp4');
  await press('Only while their face shows');
  await press('Use this choice instead');
  expect(api.peopleApply.mock.calls[0]![0].unsearched).toEqual(['c']);
});
