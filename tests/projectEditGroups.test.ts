import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AgentChatHistoryStore } from '../src/main/agentChatHistoryStore';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { ProjectStore } from '../src/main/projectStore';
import { TimelineIpcService } from '../src/main/timelineIpcService';

describe('groups of project edits', () => {
  let directory: string;
  let projects: ProjectStore;
  let service: TimelineIpcService;
  const edit = async (sourceId: string): Promise<string> => (await projects.createEditVersion(sourceId, async () => null)).id;
  const version = async (id: string) => (await projects.open(id))?.editVersion;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'video-edit-groups-'));
    projects = new ProjectStore(directory);
    service = new TimelineIpcService({ projects, assets: new AssetLibraryStore(directory, projects) } as ConstructorParameters<typeof TimelineIpcService>[0]);
  });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  it('saves, renames and dissolves a group without changing modified times', async () => {
    const root = (await projects.create({ name: 'Reel' })).id;
    const [a, b, c] = [await edit(root), await edit(root), await edit(root)];
    const before = (await projects.open(a))!.updatedAt;
    expect(await service.groupProjectEdits({ rootProjectId: root, name: ' Fast cuts ', projectIds: [a, b] })).toEqual({ ok: true, value: { grouped: true } });
    projects = new ProjectStore(directory);
    expect([(await version(a))?.group, (await version(b))?.group, (await version(c))?.group]).toEqual(['Fast cuts', 'Fast cuts', undefined]);
    expect((await projects.open(a))!.updatedAt).toBe(before);

    // Rename while swapping b for c.
    await projects.groupEdits({ rootProjectId: root, name: 'Slow', projectIds: [a, c], previousName: 'Fast cuts' });
    expect([(await version(a))?.group, (await version(b))?.group, (await version(c))?.group]).toEqual(['Slow', undefined, 'Slow']);
    expect((await version(await edit(a)))?.group).toBe('Slow');

    await projects.groupEdits({ rootProjectId: root, name: 'Slow', projectIds: [], previousName: 'Slow' });
    expect((await projects.list()).filter(item => item.editVersion?.group !== undefined)).toEqual([]);
    expect(await projects.list()).toHaveLength(5);
  });

  it('deletes a batch and keeps edits made from it, with their shared chats', async () => {
    const root = (await projects.create({ name: 'Reel' })).id;
    const a = await edit(root), b = await edit(a), survivor = await edit(b);
    const history = new AgentChatHistoryStore(projects);
    await history.record({ projectId: root, conversationId: 'shared', messages: [{ id: 'm', role: 'user', text: 'hello' }] });

    expect(await service.deleteProjectEdits({ rootProjectId: root, projectIds: [a, b] })).toEqual({ ok: true, value: { deletedIds: [a, b], failedIds: [] } });
    const folders = await readdir(directory);
    expect(folders).toEqual(expect.arrayContaining([root, survivor]));
    expect(folders).not.toContain(a);
    expect(folders).not.toContain(b);
    expect((await version(survivor))?.parentProjectId).toBe(root);
    expect((await history.list(survivor)).map(item => item.id)).toEqual(['shared']);
  });

  it('deletes nothing when a requested edit is the project itself or belongs elsewhere', async () => {
    const root = (await projects.create({ name: 'Reel' })).id, other = (await projects.create({ name: 'Other' })).id;
    const mine = await edit(root), foreign = await edit(other);
    for (const projectIds of [[mine, root], [mine, foreign], [mine, mine], []]) {
      expect((await service.deleteProjectEdits({ rootProjectId: root, projectIds })).ok).toBe(false);
    }
    expect((await service.groupProjectEdits({ rootProjectId: root, name: 'X', projectIds: [foreign] })).ok).toBe(false);
    expect(await projects.list()).toHaveLength(4);
  });
});
