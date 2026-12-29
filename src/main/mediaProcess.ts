import { spawn } from 'node:child_process';
import { localProcesses } from './localProcesses';

const OUTPUT_LIMIT_BYTES = 262_144;
const DEFAULT_TIMEOUT_MS = 120_000;

export class MediaProcessError extends Error {
  constructor(readonly kind: 'runtime-unavailable' | 'invalid-media' | 'resource-limit' | 'cancelled') { super(kind); }
}
/** No shell, no stdin, bounded buffers/time, no child diagnostics exposed across IPC. */
export function runMediaProcess(executable: string, args: readonly string[], signal: AbortSignal, timeoutMs: number = DEFAULT_TIMEOUT_MS): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new MediaProcessError('cancelled')); return; }
    const child = localProcesses.launch(() => spawn(executable, [...args], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    let stdout = '', stderr = '', bytes = 0;
    let failure: MediaProcessError | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = (kind: MediaProcessError['kind']) => {
      if (failure) return;
      failure = new MediaProcessError(kind);
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 500);
    };
    const abort = () => stop('cancelled');
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(() => stop('resource-limit'), timeoutMs);
    const collect = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
      bytes += chunk.length;
      if (bytes > OUTPUT_LIMIT_BYTES) { stop('resource-limit'); return; }
      if (stream === 'stdout') stdout += chunk.toString('utf8'); else stderr += chunk.toString('utf8');
    };
    child.stdout.on('data', (chunk: Buffer) => collect(chunk, 'stdout'));
    child.stderr.on('data', (chunk: Buffer) => collect(chunk, 'stderr'));
    child.once('error', () => { failure ??= new MediaProcessError('runtime-unavailable'); });
    child.once('close', code => {
      clearTimeout(timer); if (killTimer) clearTimeout(killTimer);
      signal.removeEventListener('abort', abort);
      if (failure) reject(failure);
      else if (code !== 0) reject(new MediaProcessError('invalid-media'));
      else resolve({ stdout, stderr });
    });
  });
}
