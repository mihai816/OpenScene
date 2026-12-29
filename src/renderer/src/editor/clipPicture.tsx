import { useEffect, useRef, useState, type ReactElement, type RefObject } from 'react';

import { useClipStill } from './clipThumbnails';

/** Where a clip can be played from, asked for only once its card is about to be seen. A folder of clips would otherwise open dozens of decoders at once. */
export function useClipUrlWhenNear(card: RefObject<HTMLElement | null>, projectId: string, assetId: string): string {
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined'), [url, setUrl] = useState('');
  useEffect(() => {
    if (near || !card.current) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) setNear(true); }, { rootMargin: '200px' });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [near, card]);
  useEffect(() => {
    if (!near) return;
    let active = true;
    void window.videoTool?.getAssetPlaybackUrl?.({ projectId, assetId })?.then(response => { if (active && response.ok) setUrl(response.value.url); }).catch(() => {});
    return () => { active = false; };
  }, [near, projectId, assetId]);
  return url;
}

/**
 * One picture from a video, kept as a picture.
 *
 * A paused `<video>` looks the same but keeps its decoder and its frames: 29
 * clips in 4K held 2 GB of memory and 4 GB of graphics memory just to be listed.
 */
export function ClipStill({ assetId, url, atMs }: { readonly assetId: string; readonly url: string; readonly atMs: number }): ReactElement | null {
  const still = useClipStill(assetId, url, atMs);
  if (still) return <img src={still} alt="" draggable={false} />;
  // A source the canvas may not read can still be shown by the player itself.
  return still === '' ? <video src={`${url}#t=${atMs / 1_000}`} muted playsInline preload="metadata" tabIndex={-1} /> : null;
}

/** A still from the middle of a video. The first picture of a clip is often black or blurred. */
export function ClipPicture({ projectId, assetId, durationMs }: { readonly projectId: string; readonly assetId: string; readonly durationMs: number | null }): ReactElement {
  const place = useRef<HTMLSpanElement>(null), url = useClipUrlWhenNear(place, projectId, assetId);
  return <span ref={place} className="asset-tile__picture" aria-hidden="true">{url && <ClipStill assetId={assetId} url={url} atMs={(durationMs ?? 2_000) / 2} />}</span>;
}
