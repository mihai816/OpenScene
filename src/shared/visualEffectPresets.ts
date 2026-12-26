import type { ClipEffects } from './timelineTypes';

const LOOK_KEYS = ['brightness', 'contrast', 'saturation', 'definition', 'sharpness'] as const;
type LookValues = Required<Pick<ClipEffects, (typeof LOOK_KEYS)[number]>>;
const NEUTRAL_LOOK: LookValues = { brightness: 0, contrast: 1, saturation: 1, definition: 0, sharpness: 0 };

export const VISUAL_EFFECT_PRESETS = [
  { id: 'original', label: 'Original', description: 'Neutral colour adjustments.', brightness: 0, contrast: 1, saturation: 1, definition: 0, sharpness: 0 },
  { id: 'monochrome', label: 'Black & white', description: 'Remove colour while preserving brightness.', brightness: 0, contrast: 1, saturation: 0, definition: 0, sharpness: 0 },
  { id: 'vivid', label: 'Vivid', description: 'Stronger colour and a little more contrast.', brightness: 0, contrast: 1.15, saturation: 1.35, definition: 0, sharpness: 0 },
  { id: 'soft', label: 'Soft', description: 'Gentler contrast with a lighter picture.', brightness: 0.06, contrast: 0.85, saturation: 0.9, definition: 0, sharpness: 0 },
  { id: 'dramatic', label: 'Dramatic', description: 'Deeper shadows and stronger contrast.', brightness: -0.04, contrast: 1.35, saturation: 0.85, definition: 0, sharpness: 0 },
  { id: 'low-light', label: 'Low light', description: 'Darken the picture and soften colours.', brightness: -0.16, contrast: 1.1, saturation: 0.55, definition: 0, sharpness: 0 },
  { id: 'high-key', label: 'High key', description: 'Brighten the picture while retaining contrast.', brightness: 0.18, contrast: 1.2, saturation: 0.95, definition: 0, sharpness: 0 },
  { id: 'faded', label: 'Faded', description: 'Lifted shadows and restrained colour.', brightness: 0.08, contrast: 0.75, saturation: 0.65, definition: 0, sharpness: 0 },
  { id: 'muscle-pop', label: 'Muscle pop', description: 'Clearer muscle lines with natural skin.', brightness: -0.01, contrast: 1.04, saturation: 1.05, definition: 0.5, sharpness: 0.25 },
  { id: 'shredded', label: 'Shredded', description: 'Hard cuts and veins with muted colour.', brightness: -0.03, contrast: 1.1, saturation: 0.82, definition: 0.9, sharpness: 0.6 },
  { id: 'stage-light', label: 'Stage light', description: 'Lit muscles against a darker gym.', brightness: -0.1, contrast: 1.35, saturation: 1.05, definition: 0.55, sharpness: 0.3 },
  { id: 'iron', label: 'Iron', description: 'Gritty black and white with deep muscle lines.', brightness: -0.05, contrast: 1.25, saturation: 0, definition: 0.8, sharpness: 0.45 }
] as const;
/** Looks made for training footage, which the editor lists apart from the plain colour ones. */
export const MUSCLE_LOOKS: readonly VisualEffectPresetId[] = ['muscle-pop', 'shredded', 'stage-light', 'iron'];
export type VisualEffectPresetId = (typeof VISUAL_EFFECT_PRESETS)[number]['id'];

const lookValues = (value: (key: (typeof LOOK_KEYS)[number]) => number): LookValues =>
  Object.fromEntries(LOOK_KEYS.map(key => [key, value(key)])) as LookValues;

/** Persist measured values, so every existing preview and exporter uses the same look. */
export function visualEffectValues(id: VisualEffectPresetId, amount = 1): LookValues {
  const preset = VISUAL_EFFECT_PRESETS.find(entry => entry.id === id);
  if (!preset || !Number.isFinite(amount) || amount < 0 || amount > 1) throw new Error('Invalid visual effect preset or amount.');
  // Adding zero turns -0 into 0, which would otherwise be a different saved value.
  return lookValues(key => NEUTRAL_LOOK[key] + (preset[key] - NEUTRAL_LOOK[key]) * amount + 0);
}

/** Derive selection from saved values, including Undo and edits made on the other surface. */
export function selectedVisualEffect(effects: Partial<ClipEffects>): { readonly id: VisualEffectPresetId; readonly amount: number } | null {
  const actual = lookValues(key => effects[key] ?? NEUTRAL_LOOK[key]);
  for (const preset of VISUAL_EFFECT_PRESETS) {
    const component = LOOK_KEYS.find(key => preset[key] !== NEUTRAL_LOOK[key]);
    const amount = component ? (actual[component] - NEUTRAL_LOOK[component]) / (preset[component] - NEUTRAL_LOOK[component]) : 1;
    if (amount <= 0 || amount > 1 + 1e-6) continue;
    const bounded = Math.min(1, amount);
    const expected = visualEffectValues(preset.id, bounded);
    if (LOOK_KEYS.every(key => Math.abs(expected[key] - actual[key]) < 1e-6)) return { id: preset.id, amount: bounded };
  }
  return null;
}
