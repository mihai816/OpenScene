import { mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import type { Face } from '../src/main/faceReader';
import { PeopleRemovalService } from '../src/main/peopleRemovalService';
import { ProjectStore } from '../src/main/projectStore';
import type { PeopleScan } from '../src/shared/peopleRemoval';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

let root: string, projects: ProjectStore, library: AssetLibraryStore, project: LocalProjectSnapshot, saved: string[];
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openscene-people-'));
  projects = new ProjectStore(join(root, 'projects')); library = new AssetLibraryStore(join(root, 'projects'), projects);
  project = await projects.create({ name: 'Gym' }); saved = [];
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

type Seen = { readonly person: number; readonly from: number; readonly to: number };
/** Clip by clip, who is seen when, in seconds. The first pixel tells the pool which clip and look it is given. */
function service(seen: readonly (readonly Seen[])[], more: Partial<ConstructorParameters<typeof PeopleRemovalService>[0]> = {}) {
  const pool = { size: 2, close: vi.fn(async () => {}), read: vi.fn(async (frame: { readonly pixels: Uint8Array }): Promise<readonly Face[]> => {
    const [clip, look] = [frame.pixels[0]!, frame.pixels[1]!];
    return (seen[clip] ?? []).filter(item => look / 4 >= item.from && look / 4 <= item.to).map(({ person }) => { const identity = new Float32Array(8); identity[person] = 1; return { x: person * 0.2, y: 0.1, width: 0.1, height: 0.2, clear: 1, identity }; });
  }) };
  const cutSection = vi.fn(async (_ffmpeg: string, _file: string, section: { readonly startMs: number; readonly endMs: number }) => {
    const directory = await mkdtemp(join(root, 'section-')), path = join(directory, `${section.endMs - section.startMs}.mp4`);
    await writeFile(path, Buffer.concat([HEADER, Buffer.from(String(section.startMs))]));
    return { path, discard: () => rm(directory, { recursive: true, force: true }) };
  });
  const people = new PeopleRemovalService({
    projects, openAsset: (projectId, assetId) => library.openPlaybackSource(projectId, assetId), ffmpegPath: async () => 'ffmpeg', openPool: () => pool, cutSection, encoder: async () => null, onChildSaved: id => { saved.push(id); },
    readFrames: async ({ filePath }, onFrame) => { const clip = (await readFile(filePath)).at(-1)!; for (let look = 0; look < 80; look += 1) await onFrame({ width: 2, height: 1, pixels: new Uint8Array([clip, look, 0, 0, 0, 0]) }, look); return 80; },
    readPicture: async () => 'data:image/jpeg;base64,AA==', measure: async (_ffmpeg, path) => ({ durationMs: Number(/(\d+)\.mp4$/u.exec(path)![1]), width: 1920, height: 1080 }), ...more
  });
  return { people, pool, cutSection };
}
/** The same people out of every clip. */
const choice = (scan: PeopleScan, ...people: string[]) => ({ clips: scan.clips.map(({ assetId }) => ({ assetId, people })), background: true, doubtful: true });

it('finds everybody, cuts one of them out and keeps the original', async () => {
  const [first, second, third] = await importVideos(3);
  const { people, pool } = service([[{ person: 1, from: 0, to: 20 }, { person: 2, from: 8, to: 10 }], [{ person: 2, from: 0, to: 20 }], [{ person: 1, from: 0, to: 5 }]]);
  const found = await people.settled(people.startScan({ projectId: project.id }).id);
  expect(found).toMatchObject({ state: 'done', scan: { people: [{ id: 'person-1' }, { id: 'person-2', pictures: ['data:image/jpeg;base64,AA==', 'data:image/jpeg;base64,AA=='] }] } });
  // What makes a face recognisable never leaves the search.
  expect(JSON.stringify(found)).not.toMatch(/identity|clear/u);
  expect(pool.close).toHaveBeenCalledOnce();
  const removed = await people.settled(people.startRemoval({ scanId: found.scan!.id, choice: choice(found.scan!, 'person-2') })!.id);
  expect(removed).toMatchObject({ state: 'done', result: { name: 'People removed', clips: 3, leftOut: ['set 1.mp4'], cutMs: 2_700 + 20_000 } });
  const child = (await projects.open(removed.result!.projectId))!;
  expect(child.assets.map(asset => asset.displayName)).toEqual(['set 0 part 1.mp4', 'set 0 part 2.mp4', 'set 2.mp4']);
  expect(child.assets.map(asset => asset.metadata!.durationMs)).toEqual([7_700, 9_650, 20_000]);
  expect(child.assets.at(-1)!.id).toBe(third);
  for (const asset of child.assets) expect((await stat(join(await projects.resolveDirectory(child.id), asset.projectRelativePath))).size).toBe(asset.byteLength);
  expect((await projects.open(project.id))!.assets.map(asset => asset.id)).toEqual([first, second, third]);
  expect(saved).toEqual([child.id]);
  // Another round gets a name of its own.
  expect((await people.settled(people.startRemoval({ scanId: found.scan!.id, choice: choice(found.scan!, 'person-2') })!.id)).result!.name).toBe('People removed 2');
});

it('takes somebody out of one clip and somebody else out of another', async () => {
  const [first, second, third] = await importVideos(3);
  const { people } = service([[{ person: 1, from: 0, to: 4 }, { person: 2, from: 10, to: 12 }], [{ person: 1, from: 0, to: 4 }, { person: 2, from: 10, to: 12 }], [{ person: 1, from: 0, to: 4 }]]);
  const found = await people.settled(people.startScan({ projectId: project.id }).id);
  // Everybody has a picture from each clip they are in.
  expect(found.scan!.people.map(person => person.looks.map(look => look.clip))).toEqual([[0, 1, 2], [0, 1]]);
  const removed = await people.settled(people.startRemoval({ scanId: found.scan!.id, choice: { clips: [{ assetId: first!, people: ['person-1'] }, { assetId: second!, people: ['person-2'] }], background: true, doubtful: true } })!.id);
  const child = (await projects.open(removed.result!.projectId))!;
  expect(child.assets.map(asset => [asset.displayName, asset.metadata!.durationMs])).toEqual([['set 0.mp4', 15_650], ['set 1 part 1.mp4', 9_700], ['set 1 part 2.mp4', 7_650], ['set 2.mp4', 20_000]]);
  expect(child.assets.at(-1)!.id).toBe(third);
});

it('says why when nothing can be done, and saves nothing', async () => {
  const { people } = service([[{ person: 1, from: 0, to: 20 }]]);
  const scan = () => people.settled(people.startScan({ projectId: project.id }).id);
  expect(await scan()).toMatchObject({ state: 'failed', error: 'Import at least one video first.' });
  await importVideos(1);
  const found = await scan(), remove = async (...ids: string[]) => (await people.settled(people.startRemoval({ scanId: found.scan!.id, choice: choice(found.scan!, ...ids) })!.id)).error;
  expect(await remove('person-1')).toContain('so nothing would be left');
  expect(await remove('nobody')).toBe('With these settings there is nothing to cut.');
  await importVideos(1);
  expect(await remove('person-1')).toContain('Find the people again first');
  expect(people.startRemoval({ scanId: 'gone', choice: choice(found.scan!, 'person-1') })).toBeNull();
  expect((await projects.list()).filter(item => item.editVersion)).toEqual([]);
});

it('never leaves out a file it could not look at without saying so', async () => {
  await importVideos(2);
  const { people, pool } = service([[], []], { readFrames: async () => { throw new Error('broken'); } });
  expect(await people.settled(people.startScan({ projectId: project.id }).id)).toMatchObject({ state: 'failed', error: expect.stringMatching(/^set \d\.mp4 could not be read/u) });
  expect(pool.close).toHaveBeenCalledOnce();
});

it('uses the usual encoder when the graphics card refuses, and removes its temporary files', async () => {
  await importVideos(1);
  const { people, cutSection } = service([[{ person: 1, from: 0, to: 4 }]], { encoder: async () => ['-c:v', 'h264_nvenc'] }), usual = cutSection.getMockImplementation()!;
  cutSection.mockImplementation(async (...args) => { if ((args as unknown[]).length > 4) throw new Error('no session'); return usual(...args); });
  const found = await people.settled(people.startScan({ projectId: project.id }).id);
  expect((await people.settled(people.startRemoval({ scanId: found.scan!.id, choice: choice(found.scan!, 'person-1') })!.id)).state).toBe('done');
  expect(cutSection).toHaveBeenCalledTimes(2);
  const made = await (cutSection.mock.results[1]!.value as ReturnType<typeof usual>);
  await expect(stat(made.path)).rejects.toThrow();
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
