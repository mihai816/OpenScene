import type { FootageModel } from '../../../main/footageIndex';
import { ask, DATA, kept, line, list, object, whole } from './askModel';
import { forStep } from './tokenLedger';

/** The folder with the person's own songs, as far as a reel needs it. Files are only read, and names are all that leaves this computer. */
export type FolderSongs = {
  readonly list: () => readonly { readonly id: string; readonly title: string; readonly by?: string; readonly file: string }[];
  readonly fileFor: (id: string, signal: AbortSignal) => Promise<{ readonly path: string; readonly name: string; readonly discard: () => Promise<void> } | null>;
};

/** What a song is called everywhere from here on. The name comes out of somebody's file, so it is one plain, short line without the code a download leaves at its end. */
export const folderSongName = (song: { readonly title: string; readonly by?: string }): string => line((song.by ? `${song.by} - ${song.title}` : song.title).replace(/\s*\[[\w-]{11}\]\s*$/u, ''), 140) || 'Song';

/** How many songs are listened to, and how many names are read at most. */
const SHORTLIST = 6, NAMES = 600;

/**
 * The songs of a folder that could belong to these pictures. A folder can hold thousands, so they are first chosen by
 * what Claude knows about them, and only those are listened to. The best one is then chosen by how it really goes.
 */
export async function shortlistSongs({ songs, about, wish, lately, model, directory, signal }: { readonly songs: ReturnType<FolderSongs['list']>; readonly about: string; readonly wish: string; readonly lately: readonly string[]; readonly model: FootageModel; readonly directory: string; readonly signal: AbortSignal }): Promise<readonly string[]> {
  // More than can be read: an even part of the whole folder, so that no letter of the alphabet is favoured.
  const some = songs.length > NAMES ? Array.from({ length: NAMES }, (_, index) => songs[Math.floor(index * songs.length / NAMES)]!) : songs;
  if (some.length <= SHORTLIST) return some.map(song => song.id);
  const request = `${wish ? `What the person asks for: "${wish}".\n` : ''}What the clips show: ${about}\n${lately.length ? `Songs of the last reels, so rather another one this time: ${lately.map(name => JSON.stringify(line(name, 120))).join(', ')}\n` : ''}\nThe songs:\n${some.map((song, index) => `${index + 1}. ${JSON.stringify(folderSongName(song))}`).join('\n')}`;
  const answer = await kept(directory, 'songs', [model.identity, request], () => ask<{ songs: readonly number[] }>(forStep(model, 'songs'), `You choose music for a short reel made from somebody's own clips. From the list, name the ${SHORTLIST} songs that could carry it best, the best one first. Go by what you know of each song: its mood, how it moves, what it sings about and what people connect with it. When the person names a song, an artist or a kind of music, that comes first.
What makes a song good for a reel: a steady beat with a groove, something that is recognised within the first seconds, and a rise within the first minute that a high point can fall on. It lifts the mood of the pictures or answers it with a wink. A hard song suits effort and machines, a warm one suits friends and light. Leave out a song whose words work against the pictures, such as violence over friends at dinner. Make the ${SHORTLIST} different from each other. ${DATA}`, request, object({ songs: list(whole) }), signal));
  const chosen = Array.isArray(answer.songs) ? [...new Set(answer.songs)].flatMap(number => { const song = Number.isInteger(number) ? some[number - 1] : undefined; return song ? [song.id] : []; }) : [];
  return chosen.slice(0, SHORTLIST);
}
