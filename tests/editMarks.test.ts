import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { EditMarks, pastExports } from '../src/main/editMarks';
import { TimelineIpcService } from '../src/main/timelineIpcService';
import { ProjectStore } from '../src/main/projectStore';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'openscene-edit-marks-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
const at = new Date('2026-12-29T09:00:00.000Z');

it('keeps stars and export times between starts, and forgets deleted edits', async () => {
  const marks = new EditMarks({ directory });
  await Promise.all([marks.setStarred('a', true), marks.setStarred('b', true), marks.markExported('a', at), marks.setStarred('b', false)]);
  const again = new EditMarks({ directory });
  expect(await again.of('a')).toEqual({ starred: true, exportedAt: at.toISOString() });
  expect(await again.of('b')).toEqual({});
  expect(await again.of('constructor')).toEqual({});
  await again.forget(['a']);
  expect(await new EditMarks({ directory }).of('a')).toEqual({});
});

it('starts from the receipts of videos exported before marks were kept, and asks only without a file', async () => {
  const receipt = (projectId: string, exportedAt: string) => JSON.stringify({ schemaVersion: 2, projectRevision: { projectId }, delivery: { exportedAt } });
  await writeFile(join(directory, 'one.provenance.json'), receipt('a', '2026-12-27T09:00:00.000Z'));
  await writeFile(join(directory, 'two.provenance.json'), receipt('a', '2026-12-28T09:00:00.000Z'));
  await writeFile(join(directory, 'bad.provenance.json'), '{');
  await writeFile(join(directory, 'other.json'), receipt('b', '2026-12-28T09:00:00.000Z'));
  const past = vi.fn(() => pastExports([directory, join(directory, 'missing')]));
  const marks = new EditMarks({ directory, pastExports: past });
  expect(await marks.of('a')).toEqual({ exportedAt: '2026-12-28T09:00:00.000Z' });
  expect(await marks.of('b')).toEqual({});
  await marks.setStarred('b', true);
  expect(await new EditMarks({ directory, pastExports: past }).of('a')).toEqual({ exportedAt: '2026-12-28T09:00:00.000Z' });
  expect(past).toHaveBeenCalledOnce();
});

it('lists marks with the projects and leaves the project file as older versions can read it', async () => {
  const projects = new ProjectStore(join(directory, 'projects'));
  const service = new TimelineIpcService({ projects, marks: new EditMarks({ directory }) } as unknown as ConstructorParameters<typeof TimelineIpcService>[0]);
  const { id } = await projects.create({ name: 'Reel' }), file = join(directory, 'projects', id, 'project.json'), before = await readFile(file, 'utf8');
  expect(await service.starEdit({ projectId: id, starred: true })).toEqual({ ok: true, value: { starred: true } });
  expect(await service.starEdit({ projectId: id, starred: 'yes' })).toMatchObject({ ok: false });
  expect(await service.listProjects(undefined)).toMatchObject({ ok: true, value: [{ id, starred: true, durationMs: 0, clipCount: 0 }] });
  expect(await readFile(file, 'utf8')).toBe(before);
  // Projects are still listed when the marks cannot be read or are damaged.
  await writeFile(join(directory, 'edit-marks.json'), '{');
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const damaged = new TimelineIpcService({ projects, marks: new EditMarks({ directory }) } as unknown as ConstructorParameters<typeof TimelineIpcService>[0]);
  expect(await damaged.listProjects(undefined)).toMatchObject({ ok: true, value: [{ id }] });
  warn.mockRestore();
});
