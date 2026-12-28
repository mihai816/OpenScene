export const MUSIC_FOLDER_CHANNELS = { get: 'music-folder:get', choose: 'music-folder:choose', refresh: 'music-folder:refresh', forget: 'music-folder:forget', songs: 'music-folder:songs', play: 'music-folder:play', use: 'music-folder:use' } as const;
/** The folder with the user's own songs. The window gets its name, not where it is. */
export type MusicFolderStatus = { readonly name: string | null; readonly songs: number; readonly reading: boolean; readonly missing?: true };
/** One song in that folder. The id stands for the file, whose place stays in the main process. */
export type MusicFolderSong = { readonly id: string; readonly title: string; readonly by?: string; /** What the file is called once it is in a project. */ readonly file: string };
export type UseMusicFolderSong = { readonly projectId: string; readonly songId: string };
