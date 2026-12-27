import type { SourceSize } from './clipFraming';
import { clipPanelRect } from './clipPanel';
import type { ClipEffects } from './timelineTypes';

/**
 * Bringing out shape and texture, such as the lines between muscles.
 *
 * Both amounts add back the difference between the picture's brightness and a
 * blurred copy of it. `definition` uses a wide blur, so it deepens the shading
 * around a muscle; `sharpness` uses a narrow one, for veins and fibres. Plain
 * contrast cannot do this: it darkens every shadow in the frame alike.
 *
 * Only brightness moves, so skin keeps its colour. Blur sizes are a share of the
 * picture's short side, so a clip looks the same at any resolution, and the same
 * in the preview's small pane as in the exported file.
 */
const LAYERS = [
  { key: 'definition', radius: 0.025, gain: 1.2 },
  { key: 'sharpness', radius: 0.0012, gain: 1.5 }
] as const;

type Size = { readonly width: number; readonly height: number };
type DetailLayer = { readonly sigma: number; readonly gain: number };

const number = (value: number): string => Number(value.toFixed(4)).toString();

/** What each amount means for a picture whose short side is this many pixels. */
function detailLayers(effects: ClipEffects, shortSidePx: number): readonly DetailLayer[] {
  if (!(shortSidePx > 0)) return [];
  return LAYERS.flatMap(({ key, radius, gain }) => {
    const amount = effects[key] ?? 0;
    return amount > 0 ? [{ sigma: radius * shortSidePx, gain: amount * gain }] : [];
  });
}

/** The short side of a clip's picture once it is drawn at `scale`, or filling its row. */
export function pictureShortSide(effects: ClipEffects, source: SourceSize | null | undefined, frame: Size, scale: number): number {
  const width = source?.width, height = source?.height;
  // Never measured: the picture most likely fits the frame.
  if (!width || !height) return Math.min(frame.width, frame.height);
  if (effects.panel === undefined) return Math.min(width, height) * scale;
  const row = clipPanelRect(effects.panel, frame);
  return Math.min(width, height) * Math.max(row.width / width, row.height / height) * effects.panel.zoom;
}

/** One link of a filter chain. `label` keeps its inner streams apart from every other clip's. */
export function clipDetailFfmpegFilters(effects: ClipEffects, shortSidePx: number, label: string, picture?: Size | null): readonly string[] {
  const layers = detailLayers(effects, shortSidePx);
  if (layers.length === 0) return [];
  const names = layers.map((_, index) => `${label}-${index}`);
  const weights = [1 + layers.reduce((sum, layer) => sum + layer.gain, 0), ...layers.map((layer) => -layer.gain)];
  // A wide blur keeps nothing that a quarter-size copy lacks, and there it costs a sixteenth.
  // The copy must come back at exactly the same size, so this needs the picture's size.
  const small = picture ? `scale=${picture.width}:${picture.height},` : '';
  const blurred = (sigma: number): string => picture && sigma >= 12
    ? `scale=iw/4:ih/4:flags=area,gblur=sigma=${number(sigma / 4)}:planes=1,scale=${picture.width}:${picture.height}:flags=bicubic`
    : `gblur=sigma=${number(sigma)}:planes=1`;
  return [
    // Only the brightness plane is blurred. The other planes stay equal in every
    // copy and the weights add up to one, so mixing hands them back unchanged.
    [
      `${small}format=yuva444p,split=${layers.length + 1}[${label}]${names.map((name) => `[${name}]`).join('')}`,
      ...layers.map((layer, index) => `[${names[index]}]${blurred(layer.sigma)}[${names[index]}-soft]`),
      `[${label}]${names.map((name) => `[${name}-soft]`).join('')}mix=inputs=${layers.length + 1}:weights='${weights.map(number).join(' ')}':scale=1`
    ].join(';'),
    'format=rgba'
  ];
}

/** The filter the preview uses, named after its settings so clips that share them share it. */
export function clipDetailSvg(effects: ClipEffects, shortSidePx: number): { readonly id: string; readonly layers: readonly DetailLayer[] } | null {
  const layers = detailLayers(effects, shortSidePx).map(({ sigma, gain }) => ({ sigma: Number(sigma.toFixed(2)), gain: Number(gain.toFixed(3)) }));
  if (layers.length === 0) return null;
  return { id: `clip-detail-${layers.map(({ sigma, gain }) => `${sigma}-${gain}`).join('-').replaceAll('.', '_')}`, layers };
}
