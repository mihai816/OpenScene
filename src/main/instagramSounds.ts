import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  describeSoundDays, INSTAGRAM_SOUND_KINDS, recordSoundDay, soundDate,
  type InstagramSound, type InstagramSoundKind, type InstagramSoundListing, type InstagramSoundPreview, type SoundDay, type SoundName
} from '../shared/instagramSounds';
import type { ApiResponse } from '../shared/models';
import { fail, ok } from './ipcResponses';
import { INSTAGRAM_API, refusalReason } from './publishVideo';
import { replaceFile } from './replaceFile';

type Account = { readonly accountId: string; readonly accessToken: string };
type Fetched = { readonly at: number; readonly accountId: string; readonly sounds: readonly InstagramSound[] };

const REUSE_MS = 30 * 60_000;
const DAILY_CHECK_MS = 60 * 60_000;
const FIRST_CHECK_MS = 30_000;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PREVIEW_BYTES = 25_000_000;
/** Where Meta serves media from. The address comes from its answer, so it is checked like the upload addresses are. */
const PREVIEW_HOSTS = ['.fbcdn.net', '.cdninstagram.com'];

const soundId = z.string().regex(/^\d{1,40}$/u);
const kindSchema = z.enum(INSTAGRAM_SOUND_KINDS);
const text = z.string().trim().min(1).transform(value => value.slice(0, 300));
const row = z.object({
  audio_id: soundId, title: text.nullish().catch(null), display_artist: text.nullish().catch(null), ig_username: text.nullish().catch(null),
  duration_in_ms: z.number().positive().nullish().catch(null), download_url: z.string().nullish().catch(null)
});
const daySchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u), kind: kindSchema,
  sounds: z.array(z.object({ id: soundId, title: z.string(), by: z.string().optional() })) });

class InstagramSoundError extends Error {}

function previewUrl(candidate: string | null | undefined): string | null {
  const url = candidate ? URL.parse(candidate) : null;
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.port && PREVIEW_HOSTS.some(host => url.hostname.endsWith(host)) ? url.href : null;
}

/** Instagram's own song list for the connected account, and a daily note of what was trending. */
export function createInstagramSoundService(deps: { readonly account: () => Promise<Account | null>; readonly historyFile: string; readonly now?: () => Date }) {
  const now = deps.now ?? (() => new Date());
  const lifecycle = new AbortController();
  const trending = new Map<InstagramSoundKind, Fetched>();
  const previews = new Map<string, string>();
  const names = new Map<string, string>();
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
      const { audio_id: id, title, display_artist, ig_username, duration_in_ms, download_url } = parsed.data;
      const by = display_artist ?? (ig_username ? `@${ig_username}` : undefined), url = previewUrl(download_url), name = title ?? 'Original audio';
      if (url) previews.set(id, url); else previews.delete(id);
      names.set(id, name);
      sounds.set(id, { id, title: name, kind, canPreview: url !== null, ...(by ? { by } : {}), ...(duration_in_ms ? { durationMs: Math.round(duration_in_ms) } : {}) });
    }
    return [...sounds.values()];
  };

  /** A song chosen on an earlier day is not in this session's lists, and its old address has expired. */
  const lookUpPreview = async (id: string): Promise<string | null> => {
    const account = await deps.account();
    if (!account) return null;
    const response = await fetch(`${INSTAGRAM_API}/${id}?${new URLSearchParams({ user_id: account.accountId })}`, { headers: { Authorization: `Bearer ${account.accessToken}` }, redirect: 'error', signal: signal() });
    if (!response.ok) throw new InstagramSoundError(`Instagram did not return this song (HTTP ${response.status}).${await refusalReason(response)}`);
    const parsed = z.object({ download_url: z.string().nullish() }).safeParse(await response.json()), url = parsed.success ? previewUrl(parsed.data.download_url) : null;
    if (url) previews.set(id, url);
    return url;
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
        if (query) return ok({ kind, sounds: await request(account, kind, query), droppedOff: [] });
        return await inTurn(async () => {
          const last = trending.get(kind);
          const reusable = !refresh && last !== undefined && last.accountId === account.accountId && now().getTime() - last.at < REUSE_MS && soundDate(new Date(last.at)) === soundDate(now());
          const { sounds } = reusable ? last : await check(account, kind);
          const { trendOf, droppedOff, trackedSince } = describeSoundDays(await history(), kind, soundDate(now()));
          return ok({ kind, sounds: sounds.map(sound => ({ ...sound, trend: trendOf(sound.id) })), droppedOff, ...(trackedSince === undefined ? {} : { trackedSince }) });
        });
      } catch (error) {
        return fail('UNKNOWN_ERROR', error instanceof InstagramSoundError ? error.message : 'Instagram could not be reached. Check the connection and try again.');
      }
    },
    async preview(payload: unknown): Promise<ApiResponse<InstagramSoundPreview>> {
      const parsed = z.strictObject({ id: soundId }).safeParse(payload);
      if (!parsed.success || lifecycle.signal.aborted) return fail('INVALID_INPUT', 'Choose a song from the list.');
      const { id } = parsed.data;
      try {
        const known = previews.get(id), first = known ?? await lookUpPreview(id);
        if (!first) return fail('INVALID_INPUT', 'Instagram gave no preview for this song.');
        const play = (url: string): Promise<Response> => fetch(url, { redirect: 'error', signal: signal() });
        let response = await play(first);
        if (!response.ok && known !== undefined) {
          await response.body?.cancel();
          const fresh = await lookUpPreview(id);
          if (fresh) response = await play(fresh);
        }
        if (!response.ok || !response.body) {
          if (!response.bodyUsed) await response.body?.cancel();
          return fail('UNKNOWN_ERROR', 'This preview has expired. Refresh the list and try again.');
        }
        const chunks: Uint8Array[] = [];
        let size = 0;
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.byteLength;
          if (size > MAX_PREVIEW_BYTES) return fail('UNKNOWN_ERROR', 'This preview is too large to play.');
          chunks.push(chunk);
        }
        const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
        return ok({ bytes: new Uint8Array(Buffer.concat(chunks)), mimeType: /^(audio\/[\w.+-]+|video\/mp4)$/u.test(type) ? type : 'audio/mp4' });
      } catch (error) {
        if (error instanceof InstagramSoundError) return fail('UNKNOWN_ERROR', error.message);
        return fail('UNKNOWN_ERROR', 'The preview could not be loaded. Check the connection and try again.');
      }
    }
  };
}
