import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBeats } from '../../../shared/audioRhythm';
import type { InstagramSoundPreview } from '../shared/instagramSounds';
import type { ApiResponse } from '../../../shared/models';
import { readSoundEnergy } from '../../../main/audioAnalysis';

export type SongTempo = { readonly bpm: number; readonly firstBeatMs: number };

/** The tempo of a song's preview, so a reel can be cut to it. The preview is measured and thrown away: the song itself stays with Instagram. */
export async function instagramSongTempo(preview: (payload: unknown) => Promise<ApiResponse<InstagramSoundPreview>>, id: string, ffmpegPath: string, signal: AbortSignal): Promise<SongTempo | null> {
  const response = await preview({ id });
  signal.throwIfAborted();
  if (!response.ok) return null;
  const directory = await mkdtemp(join(tmpdir(), 'openscene-song-'));
  try {
    const filePath = join(directory, 'preview');
    await writeFile(filePath, response.value.bytes, { mode: 0o600 });
    const energy = await readSoundEnergy({ ffmpegPath, filePath, startMs: 0, endMs: 60_000, signal, songOnly: true }), beats = energy && findBeats(energy.bass, energy.full);
    return beats?.beatsMs.length ? { bpm: beats.bpm, firstBeatMs: beats.beatsMs[0]! } : null;
  } finally { await rm(directory, { recursive: true, force: true }); }
}
