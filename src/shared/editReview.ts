/**
 * Measuring an edit instead of judging it by eye.
 *
 * Pure: the timeline and some numbers go in, findings with timeline times come
 * out. What a finding means for the video is left to whoever asked.
 */
import { isSubtitleCaptionId, resolvedTitleStyle, titleOutputPosition } from './captionStyle';
import { layoutCaptionText } from './captionTextLayout';
import { propertyIsEverPositive } from './clipKeyframes';
import type { MeasureFontText } from './fontGlyphCoverage';
import type { OutputFrame } from './outputFrame';
import type { SafeArea } from './socialSafeArea';
import { clipTimelineEndMs, timelineTimeMsAt } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import type { PersistedTimelineClip, TimelineDocument, TimelineTitle } from './timelineTypes';
import { LEVEL_HOP_MS, type TimeRange } from './audioRhythm';

/** Long enough to be noticed, short enough that a montage never trips it. */
export const STATIC_STRETCH_MS = 4_000;
/** Speech this close to the music, or under it, is hard to follow on a phone. */
export const MUSIC_TOO_CLOSE_DB = 6;
const MAX_FINDINGS = 12;
/** Comfortable silent reading, with a second to notice the text first. */
const READING_CHARACTERS_PER_SECOND = 15;

const round = (value: number): number => Math.round(value);
const PICTURE_PROPERTIES = new Set(['opacity', 'scale', 'positionX', 'positionY', 'rotation']);

function visibleClips(timeline: TimelineDocument): readonly PersistedTimelineClip[] {
  return timeline.tracks.flatMap((track) => track.kind === 'video' ? track.clips : [])
    .filter((clip) => propertyIsEverPositive(clip, 'opacity') && propertyIsEverPositive(clip, 'scale'));
}

/** How a clip looks, leaving out its speed, its sound and how it enters and leaves. */
function look(clip: PersistedTimelineClip): string {
  const { speed: _speed, volume: _volume, denoise: _denoise, fadeInMs: _in, fadeOutMs: _out, motionIn: _motionIn, motionInMs: _motionInMs, motionOut: _motionOut, motionOutMs: _motionOutMs, ...rest } = clip.effects;
  return JSON.stringify(rest);
}

/** Whether the second clip simply carries on from the first: a split that changes nothing on screen. */
function continues(before: PersistedTimelineClip, after: PersistedTimelineClip): boolean {
  return before.assetId === after.assetId && Math.abs(before.sourceEndMs - after.sourceStartMs) < 40
    && Math.abs(clipTimelineEndMs(before) - after.timelineStartMs) < 40 && look(before) === look(after);
}

/** The parts of `span` that no range covers. */
function uncovered(ranges: readonly TimeRange[], span: TimeRange): readonly TimeRange[] {
  const left: TimeRange[] = [];
  let at = span.startMs;
  for (const range of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
    if (range.startMs > at) left.push({ startMs: at, endMs: Math.min(range.startMs, span.endMs) });
    at = Math.max(at, range.endMs);
    if (at >= span.endMs) return left;
  }
  if (at < span.endMs) left.push({ startMs: at, endMs: span.endMs });
  return left;
}

/** When the clip is being moved by the edit itself. */
function movingRanges(clip: PersistedTimelineClip): readonly TimeRange[] {
  const startMs = clip.timelineStartMs, endMs = clipTimelineEndMs(clip), { effects } = clip;
  const ranges: TimeRange[] = [];
  if ((effects.motionPreset ?? 'none') !== 'none') ranges.push({ startMs, endMs });
  if ((effects.motionIn ?? 'none') !== 'none') ranges.push({ startMs, endMs: Math.min(endMs, startMs + (effects.motionInMs ?? 0)) });
  if ((effects.motionOut ?? 'none') !== 'none') ranges.push({ startMs: Math.max(startMs, endMs - (effects.motionOutMs ?? 0)), endMs });
  for (const property of PICTURE_PROPERTIES) {
    const keyframes = clip.keyframes.filter((keyframe) => keyframe.property === property).sort((a, b) => a.timelineTimeMs - b.timelineTimeMs);
    keyframes.slice(1).forEach((next, index) => {
      const from = keyframes[index]!;
      if (from.value !== next.value) ranges.push(from.interpolation === 'hold'
        ? { startMs: next.timelineTimeMs, endMs: next.timelineTimeMs } : { startMs: from.timelineTimeMs, endMs: next.timelineTimeMs });
    });
  }
  return ranges;
}

