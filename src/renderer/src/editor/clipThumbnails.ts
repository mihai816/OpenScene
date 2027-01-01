import { useEffect, useState } from 'react';

import { thumbnailKey, thumbnailTimesMs, type ThumbnailClip } from '../../../shared/clipThumbnails';

/**
 * Frames along a clip on the desktop timeline.
 *
 * Decoded in the renderer with a hidden `<video>` and a canvas rather than by
 * spawning FFmpeg per frame. The asset already has a playback URL — the program
 * monitor plays it — and Chromium is already decoding that file for preview, so
 * this asks the decoder that is running rather than starting a process per
 * thumbnail and paying to re-open the container each time.
 *
 * Which frames are shown comes from `shared/clipThumbnails`, so a project looks
 * the same here as it does on a phone.
 *
 * Best-effort throughout: nothing blocks an edit, nothing throws outward, and a
 * source that will not decode leaves the clip drawn exactly as it was before.
 */

const cache = new Map<string, string>();

/** Enough for a busy timeline without holding a film's worth of data URLs. */
const MAX_CACHED = 200;

/**
 * One decode at a time, and one element per source.
 *
 * A timeline asks for dozens of frames in a single render. Seeking one element
 * repeatedly is far cheaper than opening one per frame, and doing it serially
 * keeps the editor responsive while the strip fills in — which is the right
 * trade for something nobody is waiting on.
 */
let queue: Promise<unknown> = Promise.resolve();
/** Goes up when everything still waiting is for a project that was closed. */
let round = 0;

function remember(key: string, dataUrl: string): void {
  if (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, dataUrl);
}

/** A video that never answers would otherwise hold up every picture after it. */
const DECODE_TIMEOUT_MS = 10_000;

function inTime(work: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('decode timed out')), DECODE_TIMEOUT_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Resolves when the element has the frame at `atMs` ready to be drawn. */
function seekThumbnailFrame(video: HTMLVideoElement, atMs: number): Promise<void> {
  const targetSeconds = Math.max(0, atMs / 1_000);
  // The first requested frame is often already current after loadeddata.
  // Seeking to the same time emits no seeked event, which used to stall the
  // serial thumbnail queue for every clip that began at source time zero.
  if (video.readyState >= 2 && Math.abs(video.currentTime - targetSeconds) < 0.001) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const done = (): void => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
      resolve();
    };
    const failed = (): void => {
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
      reject(new Error('seek failed'));
    };
    video.addEventListener('seeked', done);
    video.addEventListener('error', failed);
    video.currentTime = targetSeconds;
  });
}

async function load(video: HTMLVideoElement, url: string): Promise<void> {
  video.crossOrigin = 'anonymous';
  video.muted = true;
  video.preload = 'auto';
  // Not attached to the document: it is a decoder, not something to look at.
  await inTime(new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error('load failed')), { once: true });
    video.src = url;
  }));
}

/** Height in device pixels. Small: this is a strip a few millimetres tall. */
const FRAME_HEIGHT = 72;
/** A card in the media list or on Make a reel is a few hundred pixels tall at most. */
const STILL_HEIGHT = 320;

function draw(video: HTMLVideoElement, frameHeight: number): string | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (width <= 0 || height <= 0) return null;
  const canvas = document.createElement('canvas');
  canvas.height = Math.min(frameHeight, height);
  canvas.width = Math.max(1, Math.round((width / height) * canvas.height));
  const context = canvas.getContext('2d');
  if (context === null) return null;
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  // JPEG: a strip of photographic frames, where PNG would be several times the
  // size for a picture nobody inspects.
  return canvas.toDataURL('image/jpeg', 0.6);
}

function framesFor(assetId: string, url: string, timesMs: readonly number[], frameHeight = FRAME_HEIGHT): Promise<readonly string[]> {
  const wanted = timesMs.map((atMs) => ({ atMs, key: `${thumbnailKey(assetId, atMs)}@${frameHeight}` }));
  if (wanted.every(({ key }) => cache.has(key))) {
    return Promise.resolve(wanted.map(({ key }) => cache.get(key) as string));
  }

  const asked = round;
  const work = queue.then(async () => {
    let video: HTMLVideoElement | null = null;
    try {
      const frames: string[] = [];
      for (const { atMs, key } of wanted) {
        if (asked !== round) return [];
        const cached = cache.get(key);
        if (cached !== undefined) {
          frames.push(cached);
          continue;
        }
        if (video === null) {
          video = document.createElement('video');
          await load(video, url);
        }
        await inTime(seekThumbnailFrame(video, atMs));
        const drawn = draw(video, frameHeight);
        if (drawn === null || asked !== round) continue;
        remember(key, drawn);
        frames.push(drawn);
      }
      return frames;
    } catch {
      return [];
    } finally {
      // Dropping the source tells Chromium it may release the decoder.
      if (video !== null) video.src = '';
    }
  });
  queue = work.catch(() => undefined);
  return work;
}

export function useClipThumbnails(input: {
  readonly assetId: string;
  readonly url: string | null;
  readonly clip: ThumbnailClip;
  readonly widthPx: number;
}): readonly string[] {
  const { assetId, url, clip, widthPx } = input;
  const signature = thumbnailTimesMs(clip, widthPx).join(',');
  const [frames, setFrames] = useState<readonly string[]>([]);

  useEffect(() => {
    if (url === null || signature.length === 0) {
      setFrames([]);
      return;
    }
    let live = true;
    void framesFor(assetId, url, signature.split(',').map(Number)).then((decoded) => {
      if (live) setFrames(decoded);
    });
    return () => {
      live = false;
    };
  }, [assetId, signature, url]);

  return frames;
}

/** One picture of a video. Null while it is being read, empty when it cannot be. */
export function useClipStill(assetId: string, url: string, atMs: number): string | null {
  const [still, setStill] = useState<string | null>(null);
  useEffect(() => {
    if (url === '') return;
    let live = true;
    void framesFor(assetId, url, [atMs], STILL_HEIGHT).then(([frame]) => { if (live) setStill(frame ?? ''); });
    return () => { live = false; };
  }, [assetId, atMs, url]);
  return still;
}

/** The project was closed: forget its pictures and do not draw the ones still waiting. */
export function releaseClipThumbnails(): void {
  cache.clear();
  round += 1;
}

/** Test seam: module-level state is deliberate, and deliberate state has to be resettable. */
export function resetClipThumbnailsForTests(): void {
  cache.clear();
  queue = Promise.resolve();
}
