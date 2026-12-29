import { app, dialog } from 'electron';
import { EXPORT_FOLDER_CHANNELS } from '../shared/exportFolder';
import { getWorkspaceWindow, handleFromWorkspace } from './appContext';
import { ExportFolderError, type ExportFolder } from './exportFolder';
import { fail, ok } from './ipcResponses';

export function registerExportFolderIpc(exportFolder: ExportFolder): void {
  for (const action of ['get', 'choose', 'reset'] as const) {
    handleFromWorkspace(EXPORT_FOLDER_CHANNELS[action], 'Untrusted export folder request.', async () => {
      try {
        const window = getWorkspaceWindow();
        if (action === 'choose' && window) {
          const chosen = await dialog.showOpenDialog(window, { title: 'Choose where to save exported videos', defaultPath: app.getPath('videos'), properties: ['openDirectory', 'createDirectory'] });
          if (!chosen.canceled && chosen.filePaths[0]) await exportFolder.choose(chosen.filePaths[0]);
        } else if (action === 'reset') await exportFolder.reset();
        return ok(await exportFolder.status());
      } catch (error) { return fail('UNKNOWN_ERROR', error instanceof ExportFolderError ? error.message : 'The export folder could not be changed. Try again.'); }
    });
  }
}
