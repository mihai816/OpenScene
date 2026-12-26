import type { ReactElement } from 'react';
import { clipMaskOffset, CLIP_MASK_SIZE, DEFAULT_CLIP_MASK, MASK_CORNERS, MASK_WIDTH, maskInCorner, type ClipMask, type ClipMaskShape, type MaskCorner } from '../../../shared/clipMask';
import type { OutputFrame } from '../../../shared/outputFrame';
import type { ClipEffects } from '../../../shared/timelineTypes';
import { Button } from '../ui';
import { PropertyGroup, PropertyRow } from './InspectorControls';

const CORNER_LABELS: Readonly<Record<MaskCorner, string>> = { topLeft: 'Top left', topRight: 'Top right', bottomLeft: 'Bottom left', bottomRight: 'Bottom right' };
const FRAMING = [
  { key: 'size', label: 'Size', name: 'Shape size', min: CLIP_MASK_SIZE.min },
  { key: 'focusX', label: 'Across', name: 'Shape position across the picture', min: 0 },
  { key: 'focusY', label: 'Down', name: 'Shape position down the picture', min: 0 }
] as const;

/** Cut the picture to a circle or a rounded square, and send it to a corner. */
export function ClipMaskControls({ effects, source, frame, onChange }: {
  readonly effects: ClipEffects;
  readonly source: { readonly width?: number | undefined; readonly height?: number | undefined } | undefined;
  readonly frame: OutputFrame | null;
  readonly onChange: (effects: Partial<ClipEffects>) => void;
}): ReactElement {
  const { mask } = effects, size = source?.width && source.height ? { width: source.width, height: source.height } : null;
  const change = (next: ClipMask | undefined): void => {
    if (size === null) { onChange({ mask: next }); return; }
    // The shape brings its own middle, so the picture is moved to stay where it was.
    const before = clipMaskOffset(mask, size), after = clipMaskOffset(next, size);
    onChange({ mask: next, positionX: Math.round(effects.positionX + (after.x - before.x) * effects.scale), positionY: Math.round(effects.positionY + (after.y - before.y) * effects.scale) });
  };
  return <PropertyGroup title="Shape" {...(mask ? { onReset: () => change({ ...DEFAULT_CLIP_MASK, shape: mask.shape }) } : {})}>
    <PropertyRow label="Cut to"><select className="os-ui-input" aria-label="Clip shape" value={mask?.shape ?? 'none'} disabled={size === null}
      onChange={event => { const shape = event.currentTarget.value; change(shape === 'none' ? undefined : { ...DEFAULT_CLIP_MASK, ...mask, shape: shape as ClipMaskShape }); }}>
      <option value="none">Whole picture</option>
      <option value="circle">Circle</option>
      <option value="rounded">Rounded square</option>
    </select></PropertyRow>
    {mask && <>
      {FRAMING.map(({ key, label, name, min }) => <PropertyRow key={key} label={label}>
        <input className="property-slider" type="range" aria-label={name} min={min} max={1} step={0.01} value={mask[key]} onChange={event => change({ ...mask, [key]: Number(event.currentTarget.value) })} />
        <span className="property-value-chip">{Math.round(mask[key] * 100)}%</span>
      </PropertyRow>)}
      <div className="inspector-action-grid" role="toolbar" aria-label="Put the shape in a corner">
        {MASK_CORNERS.map(corner => <Button key={corner} className="inspector-action" disabled={size === null || frame === null}
          onClick={() => { if (size && frame) onChange(maskInCorner(mask, size, frame, corner, MASK_WIDTH.default)); }}>{CORNER_LABELS[corner]}</Button>)}
      </div>
    </>}
  </PropertyGroup>;
}
