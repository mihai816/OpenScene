export type GuideRect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
type Size = { readonly width: number; readonly height: number };

const GAP = 14;
const MARGIN = 10;

function overlap(a: GuideRect, b: GuideRect): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/** Keeps the whole card inside the area. */
export function clampGuideCard(card: Size, area: GuideRect, left: number, top: number): { readonly left: number; readonly top: number } {
  return {
    left: Math.round(Math.max(area.left + MARGIN, Math.min(left, area.left + area.width - card.width - MARGIN))),
    top: Math.round(Math.max(area.top + MARGIN, Math.min(top, area.top + area.height - card.height - MARGIN)))
  };
}

/**
 * Beside the target when there is room, otherwise wherever hides the least of it.
 * Without a target the card rests in the bottom right corner, above the message box when that is there.
 */
export function placeGuideCard(target: GuideRect | null, card: Size, area: GuideRect, messageBox: GuideRect | null = null): { readonly left: number; readonly top: number } {
  const corner = clampGuideCard(card, area, Infinity, Infinity);
  if (target === null) {
    const above = messageBox && overlap({ ...corner, ...card }, messageBox) > 0 ? clampGuideCard(card, area, corner.left, messageBox.top - card.height - GAP) : corner;
    return messageBox && overlap({ ...above, ...card }, messageBox) > 0 ? corner : above;
  }
  const right = target.left + target.width, bottom = target.top + target.height;
  const candidates = [
    clampGuideCard(card, area, right + GAP, target.top),
    clampGuideCard(card, area, target.left - card.width - GAP, target.top),
    corner,
    clampGuideCard(card, area, target.left, target.top - card.height - GAP),
    clampGuideCard(card, area, target.left, bottom + GAP)
  ];
  let best = candidates[0]!, least = Infinity;
  for (const candidate of candidates) {
    const hidden = overlap({ ...candidate, ...card }, target);
    if (hidden < least) { best = candidate; least = hidden; }
  }
  return best;
}
