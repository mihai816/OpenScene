import type { EffectEasing } from './timelineTypes';

export function applyEasing(rawProgress: number, easing: EffectEasing = 'linear'): number {
  const t = Math.max(0, Math.min(1, Number.isFinite(rawProgress) ? rawProgress : 0));
  switch (easing) {
    case 'easeIn':
      return t * t;
    case 'easeOut':
      return 1 - (1 - t) * (1 - t);
    case 'easeInOut':
      return t * t * (3 - 2 * t);
    case 'linear':
    default:
      return t;
  }
}

export function buildFfmpegEasingExpr(progressExpr: string, easing: EffectEasing = 'linear'): string {
  const clamped = `min(1,max(0,${progressExpr}))`;
  switch (easing) {
    case 'easeIn':
      return `pow(${clamped},2)`;
    case 'easeOut':
      return `(1-pow(1-${clamped},2))`;
    case 'easeInOut':
      return `(pow(${clamped},2)*(3-2*${clamped}))`;
    case 'linear':
    default:
      return clamped;
  }
}
