import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstagramSoundService } from '../src/features/music/main/instagramSounds';
import { describeSoundDays, recordSoundDay, sameSong, SOUND_DAYS_KEPT, type SoundDay } from '../src/features/music/shared/instagramSounds';

const PREVIEW = 'https://scontent.fbcdn.net/song.mp4?token=1';
const song = (id: string, extra: object = {}) => ({ audio_id: id, title: `Song ${id}`, display_artist: 'Artist', duration_in_ms: 30_000, audio_type: 'music', download_url: PREVIEW, ...extra });
const answer = (...songs: object[]) => Response.json({ audio: songs });
const day = (date: string, ...ids: string[]): SoundDay => ({ date, kind: 'music', sounds: ids.map(id => ({ id, title: `Song ${id}` })) });

let directory: string, historyFile: string, today: Date;
const make = (account: { accountId: string; accessToken: string } | null = { accountId: '99', accessToken: 'fixture-token' }) =>
  createInstagramSoundService({ account: async () => account, historyFile, now: () => today });
const stub = () => { const fetch = vi.fn<typeof globalThis.fetch>(); vi.stubGlobal('fetch', fetch); return fetch; };

beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'instagram-sounds-')); historyFile = join(directory, 'sounds.json'); today = new Date(2026, 11, 26, 12); });
afterEach(async () => { vi.unstubAllGlobals(); await rm(directory, { recursive: true, force: true }); });

describe('what the saved days say', () => {
  it('claims nothing on the first day, then marks new, staying and dropped songs', () => {
    expect(describeSoundDays([day('2026-12-26', '1')], 'music', '2026-12-26')).toMatchObject({ droppedOff: [] });
    expect(describeSoundDays([day('2026-12-26', '1')], 'music', '2026-12-26').trendOf('1')).toEqual({ kind: 'first-check' });
    const later = describeSoundDays([day('2026-12-23', '1', '2'), day('2026-12-24', '1', '2'), day('2026-12-26', '1', '3')], 'music', '2026-12-26');
    expect(later.trendOf('1')).toEqual({ kind: 'staying', days: 3 });
    expect(later.trendOf('3')).toEqual({ kind: 'new' });
    expect(later.droppedOff.map(({ id }) => id)).toEqual(['2']);
    expect(later.trackedSince).toBe('2026-12-23');
  });
  it('keeps one list a day for each kind, up to the limit', () => {
    let days: readonly SoundDay[] = [{ ...day('2026-01-01', '9'), kind: 'original_sound' }];
    for (let index = 0; index < SOUND_DAYS_KEPT + 5; index++) days = recordSoundDay(days, day(new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10), '1'));
    days = recordSoundDay(days, day('2026-03-06', '2'));
    expect(days.filter(saved => saved.kind === 'music')).toHaveLength(SOUND_DAYS_KEPT);
    expect(days.filter(saved => saved.kind === 'original_sound')).toHaveLength(1);
    expect(days.at(-1)?.sounds[0]?.id).toBe('2');
  });
});

