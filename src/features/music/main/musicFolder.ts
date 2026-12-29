import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import { matchesFileName, sameSong, type InstagramSoundPreview, type SoundName } from '../shared/instagramSounds';
import type { ApiResponse } from '../../../shared/models';
import type { MusicFolderSong, MusicFolderStatus } from '../shared/musicFolder';
import { isStoredId } from '../../../shared/timelineValidationPrimitives';
import type { MediaAsset } from '../../../shared/timelineTypes';
import type { AssetLibraryStore } from '../../../main/assetLibraryStore';
import { supportedAssetFormatForExtension } from '../../../main/assetLibrarySupport';
import { SONG_FILES_ONLY } from '../../../main/audioAnalysis';
import { ffprobePathFor } from '../../../main/exportMeasurement';
import { runFfprobe } from '../../../main/ffprobeRunner';
import { fail, ok } from '../../../main/ipcResponses';
import { localProcesses } from '../../../main/localProcesses';
import type { ProjectStore } from '../../../main/projectStore';
import { replaceFile } from '../../../main/replaceFile';

const MIME: Readonly<Record<string, string>> = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.aif': 'audio/aiff', '.aiff': 'audio/aiff', '.wma': 'audio/x-ms-wma' };
/** What the player in the window can read itself. Anything else is converted first. */
const PLAYABLE = /^(?:mp3|aac|flac|vorbis|opus|pcm_s16le|pcm_s24le|pcm_f32le)$/u, CONVERT = new Set(['.aif', '.aiff', '.wma', '.aac']);
const MAX_SONGS = 20_000, MAX_DEPTH = 12, MAX_DIRECT_BYTES = 60_000_000, READERS = 4, LONGEST_SECONDS = 600;

const songSchema = z.object({ path: z.string(), size: z.number(), changed: z.number(), title: z.string().optional(), by: z.string().optional(), codec: z.string().optional(), read: z.boolean().optional() });
type Song = z.infer<typeof songSchema>;
const fileSchema = z.object({ folder: z.string(), songs: z.array(songSchema) });
const songId = (song: Song): string => createHash('sha256').update(song.path).digest('hex').slice(0, 32);
const fileTitle = (song: Song): string => basename(song.path, extname(song.path));
/** Projects do not keep every kind of file. The others become M4A on their way in. */
const kept = (song: Song): boolean => supportedAssetFormatForExtension(extname(song.path).toLowerCase(), 'audio') !== null;
const projectName = (song: Song): string => kept(song) ? basename(song.path) : `${fileTitle(song)}.m4a`;
/** A song file that was checked: it is inside the folder and has sound. */
type OpenSong = { readonly path: string; readonly extension: string; readonly codec: string; readonly ffmpeg: string | null };
type Tags = { readonly title?: string; readonly by?: string; readonly codec?: string };

/** Songs the user owns, so a song chosen on Instagram can be heard with the video. Files are only read, and never leave this computer. */
export class MusicFolder {
  private folder: string | null = null;
  private songs: readonly Song[] = [];
  private missing = false;
  private reading: Promise<void> | null = null;
  private turn = 0;
  private readonly file: string;

  constructor(private readonly deps: { readonly directory: string; readonly ffmpegPath: () => Promise<string | null>; readonly readTags?: (filePath: string, ffmpegPath: string) => Promise<Tags> }) {
    this.file = join(deps.directory, 'music-folder.json');
  }

