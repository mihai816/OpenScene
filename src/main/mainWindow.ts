import { app, BrowserWindow, nativeTheme } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { getWorkspaceWindow, setWorkspaceWindow } from './appContext';
import { windowControlsOverlay } from './applicationMenu';
import { resolvePreloadScriptPath } from './preloadPath';

/**
 * Application identity set in code rather than inferred from package metadata.
 * macOS reads the application-menu title from the running bundle, so a dev run
 * still shows Electron; this is what a packaged build and the About panel use.
 */
export const APP_NAME = 'OpenScene';
/** Window icon for platforms that take one; macOS uses the bundle icon. */
function appIconPath(mainDirectory: string): string | undefined {
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(mainDirectory, '../../resources/icon.png');
  return existsSync(iconPath) ? iconPath : undefined;
}

/** @param mainDirectory the folder of the running main script, which the other built files sit beside. */
export function createWindow(mainDirectory: string): void {
  const icon = appIconPath(mainDirectory);
  const mainWindow = new BrowserWindow({
    width: 1220,
    height: 820,
    minWidth: 980,
    minHeight: 680,
    title: APP_NAME,
    ...(icon === undefined ? {} : { icon }),
    backgroundColor: '#10100f',
    show: false,
    // Keep platform caption controls and let the renderer draw the title bar around them.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarStyle: 'hidden' as const, titleBarOverlay: windowControlsOverlay(nativeTheme.shouldUseDarkColors ? 'dark' : 'light') }),
    webPreferences: {
      preload: resolvePreloadScriptPath(mainDirectory),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  });
  setWorkspaceWindow(mainWindow);
  mainWindow.once('closed', () => { if (getWorkspaceWindow() === null) setWorkspaceWindow(null); });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('restore', () => {
    mainWindow.webContents.invalidate();
  });

  // Keep native accelerators registered while the renderer draws the window menu.
  if (process.platform !== 'darwin') mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  mainWindow.webContents.on('console-message', (details) => {
    if (details.level !== 'warning' && details.level !== 'error') return;
    const log = details.level === 'error' ? console.error : console.warn;
    log(`[OpenScene][Renderer] console.${details.level} ${JSON.stringify({
      message: details.message,
      source: details.sourceId,
      line: details.lineNumber
    })}`);
  });
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => {
    console.error(`[OpenScene][Renderer] preload.failed ${JSON.stringify({ preloadPath, error: error.message })}`);
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    console.error(`[OpenScene][Renderer] load.failed ${JSON.stringify({ errorCode, errorDescription, url: validatedURL })}`);
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[OpenScene][Renderer] process.gone ${JSON.stringify({ reason: details.reason, exitCode: details.exitCode })}`);
  });

  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  if (typeof devServerUrl === 'string' && devServerUrl.length > 0) {
    void mainWindow.loadURL(devServerUrl);
    return;
  }

  void mainWindow.loadFile(join(mainDirectory, '../renderer/index.html'));
}
