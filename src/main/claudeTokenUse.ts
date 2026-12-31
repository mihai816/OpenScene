import { addTokens, type TokenUse } from '../shared/tokenUse';

const record = (value: unknown): Readonly<Record<string, unknown>> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const count = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
const dollars = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const fromUsage = (value: unknown): TokenUse => {
  const usage = record(value);
  return { fresh: count(usage.input_tokens), cacheWrite: count(usage.cache_creation_input_tokens), cacheRead: count(usage.cache_read_input_tokens), output: count(usage.output_tokens), thinking: count(record(usage.output_tokens_details).thinking_tokens), costUsd: null };
};

/**
 * Follows what one run of Claude Code uses. The last line of a run says it exactly. A run that is stopped never gets that
 * far, but what it read was read all the same, and that is known from the moment an answer begins.
 */
export function claudeTokenUse(): { readonly see: (event: unknown) => void; readonly total: () => TokenUse | null } {
  const answers: TokenUse[] = [];
  let whole: TokenUse | null = null;
  return {
    see: value => {
      const event = record(value);
      if (event.type === 'result') {
        // One line for each model that took part. The plain usage beside it can leave out all but the last answer.
        const models = Object.values(record(event.modelUsage)).map(record), costUsd = dollars(event.total_cost_usd);
        const used = models.length ? addTokens(models.map(model => ({ fresh: count(model.inputTokens), cacheWrite: count(model.cacheCreationInputTokens), cacheRead: count(model.cacheReadInputTokens), output: count(model.outputTokens), thinking: count(model.thinkingTokens), costUsd: null }))) : fromUsage(event.usage);
        whole = { ...used, costUsd };
      }
      if (event.type !== 'stream_event') return;
      const part = record(event.event);
      if (part.type === 'message_start') answers.push(fromUsage(record(part.message).usage));
      if (part.type === 'message_delta' && answers.length && part.usage) {
        const before = answers.pop()!, now = fromUsage(part.usage);
        answers.push({ fresh: Math.max(before.fresh, now.fresh), cacheWrite: Math.max(before.cacheWrite, now.cacheWrite), cacheRead: Math.max(before.cacheRead, now.cacheRead), output: Math.max(before.output, now.output), thinking: Math.max(before.thinking, now.thinking), costUsd: null });
      }
    },
    total: () => whole ?? (answers.length ? { ...addTokens(answers), partial: true } : null)
  };
}
