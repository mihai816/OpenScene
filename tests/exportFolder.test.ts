import { mkdir, mkdtemp, open, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ExportFolder } from '../src/main/exportFolder';
import { ExportIpcService, type StartExportOptions } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { ProjectLocationRegistry } from '../src/main/projectLocations';
import { ProjectStore } from '../src/main/projectStore';
import { DEFAULT_CLIP_EFFECTS, type LocalProjectSnapshot } from '../src/shared/timelineTypes';

vi.mock('../src/main/ffprobeRunner', () => ({ runFfprobe: vi.fn(async () => null) }));

let root: string, data: string, appExports: string, projects: ProjectStore, folder: ExportFolder, args: (readonly string[])[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'export-folder-')));
  data = join(root, 'data');
  appExports = join(data, 'exports');
  await writeFile(join(root, 'source.webm'), 'clip');
  projects = new ProjectStore(join(data, 'projects'), new ProjectLocationRegistry(join(data, 'project-locations.json')), directory => folder.keepExports(directory));
  folder = new ExportFolder({ directory: data, appExports, projects });
  args = [];
});
afterEach(() => rm(root, { recursive: true, force: true }));

/** The saved project with one clip on its timeline, which the store itself is not asked to import. */
const withClip = (project: LocalProjectSnapshot): LocalProjectSnapshot => ({
  ...project,
  assets: [{ id: 'asset_01', displayName: 'Clip', projectRelativePath: 'assets/asset_01/original.webm', kind: 'video', mimeType: 'video/webm', byteLength: 4,
    metadata: { durationMs: 1_000, width: 640, height: 360 }, createdAt: project.createdAt, updatedAt: project.createdAt }],
  timeline: { ...project.timeline, transitions: [], tracks: [{ id: 'video', name: 'Video', kind: 'video', clips: [{
    id: 'clip', assetId: 'asset_01', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 1_000, sourceDurationMs: 1_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] }] }] }
});

function exporter(chosen: ExportFolder = folder) {
  const work: Promise<void>[] = [];
  const service = new ExportIpcService({
    projects: { open: async id => { const project = await projects.open(id); return project && withClip(project); } },
    assets: { openPlaybackSource: async () => ({ file: await open(join(root, 'source.webm'), 'r'), filePath: join(root, 'source.webm'), mimeType: 'video/webm', byteLength: 4 }) },
    jobs: new ExportJobStore(), exportsRoot: appExports, folder: chosen,
    discoverFfmpeg: async () => ({ kind: 'system', executablePath: process.execPath }),
    startProcess: input => { args.push(input.args); return { completion: writeFile(input.args.at(-1)!, 'mp4'), cancel: () => undefined }; },
    runInBackground: task => work.push(task())
  });
  const run = async (projectId: string, options?: StartExportOptions): Promise<{ jobId: string; path: string }> => {
    const started = await service.startExportJob({ projectId }, options);
    if (!started.ok) throw new Error(started.error.message);
    await Promise.all(work);
    const output = await service.completedOutput({ jobId: started.value.id });
    if (!output.ok) throw new Error(output.error.message);
    return { jobId: started.value.id, path: output.value };
  };
  return { service, run };
}

it('saves in the project folder by default, for projects in the app and in a folder of the user', async () => {
  const inApp = await projects.create({ name: 'In the app' }), own = await projects.createInFolder({ name: 'Leg day', parentDirectory: root });
  const { run } = exporter();
  expect(await folder.status()).toEqual({ name: null });
  expect(dirname((await run(inApp.id)).path)).toBe(join(data, 'projects', inApp.id, 'exports'));
  const { jobId, path } = await run(own.id);
  expect(dirname(path)).toBe(join(root, 'Leg day', 'exports'));
  // The footage copies stay in the app, and only finished files are left behind.
  expect(args.at(-1)!.some(argument => argument.startsWith(join(appExports, `.stage-${jobId}-`)))).toBe(true);
  expect((await readdir(dirname(path))).sort()).toEqual([`${jobId}.mp4`, `${jobId}.provenance.json`].sort());
  expect(await readdir(appExports)).toEqual([]);
});

