import { fontCandidates } from '../shared/titleFont';
import { isCustomTitleFont, missingTitleFont, parseTitleFontRequest, type TitleFontData, type TitleFontRequest } from '../shared/titleTypography';
import type { ApiResponse } from '../shared/models';
import { customTitleFonts, readFontFile } from './customTitleFonts';
import { fail, ok } from './ipcResponses';

/** Only allowlisted system fonts and fonts the user added cross the bridge. Paths and directory access stay here. */
export async function readTitleFontFile({ family, weight }: TitleFontRequest): Promise<{ readonly path: string; readonly bytes: Uint8Array } | null> {
  if (isCustomTitleFont(family)) return customTitleFonts.read(family);
  for (const path of fontCandidates(process.platform, weight, family)) {
    // System CJK collections include many faces (Apple SD Gothic Neo is ~53 MiB).
    // Keep ordinary faces at 16 MiB and allowlisted collections at 64 MiB.
    const bytes = await readFontFile(path, (path.endsWith('.ttc') ? 64 : 16) * 1024 * 1024);
    if (bytes) return { path, bytes };
  }
  return null;
}
export async function readTitleFontData(input: unknown): Promise<ApiResponse<TitleFontData>> {
  const request = parseTitleFontRequest(input);
  if (!request) return fail('INVALID_INPUT', 'Choose a supported title font and weight.');
  const file = await readTitleFontFile(request);
  return file ? ok({ ...request, base64: Buffer.from(file.bytes).toString('base64') })
    : fail('FONT_UNAVAILABLE', isCustomTitleFont(request.family) ? missingTitleFont(request.family) : 'The selected system font is unavailable on this machine. Choose another family.');
}
