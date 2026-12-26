import { useEffect, useState } from 'react';
import type { SoundName } from '../../../shared/instagramSounds';

/** The song picked for a project's reel. Kept beside the other export choices, not in the project file. */
const STORAGE_KEY = 'openscene.instagram.song.v1';
const CHANGE_EVENT = 'openscene-instagram-song-change';

export function parseInstagramSongs(raw: string | null): Readonly<Record<string, SoundName>> {
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, Partial<SoundName> | null>).flatMap(([projectId, song]) =>
      song && typeof song.id === 'string' && typeof song.title === 'string'
        ? [[projectId, { id: song.id, title: song.title, ...(typeof song.by === 'string' ? { by: song.by } : {}) }]] : []));
  } catch {
    return {};
  }
}

function read(): Readonly<Record<string, SoundName>> {
  try { return parseInstagramSongs(window.localStorage.getItem(STORAGE_KEY)); } catch { return {}; }
}

export function useInstagramSong(projectId: string | undefined): readonly [SoundName | null, (song: SoundName | null) => void] {
  const [song, setSong] = useState<SoundName | null>(null);
  useEffect(() => {
    const load = (): void => setSong(projectId === undefined ? null : read()[projectId] ?? null);
    load();
    window.addEventListener(CHANGE_EVENT, load);
    return () => window.removeEventListener(CHANGE_EVENT, load);
  }, [projectId]);
  return [song, next => {
    setSong(next);
    if (projectId === undefined) return;
    try {
      const { [projectId]: _previous, ...others } = read();
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next === null ? others : { ...others, [projectId]: { id: next.id, title: next.title, ...(next.by === undefined ? {} : { by: next.by }) } }));
      window.dispatchEvent(new Event(CHANGE_EVENT));
    } catch {
      // The choice still applies while this window is open.
    }
  }];
}
