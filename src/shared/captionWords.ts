import { applyCaptionPreset, CAPTION_ANIMATIONS, CAPTION_PLACEMENTS, CAPTION_STYLE_PRESETS, isSubtitleCaptionId, parseTimelineTitleStyle, resolvedTitleStyle, type CaptionPresetId } from './captionStyle';
import { isTitleFontFamily, UNKNOWN_TITLE_FONT } from './titleTypography';
import type { CaptionWord, TimelineDocument, TimelineTitle, TimelineTitleStyle } from './timelineTypes';

/** How long a caption takes to arrive. Short enough to land with the first word. */
export const CAPTION_ANIMATION_MS = 180;
const MAX_WORDS = 200;
/** How long a caption may linger after its last word before the next one is due. */
const LINGER_MS = 400;
/** A longer silence than this inside one line is a pause worth keeping between captions. */
const REJOIN_GAP_MS = 1_500;

const compact = (text: string): string => text.replace(/\s+/gu, '');

/**
 * Word timings are only believed while they still spell the caption.
 *
 * Offsets are measured from the caption's own start, so moving a caption moves
 * its words without touching them.
 */
export function parseCaptionWords(value: unknown, text: string, durationMs: number): readonly CaptionWord[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_WORDS) return null;
  const words: CaptionWord[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null || Object.keys(entry).some((key) => !['text', 'startMs', 'endMs'].includes(key))) return null;
    const { text: word, startMs, endMs } = entry as Partial<CaptionWord>;
    if (typeof word !== 'string' || !word.trim() || typeof startMs !== 'number' || typeof endMs !== 'number' ||
      !Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < (words.at(-1)?.startMs ?? 0) || endMs < startMs || endMs > durationMs + 1) return null;
    words.push({ text: word, startMs, endMs });
  }
  return compact(words.map((word) => word.text).join('')) === compact(text) ? words : null;
}

/** Spread a caption's words over its time by length, for captions nobody timed word by word. */
export function estimateCaptionWords(text: string, durationMs: number): readonly CaptionWord[] {
  const words = text.trim().split(/\s+/u).filter(Boolean);
  // Two extra per word: short words still take a moment to say.
  const weights = words.map((word) => [...word].length + 2);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let spent = 0;
  return words.map((word, index) => {
    const startMs = Math.round(durationMs * spent / total);
    spent += weights[index]!;
    return { text: word, startMs, endMs: Math.round(durationMs * spent / total) };
  });
}

export function captionWords(title: TimelineTitle): readonly CaptionWord[] {
  return title.words ?? estimateCaptionWords(title.text, title.timelineEndMs - title.timelineStartMs);
}

/** The word being said, which stays lit until the next one starts. `-1` before the first. */
export function activeCaptionWord(words: readonly CaptionWord[], elapsedMs: number): number {
  let active = -1;
  words.forEach((word, index) => { if (elapsedMs >= word.startMs) active = index; });
  return active;
}

export type CaptionRun = { readonly text: string; readonly word: number; readonly start: number };

/** Which part of each wrapped line belongs to which word. `start` counts characters into the line. */
export function captionLineRuns(lines: readonly string[], words: readonly CaptionWord[]): readonly (readonly CaptionRun[])[] {
  const owner = words.flatMap((word, index) => [...compact(word.text)].map(() => index));
  let seen = 0;
  return lines.map((line) => {
    const runs: { text: string; word: number; start: number }[] = [];
    let at = 0, spaced = true;
    for (const character of line) {
      if (/\s/u.test(character)) spaced = true;
      else {
        const word = owner[seen] ?? words.length - 1;
        const last = runs.at(-1);
        if (!spaced && last?.word === word) last.text += character;
        else runs.push({ text: character, word, start: at });
        spaced = false;
        seen += 1;
      }
      at += character.length;
    }
    return runs;
  });
}

export type CaptionPose = { readonly scale: number; readonly opacity: number; readonly offsetY: number };
/** Overshoots a little and settles, which is what makes a pop read as one. */
const POP_FROM = 0.6;
const SLIDE_LINES = 0.3;

export function captionPose(animation: TimelineTitleStyle['animation'], elapsedMs: number): CaptionPose {
  const progress = Math.max(0, Math.min(1, elapsedMs / CAPTION_ANIMATION_MS)), rest = progress - 1;
  const eased = 1 - rest * rest;
  switch (animation) {
    case 'pop': return { scale: POP_FROM + (1 - POP_FROM) * (1 + 2.7 * rest ** 3 + 1.7 * rest ** 2), opacity: 1, offsetY: 0 };
    case 'fade': return { scale: 1, opacity: eased, offsetY: 0 };
    case 'slideUp': return { scale: 1, opacity: eased, offsetY: SLIDE_LINES * (1 - eased) };
    default: return { scale: 1, opacity: 1, offsetY: 0 };
  }
}

