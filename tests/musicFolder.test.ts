import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readSoundEnergy } from '../src/main/audioAnalysis';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { createInstagramSoundService } from '../src/features/music/main/instagramSounds';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { MusicFolder, useMusicFolderSong } from '../src/features/music/main/musicFolder';
import { ProjectStore } from '../src/main/projectStore';
import { matchesFileName, sameSong } from '../src/features/music/shared/instagramSounds';

let root: string, music: string;
const live = () => new AbortController().signal;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'openscene-music-')); music = join(root, 'Music'); await mkdir(join(music, 'Phonk'), { recursive: true }); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const folder = (tags: Record<string, { title?: string; by?: string; codec?: string }> = {}) => new MusicFolder({ directory: join(root, 'data'), ffmpegPath: async () => 'ffmpeg', readTags: async path => ({ codec: 'mp3', ...tags[path.split(/[\\/]/u).at(-1)!] }) });

describe('finding a song by name', () => {
  it('reads the usual file names and keeps versions apart', () => {
    const song = { id: '1', title: 'Murder In My Mind', by: 'Kordhell' };
    for (const name of ['Kordhell - Murder In My Mind', '01. Kordhell - Murder in my mind [Official Video]', 'murder_in_my_mind_kordhell', 'Murder In My Mind - Kordhell (320 kbps)']) expect(matchesFileName(song, name), name).toBe(true);
    for (const name of ['Murder In My Mind', 'Kordhell - Live Another Day', 'Kordhell - Murder In My Mind (slowed + reverb)', 'Someone - Murder In My Mind']) expect(matchesFileName(song, name), name).toBe(false);
    expect(matchesFileName({ id: '2', title: 'Back In Black', by: 'AC/DC' }, 'AC_DC - Back In Black')).toBe(true);
    expect(matchesFileName({ id: '3', title: 'NO BATIDÃO (Slowed)', by: 'ZXKAI, SLXUGHTER' }, 'ZXKAI - NO BATIDAO - Slowed')).toBe(true);
    expect(sameSong({ id: '4', title: 'SLAY!', by: 'Eternxlkz' }, { title: 'SLAY! (Jersey Remix)', by: 'Eternxlkz' })).toBe(false);
  });
});

