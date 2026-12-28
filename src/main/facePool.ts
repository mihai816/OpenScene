import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import type { ColourFrame, Face } from './faceReader';
import type { FaceWorkerAnswer } from './faceWorker';

export type FacePool = {
  /** How many frames are looked at side by side. */
  readonly size: number;
  /** Takes the pixels over: the frame cannot be used afterwards. */
  read(frame: ColourFrame, lying: boolean): Promise<readonly Face[]>;
  close(): Promise<void>;
};

/** Half of the processor, so the app and FFmpeg have room. More than six wait for memory instead of working. */
export const facePoolSize = (cores = availableParallelism()): number => Math.min(6, Math.max(1, Math.floor(cores / 2)));

/** Looking for faces takes all of a core for minutes, so it never runs on the thread that keeps the windows alive. */
export function openFacePool(workerPath: string, modelDirectory: string, size = facePoolSize()): FacePool {
  type Waiting = { readonly resolve: (faces: readonly Face[]) => void; readonly reject: (error: Error) => void };
  const members = Array.from({ length: size }, () => ({ worker: new Worker(workerPath, { workerData: { faceModels: modelDirectory } }), waiting: new Map<number, Waiting>() }));
  let failure: Error | undefined, next = 0;
  const fail = (error: Error): void => {
    failure ??= error;
    for (const { waiting } of members) { for (const { reject } of waiting.values()) reject(failure); waiting.clear(); }
  };
  for (const { worker, waiting } of members) {
    worker.on('message', (answer: FaceWorkerAnswer) => {
      const asked = waiting.get(answer.id);
      waiting.delete(answer.id);
      if ('error' in answer) asked?.reject(new Error(answer.error)); else asked?.resolve(answer.faces);
    });
    worker.on('error', error => fail(error instanceof Error ? error : new Error('Face detection stopped.')));
    worker.on('exit', () => fail(new Error('Face detection stopped.')));
  }
  return {
    size,
    read: (frame, lying) => new Promise((resolve, reject) => {
      if (failure) { reject(failure); return; }
      const id = next++, { worker, waiting } = members.reduce((least, member) => member.waiting.size < least.waiting.size ? member : least);
      waiting.set(id, { resolve, reject });
      worker.postMessage({ id, frame, lying }, [frame.pixels.buffer as ArrayBuffer]);
    }),
    close: async () => { fail(new Error('Face detection was closed.')); await Promise.all(members.map(({ worker }) => worker.terminate())); }
  };
}