  async load(): Promise<void> {
    try { const saved = fileSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))); this.folder = saved.folder; this.songs = saved.songs; } catch { this.folder = null; this.songs = []; }
    if (this.folder) void this.refresh();
  }
  status(): MusicFolderStatus {
    return { name: this.folder && (basename(this.folder) || this.folder), songs: this.songs.length, reading: this.reading !== null, ...(this.missing ? { missing: true as const } : {}) };
  }
  async choose(folder: string): Promise<void> {
    if (!isAbsolute(folder)) throw new Error('Choose a folder on this computer.');
    this.folder = resolve(folder);
    this.songs = [];
    this.reading = null;
    await this.save();
    void this.refresh();
  }
  async forget(): Promise<void> {
    this.turn += 1;
    this.folder = null; this.songs = []; this.reading = null; this.missing = false;
    await rm(this.file, { force: true });
  }
  /** Looks for new and changed files. Names are known at once, and what is written inside the files follows. */
  refresh(): Promise<void> {
    return this.reading ??= this.scan(++this.turn).catch(() => undefined);
  }

  private async scan(turn: number): Promise<void> {
    const folder = this.folder;
    if (!folder) { this.reading = null; return; }
    const current = (): boolean => turn === this.turn && folder === this.folder;
    try {
      const before = new Map(this.songs.map(song => [song.path, song])), found: Song[] = [], queue = [{ path: folder, depth: 0 }];
      try { await readdir(folder); this.missing = false; } catch { this.missing = true; return; }
      for (let next = queue.shift(); next && found.length < MAX_SONGS; next = queue.shift()) {
        const { path, depth } = next;
        // Links are left out: they could lead anywhere, or in a circle.
        for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
          const full = join(path, entry.name);
          if (entry.isDirectory() && depth < MAX_DEPTH && !entry.name.startsWith('.')) queue.push({ path: full, depth: depth + 1 });
          if (!entry.isFile() || !MIME[extname(entry.name).toLowerCase()] || found.length >= MAX_SONGS) continue;
          const info = await stat(full).catch(() => null), short = relative(folder, full), known = before.get(short);
          if (info) found.push(known && known.size === info.size && known.changed === info.mtimeMs ? known : { path: short, size: info.size, changed: info.mtimeMs });
        }
        if (!current()) return;
      }
      this.songs = found;
      const ffmpeg = await this.deps.ffmpegPath(), waiting = [...found.keys()].filter(index => !found[index]!.read);
      const work = async (): Promise<void> => {
        for (let index = waiting.shift(); index !== undefined && ffmpeg && current(); index = waiting.shift()) {
          const own = found[index]!, tags = await (this.deps.readTags ?? readTags)(join(folder, own.path), ffmpeg).catch(() => null);
          if (current()) found[index] = { ...own, ...tags, read: true };
        }
      };
      await Promise.all(Array.from({ length: READERS }, work));
      if (current()) await this.save();
    } finally { if (turn === this.turn) this.reading = null; }
  }
  private async save(): Promise<void> {
    const temporary = join(dirname(this.file), `.music-folder.${randomUUID()}.tmp`);
    await mkdir(dirname(this.file), { recursive: true });
    try { await writeFile(temporary, JSON.stringify({ folder: this.folder, songs: this.songs }), { flag: 'wx', mode: 0o600 }); await replaceFile(temporary, this.file); } finally { await rm(temporary, { force: true }).catch(() => undefined); }
  }

  private find(wanted: SoundName): Song | null {
    return this.songs.find(song => song.title && song.by && sameSong(wanted, { title: song.title, by: song.by }))
      ?? this.songs.find(song => matchesFileName(wanted, basename(song.path, extname(song.path)))) ?? null;
  }
  has(wanted: SoundName): boolean { return this.find(wanted) !== null; }

  /** Every song in the folder, by name. */
  list(): readonly MusicFolderSong[] {
    return this.songs.map(song => ({ id: songId(song), file: projectName(song), title: song.title ?? fileTitle(song), ...(song.title && song.by ? { by: song.by } : {}) }))
      .sort((left, right) => left.title.localeCompare(right.title, undefined, { numeric: true, sensitivity: 'base' }));
  }
  private byId(id: string): Song | null { return this.songs.find(song => songId(song) === id) ?? null; }

  /** The whole song, in a form the window can play. */
  async play(wanted: SoundName, signal: AbortSignal): Promise<InstagramSoundPreview | null> { return this.read(this.find(wanted), signal); }
  async playById(id: string, signal: AbortSignal): Promise<InstagramSoundPreview | null> { return this.read(this.byId(id), signal); }

  /** A file a project can take in. One of a kind that projects do not keep is converted first. */
  async fileFor(id: string, signal: AbortSignal): Promise<{ readonly path: string; readonly name: string; readonly discard: () => Promise<void> } | null> {
    const song = this.byId(id), opened = song && await this.open(song);
    if (!opened) return null;
    if (kept(song)) return { path: opened.path, name: projectName(song), discard: async () => undefined };
    if (!opened.ffmpeg) return null;
    const directory = await mkdtemp(join(tmpdir(), 'openscene-own-song-')), path = join(directory, 'song.m4a'), discard = (): Promise<void> => rm(directory, { recursive: true, force: true });
    try { await writeFile(path, await convert(opened.path, opened.ffmpeg, signal)); return { path, name: projectName(song), discard }; } catch (error) { await discard(); throw error; }
  }

  private async open(song: Song): Promise<OpenSong | null> {
    const folder = this.folder;
    if (!folder) return null;
    const [root, path] = await Promise.all([realpath(folder), realpath(join(folder, song.path))]), inside = relative(root, path);
    if (inside.startsWith('..') || isAbsolute(inside)) return null;
    const ffmpeg = await this.deps.ffmpegPath();
    // A file without readable sound is no song, whatever it is called.
    const codec = song.codec ?? (ffmpeg ? (await (this.deps.readTags ?? readTags)(path, ffmpeg)).codec : undefined);
    return codec ? { path, extension: extname(path).toLowerCase(), codec, ffmpeg } : null;
  }
  private async read(song: Song | null, signal: AbortSignal): Promise<InstagramSoundPreview | null> {
    if (!song) return null;
    try {
      const opened = await this.open(song);
      if (!opened) return null;
      const { path, extension, codec, ffmpeg } = opened;
      const direct = !CONVERT.has(extension) && PLAYABLE.test(codec) && (await stat(path)).size <= MAX_DIRECT_BYTES;
      if (direct) return { bytes: new Uint8Array(await readFile(path, { signal })), mimeType: MIME[extension]!, courtesyOf: 'own' };
      return ffmpeg ? { bytes: await convert(path, ffmpeg, signal), mimeType: 'audio/mp4', courtesyOf: 'own' } : null;
    } catch { signal.throwIfAborted(); return null; }
  }
}