describe('the music folder', () => {
  it('finds songs in folders below it by name or by what is written in the file, and plays them', async () => {
    await writeFile(join(music, 'Phonk', 'Kordhell - Murder In My Mind.mp3'), 'one');
    await writeFile(join(music, 'track07.flac'), 'two');
    await writeFile(join(music, 'cover.jpg'), 'picture');
    const songs = folder({ 'track07.flac': { title: 'Back In Black', by: 'AC/DC', codec: 'flac' } });
    await songs.choose(music); await songs.refresh();
    expect(songs.status()).toEqual({ name: 'Music', songs: 2, reading: false });
    expect(Buffer.from((await songs.play({ id: '1', title: 'Murder In My Mind', by: 'Kordhell' }, live()))!.bytes).toString()).toBe('one');
    expect(await songs.play({ id: '2', title: 'Back in Black (Remastered)', by: 'AC/DC' }, live())).toMatchObject({ mimeType: 'audio/flac', courtesyOf: 'own' });
    expect(await songs.play({ id: '3', title: 'Something Else', by: 'Nobody' }, live())).toBeNull();
    // A new file is there after the next look, and the choice is there after the next start.
    await writeFile(join(music, 'Zuze - Something Lovely.mp3'), 'three'); await songs.refresh();
    const later = folder(); await later.load();
    expect(later.has({ id: '4', title: 'SOMETHING LOVELY', by: 'Zuze' })).toBe(true);
    await later.refresh(); await later.forget();
    expect(later.status()).toEqual({ name: null, songs: 0, reading: false });
  });
  it('says when the folder is gone, and does not follow a link out of it', async ({ skip }) => {
    const songs = folder(); await songs.choose(join(root, 'nowhere')); await songs.refresh();
    expect(songs.status()).toMatchObject({ songs: 0, missing: true });
    await mkdir(join(root, 'private')); await writeFile(join(root, 'private', 'Kordhell - Murder In My Mind.mp3'), 'secret');
    try { await symlink(join(root, 'private'), join(music, 'link'), 'junction'); } catch { skip(); }
    await songs.choose(music); await songs.refresh();
    expect(songs.status().songs).toBe(0);
  });
  it('lists every song, plays it by its id and puts it into a project once', async () => {
    await writeFile(join(music, 'Dani - Trage De Fiare.mp3'), 'one');
    await writeFile(join(music, 'Phonk', 'track07.mp3'), 'two');
    const songs = folder({ 'track07.mp3': { title: 'Back In Black', by: 'AC/DC' } });
    await songs.choose(music); await songs.refresh();
    const listed = songs.list();
    expect(listed.map(({ title, by, file }) => [title, by, file])).toEqual([['Back In Black', 'AC/DC', 'track07.mp3'], ['Dani - Trage De Fiare', undefined, 'Dani - Trage De Fiare.mp3']]);
    // The window never learns where the files are.
    expect(JSON.stringify(listed)).not.toContain('Phonk');
    expect(Buffer.from((await songs.playById(listed[0]!.id, live()))!.bytes).toString()).toBe('two');
    expect(await songs.playById('0'.repeat(32), live())).toBeNull();

    const projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects), deps = { folder: songs, projects, assets };
    const project = await projects.create({ name: 'Gym' }), payload = { projectId: project.id, songId: listed[1]!.id };
    const first = await useMusicFolderSong(deps, payload), again = await useMusicFolderSong(deps, payload);
    expect(first).toMatchObject({ ok: true, value: { kind: 'audio', displayName: 'Dani - Trage De Fiare.mp3', mimeType: 'audio/mpeg' } });
    expect(again).toEqual(first);
    expect((await projects.open(project.id))!.assets).toHaveLength(1);
    for (const bad of [{ ...payload, songId: '../secret.mp3' }, { ...payload, path: 'C:/x.mp3' }, null]) expect(await useMusicFolderSong(deps, bad)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await useMusicFolderSong(deps, { ...payload, songId: '0'.repeat(32) })).toMatchObject({ ok: false, error: { code: 'ASSET_NOT_FOUND' } });
  });
  it('comes before what Instagram offers, and marks the songs in the list', async () => {
    await writeFile(join(music, 'Artist - Song 1.mp3'), 'mine');
    const songs = folder(); await songs.choose(music); await songs.refresh();
    const before = globalThis.fetch, asked: string[] = [];
    globalThis.fetch = (async (url: unknown) => { asked.push(String(url)); return Response.json({ audio: [{ audio_id: '1', title: 'Song 1', display_artist: 'Artist' }, { audio_id: '2', title: 'Song 2', display_artist: 'Artist' }] }); }) as typeof fetch;
    try {
      const service = createInstagramSoundService({ own: songs, account: async () => ({ accountId: '9', accessToken: 'x' }), historyFile: join(root, 'sounds.json') });
      // A song chosen on an earlier day is found by its name, without asking anybody.
      expect(await service.preview({ id: '1', title: 'Song 1', by: 'Artist' })).toMatchObject({ ok: true, value: { courtesyOf: 'own' } });
      expect(asked).toEqual([]);
      const listed = await service.list({ kind: 'music' });
      expect(listed.ok && listed.value.sounds.map(sound => sound.own)).toEqual([true, undefined]);
    } finally { globalThis.fetch = before; }
  });
  it('reads tags and converts what the window cannot play, with the real FFmpeg', async ({ skip }) => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') { skip(); return; }
    const make = (file: string, codec: string) => spawnSync(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=440:duration=2', '-metadata', 'title=Test Tune', '-metadata', `artist=Band ${codec}`, '-c:a', codec, join(music, file)]).status;
    if (make('a.m4a', 'alac') !== 0 || make('b.flac', 'flac') !== 0) { skip(); return; }
    const songs = new MusicFolder({ directory: join(root, 'data'), ffmpegPath: async () => ffmpeg.executablePath });
    await songs.choose(music); await songs.refresh();
    const converted = (await songs.play({ id: '1', title: 'Test Tune', by: 'Band alac' }, live()))!;
    expect(converted.mimeType).toBe('audio/mp4');
    expect(Buffer.from(converted.bytes).includes('mp4a')).toBe(true);
    expect(await songs.play({ id: '2', title: 'Test Tune', by: 'Band flac' }, live())).toMatchObject({ mimeType: 'audio/flac' });
    // A project does not keep FLAC, so it gets the song as M4A.
    const flac = songs.list().find(song => song.by === 'Band flac')!, file = (await songs.fileFor(flac.id, live()))!;
    expect([flac.file, file.name]).toEqual(['b.m4a', 'b.m4a']);
    expect((await readFile(file.path)).includes('mp4a')).toBe(true);
    await file.discard();
    await expect(readFile(file.path)).rejects.toThrow();
    // Playlists that call themselves songs, pointing at another file.
    await writeFile(join(music, 'Band - Fake One.mp3'), `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:2,\nfile:${join(music, 'b.flac').replaceAll('\\', '/')}\n#EXT-X-ENDLIST\n`);
    await writeFile(join(music, 'Band - Fake Two.wma'), `ffconcat version 1.0\nfile b.flac\n`);
    await songs.refresh();
    for (const title of ['Fake One', 'Fake Two']) expect(await songs.play({ id: '3', title, by: 'Band' }, live()), title).toBeNull();
    expect(await readSoundEnergy({ ffmpegPath: ffmpeg.executablePath, filePath: join(music, 'Band - Fake Two.wma'), startMs: 0, endMs: 2_000, songOnly: true })).toBeNull();
    expect(await readSoundEnergy({ ffmpegPath: ffmpeg.executablePath, filePath: join(music, 'a.m4a'), startMs: 0, endMs: 2_000, songOnly: true })).not.toBeNull();
  }, 30_000);
});
