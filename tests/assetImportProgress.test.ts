import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { copyOnThread } from '../src/main/assetCopyThread';
import { copyAssetFile, type CopyAssetFile } from '../src/main/assetFileCopy';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { ProjectStore } from '../src/main/projectStore';
import { ProjectStoreError } from '../src/main/projectStoreSupport';
import type { AssetImportProgress } from '../src/shared/assetImportProgress';

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'openscene-import-progress-')); });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

async function setup(copyFile?: CopyAssetFile, sizes: readonly number[] = [3_000_000, 1_000_000, 2_500_000, 500_000]) {
  const root = join(directory, 'projects'), projects = new ProjectStore(root), project = await projects.create({ name: 'Gym' });
  const files = await Promise.all(sizes.map(async (size, index) => { const path = join(directory, `${index}.mp4`); await writeFile(path, Buffer.alloc(size, index + 1)); return path; }));
  const assets = new AssetLibraryStore(root, projects, undefined, copyFile), seen: AssetImportProgress[] = [];
  const run = () => assets.importMany(files.map((sourcePath, index) => ({ projectId: project.id, sourcePath, displayName: `${index}.mp4`, kind: 'video' as const, mimeType: 'video/mp4' })), undefined, progress => { seen.push(progress); });
  return { projects, project, files, seen, run, total: sizes.reduce((sum, size) => sum + size, 0), folder: async () => join(await projects.resolveDirectory(project.id), 'assets') };
}

describe('progress of an import', () => {
  it('goes from nothing to everything without going back, and keeps the files in their order', async () => {
    const { seen, run, total, project, projects } = await setup();
    const added = await run();
    expect(seen[0]).toEqual({ projectId: project.id, filesDone: 0, filesTotal: 4, bytesDone: 0, bytesTotal: total });
    expect(seen.at(-1)).toEqual({ projectId: project.id, filesDone: 4, filesTotal: 4, bytesDone: total, bytesTotal: total });
    for (const [index, progress] of seen.entries()) if (index > 0) {
      expect(progress.bytesDone).toBeGreaterThanOrEqual(seen[index - 1]!.bytesDone);
      expect(progress.filesDone).toBeGreaterThanOrEqual(seen[index - 1]!.filesDone);
    }
    expect(added.map(asset => asset.displayName)).toEqual(['0.mp4', '1.mp4', '2.mp4', '3.mp4']);
    expect((await projects.open(project.id))!.assets).toHaveLength(4);
  });

  it('copies two files at a time, and after a failure starts no more and leaves nothing behind', async () => {
    let running = 0, most = 0;
    const copy = vi.fn<CopyAssetFile>(async (input, onBytes) => {
      most = Math.max(most, ++running);
      try {
        await new Promise(done => setTimeout(done, input.sourcePath.endsWith('0.mp4') ? 60 : 150));
        if (input.sourcePath.endsWith('0.mp4')) throw new ProjectStoreError('It changed.');
        return await copyAssetFile(input, onBytes);
      } finally { running -= 1; }
    });
    const { run, project, projects, folder } = await setup(copy);
    await expect(run()).rejects.toThrow('It changed.');
    expect(most).toBe(2);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(running).toBe(0);
    await expect(readdir(await folder())).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await projects.open(project.id))!.assets).toEqual([]);
  });
});

describe('copying on a thread of its own', () => {
  const thread = async (): Promise<CopyAssetFile> => {
    const outfile = join(directory, 'worker.cjs');
    await build({ entryPoints: [join(process.cwd(), 'src/main/assetCopyWorker.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, logLevel: 'silent' });
    return copyOnThread(outfile, 0);
  };

  it('copies the same bytes and counts each of them twice, once copied and once checked', async () => {
    const copy = await thread(), bytes = Buffer.from(Array.from({ length: 2_500_000 }, (_, index) => index % 251)), sourcePath = join(directory, 'a.mp4'), destinationDirectory = join(directory, 'to');
    await writeFile(sourcePath, bytes); await mkdir(destinationDirectory);
    let counted = 0;
    const destinationPath = join(destinationDirectory, 'original.mp4');
    expect(await copy({ sourcePath, destinationDirectory, destinationPath, maximumBytes: 10_000_000, expectedBytes: bytes.length }, more => { counted += more; })).toBe(bytes.length);
    expect(counted).toBe(bytes.length * 2);
    const hash = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
    expect(hash(await readFile(destinationPath))).toBe(hash(bytes));
  });

  it('passes on why a file was refused or could not be read', async () => {
    const copy = await thread(), sourcePath = join(directory, 'a.mp4');
    await writeFile(sourcePath, Buffer.alloc(2_000));
    const input = { sourcePath, destinationDirectory: directory, destinationPath: join(directory, 'b.mp4'), maximumBytes: 1_000, expectedBytes: 2_000 };
    await expect(copy(input)).rejects.toBeInstanceOf(ProjectStoreError);
    await expect(copy({ ...input, sourcePath: join(directory, 'gone.mp4') })).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(copyOnThread(join(directory, 'missing.cjs'), 0)(input)).rejects.toThrow();
  });
});
