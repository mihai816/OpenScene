import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  describeSoundDays, INSTAGRAM_SOUND_KINDS, recordSoundDay, sameSong, soundDate,
  type InstagramSound, type InstagramSoundKind, type InstagramSoundListing, type InstagramSoundPreview, type SoundDay, type SoundName
} from '../shared/instagramSounds';
import type { ApiResponse } from '../../../shared/models';
import { fail, ok } from '../../../main/ipcResponses';
import { INSTAGRAM_API, refusalReason } from '../../publishing/main/publishVideo';
import type { MusicFolder } from './musicFolder';
import { replaceFile } from '../../../main/replaceFile';

type Account = { readonly accountId: string; readonly accessToken: string };
type Fetched = { readonly at: number; readonly accountId: string; readonly sounds: readonly InstagramSound[] };

const REUSE_MS = 30 * 60_000;
const DAILY_CHECK_MS = 60 * 60_000;
const FIRST_CHECK_MS = 30_000;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PREVIEW_BYTES = 25_000_000;
/** Where Meta serves media from. The address comes from its answer, so it is checked like the upload addresses are. */
const PREVIEW_HOSTS = ['.fbcdn.net', '.cdninstagram.com', '.fbsbx.com'];
const APPLE_HOSTS = ['.itunes.apple.com', '.mzstatic.com'], APPLE_SEARCH = 'https://itunes.apple.com/search';

const soundId = z.string().regex(/^\d{1,40}$/u);
const kindSchema = z.enum(INSTAGRAM_SOUND_KINDS);
const text = z.string().trim().min(1).transform(value => value.slice(0, 300));
const row = z.object({
  audio_id: soundId, title: text.nullish().catch(null), display_artist: text.nullish().catch(null), ig_username: text.nullish().catch(null),
  duration_in_ms: z.number().positive().nullish().catch(null), download_url: z.string().nullish().catch(null),
  on_platform_audio_preview_link: z.string().nullish().catch(null)
});
const appleAnswer = z.object({ results: z.array(z.object({ trackName: z.string(), artistName: z.string(), previewUrl: z.string(), trackViewUrl: z.string() }).nullable().catch(null)) });
const daySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), kind: kindSchema,
  sounds: z.array(z.object({ id: soundId, title: z.string(), by: z.string().optional() })) });

class InstagramSoundError extends Error {}

function urlOn(candidate: string | null | undefined, hosts: readonly string[]): string | null {
  const url = candidate ? URL.parse(candidate) : null;
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.port && hosts.some(host => url.hostname.endsWith(host)) ? url.href : null;
}
const previewUrl = (candidate: string | null | undefined): string | null => urlOn(candidate, PREVIEW_HOSTS);
const pageUrl = (candidate: string | null | undefined): string | null => urlOn(candidate, ['.instagram.com', '.facebook.com']);

/** Media servers may pass a request on. It only goes where the first address was allowed to be. */
async function fetchMedia(address: string, hosts: readonly string[], signal: AbortSignal): Promise<Response> {
  for (let url = address, turn = 0; ; turn += 1) {
    const response = await fetch(url, { redirect: 'manual', signal });
    if (response.status < 300 || response.status >= 400) return response;
    await response.body?.cancel();
    const next = urlOn(URL.parse(response.headers.get('location') ?? '', url)?.href, hosts);
    if (!next || turn >= 3) return new Response(null, { status: 502 });
    url = next;
  }
}

