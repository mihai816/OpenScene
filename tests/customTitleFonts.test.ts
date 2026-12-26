import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CustomTitleFontStore, customTitleFonts } from '../src/main/customTitleFonts';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { prepareTimelineTitleFonts } from '../src/main/timelineTitleFonts';
import { readTitleFontData } from '../src/main/titleFontData';
import { LEGACY_TITLE_STYLE, parseTimelineTitleStyle } from '../src/shared/captionStyle';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { createFontTextMeasurer, inspectTitleFont } from '../src/shared/fontGlyphCoverage';
import { escapeFontPath } from '../src/shared/titleFont';
import { fixtureTimeline } from './eval/agentEditCases';

/** The smallest file with the tables the app reads. It has one glyph, for "A". */
function fontFile(name: string, options: { readonly extra?: string; readonly outlines?: string; readonly magic?: string } = {}): Buffer {
  const u16 = (...values: number[]) => { const out = Buffer.alloc(values.length * 2); values.forEach((value, index) => out.writeUInt16BE(value & 0xffff, index * 2)); return out; };
  const text = Buffer.from(name, 'utf16le').swap16();
  const head = Buffer.alloc(54); head.writeUInt16BE(1000, 18);
  const hhea = Buffer.alloc(36); hhea.writeUInt16BE(2, 34);
  const maxp = Buffer.alloc(6); maxp.writeUInt16BE(2, 4);
  const map = u16(4, 32, 0, 4, 4, 1, 0, 65, 0xffff, 0, 65, 0xffff, -64, 1, 0, 0);
  const tables: Record<string, Buffer> = { cmap: Buffer.concat([u16(0, 1, 3, 1, 0, 12), map]), head, hhea, hmtx: u16(500, 0, 600, 0), maxp,
    name: Buffer.concat([u16(0, 1, 18, 3, 1, 0x409, 4, text.length, 0), text]), [options.outlines ?? 'glyf']: Buffer.alloc(4), ...(options.extra ? { [options.extra]: Buffer.alloc(4) } : {}) };
  const entries = Object.entries(tables), directory = Buffer.alloc(12 + entries.length * 16);
  directory.write(options.magic ?? '\0\x01\0\0', 0, 'latin1'); directory.writeUInt16BE(entries.length, 4);
  let offset = directory.length;
  entries.forEach(([tag, table], index) => { const at = 12 + index * 16; directory.write(tag, at, 'latin1'); directory.writeUInt32BE(offset, at + 8); directory.writeUInt32BE(table.length, at + 12); offset += table.length; });
  return Buffer.concat([directory, ...entries.map(([, table]) => table)]);
}

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'openscene-fonts-')); });
afterEach(async () => { await customTitleFonts.load(join(root, 'none')); await rm(root, { recursive: true, force: true }); });
const save = async (name: string, bytes: Uint8Array) => { const path = join(root, name); await writeFile(path, bytes); return path; };

describe('checking a font file', () => {
  it('reads the name and measures the text', () => {
    expect(inspectTitleFont(fontFile('Beast Bold'))).toEqual({ ok: true, name: 'Beast Bold', outlines: 'ttf' });
    expect(inspectTitleFont(fontFile('Anton Regular', { magic: 'OTTO', outlines: 'CFF ' }))).toEqual({ ok: true, name: 'Anton', outlines: 'otf' });
    expect(createFontTextMeasurer(fontFile('Beast'))!('AA', 100)).toBe(120);
  });
  it.each([
    ['a collection', fontFile('x', { magic: 'ttcf' }), 'several fonts'], ['a web font', fontFile('x', { magic: 'wOF2' }), 'web font'],
    ['a variable font', fontFile('x', { extra: 'fvar' }), 'variable font'], ['a font of pictures', fontFile('x', { outlines: 'sbix' }), 'no outlines'],
    ['another file', Buffer.from('hello, not a font'), 'not a TTF'], ['a cut-off font', fontFile('Beast').subarray(0, 90), 'damaged'], ['an empty file', Buffer.alloc(0), 'not a TTF']
  ])('refuses %s', (_name, bytes, reason) => {
    expect(inspectTitleFont(bytes)).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
  });
});

describe('added fonts', () => {
  it('keeps its own copy and gives the same file the same id everywhere', async () => {
    const path = await save('download.ttf', fontFile('Beast Bold')), store = new CustomTitleFontStore(), directory = join(root, 'fonts');
    await store.load(directory);
    const added = await store.add(path);
    expect(added).toMatchObject({ ok: true, value: { label: 'Beast Bold', family: expect.stringMatching(/^custom-beast-bold-[0-9a-f]{8}$/) } });
    if (!added.ok) return;
    await rm(path);
    const again = new CustomTitleFontStore();
    await again.load(directory);
    expect(again.list()).toEqual([added.value]);
    expect(Buffer.from((await again.read(added.value.family))!.bytes).equals(fontFile('Beast Bold'))).toBe(true);
    const other = new CustomTitleFontStore();
    await other.load(join(root, 'another-computer'));
    expect(await other.add(await save('renamed.ttf', fontFile('Beast Bold')))).toEqual(added);
    await other.add(join(root, 'renamed.ttf'));
    expect(other.list()).toHaveLength(1);
  });
  it('names a font without plain letters and ignores a tampered list', async () => {
    const store = new CustomTitleFontStore(), directory = join(root, 'fonts');
    await store.load(directory);
    expect(await store.add(await save('k.ttf', fontFile('검은고딕')))).toMatchObject({ ok: true, value: { label: '검은고딕', family: expect.stringMatching(/^custom-font-/) } });
    await writeFile(join(directory, 'fonts.json'), JSON.stringify({ fonts: [{ family: 'custom-a-12345678', label: 'A', file: '../../secret.ttf' }, { family: '../x', label: 'B', file: '../x.ttf' }, null] }));
    await store.load(directory);
    expect(store.list()).toEqual([]);
  });
  it('explains a file it cannot use', async () => {
    const store = new CustomTitleFontStore();
    await store.load(join(root, 'fonts'));
    expect(await store.add(join(root, 'missing.ttf'))).toMatchObject({ ok: false, error: { message: expect.stringContaining('could not be read') } });
    expect(await store.add(await save('v.ttf', fontFile('Inter', { extra: 'fvar' })))).toMatchObject({ ok: false, error: { message: expect.stringContaining('static') } });
    expect(store.list()).toEqual([]);
  });
});

