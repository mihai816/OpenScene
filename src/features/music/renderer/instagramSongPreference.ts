import { useEffect, useState } from 'react';
import type { SoundName } from '../shared/instagramSounds';
import { REEL_VOLUME } from '../../publishing/shared/publishing';

/** The song picked for a project's reel, and how loud. Kept beside the other export choices, not in the project file. */
const STORAGE_KEY = 'openscene.instagram.song.v1';
const CHANGE_EVENT = 'openscene-instagram-song-change';

export type ReelVolumes = { readonly songVolume: number; readonly videoVolume: number };
export type ChosenSong = SoundName & ReelVolumes & { /** When it was chosen: only what is made after that takes it over. */ readonly chosenAt?: string };

const volume = (value: unknown): number => typeof value === 'number' && Number.isInteger(value) && value >= REEL_VOLUME.min && value <= REEL_VOLUME.max ? value : REEL_VOLUME.max;

export function parseInstagramSongs(raw: string | null): Readonly<Record<string, ChosenSong>> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, Partial<ChosenSong> | null>).flatMap(([projectId, song]) =>
      song && typeof song.id === 'string' && typeof song.title === 'string'
        ? [[projectId, { id: song.id, title: song.title, ...(typeof song.by === 'string' ? { by: song.by } : {}), songVolume: volume(song.songVolume), videoVolume: volume(song.videoVolume), ...(typeof song.chosenAt === 'string' ? { chosenAt: song.chosenAt } : {}) }]] : []));
  } catch {
    return {};
  }
}

function read(): Readonly<Record<string, ChosenSong>> {
  try { return parseInstagramSongs(window.localStorage.getItem(STORAGE_KEY)); } catch { return {}; }
}

const SETTLED_KEY = 'openscene.instagram.song.settled.v1';
function settled(): readonly string[] {
  try { const ids: unknown = JSON.parse(window.localStorage.getItem(SETTLED_KEY) ?? '[]'); return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []; } catch { return []; }
}
function settle(projectId: string): void {
  const ids = settled();
  if (!ids.includes(projectId)) window.localStorage.setItem(SETTLED_KEY, JSON.stringify([...ids, projectId].slice(-2_000)));
}
/** What is made from a project takes its song over, once. Removing or changing it there stays the user's choice. */
export function takeSongOver(fromId: string, toId: string, madeAt?: string): void {
  try {
    const songs = read(), song = songs[fromId];
    if (!song || songs[toId] || settled().includes(toId) || (madeAt !== undefined && (song.chosenAt === undefined || madeAt < song.chosenAt))) return;
    settle(toId);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...songs, [toId]: song }));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch { /* The song can still be chosen by hand. */ }
}

export type InstagramSongChoice = {
  readonly song: ChosenSong | null;
  readonly choose: (song: SoundName | null) => void;
  readonly setVolumes: (volumes: Partial<ReelVolumes>) => void;
};

export function useInstagramSong(projectId: string | undefined): InstagramSongChoice {
  const [song, setSong] = useState<ChosenSong | null>(null);
  useEffect(() => {
    const load = (): void => setSong(projectId === undefined ? null : read()[projectId] ?? null);
    load();
    window.addEventListener(CHANGE_EVENT, load);
    return () => window.removeEventListener(CHANGE_EVENT, load);
  }, [projectId]);
  const save = (next: ChosenSong | null): void => {
    setSong(next);
    if (projectId === undefined) return;
    try {
      const { [projectId]: _previous, ...others } = read();
      settle(projectId);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next === null ? others : { ...others, [projectId]: next }));
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      // The choice still applies while this window is open.
    }
  };
  return {
    song,
    choose: next => save(next === null ? null : { id: next.id, title: next.title, ...(next.by === undefined ? {} : { by: next.by }),
      songVolume: song?.songVolume ?? REEL_VOLUME.max, videoVolume: song?.videoVolume ?? REEL_VOLUME.max, chosenAt: new Date().toISOString() }),
    setVolumes: volumes => { if (song !== null) save({ ...song, ...volumes }); }
  };
}
