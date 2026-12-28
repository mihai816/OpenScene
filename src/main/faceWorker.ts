import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import type * as Runtime from 'onnxruntime-common';
import { FACE_SIDE, readFaces, type ColourFrame, type Face, type FaceNetworks } from './faceReader';

export const FACE_MODEL_FILES = { detector: 'face_detection_yunet_2023mar_any_size.onnx', recogniser: 'face_recognition_sface_2021dec.onnx' } as const;
export type FaceWorkerRequest = { readonly id: number; readonly frame: ColourFrame; readonly lying: boolean };
export type FaceWorkerAnswer = { readonly id: number; readonly faces: readonly Face[] } | { readonly id: number; readonly error: string };

/**
 * One core for each worker. Several side by side are quicker than one that shares its work out.
 *
 * The native runtime is over three times as fast, but there is none for Macs with an Intel processor. The other one runs everywhere.
 */
async function openRuntime(preferNative: boolean): Promise<{ readonly ort: typeof Runtime; readonly options: Runtime.InferenceSession.SessionOptions }> {
  if (preferNative) {
    try { return { ort: whole(await import('onnxruntime-node')), options: { intraOpNumThreads: 1, interOpNumThreads: 1, executionMode: 'sequential' } }; }
    catch { /* No native files for this computer. */ }
  }
  const ort = whole(await import('onnxruntime-web'));
  ort.env.wasm.numThreads = 1;
  return { ort, options: { executionProviders: ['wasm'] } };
}
/** A CommonJS package arrives with everything under `default`. */
const whole = (module: unknown): typeof Runtime => { const { default: inner } = module as { readonly default?: typeof Runtime }; return inner?.InferenceSession ? inner : module as typeof Runtime; };

export async function loadFaceNetworks(directory: string, preferNative = true): Promise<FaceNetworks> {
  const { ort, options } = await openRuntime(preferNative);
  const load = async (name: string) => await ort.InferenceSession.create(await readFile(join(directory, name)), { ...options, graphOptimizationLevel: 'all', logSeverityLevel: 3 });
  const [detector, recogniser] = [await load(FACE_MODEL_FILES.detector), await load(FACE_MODEL_FILES.recogniser)];
  const [face, numbers] = [recogniser.inputNames[0]!, recogniser.outputNames[0]!];
  return {
    detect: async ({ width, height, values }) => {
      const answer = await detector.run({ [detector.inputNames[0]!]: new ort.Tensor('float32', values, [1, 3, height, width]) });
      return Object.fromEntries(Object.entries(answer).map(([name, tensor]) => [name, tensor.data as Float32Array]));
    },
    recognise: async values => Float32Array.from((await recogniser.run({ [face]: new ort.Tensor('float32', values, [1, 3, FACE_SIDE, FACE_SIDE]) }))[numbers]!.data as Float32Array)
  };
}

const port = parentPort, directory: unknown = (workerData as { readonly faceModels?: unknown } | null)?.faceModels;
if (port && typeof directory === 'string') {
  const networks = loadFaceNetworks(directory);
  // Every request reports the failure itself.
  networks.catch(() => undefined);
  port.on('message', ({ id, frame, lying }: FaceWorkerRequest) => {
    void (async () => {
      try { port.postMessage({ id, faces: await readFaces(frame, await networks, lying) } satisfies FaceWorkerAnswer); }
      catch (error) { port.postMessage({ id, error: error instanceof Error ? error.message : 'Faces could not be read.' } satisfies FaceWorkerAnswer); }
    })();
  });
}