/** `captionPose` for FFmpeg, over timeline seconds. `offsetY` is in font sizes, as above. */
export function ffmpegCaptionPose(animation: TimelineTitleStyle['animation'], startSeconds: string): { readonly scale: string; readonly opacity: string; readonly offsetY: string } {
  const rest = `(min(1,max(0,(t-${startSeconds})/${CAPTION_ANIMATION_MS / 1000}))-1)`;
  const eased = `(1-pow(${rest},2))`;
  switch (animation) {
    case 'pop': return { scale: `(${POP_FROM}+${Number((1 - POP_FROM).toFixed(3))}*(1+2.7*pow(${rest},3)+1.7*pow(${rest},2)))`, opacity: '1', offsetY: '0' };
    case 'fade': return { scale: '1', opacity: eased, offsetY: '0' };
    case 'slideUp': return { scale: '1', opacity: eased, offsetY: `(${SLIDE_LINES}*(1-${eased}))` };
    default: return { scale: '1', opacity: '1', offsetY: '0' };
  }
}

/** Part of a caption, with the words that part still says. */
export function sliceCaption(title: TimelineTitle, startMs: number, endMs: number): TimelineTitle {
  const next = { ...title, timelineStartMs: startMs, timelineEndMs: endMs };
  if (title.words === undefined) return next;
  const delta = startMs - title.timelineStartMs, durationMs = endMs - startMs;
  return { ...next, words: title.words.map((word) => ({
    text: word.text, startMs: Math.max(0, Math.min(durationMs, word.startMs - delta)), endMs: Math.max(0, Math.min(durationMs, word.endMs - delta))
  })) };
}

export type RestyleCaptionsInput = {
  readonly titleIds?: readonly string[] | undefined;
  readonly preset?: CaptionPresetId | undefined;
  readonly maxWords?: number | undefined;
  readonly highlightColor?: string | null | undefined;
  readonly animation?: NonNullable<TimelineTitleStyle['animation']> | undefined;
  readonly uppercase?: boolean | undefined;
  readonly sizePx?: number | undefined;
  readonly placement?: TimelineTitleStyle['placement'] | undefined;
  readonly fontFamily?: TimelineTitleStyle['fontFamily'];
};
export const RESTYLE_CAPTION_FIELDS = ['titleIds', 'preset', 'maxWords', 'highlightColor', 'animation', 'uppercase', 'sizePx', 'placement', 'fontFamily'] as const;

