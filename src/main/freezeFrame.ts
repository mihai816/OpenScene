import { randomUUID } from 'node:crypto';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sourceTimeMsAt } from '../shared/timelineClipGeometry';
import { STILL_DEFAULT_HOLD_MS } from '../shared/timelineStills';
import type { MediaAsset, PersistedTimelineClip } from '../shared/timelineTypes';
import { run } from './editPerception';

/** Seeking to the very end of a file finds no frame. */
const LAST_FRAME_MS = 50;

export type FrozenFrame = {
  readonly asset: MediaAsset;
  readonly open: () => ReturnType<typeof open>;
  readonly discard: () => Promise<void>;
};

/** Save one full-size frame of a clip's footage as a picture. Call `discard` once it has been copied. */
export const captureFrame = ({ clip, atMs, ...input }: {
  readonly ffmpegPath: string; readonly filePath: string; readonly clip: PersistedTimelineClip; readonly atMs: number; readonly name: string; readonly signal?: AbortSignal | undefined;
}): Promise<FrozenFrame> => captureSourceFrame({ ...input, sourceMs: Math.min(sourceTimeMsAt(clip, atMs), clip.sourceDurationMs - LAST_FRAME_MS) });

/** The same for a time in the file itself. */
export async function captureSourceFrame(input: { readonly ffmpegPath: string; readonly filePath: string; readonly sourceMs: number; readonly name: string; readonly signal?: AbortSignal | undefined }): Promise<FrozenFrame> {
  const directory = await mkdtemp(join(tmpdir(), 'openscene-freeze-'));
  const discard = (): Promise<void> => rm(directory, { recursive: true, force: true });
  try {
    const path = join(directory, 'frame.png');
    const { ok } = await run(input.ffmpegPath, ['-hide_banner', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-ss', (Math.max(0, input.sourceMs) / 1_000).toFixed(3), '-i', input.filePath, '-frames:v', '1', '-an', path], input.signal);
    input.signal?.throwIfAborted();
    const bytes = ok ? await readFile(path).catch(() => null) : null;
    if (bytes === null || bytes.byteLength < 24) throw new Error('That frame could not be read from the footage.');
    const id = randomUUID(), now = new Date().toISOString();
    return {
      // A PNG states its size in the first chunk, after the display rotation is applied.
      asset: { id, displayName: input.name, projectRelativePath: `assets/${id}/original.png`, kind: 'image', mimeType: 'image/png', byteLength: bytes.byteLength,
        metadata: { durationMs: STILL_DEFAULT_HOLD_MS, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }, createdAt: now, updatedAt: now },
      open: () => open(path, 'r'),
      discard
    };
  } catch (error) {
    await discard();
    throw error;
  }
}
