/** What one answer of a model cost. The four counts never overlap: together they are everything that was read and written. */
export type TokenUse = {
  /** Read at the full price. */
  readonly fresh: number;
  /** Read, and kept for a later question. Costs more than reading it fresh, and pays only when the same beginning is sent again. */
  readonly cacheWrite: number;
  /** Read again from what was kept, at a small part of the price. */
  readonly cacheRead: number;
  /** Written by the model, including what it thought and did not show. */
  readonly output: number;
  /** The part of the output that was thinking. */
  readonly thinking: number;
  /** At list prices, in dollars. Null when the model does not say. */
  readonly costUsd: number | null;
  /** The answer was cut off, so the output is not complete here. */
  readonly partial?: boolean;
};

export const NO_TOKENS: TokenUse = { fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, thinking: 0, costUsd: null };
export const allTokens = ({ fresh, cacheWrite, cacheRead, output }: TokenUse): number => fresh + cacheWrite + cacheRead + output;
export function addTokens(uses: readonly TokenUse[]): TokenUse {
  return uses.reduce<TokenUse>((sum, use) => ({
    fresh: sum.fresh + use.fresh, cacheWrite: sum.cacheWrite + use.cacheWrite, cacheRead: sum.cacheRead + use.cacheRead, output: sum.output + use.output, thinking: sum.thinking + use.thinking,
    costUsd: sum.costUsd === null && use.costUsd === null ? null : (sum.costUsd ?? 0) + (use.costUsd ?? 0), ...(sum.partial || use.partial ? { partial: true } : {})
  }), NO_TOKENS);
}
