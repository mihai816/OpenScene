import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HumanMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { createAgentChatModel } from '../src/main/agentChatModel';
import type { AgentChatModelOptions } from '../src/main/agentChatGraph';
import { LocalThinkingLimitError } from '../src/main/ollamaDiscovery';
import { DEFAULT_THINKING_LIMIT_SECONDS, normalizeThinkingLimitSeconds } from '../src/shared/ollamaModels';

type Script = { readonly firstTokenAfterMs?: number; readonly thinkForMs: number; readonly answerForMs?: number };

/** A stand-in Ollama server that thinks, then answers, one token every 10 ms. */
async function ask(script: Script, options: AgentChatModelOptions) {
  let body: { think?: boolean } = {};
  let closedEarly = false;
  const server = createServer(async (request, reply) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    body = JSON.parse(text);
    reply.on('close', () => { closedEarly = !reply.writableFinished; });
    reply.writeHead(200, { 'content-type': 'application/x-ndjson' });
    reply.flushHeaders();
    const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    const send = (message: object, done = false) => reply.write(`${JSON.stringify({ model: 'm', created_at: '2026-01-01T00:00:00Z', message: { role: 'assistant', content: '', ...message }, done, ...(done ? { done_reason: 'stop' } : {}) })}\n`);
    const stream = async (ms: number, message: object) => { for (const end = Date.now() + ms; Date.now() < end && !reply.destroyed;) { send(message); await wait(10); } };
    await wait(script.firstTokenAfterMs ?? 0);
    if (body.think !== false) await stream(script.thinkForMs, { thinking: 'hm ' });
    send({ content: 'Done.' });
    await stream(script.answerForMs ?? 0, { content: ' more' });
    if (!reply.destroyed) { send({}, true); reply.end(); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const model = createAgentChatModel([])({ modelId: 'local_ollama/test:latest', ollamaBaseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      openAiAuthMode: undefined, reasoningEffort: undefined });
    const outcome = await Promise.resolve(model.invoke([new HumanMessage('hi')], options)).then(reply => ({ text: String(reply.content) }), (error: unknown) => ({ error }));
    await new Promise(resolve => setTimeout(resolve, 30));
    return { ...outcome, think: body.think, closedEarly };
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

describe('local model thinking limit', () => {
  it('stops a reply that only thinks, and closes the request so the model stops working', async () => {
    const result = await ask({ thinkForMs: 5000 }, { localOllamaThinkingLimitMs: 150 });
    expect(result).toMatchObject({ error: expect.any(LocalThinkingLimitError), closedEarly: true });
  });

  it('leaves loading time and a long answer alone', async () => {
    const result = await ask({ firstTokenAfterMs: 500, thinkForMs: 40, answerForMs: 500 }, { localOllamaThinkingLimitMs: 300 });
    expect(result).toMatchObject({ text: expect.stringContaining('Done.'), closedEarly: false });
  });

  it('turns thinking off for a retry, and has no limit unless one is set', async () => {
    expect(await ask({ thinkForMs: 5000 }, { localOllamaThink: false, localOllamaThinkingLimitMs: 50 })).toMatchObject({ text: 'Done.', think: false });
    expect(await ask({ thinkForMs: 300 }, {})).toMatchObject({ text: 'Done.', think: undefined });
  });

  it('reports the user pressing Stop as a stop, not as the limit', async () => {
    const result = await ask({ thinkForMs: 5000 }, { localOllamaThinkingLimitMs: 4000, signal: AbortSignal.timeout(100) });
    expect((result as { error: unknown }).error).toBeInstanceOf(Error);
    expect((result as { error: unknown }).error).not.toBeInstanceOf(LocalThinkingLimitError);
  });

  it('accepts only sensible settings', () => {
    expect([0, 90, 1, 1e9].map(normalizeThinkingLimitSeconds)).toEqual([0, 90, 10, 3600]);
    expect([undefined, null, '60', -5, Number.NaN].map(normalizeThinkingLimitSeconds)).toEqual(Array(5).fill(DEFAULT_THINKING_LIMIT_SECONDS));
  });
});
