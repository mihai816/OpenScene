import { useEffect, useState } from 'react';
import type { LocalProjectSnapshot, MediaAsset } from '../../../shared/timelineTypes';

/** Which sound file of a project goes into what is made from it. Kept beside the Instagram song, not in the project file. */
const STORAGE_KEY = 'openscene.own.song.v1';
const CHANGE_EVENT = 'openscene-own-song-change';

function read(): Readonly<Record<string, string>> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) : {};
  } catch { return {}; }
}

export type OwnSongChoice = { /** Null as well when the file has left the project. */ readonly ownSong: MediaAsset | null; readonly chooseOwn: (assetId: string | null) => void };

export function useOwnSong(project: LocalProjectSnapshot | null | undefined): OwnSongChoice {
  const projectId = project?.id, [assetId, setAssetId] = useState<string | null>(null);
  useEffect(() => {
    const load = (): void => setAssetId(projectId === undefined ? null : read()[projectId] ?? null);
    load();
    window.addEventListener(CHANGE_EVENT, load);
    return () => window.removeEventListener(CHANGE_EVENT, load);
  }, [projectId]);
  return {
    ownSong: project?.assets.find(asset => asset.id === assetId && asset.kind === 'audio') ?? null,
    chooseOwn: next => {
      setAssetId(next);
      if (projectId === undefined) return;
      try {
        const { [projectId]: _previous, ...others } = read();
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next === null ? others : { ...others, [projectId]: next }));
        window.dispatchEvent(new Event(CHANGE_EVENT));
      } catch { /* The choice still applies while this page is open. */ }
    }
  };
}

export const songFileTitle = (name: string): string => name.replace(/\.[^.]+$/u, '');
