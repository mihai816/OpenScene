import { releaseClipThumbnails } from './editor/clipThumbnails';
import { releaseClipWaveforms } from './editor/clipWaveform';

/**
 * Leaves the open project and gives back what it took: decoded video, pictures and sounds.
 *
 * A player that is only taken off the page keeps its file open and its video in memory until the browser
 * happens to clean up, so the players that went away with the project are emptied by hand.
 */
export function releaseProject(close: () => void): void {
  const players = [...document.querySelectorAll<HTMLMediaElement>('video, audio')];
  close();
  releaseClipThumbnails();
  releaseClipWaveforms();
  // After the page was drawn without the project.
  setTimeout(() => {
    for (const player of players) if (!player.isConnected) { player.removeAttribute('src'); player.load(); }
    window.videoTool.releaseMemory?.();
  }, 100);
}
