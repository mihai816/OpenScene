import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron';
import type { AssetLibraryStore } from './assetLibraryStore';
import type { CredentialStore } from './credentialStore';
import type { ExportIpcService } from './exportIpcService';
import type { FootageModels } from './footageModels';
import type { ProjectStore } from './projectStore';
import type { TranscriptionService } from './transcriptionService';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { fail } from './ipcResponses';
import { IPC_CHANNELS } from '../shared/ipc';

/** What the editor lends to every feature. A feature takes this instead of reaching into the startup file or into another feature. */
export interface AppContext {
  /** Where the app keeps its own files. */
  readonly userData: string;
  readonly projects: ProjectStore;
  readonly assets: AssetLibraryStore;
  readonly credentials: CredentialStore;
  readonly transcription: TranscriptionService;
  readonly exports: ExportIpcService;
  /** The models that may look at footage. */
  readonly footage: FootageModels;
}

let workspaceWindow: BrowserWindow | null = null;
export function setWorkspaceWindow(window: BrowserWindow | null): void { workspaceWindow = window; }
export function getWorkspaceWindow(): BrowserWindow | null { return workspaceWindow && !workspaceWindow.isDestroyed() ? workspaceWindow : null; }

export function isWorkspaceSender(event: IpcMainInvokeEvent): boolean {
  const own = getWorkspaceWindow();
  return own !== null && event.sender === own.webContents && event.senderFrame === event.sender.mainFrame;
}

/** Answers a request only when it comes from the workspace window itself, and says `denied` otherwise. */
export function handleFromWorkspace(channel: string, denied: string, answer: (payload: unknown) => unknown): void {
  ipcMain.handle(channel, (event, payload: unknown) => isWorkspaceSender(event) ? answer(payload) : fail('PERMISSION_DENIED', denied));
}

export function broadcast(channel: string, ...payload: readonly unknown[]): void {
  for (const window of BrowserWindow.getAllWindows()) if (!window.webContents.isDestroyed()) window.webContents.send(channel, ...payload);
}

export function notifyProjectsChanged(): void { broadcast(IPC_CHANNELS.projectsChanged); }
export function notifyProjectTimelineChanged(projectId: string): void { broadcast(IPC_CHANNELS.projectTimelineChanged, { projectId }); }

/** The FFmpeg to run, or the error `missing` makes from the reason there is none. */
export async function requireFfmpeg(missing: (reason: string) => Error = reason => new Error(reason)): Promise<string> {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw missing(ffmpeg.reason);
  return ffmpeg.executablePath;
}
