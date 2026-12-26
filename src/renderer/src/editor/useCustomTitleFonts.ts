import { useEffect, useState } from 'react';
import type { CustomTitleFont } from '../../../shared/titleTypography';

/** Tells open previews to try again: a font a project was missing may be here now. */
export const TITLE_FONTS_CHANGED = 'openscene-title-fonts-changed';

export function useCustomTitleFonts(): { readonly fonts: readonly CustomTitleFont[]; readonly error: string; readonly add: () => Promise<CustomTitleFont | null> } {
  const [fonts, setFonts] = useState<readonly CustomTitleFont[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const refresh = (): void => {
      void window.videoTool.listTitleFonts().then(response => { if (active && response.ok) setFonts(response.value); }).catch(() => undefined);
    };
    refresh();
    window.addEventListener(TITLE_FONTS_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(TITLE_FONTS_CHANGED, refresh); };
  }, []);
  const add = async (): Promise<CustomTitleFont | null> => {
    setError('');
    try {
      const response = await window.videoTool.addTitleFont();
      if (!response.ok) { setError(response.error.message); return null; }
      if (response.value) window.dispatchEvent(new Event(TITLE_FONTS_CHANGED));
      return response.value;
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return null; }
  };
  return { fonts, error, add };
}