function groupWords(words: readonly CaptionWord[], maxWords: number): readonly (readonly CaptionWord[])[] {
  const groups: CaptionWord[][] = [];
  let open: CaptionWord[] = [];
  for (const word of words) {
    open.push(word);
    // Where a speaker pauses is a better place to break than a full group.
    if (open.length >= maxWords || /[.!?。！？]["'”’)]*$/u.test(word.text) || open.length > 1 && /[,;:，、]$/u.test(word.text)) { groups.push(open); open = []; }
  }
  if (open.length > 0) groups.push(open);
  return groups;
}

/** The spoken line a caption was split from. Cuts and earlier splits only add to the end of its id. */
function spokenLineId(id: string): string {
  return id.replace(/(?:-w\d+(?:-\d+)?|-range-\d+-\d+)+$/u, '');
}

/**
 * Put the pieces of one spoken line back together, so it can be split afresh.
 *
 * Without this, captions could only ever get shorter. Pieces somebody has since
 * restyled or moved apart are left as they are.
 */
function rejoinCaptions(titles: readonly TimelineTitle[], selected: (title: TimelineTitle) => boolean): readonly TimelineTitle[] {
  const look = ({ sizePx, color, positionX, positionY, style }: TimelineTitle): string => JSON.stringify([sizePx, color, positionX, positionY, style]);
  const joined: TimelineTitle[] = [];
  for (const title of titles) {
    const last = joined.at(-1);
    const gap = last === undefined ? -1 : title.timelineStartMs - last.timelineEndMs;
    if (last === undefined || !selected(last) || !selected(title) || last.words === undefined || title.words === undefined || last.id === title.id
      || spokenLineId(last.id) !== spokenLineId(title.id) || gap < 0 || gap > REJOIN_GAP_MS || look(last) !== look(title)) { joined.push(title); continue; }
    const shift = title.timelineStartMs - last.timelineStartMs;
    joined[joined.length - 1] = { ...last, text: `${last.text} ${title.text}`, timelineEndMs: title.timelineEndMs,
      words: [...last.words, ...title.words.map((word) => ({ ...word, startMs: word.startMs + shift, endMs: word.endMs + shift }))] };
  }
  return joined;
}

/** Restyle speech captions together, optionally breaking them into short, word-timed groups. */
export function restyleCaptions(timeline: TimelineDocument, input: RestyleCaptionsInput): TimelineDocument {
  if (input.preset !== undefined && !CAPTION_STYLE_PRESETS.some((preset) => preset.id === input.preset)) throw new Error('Choose an existing caption preset.');
  if (input.maxWords !== undefined && (!Number.isInteger(input.maxWords) || input.maxWords < 1 || input.maxWords > 12)) throw new Error('Use 1 to 12 words per caption.');
  if (input.animation !== undefined && !(CAPTION_ANIMATIONS as readonly string[]).includes(input.animation)) throw new Error('Choose a supported caption animation.');
  if (input.placement !== undefined && !(CAPTION_PLACEMENTS as readonly string[]).includes(input.placement)) throw new Error('Choose a supported caption placement.');
  if (input.sizePx !== undefined && !(Number.isFinite(input.sizePx) && input.sizePx >= 8 && input.sizePx <= 400)) throw new Error('Use a caption size from 8 to 400 pixels.');
  if (input.uppercase !== undefined && typeof input.uppercase !== 'boolean') throw new Error('uppercase is true or false.');
  if (input.fontFamily !== undefined && !isTitleFontFamily(input.fontFamily)) throw new Error(UNKNOWN_TITLE_FONT);
  const titles = timeline.titles ?? [];
  const chosen = input.titleIds === undefined ? null : new Set(input.titleIds);
  if (chosen !== null && [...chosen].some((id) => !titles.some((title) => title.id === id))) throw new Error('Choose existing captions.');
  const selected = (title: TimelineTitle): boolean => chosen === null ? isSubtitleCaptionId(title.id) : chosen.has(title.id);
  if (!titles.some(selected)) throw new Error('There are no speech captions to restyle. Add captions first.');
  const taken = new Set(titles.filter((title) => !selected(title)).map((title) => title.id));
  const next = (input.maxWords === undefined ? titles : rejoinCaptions(titles, selected)).flatMap((original) => {
    if (!selected(original)) return [original];
    let title = input.preset === undefined ? original : applyCaptionPreset(original, input.preset);
    const { highlightColor, ...rest } = resolvedTitleStyle(title);
    const highlight = input.highlightColor === undefined ? highlightColor : input.highlightColor ?? undefined;
    const style = parseTimelineTitleStyle({ ...rest,
      ...(highlight === undefined ? {} : { highlightColor: highlight }),
      ...(input.animation === undefined ? {} : { animation: input.animation }),
      ...(input.placement === undefined ? {} : { placement: input.placement }),
      ...(input.fontFamily === undefined ? {} : { fontFamily: input.fontFamily }) });
    if (style === null) throw new Error('Use a #rrggbb highlight colour.');
    title = { ...title, style, ...(input.sizePx === undefined ? {} : { sizePx: input.sizePx }) };
    if (input.uppercase === true) {
      title = { ...title, text: title.text.toLocaleUpperCase(),
        ...(title.words === undefined ? {} : { words: title.words.map((word) => ({ ...word, text: word.text.toLocaleUpperCase() })) }) };
    }
    if (input.maxWords === undefined) return [title];
    const groups = groupWords(captionWords(title), input.maxWords);
    return groups.map((group, index): TimelineTitle => {
      const from = index === 0 ? 0 : group[0]!.startMs;
      const due = groups[index + 1]?.[0]!.startMs ?? title.timelineEndMs - title.timelineStartMs;
      const until = Math.max(from + 1, Math.min(due, Math.max(group.at(-1)!.endMs + LINGER_MS, from + 1)));
      let id = groups.length === 1 ? title.id : `${spokenLineId(title.id).slice(0, 118)}-w${index + 1}`;
      for (let suffix = 2; taken.has(id); suffix += 1) id = `${spokenLineId(title.id).slice(0, 112)}-w${index + 1}-${suffix}`;
      taken.add(id);
      return { ...title, id, text: group.map((word) => word.text).join(' '),
        timelineStartMs: title.timelineStartMs + from, timelineEndMs: title.timelineStartMs + until,
        words: group.map((word) => ({ text: word.text, startMs: Math.max(0, word.startMs - from), endMs: Math.min(until - from, Math.max(word.startMs, word.endMs) - from) })) };
    });
  });
  return { ...timeline, titles: next };
}
