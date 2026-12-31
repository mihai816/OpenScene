/** What can be heard in a clip, and from when to when. It is found out on this computer. */
export const SOUND_KINDS = ['talk', 'laughter', 'cheering', 'music', 'water', 'engine', 'knock', 'birds', 'wind'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];
export type SoundSpan = { readonly kind: SoundKind; readonly fromMs: number; readonly toMs: number };

/** The network hears just under a second at a time, twice in that time. */
export const HEARD_STEP_MS = 480, HEARD_WINDOW_MS = 960;
/** From which share it counts, how long a pause may be inside it, and how short it can be. Music goes on under everything else, so it is judged over a longer time. */
const HEAR: Readonly<Record<SoundKind, { readonly from: number; readonly pauseMs: number; readonly leastMs: number; readonly around: number }>> = {
  talk: { from: 0.22, pauseMs: 1_000, leastMs: 900, around: 0 }, laughter: { from: 0.25, pauseMs: 600, leastMs: 400, around: 0 }, cheering: { from: 0.3, pauseMs: 1_000, leastMs: 400, around: 0 },
  music: { from: 0.14, pauseMs: 4_000, leastMs: 2_400, around: 4 }, water: { from: 0.25, pauseMs: 1_000, leastMs: 400, around: 0 }, engine: { from: 0.3, pauseMs: 1_500, leastMs: 900, around: 1 },
  knock: { from: 0.3, pauseMs: 400, leastMs: 400, around: 0 }, birds: { from: 0.3, pauseMs: 2_000, leastMs: 900, around: 1 }, wind: { from: 0.35, pauseMs: 1_500, leastMs: 1_400, around: 1 }
};

/** `scores` holds one value for each step of a clip. */
export function soundSpans(scores: Readonly<Record<SoundKind, readonly number[]>>, durationMs: number): readonly SoundSpan[] {
  return SOUND_KINDS.flatMap(kind => {
    const { from, pauseMs, leastMs, around } = HEAR[kind], list = scores[kind], spans: { kind: SoundKind; fromMs: number; toMs: number }[] = [];
    for (const index of list.keys()) {
      const near = list.slice(Math.max(0, index - around), index + around + 1);
      if (near.reduce((sum, value) => sum + value, 0) / near.length < from) continue;
      // What is heard in a window lies around its middle.
      const start = Math.max(0, index * HEARD_STEP_MS + (index === 0 ? 0 : 240)), end = Math.min(durationMs, index * HEARD_STEP_MS + HEARD_WINDOW_MS - (index === list.length - 1 ? 0 : 240)), before = spans.at(-1);
      if (before && start - before.toMs <= pauseMs) before.toMs = Math.max(before.toMs, end); else spans.push({ kind, fromMs: start, toMs: end });
    }
    return spans.filter(span => span.toMs - span.fromMs >= leastMs);
  }).sort((left, right) => left.fromMs - right.fromMs);
}

/** How much of a stretch of a clip has this sound, from 0 to 1. */
export function shareOf(kind: SoundKind, spans: readonly SoundSpan[] | undefined, fromMs: number, toMs: number): number {
  const heard = (spans ?? []).filter(span => span.kind === kind).reduce((sum, span) => sum + Math.max(0, Math.min(span.toMs, toMs) - Math.max(span.fromMs, fromMs)), 0);
  return toMs > fromMs ? Math.min(1, heard / (toMs - fromMs)) : 0;
}

const WORDS: Readonly<Record<SoundKind, string>> = { talk: 'talk', laughter: 'laughter', cheering: 'cheering', music: 'music of its own', water: 'water', engine: 'engine', knock: 'a knock', birds: 'birds', wind: 'wind noise' };
/** The sounds of a stretch in words for the director, or nothing. */
export function describeSounds(spans: readonly SoundSpan[] | undefined, fromMs: number, toMs: number): string {
  const inside = (spans ?? []).filter(span => Math.min(span.toMs, toMs) - Math.max(span.fromMs, fromMs) > 200), length = toMs - fromMs;
  return SOUND_KINDS.flatMap(kind => {
    const own = inside.filter(span => span.kind === kind);
    if (!own.length) return [];
    if (shareOf(kind, own, fromMs, toMs) > 0.85 && length > 2_000 && kind !== 'talk') return [`${WORDS[kind]} all the time`];
    // Talk is given beyond the moment, so that nobody is cut off in the middle.
    return [`${WORDS[kind]} ${own.slice(0, 4).map(span => `${((kind === 'talk' ? span.fromMs : Math.max(span.fromMs, fromMs)) / 1_000).toFixed(1)}-${((kind === 'talk' ? span.toMs : Math.min(span.toMs, toMs)) / 1_000).toFixed(1)} s`).join(', ')}`];
  }).join('; ');
}
