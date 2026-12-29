import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMediaProcess } from '../../../main/mediaProcess';

const SECTION_TIMEOUT_MS = 15 * 60_000;

/**
 * One part of a video as its own file, at full size.
 *
 * Encoded again rather than copied: a copied stream can only start at a
 * keyframe, which would move every time in the clip by up to several seconds.
 */
export async function extractVideoSection(ffmpegPath: string, filePath: string, section: { readonly startMs: number; readonly endMs: number }, signal: AbortSignal, encoder: readonly string[] = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17']): Promise<{ readonly path: string; readonly discard: () => Promise<void> }> {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-section-'));
  const discard = (): Promise<void> => rm(directory, { recursive: true, force: true });
  try {
    const path = join(directory, 'section.mp4');
    await runMediaProcess(ffmpegPath, [
      '-nostdin', '-hide_banner', '-v', 'error', '-protocol_whitelist', 'file',
      '-ss', (section.startMs / 1000).toFixed(3), '-i', filePath, '-t', ((section.endMs - section.startMs) / 1000).toFixed(3),
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      ...encoder, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', path
    ], signal, SECTION_TIMEOUT_MS);
    return { path, discard };
  } catch (error) {
    await discard();
    throw error;
  }
}
