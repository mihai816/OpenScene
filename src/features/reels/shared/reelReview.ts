import { hasAllowedKeys, isPlainRecord } from '../../../shared/timelineValidationPrimitives';

/** What a critical viewer says about a finished edit. An opinion from still pictures, never a forecast of views. */
export type ReelReview = {
  readonly score: number;
  readonly works: string;
  readonly problems: readonly { readonly timeMs: number; readonly what: string; readonly fix: string }[];
};
export type ReelReviewInput = { readonly projectId: string; readonly modelId: string; readonly ollamaBaseUrl?: string };

/** A review looks at about this much. A longer edit is reviewed from its opening, which is what decides. */
export const REVIEW_LIMIT_MS = 90_000;
const PICTURES = 16;

export function parseReelReviewInput(value: unknown): ReelReviewInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['projectId', 'modelId', 'ollamaBaseUrl'])) return null;
  const text = (item: unknown, limit: number): boolean => typeof item === 'string' && item.length > 0 && item.length <= limit;
  return text(value.projectId, 128) && text(value.modelId, 300) && (value.ollamaBaseUrl === undefined || text(value.ollamaBaseUrl, 500)) ? value as ReelReviewInput : null;
}

/** The first moment and the last, close together where people decide to stay, and even in between. */
export function reviewTimes(durationMs: number): readonly number[] {
  const end = Math.min(durationMs, REVIEW_LIMIT_MS) - 60, early = [0, 500, 1_000, 1_600].filter(ms => ms < end);
  const from = early.at(-1) ?? 0, rest = PICTURES - early.length;
  return [...new Set([...early, ...Array.from({ length: rest }, (_, index) => Math.round(from + (end - from) * (index + 1) / rest))].filter(ms => ms >= 0))].sort((left, right) => left - right);
}

const sentence = (value: unknown, limit: number): string => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
/** Nothing when the answer holds no usable opinion. */
export function parseReelReview(content: unknown, timesMs: readonly number[]): ReelReview | null {
  let answer: unknown;
  try { answer = typeof content === 'string' ? JSON.parse(content) : null; } catch { return null; }
  if (!isPlainRecord(answer) || typeof answer.score !== 'number' || !Number.isFinite(answer.score) || !Array.isArray(answer.problems)) return null;
  const problems = answer.problems.flatMap(item => {
    if (!isPlainRecord(item)) return [];
    const timeMs = Number.isInteger(item.picture) ? timesMs[item.picture as number - 1] : undefined, what = sentence(item.what, 220), fix = sentence(item.fix, 220);
    return timeMs === undefined || !what || !fix ? [] : [{ timeMs, what, fix }];
  }).slice(0, 3);
  return { score: Math.round(Math.max(0, Math.min(100, answer.score))), works: sentence(answer.works, 220), problems };
}
