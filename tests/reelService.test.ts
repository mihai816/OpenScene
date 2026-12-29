import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage } from '@langchain/core/messages';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import type { FootageIndex, FootageModel } from '../src/main/footageIndex';
import { ProjectStore } from '../src/main/projectStore';
import { createReelTools } from '../src/features/reels/main/reelAgentTools';
import { ReelService } from '../src/features/reels/main/reelService';
import { clipsInPanelRow, type FootageEvidence } from '../src/features/reels/shared/reelPlan';
import { timelineDurationMs } from '../src/shared/timelineLogic';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

let root: string, projects: ProjectStore, library: AssetLibraryStore, project: LocalProjectSnapshot, saved: string[];
const sizes = [[1920, 1080], [1080, 1920], [1080, 1080]] as const;
const live = () => new AbortController().signal;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openscene-reel-'));
  projects = new ProjectStore(join(root, 'projects'));
  library = new AssetLibraryStore(join(root, 'projects'), projects);
  project = await projects.create({ name: 'Footage' });
  saved = [];
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function importVideos(count: number, durationMs = 20_000): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const path = join(root, `video-${index}.mp4`), file = await open(path, 'w');
    await file.write(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32, index])); await file.close();
    const asset = await library.import({ projectId: project.id, sourcePath: path, displayName: `video-${index}.mp4`, kind: 'video', mimeType: 'video/mp4' });
    await library.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs, width: sizes[index % 3]![0], height: sizes[index % 3]![1] });
    ids.push(asset.id);
  }
  project = (await projects.open(project.id))!;
  return ids;
}
const frames = (assetId: string, durationMs: number): FootageEvidence[] => Array.from({ length: 6 }, (_, index) => {
  const timeMs = Math.floor((index + 0.5) * durationMs / 6);
  return { id: `${assetId}:f${index + 1}`, assetId, kind: 'frame', startMs: timeMs - 10, endMs: timeMs + 10, timeMs, text: `Scene ${index + 1}`, interest: index, activity: 0.1, subject: { x: 0.5, y: 0.5 } };
});
function service(more: Partial<ConstructorParameters<typeof ReelService>[0]> = {}): ReelService {
  return new ReelService({ directory: join(root, 'plans'), projects, openAsset: (projectId, assetId) => library.openPlaybackSource(projectId, assetId), onChildSaved: id => { saved.push(id); },
    measure: async (projectId, assetId) => { const metadata = (await projects.getAsset(projectId, assetId))!.metadata!; return { durationMs: metadata.durationMs!, width: metadata.width!, height: metadata.height!, hasSoundTrack: true }; },
    indexer: { index: async (source): Promise<FootageIndex> => ({ version: 1, assetId: source.assetId, durationMs: source.durationMs, width: source.width, height: source.height, hasSoundTrack: source.hasSoundTrack, evidence: frames(source.assetId, source.durationMs), speech: 'none', coverage: { framesRead: 6, framesDescribed: 6, longestGapMs: 3_000 } }) },
    ...more });
}
const answering = (reply: (moments: { id: string }[]) => unknown): FootageModel => ({ identity: 'm', handle: { invoke: async (messages: readonly { content: unknown }[]) => new AIMessage(JSON.stringify(reply(JSON.parse(String(messages[1]!.content)).moments))) } }) as unknown as FootageModel;
const sensible = answering(moments => ({ choices: [{ id: moments[1]!.id, reason: 'The best bit' }] }));
async function planned(input: Partial<Parameters<ReelService['plan']>[0]> = {}, model = sensible, reels = service()) {
  const result = await reels.plan({ projectId: project.id, request: 'Make a reel', ...input }, model, live());
  if (!result.success) throw new Error(result.error);
  return result;
}
const versions = async () => (await projects.list()).filter(item => item.editVersion);

