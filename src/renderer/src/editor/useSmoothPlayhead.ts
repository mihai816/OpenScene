import { useEffect, useRef, useState } from 'react';

/** About 30 pictures a second, enough for captions and zooms without redrawing on every refresh of a fast screen. */
const FRAME_MS = 30;
/** How far the picture may run past the last known playhead, for when that one is late. */
const MAX_AHEAD_MS = 400;
/** Further from the estimate than this is a jump, not a late timer. */
const JUMP_MS = 80;

export type PlayheadEstimate = { readonly playheadMs: number; readonly atMs: number };

export function estimatedPlayheadMs(estimate: PlayheadEstimate, nowMs: number): number {
  return estimate.playheadMs + Math.min(MAX_AHEAD_MS, Math.max(0, nowMs - estimate.atMs));
}

/** Takes in a new playhead without a visible step: a late timer moves the estimate a little, a jump moves it at once. */
export function nextPlayheadEstimate(estimate: PlayheadEstimate, playheadMs: number, nowMs: number): PlayheadEstimate {
  const expected = estimatedPlayheadMs(estimate, nowMs), error = playheadMs - expected;
  return { playheadMs: Math.abs(error) > JUMP_MS ? playheadMs : expected + error * 0.1, atMs: nowMs };
}

/**
 * The playhead between the editor's ten updates a second.
 *
 * The whole editor redraws on each of those, so the preview fills in the steps
 * itself. Paused, it is exactly the editor's playhead.
 */
export function useSmoothPlayhead(playheadMs: number, playing: boolean, durationMs: number): number {
  const estimate = useRef<PlayheadEstimate | null>(null);
  const seen = useRef(playheadMs);
  const [shownMs, setShownMs] = useState<number | null>(null);

  useEffect(() => {
    seen.current = playheadMs;
    if (estimate.current !== null) estimate.current = nextPlayheadEstimate(estimate.current, playheadMs, performance.now());
  }, [playheadMs]);

  useEffect(() => {
    if (!playing) return;
    let drawnAtMs = performance.now();
    estimate.current = { playheadMs: seen.current, atMs: drawnAtMs };
    let frame = requestAnimationFrame(function draw() {
      const nowMs = performance.now();
      if (nowMs - drawnAtMs >= FRAME_MS && estimate.current !== null) {
        drawnAtMs = nowMs;
        setShownMs(estimatedPlayheadMs(estimate.current, nowMs));
      }
      frame = requestAnimationFrame(draw);
    });
    return () => {
      cancelAnimationFrame(frame);
      estimate.current = null;
      setShownMs(null);
    };
  }, [playing]);

  if (!playing || shownMs === null) return playheadMs;
  // A scrub shows at once rather than on the next picture. Never the end itself: nothing is on screen there.
  const current = Math.abs(shownMs - playheadMs) > MAX_AHEAD_MS ? playheadMs : shownMs;
  return Math.min(current, Math.max(playheadMs, durationMs - 1));
}
