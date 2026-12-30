import type { ReactElement } from 'react';
import { CLIP_PANEL_RANGES, PANEL_SIDES, type ClipPanel, type PanelArea } from '../../../shared/clipPanel';
import { useI18n } from '../i18n';
import { PropertyGroup, PropertyRow } from './InspectorControls';

const ROW_COUNTS = [2, 3, 4] as const;
const COLUMNS: readonly { readonly name: string; readonly area: PanelArea }[] = [
  { name: 'Left half', area: { x: 0, y: 0, width: 1 / 2, height: 1 } }, { name: 'Right half', area: { x: 1 / 2, y: 0, width: 1 / 2, height: 1 } },
  { name: 'Left third', area: { x: 0, y: 0, width: 1 / 3, height: 1 } }, { name: 'Middle third', area: { x: 1 / 3, y: 0, width: 1 / 3, height: 1 } }, { name: 'Right third', area: { x: 2 / 3, y: 0, width: 1 / 3, height: 1 } }
];
const SIDE_NAMES = { left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom' } as const;
const FRAMING = [
  { key: 'focusX', label: 'Left / right', name: 'Panel framing left to right', min: 0, max: 1 },
  { key: 'focusY', label: 'Up / down', name: 'Panel framing top to bottom', min: 0, max: 1 },
  { key: 'zoom', label: 'Zoom', name: 'Panel zoom', min: CLIP_PANEL_RANGES.zoom.min, max: CLIP_PANEL_RANGES.zoom.max }
] as const;

const columnOf = (area: PanelArea): string => COLUMNS.find(column => (['x', 'y', 'width', 'height'] as const).every(side => Math.abs(column.area[side] - area[side]) < 0.002))?.name ?? 'own';

/** Puts the selected clip in one part of the frame, such as a row of a stacked layout, and frames it there. */
export function ClipPanelControls({ panel, onChange }: {
  readonly panel: ClipPanel | undefined;
  readonly onChange: (panel: ClipPanel | undefined) => void;
}): ReactElement {
  const { t } = useI18n();
  const start: ClipPanel = panel ?? { row: 1, rows: 3, focusX: 0.5, focusY: 0.5, zoom: 1 };
  return (
    <PropertyGroup title="Panel" {...(panel ? { onReset: () => onChange({ ...panel, focusX: 0.5, focusY: 0.5, zoom: 1 }) } : {})}>
      <PropertyRow label="Layout">
        <select className="os-ui-input" aria-label="Panel layout" title={t('Show this clip in a part of the frame, next to clips on other video tracks.')} value={panel?.area ? columnOf(panel.area) : panel?.rows ?? 0}
          onChange={event => {
            const { area: _area, ...inRows } = start, column = COLUMNS.find(({ name }) => name === event.currentTarget.value), rows = Number(event.currentTarget.value);
            if (column) { onChange({ ...start, area: column.area }); return; }
            onChange(rows === 0 ? undefined : { ...inRows, rows, row: Math.min(start.row, rows) });
          }}>
          <option value={0}>Full frame</option>
          {ROW_COUNTS.map(rows => <option key={rows} value={rows}>{rows} rows</option>)}
          {COLUMNS.map(({ name }) => <option key={name} value={name}>{t(name)}</option>)}
          {panel?.area && columnOf(panel.area) === 'own' && <option value="own">{t('Own place')}</option>}
        </select>
      </PropertyRow>
      {panel && !panel.area && <>
        <PropertyRow label="Row">
          <select className="os-ui-input" aria-label="Panel row" value={panel.row} onChange={event => onChange({ ...panel, row: Number(event.currentTarget.value) })}>
            {Array.from({ length: panel.rows }, (_, index) => index + 1).map(row => (
              <option key={row} value={row}>{row === 1 ? 'Top' : row === panel.rows ? 'Bottom' : panel.rows === 3 ? 'Middle' : `Row ${row}`}</option>
            ))}
          </select>
        </PropertyRow>
        <PropertyRow label={t('Width')}>
          <select className="os-ui-input" aria-label={t('Panel width')} title={t('Two rows with a left and a right half show four videos two by two.')} value={panel.half ?? ''}
            onChange={event => { const { half: _half, ...whole } = panel, side = event.currentTarget.value; onChange(side === 'left' || side === 'right' ? { ...whole, half: side } : whole); }}>
            <option value="">{t('Whole row')}</option>
            <option value="left">{t('Left half')}</option>
            <option value="right">{t('Right half')}</option>
          </select>
        </PropertyRow>
      </>}
      {panel && <>
        {(['enter', 'leave'] as const).map(end => (
          <PropertyRow key={end} label={t(end === 'enter' ? 'Slides in from' : 'Slides out to')}>
            <select className="os-ui-input" aria-label={t(end === 'enter' ? 'Panel slides in from' : 'Panel slides out to')} title={t('The panel glides over the picture below it. Keep a clip on the track below for that moment.')} value={panel[end] ?? ''}
              onChange={event => { const { [end]: _side, ...still } = panel, side = PANEL_SIDES.find(name => name === event.currentTarget.value); onChange(side ? { ...still, [end]: side } : still); }}>
              <option value="">{t('Stands still')}</option>
              {PANEL_SIDES.map(side => <option key={side} value={side}>{t(SIDE_NAMES[side])}</option>)}
            </select>
          </PropertyRow>
        ))}
        {FRAMING.map(({ key, label, name, min, max }) => (
          <PropertyRow key={key} label={label}>
            <input className="property-slider" type="range" aria-label={name} min={min} max={max} step={0.01} value={panel[key]}
              onChange={event => onChange({ ...panel, [key]: Number(event.currentTarget.value) })} />
            <span className="property-value-chip">{Math.round(panel[key] * 100)}%</span>
          </PropertyRow>
        ))}
      </>}
    </PropertyGroup>
  );
}