export type PacingReview = {
  readonly durationMs: number;
  readonly shotCount: number;
  readonly averageShotMs: number;
  readonly longestShot: TimeRange;
  readonly firstChangeMs: number | null;
  /** Stretches where neither a cut, a move nor a title changes the picture. */
  readonly staticStretches: readonly TimeRange[];
  /** Moments with no picture at all, including a tail where only sound is left. */
  readonly emptyPicture: readonly TimeRange[];
  /** Whether cuts already inside the footage were counted for every visible source. */
  readonly footageCutsCounted: boolean;
};

export function reviewPacing(timeline: TimelineDocument, sourceCutsMs: ReadonlyMap<string, readonly number[]> = new Map()): PacingReview {
  const durationMs = timelineDurationMs(timeline), clips = visibleClips(timeline), whole = { startMs: 0, endMs: durationMs };
  const cuts = new Set<number>();
  for (const track of timeline.tracks) {
    if (track.kind !== 'video') continue;
    const shown = track.clips.filter((clip) => clips.includes(clip)).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
    shown.forEach((clip, index) => {
      const before = shown[index - 1], after = shown[index + 1];
      if (before === undefined || !continues(before, clip)) cuts.add(round(clip.timelineStartMs));
      if (after === undefined || !continues(clip, after)) cuts.add(round(clipTimelineEndMs(clip)));
      for (const cut of sourceCutsMs.get(clip.assetId) ?? []) {
        if (cut > clip.sourceStartMs + 40 && cut < clip.sourceEndMs - 40) cuts.add(round(timelineTimeMsAt(clip, cut)));
      }
    });
  }
  // Cuts are whole milliseconds, so the end has to be too, or it counts as one of them.
  const inside = [...cuts].filter((cut) => cut > 0 && cut < round(durationMs)).sort((a, b) => a - b);
  const split = (times: readonly number[]): readonly TimeRange[] => [0, ...times].map((startMs, index) => ({ startMs, endMs: round(times[index] ?? durationMs) }));
  const shots = split(inside);
  const moves = clips.flatMap(movingRanges);
  // Speech captions change with every phrase, so counting them would hide every still picture.
  const titles = (timeline.titles ?? []).filter((title) => !isSubtitleCaptionId(title.id)).flatMap((title) => [title.timelineStartMs, title.timelineEndMs]);
  const changes = [...new Set([...inside, ...titles.map(round), ...moves.filter((move) => move.startMs === move.endMs).map((move) => round(move.startMs))])]
    .filter((time) => time > 0 && time < round(durationMs)).sort((a, b) => a - b);
  const still = split(changes).flatMap((stretch) => uncovered(moves, stretch));
  const longest = (ranges: readonly TimeRange[]): readonly TimeRange[] => [...ranges].sort((a, b) => (b.endMs - b.startMs) - (a.endMs - a.startMs));
  const firstMove = Math.min(...moves.map((move) => move.startMs), ...changes);
  return {
    durationMs: round(durationMs),
    shotCount: shots.length,
    averageShotMs: round(durationMs / shots.length),
    longestShot: longest(shots)[0]!,
    firstChangeMs: Number.isFinite(firstMove) ? round(firstMove) : null,
    staticStretches: longest(still.filter((range) => range.endMs - range.startMs > STATIC_STRETCH_MS)).slice(0, MAX_FINDINGS)
      .map((range) => ({ startMs: round(range.startMs), endMs: round(range.endMs) })),
    emptyPicture: uncovered(clips.map((clip) => ({ startMs: clip.timelineStartMs, endMs: clipTimelineEndMs(clip) })), whole)
      .filter((range) => range.endMs - range.startMs >= 40).slice(0, MAX_FINDINGS).map((range) => ({ startMs: round(range.startMs), endMs: round(range.endMs) })),
    footageCutsCounted: clips.every((clip) => sourceCutsMs.has(clip.assetId))
  };
}

