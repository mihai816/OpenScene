import type { AppContext } from './appContext';
import { requireFfmpeg } from './appContext';
import { measureExportedFile } from './exportMeasurement';

/** The real length, size and sound of an imported file. */
export async function measureVideoSource({ assets }: Pick<AppContext, 'assets'>, projectId: string, assetId: string) {
  const ffmpegPath = await requireFfmpeg(() => new Error('Source inspection requires configured FFmpeg and FFprobe.'));
  const source = await assets.openPlaybackSource(projectId, assetId);
  if (!source) throw new Error('The local source is unavailable.');
  try {
    const measured = await measureExportedFile({ ffmpegPath, filePath: source.filePath });
    if (!measured) throw new Error('Source inspection requires FFprobe beside FFmpeg.');
    return { durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx, hasSoundTrack: measured.hasSoundTrack };
  } finally { await source.file.close(); }
}
