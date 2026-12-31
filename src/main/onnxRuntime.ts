import type * as Runtime from 'onnxruntime-common';

/**
 * Runs small networks on this computer. One core for each worker.
 *
 * The native runtime is over three times as fast, but there is none for Macs with an Intel processor. The other one runs everywhere.
 */
export async function openRuntime(preferNative: boolean): Promise<{ readonly ort: typeof Runtime; readonly options: Runtime.InferenceSession.SessionOptions }> {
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
