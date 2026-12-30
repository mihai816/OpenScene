import type { ClipFacts, ReelShot, ReelText, Storyboard } from './reelTemplates';

/**
 * How a wide video sits in an upright reel.
 *
 * A template cuts into the picture so it fills the screen, which keeps a third of what a landscape camera filmed.
 * The other choices keep the whole picture. They change only shots that fill the screen and come from a wide
 * video: rows, tiles and upright videos stay as the template placed them.
 */
export const REEL_FRAMINGS = [
  { id: 'fill', label: 'Fill the screen', hint: 'Cuts into the picture so it fills the upright screen. A wide video loses its sides.' },
  { id: 'soft', label: 'Whole picture, soft behind', hint: 'A wide video stays whole across the middle, over a blurred copy of itself.' },
  { id: 'plain', label: 'Whole picture, nothing behind', hint: 'A wide video stays whole, in its own shape, with nothing behind it. A reel without words made only of wide videos comes out wide itself, and the app you post to decides how it is shown.' },
  { id: 'stack', label: 'Three below each other', hint: 'Three wide videos play at once, one below the other. Each cut changes one of them.' }
] as const;
export type ReelFraming = typeof REEL_FRAMINGS[number]['id'];
export const isReelFraming = (value: unknown): value is ReelFraming => REEL_FRAMINGS.some(item => item.id === value);

type Size = Pick<ClipFacts, 'assetId' | 'durationMs' | 'width' | 'height'>;
type Room = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
const FRAME = { width: 1080, height: 1920 } as const, WIDE_FRAME = { width: 1920, height: 1080 } as const, ROWS = 3, WIDE = 1.2;
/** Between two whole pictures that are shown at once. */
const PAIR_GAP = 12;
/** Slower than this and a phone's pictures repeat. */
const SLOWEST = 0.5;
/** Each picture changing on its own turn needs at least this many in a row. */
const FEWEST = 3;
/** Words go into the soft part above and below a whole picture, clear of what apps draw over the edges. */
const ABOVE: Room = { x: -15, y: -580, width: 860, height: 280 }, BELOW: Room = { x: -15, y: 600, width: 860, height: 330 }, NAME: Room = { x: -15, y: 560, width: 860, height: 300 };
/** How far above the middle of its row a label stands. */
const LABEL_UP = 200;
const rowMiddle = (row: number): number => Math.round((row + 0.5) * FRAME.height / ROWS - FRAME.height / 2);
export const WIDE_NOTE = 'The video is wide like your clips, 1920 by 1080, with nothing cut off and nothing around it. The app you post to decides how it is shown.';
const NOTES: Readonly<Record<Exclude<ReelFraming, 'fill'>, string>> = {
  soft: 'Wide videos stay whole across the middle, over a soft copy of themselves.',
  plain: 'Wide videos stay whole across the middle, in their own shape, with black above and below.',
  stack: 'Three wide videos play below each other. Each cut changes one of them.'
};

/** The whole picture across the middle. */
function whole(shot: ReelShot, layer: number): ReelShot {
  const { hit: _hit, follow: _follow, ...rest } = shot;
  return { ...rest, layer, zoom: 1, place: { kind: 'tile', x: 0, y: 0, width: FRAME.width } };
}

function soft(shot: ReelShot, layer: number): ReelShot {
  const { hit: _hit, follow: _follow, dim: _dim, speaks: _speaks, together: _together, ...rest } = shot;
  return { ...rest, id: `${shot.id}b`, layer, zoom: 1, heard: 0, place: { kind: 'backdrop' }, reason: 'A soft copy that fills the frame' };
}

/** The same shot for longer: it starts where it started and plays on, or earlier when the video ends too soon. Null when the video is too short even at its slowest. */
function longer(shot: ReelShot, startMs: number, endMs: number, durationMs: number): Pick<ReelShot, 'startMs' | 'endMs' | 'sourceStartMs' | 'sourceEndMs'> | null {
  const room = endMs - startMs, speed = (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs);
  const length = Math.round(Math.min(durationMs, Math.max(speed, SLOWEST) * room));
  if (length < room * SLOWEST) return null;
  const from = Math.round(Math.max(0, Math.min(durationMs - length, shot.sourceStartMs - speed * (shot.startMs - startMs))));
  return { startMs, endMs, sourceStartMs: from, sourceEndMs: from + length };
}

/**
 * Three pictures below each other. Every cut of the template changes one of them: the one that shows the same video,
 * or else the one that has been there longest. So the cuts stay on the beat and each picture stays about three times as long.
 */
