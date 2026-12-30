import { panelFocusForPoint } from '../../../shared/clipPanel';
import { VISUAL_EFFECT_PRESETS } from '../../../shared/visualEffectPresets';
import { fitScale } from '../../../shared/clipFraming';
import { applyEditorOperations } from '../../../shared/editorOperations';
import { OUTPUT_SHAPES } from '../../../shared/outputFrame';
import type { ReelShot, ReelText, ReelTextRole, Storyboard } from './reelTemplates';
import { clipTimelineEndMs } from '../../../shared/timelineClipGeometry';
import type { MediaAsset, TimelineDocument } from '../../../shared/timelineTypes';

/** Storyboard to ordinary editor operations, so every part of the reel can be changed by hand afterwards. */
const FRAME = OUTPUT_SHAPES.portrait;
/** Text stays this wide, clear of the buttons apps draw on the right. */
const TEXT_WIDTH = 860;
const BATCH = 60;
/** How long sound takes to come up or step back. Faster clicks. */
const RISE_MS = 100;

type TextLook = { readonly sizePx: number; readonly least: number; readonly color: string; readonly x?: number; readonly y: number; readonly animation: 'none' | 'pop'; readonly outlineWidthPx: number };
const TEXT_LOOKS: Readonly<Record<ReelTextRole, TextLook>> = {
  hook: { sizePx: 184, least: 64, color: '#ffffff', y: 360, animation: 'pop', outlineWidthPx: 12 },
  number: { sizePx: 280, least: 120, color: '#ffe14a', x: -330, y: 440, animation: 'pop', outlineWidthPx: 16 },
  count: { sizePx: 300, least: 120, color: '#ffe14a', x: -330, y: 440, animation: 'pop', outlineWidthPx: 18 },
  label: { sizePx: 96, least: 48, color: '#ffffff', y: 420, animation: 'pop', outlineWidthPx: 8 },
  name: { sizePx: 184, least: 72, color: '#ffffff', y: 470, animation: 'pop', outlineWidthPx: 14 },
  'tile-name': { sizePx: 64, least: 34, color: '#ffffff', y: 0, animation: 'pop', outlineWidthPx: 7 },
  'tile-number': { sizePx: 96, least: 60, color: '#ffe14a', y: 0, animation: 'pop', outlineWidthPx: 10 },
  vote: { sizePx: 92, least: 40, color: '#ffffff', y: 0, animation: 'pop', outlineWidthPx: 10 },
  ending: { sizePx: 150, least: 64, color: '#ffffff', y: 465, animation: 'pop', outlineWidthPx: 10 }
};

