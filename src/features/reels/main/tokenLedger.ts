import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FootageModel } from '../../../main/footageIndex';
import { addTokens, NO_TOKENS, type TokenUse } from '../../../shared/tokenUse';
import type { ReelTokenCall, ReelTokenStep } from '../shared/reelTokens';

/** Which step a question belongs to. A model that is not counted is used as it is. */
export const forStep = (model: FootageModel, step: ReelTokenStep): FootageModel => model.forStep?.(step) ?? model;

/** The same model, with every question counted under the step that asked it. */
export function countedModel(model: FootageModel, onCall: (call: ReelTokenCall) => void): { readonly model: FootageModel; /** Waits for questions that were stopped and are still ending. */ readonly settled: () => Promise<unknown> } {
  const open = new Set<Promise<unknown>>();
  const at = (step: ReelTokenStep): FootageModel => ({ ...model, forStep: next => at(next as ReelTokenStep), handle: { ...model.handle, invoke: (messages, options) => { const asked = question(step, messages, options), end = asked.catch(() => undefined).finally(() => open.delete(end)); open.add(end); return asked; } } });
  const question = async (step: ReelTokenStep, ...[messages, options]: Parameters<FootageModel['handle']['invoke']>): Promise<Awaited<ReturnType<FootageModel['handle']['invoke']>>> => {
    const started = Date.now(), blocks = messages.flatMap(({ content }) => typeof content === 'string' ? [{ type: 'text', text: content }] : content as readonly { readonly type?: string; readonly text?: unknown; readonly image_url?: unknown }[]);
    const pictures = blocks.flatMap(({ image_url: image }) => image === undefined ? [] : [typeof image === 'string' ? image : String((image as { readonly url?: unknown }).url ?? '')]);
    const told: TokenUse[] = [];
    let answered = false;
    try {
      const reply = await model.handle.invoke(messages, { ...options, onTokens: use => { told.push(use); } });
      answered = true;
      // A model on this computer says it in the answer itself.
      const said = reply.usage_metadata as { readonly input_tokens: number; readonly output_tokens: number } | undefined;
      if (!told.length && said) told.push({ ...NO_TOKENS, fresh: said.input_tokens, output: said.output_tokens });
      return reply;
    } finally {
      onCall({ step, ms: Date.now() - started, answered, pictures: pictures.length, pictureKb: Math.round(pictures.reduce((sum, picture) => sum + picture.length, 0) * 0.75 / 1024), letters: blocks.reduce((sum, block) => sum + (typeof block.text === 'string' ? block.text.length : 0), 0), use: addTokens(told) });
    }
  };
  return { model: at('other'), settled: () => Promise.all(open) };
}

/** One reel that was asked for: how much there was to look at, and what each question used. No names, words or pictures. */
export type TokenRun = {
  readonly at: string; readonly format: string; readonly model: string; readonly state: 'done' | 'failed' | 'cancelled'; readonly ms: number;
  readonly versions: number; readonly clips: number; readonly footageSeconds: number; readonly reelSeconds: readonly number[]; readonly calls: readonly ReelTokenCall[];
};
export const TOKEN_HISTORY = 'token-use.jsonl', MOST_BYTES = 2_000_000;

/** Kept on this computer, to see over time what a reel costs and whether a change helped. */
export async function rememberTokens(directory: string, run: TokenRun): Promise<void> {
  if (run.calls.length === 0) return;
  const file = join(directory, TOKEN_HISTORY);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // The older half goes when it has grown large, after hundreds of reels.
  if (((await stat(file).catch(() => null))?.size ?? 0) > MOST_BYTES) {
    const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean);
    await writeFile(file, `${lines.slice(Math.ceil(lines.length / 2)).join('\n')}\n`, { mode: 0o600 });
  }
  await appendFile(file, `${JSON.stringify(run)}\n`, { mode: 0o600 });
}