type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

function titleBox(title: TimelineTitle, frame: OutputFrame, measure: MeasureFontText): Box {
  const layout = layoutCaptionText(title, frame, measure), style = resolvedTitleStyle(title), position = titleOutputPosition(title, frame);
  const margin = Math.max(style.outlineWidthPx, style.backgroundOpacity > 0 ? style.paddingPx : 0);
  const width = layout.blockWidthPx / 2 + margin;
  const height = (layout.lines.length - 1) * layout.lineHeightPx / 2 + layout.fontSizePx / 2 + margin;
  const x = frame.width / 2 + position.x, y = frame.height / 2 + position.y;
  return { left: round(x - width), top: round(y - height), right: round(x + width), bottom: round(y + height) };
}

export type TextReview = {
  readonly titleCount: number;
  readonly firstTextMs: number | null;
  readonly outsideFrame: readonly TextFinding[];
  /** Only for vertical frames, where app controls cover the edges. */
  readonly outsideSafeArea: readonly TextFinding[];
  readonly overlapping: readonly { readonly titleIds: readonly [string, string]; readonly atMs: number }[];
  readonly tooShortToRead: readonly { readonly titleId: string; readonly atMs: number; readonly shownMs: number; readonly neededMs: number }[];
  /** Findings beyond the ones listed. */
  readonly omitted: number;
};
export type TextFinding = { readonly titleId: string; readonly atMs: number; readonly box: Box; readonly limit: Box };

export function reviewText(timeline: TimelineDocument, frame: OutputFrame, safeArea: SafeArea | null, measureFor: (title: TimelineTitle) => MeasureFontText): TextReview {
  const titles = [...(timeline.titles ?? [])].filter((title) => title.text.trim() !== '').sort((a, b) => a.timelineStartMs - b.timelineStartMs);
  const boxed = titles.map((title) => ({ title, box: titleBox(title, frame, measureFor(title)) }));
  const outside = (limit: Box): TextFinding[] => boxed
    // Two pixels of antialiasing is not text off the screen.
    .filter(({ box }) => box.left < limit.left - 2 || box.top < limit.top - 2 || box.right > limit.right + 2 || box.bottom > limit.bottom + 2)
    .map(({ title, box }) => ({ titleId: title.id, atMs: round(title.timelineStartMs), box, limit }));
  const outsideFrame = outside({ left: 0, top: 0, right: frame.width, bottom: frame.height });
  const lost = new Set(outsideFrame.map((finding) => finding.titleId));
  const outsideSafeArea = safeArea === null ? [] : outside(safeArea).filter((finding) => !lost.has(finding.titleId));
  const overlapping: { titleIds: readonly [string, string]; atMs: number }[] = [];
  boxed.forEach((first, index) => {
    for (const second of boxed.slice(index + 1)) {
      if (second.title.timelineStartMs >= first.title.timelineEndMs) break;
      if (first.box.left < second.box.right && second.box.left < first.box.right && first.box.top < second.box.bottom && second.box.top < first.box.bottom) {
        overlapping.push({ titleIds: [first.title.id, second.title.id], atMs: round(second.title.timelineStartMs) });
      }
    }
  });
  // Captions run at the speed of speech, which the viewer hears as well as reads.
  const tooShortToRead = titles.filter((title) => !isSubtitleCaptionId(title.id)).flatMap((title) => {
    const shownMs = round(title.timelineEndMs - title.timelineStartMs), neededMs = round(500 + [...title.text].length / READING_CHARACTERS_PER_SECOND * 1_000);
    return shownMs < neededMs ? [{ titleId: title.id, atMs: round(title.timelineStartMs), shownMs, neededMs }] : [];
  });
  const lists = [outsideFrame, outsideSafeArea, overlapping, tooShortToRead];
  return {
    titleCount: titles.length,
    firstTextMs: titles[0] === undefined ? null : round(titles[0].timelineStartMs),
    outsideFrame: outsideFrame.slice(0, MAX_FINDINGS), outsideSafeArea: outsideSafeArea.slice(0, MAX_FINDINGS),
    overlapping: overlapping.slice(0, MAX_FINDINGS), tooShortToRead: tooShortToRead.slice(0, MAX_FINDINGS),
    omitted: lists.reduce((total, list) => total + Math.max(0, list.length - MAX_FINDINGS), 0)
  };
}

