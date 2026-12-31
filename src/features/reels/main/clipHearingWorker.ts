import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { openRuntime } from '../../../main/onnxRuntime';
import { SOUND_KINDS, type SoundKind } from '../shared/clipSounds';

/** Which of the 521 sounds that YAMNet knows belong to what an editor asks about. */
const CLASSES: Readonly<Record<SoundKind, readonly number[]>> = {
  talk: [0, 1, 2, 3, 6, 9], laughter: [13, 15, 16, 17, 18], cheering: [58, 61, 62], music: [132], water: [282, 286, 287, 288, 289, 438, 439, 440], engine: [300, 301, 309, 310, 320, 337, 343, 347],
  knock: [454, 460, 461, 462, 463], birds: [106, 107, 108], wind: [277, 279]
};
const SOUNDS = 521;
export type HearingRequest = { readonly id: number; readonly samples: Float32Array };
export type Heard = Readonly<Record<SoundKind, readonly number[]>>;
export type HearingAnswer = { readonly id: number; readonly heard: Heard } | { readonly id: number; readonly error: string };

/** What is heard in a piece of sound with 16,000 samples a second, one value for every half second. */
export async function loadHearing(modelPath: string, preferNative = true): Promise<(samples: Float32Array) => Promise<Heard>> {
  const { ort, options } = await openRuntime(preferNative), network = await ort.InferenceSession.create(await readFile(modelPath), { ...options, graphOptimizationLevel: 'all', logSeverityLevel: 3 });
  const [wave, scores] = [network.inputNames[0]!, network.outputNames[0]!];
  return async samples => {
    const data = (await network.run({ [wave]: new ort.Tensor('float32', samples, [samples.length]) }, [scores]))[scores]!.data as Float32Array;
    return Object.fromEntries(SOUND_KINDS.map(kind => [kind, Array.from({ length: data.length / SOUNDS }, (_, row) => Math.round(Math.max(...CLASSES[kind].map(index => data[row * SOUNDS + index]!)) * 100) / 100)])) as unknown as Heard;
  };
}

const port = parentPort, model: unknown = (workerData as { readonly soundModel?: unknown } | null)?.soundModel;
if (port && typeof model === 'string') {
  const network = loadHearing(model);
  // Every request reports the failure itself.
  network.catch(() => undefined);
  port.on('message', ({ id, samples }: HearingRequest) => {
    void (async () => {
      try { port.postMessage({ id, heard: await (await network)(samples) } satisfies HearingAnswer); }
      catch (error) { port.postMessage({ id, error: error instanceof Error ? error.message : 'The sound could not be read.' } satisfies HearingAnswer); }
    })();
  });
}
