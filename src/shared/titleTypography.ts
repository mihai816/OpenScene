export const TITLE_FONT_FAMILIES = ['sans', 'heavy', 'serif', 'mono', 'korean'] as const;
export type BuiltInTitleFont = (typeof TITLE_FONT_FAMILIES)[number];
/** A font file the user added. Its id is made from the name and content, never a path. */
export type CustomTitleFontFamily = `custom-${string}`;
export type CustomTitleFont = { readonly family: CustomTitleFontFamily; readonly label: string };
export type TitleFontFamily = BuiltInTitleFont | CustomTitleFontFamily;
export type TitleFontWeight = 'regular' | 'bold';
export type TitleFontKey = `${TitleFontFamily}:${TitleFontWeight}`;
export const TITLE_FONT_LABELS: Readonly<Record<BuiltInTitleFont, string>> = { sans: 'Sans serif', heavy: 'Heavy condensed', serif: 'Serif', mono: 'Monospace', korean: 'Korean sans' };
export type TitleShadow = { readonly color: string; readonly opacity: number; readonly offsetX: number; readonly offsetY: number };
export const DEFAULT_TITLE_SHADOW: TitleShadow = Object.freeze({ color: '#000000', opacity: 0, offsetX: 4, offsetY: 4 });
export type TitleFontRequest = { readonly family: TitleFontFamily; readonly weight: TitleFontWeight };
export type TitleFontData = TitleFontRequest & { readonly base64: string };

export function isCustomTitleFont(value: unknown): value is CustomTitleFontFamily {
  return typeof value === 'string' && /^custom-[a-z0-9-]{1,64}$/.test(value);
}
export function customTitleFontFamily(label: string, contentHash: string): CustomTitleFontFamily {
  const name = label.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '');
  return `custom-${name || 'font'}-${contentHash.slice(0, 8)}`;
}
export function isTitleFontFamily(value: unknown): value is TitleFontFamily {
  return TITLE_FONT_FAMILIES.some(family => family === value) || isCustomTitleFont(value);
}
export const UNKNOWN_TITLE_FONT = `Choose a font from ${TITLE_FONT_FAMILIES.join(', ')}, or the id of a font the user added.`;
/** What to say when a project uses an added font this computer does not have. */
export function missingTitleFont(family: CustomTitleFontFamily): string {
  const name = family.slice('custom-'.length).replace(/-[0-9a-f]{8}$/, '').replaceAll('-', ' ');
  return `The added font "${name}" is not on this computer. Add the same font file under Text, Typography, or choose another font.`;
}
export function parseTitleFontRequest(value: unknown): TitleFontRequest | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const request = value as Record<string, unknown>;
  return Object.keys(request).length === 2 && isTitleFontFamily(request.family) && (request.weight === 'regular' || request.weight === 'bold')
    ? { family: request.family, weight: request.weight } : null;
}
export function parseTitleShadow(value: unknown): TitleShadow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const shadow = value as Record<string, unknown>;
  if (Object.keys(shadow).length !== 4 || typeof shadow.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(shadow.color)
    || typeof shadow.opacity !== 'number' || !Number.isFinite(shadow.opacity) || shadow.opacity < 0 || shadow.opacity > 1
    || typeof shadow.offsetX !== 'number' || !Number.isSafeInteger(shadow.offsetX) || Math.abs(shadow.offsetX) > 100
    || typeof shadow.offsetY !== 'number' || !Number.isSafeInteger(shadow.offsetY) || Math.abs(shadow.offsetY) > 100) return null;
  return { color: shadow.color, opacity: shadow.opacity, offsetX: shadow.offsetX, offsetY: shadow.offsetY };
}
export function titleFontCssFamily(family: TitleFontFamily): string { return `OpenScene ${family}`; }
export function titleFontNativeFamily(family: TitleFontFamily, platform: string): string {
  if (platform === 'ios') return family === 'serif' ? 'Georgia' : family === 'mono' ? 'Courier' : 'System';
  return family === 'serif' ? 'serif' : family === 'mono' ? 'monospace' : 'sans-serif';
}
export function titleShadowColor(shadow: TitleShadow): string {
  return `${shadow.color}${Math.round(shadow.opacity * 255).toString(16).padStart(2, '0')}`;
}