/** Width of bold sans text in font sizes. Close enough to choose a size; the drawn font differs by system. */
export function roughTextWidth(text: string): number {
  return [...text].reduce((sum, letter) => sum + (/[\s.,'!:;|ilI]/u.test(letter) ? 0.32 : /[MW@%]/u.test(letter) ? 0.95 : /[A-Z0-9#?&]/u.test(letter) ? 0.7 : /\p{Script=Latin}/u.test(letter) ? 0.6 : 1.05), 0);
}

/** Break text into lines that fit, keeping it large. Line breaks already there are kept. */
export function fitReelText(text: string, sizePx: number, least: number, room = TEXT_WIDTH, tall = 3 * sizePx * 1.2): { readonly text: string; readonly sizePx: number } {
  let best = { text: text.trim(), sizePx: least };
  // Lines someone broke on purpose read best as they are, even a little smaller.
  const written = text.trim().split('\n').map(line => line.trim());
  for (let size = sizePx; written.length > 1 && size >= Math.max(least, sizePx * 0.6); size -= 4) {
    if (written.length * size * 1.2 <= tall && written.every(line => roughTextWidth(line) * size <= room)) return { text: written.join('\n'), sizePx: size };
  }
  for (let size = sizePx; size >= least; size -= 4) {
    const lines = text.trim().split('\n').flatMap(paragraph => {
      const wrapped: string[] = [];
      for (const word of paragraph.split(/\s+/u).filter(Boolean)) {
        const line = wrapped.at(-1);
        if (line !== undefined && roughTextWidth(`${line} ${word}`) * size <= room) wrapped[wrapped.length - 1] = `${line} ${word}`;
        else wrapped.push(word);
      }
      return wrapped;
    });
    best = { text: lines.join('\n'), sizePx: size };
    if (lines.length * size * 1.2 <= tall && lines.every(line => roughTextWidth(line) * size <= room)) return best;
  }
  return best;
}

/** A speed that ends the clip exactly where the next one starts. A gap of a billionth still counts as a gap to a transition. */
function exactFit(shot: ReelShot): { readonly speed: number; readonly sourceEndMs: number } {
  const length = shot.sourceEndMs - shot.sourceStartMs, room = shot.endMs - shot.startMs;
  // For some lengths no speed exists that divides evenly, such as 500 into 497. A few thousandths of a second less footage solves that.
  for (let less = 0; less < Math.min(40, length - 1); less += 1) {
    const source = length - less, speed = source / room;
    for (let step = 0; step < 8; step += 1) for (const near of [speed * (1 + step * Number.EPSILON), speed * (1 - step * Number.EPSILON)]) {
      if (shot.startMs + source / near === shot.endMs) return { speed: near, sourceEndMs: shot.sourceEndMs - less };
    }
  }
  // Rather a hair too short than over the next clip, which would refuse the whole reel.
  return { speed: length / room * (1 + 8 * Number.EPSILON), sourceEndMs: shot.sourceEndMs };
}

function placeOperations(shot: ReelShot, clipId: string, asset: MediaAsset, wide: boolean): readonly Record<string, unknown>[] {
  // A wide video shows every clip whole, whatever its exact shape.
  // A closer look cuts into it on purpose, and a slow move closer does so by a little.
  if (wide && shot.place.kind !== 'tile') return [{ action: 'clip.fit', clipId, mode: 'contain' },
    ...(shot.zoom >= 1.02 && shot.place.kind === 'full' ? [{ action: 'clip.punch', clipId, atMs: shot.startMs, endMs: shot.endMs, zoom: Math.min(shot.zoom, 2.4), pointX: shot.point.x, pointY: shot.point.y, rampMs: 0 }] : []),
    ...(shot.hit === 'push' && shot.zoom < 1.02 && shot.place.kind === 'full' && shot.endMs - shot.startMs >= 400 ? [{ action: 'clip.punch', clipId, atMs: shot.startMs, endMs: shot.endMs, zoom: 1.12, pointX: shot.point.x, pointY: shot.point.y, rampMs: shot.endMs - shot.startMs }] : [])];
  const { place, point } = shot, { width = 0, height = 0 } = asset.metadata ?? {};
  if (place.kind === 'row') return [{ action: 'clip.panel', clipId, row: place.row, rows: place.rows, ...(place.half ? { half: place.half } : {}), zoom: shot.zoom, ...panelFocusForPoint({ ...place, zoom: shot.zoom }, { width: width || FRAME.width, height: height || FRAME.height }, point) }];
  if (place.kind === 'tile') {
    const room = Math.max(0, (place.width - FRAME.width) / 2), across = (x: number): number => Math.round(Math.max(-room, Math.min(room, (0.5 - x) * place.width)));
    return [{ action: 'clip.effects', clipId, effects: { scale: place.width / width, positionX: place.x, positionY: place.y, ...(shot.dim ? { blur: 72, brightness: -0.1, saturation: 0.8 } : {}) } },
      ...(room > 0 ? shot.follow ?? [] : []).map(({ atMs, x }) => ({ action: 'clip.keyframe.add', clipId, keyframe: { timelineTimeMs: shot.startMs + atMs, property: 'positionX', value: across(x), interpolation: 'linear' } }))];
  }
  const fit = { action: 'clip.fit', clipId, mode: 'cover', pointX: point.x, pointY: point.y };
  if (place.kind === 'backdrop') return [fit, { action: 'clip.effects', clipId, effects: { /* Any weaker and words in the picture show up a second time. */ blur: 64, brightness: shot.lift ? -0.05 : -0.2, saturation: 0.8 } }];
  const base = fitScale({ width, height }, FRAME, 'cover') ?? 1, most = shot.endMs - shot.startMs;
  // Staying below the size limit matters more than the last bit of zoom.
  const zoom = Math.min(shot.zoom, 3.6 / base);
  // A small zoom keeps the top of the picture, where faces are. A big one goes to the point it was asked for.
  return [fit,
    ...(zoom >= 1.02 ? [{ action: 'clip.punch', clipId, atMs: shot.startMs, endMs: shot.endMs, zoom, pointX: point.x, pointY: zoom <= 1.3 ? Math.min(point.y, 0.5 / zoom) : point.y, rampMs: 0 }] : []),
    ...(shot.hit === 'push' && zoom < 1.02 && most >= 400 ? [{ action: 'clip.punch', clipId, atMs: shot.startMs, endMs: shot.endMs, zoom: 1.12, pointX: point.x, pointY: point.y, rampMs: most }] : []),
    ...(shot.hit === 'jolt' && zoom < 1.02 && most >= 120 ? [{ action: 'clip.shake', clipId, atMs: shot.startMs, durationMs: Math.min(320, most), strength: 0.45 }] : [])];
}

/** The heavy face is this much narrower than bold sans, so the same words can stand taller. It has no letters beyond the Latin ones. */
const HEAVY_WIDTH = 0.8, HEAVY = /^[\n\u0020-\u007e\u00a1-\u017f\u2018-\u201d\u2026]*$/u;

function textOperation(text: ReelText, prefix: string): Record<string, unknown> {
  const look = TEXT_LOOKS[text.role], heavy = HEAVY.test(text.text), fitted = fitReelText(text.width && text.height && text.height < 120 ? text.text.replaceAll('\n', ' ') : text.text, look.sizePx, look.least, (text.width ?? TEXT_WIDTH) / (heavy ? HEAVY_WIDTH : 1), text.height);
  return { action: 'title.add', id: `${prefix}-${text.id}`, atMs: text.startMs, text: fitted.text, changes: {
    timelineStartMs: text.startMs, timelineEndMs: text.endMs, sizePx: fitted.sizePx, color: look.color, positionX: Math.round(text.x ?? look.x ?? -15), positionY: Math.round(text.y ?? look.y),
    style: { fontWeight: 'bold', ...(heavy ? { fontFamily: 'heavy' } : {}), outlineColor: '#000000', outlineWidthPx: look.outlineWidthPx, placement: 'free', /* The first picture decides whether someone stays, so its words are there at full size. */ animation: text.startMs === 0 ? 'none' : look.animation, shadow: { color: '#000000', opacity: 0.55, offsetX: 0, offsetY: 8 } } } };
}

export type StoryboardSound = { readonly assetId: string; readonly startMs?: number };
export type CompiledStoryboard = { readonly success: true; readonly timeline: TimelineDocument; readonly operations: readonly Record<string, unknown>[] } | { readonly success: false; readonly error: string };

/** The same storyboard always gives the same timeline. The version it is made from is not touched. */
export function compileStoryboard(story: Storyboard, id: string, timeline: TimelineDocument, assets: readonly MediaAsset[], sound: StoryboardSound | null): CompiledStoryboard {
  // Looks that sharpen turn crunchy on a phone when they are strong.
  const lookAmount = VISUAL_EFFECT_PRESETS.find(item => item.id === story.look)?.definition ? 0.3 : 0.75, prefix = `reel-${id.slice(0, 8)}`, operations: Record<string, unknown>[] = [];
  const layers = [...new Set(story.shots.map(shot => shot.layer))].sort((left, right) => right - left);
  // The first video track lies on top.
  for (const layer of layers) operations.push({ action: 'track.add', id: `${prefix}-v${layer}`, kind: 'video', name: layer === 0 ? 'Reel' : `Tile ${layer}` });
  if (sound) operations.push({ action: 'track.add', id: `${prefix}-music`, kind: 'audio', name: 'Music' });
  // The reel starts fresh. A track is needed before the old ones can go.
  for (const title of timeline.titles ?? []) operations.push({ action: 'title.remove', titleId: title.id });
  const audio = timeline.tracks.filter(track => track.kind === 'audio');
  for (const track of timeline.tracks) {
    if (track.kind === 'video' || sound || track !== audio[0]) operations.push({ action: 'track.remove', trackId: track.id });
    else for (const clip of track.clips) operations.push({ action: 'clip.delete', clipId: clip.id });
  }
  operations.push({ action: 'output.set', shape: story.wide ? 'landscape' : 'portrait' });
  for (const shot of [...story.shots].sort((left, right) => left.startMs - right.startMs || left.layer - right.layer)) {
    const asset = assets.find(item => item.id === shot.assetId && item.kind === 'video');
    if (!asset?.metadata?.width || !asset.metadata.height) return { success: false, error: 'The size of a chosen video is not known yet. Open it in the editor once.' };
    const clipId = `${prefix}-${shot.id}`, { speed, sourceEndMs } = exactFit(shot);
    operations.push({ action: 'clip.add', id: clipId, assetId: shot.assetId, trackId: `${prefix}-v${shot.layer}`, startMs: shot.startMs, sourceStartMs: shot.sourceStartMs, sourceEndMs },
      { action: 'clip.effects', clipId, effects: { speed, volume: shot.heard, ...(shot.flickers ? { deflicker: 0.5 } : {}) } });
    if (shot.place.kind !== 'backdrop' && !shot.dim && story.look !== 'original') operations.push({ action: 'clip.look', clipId, preset: story.look, amount: lookAmount });
    if (shot.lift && !shot.dim && shot.place.kind !== 'backdrop') operations.push({ action: 'clip.effects', clipId, effects: { brightness: Math.round((lookAmount * (VISUAL_EFFECT_PRESETS.find(item => item.id === story.look)?.brightness ?? 0) + shot.lift) * 1000) / 1000 } });
    operations.push(...placeOperations(shot, clipId, asset, story.wide === true));
    // Its own sound comes up where it says something, and goes back to what it was.
    if (shot.speaks && shot.place.kind !== 'backdrop') {
      const from = shot.startMs + shot.speaks.fromMs, to = Math.min(shot.endMs - 1, shot.startMs + shot.speaks.toMs), level = Math.max(shot.heard, shot.speaks.level ?? 1), turns = [[shot.startMs, shot.heard], [from - RISE_MS, shot.heard], [from, level], [to - RISE_MS, level], [to, shot.heard]] as const;
      for (const [index, [atMs, value]] of turns.entries()) if (atMs >= shot.startMs && (index === 0 || atMs > turns[index - 1]![0])) operations.push({ action: 'clip.keyframe.add', clipId, keyframe: { timelineTimeMs: atMs, property: 'volume', value, interpolation: 'linear' } });
    }
    if (story.fadeMs && shot.endMs === story.durationMs) operations.push({ action: 'clip.effects', clipId, effects: { fadeOutMs: Math.min(story.fadeMs, shot.endMs - shot.startMs) } });
    // Last, so that everything above is measured in the file as it was filmed.
    if (shot.mirrored) operations.push({ action: 'clip.mirror', clipId });
  }
  if (sound) operations.push({ action: 'clip.add', id: `${prefix}-sound`, assetId: sound.assetId, trackId: `${prefix}-music`, startMs: 0, sourceStartMs: sound.startMs ?? 0, sourceEndMs: (sound.startMs ?? 0) + story.durationMs });
  if (sound) {
    // The music steps back wherever a clip is to be heard, and comes back after it.
    const quiet = [...(story.hush ? [{ ...story.hush, level: 0.2 }] : []), ...story.shots.filter(shot => shot.speaks && shot.place.kind !== 'backdrop').map(shot => ({ fromMs: shot.startMs + shot.speaks!.fromMs, toMs: Math.min(shot.endMs, shot.startMs + shot.speaks!.toMs), level: Math.round((1 - 0.7 * (shot.speaks!.level ?? 1)) * 100) / 100 }))].sort((left, right) => left.fromMs - right.fromMs);
    let last = -1;
    for (const [atMs, value] of quiet.flatMap(({ fromMs, toMs, level }) => [[fromMs - RISE_MS, 1], [fromMs, level], [toMs - RISE_MS, level], [toMs, 1]] as const).reduce<(readonly [number, number])[]>((all, turn) => all.length ? [...all, turn] : [[0, 1], turn], [])) {
      // Two that touch share a turn. The later one wins nothing by moving the earlier.
      if (atMs <= last || atMs >= story.durationMs) continue;
      operations.push({ action: 'clip.keyframe.add', clipId: `${prefix}-sound`, keyframe: { timelineTimeMs: atMs, property: 'volume', value, interpolation: 'linear' } });
      last = atMs;
    }
    if (story.fadeMs) operations.push({ action: 'clip.effects', clipId: `${prefix}-sound`, effects: { fadeOutMs: Math.min(story.fadeMs, story.durationMs) } });
  }
  for (const text of story.texts) operations.push(textOperation(text, prefix));
  operations.push({ action: 'audio.loudness', lufs: -14 });
  let next = timeline;
  for (let from = 0; from < operations.length; from += BATCH) {
    const applied = applyEditorOperations(next, operations.slice(from, from + BATCH), assets);
    if (!applied.success) return { success: false, error: applied.error };
    next = applied.timeline;
  }
  const ends = Math.max(...next.tracks.flatMap(track => track.clips.map(clipTimelineEndMs)));
  return Math.abs(ends - story.durationMs) > 1 ? { success: false, error: 'The finished reel does not match its planned length.' } : { success: true, timeline: next, operations };
}
