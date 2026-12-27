export const MUSIC_FOLDER_CHANNELS = { get: 'music-folder:get', choose: 'music-folder:choose', refresh: 'music-folder:refresh', forget: 'music-folder:forget' } as const;
/** The folder with the user's own songs. The window gets its name, not where it is. */
export type MusicFolderStatus = { readonly name: string | null; readonly songs: number; readonly reading: boolean; readonly missing?: true };