it('saves an edit in the folder of its project, and a video that is not linked yet where it is told', async () => {
  const own = await projects.createInFolder({ name: 'Leg day', parentDirectory: root });
  const edit = await projects.createEditVersion(own.id, async () => null), loose = await projects.create({ name: 'Short 1' });
  const { run } = exporter(), exports = join(root, 'Leg day', 'exports');
  const { path } = await run(edit.id);
  expect(dirname(path)).toBe(exports);
  expect(dirname((await run(loose.id, { ownerProjectId: own.id })).path)).toBe(exports);
  await projects.deleteEdits(own.id, [edit.id]);
  expect((await stat(path)).isFile()).toBe(true);
});

it('saves every project in a chosen folder, remembers it, and goes back', async () => {
  const project = await projects.create({ name: 'Any' }), chosen = join(root, 'My videos');
  await mkdir(chosen);
  const first = await exporter().run(project.id);
  await folder.choose(chosen);
  expect(await readdir(chosen)).toEqual([]);
  expect(await folder.status()).toEqual({ name: 'My videos' });

  const again = new ExportFolder({ directory: data, appExports, projects }), { service, run } = exporter(again);
  const second = await run(project.id);
  expect(dirname(second.path)).toBe(chosen);
  await again.reset();
  expect(await again.status()).toEqual({ name: null });
  expect(dirname((await run(project.id)).path)).toBe(dirname(first.path));

  // After a restart, videos in every folder used so far still open.
  const later = exporter(new ExportFolder({ directory: data, appExports, projects })).service;
  for (const { jobId, path } of [first, second]) expect(await later.completedOutput({ jobId })).toEqual({ ok: true, value: path });
  expect(JSON.stringify(await service.getExportJob({ jobId: second.jobId }))).not.toContain('My videos');
});

it('keeps temporary videos in the app and removes them completely', async () => {
  const project = await projects.create({ name: 'Any' }), chosen = join(root, 'chosen');
  await mkdir(chosen);
  await folder.choose(chosen);
  const { service, run } = exporter(), { jobId, path } = await run(project.id, { temporary: true });
  expect(dirname(path)).toBe(appExports);
  await service.discardTemporaryOutput(jobId);
  expect(await readdir(appExports)).toEqual([]);
  expect(await readdir(chosen)).toEqual([]);
});

it('says when the chosen folder is gone, and does not create it again', async () => {
  const project = await projects.create({ name: 'Any' }), chosen = join(root, 'USB');
  await mkdir(chosen);
  await folder.choose(chosen);
  await rm(chosen, { recursive: true });
  expect(await folder.status()).toEqual({ name: 'USB', missing: true });
  expect(await exporter().service.startExportJob({ projectId: project.id })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/USB cannot be found/u) } });
  await expect(stat(chosen)).rejects.toThrow();
  await expect(folder.choose(chosen)).rejects.toThrow('cannot save files');
  await expect(folder.choose('relative')).rejects.toThrow('Choose a folder');
});

it('keeps finished videos when a project is deleted from the app', async () => {
  const project = await projects.create({ name: 'Any' }), { service, run } = exporter(), { jobId, path } = await run(project.id);
  expect(await projects.delete(project.id)).toBe(true);
  await expect(stat(path)).rejects.toThrow();
  expect(await service.completedOutput({ jobId })).toEqual({ ok: true, value: join(appExports, basename(path)) });
  expect(await exporter().service.getExportJob({ jobId })).toMatchObject({ ok: true, value: { state: { kind: 'completed' } } });
});

it('uses the project folder when the saved choice is damaged', async () => {
  await mkdir(data, { recursive: true });
  await writeFile(join(data, 'export-folder.json'), '{"folder":"../somewhere","used":[]}');
  expect(await folder.status()).toEqual({ name: null });
  await folder.choose(root);
  expect(JSON.parse(await readFile(join(data, 'export-folder.json'), 'utf8'))).toEqual({ folder: root, used: [] });
});
