import type { OutputFrame } from './outputFrame';

export type SafeArea = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/**
 * The part of a vertical video that app controls leave uncovered.
 *
 * TikTok, Reels and Shorts each cover different edges, move them between
 * releases, and publish no shared figure for ordinary posts. This is one
 * cautious box inside the margins commonly quoted for all three on a
 * 1080x1920 frame. Paid placements add a button and need more room below.
 */
const MARGINS = { left: 90 / 1_080, right: 120 / 1_080, top: 260 / 1_920, bottom: 320 / 1_920 } as const;

/** `null` for a frame those apps would not show full screen. */
export function socialSafeArea(frame: OutputFrame): SafeArea | null {
  if (frame.height / frame.width < 1.6) return null;
  return {
    left: Math.round(frame.width * MARGINS.left), top: Math.round(frame.height * MARGINS.top),
    right: Math.round(frame.width * (1 - MARGINS.right)), bottom: Math.round(frame.height * (1 - MARGINS.bottom))
  };
}