describe('Instagram songs', () => {
  it('asks for the trending list with the account and compares it with the day before', async () => {
    const fetch = stub().mockResolvedValueOnce(answer(song('1'), song('2'))).mockResolvedValueOnce(answer(song('1'), song('3'), { title: 'no id' }));
    await make().list({ kind: 'music' });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toMatch(/\/ig_audio$/u);
    expect(Object.fromEntries(url.searchParams)).toEqual({ audio_type: 'music', user_id: '99' });
    expect(fetch.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: 'Bearer fixture-token' });

    today = new Date(2026, 11, 27, 9);
    const next = await make().list({ kind: 'music' });
    expect(next).toMatchObject({ ok: true, value: { trackedSince: '2026-12-26', droppedOff: [{ id: '2' }],
      sounds: [{ id: '1', by: 'Artist', durationMs: 30_000, canPreview: true, trend: { kind: 'staying', days: 2 } }, { id: '3', trend: { kind: 'new' } }] } });
    const saved = await readFile(historyFile, 'utf8');
    expect(saved).not.toMatch(/fixture-token|fbcdn/u);
  });
  it('does not save a search or an empty answer, and reuses a recent list', async () => {
    const fetch = stub().mockResolvedValueOnce(answer(song('7'))).mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer(song('1')));
    const service = make();
    expect(await service.list({ kind: 'music', query: 'gym & run' })).toMatchObject({ ok: true, value: { sounds: [{ id: '7' }] } });
    expect(new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get('search_query')).toBe('gym & run');
    await service.list({ kind: 'music' });
    await expect(readFile(historyFile)).rejects.toThrow();
    await service.list({ kind: 'music', refresh: true });
    await service.list({ kind: 'music' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });
  it('checks each kind once a day by itself, and does nothing without an account', async () => {
    const fetch = stub().mockImplementation(async () => answer(song('1')));
    await make(null).checkToday();
    expect(fetch).not.toHaveBeenCalled();
    const service = make();
    await service.checkToday(); await service.checkToday();
    expect(fetch).toHaveBeenCalledTimes(2);
    today = new Date(2026, 11, 27, 9);
    await service.checkToday();
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it('explains a refusal, a missing account and an unknown answer', async () => {
    stub().mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json({ other: [] }));
    expect(await make(null).list({ kind: 'music' })).toMatchObject({ ok: false, error: { code: 'PERMISSION_DENIED' } });
    expect(await make().list({ kind: 'music' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('HTTP 403') } });
    expect(await make().list({ kind: 'music' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('does not know') } });
    expect(await make().list({ kind: 'podcast' })).toMatchObject({ ok: false });
  });
  it('starts again from a damaged history file', async () => {
    await writeFile(historyFile, '{broken');
    stub().mockResolvedValueOnce(answer(song('1')));
    expect(await make().list({ kind: 'music' })).toMatchObject({ ok: true });
    expect(JSON.parse(await readFile(historyFile, 'utf8')).days).toHaveLength(1);
  });
  it('plays previews only from Meta', async () => {
    const fetch = stub().mockResolvedValueOnce(answer(song('1'), song('2', { download_url: 'https://fbcdn.net.example.com/a' }), song('3', { download_url: null })))
      .mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'audio/mpeg' } }));
    const service = make();
    expect(await service.list({ kind: 'music' })).toMatchObject({ value: { sounds: [{ canPreview: true }, { canPreview: false }, { canPreview: false }] } });
    expect(await service.preview({ id: '1' })).toEqual({ ok: true, value: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'audio/mpeg' } });
    expect(fetch.mock.calls[1]?.[1]?.headers).toBeUndefined();
    fetch.mockResolvedValueOnce(Response.json(song('2', { download_url: 'https://fbcdn.net.example.com/a' })));
    expect(await service.preview({ id: '2' })).toMatchObject({ ok: false });
    expect(await service.preview({ id: '../2' })).toMatchObject({ ok: false });
    // The page Instagram names instead of a file, and an address that sends the request elsewhere.
    fetch.mockResolvedValueOnce(Response.json(song('3', { download_url: null }))); expect(await service.preview({ id: '3' })).toMatchObject({ ok: false, error: { message: 'Instagram gave no preview for this song.' } });
    fetch.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://evil.example/a' } })).mockResolvedValueOnce(Response.json(song('1', { download_url: null })));
    expect(await service.preview({ id: '1' })).toMatchObject({ ok: false });
    expect(fetch.mock.calls.some(([url]) => String(url).includes('evil'))).toBe(false);
    expect(await make(null).preview({ id: '1' })).toMatchObject({ ok: false });
  });
  it('looks up a song chosen earlier, and one whose address has expired', async () => {
    const sound = () => new Response(new Uint8Array([7]), { headers: { 'content-type': 'video/mp4' } });
    const fetch = stub().mockResolvedValueOnce(Response.json(song('5'))).mockResolvedValueOnce(sound());
    const service = make();
    expect(await service.preview({ id: '5' })).toMatchObject({ ok: true, value: { mimeType: 'video/mp4' } });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.pathname).toMatch(/\/5$/u);
    expect(url.searchParams.get('user_id')).toBe('99');
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(Response.json(song('5', { download_url: `${PREVIEW}2` }))).mockResolvedValueOnce(sound());
    expect(await service.preview({ id: '5' })).toMatchObject({ ok: true });
    expect(String(fetch.mock.calls[4]?.[0])).toBe(`${PREVIEW}2`);
    fetch.mockResolvedValueOnce(new Response(null, { status: 403 })).mockResolvedValueOnce(new Response(null, { status: 400 }));
    expect(await service.preview({ id: '5' })).toMatchObject({ ok: false, error: { message: expect.stringContaining('HTTP 400') } });
  });
  it('plays a sample from Apple in the list when Instagram has none, but never beside a video', async () => {
    const apple = (extra: object = {}) => ({ trackName: 'Song 1 (feat. Guest)', artistName: 'Artist & Guest', previewUrl: 'https://audio-ssl.itunes.apple.com/a.m4a', trackViewUrl: 'https://music.apple.com/us/album/1', ...extra });
    const none = song('1', { download_url: null, on_platform_audio_preview_link: 'https://www.instagram.com/reels/audio/1/' }), opened: string[] = [];
    const fetch = stub().mockResolvedValueOnce(answer(none)), service = createInstagramSoundService({ account: async () => ({ accountId: '99', accessToken: 'fixture-token' }), historyFile, now: () => today, openPage: async url => { opened.push(url); } });
    expect(await service.list({ kind: 'music' })).toMatchObject({ value: { sounds: [{ canPreview: false, onInstagram: true }] } });
    fetch.mockResolvedValueOnce(Response.json(none));
    expect(await service.preview({ id: '1' })).toMatchObject({ ok: false });
    fetch.mockResolvedValueOnce(Response.json(none)).mockResolvedValueOnce(Response.json({ results: [apple({ artistName: 'Karaoke Band' }), { broken: true }, apple()] })).mockResolvedValueOnce(new Response(new Uint8Array([4]), { headers: { 'content-type': 'audio/x-m4p' } }));
    expect(await service.preview({ id: '1', listen: true })).toEqual({ ok: true, value: { bytes: new Uint8Array([4]), mimeType: 'audio/mp4', courtesyOf: 'apple' } });
    const search = fetch.mock.calls.at(-2)!;
    expect(new URL(String(search[0])).searchParams.get('term')).toBe('Song 1 Artist');
    expect(JSON.stringify(search)).not.toContain('fixture-token');
    expect(await service.open({ id: '1', where: 'apple' })).toMatchObject({ ok: true });
    expect(await service.open({ id: '1', where: 'instagram' })).toMatchObject({ ok: true });
    expect(await service.open({ id: '2', where: 'instagram' })).toMatchObject({ ok: false });
    expect(opened).toEqual(['https://music.apple.com/us/album/1', 'https://www.instagram.com/reels/audio/1/']);
  });
  it('knows the same song by another spelling and refuses a cover', () => {
    expect(sameSong({ id: '1', title: 'Déjà Vu (Remastered)', by: 'Beyoncé' }, { title: 'Deja Vu', by: 'Beyonce' })).toBe(true);
    expect(sameSong({ id: '1', title: 'Espresso', by: 'Sabrina Carpenter' }, { title: 'Espresso', by: 'Workout Hits' })).toBe(false);
    expect(sameSong({ id: '1', title: 'Espresso', by: 'Sabrina Carpenter' }, { title: 'Please Please Please', by: 'Sabrina Carpenter' })).toBe(false);
    expect(sameSong({ id: '1', title: 'Original audio' }, { title: 'Original audio', by: 'Someone' })).toBe(false);
  });
});
