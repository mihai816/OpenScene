import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { claudeTokenUse } from '../src/main/claudeTokenUse';
import type { FootageModel } from '../src/main/footageIndex';
import { countedModel, forStep, rememberTokens, TOKEN_HISTORY } from '../src/features/reels/main/tokenLedger';
import { reelTokens, type ReelTokenCall } from '../src/features/reels/shared/reelTokens';
import { addTokens, allTokens, NO_TOKENS } from '../src/shared/tokenUse';

const begins = { type: 'stream_event', event: { type: 'message_start', message: { usage: { input_tokens: 2, cache_creation_input_tokens: 2726, cache_read_input_tokens: 100, output_tokens: 25 } } } };
const ends = { type: 'stream_event', event: { type: 'message_delta', usage: { input_tokens: 2, cache_creation_input_tokens: 2726, cache_read_input_tokens: 100, output_tokens: 953, output_tokens_details: { thinking_tokens: 400 } } } };

describe('what Claude Code says it used', () => {
  it('takes the exact end of a run, with every model that took part', () => {
    const used = claudeTokenUse();
    for (const event of [begins, ends, { type: 'result', total_cost_usd: 0.25, usage: { input_tokens: 1 }, modelUsage: {
      'claude-opus-5-6': { inputTokens: 2, outputTokens: 953, cacheReadInputTokens: 100, cacheCreationInputTokens: 2726, thinkingTokens: 400 }, other: { inputTokens: 10, outputTokens: 5 } } }]) used.see(event);
    expect(used.total()).toEqual({ fresh: 12, cacheWrite: 2726, cacheRead: 100, output: 958, thinking: 400, costUsd: 0.25 });
  });
  it('still knows what a stopped run had read', () => {
    const used = claudeTokenUse();
    expect(used.total()).toBeNull();
    used.see(begins);
    expect(used.total()).toEqual({ fresh: 2, cacheWrite: 2726, cacheRead: 100, output: 25, thinking: 0, costUsd: null, partial: true });
    // The same answer goes on, and is not counted twice. A second answer is added.
    used.see(ends);
    used.see(begins);
    expect(used.total()).toMatchObject({ cacheWrite: 5452, output: 978, thinking: 400, partial: true });
  });
  it('does not trip over lines it does not know', () => {
    const used = claudeTokenUse();
    for (const event of [null, 'x', [], { type: 'result' }, { type: 'stream_event', event: null }]) used.see(event);
    expect(used.total()).toEqual({ ...NO_TOKENS, costUsd: null });
  });
});

describe('the tokens of a reel', () => {
  const use = { fresh: 10, cacheWrite: 1_000, cacheRead: 200, output: 300, thinking: 100, costUsd: 0.02 };
  const model: FootageModel = { identity: 'm', handle: { invoke: async (messages, options) => {
    options?.onTokens?.(use);
    if (String(messages.at(-1)!.content).includes('fail')) throw new Error('cut off');
    return new AIMessage('{}');
  } } };

  it('counts every question under its step, also one that failed', async () => {
    const calls: ReelTokenCall[] = [], { model: counted, settled } = countedModel(model, call => calls.push(call));
    await forStep(counted, 'clips').handle.invoke([new SystemMessage('abc'), new HumanMessage({ content: [{ type: 'text', text: 'de' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] })]);
    await expect(forStep(counted, 'plan').handle.invoke([new HumanMessage('fail')])).rejects.toThrow('cut off');
    await counted.handle.invoke([new HumanMessage('x')]);
    await settled();
    expect(calls.map(({ step, answered, pictures, letters }) => [step, answered, pictures, letters])).toEqual([['clips', true, 1, 5], ['plan', false, 0, 4], ['other', true, 0, 1]]);
    const total = reelTokens(calls);
    expect(total).toMatchObject({ calls: 3, cacheWrite: 3_000, output: 900 });
    expect(total.costUsd).toBeCloseTo(0.06);
    expect(allTokens(total)).toBe(4_530);
    expect(total.steps.map(({ step, calls: asked, failed }) => [step, asked, failed])).toEqual([['clips', 1, 0], ['plan', 1, 1], ['other', 1, 0]]);
  });
  it('leaves a model alone that nobody counts', () => { expect(forStep(model, 'clips')).toBe(model); });
  it('says nothing about the price when no price is known', () => { expect(addTokens([NO_TOKENS, NO_TOKENS]).costUsd).toBeNull(); });

  it('keeps a history without what was asked', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'openscene-tokens-'));
    try {
      const run = { at: '2026-01-01T00:00:00.000Z', format: 'directed', model: 'm', state: 'done' as const, ms: 5, versions: 1, clips: 2, footageSeconds: 30, reelSeconds: [20], calls: [{ step: 'plan' as const, ms: 1, answered: true, pictures: 0, pictureKb: 0, letters: 9, use }] };
      await rememberTokens(directory, { ...run, calls: [] });
      await rememberTokens(directory, run);
      await rememberTokens(directory, run);
      expect((await readFile(join(directory, TOKEN_HISTORY), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as unknown)).toEqual([run, run]);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
