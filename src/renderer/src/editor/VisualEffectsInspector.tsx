import { useI18n } from '../i18n';
import { Fragment, type ReactElement } from 'react';
import { clipDurationMs } from '../../../shared/timelineClipGeometry';
import { MUSCLE_LOOKS, selectedVisualEffect, VISUAL_EFFECT_PRESETS, visualEffectValues } from '../../../shared/visualEffectPresets';
import { CLIP_EFFECT_RANGES, DEFAULT_CLIP_EFFECTS, type ClipEffects } from '../../../shared/timelineTypes';
import { NEUTRAL_COLOUR } from '../../../shared/clipColour';
import { clipDetailSvg } from '../../../shared/clipDetail';
import { ClipDetailFilter } from './ClipDetailFilter';
import { gradeCssFilter } from './clipEffectControls';
import { ClipMotionControls } from './ClipMotionControls';
import { PropertyGroup, PropertyRow } from './InspectorControls';
import type { TimelineEditorController } from './useTimelineEditor';

const ADJUSTMENTS = [
  { key: 'brightness', label: 'Brightness', step: 0.01 },
  { key: 'contrast', label: 'Contrast', step: 0.01 },
  { key: 'saturation', label: 'Saturation', step: 0.01 },
  { key: 'definition', label: 'Definition', step: 0.01, hint: 'Deepens the shading between muscles.' },
  { key: 'sharpness', label: 'Sharpness', step: 0.01, hint: 'Brings out veins and fine detail.' },
  { key: 'deflicker', label: 'Remove flicker', step: 0.05, hint: 'Evens out lamps that flicker or change colour. You see it in the exported video, not in the preview.' },
  { key: 'hue', label: 'Hue', step: 1 },
  { key: 'blur', label: 'Gaussian blur', step: 1 }
] as const;

const NEUTRAL_ADJUSTMENTS = { ...NEUTRAL_COLOUR, blur: 0, definition: 0, sharpness: 0, deflicker: 0 };

const LOOK_GROUPS = [
  { label: 'Visual effect presets', presets: VISUAL_EFFECT_PRESETS.filter(preset => !MUSCLE_LOOKS.includes(preset.id)) },
  { label: 'Muscle definition', presets: VISUAL_EFFECT_PRESETS.filter(preset => MUSCLE_LOOKS.includes(preset.id)) }
] as const;
/** Short side of a preset's thumbnail, in CSS pixels. Larger than drawn, so a wide blur still shows. */
const THUMBNAIL_SIDE = 90;

export function VisualEffectsInspector({ editor }: { readonly editor: TimelineEditorController }): ReactElement {
  const { t } = useI18n();
  const selectedClip = editor.selectedClip;
  const effects: Partial<ClipEffects> = selectedClip?.clip.effects ?? {};
  const selected = selectedVisualEffect(effects);
  return <section aria-label="Visual effects">
    {selectedClip && effects.panel === undefined && (
      <ClipMotionControls
        effects={effects}
        durationMs={clipDurationMs(selectedClip.clip)}
        onChange={editor.updateSelectedClipEffects}
        resetKey={`${editor.project?.id}/${selectedClip.clip.id}`}
        disabled={editor.isBusy}
      />
    )}
    <PropertyGroup title={t("Filters")} onReset={() => editor.updateSelectedClipEffects(visualEffectValues('original'))}>
      <p className="inspector-help">{t("Choose a look and adjust its strength for this clip.")}</p>
      {LOOK_GROUPS.map(({ label, presets }) => <Fragment key={label}>
      {presets.some(preset => MUSCLE_LOOKS.includes(preset.id)) && <p className="inspector-help effect-preset-heading">{t(label)}</p>}
      <div className="effect-preset-grid" role="group" aria-label={t(label)}>
        {presets.map(preset => {
          const values = visualEffectValues(preset.id);
          const muscle = MUSCLE_LOOKS.includes(preset.id);
          const detail = clipDetailSvg({ ...DEFAULT_CLIP_EFFECTS, ...values }, THUMBNAIL_SIDE);
          return <button key={preset.id} type="button" className="effect-preset" aria-label={t(preset.label)}
            aria-pressed={selected?.id === preset.id} title={t(preset.description)}
            onClick={() => editor.updateSelectedClipEffects(values)}>
            {detail && <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}><ClipDetailFilter detail={detail} /></svg>}
            <span className="effect-preset__scene" data-scene={muscle ? 'torso' : undefined} aria-hidden="true" style={{ filter: `${detail ? `url(#${detail.id}) ` : ''}${gradeCssFilter(values)}` }}><i /><b /></span>
            <span>{t(preset.label)}</span>
          </button>;
        })}
      </div>
      </Fragment>)}
      <PropertyRow label={t("Strength")}>
        <input className="property-slider" type="range" aria-label={t("Strength")} min={1} max={100} step={1}
          disabled={!selected || selected.id === 'original'} value={selected ? Math.round(selected.amount * 100) : 100}
          onChange={event => { if (selected) editor.updateSelectedClipEffects(visualEffectValues(selected.id, Number(event.currentTarget.value) / 100)); }} />
        <span className="property-value-chip">{selected ? `${Math.round(selected.amount * 100)}%` : t("Custom")}</span>
      </PropertyRow>

    </PropertyGroup>
    <PropertyGroup title={t("Adjustments")} onReset={() => editor.updateSelectedClipEffects(NEUTRAL_ADJUSTMENTS)}>
      {ADJUSTMENTS.map(({ key, label, step, ...adjustment }) => {
        const value = effects[key] ?? NEUTRAL_ADJUSTMENTS[key];
        const { min, max } = CLIP_EFFECT_RANGES[key];
        return <PropertyRow key={key} label={t(label)}>
          <input className="property-slider" type="range" aria-label={t(label)} title={'hint' in adjustment ? t(adjustment.hint) : undefined} min={min} max={max} step={step} value={value}
            onChange={event => editor.updateSelectedClipEffects({ [key]: Number(event.currentTarget.value) })} />
          <span className="property-value-chip">{value.toFixed(step === 1 ? 0 : 2)}</span>
        </PropertyRow>;
      })}
    </PropertyGroup>
  </section>;
}
