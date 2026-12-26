import type { ClipEffects } from './timelineTypes';

/**
 * Making a green or blue screen transparent.
 *
 * A straight-line rule on purpose: how far the screen colour stands above the
 * average of the other two decides how clear a pixel is. The preview's SVG
 * filter and FFmpeg's channel mixer can both compute exactly that, so what the
 * editor shows is what the file contains.
 */
export const CHROMA_KEYS = ['none', 'green', 'blue'] as const;
export type ChromaKey = (typeof CHROMA_KEYS)[number];
export const DEFAULT_CHROMA_KEY_STRENGTH = 0.5;

export const isChromaKey = (value: unknown): value is ChromaKey => (CHROMA_KEYS as readonly unknown[]).includes(value);

type KeyRule = {
  readonly key: 'green' | 'blue';
  readonly strength: number;
  /** Alpha is `slope × (1 − 2 × excess) + intercept`, cut off at 0 and 1. */
  readonly slope: number;
  readonly intercept: number;
};

function keyRule(effects: ClipEffects): KeyRule | null {
  if (effects.chromaKey === undefined || effects.chromaKey === 'none') return null;
  const strength = effects.chromaKeyStrength ?? DEFAULT_CHROMA_KEY_STRENGTH;
  // Clear above `gone`, solid below `kept`, in between a soft edge.
  const gone = 0.45 - 0.35 * strength, kept = gone * 0.4, slope = 1 / (2 * (gone - kept));
  return { key: effects.chromaKey, strength, slope, intercept: -(1 - 2 * gone) * slope };
}

const number = (value: number): string => Number(value.toFixed(5)).toString();

export function chromaKeyFfmpegFilters(effects: ClipEffects): readonly string[] {
  const rule = keyRule(effects);
  if (rule === null) return [];
  const [green, blue] = rule.key === 'green' ? [-2, 1] : [1, -2];
  return [`colorchannelmixer=ar=1:ag=${green}:ab=${blue}:aa=1`, `lutrgb=a='clip(val*${number(rule.slope)}+${number(rule.intercept * 255)},0,255)'`];
}

/** The filter the preview uses, named after its settings so clips that share them share it. */
export function chromaKeySvg(effects: ClipEffects): { readonly id: string; readonly matrix: string } | null {
  const rule = keyRule(effects);
  if (rule === null) return null;
  const { slope, intercept } = rule, other = number(slope), screen = number(-2 * slope);
  const alpha = [other, ...(rule.key === 'green' ? [screen, other] : [other, screen]), number(slope), number(intercept)];
  return { id: `chroma-key-${rule.key}-${Math.round(rule.strength * 100)}`, matrix: `1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${alpha.join(' ')}` };
}