describe('one request to one draft', () => {
  it('plans without saving, then saves exactly one editable version and leaves the original alone', async () => {
    await importVideos(3);
    const plan = await planned();
    expect(await versions()).toEqual([]);
    expect(await projects.open(project.id)).toEqual(project);
    const result = await service().create({ projectId: project.id, planId: plan.planId }, live());
    expect(result).toMatchObject({ success: true, parentProjectId: project.id, durationMs: 15_000 });
    const child = (await projects.open((await versions())[0]!.id))!;
    expect(timelineDurationMs(child.timeline)).toBe(15_000);
    expect([1, 2, 3].map(row => clipsInPanelRow(child.timeline, row).length)).toEqual([1, 3, 3]);
    expect(clipsInPanelRow(child.timeline, 1)[0]!.clip.assetId).toBe(project.assets[0]!.id);
    expect(await projects.open(project.id)).toEqual(project);
    expect(saved).toEqual([child.id]);
    // The draft stays an ordinary project.
    await projects.saveTimeline(child.id, { ...child.timeline, titles: [] });
  });

  it('uses nothing that was left out, tells the model nothing about it, and plans again when that changes', async () => {
    const ids = await importVideos(3), leftOut = [{ startMs: 3_000, endMs: 9_000 }], told: string[] = [];
    await projects.saveLeftOut(project.id, new Map(ids.map(id => [id, leftOut])));
    const plan = await planned({ durationSeconds: 6 }, answering(moments => { told.push(...moments.map(moment => moment.id)); return { choices: [{ id: moments[1]!.id, reason: 'The best bit' }] }; }));
    // Evidence 2 and 3 lie at 5 and 8.3 seconds.
    expect(told.filter(id => /:f[23]$/u.test(id))).toEqual([]);
    expect((await service().create({ projectId: project.id, planId: plan.planId }, live())).success).toBe(true);
    const child = (await projects.open((await versions())[0]!.id))!, used = child.timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips);
    expect(used.length).toBeGreaterThanOrEqual(3);
    expect(used.filter(clip => clip.sourceStartMs < 9_000 && clip.sourceEndMs > 3_000)).toEqual([]);
    const later = await planned({ durationSeconds: 6 });
    await projects.saveLeftOut(project.id, new Map([[ids[0]!, null]]));
    expect(await service().create({ projectId: project.id, planId: later.planId }, live())).toMatchObject({ success: false });
    await projects.saveLeftOut(project.id, new Map(ids.map(id => [id, [{ startMs: 500, endMs: 20_000 }]])));
    expect(await service().plan({ projectId: project.id, request: 'Make a reel' }, sensible, live())).toMatchObject({ success: false, error: expect.stringContaining('Remove people') });
  });

  it('never makes a second draft, even repeated at once or after a crash that lost the reply', async () => {
    await importVideos(3);
    const { planId } = await planned();
    const reels = service({ onChildSaved: () => { throw new Error('crashed after saving'); } });
    expect((await reels.create({ projectId: project.id, planId }, live())).success).toBe(false);
    expect(await versions()).toHaveLength(1);
    const again = service();
    const results = await Promise.all([1, 2, 3].map(() => again.create({ projectId: project.id, planId }, live())));
    expect(results.every(item => item.success && 'alreadyCreated' in item && item.alreadyCreated)).toBe(true);
    expect(new Set(results.map(item => item.success && item.projectId)).size).toBe(1);
    expect(await versions()).toHaveLength(1);
  });

  it('refuses a plan after the project changed, but not after a save that changed nothing', async () => {
    await importVideos(3);
    const { planId } = await planned();
    await projects.saveTimeline(project.id, project.timeline, new Date(Date.now() + 5_000));
    expect((await service().create({ projectId: project.id, planId }, live())).success).toBe(true);
    const second = await planned();
    await projects.saveTimeline(project.id, { ...project.timeline, tracks: project.timeline.tracks.map(track => ({ ...track, name: 'Renamed' })) });
    expect(await service().create({ projectId: project.id, planId: second.planId }, live())).toMatchObject({ success: false, error: expect.stringContaining('changed after this plan') });
    expect(await versions()).toHaveLength(1);
  });

  it('writes nothing when cancelled', async () => {
    await importVideos(3);
    const controller = new AbortController();
    const cancelling = { identity: 'm', handle: { invoke: async () => { controller.abort(); throw new Error('stopped'); } } } as unknown as FootageModel;
    await expect(service().plan({ projectId: project.id, request: 'x' }, cancelling, controller.signal)).rejects.toThrow();
    const { planId } = await planned();
    const late = new AbortController();
    await expect(service().create({ projectId: project.id, planId }, late.signal, () => late.abort())).rejects.toThrow();
    expect(await versions()).toEqual([]);
    expect((await service().create({ projectId: project.id, planId }, live())).success).toBe(true);
  });

  it('uses fewer videos than panels with different moments, and says when footage repeats', async () => {
    const [first, second] = await importVideos(2, 60_000);
    const plenty = await planned();
    expect(plenty.summary).not.toContain('repeats');
    const child = await service().create({ projectId: project.id, planId: plenty.planId }, live());
    const timeline = (await projects.open(child.success ? child.projectId : ''))!.timeline;
    expect([1, 2, 3].map(row => clipsInPanelRow(timeline, row)[0]!.clip.assetId)).toEqual([first, second, first]);
    const top = clipsInPanelRow(timeline, 1)[0]!.clip;
    for (const { clip } of clipsInPanelRow(timeline, 3)) expect(clip.sourceEndMs <= top.sourceStartMs || clip.sourceStartMs >= top.sourceEndMs).toBe(true);
    project = await projects.create({ name: 'Short' });
    await importVideos(1, 20_000);
    expect((await planned()).summary).toContain('part of it repeats');
    project = await projects.create({ name: 'Too short' });
    await importVideos(1, 9_000);
    expect(await service().plan({ projectId: project.id, request: 'x' }, sensible, live())).toMatchObject({ success: false, error: expect.stringContaining('9.0 seconds long') });
  });

  it('ignores invented choices and says so', async () => {
    await importVideos(3);
    for (const bad of [answering(() => ({ choices: [{ id: 'm99', reason: 'x' }] })), answering(() => ({ start: 5 })), answering(() => null)]) {
      expect((await planned({}, bad)).summary).toContain('gave no usable choice');
    }
    expect((await planned()).summary).toContain('The best bit');
  });

  it('replaces only the bottom panel with a closer shot', async () => {
    await importVideos(3);
    const { planId } = await planned();
    const draft = await service().create({ projectId: project.id, planId }, live());
    project = (await projects.open(draft.success ? draft.projectId : ''))!;
    const before = project.timeline;
    const change = await planned({ onlyPanel: 3, zoom: 1.5, request: 'Use a closer shot' });
    expect(change.summary).toContain('Replace only the bottom panel');
    const result = await service().create({ projectId: project.id, planId: change.planId }, live());
    const after = (await projects.open(result.success ? result.projectId : ''))!.timeline;
    expect([1, 2].map(row => clipsInPanelRow(after, row))).toEqual([1, 2].map(row => clipsInPanelRow(before, row)));
    expect(clipsInPanelRow(after, 3).every(item => item.panel.zoom === 1.5)).toBe(true);
    expect(clipsInPanelRow(after, 3).map(item => item.clip.timelineStartMs)).toEqual(clipsInPanelRow(before, 3).map(item => item.clip.timelineStartMs));
    expect((await projects.open(project.id))!.timeline).toEqual(before);
  });

  it('lists what happens when across every recording without saving', async () => {
    const [first] = await importVideos(2);
    const all = await service().moments({ projectId: project.id }, sensible, live());
    expect(all).toMatchObject({ success: true, videos: [{ assetId: first, durationMs: 20_000, moments: expect.arrayContaining([{ atMs: 18_333, seen: 'Scene 6', interest: 5 }]) }, {}] });
    expect(await service().moments({ projectId: project.id, videoIds: [first!] }, sensible, live())).toMatchObject({ videos: [{ assetId: first }] });
    expect(await service().moments({ projectId: project.id, videoIds: ['nope'] }, sensible, live())).toMatchObject({ success: false });
    expect(await projects.open(project.id)).toEqual(project);
    expect(await versions()).toEqual([]);
  });

  it('keeps plans inside their project and explains bad choices before looking at footage', async () => {
    await importVideos(3);
    const { planId } = await planned();
    const other = await projects.create({ name: 'Other' });
    for (const [projectId, id] of [[other.id, planId], [project.id, '../x'], [project.id, '00000000-0000-4000-8000-000000000000']] as const) {
      expect(await service().create({ projectId, planId: id }, live())).toMatchObject({ success: false, error: expect.stringContaining('was not found') });
      expect(await service().describe(projectId, id)).toBeNull();
    }
    expect(await service().describe(project.id, planId)).toContain('Top panel');
    const untouched = service({ indexer: { index: async () => { throw new Error('should not run'); } } });
    for (const [input, reason] of [[{ videoIds: ['nope'] }, 'videoIds'], [{ audioPanel: 4 }, 'audioPanel'], [{ onlyPanel: 1 }, 'No clip fills'], [{ zoom: 9 }, 'zoom']] as const) {
      expect(await untouched.plan({ projectId: project.id, request: 'x', ...input }, sensible, live())).toMatchObject({ success: false, error: expect.stringContaining(reason) });
    }
  });

  it('understands videos given by name, position, damaged ID or a guess that matches the count', async () => {
    const [first, second, third] = await importVideos(3) as [string, string, string];
    const names = project.assets.filter(asset => asset.kind === 'video').map(asset => asset.displayName);
    const damaged = (id: string) => id.slice(0, 20) + id.slice(24);
    const listed = async (videoIds: readonly string[]) => {
      const result = await service().moments({ projectId: project.id, videoIds }, sensible, live());
      return result.success ? result.videos.map(video => video.assetId) : result.error;
    };
    expect(await listed([names[1]!.toUpperCase()])).toEqual([second]);
    expect(await listed(['video 3', '1'])).toEqual([first, third]);
    expect(await listed([damaged(second)])).toEqual([second]);
    expect(await listed(['top-clip', 'middle-clip', 'bottom-clip'])).toEqual([first, second, third]);
    expect(await listed([first, 'holiday'])).toContain('videoIds must be');
    expect(await listed(['video 9'])).toContain('videoIds must be');
  });

  it('acts only on the open project and only with a permitted local model', async () => {
    await importVideos(3);
    const context = (projectId: string) => ({ configurable: { modelId: 'cloud/x', editProjectContext: JSON.stringify({ projectId, name: 'Footage', assetCount: 3, trackCount: 2 }) } });
    const [moments, plan, create] = createReelTools(service(), () => 'This needs a local model.');
    expect(JSON.parse(await moments!.invoke({ projectId: project.id }, context(project.id)))).toMatchObject({ success: false });
    expect(JSON.parse(await plan!.invoke({ projectId: project.id, request: 'x' }, context(project.id)))).toEqual({ success: false, error: 'This needs a local model.' });
    for (const tool of [plan!, create!]) expect(JSON.parse(await tool.invoke({ projectId: project.id, request: 'x', planId: 'x' } as never, context('another')).catch(() => '{"success":false}'))).toMatchObject({ success: false });
  });
});
