import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { downloadCloudVideoResult, isPublicAddress, type DownloadTransport } from '../src/features/ai-video/main/publicDownload';
vi.mock('node:https', () => ({ request: vi.fn(() => { throw new Error('EXTERNAL_NETWORK_FORBIDDEN'); }) }));

const directories: string[] = [];
afterEach(async () => { vi.useRealTimers(); await Promise.all(directories.splice(0).map(p => rm(p, { recursive: true, force: true }))); });
async function directory() { const d = await mkdtemp(join(tmpdir(), 'public-download-')); directories.push(d); return d; }
const url = 'https://cdn.video-provider.com/private/result.mp4?signature=never-render';
function fixture(bytes: Uint8Array): DownloadTransport {
  return { resolve: vi.fn(async () => ['93.184.216.34']), open: vi.fn(async () => ({ status: 200, mimeType: 'video/mp4', contentLength: bytes.byteLength,
    remoteAddress: '93.184.216.34', body: (async function* () { yield bytes; })(), close: vi.fn() })) };
}
describe('downloading a generated video', () => {
  it.each(['http://cdn.video-provider.com/x', 'https://user:password@cdn.video-provider.com/x', 'https://cdn.video-provider.com:444/x', 'https://127.0.0.1/x'])('rejects unsafe URL %s before transport', async bad => {
    const d = await directory(), t = fixture(Buffer.from('x'));
    await expect(downloadCloudVideoResult(bad, join(d, 'out.mp4'), new AbortController().signal, t)).rejects.toThrow('RESULT_DOWNLOAD_REJECTED');
    expect(t.open).not.toHaveBeenCalled(); expect(await readdir(d)).toEqual([]);
  });
  it.each(['127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '198.18.0.1', '224.0.0.1', '::1', '::ffff:127.0.0.1'])('rejects private/reserved DNS %s', async address => {
    expect(isPublicAddress(address)).toBe(false); const d = await directory(), t = fixture(Buffer.from('x'));
    t.resolve = async () => ['93.184.216.34', address];
    await expect(downloadCloudVideoResult(url, join(d, 'out.mp4'), new AbortController().signal, t)).rejects.toThrow(); expect(t.open).not.toHaveBeenCalled();
  });
  it.each(['redirect', 'rebinding', 'wrong-mime', 'oversize', 'truncated', 'stream-error'])('cleans up %s and hides URL/path', async failure => {
    const d = await directory(), t = fixture(Buffer.from('small-payload')), original = t.open;
    t.open = async (...args) => {
      const r = await original(...args);
      if (failure === 'redirect') return { ...r, status: 302 };
      if (failure === 'rebinding') return { ...r, remoteAddress: '127.0.0.1' };
      if (failure === 'wrong-mime') return { ...r, mimeType: 'text/html' };
      if (failure === 'oversize') return { ...r, contentLength: 100_000_001 };
      if (failure === 'truncated') return { ...r, contentLength: 100 };
      return { ...r, body: (async function* () { yield Buffer.from('partial'); throw new Error(url); })() };
    };
    await expect(downloadCloudVideoResult(url, join(d, 'out.mp4'), new AbortController().signal, t)).rejects.toThrow('RESULT_DOWNLOAD_REJECTED');
    expect(await readdir(d)).toEqual([]);
  });
  it('aborts a stalled stream and deletes its partial file', async () => {
    const d = await directory(), t = fixture(Buffer.from('first')), controller = new AbortController(), opened = t.open;
    t.open = async (...args) => ({ ...await opened(...args), contentLength: null, body: (async function* () { yield Buffer.from('partial'); controller.abort(); await new Promise(() => {}); })() });
    await expect(downloadCloudVideoResult(url, join(d, 'out.mp4'), controller.signal, t)).rejects.toThrow(); expect(await readdir(d)).toEqual([]);
  });
});
