import { execFile } from 'node:child_process';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { createEmptyAiProjectDocument } from '../src/shared/aiProjectDomain';
import { DEFAULT_CLIP_EFFECTS, PROJECT_SCHEMA_VERSION, TIMELINE_SCHEMA_VERSION, type LocalProjectSnapshot } from '../src/shared/timelineTypes';

const run = promisify(execFile);
let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'openscene-left-out-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const project = (leftOut?: readonly { startMs: number; endMs: number }[]) => ({ schemaVersion: PROJECT_SCHEMA_VERSION, id: 'project_01', name: 'Gym', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', ai: createEmptyAiProjectDocument(),
  assets: [{ id: 'gym', displayName: 'gym.mp4', projectRelativePath: 'assets/gym/original.mp4', kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 3_000, width: 160, height: 90 }, ...(leftOut ? { leftOut } : {}), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }],
  timeline: { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], tracks: [{ id: 'v', kind: 'video', name: 'V', clips: [{ id: 'c', assetId: 'gym', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 3_000, sourceDurationMs: 3_000, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: [] }] }] } }) as unknown as LocalProjectSnapshot;

it('leaves the marked part out of the exported file and nothing else', async context => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') return context.skip();
  // Somebody in red is there from second 1 to 2.
  const source = join(root, 'gym.mp4');
  await run(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'color=green:size=160x90:rate=30:duration=3', '-vf', "drawbox=color=red:t=fill:enable='gte(t,1)*lt(t,2)'", '-pix_fmt', 'yuv420p', source]);
  let shown = project(), count = 0;
  const work: Promise<void>[] = [], service = new ExportIpcService({ projects: { open: async () => shown }, jobs: new ExportJobStore({ createId: () => `export_${++count}` }), exportsRoot: join(root, 'exports'),
    assets: { openPlaybackSource: async () => ({ file: await open(source, 'r'), filePath: source, mimeType: 'video/mp4', byteLength: (await stat(source)).size }) }, discoverFfmpeg: async () => ffmpeg, runInBackground: task => { work.push(task()); } });
  /** For every frame of the file, whether it is red. */
  const exported = async (leftOut?: readonly { startMs: number; endMs: number }[]): Promise<readonly boolean[]> => {
    shown = project(leftOut);
    const started = await service.startExportJob({ projectId: shown.id, width: 160, height: 90, frameRate: 30 });
    if (!started.ok) throw new Error(started.error.message);
    await Promise.all(work);
    const { stdout } = await run(ffmpeg.executablePath, ['-v', 'error', '-i', join(root, 'exports', `${started.value.id}.mp4`), '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer' });
    return Array.from({ length: stdout.length / 3 }, (_, frame) => stdout[frame * 3]! > stdout[frame * 3 + 1]!);
  };
  expect((await exported()).filter(Boolean)).toHaveLength(30);
  const without = await exported([{ startMs: 1_000, endMs: 2_000 }]);
  expect(without.filter(Boolean)).toEqual([]);
  expect(Math.abs(without.length - 60)).toBeLessThanOrEqual(1);
  shown = project([{ startMs: 0, endMs: 3_000 }]);
  expect(await service.startExportJob({ projectId: shown.id })).toMatchObject({ ok: false, error: { code: 'EXPORT_REFUSED', message: expect.stringContaining('Remove people') } });
}, 90_000);