function stacked(run: readonly ReelShot[], layer: number, sizes: ReadonlyMap<string, Size>): { readonly shots: readonly ReelShot[]; readonly rows: ReadonlyMap<string, number> } | null {
  const from = run[0]!.startMs, to = run.at(-1)!.endMs, lanes: ReelShot[][] = Array.from({ length: ROWS }, () => []), rows = new Map<string, number>();
  for (const shot of run) {
    // Two that are shown at once each take a picture of their own: not the one the other just took, and not the one the other is about to continue in.
    const partner = shot.together ? run.find(other => other !== shot && other.together && other.startMs === shot.startMs) : undefined;
    const free = (lane: readonly ReelShot[]): boolean => lane.at(-1)?.startMs !== shot.startMs && (!partner || lane.at(-1)?.assetId !== partner.assetId);
    const same = lanes.findIndex(lane => lane.at(-1)?.assetId === shot.assetId && free(lane)), empty = lanes.findIndex(lane => lane.length === 0);
    const open = lanes.map((_, index) => index).filter(index => free(lanes[index]!)), oldest = (open.length ? open : lanes.map((_, index) => index)).reduce((best, index) => (lanes[index]!.at(-1)?.startMs ?? -1) < (lanes[best]!.at(-1)?.startMs ?? -1) ? index : best);
    const row = same >= 0 ? same : empty >= 0 ? empty : oldest;
    lanes[row]!.push(shot);
    rows.set(shot.id, row);
  }
  if (lanes.some(lane => lane.length === 0)) return null;
  const shots: ReelShot[] = [];
  for (const [row, lane] of lanes.entries()) for (const [index, shot] of lane.entries()) {
    const span = longer(shot, index === 0 ? from : shot.startMs, lane[index + 1]?.startMs ?? to, sizes.get(shot.assetId)!.durationMs);
    if (!span) return null;
    const { hit: _hit, follow: _follow, speaks, ...rest } = shot, room = span.endMs - span.startMs;
    // What is heard is the same part of the video, wherever that now is in the longer shot. Near the end of a video the longer shot starts earlier in it.
    const was = (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs), now = (span.sourceEndMs - span.sourceStartMs) / room;
    const when = (ms: number): number => Math.round((shot.sourceStartMs + ms * was - span.sourceStartMs) / now), said = speaks ? { ...speaks, fromMs: Math.max(0, when(speaks.fromMs)), toMs: Math.min(room, when(speaks.toMs)) } : undefined;
    shots.push({ ...rest, ...span, layer: layer + row, zoom: 1, place: { kind: 'row', row: row + 1, rows: ROWS }, ...(said && said.toMs - said.fromMs >= 300 ? { speaks: said } : {}) });
  }
  return { shots, rows };
}

/**
 * The storyboard of a template with its wide videos kept whole. `fill`, or nothing, returns it as it is.
 */
