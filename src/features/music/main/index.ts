import { app as electronApp, dialog, shell } from 'electron';
import { join } from 'node:path';
import { getWorkspaceWindow, handleFromWorkspace, type AppContext } from '../../../main/appContext';
import { discoverFfmpeg } from '../../../main/ffmpegDiscovery';
import { fail, ok } from '../../../main/ipcResponses';
import { INSTAGRAM_SOUND_CHANNELS } from '../shared/instagramSounds';
import { MUSIC_FOLDER_CHANNELS } from '../shared/musicFolder';
import { instagramSongTempo } from './instagramSongTempo';
import { createInstagramSoundService } from './instagramSounds';
import { MusicFolder, useMusicFolderSong } from './musicFolder';

type InstagramAccount = Parameters<typeof createInstagramSoundService>[0]['account'];

/** The user's own folder of songs, and the songs trending on Instagram. */
export function createMusic(app: AppContext, account: InstagramAccount) {
  const ffmpegPath = async () => { const ffmpeg = await discoverFfmpeg(); return ffmpeg.kind === 'unavailable' ? null : ffmpeg.executablePath; };
  const folder = new MusicFolder({ directory: app.userData, ffmpegPath });
  const instagram = createInstagramSoundService({ own: folder, account, historyFile: join(app.userData, 'instagram-sounds.json'), openPage: url => shell.openExternal(url) });
  const denied = 'Untrusted music folder request.';
  return {
    instagram,
    songTempo: async (soundId: string, signal: AbortSignal) => {
      const ffmpeg = await ffmpegPath();
      return ffmpeg === null ? null : instagramSongTempo(instagram.preview, soundId, ffmpeg, signal);
    },
    folderSongs: { list: () => folder.list(), fileFor: (id: string, signal: AbortSignal) => folder.fileFor(id, signal) },
    load: () => folder.load(),
    registerIpc(): void {
      for (const action of ['list', 'preview', 'open'] as const) {
        handleFromWorkspace(INSTAGRAM_SOUND_CHANNELS[action], 'Untrusted publishing request.', payload => instagram[action](payload));
      }
      instagram.startDailyChecks();
      for (const action of ['get', 'choose', 'refresh', 'forget'] as const) {
        handleFromWorkspace(MUSIC_FOLDER_CHANNELS[action], denied, async () => {
          try {
            const window = getWorkspaceWindow();
            if (action === 'choose' && window) {
              const chosen = await dialog.showOpenDialog(window, { title: 'Choose the folder with your songs', defaultPath: electronApp.getPath('music'), properties: ['openDirectory'] });
              if (!chosen.canceled && chosen.filePaths[0]) await folder.choose(chosen.filePaths[0]);
            } else if (action === 'refresh') void folder.refresh();
            else if (action === 'forget') await folder.forget();
            return ok(folder.status());
          } catch { return fail('UNKNOWN_ERROR', 'The music folder could not be used. Choose another one.'); }
        });
      }
      handleFromWorkspace(MUSIC_FOLDER_CHANNELS.songs, denied, () => ok(folder.list()));
      handleFromWorkspace(MUSIC_FOLDER_CHANNELS.play, denied, async songId => {
        const sound = typeof songId === 'string' ? await folder.playById(songId, AbortSignal.timeout(60_000)).catch(() => null) : null;
        return sound ? ok(sound) : fail('ASSET_NOT_FOUND', 'This song could not be read. Choose another one.');
      });
      handleFromWorkspace(MUSIC_FOLDER_CHANNELS.use, denied, payload => useMusicFolderSong({ folder, projects: app.projects, assets: app.assets }, payload));
    },
    shutdown: () => instagram.shutdown()
  };
}