/** Copies a song from the folder into a project. A song that is already there is used again. */
export async function useMusicFolderSong(deps: { readonly folder: MusicFolder; readonly projects: Pick<ProjectStore, 'open'>; readonly assets: Pick<AssetLibraryStore, 'import'> }, payload: unknown): Promise<ApiResponse<MediaAsset>> {
  const input = z.strictObject({ projectId: z.string().refine(isStoredId), songId: z.string().regex(/^[a-f0-9]{32}$/u) }).safeParse(payload);
  if (!input.success) return fail('INVALID_INPUT', 'Choose a song from your music folder.');
  const { projectId } = input.data;
  try {
    const project = await deps.projects.open(projectId);
    if (!project) return fail('PROJECT_NOT_FOUND', 'The project is no longer available.');
    const file = await deps.folder.fileFor(input.data.songId, AbortSignal.timeout(120_000));
    if (!file) return fail('ASSET_NOT_FOUND', 'This song could not be read. Choose another one.');
    try {
      const { size } = await stat(file.path), there = project.assets.find(asset => asset.kind === 'audio' && asset.displayName === file.name && asset.byteLength === size);
      return ok(there ?? await deps.assets.import({ projectId, sourcePath: file.path, displayName: file.name, kind: 'audio', mimeType: supportedAssetFormatForExtension(extname(file.path).toLowerCase(), 'audio')!.mimeType }));
    } finally { await file.discard(); }
  } catch { return fail('FILE_WRITE_FAILED', 'This song could not be added. Choose another one.'); }
}

async function readTags(filePath: string, ffmpegPath: string): Promise<Tags> {
  const result = await runFfprobe({ executablePath: ffprobePathFor(ffmpegPath), filePath, args: ['-v', 'error', ...SONG_FILES_ONLY, '-select_streams', 'a:0', '-show_entries', 'stream=codec_name:format_tags=title,artist:stream_tags=title,artist', '-of', 'json', filePath] });
  const tags = z.record(z.string(), z.unknown()).optional().catch(undefined);
  const parsed = z.object({ streams: z.array(z.object({ codec_name: z.string().optional(), tags })).optional(), format: z.object({ tags }).optional() }).safeParse(JSON.parse(result?.stdout ?? '{}'));
  if (!parsed.success) return {};
  const stream = parsed.data.streams?.[0], all = Object.fromEntries(Object.entries({ ...stream?.tags, ...parsed.data.format?.tags }).map(([key, value]) => [key.toLowerCase(), value]));
  const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : undefined, title = text(all.title), by = text(all.artist);
  return { ...(title ? { title } : {}), ...(by ? { by } : {}), ...(stream?.codec_name ? { codec: stream.codec_name } : {}) };
}

async function convert(filePath: string, ffmpegPath: string, signal: AbortSignal): Promise<Uint8Array> {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-own-song-')), output = join(directory, 'song.m4a');
  try {
    await new Promise<void>((done, failed) => {
      const child = localProcesses.launch(() => spawn(ffmpegPath, ['-nostdin', '-v', 'error', ...SONG_FILES_ONLY, '-i', filePath, '-map', '0:a:0', '-vn', '-t', String(LONGEST_SECONDS), '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output], { shell: false, windowsHide: true, stdio: 'ignore' }));
      const stop = (): void => { child.kill(); };
      signal.addEventListener('abort', stop, { once: true });
      child.once('error', failed);
      child.once('close', code => { signal.removeEventListener('abort', stop); if (code === 0) done(); else failed(new Error('The song could not be read.')); });
    });
    return new Uint8Array(await readFile(output));
  } finally { await rm(directory, { recursive: true, force: true }); }
}
