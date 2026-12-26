import { resolvedTitleStyle } from '../shared/captionStyle';
import { unsupportedFontCharacters } from '../shared/fontGlyphCoverage';
import type { TimelineTitle } from '../shared/timelineTypes';
import { FILTER_LIST_ARGS, escapeFontPath, supportsDrawtext } from '../shared/titleFont';
import { isCustomTitleFont, missingTitleFont, type TitleFontFamily, type TitleFontKey } from '../shared/titleTypography';
import { ExportAssetStagingError } from './exportAssetStaging';
import { runFfmpegPreparationProbe } from './ffmpegEncoders';
import { readTitleFontFile } from './titleFontData';
import { FFMPEG_CAPTION_UNAVAILABLE } from './ffmpegCaptionReadiness';

export type TimelineTitleFonts = {
  readonly titleFontPaths: ReadonlyMap<TitleFontKey, string>;
  readonly titleFontBytes: ReadonlyMap<TitleFontKey, Uint8Array>;
};

/**
 * Fonts `drawtext` can use for these titles, or a refusal that names what is missing.
 *
 * Two things have to hold and neither is guaranteed by an FFmpeg the user
 * supplied: the build has to carry libfreetype, and the machine has to have a
 * font where one is expected. Saying which of the two failed is the difference
 * between a fixable message and a mysterious export.
 */
export async function prepareTimelineTitleFonts(executablePath: string, titles: readonly TimelineTitle[]): Promise<TimelineTitleFonts> {
  const titleFontPaths = new Map<TitleFontKey, string>();
  const titleFontBytes = new Map<TitleFontKey, Uint8Array>();
  for (const title of titles) {
    const style = resolvedTitleStyle(title);
    const family: TitleFontFamily = style.fontFamily ?? 'sans';
    const key: TitleFontKey = `${family}:${style.fontWeight}`;
    if (!titleFontPaths.has(key)) {
      const probe = await runFfmpegPreparationProbe(executablePath, FILTER_LIST_ARGS);
      if (!supportsDrawtext(probe.exitCode === 0 ? probe.stdout : '')) throw new ExportAssetStagingError(FFMPEG_CAPTION_UNAVAILABLE);
      const file = await readTitleFontFile({ family, weight: style.fontWeight });
      if (!file) throw new ExportAssetStagingError(isCustomTitleFont(family) ? missingTitleFont(family) : `No ${style.fontWeight} system font could be found on this machine to draw titles with.`);
      titleFontPaths.set(key, escapeFontPath(file.path));
      titleFontBytes.set(key, file.bytes);
    }
    const missing = unsupportedFontCharacters(titleFontBytes.get(key)!, title.text);
    if (missing === null || missing.length) throw new ExportAssetStagingError('The selected font cannot render all title characters. Choose a font that supports this text, such as Korean sans for Hangul.');
  }
  return { titleFontPaths, titleFontBytes };
}
