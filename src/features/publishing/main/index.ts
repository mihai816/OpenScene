import { dialog, shell } from 'electron';
import { getWorkspaceWindow, handleFromWorkspace, type AppContext } from '../../../main/appContext';
import { PUBLISH_CHANNELS } from '../shared/publishing';
import { createPublishingService } from './publishingService';

/** Connected YouTube, TikTok and Instagram accounts, and sending finished exports to them. */
export function createPublishing(app: AppContext) {
  const service = createPublishingService(app.credentials, app.exports, url => shell.openExternal(url), async name => {
    const options = { defaultPath: name, filters: [{ name: 'MP4 video', extensions: ['mp4'] }] };
    const window = getWorkspaceWindow();
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    return result.canceled ? undefined : result.filePath;
  });
  const denied = 'Untrusted publishing request.';
  return {
    service,
    registerIpc(): void {
      handleFromWorkspace(PUBLISH_CHANNELS.accounts, denied, () => service.accounts());
      for (const action of ['connect', 'disconnect', 'upload', 'saveFile'] as const) {
        handleFromWorkspace(PUBLISH_CHANNELS[action], denied, payload => service[action](payload));
      }
    },
    shutdown: () => service.shutdown()
  };
}