export type MusicBalance = {
  /** How far the voice sits above the music while someone is speaking; half the time it is further. */
  readonly voiceAboveMusicDb: number;
  /** Speech with the music close to it or over it. */
  readonly buried: readonly (TimeRange & { readonly voiceAboveMusicDb: number })[];
};

/** Voice against music in half-second steps, only where someone speaks. Energies are linear, one per hop. */
export function musicBalance(voice: readonly number[], music: readonly number[], speakingAboveDb: number): MusicBalance | null {
  const size = 500 / LEVEL_HOP_MS, toDb = (energy: number): number => 10 * Math.log10(Math.max(1e-10, energy));
  const steps: { startMs: number; gapDb: number }[] = [];
  for (let from = 0; from < voice.length; from += size) {
    let voiceSum = 0, musicSum = 0, spoken = 0;
    for (let at = from; at < Math.min(voice.length, from + size); at += 1) {
      if (toDb(voice[at]!) < speakingAboveDb) continue;
      voiceSum += voice[at]!; musicSum += music[at] ?? 0; spoken += 1;
    }
    // A stray hop is a click, not a word.
    if (spoken >= 10) steps.push({ startMs: from * LEVEL_HOP_MS, gapDb: Math.min(60, toDb(voiceSum / spoken) - toDb(musicSum / spoken)) });
  }
  if (steps.length === 0) return null;
  const buried: { startMs: number; endMs: number; voiceAboveMusicDb: number }[] = [];
  for (const { startMs, gapDb } of steps) {
    if (gapDb >= MUSIC_TOO_CLOSE_DB) continue;
    const last = buried.at(-1);
    if (last !== undefined && last.endMs === startMs) { last.endMs = startMs + 500; last.voiceAboveMusicDb = Math.min(last.voiceAboveMusicDb, round(gapDb)); }
    else buried.push({ startMs, endMs: startMs + 500, voiceAboveMusicDb: round(gapDb) });
  }
  const sorted = steps.map((step) => step.gapDb).sort((a, b) => a - b);
  return { voiceAboveMusicDb: round(sorted[Math.floor(sorted.length / 2)]!), buried: buried.sort((a, b) => a.voiceAboveMusicDb - b.voiceAboveMusicDb).slice(0, MAX_FINDINGS) };
}

/**
 * Whether a cut lands in the middle of a sound.
 *
 * `levels` is the source around the cut and `at` the hop the cut falls on. Loud
 * on both sides within a few hundredths of a second means a word was cut
 * through; quiet on either side means the cut found a gap.
 */
export function cutsThroughSound(levels: readonly number[], at: number, thresholdDb: number): boolean {
  const loud = (from: number, to: number): boolean => {
    const near = levels.slice(Math.max(0, from), Math.max(0, to));
    return near.length > 0 && near.every((level) => level >= thresholdDb);
  };
  return loud(at - 4, at) && loud(at, at + 4);
}