describe('using an added font', () => {
  const family = 'custom-beast-bold-1a2b3c4d' as const;
  it('is saved with the title, still opens when missing, and says which font to add', async () => {
    const style = { ...LEGACY_TITLE_STYLE, fontFamily: family };
    expect(parseTimelineTitleStyle(style)).toEqual(style);
    for (const fontFamily of ['custom-', 'custom-../x', 'custom-A', 'Impact']) expect(parseTimelineTitleStyle({ ...style, fontFamily })).toBeNull();
    expect(await readTitleFontData({ family, weight: 'bold' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('"beast bold" is not on this computer') } });
  });
  it('changes every speech caption at once and explains an unknown font', () => {
    const timeline = fixtureTimeline({ wide: 'wide', tall: 'tall', square: 'square', music: 'music' }), [title] = timeline.titles!;
    const captioned = { ...timeline, titles: [title!, { ...title!, id: 'auto-caption-1', text: 'Hello there' }] };
    const result = applyEditorOperations(captioned, [{ action: 'captions.restyle', fontFamily: family }]);
    expect(result.success && result.timeline.titles!.map(entry => entry.style?.fontFamily)).toEqual([undefined, family]);
    for (const operation of [{ action: 'captions.restyle', fontFamily: 'Impact' }, { action: 'title.update', titleId: 'title-1', changes: { style: { fontFamily: 'Impact' } } }]) {
      expect(applyEditorOperations(captioned, [operation])).toMatchObject({ success: false, error: expect.stringContaining('Choose a font from sans') });
    }
  });
  it('refuses an id the agent made up and lists the real ones', async () => {
    const projects = new ProjectStore(join(root, 'projects')), server = new OpenVideoMcpServer();
    server.setServices(projects);
    const project = await projects.create({ name: 'Fonts' });
    const edit = (fontFamily: string) => server.editProject({ projectId: project.id, operations: [{ action: 'title.add', id: 't', atMs: 0, text: 'A', changes: { style: { fontFamily } } }] });
    expect(await server.getEditingCapabilities()).not.toHaveProperty('addedTitleFonts');
    await customTitleFonts.load(join(root, 'fonts'));
    const added = await customTitleFonts.add(await save('b.ttf', fontFile('Beast Bold')));
    if (!added.ok) throw new Error(added.error.message);
    expect(await server.getEditingCapabilities()).toMatchObject({ addedTitleFonts: [added.value] });
    expect(await edit(family)).toMatchObject({ success: false, error: expect.stringContaining('Choose a font') });
    expect(await edit(added.value.family)).toMatchObject({ success: true });
  });
});

it('escapes an apostrophe in a font path for a quoted filter value', () => {
  expect(escapeFontPath("C:\\Users\\O'Brien\\f.ttf")).toBe("C\\:/Users/O\\'\\''Brien/f.ttf");
});

const impact = 'C:\\Windows\\Fonts\\impact.ttf', run = promisify(execFile), ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const canRender = process.platform === 'win32' && existsSync(impact) && await run(ffmpeg, ['-version']).then(() => true, () => false);
describe.skipIf(!canRender)('drawing an added font with FFmpeg', () => {
  it.each(["O'Brien", 'José 김'])('works from the folder of a user named %s', async user => {
    const programData = process.env.ProgramData;
    process.env.ProgramData = join(root, 'shared');
    try {
      await mkdir(join(root, user));
      await customTitleFonts.load(join(root, user, 'title-fonts'));
      const added = await customTitleFonts.add(impact);
      if (!added.ok) throw new Error(added.error.message);
      expect(added.value.label).toBe('Impact');
      const title = { ...fixtureTimeline({ wide: 'w', tall: 't', square: 's', music: 'm' }).titles![0]!, style: { ...LEGACY_TITLE_STYLE, fontFamily: added.value.family } };
      const { titleFontPaths } = await prepareTimelineTitleFonts(ffmpeg, [title]);
      const output = join(root, 'frame.pgm');
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x120:d=0.1', '-vf', `drawtext=fontfile='${titleFontPaths.get(`${added.value.family}:regular`)}':text='Hi':fontsize=80:fontcolor=white`, '-frames:v', '1', output]);
      expect((await readFile(output)).subarray(20).some(value => value > 200)).toBe(true);
    } finally { if (programData === undefined) delete process.env.ProgramData; else process.env.ProgramData = programData; }
  }, 30_000);
});
