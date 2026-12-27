import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { readSharpness } from '../src/main/motionProfile';

it('finds the part of a clip in which the subject goes out of focus', async () => {
  const found = await discoverFfmpeg();
  if (found.kind === 'unavailable') throw new Error(found.reason);
  const root = await mkdtemp(join(tmpdir(), 'openscene-sharp-')), file = join(root, 'soft.mp4');
  try {
    // Sharp for two seconds, then soft.
    await promisify(execFile)(found.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=4', '-vf', "gblur=sigma=8:enable='gte(t,2)'", '-pix_fmt', 'yuv420p', file]);
    const { fromMs, values } = await readSharpness(found.executablePath, file, 2_000, new AbortController().signal);
    const mean = (part: readonly number[]): number => part.reduce((sum, value) => sum + value, 0) / part.length;
    expect(fromMs).toBe(0);
    expect(values.length).toBeGreaterThanOrEqual(46);
    expect(mean(values.slice(4, 20))).toBeGreaterThan(0.8);
    expect(mean(values.slice(28, 44))).toBeLessThan(0.3);
  } finally { await rm(root, { recursive: true, force: true }); }
}, 30_000);