export function frameStory(story: Storyboard, framing: ReelFraming | undefined, clips: readonly Size[]): Storyboard {
  if (!framing || framing === 'fill') return story;
  const sizes = new Map(clips.map(clip => [clip.assetId, clip]));
  const fills = (shot: ReelShot): boolean => { const size = sizes.get(shot.assetId); return shot.place.kind === 'full' && !shot.dim && size !== undefined && size.width > size.height * WIDE; };
  if (!story.shots.some(fills)) return story;
  // Two wide videos a template shows at once, one above the other.
  const pair = (shot: ReelShot): boolean => { const size = sizes.get(shot.assetId); return shot.together === true && shot.place.kind === 'row' && size !== undefined && size.width > size.height * WIDE; };
  const first = (shot: ReelShot): boolean => shot.place.kind === 'row' && shot.place.row === 1;
  // Without words and with nothing but wide videos an upright frame adds only black. The video takes the shape of what it is made of, and two at once stand side by side.
  if (framing === 'plain' && story.texts.length === 0 && story.shots.every(shot => fills(shot) || pair(shot))) return { ...story, wide: true, shots: story.shots.map(shot => pair(shot) ? { ...shot, zoom: 1, place: { kind: 'tile', x: (first(shot) ? -1 : 1) * WIDE_FRAME.width / 4, y: 0, width: WIDE_FRAME.width / 2 } } : shot), warnings: [...story.warnings, WIDE_NOTE] };
  // Room for a soft copy, a picture and two more rows under whatever a template put on top.
  const base = (shot: ReelShot): number => shot.layer * (ROWS + 1);
  const stackedPairs = new Set<string>();
  const shots: ReelShot[] = [], single = new Set<string>(), row = new Map<string, number>(), spans = new Map<string, { readonly startMs: number; readonly endMs: number }>();
  const alone = (shot: ReelShot): void => {
    single.add(shot.id);
    if (framing !== 'plain') shots.push(soft(shot, base(shot)));
    shots.push(whole(shot, base(shot) + 1));
  };
  for (const layer of new Set(story.shots.map(shot => shot.layer))) {
    // Below each other, two at once are two of the three pictures, so they belong to the run they stand in.
    const filling = story.shots.filter(shot => shot.layer === layer && fills(shot) || framing === 'stack' && layer === 0 && pair(shot)).sort((left, right) => left.startMs - right.startMs || left.layer - right.layer);
    // Shots that follow each other without a gap make one run.
    const runs = filling.reduce<ReelShot[][]>((all, shot) => { const run = all.at(-1); if (run && (run.at(-1)!.endMs === shot.startMs || run.at(-1)!.startMs === shot.startMs)) run.push(shot); else all.push([shot]); return all; }, []);
    for (const run of runs) {
      const below = framing === 'stack' && run.length >= FEWEST ? stacked(run, base(run[0]!), sizes) : null;
      if (below) for (const shot of run) if (pair(shot)) stackedPairs.add(shot.id);
      if (!below) { run.filter(fills).forEach(alone); continue; }
      shots.push(...below.shots);
      for (const shot of below.shots) spans.set(shot.id, shot);
      for (const [id, at] of below.rows) row.set(id, at);
    }
  }
  for (const shot of story.shots) {
    if (fills(shot) || stackedPairs.has(shot.id)) continue;
    // Two at once, each whole: one above the middle and one below it, over a soft copy of the upper one.
    if (pair(shot)) {
      const tall = FRAME.width * sizes.get(shot.assetId)!.height / sizes.get(shot.assetId)!.width, { hit: _hit, follow: _follow, ...rest } = shot;
      if (framing !== 'plain' && first(shot)) shots.push(soft(shot, 0));
      shots.push({ ...rest, layer: base(shot) + 1, zoom: 1, place: { kind: 'tile', x: 0, y: Math.round((first(shot) ? -1 : 1) * (tall + PAIR_GAP) / 2), width: FRAME.width } });
      continue;
    }
    // A soft copy from the template has no place on black.
    if (shot.place.kind === 'backdrop' && framing === 'plain') continue;
    // A window a template zoomed into shows the whole picture as well.
    const window = shot.place.kind === 'tile' && shot.place.width > FRAME.width && story.shots.some(other => other.place.kind === 'backdrop' && other.assetId === shot.assetId && other.startMs === shot.startMs);
    const { follow: _follow, ...still } = shot;
    shots.push(window && shot.place.kind === 'tile' ? { ...still, layer: base(shot) + ROWS, zoom: 1, place: { ...shot.place, x: 0, width: FRAME.width } } : { ...shot, layer: base(shot) + ROWS });
  }
  const texts = story.texts.map((text): ReelText => {
    const under = story.shots.filter(shot => fills(shot) && shot.startMs <= text.startMs && text.startMs < shot.endMs).sort((left, right) => left.layer - right.layer)[0];
    if (!under) return text;
    const at = row.get(under.id);
    // A label belongs to one picture, so it stands at the top of that picture for as long as it is there, wherever the template had it.
    if (at !== undefined && (text.role === 'label' || text.role === 'name')) return { ...text, endMs: text.endMs >= under.endMs ? spans.get(under.id)!.endMs : text.endMs, x: -15, y: rowMiddle(at) - LABEL_UP, width: 860, height: 100 };
    // Words a template placed itself stay where they are.
    if (text.y !== undefined) return text;
    if (single.has(under.id)) return text.role === 'hook' ? { ...text, ...ABOVE } : text.role === 'ending' ? { ...text, ...BELOW } : text.role === 'name' ? { ...text, ...NAME } : text;
    if (at === undefined) return text;
    // Words for the whole reel stand across two pictures, where neither face is.
    return text.role === 'hook' ? { ...text, x: -15, y: rowMiddle(0) + FRAME.height / ROWS / 2, width: 860, height: 300 } : text.role === 'ending' ? { ...text, x: -15, y: rowMiddle(1) + FRAME.height / ROWS / 2, width: 860, height: 300 } : text;
  });
  return { ...story, shots: shots.sort((left, right) => left.startMs - right.startMs || left.layer - right.layer), texts, warnings: [...story.warnings, NOTES[framing]] };
}
