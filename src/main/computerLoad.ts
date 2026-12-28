import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';

const SAMPLE_MS = 1_000, CPU_BUSY = 0.75, GPU_BUSY = 0.6;

const totals = (): { idle: number; all: number } => cpus().reduce((sum, { times }) => ({ idle: sum.idle + times.idle, all: sum.all + times.user + times.nice + times.sys + times.idle + times.irq }), { idle: 0, all: 0 });

/** Null without an NVIDIA card. A game can fill the graphics card and leave the processor half free. */
function graphicsLoad(): Promise<number | null> {
  return new Promise(resolve => {
    execFile('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 3_000 }, (error, stdout) => {
      const loads = error ? [] : stdout.split(/\r?\n/u).map(line => line.trim()).filter(Boolean).map(Number).filter(Number.isFinite);
      resolve(loads.length ? Math.max(...loads) / 100 : null);
    });
  });
}

/** Whether something else, such as a game, needs this computer more than background work does. */
export async function computerIsBusy(signal?: AbortSignal): Promise<boolean> {
  const before = totals();
  await delay(SAMPLE_MS, undefined, signal ? { signal } : {});
  const after = totals(), all = after.all - before.all;
  if (all > 0 && 1 - (after.idle - before.idle) / all > CPU_BUSY) return true;
  return (await graphicsLoad() ?? 0) > GPU_BUSY;
}
