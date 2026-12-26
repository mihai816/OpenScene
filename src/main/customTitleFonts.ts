import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { inspectTitleFont } from '../shared/fontGlyphCoverage';
import type { ApiResponse } from '../shared/models';
import { isPlainRecord } from '../shared/timelineValidationPrimitives';
import { customTitleFontFamily, isCustomTitleFont, type CustomTitleFont } from '../shared/titleTypography';
import { fail, ok } from './ipcResponses';

const MAX_FONT_BYTES = 16 * 1024 * 1024;
const MAX_FONTS = 100;
type StoredFont = CustomTitleFont & { readonly file: string };

/** Read the same handle that was measured, with one sentinel byte so a growing file is refused. */
export async function readFontFile(path: string, limit = MAX_FONT_BYTES): Promise<Uint8Array | null> {
  try {
    const file = await open(path, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || !Number.isSafeInteger(info.size) || info.size <= 0 || info.size > limit) return null;
      const bytes = Buffer.alloc(info.size + 1);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, null);
        if (bytesRead === 0) break;
        offset += bytesRead;
      }
      return offset === info.size ? bytes.subarray(0, offset) : null;
    } finally { await file.close(); }
  } catch { return null; }
}

/** FFmpeg on Windows crashes on a font path with other than plain letters, which a user name can put there. */
async function drawablePath(path: string, bytes: Uint8Array): Promise<string> {
  if (process.platform !== 'win32' || !/[^\x20-\x7e]/u.test(path)) return path;
  const directory = join(process.env.ProgramData ?? 'C:\\ProgramData', 'OpenScene', 'fonts'), copy = join(directory, basename(path));
  const existing = await readFontFile(copy);
  if (!existing || !Buffer.from(existing).equals(bytes)) await writeWhole(directory, copy, bytes);
  return copy;
}

async function writeWhole(directory: string, path: string, content: string | Uint8Array): Promise<void> {
  await mkdir(directory, { recursive: true });
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/**
 * Fonts the user added, copied into the app's own storage.
 *
 * A project saves only the family id. The id comes from the file's content, so
 * adding the same file on another computer makes the project complete again.
 */
export class CustomTitleFontStore {
  private directory: string | null = null;
  private fonts: readonly StoredFont[] = [];
  private work: Promise<unknown> = Promise.resolve();

  /** A missing or unreadable list counts as no fonts. */
  async load(directory: string): Promise<void> {
    this.directory = directory;
    try {
      const saved: unknown = JSON.parse(await readFile(join(directory, 'fonts.json'), 'utf8'));
      this.fonts = (isPlainRecord(saved) && Array.isArray(saved.fonts) ? saved.fonts : []).filter((font): font is StoredFont =>
        isPlainRecord(font) && isCustomTitleFont(font.family) && typeof font.label === 'string' && (font.file === `${font.family}.ttf` || font.file === `${font.family}.otf`));
    } catch { this.fonts = []; }
  }

  list(): readonly CustomTitleFont[] { return this.fonts.map(({ family, label }) => ({ family, label })); }

  has(family: string): boolean { return this.fonts.some(font => font.family === family); }

  async read(family: string): Promise<{ readonly path: string; readonly bytes: Uint8Array } | null> {
    const font = this.fonts.find(entry => entry.family === family);
    if (!font || !this.directory) return null;
    const path = join(this.directory, font.file), bytes = await readFontFile(path);
    if (!bytes) return null;
    try { return { path: await drawablePath(path, bytes), bytes }; } catch { return null; }
  }

  add(sourcePath: string): Promise<ApiResponse<CustomTitleFont>> {
    const added = this.work.then(() => this.copy(sourcePath));
    this.work = added.catch(() => undefined);
    return added;
  }

  private async copy(sourcePath: string): Promise<ApiResponse<CustomTitleFont>> {
    if (!this.directory) return fail('UNKNOWN_ERROR', 'Fonts cannot be added right now.');
    const bytes = await readFontFile(sourcePath);
    if (!bytes) return fail('INVALID_INPUT', 'This font could not be read. Use a TTF or OTF file up to 16 MB.');
    const found = inspectTitleFont(bytes);
    if (!found.ok) return fail('INVALID_INPUT', found.reason);
    const label = found.name || basename(sourcePath, extname(sourcePath)).slice(0, 80) || 'Font';
    const family = customTitleFontFamily(label, createHash('sha256').update(bytes).digest('hex'));
    if (!this.has(family) && this.fonts.length >= MAX_FONTS) return fail('INVALID_INPUT', `OpenScene keeps up to ${MAX_FONTS} added fonts.`);
    const font: StoredFont = { family, label, file: `${family}.${found.outlines}` };
    const fonts = [...this.fonts.filter(entry => entry.family !== family), font].sort((left, right) => left.label.localeCompare(right.label));
    try {
      await writeWhole(this.directory, join(this.directory, font.file), bytes);
      await writeWhole(this.directory, join(this.directory, 'fonts.json'), JSON.stringify({ fonts }));
    } catch { return fail('UNKNOWN_ERROR', 'The font could not be saved. Try again.'); }
    this.fonts = fonts;
    return ok({ family, label });
  }
}

/** One list for the preview, the export and the agent. */
export const customTitleFonts = new CustomTitleFontStore();
