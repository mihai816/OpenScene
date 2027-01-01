import { useEffect, useState } from 'react';

import { barCountFor, barHeights, PEAKS_PER_SECOND, peaksKey, type PeakClip } from '../../../shared/audioPeaks';

/**
 * The shape of a sound, on the desktop timeline.
 *
 * An audio clip was a coloured block with a filename on it: nothing to aim at,
 * so finding a beat or a gap meant scrubbing and listening one guess at a time.
 * The phone learned to draw this first; a feature that lives on one surface is
 * the gap this repository keeps closing, and the rules for *what* to draw are
 * shared so the same clip has the same shape in both places.
 *
 * Read by FFmpeg in the main process, once per source. Web Audio can only decode
 * a file it holds in full, so ten 4K clips put five gigabytes of video into this
 * window to draw a few hundred bars, and the editor froze.
 *
 * Best-effort throughout: nothing blocks an edit, nothing throws outward, and a
 * source that will not decode leaves the clip drawn exactly as it was before.
 */

/**
 * One envelope per source, not one per clip.
 *
 * Reading per clip would go through a ten-minute track once for every cut made
 * from it. The envelope is read once,
 * kept at a fixed resolution, and every clip's bars are taken out of it —
 * trimming a clip then costs an array slice rather than a decode.
 */
const envelopes = new Map<string, readonly number[]>();

/** Bars, per clip and width, so redrawing a scrolled timeline costs nothing. */
const bars = new Map<string, readonly number[]>();

/** Enough for a busy timeline; an envelope is numbers, not audio. */
const MAX_CACHED_ENVELOPES = 24;
const MAX_CACHED_BARS = 200;

/** One file at a time: a screenful of clips would otherwise ask for all of it at once. */
let queue: Promise<unknown> = Promise.resolve();
/** Goes up when everything still waiting is for a project that was closed. */
let round = 0;

function remember<T>(store: Map<string, T>, key: string, value: T, limit: number): void {
  store.set(key, value);
  if (store.size > limit) {
    const oldest = store.keys().next();
    if (!oldest.done) store.delete(oldest.value);
  }
}

/** The loudest sample in each step, across the whole file. */
async function envelopeFor(projectId: string, assetId: string): Promise<readonly number[]> {
  const cached = envelopes.get(assetId);
  if (cached !== undefined) return cached;

  const asked = round;
  const read = queue.then(async () => {
    if (asked !== round) return [];
    const existing = envelopes.get(assetId);
    if (existing !== undefined) return existing;
    try {
      const response = await window.videoTool.getAssetSoundPeaks({ projectId, assetId });
      const peaks = response.ok ? response.value : [];
      if (asked !== round) return peaks;
      remember(envelopes, assetId, peaks, MAX_CACHED_ENVELOPES);
      return peaks;
    } catch {
      // A file that cannot be read is a clip drawn as a block, which is what it
      // looked like before this existed.
      remember(envelopes, assetId, [], MAX_CACHED_ENVELOPES);
      return [] as readonly number[];
    }
  });
  queue = read.catch(() => undefined);
  return read;
}

/** The clip's window of the envelope, reduced to the bars the width allows. */
function barsFrom(envelope: readonly number[], clip: PeakClip, count: number): readonly number[] {
  if (envelope.length === 0 || count <= 0) return [];
  const perMs = PEAKS_PER_SECOND / 1000;
  const from = Math.max(0, Math.floor(clip.sourceStartMs * perMs));
  const to = Math.min(envelope.length, Math.ceil(clip.sourceEndMs * perMs));
  const window = envelope.slice(from, Math.max(from + 1, to));

  const peaks = new Array<number>(count).fill(0);
  for (let bar = 0; bar < count; bar += 1) {
    const start = Math.floor((bar * window.length) / count);
    const end = Math.max(start + 1, Math.floor(((bar + 1) * window.length) / count));
    let loudest = 0;
    for (let index = start; index < end; index += 1) {
      const level = window[index] ?? 0;
      if (level > loudest) loudest = level;
    }
    peaks[bar] = loudest;
  }
  return barHeights(peaks);
}

export function useClipWaveform(input: {
  readonly projectId: string;
  readonly assetId: string;
  readonly clip: PeakClip;
  readonly widthPx: number;
}): readonly number[] {
  const { projectId, assetId, clip, widthPx } = input;
  const count = barCountFor(clip, widthPx);
  const key = peaksKey(assetId, clip, count);
  const [heights, setHeights] = useState<readonly number[]>(() => bars.get(key) ?? []);

  useEffect(() => {
    if (count === 0) {
      setHeights([]);
      return;
    }
    const known = bars.get(key);
    if (known !== undefined) {
      setHeights(known);
      return;
    }
    let live = true;
    const asked = round;
    void envelopeFor(projectId, assetId).then((envelope) => {
      if (asked !== round) return;
      const drawn = barsFrom(envelope, clip, count);
      remember(bars, key, drawn, MAX_CACHED_BARS);
      if (live) setHeights(drawn);
    });
    return () => {
      live = false;
    };
    // `clip` is read through `key`, which rounds the source window: nudging a
    // trim by a frame must not throw the reading away and ask for another.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, assetId, key, count]);

  return heights;
}

/** The project was closed: forget its sounds and do not read the ones still waiting. */
export function releaseClipWaveforms(): void {
  envelopes.clear();
  bars.clear();
  round += 1;
}

/** Test seam: module-level state is deliberate, and deliberate state has to be resettable. */
export function resetClipWaveformsForTests(): void {
  envelopes.clear();
  bars.clear();
  queue = Promise.resolve();
}
