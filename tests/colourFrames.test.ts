import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isStoredTurned, readColourFrames } from '../src/features/people/main/colourFrames';
import type { ColourFrame } from '../src/features/people/main/faceReader';

const run = (...args: string[]) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { windowsHide: true });
const available = run('-version').status === 0;

describe.skipIf(!available)('reading frames with FFmpeg', () => {
  let root: string; const signal = new AbortController().signal;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'openscene-frames-'));
    // Red above blue, for two seconds. The second file holds the same picture on its side, as phones store it.
    const picture = 'color=red:s=320x120:r=60:d=2[a];color=blue:s=320x120:r=60:d=2[b];[a][b]vstack';
    run('-filter_complex', picture, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'upright.mp4'));
    run('-filter_complex', `${picture},transpose=1`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(root, 'side.mp4'));
    run('-display_rotation', '90', '-i', join(root, 'side.mp4'), '-c', 'copy', join(root, 'turned.mp4'));
  });
  afterAll(() => { rmSync(root, { recursive: true, force: true }); });

  it('knows a video that is stored on its side', async () => {
    expect(await isStoredTurned('ffmpeg', join(root, 'upright.mp4'), signal)).toBe(false);
    expect(await isStoredTurned('ffmpeg', join(root, 'turned.mp4'), signal)).toBe(true);
  });

  for (const name of ['upright', 'turned']) it(`hands over every quarter second of an ${name} video the right way up`, { timeout: 30_000 }, async () => {
    const frames: ColourFrame[] = [];
    expect(await readColourFrames({ ffmpegPath: 'ffmpeg', filePath: join(root, `${name}.mp4`), signal, width: 320, height: 240, perSecond: 4 }, frame => { frames.push(frame); })).toBe(8);
    const colour = (x: number, y: number) => { const at = 3 * (y * 320 + x), [blue, , red] = frames[3]!.pixels.subarray(at, at + 3); return red! > blue! ? 'red' : 'blue'; };
    expect([colour(20, 20), colour(300, 20), colour(20, 220), colour(300, 220)]).toEqual(['red', 'red', 'blue', 'blue']);
  });

  it('says so when a file is not a video', async () => {
    await expect(readColourFrames({ ffmpegPath: 'ffmpeg', filePath: join(root, 'missing.mp4'), signal, width: 320, height: 240, perSecond: 4 }, () => {})).rejects.toThrow('could not read');
  });
});
