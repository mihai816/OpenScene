import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { PeopleRemovalService } from '../src/features/people/main/peopleRemovalService';
import { ProjectStore } from '../src/main/projectStore';
import { FRESH_CHOICE, type PeopleChoice, type PeopleScan } from '../src/features/people/shared/peopleRemoval';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

let root: string, projects: ProjectStore, library: AssetLibraryStore, project: LocalProjectSnapshot;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openscene-people-'));
  projects = new ProjectStore(join(root, 'projects')); library = new AssetLibraryStore(join(root, 'projects'), projects);
  project = await projects.create({ name: 'Gym' });
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const HEADER = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32]);
async function importVideos(count: number, durationMs = 20_000): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const path = join(root, `set ${index}.mp4`), file = await open(path, 'w');
    await file.write(Buffer.concat([HEADER, Buffer.from([index])])); await file.close();
    const asset = await library.import({ projectId: project.id, sourcePath: path, displayName: `set ${index}.mp4`, kind: 'video', mimeType: 'video/mp4' });
    await library.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs, width: 1920, height: 1080 });
    ids.push(asset.id);
  }
  project = (await projects.open(project.id))!;
  return ids;
}

type Seen = { readonly person: number; readonly from: number; readonly to: number; /** The face turns away for the rest of the time. */ readonly faceTo?: number };
/** Clip by clip, who is there when, in seconds. The first pixel tells the pool which clip and look it is given. */
function service(seen: readonly (readonly Seen[])[], more: Partial<ConstructorParameters<typeof PeopleRemovalService>[0]> = {}) {
  const pool = { size: 2, close: vi.fn(async () => {}), read: vi.fn(async (frame: { readonly pixels: Uint8Array }, closely: boolean) => {
    const [clip, look] = [frame.pixels[0]!, frame.pixels[1]!], there = (seen[clip] ?? []).filter(item => look / 4 >= item.from && look / 4 <= item.to), of = (person: number) => { const values = new Float32Array(8); values[person] = 1; return values; };
    return { faces: there.filter(item => look / 4 <= (item.faceTo ?? item.to)).map(({ person }) => ({ x: person * 0.3 - 0.2, y: 0.15, width: 0.1, height: 0.2, clear: 1, identity: of(person) })),
      bodies: closely ? there.map(({ person }) => ({ x: person * 0.3 - 0.28, y: 0.1, width: 0.25, height: 0.85, score: 0.9, colours: of(person) })) : null };
  }) };
  const people = new PeopleRemovalService({
    directory: join(root, 'people'), projects, openAsset: (projectId, assetId) => library.openPlaybackSource(projectId, assetId), ffmpegPath: async () => 'ffmpeg', openPool: () => pool,
    readFrames: async ({ filePath }, onFrame) => { const clip = (await readFile(filePath)).at(-1)!; for (let look = 0; look < 80; look += 1) await onFrame({ width: 2, height: 1, pixels: new Uint8Array([clip, look, 0, 0, 0, 0]) }, look); return 80; },
    readPicture: async () => 'data:image/jpeg;base64,AA==', ...more
  });
  return { people, pool };
}
const search = async (people: PeopleRemovalService) => people.settled(people.startScan({ projectId: project.id }).id);
/** The same people out of every clip. */
const without = (scan: PeopleScan, ...people: string[]): PeopleChoice => ({ ...FRESH_CHOICE, clips: scan.clips.map(({ assetId }) => ({ assetId, people })) });
const marks = async (projectId = project.id) => (await projects.open(projectId))!.assets.map(asset => asset.leftOut?.map(range => [range.startMs, range.endMs]) ?? null);

it('marks the whole stay of somebody and leaves every file as it is', async () => {
  await importVideos(2);
  const { people, pool } = service([[{ person: 1, from: 0, to: 20 }, { person: 2, from: 8, to: 13, faceTo: 9 }], [{ person: 1, from: 0, to: 5 }]]);
  const found = await search(people), { scan } = found.memory!;
  expect(scan.people.map(person => [person.id, person.pictures.length > 0, person.looks.map(look => look.clip)])).toEqual([['person-1', true, [0, 1]], ['person-2', true, [0]]]);
  expect(pool.close).toHaveBeenCalledOnce();
  const before = (await projects.open(project.id))!;
  const applied = await people.apply({ projectId: project.id, scanId: scan.id, choice: without(scan, 'person-2'), unsearched: [] });
  // Their face shows for a second, they stay for five.
  expect(await marks()).toEqual([[[7_000, 14_000]], null]);
  expect(applied).toMatchObject({ projectId: project.id, cutMs: 7_000, keptMs: 33_000 });
  const after = (await projects.open(project.id))!;
  expect(after.assets.map(({ leftOut: _leftOut, ...asset }) => asset)).toEqual(before.assets);
  expect(after.timeline).toEqual(before.timeline);
  expect(await projects.list()).toHaveLength(1);
});

