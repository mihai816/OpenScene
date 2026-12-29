import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { runMediaProcess } from '../src/main/mediaProcess';
import { detectVideoSceneCuts } from '../src/main/videoSceneDetection';

it('kills and settles cancelled, timed out and excessive-output children', async () => {
  const controller = new AbortController();
  const child = runMediaProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], controller.signal);
  controller.abort(); await expect(child).rejects.toMatchObject({ kind: 'cancelled' });
  await expect(runMediaProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], new AbortController().signal, 30)).rejects.toMatchObject({ kind: 'resource-limit' });
  await expect(runMediaProcess(process.execPath, ['-e', 'process.stdout.write("x".repeat(300000))'], new AbortController().signal)).rejects.toMatchObject({ kind: 'resource-limit' });
  await expect(runMediaProcess('/not/an/executable', [], new AbortController().signal)).rejects.toMatchObject({ kind: 'runtime-unavailable' });
});

it('finds a scene change in a real video and refuses a remote playlist without opening its address', async context => {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') { context.skip(); return; }
  const root = await mkdtemp(join(tmpdir(), 'media-process-'));
  let requests = 0;
  const server = createServer((_request, response) => { requests += 1; response.end('unexpected'); });
  try {
    const signal = new AbortController().signal;
    const source = join(root, 'source ; $(unsafe).mp4');
    await runMediaProcess(ffmpeg.executablePath, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=160x90:r=10:d=1', '-f', 'lavfi', '-i', 'color=white:s=160x90:r=10:d=1',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'mpeg4', source], signal);
    expect(await detectVideoSceneCuts(ffmpeg.executablePath, source, 2_000, signal)).toEqual([1_000]);

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Fixture server unavailable.');
    const playlist = join(root, 'source.m3u8');
    await writeFile(playlist, `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:${address.port}/must-not-request.ts\n#EXT-X-ENDLIST\n`);
    await expect(detectVideoSceneCuts(ffmpeg.executablePath, playlist, 2_000, signal)).rejects.toMatchObject({ kind: 'invalid-media' });
    expect(requests).toBe(0);
  } finally {
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