/** Instagram's own song list for the connected account, and a daily note of what was trending. */
export function createInstagramSoundService(deps: { readonly account: () => Promise<Account | null>; readonly historyFile: string; readonly now?: () => Date; readonly openPage?: (url: string) => Promise<unknown>;
  /** The user's own songs. */ readonly own?: Pick<MusicFolder, 'has' | 'play'> }) {
  const now = deps.now ?? (() => new Date());
  const lifecycle = new AbortController();
  const trending = new Map<InstagramSoundKind, Fetched>();
  const previews = new Map<string, string>();
  const names = new Map<string, string>();
  const known = new Map<string, SoundName>();
  /** Pages where a sound can be heard, by where they are. */
  const pages = { instagram: new Map<string, string>(), apple: new Map<string, string>() };
  let days: readonly SoundDay[] | null = null;
  let work: Promise<unknown> = Promise.resolve();
  let timers: readonly NodeJS.Timeout[] = [];
  /** One at a time, so two checks on the same day cannot overwrite each other's file. */
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const next = work.then(task);
    work = next.catch(() => undefined);
    return next;
  };
  const signal = (): AbortSignal => AbortSignal.any([lifecycle.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);

  const history = async (): Promise<readonly SoundDay[]> => {
    if (days !== null) return days;
    let raw: string | null = null;
    try { raw = await readFile(deps.historyFile, 'utf8'); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    try {
      days = raw === null ? [] : z.object({ days: z.array(daySchema) }).parse(JSON.parse(raw)).days
        .map(day => ({ ...day, sounds: day.sounds.map(({ id, title, by }) => ({ id, title, ...(by === undefined ? {} : { by }) })) }));
    } catch { days = []; }
    return days;
  };
  const save = async (next: readonly SoundDay[]): Promise<void> => {
    days = next;
    const directory = dirname(deps.historyFile), temporary = join(directory, `.instagram-sounds.${randomUUID()}.tmp`);
    try {
      await mkdir(directory, { recursive: true });
      await writeFile(temporary, JSON.stringify({ days: next }), { flag: 'wx' });
      await replaceFile(temporary, deps.historyFile);
    } finally { await rm(temporary, { force: true }).catch(() => undefined); }
  };

  const request = async (account: Account, kind: InstagramSoundKind, query?: string): Promise<readonly InstagramSound[]> => {
    const params = new URLSearchParams({ audio_type: kind, user_id: account.accountId, ...(query ? { search_query: query } : {}) });
    const response = await fetch(`${INSTAGRAM_API}/ig_audio?${params}`, { headers: { Authorization: `Bearer ${account.accessToken}` }, redirect: 'error', signal: signal() });
    if (!response.ok) {
      const reason = await refusalReason(response);
      throw new InstagramSoundError(`Instagram did not return its songs (HTTP ${response.status}).${reason || ' The access token may have expired, or it lacks the instagram_basic and instagram_content_publish permissions.'}`);
    }
    // Rows are read one by one: a song missing a field should not hide the rest.
    const answer = z.object({ audio: z.array(z.unknown()) }).safeParse(await response.json());
    if (!answer.success) throw new InstagramSoundError('Instagram returned its songs in a form OpenScene does not know.');
    const sounds = new Map<string, InstagramSound>();
    for (const item of answer.data.audio) {
      const parsed = row.safeParse(item);
      if (!parsed.success) continue;
      const { audio_id: id, title, display_artist, ig_username, duration_in_ms, download_url, on_platform_audio_preview_link: link } = parsed.data, page = pageUrl(link);
      const by = display_artist ?? (ig_username ? `@${ig_username}` : undefined), url = previewUrl(download_url) ?? previewUrl(link), name = title ?? 'Original audio';
      if (url) previews.set(id, url); else previews.delete(id);
      names.set(id, name);
      known.set(id, { id, title: name, ...(by ? { by } : {}) });
      if (page) pages.instagram.set(id, page);
      sounds.set(id, { id, title: name, kind, canPreview: url !== null, ...(page ? { onInstagram: true as const } : {}), ...(by ? { by } : {}), ...(duration_in_ms ? { durationMs: Math.round(duration_in_ms) } : {}) });
    }
    return [...sounds.values()];
  };

  /** A song chosen on an earlier day is not in this session's lists, and its old address has expired. */
  const lookUpPreview = async (id: string): Promise<string | null> => {
    const account = await deps.account();
    if (!account) return null;
    const response = await fetch(`${INSTAGRAM_API}/${id}?${new URLSearchParams({ user_id: account.accountId })}`, { headers: { Authorization: `Bearer ${account.accessToken}` }, redirect: 'error', signal: signal() });
    if (!response.ok) throw new InstagramSoundError(`Instagram did not return this song (HTTP ${response.status}).${await refusalReason(response)}`);
    const parsed = row.partial().safeParse(await response.json()), found = parsed.success ? parsed.data : null, url = previewUrl(found?.download_url) ?? previewUrl(found?.on_platform_audio_preview_link), page = pageUrl(found?.on_platform_audio_preview_link);
    if (page) pages.instagram.set(id, page);
    if (found?.title && !known.has(id)) known.set(id, { id, title: found.title, ...(found.display_artist ? { by: found.display_artist } : {}) });
    if (url) previews.set(id, url);
    return url;
  };

  /** Thirty seconds of the same song from Apple's public search. It knows records, not the sounds people make themselves. */
  const appleSample = async (id: string): Promise<string | null> => {
    const song = known.get(id);
    if (!song?.by || song.by.startsWith('@')) return null;
    const response = await fetch(`${APPLE_SEARCH}?${new URLSearchParams({ term: `${song.title} ${song.by}`, media: 'music', entity: 'song', limit: '10' })}`, { redirect: 'error', signal: signal() });
    const parsed = response.ok ? appleAnswer.safeParse(await response.json()) : null;
    for (const result of parsed?.success ? parsed.data.results : []) {
      const sample = result && urlOn(result.previewUrl, APPLE_HOSTS), page = result && urlOn(result.trackViewUrl, ['music.apple.com', 'itunes.apple.com']);
      if (!result || !sample || !page || !sameSong(song, { title: result.trackName, by: result.artistName })) continue;
      pages.apple.set(id, page);
      return sample;
    }
    return null;
  };
  const read = async (response: Response, courtesyOf?: 'apple'): Promise<InstagramSoundPreview | null> => {
    if (!response.ok || !response.body) { if (!response.bodyUsed) await response.body?.cancel(); return null; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength;
      if (size > MAX_PREVIEW_BYTES) throw new InstagramSoundError('This preview is too large to play.');
      chunks.push(chunk);
    }
    const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    // Apple names its samples x-m4p, which a player refuses although it can play them.
    return { bytes: new Uint8Array(Buffer.concat(chunks)), mimeType: courtesyOf ? 'audio/mp4' : /^(audio\/[\w.+-]+|video\/mp4)$/u.test(type) ? type : 'audio/mp4', ...(courtesyOf ? { courtesyOf } : {}) };
  };
  const fromInstagram = async (id: string): Promise<InstagramSoundPreview | null> => {
    const listed = previews.get(id), first = listed ?? await lookUpPreview(id);
    if (!first) return null;
    const played = await read(await fetchMedia(first, PREVIEW_HOSTS, signal()));
    if (played || listed === undefined) return played;
    const fresh = await lookUpPreview(id);
    return fresh ? read(await fetchMedia(fresh, PREVIEW_HOSTS, signal())) : null;
  };

  const check = async (account: Account, kind: InstagramSoundKind): Promise<Fetched> => {
    const sounds = await request(account, kind), at = now();
    const fetched = { at: at.getTime(), accountId: account.accountId, sounds };
    trending.set(kind, fetched);
    // An empty answer says nothing about the songs that were there yesterday.
    if (sounds.length > 0) {
      const listed: readonly SoundName[] = sounds.map(({ id, title, by }) => ({ id, title, ...(by === undefined ? {} : { by }) }));
      // The list is still worth showing when the note of it could not be saved.
      try { await save(recordSoundDay(await history(), { date: soundDate(at), kind, sounds: listed })); } catch { /* Tried again at the next check. */ }
    }
    return fetched;
  };

  const checkToday = (): Promise<void> => inTurn(async () => {
    if (lifecycle.signal.aborted) return;
    try {
      const account = await deps.account();
      if (!account) return;
      const today = soundDate(now()), saved = await history();
      for (const kind of INSTAGRAM_SOUND_KINDS) if (!saved.some(day => day.kind === kind && day.date === today)) await check(account, kind);
    } catch { /* No connection or an expired token. The next hour tries again, and opening the list says why. */ }
  });

  return {
    checkToday,
    startDailyChecks(): void {
      if (timers.length > 0) return;
      timers = [setTimeout(() => void checkToday(), FIRST_CHECK_MS), setInterval(() => void checkToday(), DAILY_CHECK_MS)];
      for (const timer of timers) timer.unref();
    },
    shutdown(): void {
      lifecycle.abort();
      for (const timer of timers) clearTimeout(timer);
    },
    /** The title Instagram gave this song, if it was listed since the app opened. */
    titleOf: (id: string): string | undefined => names.get(id),
    async list(payload: unknown): Promise<ApiResponse<InstagramSoundListing>> {
      const parsed = z.strictObject({ kind: kindSchema, query: z.string().trim().max(100).optional(), refresh: z.boolean().optional() }).safeParse(payload);
      if (!parsed.success || lifecycle.signal.aborted) return fail('INVALID_INPUT', 'Choose music or original sounds, and a search of up to 100 characters.');
      const { kind, query, refresh } = parsed.data;
      try {
        const account = await deps.account();
        if (!account) return fail('PERMISSION_DENIED', 'Connect Instagram in Publishing Accounts to see its songs.');
        const owned = (sound: InstagramSound): InstagramSound => deps.own?.has(sound) ? { ...sound, own: true } : sound;
        if (query) return ok({ kind, sounds: (await request(account, kind, query)).map(owned), droppedOff: [] });
        return await inTurn(async () => {
          const last = trending.get(kind);
          const reusable = !refresh && last !== undefined && last.accountId === account.accountId && now().getTime() - last.at < REUSE_MS && soundDate(new Date(last.at)) === soundDate(now());
          const { sounds } = reusable ? last : await check(account, kind);
          const { trendOf, droppedOff, trackedSince } = describeSoundDays(await history(), kind, soundDate(now()));
          return ok({ kind, sounds: sounds.map(sound => ({ ...owned(sound), trend: trendOf(sound.id) })), droppedOff, ...(trackedSince === undefined ? {} : { trackedSince }) });
        });
      } catch (error) {
        return fail('UNKNOWN_ERROR', error instanceof InstagramSoundError ? error.message : 'Instagram could not be reached. Check the connection and try again.');
      }
    },
    async preview(payload: unknown): Promise<ApiResponse<InstagramSoundPreview>> {
      const parsed = z.strictObject({ id: soundId, listen: z.literal(true).optional(), notInstagram: z.literal(true).optional(), title: z.string().max(300).optional(), by: z.string().max(300).optional() }).safeParse(payload);
      if (!parsed.success || lifecycle.signal.aborted) return fail('INVALID_INPUT', 'Choose a song from the list.');
      const { id, listen, notInstagram, title, by } = parsed.data;
      const fromFolder = async (): Promise<InstagramSoundPreview | null> => {
        const song = known.get(id) ?? (title ? { id, title, ...(by ? { by } : {}) } : null);
        return song && deps.own ? deps.own.play(song, signal()).catch(() => null) : null;
      };
      const named = known.has(id) || title !== undefined, file = await fromFolder();
      if (file) return ok(file);
      let refused: string | null = null;
      if (!notInstagram) try {
        const own = await fromInstagram(id);
        if (own) return ok(own);
      } catch (error) {
        refused = error instanceof InstagramSoundError ? error.message : 'The preview could not be loaded. Check the connection and try again.';
      }
      // Instagram has only just said what this song is called.
      const late = named ? null : await fromFolder();
      if (late) return ok(late);
      if (listen) try {
        const sample = await appleSample(id), played = sample && await read(await fetchMedia(sample, APPLE_HOSTS, signal()), 'apple');
        if (played) return ok(played);
      } catch { /* What Instagram said is the better explanation. */ }
      return fail(refused ? 'UNKNOWN_ERROR' : 'INVALID_INPUT', refused ?? 'Instagram gave no preview for this song.');
    },
    /** Opens a page this service was given itself. An address never comes from the window. */
    async open(payload: unknown): Promise<ApiResponse<null>> {
      const parsed = z.strictObject({ id: soundId, where: z.enum(['instagram', 'apple']) }).safeParse(payload), page = parsed.success ? pages[parsed.data.where].get(parsed.data.id) : undefined;
      if (!page || !deps.openPage) return fail('INVALID_INPUT', 'There is no page for this song.');
      await deps.openPage(page);
      return ok(null);
    }
  };
}