it('remembers people and choice for later, without what makes a face recognisable', async () => {
  await importVideos(1);
  const { people } = service([[{ person: 1, from: 0, to: 6 }, { person: 2, from: 12, to: 18 }]]), { scan } = (await search(people)).memory!;
  await people.apply({ projectId: project.id, scanId: scan.id, choice: without(scan, 'person-1'), unsearched: [] });
  const [file] = await readdir(join(root, 'people'));
  expect(await readFile(join(root, 'people', file!), 'utf8')).not.toMatch(/identity|clear|colours/u);
  // The app was closed in between. No new search is needed for another choice.
  const later = service([]).people, memory = (await later.memory({ projectId: project.id }))!;
  expect(memory).toEqual({ scan, choice: without(scan, 'person-1') });
  await later.apply({ projectId: project.id, scanId: scan.id, choice: { ...FRESH_CHOICE, mode: 'only', people: ['person-1'] }, unsearched: [] });
  expect(await marks()).toEqual([[[6_400, 20_000]]]);
  expect((await later.clear({ projectId: project.id })).cutMs).toBe(0);
  expect(await marks()).toEqual([null]);
  expect(await later.memory({ projectId: project.id })).not.toBeNull();
});

it('gives an edit the marks and the people of the project it was made from', async () => {
  await importVideos(1);
  const { people } = service([[{ person: 1, from: 0, to: 6 }, { person: 2, from: 12, to: 18 }]]), { scan } = (await search(people)).memory!;
  await people.apply({ projectId: project.id, scanId: scan.id, choice: without(scan, 'person-1'), unsearched: [] });
  const child = await projects.createEditVersion(project.id, async (projectId, assetId) => (await library.openPlaybackSource(projectId, assetId))?.file ?? null);
  expect(await marks(child.id)).toEqual([[[0, 7_000]]]);
  expect((await people.memory({ projectId: child.id }))!.scan.id).toBe(scan.id);
  await people.apply({ projectId: child.id, scanId: scan.id, choice: without(scan, 'person-2'), unsearched: [] });
  expect(await marks(child.id)).toEqual([[[11_000, 20_000]]]);
  expect(await marks()).toEqual([[[0, 7_000]]]);
});

it('says why when nothing can be done, and marks nothing', async () => {
  const { people } = service([[{ person: 1, from: 0, to: 20 }]]);
  expect(await search(people)).toMatchObject({ state: 'failed', error: 'Import at least one video first.' });
  await importVideos(1);
  const { scan } = (await search(people)).memory!, apply = (more: object = {}) => people.apply({ projectId: project.id, scanId: scan.id, choice: without(scan, 'person-1'), unsearched: [], ...more });
  await expect(apply()).rejects.toThrow('Nothing of your footage would be left');
  await expect(apply({ scanId: 'gone' })).rejects.toThrow('Find the people again first');
  expect(await marks()).toEqual([null]);
});

it('never leaves the user believing that a file was searched when it was not', async () => {
  await importVideos(1);
  const { people } = service([[{ person: 1, from: 0, to: 6 }]]), { scan } = (await search(people)).memory!;
  const [late] = await importVideos(1), apply = (unsearched: readonly string[]) => people.apply({ projectId: project.id, scanId: scan.id, choice: without(scan, 'person-1'), unsearched });
  await expect(apply([])).rejects.toThrow('came after the search');
  expect(await marks()).toEqual([null, null]);
  await apply([late!]);
  expect(await marks()).toEqual([[[0, 7_000]], null]);

  const broken = service([[], []], { readFrames: async () => { throw new Error('broken'); } });
  expect(await search(broken.people)).toMatchObject({ state: 'failed', error: expect.stringMatching(/^set \d\.mp4 could not be read/u) });
  expect(broken.pool.close).toHaveBeenCalledOnce();
});

it('deletes the pictures of people with their project, also in the middle of a search', async () => {
  await importVideos(1);
  const { people } = service([[{ person: 1, from: 0, to: 6 }]]), files = () => readdir(join(root, 'people')).catch(() => []);
  await search(people);
  expect(await files()).toHaveLength(1);
  const running = people.startScan({ projectId: project.id });
  await projects.delete(project.id);
  await people.forget(project.id);
  expect(people.get(running.id)).toBeNull();
  expect(await files()).toEqual([]);
  // What an earlier start of the app left behind goes too.
  await mkdir(join(root, 'people'), { recursive: true });
  await writeFile(join(root, 'people', `${project.id}.json`), '{}');
  await service([]).people.tidyOnce();
  expect(await files()).toEqual([]);
});

it('keeps what it knows about a project on a drive that is not connected', async () => {
  await mkdir(join(root, 'people'), { recursive: true });
  await writeFile(join(root, 'people', 'far-away.json'), '{}');
  await service([], { projects: { open: async () => null, resolveDirectory: async () => join(root, 'unplugged', 'project'), saveLeftOut: projects.saveLeftOut.bind(projects) } }).people.tidyOnce();
  expect((await stat(join(root, 'people', 'far-away.json'))).size).toBe(2);
});

it('stops when asked, one search for each project at a time', async () => {
  await importVideos(1);
  const { people } = service([[]], { readFrames: ({ signal }) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true }); }) });
  const job = people.startScan({ projectId: project.id });
  expect(people.startScan({ projectId: project.id }).id).toBe(job.id);
  expect(people.cancel(job.id)).toBe(true);
  expect(await people.settled(job.id)).toMatchObject({ state: 'cancelled' });
  expect(people.cancel(job.id)).toBe(false);
});
