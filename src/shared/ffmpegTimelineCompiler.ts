import { clipMaskAlphaFilter, clipMaskCropFilter } from './clipMask';
import { fadeDurations } from './clipFades';
import { ffmpegKeyframeExpr, propertyIsEverPositive } from './clipKeyframes';
import { chromaKeyFfmpegFilters } from './chromaKey';
import { clipDeflickerFfmpegFilters } from './clipFlicker';
import { clipDetailFfmpegFilters, pictureShortSide } from './clipDetail';
import type { SourceSize } from './clipFraming';
import { DEFOCUS_CHANGE, showsBothPictures, transitionMoveExprs, type TransitionMoveExprs } from './timelineTransitionLogic';
import { buildFfmpegClipMotionExprs, buildFfmpegEasingExpr, ffmpegAudioFadeCurve, type FfmpegClipMotionExprs } from './clipMotion';
/**
 * Builds the FFmpeg argument list for a timeline. Pure — it returns args and
 * never runs anything, which is why it belongs in shared: the desktop hands the
 * result to a spawned binary, and a phone can hand the same result to an FFmpeg
 * binding without the composition logic being written twice.
 */
import { captionLineRuns, captionWords, ffmpegCaptionPose } from './captionWords';
import { layoutCaptionText, type CaptionTextLayout } from './captionTextLayout';
import { createFontTextMeasurer } from './fontGlyphCoverage';
import { timelineDurationMs } from './timelineLogic';
import { clipColour, isGraded } from './clipColour';
import { clipPanelFilters, clipPanelRect, panelSlideExprs } from './clipPanel';
import { clipDurationMs, clipSourceSpanMs, clipSpeed, clipTimelineEndMs } from './timelineClipGeometry';
import { CLIP_FADE_MAX_MS } from './timelineTypes';
import type {
  AudioTimelineTrack,
  PersistedTimelineClip,
  TimelineDocument,
  TimelineTitle,
  TransitionDescriptor
} from './timelineTypes';
import { resolvedTitleStyle, titleOutputPosition } from './captionStyle';
import type { TitleFontKey } from './titleTypography';
import { heardTimeline } from './trackSound';
import { shownTimeline } from './trackVisibility';
import { DEFAULT_METADATA_PRIVACY_MODE, ffmpegMetadataPrivacyArgs, type MetadataPrivacyMode } from './metadataPrivacy';

export type CompileFfmpegTimelineInput = {
  readonly timeline: TimelineDocument;
  readonly assetPaths: ReadonlyMap<string, string>;
  /**
   * Which assets are stills, by id.
   *
   * A still has no timeline of its own: opened the way a movie is opened it
   * yields a single frame, and the overlay it feeds runs for that one frame
   * instead of the length of its clip. `-loop 1 -t` is FFmpeg's way of saying
   * "hold this". Absent means nothing is a still, which is what every project
   * written before stills existed means.
   */
  readonly stillAssetIds?: ReadonlySet<string>;
  /**
   * Ids of assets that carry an audio stream.
   *
   * A video clip's own sound is part of the clip and is placed like any other
   * audio — but only where there is some. `[i:a:0]` on a source without an audio
   * stream fails the whole graph, and a still never has one, so a clip whose
   * asset is not named here contributes picture only.
   *
   * Absent means none, which is what every export before this did: a cut came
   * out silent unless somebody had separately placed an audio clip.
   */
  readonly audibleAssetIds?: ReadonlySet<string>;
  /** Measured picture sizes, by asset id. Without one, definition and sharpness assume the picture fits the frame. */
  readonly assetSizes?: ReadonlyMap<string, SourceSize | null | undefined>;
  /**
   * A font file for `drawtext`, which cannot draw without one.
   *
   * The desktop renders with whichever FFmpeg the user has, so neither the
   * filter nor a font is guaranteed. Absent with titles present is refused by
   * name rather than discovered as a failed export.
   */
  readonly titleFontPath?: string;
  /** Required when at least one styled title requests bold. */
  readonly titleBoldFontPath?: string;
  readonly titleFontPaths?: ReadonlyMap<TitleFontKey, string>;
  readonly titleFontBytes?: ReadonlyMap<TitleFontKey, Uint8Array>;
  readonly outputPath: string;
  /**
   * Draw one moment of the finished picture to an image instead of the whole cut.
   *
   * The same graph draws it, so what it shows is what the export will show. Only
   * clips on screen at that moment are opened, each already seeked to it, and
   * sound is left out.
   */
  readonly frameAtMs?: number;
  /**
   * Write only the sound, uncompressed, so it can be measured or listened to.
   *
   * `mix` is what the export will carry. `ducked` is the lowered music alone,
   * still reacting to a voice that is left out. A timeline with no such sound
   * compiles with `hasSound` false and nothing worth running.
   */
  readonly soundOnly?: 'mix' | 'ducked';
  readonly width: number;
  readonly height: number;
  readonly frameRate: number;
  /** Output-only container metadata policy; source files are never modified. */
  readonly metadataPrivacyMode?: MetadataPrivacyMode;
};

export type CompiledFfmpegTimeline = {
  readonly args: readonly string[];
  readonly durationMs: number;
  /**
   * Whether this graph carries any sound at all.
   *
   * Reported rather than inferred later: only the compiler knows whether
   * anything survived to `[audio-out]`, and the file is checked afterwards
   * against what was actually asked for.
   */
  readonly hasSound: boolean;
};

/** Wide enough to read a caption on a vertical frame, small enough to send a dozen. */
const FRAME_IMAGE_WIDTH_PX = 640;

export class FfmpegTimelineError extends Error {
  override readonly name = 'FfmpegTimelineError';
}

function seconds(milliseconds: number): string {
  return Number((milliseconds / 1_000).toFixed(6)).toString();
}

function findClip(timeline: TimelineDocument, clipId: string): PersistedTimelineClip | null {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  return null;
}

function requireAssetPath(assetPaths: ReadonlyMap<string, string>, assetId: string): string {
  const path = assetPaths.get(assetId);
  if (path === undefined || path.includes('\0')) {
    throw new FfmpegTimelineError(`Timeline asset ${assetId} is unavailable.`);
  }
  return path;
}

/**
 * The grade, as `eq`, or nothing at all.
 *
 * Saturation goes to `hue`, because `eq` rounds colour down and leaves black and
 * white visibly green.
 *
 * Omitted entirely when the clip is neutral: an `eq` that changes nothing still
 * costs a pass over every frame, and a graph that reads the same as it did
 * before colour existed is easier to compare against an older export.
 */
function colourFilter(clip: PersistedTimelineClip): readonly string[] {
  if (!isGraded(clip.effects)) return [];
  const colour = clipColour(clip.effects);
  return [
    ...(colour.brightness === 0 && colour.contrast === 1 ? [] : [`eq=brightness=${colour.brightness}:contrast=${colour.contrast}`]),
    ...(colour.hue === 0 && colour.saturation === 1 ? [] : [`hue=h=${colour.hue}:s=${colour.saturation}`])
  ];
}

function videoAlphaFadeFilter(direction: 'in' | 'out', startMs: number, durationMs: number, easing: PersistedTimelineClip['effects']['easing']): string | null {
  const durSec = seconds(durationMs);
  if (durationMs <= 0 || durSec === '0') return null;
  const startSec = seconds(startMs);
  if (!easing || easing === 'linear') {
    return `fade=t=${direction}:st=${startSec}:d=${durSec}:alpha=1`;
  }
  const endSec = seconds(startMs + durationMs);
  const progress = direction === 'in' ? `(T-${startSec})/${durSec}` : `(${endSec}-T)/${durSec}`;
  const eased = buildFfmpegEasingExpr(progress, easing);
  const enable = direction === 'in' ? `lte(t,${endSec})` : `gte(t,${startSec})`;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${eased}':enable='${enable}'`;
}

function clipFadeFilters(clip: PersistedTimelineClip, audio: boolean, popFadeInMs = 0, popFadeOutMs = 0): readonly string[] {
  const duration = clipDurationMs(clip);
  const windows = fadeDurations(duration, clip.effects);
  const offset = audio ? 0 : clip.timelineStartMs;
  const filters: string[] = [];
  if (audio) {
    const audioCurve = ffmpegAudioFadeCurve(clip.effects.easing);
    const curve = audioCurve ? `:curve=${audioCurve}` : '';
    const fadeInSec = seconds(windows.fadeInMs);
    const fadeOutSec = seconds(windows.fadeOutMs);
    if (windows.fadeInMs > 0 && fadeInSec !== '0') {
      filters.push(`afade=t=in:st=${seconds(offset)}:d=${fadeInSec}${curve}`);
    }
    if (windows.fadeOutMs > 0 && fadeOutSec !== '0') {
      filters.push(`afade=t=out:st=${seconds(offset + duration - windows.fadeOutMs)}:d=${fadeOutSec}${curve}`);
    }
    return filters;
  }
  const easing = clip.effects.easing;
  const fadeIn = videoAlphaFadeFilter('in', offset, windows.fadeInMs, easing);
  if (fadeIn) filters.push(fadeIn);
  const fadeOut = videoAlphaFadeFilter('out', offset + duration - windows.fadeOutMs, windows.fadeOutMs, easing);
  if (fadeOut) filters.push(fadeOut);
  const popIn = videoAlphaFadeFilter('in', offset, popFadeInMs, easing);
  if (popIn) filters.push(popIn);
  const popOut = videoAlphaFadeFilter('out', offset + duration - popFadeOutMs, popFadeOutMs, easing);
  if (popOut) filters.push(popOut);
  return filters;
}

/**
 * How far a clip's picture reaches past its own edges to meet a crossfade.
 *
 * Clips on a track touch and never overlap, so a dissolve has to find the extra
 * picture elsewhere: first from footage trimmed off that side of the clip, then,
 * where there is none, by holding the edge frame. The timeline does not change.
 */
type CrossfadeReach = {
  readonly leadMs: number;
  readonly tailMs: number;
  /** The part of each reach real footage covers, in timeline milliseconds. */
  readonly leadFootageMs: number;
  readonly tailFootageMs: number;
};
const NO_REACH: CrossfadeReach = { leadMs: 0, tailMs: 0, leadFootageMs: 0, tailFootageMs: 0 };

function crossfadeReach(clip: PersistedTimelineClip, transitions: readonly TransitionDescriptor[], still: boolean): CrossfadeReach {
  const half = (edge: 'fromClipId' | 'toClipId'): number =>
    (transitions.find((transition) => showsBothPictures(transition.type) && transition[edge] === clip.id)?.durationMs ?? 0) / 2;
  const leadMs = half('toClipId'), tailMs = half('fromClipId');
  if (leadMs <= 0 && tailMs <= 0) return NO_REACH;
  const speed = clipSpeed(clip);
  return {
    leadMs,
    tailMs,
    leadFootageMs: still ? 0 : Math.min(leadMs, clip.sourceStartMs / speed),
    tailFootageMs: still ? 0 : Math.min(tailMs, Math.max(0, clip.sourceDurationMs - clip.sourceEndMs) / speed)
  };
}

/** Animated opacity. `colorchannelmixer` takes no expression, so it is sent a new value each frame. */
function opacityFilters(clip: PersistedTimelineClip, inputIndex: number): readonly string[] {
  const animated = ffmpegKeyframeExpr(clip, 'opacity', 'T');
  if (animated === null) return [`colorchannelmixer=aa=${clip.effects.opacity}`];
  const name = `colorchannelmixer@opacity${inputIndex}`;
  const command = `0-${seconds(clipTimelineEndMs(clip) + CLIP_FADE_MAX_MS)} [expr] ${name} aa `;
  return [
    `sendcmd=c='${command}'\\''${animated.replaceAll(',', '\\,')}'\\'''`,
    `${name}=aa=0`
  ];
}

function videoFilter(
  clip: PersistedTimelineClip,
  inputIndex: number,
  outputLabel: string,
  frame: { readonly width: number; readonly height: number },
  frameRate: number,
  reach: CrossfadeReach,
  fades: readonly string[] = [],
  motion: FfmpegClipMotionExprs = { scaleExpr: null, offsetXExpr: null, offsetYExpr: null, popFadeInMs: 0, popFadeOutMs: 0 },
  frameAtMs?: number,
  blurs: TransitionMoveExprs['blurs'] = [],
  source?: SourceSize | null,
  defocus: TransitionMoveExprs['defocus'] = []
): string {
  const speed = clipSpeed(clip);
  const opened = openedAtMs(clip, reach);
  const start = seconds(clip.sourceStartMs - reach.leadFootageMs * speed - opened);
  // Two frames more than the clip needs: rounding to the output's frames could leave the last one empty.
  // The overlay window still ends the clip where the timeline says.
  const spare = reach === NO_REACH ? 2_000 / frameRate * speed : 0;
  const end = seconds(clip.sourceEndMs + reach.tailFootageMs * speed + spare - opened);
  const offset = seconds(clip.timelineStartMs - reach.leadMs);
  const animatedRotation = ffmpegKeyframeExpr(clip, 'rotation');
  const rotation = animatedRotation === null
    ? Number((clip.effects.rotation * Math.PI / 180).toFixed(8))
    : `'(${animatedRotation})*PI/180'`;
  const panel = clip.effects.panel, mask = panel ? undefined : clip.effects.mask;
  const staticScaleFilter = motion.scaleExpr || panel
    ? null
    : `scale=w='iw*${clip.effects.scale}':h='ih*${clip.effects.scale}'`;
  const dynamicScaleFilter = motion.scaleExpr
    ? `scale=w='max(2,trunc(iw*(${motion.scaleExpr})/2)*2)':h='max(2,trunc(ih*(${motion.scaleExpr})/2)*2)':eval=frame`
    : null;
  // The input is already at the wanted picture; all it needs is that moment's clock.
  const placement = frameAtMs === undefined ? null : `setpts=PTS-STARTPTS+round(${seconds(frameAtMs)}/TB)`;
  return [
    placement === null ? `[${inputIndex}:v:0]trim=start=${start}:end=${end}` : `[${inputIndex}:v:0]trim=end_frame=1`,
    // Retimed before it is offset, so the clip lands where the timeline says
    // rather than where its original length would have put it.
    ...(placement !== null ? [placement] : reach === NO_REACH ? [`setpts=(PTS-STARTPTS)/${speed}+${offset}/TB`,
      // Frames that will not be shown are dropped before the costly filters. 60 fps footage at double speed would otherwise be filtered four times over.
      ...(speed >= 1 ? [`fps=${frameRate}`] : [])] : [
      `setpts=(PTS-STARTPTS)/${speed}`,
      // Held frames are counted, so the rate has to be constant first. The tail
      // holds a little longer than needed because a file's picture can end just
      // short of its stated duration; the overlay window decides where it stops.
      `fps=${frameRate}`,
      `tpad=start_mode=clone:start_duration=${seconds(reach.leadMs - reach.leadFootageMs)}:stop_mode=clone:stop_duration=${seconds(reach.tailMs - reach.tailFootageMs + 250)}`,
      `setpts=PTS+${offset}/TB`
    ]),
    // Cut before scaling, so only the pixels that show are worked on.
    ...(mask ? [clipMaskCropFilter(mask)] : []),
    ...(staticScaleFilter ? [staticScaleFilter] : []),
    // Before the picture gets see-through parts, which this would lose. One still has no neighbours to compare with.
    ...(frameAtMs === undefined ? clipDeflickerFfmpegFilters(clip.effects, `video-flicker-${inputIndex}`) : []),
    ...(panel ? clipPanelFilters(panel, frame) : ['format=rgba']),
    // After the crop, so a row or a shape keeps showing the same part of the picture.
    ...(clip.effects.mirrored ? ['hflip'] : []),
    ...chromaKeyFfmpegFilters(clip.effects),
    ...(clip.effects.blur ? [`gblur=sigma=${clip.effects.blur}:planes=7`, 'format=rgba'] : []),
    ...blurs.flatMap((blur) => [`gblur=sigma=${blur.sigma}:planes=7:enable='between(t,${seconds(blur.startMs)},${seconds(blur.endMs)})'`, 'format=rgba']),
    // `gblur` takes no expression either, so it is sent a new value each frame. A clip that is scaled later needs more of it now.
    ...defocus.flatMap((blur, index) => { const name = `gblur@defocus${inputIndex}x${index}`; return [
      `sendcmd=c='${seconds(Math.max(0, blur.startMs))}-${seconds(blur.endMs)} [expr] ${name} sigma '\\''${(motion.scaleExpr ? `(${blur.sigma})/${clip.effects.scale}` : blur.sigma).replaceAll(',', '\\,')}'\\'''`,
      `${name}=sigma=0:planes=7:enable='between(t,${seconds(blur.startMs)},${seconds(blur.endMs)})'`, 'format=rgba']; }),
    // An animated clip is still at its own size here; it is scaled at the very end.
    ...clipDetailFfmpegFilters(clip.effects, pictureShortSide(clip.effects, source, frame, motion.scaleExpr ? 1 : clip.effects.scale), `video-detail-${inputIndex}`,
      // A masked, tracked or row clip has another size by now; those keep the plain blur.
      panel || mask || !source?.width || !source.height ? null : { width: Math.trunc(source.width * (motion.scaleExpr ? 1 : clip.effects.scale)), height: Math.trunc(source.height * (motion.scaleExpr ? 1 : clip.effects.scale)) }),
    // After any blur, which would otherwise soften the edge of the shape.
    ...(mask ? [clipMaskAlphaFilter(mask)] : []),
    ...(panel ? [] : [`rotate=${rotation}:fillcolor=black@0`]),
    // Colour before compositing, so the grade applies to the picture rather
    // than to the picture already faded against black — a clip at 50% opacity
    // and +0.2 brightness is a brightened clip that is then faded, which is the
    // order every editor means and the order the other renderers use.
    ...colourFilter(clip),
    // The transition ramps come after the clip's own opacity, so they scale it
    // rather than replace it: a clip held at 50% still dips to nothing.
    ...opacityFilters(clip, inputIndex),
    ...clipFadeFilters(clip, false, motion.popFadeInMs, motion.popFadeOutMs),
    ...fades,
    // Dynamic frame-evaluated scaling runs last so upstream filters (rotate, eq, fade)
    // keep a constant frame size while overlay handles per-frame overlay_w/overlay_h.
    ...(dynamicScaleFilter ? [dynamicScaleFilter] : [])
  ].join(',') + `[${outputLabel}]`;
}

/**
 * A video clip's own sound, which has no track fader behind it.
 *
 * An audio track carries a mix — gain, pan, mute — and a video track does not,
 * so the clip's own volume is the whole story. Written as its own function
 * rather than a null-check inside the other, because "there is no mix" is a
 * different fact from "the mix is neutral".
 */
function clipOnlyGain(clip: PersistedTimelineClip): number {
  return Number(clip.effects.volume.toFixed(8));
}

/**
 * A clip's level, still or animated, times whatever its track adds.
 *
 * Clip sound is on its own clock here, starting at zero, so timeline keyframes
 * are shifted to match. Short sample blocks keep a moving level from stepping.
 */
function volumeFilters(clip: PersistedTimelineClip, staticGain: number, multiplier: number): readonly string[] {
  const animated = ffmpegKeyframeExpr(clip, 'volume', 't', clip.timelineStartMs);
  return animated === null
    ? [`volume=${staticGain}`]
    : ['asetnsamples=n=256:p=0', `volume=volume='${multiplier}*(${animated})':eval=frame`];
}

/**
 * `atempo`, chained, because one of them only spans half to double.
 *
 * FFmpeg's tempo filter refuses anything outside 0.5–2.0, and the honest way to
 * reach a quarter or four times is to apply it more than once — 4× is two
 * doublings. Written as a list so a rate inside the range still costs exactly
 * one filter.
 */
function tempoFilters(speed: number): readonly string[] {
  if (speed === 1) return [];
  const filters: string[] = [];
  let remaining = speed;
  while (remaining > 2) {
    filters.push('atempo=2');
    remaining /= 2;
  }
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining *= 2;
  }
  filters.push(`atempo=${Number(remaining.toFixed(6))}`);
  return filters;
}

function videoAudioFilter(clip: PersistedTimelineClip, inputIndex: number, outputLabel: string, openedMs: number): string {
  return [
    `[${inputIndex}:a:0]atrim=start=${seconds(clip.sourceStartMs - openedMs)}:end=${seconds(clip.sourceEndMs - openedMs)}`,
    'asetpts=PTS-STARTPTS',
    // Sound follows the picture. A clip at 2× whose audio still runs at 1× is a
    // sync bug that reads as a broken export.
    ...tempoFilters(clipSpeed(clip)),
    // Some decoders/tempo filters emit missing or non-monotonic timestamps.
    // Rebuild from the output sample count before adding timeline silence.
    'asetpts=N/SR/TB',
    ...denoiseFilters(clip),
    ...volumeFilters(clip, clipOnlyGain(clip), 1),
    ...clipFadeFilters(clip, true),
    'aformat=channel_layouts=stereo',
    `adelay=${clip.timelineStartMs}:all=1[${outputLabel}]`
  ].join(',');
}

/**
 * The alpha ramps a transition puts on the clips either side of a cut.
 *
 * The window is the cut plus and minus half the duration. In a `fade` the
 * outgoing clip goes to nothing over the first half and the incoming clip
 * arrives over the second, dipping through the black base layer the way the
 * program monitor draws it. In a `crossfade` both pictures are present for the
 * whole window; see `crossfadeReach` for where the extra picture comes from.
 *
 * `fade` rather than `colorchannelmixer`, because the mixer takes a constant and
 * a transition is the one thing here that is not one. The timestamps are
 * timeline time: `setpts` has already offset the clip by then.
 */
function transitionFades(clip: PersistedTimelineClip, transitions: readonly TransitionDescriptor[]): readonly string[] {
  const fades: string[] = [];
  for (const transition of transitions) {
    // A dip to black is drawn as its own layer over the finished picture, the
    // way the preview draws it — the clips keep their own opacity.
    // A zoom or a whip moves the pictures and keeps the cut; see `transitionMoveExprs`.
    if (transition.type !== 'fade' && transition.type !== 'crossfade' && transition.type !== 'defocus') continue;
    const halfMs = transition.durationMs / 2;
    if (halfMs <= 0) continue;
    if (transition.type === 'defocus') {
      if (transition.toClipId === clip.id) fades.push(`fade=t=in:st=${seconds(clip.timelineStartMs - halfMs + transition.durationMs * DEFOCUS_CHANGE.from)}:d=${seconds(transition.durationMs * (DEFOCUS_CHANGE.to - DEFOCUS_CHANGE.from))}:alpha=1`);
      continue;
    }
    if (transition.type === 'crossfade') {
      // The incoming clip is drawn over the outgoing one, so fading it in is
      // already the dissolve. The outgoing clip leaves over the last quarter:
      // under a matching frame that is barely visible, and where the incoming
      // picture is smaller it keeps the edges from vanishing in one frame.
      if (transition.toClipId === clip.id) {
        fades.push(`fade=t=in:st=${seconds(clip.timelineStartMs - halfMs)}:d=${seconds(transition.durationMs)}:alpha=1`);
      }
      if (transition.fromClipId === clip.id) {
        fades.push(`fade=t=out:st=${seconds(clipTimelineEndMs(clip) + halfMs / 2)}:d=${seconds(halfMs / 2)}:alpha=1`);
      }
      continue;
    }
    if (transition.fromClipId === clip.id) {
      // The clip's end on the *timeline*: a retimed clip finishes earlier than
      // its source span would suggest, and a fade timed from the wrong end runs
      // after the picture has already gone.
      const startMs = clipTimelineEndMs(clip) - halfMs;
      fades.push(`fade=t=out:st=${seconds(startMs)}:d=${seconds(halfMs)}:alpha=1`);
    }
    if (transition.toClipId === clip.id) {
      fades.push(`fade=t=in:st=${seconds(clip.timelineStartMs)}:d=${seconds(halfMs)}:alpha=1`);
    }
  }
  return fades;
}

/**
 * A dip to black, as a black layer that arrives and leaves.
 *
 * Over everything rather than inside one clip: the preview draws it as a scrim
 * across the whole frame, so a second video track underneath dips too. Matching
 * that matters more than the fact that a per-clip fade would have been shorter
 * to write — an export that disagrees with the preview is the bug this whole
 * change exists to fix.
 */
function dipToBlackFilters(
  transition: TransitionDescriptor,
  cutMs: number,
  input: { readonly width: number; readonly height: number; readonly frameRate: number },
  inputLabel: string,
  sourceLabel: string,
  outputLabel: string
): readonly string[] {
  const halfMs = transition.durationMs / 2;
  const startMs = cutMs - halfMs;
  return [
    [
      `color=c=black:s=${input.width}x${input.height}:r=${input.frameRate}:d=${seconds(transition.durationMs)}`,
      'format=rgba',
      `fade=t=in:st=0:d=${seconds(halfMs)}:alpha=1`,
      `fade=t=out:st=${seconds(halfMs)}:d=${seconds(halfMs)}:alpha=1`,
      `setpts=PTS-STARTPTS+${seconds(startMs)}/TB[${sourceLabel}]`
    ].join(','),
    `[${inputLabel}][${sourceLabel}]overlay=x=0:y=0:enable='between(t,${seconds(startMs)},${seconds(cutMs + halfMs)})':eof_action=pass[${outputLabel}]`
  ];
}

/**
 * Escape an unquoted drawtext option through both FFmpeg parsers: option values
 * first, then filtergraph syntax. spawn uses shell:false, so no shell layer is
 * involved. The caller disables drawtext expansion to keep percent text literal.
 */
export function escapeDrawtext(text: string): string {
  const option = text.replace(/\n/g, ' ').replace(/[\\':\s]/g, character => `\\${character}`);
  return option.replace(/[\\'\[\],;]/g, character => `\\${character}`);
}

function titleEnableExpression(title: TimelineTitle): string {
  // Match the editor's half-open title interval, including at a shared boundary.
  return `gte(t,${seconds(title.timelineStartMs)})*lt(t,${seconds(title.timelineEndMs)})`;
}

function titleFilter(
  title: TimelineTitle,
  fontPath: string,
  boldFontPath: string | undefined,
  frame: { readonly width: number; readonly height: number },
  inputLabel: string,
  outputLabel: string,
  lineOffsetY = 0
): string {
  // Centred, then offset — the same convention `overlay` uses for a clip, so a
  // number means the same distance wherever it is applied.
  const position = titleOutputPosition(title, frame);
  const style = resolvedTitleStyle(title);
  const selectedFontPath = style.fontWeight === 'bold' ? (boldFontPath ?? fontPath) : fontPath;
  const x = `(w-text_w)/2+${Math.round(position.x)}`;
  const y = `(h-text_h)/2+${Math.round(position.y + lineOffsetY)}`;
  return [
    `[${inputLabel}]drawtext=fontfile='${selectedFontPath}'`,
    `text=${escapeDrawtext(title.text)}`,
    'expansion=none',
    `fontsize=${Math.round(title.sizePx)}`,
    `fontcolor=${title.color}`,
    ...(style.shadow && style.shadow.opacity > 0 ? [
      `shadowcolor=${style.shadow.color}@${style.shadow.opacity}`,
      `shadowx=${Math.round(style.shadow.offsetX)}`,
      `shadowy=${Math.round(style.shadow.offsetY)}`
    ] : []),
    `borderw=${Math.round(style.outlineWidthPx)}`,
    `bordercolor=${style.outlineColor}`,
    `box=${style.backgroundOpacity > 0 ? 1 : 0}`,
    `boxcolor=${style.backgroundColor}@${Number(style.backgroundOpacity.toFixed(3))}`,
    `boxborderw=${Math.round(style.paddingPx)}`,
    `x=${x}`,
    `y=${y}`,
    `enable='${titleEnableExpression(title)}'[${outputLabel}]`
  ].join(':');
}

/** Where a capital letter's middle sits above the baseline, in font sizes. */
const CAPITAL_MIDDLE = 0.35;

/**
 * A caption whose words light up or move.
 *
 * Every word is drawn on its own, so a lit word is a different draw rather than
 * a second colour painted over the first. Words share a baseline: centring each
 * on its own height would make "go" and "at" sit at different levels.
 */
function movingCaptionFilters(
  title: TimelineTitle,
  layout: CaptionTextLayout,
  fontPath: string,
  frame: { readonly width: number; readonly height: number },
  measure: (text: string, size: number) => number,
  inputLabel: string,
  outputLabel: string
): readonly string[] {
  const style = resolvedTitleStyle(title), position = titleOutputPosition(title, frame);
  const start = seconds(title.timelineStartMs), size = layout.fontSizePx;
  const pose = ffmpegCaptionPose(style.animation, start);
  const words = captionWords(title);
  const runs = captionLineRuns(layout.lines, words);
  const lightsAt = (word: number): number => Math.min(title.timelineEndMs, title.timelineStartMs + (words[word]?.startMs ?? Infinity));
  const draws = layout.lines.flatMap((line, lineIndex) => {
    const width = measure(line, size);
    const baseline = (lineIndex - (layout.lines.length - 1) / 2) * layout.lineHeightPx + CAPITAL_MIDDLE * size;
    return runs[lineIndex]!.flatMap((run) => {
      const across = measure(line.slice(0, run.start), size) - width / 2;
      const draw = (color: string, fromMs: number, toMs: number): readonly string[] => seconds(fromMs) === seconds(toMs) || toMs < fromMs ? [] : [[
        `drawtext=fontfile='${fontPath}'`,
        `text=${escapeDrawtext(run.text)}`,
        'expansion=none',
        `fontsize='${Math.round(size)}*${pose.scale}'`,
        `fontcolor=${color}`,
        `alpha='${pose.opacity}'`,
        ...(style.shadow && style.shadow.opacity > 0 ? [
          `shadowcolor=${style.shadow.color}@${style.shadow.opacity}`,
          `shadowx=${Math.round(style.shadow.offsetX)}`,
          `shadowy=${Math.round(style.shadow.offsetY)}`
        ] : []),
        `borderw=${Math.round(style.outlineWidthPx)}`,
        `bordercolor=${style.outlineColor}`,
        `x='w/2+${Math.round(position.x)}+(${across.toFixed(2)})*${pose.scale}'`,
        `y='h/2+${Math.round(position.y)}+(${baseline.toFixed(2)})*${pose.scale}+${Math.round(size)}*${pose.offsetY}-max_glyph_a'`,
        `enable='gte(t,${seconds(fromMs)})*lt(t,${seconds(toMs)})'`
      ].join(':')];
      if (style.highlightColor === undefined) return draw(title.color, title.timelineStartMs, title.timelineEndMs);
      const from = lightsAt(run.word), until = lightsAt(run.word + 1);
      return [
        ...draw(title.color, title.timelineStartMs, from),
        ...draw(style.highlightColor, from, until),
        ...draw(title.color, until, title.timelineEndMs)
      ];
    });
  });
  return draws.length === 0 ? [`[${inputLabel}]null[${outputLabel}]`] : [`[${inputLabel}]${draws.join(',')}[${outputLabel}]`];
}

/**
 * Cleaning runs before any level change, so the noise it looks for is the noise that was recorded.
 *
 * The floor is fixed rather than tracked: FFmpeg's tracking removed under 1 dB
 * of ordinary hiss. It stops at -40 dB because above that soft "s" sounds go too.
 */
function denoiseFilters(clip: PersistedTimelineClip): readonly string[] {
  const amount = clip.effects.denoise ?? 0;
  return amount <= 0 ? [] : ['highpass=f=80', `afftdn=nr=${Number((6 + 12 * amount).toFixed(2))}:nf=${Number((12 * amount - 52).toFixed(2))}`];
}

/** Both ends of a comparison have to arrive in the same shape. */
const MIX_FORMAT = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo';

function trackGain(track: AudioTimelineTrack, clip: PersistedTimelineClip): number {
  if (track.mix.muted) {
    return 0;
  }
  return Number((clip.effects.volume * 10 ** (track.mix.gainDb / 20)).toFixed(8));
}

function audioFilter(track: AudioTimelineTrack, clip: PersistedTimelineClip, inputIndex: number, outputLabel: string): string {
  const pan = track.mix.pan;
  const left = Number((pan > 0 ? 1 - pan : 1).toFixed(8));
  const right = Number((pan < 0 ? 1 + pan : 1).toFixed(8));
  return [
    `[${inputIndex}:a:0]atrim=start=${seconds(clip.sourceStartMs)}:end=${seconds(clip.sourceEndMs)}`,
    'asetpts=PTS-STARTPTS',
    ...tempoFilters(clipSpeed(clip)),
    'asetpts=N/SR/TB',
    ...denoiseFilters(clip),
    ...volumeFilters(clip, trackGain(track, clip), track.mix.muted ? 0 : Number((10 ** (track.mix.gainDb / 20)).toFixed(8))),
    ...clipFadeFilters(clip, true),
    'aformat=channel_layouts=stereo',
    `pan=stereo|c0=${left}*c0|c1=${right}*c1`,
    `adelay=${clip.timelineStartMs}:all=1[${outputLabel}]`
  ].join(',');
}

/**
 * How far into its file a video clip is opened.
 *
 * Without this, a reel of twenty short pieces decodes twenty whole recordings
 * from their first frame. A second of margin keeps the exact cut with `trim`.
 */
function openedAtMs(clip: PersistedTimelineClip, reach: CrossfadeReach): number {
  const first = clip.sourceStartMs - reach.leadFootageMs * clipSpeed(clip) - 1_000;
  return first < 1_000 ? 0 : Math.floor(first);
}

/** Where to open a source so that its first frame is the one on screen at `atMs`. */
function sourceSeekMs(clip: PersistedTimelineClip, reach: CrossfadeReach, atMs: number, frameRate: number): number {
  const speed = clipSpeed(clip);
  const first = clip.sourceStartMs - reach.leadFootageMs * speed;
  const last = clip.sourceEndMs + reach.tailFootageMs * speed - 1_000 / frameRate;
  return Math.max(0, first, Math.min(last, clip.sourceStartMs + (atMs - clip.timelineStartMs) * speed));
}

/** Snap to the export's own frame grid, so the picture is one the file really contains. */
function snapToFrame(atMs: number, frameRate: number, durationMs: number): number {
  const frame = Math.min(Math.ceil(durationMs * frameRate / 1_000) - 1, Math.round(atMs * frameRate / 1_000));
  return Math.max(0, frame) * 1_000 / frameRate;
}

/** Above this many video clips each one's decoder is held to `DECODER_THREADS`. One or two clips decode fastest with every core. */
export const MANY_VIDEO_INPUTS = 2, DECODER_THREADS = 2;

export function compileFfmpegTimeline(request: CompileFfmpegTimelineInput): CompiledFfmpegTimeline {
  const input: CompileFfmpegTimelineInput = { ...request, timeline: heardTimeline(shownTimeline(request.timeline)) };
  const durationMs = timelineDurationMs(input.timeline);
  if (durationMs <= 0) {
    throw new FfmpegTimelineError('Timeline has no media to export.');
  }

  const frameAtMs = input.frameAtMs === undefined ? undefined : snapToFrame(input.frameAtMs, input.frameRate, durationMs);
  const reachOf = (clip: PersistedTimelineClip): CrossfadeReach =>
    crossfadeReach(clip, input.timeline.transitions, input.stillAssetIds?.has(clip.assetId) === true);

  const args: string[] = [
    '-hide_banner', '-nostdin', '-n',
    '-protocol_whitelist', 'file,pipe',
    '-progress', 'pipe:1', '-nostats'
  ];
  const filters: string[] = [];
  const videoClips: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  const audioClips: Array<{ readonly track: AudioTimelineTrack; readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  /** Video clips that carry sound of their own; see `audibleAssetIds`. */
  const videoAudioClips: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
  let inputIndex = 0;
  // Inputs are declared in timeline order so -i indexes stay stable and
  // predictable; layer order is decided separately, below.
  const videoLayers: Array<Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }>> = [];
  // FFmpeg opens every input at once, and a decoder keeps a picture for each of its threads. With one thread for every
  // processor core, twenty-two clips of 4K video took 13.7 GB; with two threads each 5.9 GB, in the same time and with the same file.
  const manyVideos = frameAtMs === undefined && input.soundOnly === undefined && input.timeline.tracks.filter(track => track.kind === 'video').reduce((count, track) => count + track.clips.filter(clip => input.stillAssetIds?.has(clip.assetId) !== true).length, 0) > MANY_VIDEO_INPUTS;
  for (const track of input.timeline.tracks) {
    const layer: Array<{ readonly clip: PersistedTimelineClip; readonly inputIndex: number }> = [];
    for (const clip of track.clips) {
      if (frameAtMs !== undefined) {
        const reach = reachOf(clip);
        if (track.kind !== 'video' || !propertyIsEverPositive(clip, 'opacity') || !propertyIsEverPositive(clip, 'scale') ||
          frameAtMs < clip.timelineStartMs - reach.leadMs || frameAtMs >= clipTimelineEndMs(clip) + reach.tailMs) continue;
        args.push(...(input.stillAssetIds?.has(clip.assetId) === true ? [] : ['-ss', seconds(sourceSeekMs(clip, reach, frameAtMs, input.frameRate))]),
          '-i', requireAssetPath(input.assetPaths, clip.assetId));
        layer.push({ clip, inputIndex });
        inputIndex += 1;
        continue;
      }
      const carriesSound = track.kind === 'audio' || (input.audibleAssetIds?.has(clip.assetId) === true && propertyIsEverPositive(clip, 'volume'));
      if (input.soundOnly !== undefined && !carriesSound) continue;
      // The hold has to cover the clip, and the clip cannot run past its source
      // — which for a still is the hold itself — so the two are the same number.
      if (input.stillAssetIds?.has(clip.assetId) === true) {
        // The *source* span, not the timeline length: the frames are trimmed
        // and then retimed, so a still played at 2× still needs the material
        // the trim asks for before `setpts` compresses it.
        args.push('-loop', '1', '-t', seconds(clipSourceSpanMs(clip)));
      } else if (track.kind === 'video') {
        const reach = reachOf(clip), from = openedAtMs(clip, reach);
        if (from > 0) args.push('-ss', seconds(from), '-t', seconds(clip.sourceEndMs + reach.tailFootageMs * clipSpeed(clip) - from + 1_000));
        if (manyVideos) args.push('-threads', String(DECODER_THREADS));
      }
      args.push('-i', requireAssetPath(input.assetPaths, clip.assetId));
      if (track.kind === 'video') {
        if (input.soundOnly === undefined && propertyIsEverPositive(clip, 'opacity') && (clip.effects.panel !== undefined || propertyIsEverPositive(clip, 'scale'))) {
          layer.push({ clip, inputIndex });
        }
        // Sound is placed whatever the picture is doing: a clip faded to nothing
        // still carries its voice, which is how a cutaway works.
        if (carriesSound) {
          videoAudioClips.push({ clip, inputIndex });
        }
      } else {
        audioClips.push({ track, clip, inputIndex });
      }
      inputIndex += 1;
    }
    if (track.kind === 'video') videoLayers.push(layer);
  }

  // tracks[0] is the top row in the timeline, and every NLE treats the higher
  // track as the higher layer. FFmpeg stacks each overlay on top of the last, so
  // the rows are composited bottom-first to put the top row on top. Building the
  // chain in array order — as this did — silently inverts the layers, which is
  // invisible with one video track and wrong with two.
  for (const layer of [...videoLayers].reverse()) {
    videoClips.push(...layer);
  }

  if (input.soundOnly === undefined) filters.push(frameAtMs === undefined
    ? `color=c=black:s=${input.width}x${input.height}:r=${input.frameRate}:d=${seconds(durationMs)}[video-base]`
    : `color=c=black:s=${input.width}x${input.height}:r=${input.frameRate},trim=end_frame=1,setpts=PTS+round(${seconds(frameAtMs)}/TB)[video-base]`);
  let currentVideoLabel = 'video-base';
  videoClips.forEach(({ clip, inputIndex: clipInputIndex }, index) => {
    const clipLabel = `video-clip-${index}`;
    const nextLabel = `video-layer-${index}`;
    const row = clip.effects.panel ? clipPanelRect(clip.effects.panel, input) : null;
    const slide = clip.effects.panel ? panelSlideExprs(clip.effects.panel, input, clip.timelineStartMs, clipDurationMs(clip)) : null;
    // A row owns its placement; camera moves would slide the picture over its neighbours.
    const ownMotion = row ? undefined : buildFfmpegClipMotionExprs(clip, input.width, input.height);
    const move = ownMotion && transitionMoveExprs(clip, input.timeline.transitions, input.width, input.height);
    const motion: FfmpegClipMotionExprs | undefined = !ownMotion || !move ? ownMotion : {
      ...ownMotion,
      ...(move.scaleFactors.length === 0 ? {} : { scaleExpr: [ownMotion.scaleExpr ?? String(clip.effects.scale), ...move.scaleFactors].join('*') }),
      offsetXExpr: [...(ownMotion.offsetXExpr === null ? [] : [ownMotion.offsetXExpr]), ...move.offsetXTerms].join('+') || null,
      offsetYExpr: [...(ownMotion.offsetYExpr === null ? [] : [ownMotion.offsetYExpr]), ...move.offsetYTerms].join('+') || null
    };
    const reach = reachOf(clip);
    filters.push(videoFilter(clip, clipInputIndex, clipLabel, input, input.frameRate, reach, transitionFades(clip, input.timeline.transitions), motion, frameAtMs, move?.blurs, input.assetSizes?.get(clip.assetId), move?.defocus));
    // Timeline end, which at anything but 1× is not the source span.
    const endMs = clipTimelineEndMs(clip) + reach.tailMs;
    const positionX = ffmpegKeyframeExpr(clip, 'positionX') ?? clip.effects.positionX;
    const positionY = ffmpegKeyframeExpr(clip, 'positionY') ?? clip.effects.positionY;
    const x = row ? `${row.x}${slide?.x ? `+${slide.x}` : ''}` : motion?.offsetXExpr
      ? `(main_w-overlay_w)/2+${positionX}+(${motion.offsetXExpr})`
      : `(main_w-overlay_w)/2+${positionX}`;
    const y = row ? `${row.y}${slide?.y ? `+${slide.y}` : ''}` : motion?.offsetYExpr
      ? `(main_h-overlay_h)/2+${positionY}+(${motion.offsetYExpr})`
      : `(main_h-overlay_h)/2+${positionY}`;
    // A slowed clip can run out of frames just before its end, so the last one is held.
    // Letting the layer below through instead showed a single black frame at the cut.
    filters.push(`[${currentVideoLabel}][${clipLabel}]overlay=x='${x}':y='${y}':enable='gte(t,${seconds(clip.timelineStartMs - reach.leadMs)})*lt(t,${seconds(endMs)})':eof_action=${frameAtMs === undefined ? 'repeat' : 'pass'}[${nextLabel}]`);
    currentVideoLabel = nextLabel;
  });
  // Dips to black go over the finished picture, in cut order so two of them
  // cannot fight over the same label.
  const dips = input.soundOnly !== undefined ? [] : input.timeline.transitions.filter((transition) => transition.type === 'dipToBlack');
  dips.forEach((transition, index) => {
    const toClip = findClip(input.timeline, transition.toClipId);
    if (toClip === null) return;
    if (frameAtMs !== undefined && Math.abs(frameAtMs - toClip.timelineStartMs) > transition.durationMs / 2) return;
    const nextLabel = `video-dip-${index}`;
    filters.push(
      ...dipToBlackFilters(transition, toClip.timelineStartMs, input, currentVideoLabel, `dip-source-${index}`, nextLabel)
    );
    currentVideoLabel = nextLabel;
  });
  /*
    Titles last, over everything.

    They are drawn after the clip overlays because a title belongs on top of the
    picture rather than in it — a caption under a cutaway is still a caption.
  */
  const titles = input.soundOnly !== undefined ? [] : (input.timeline.titles ?? []).filter((title) =>
    frameAtMs === undefined || (frameAtMs >= title.timelineStartMs && frameAtMs < title.timelineEndMs));
  if (titles.length > 0) {
    if (!input.titleFontPath && !input.titleFontPaths?.size) {
      throw new FfmpegTimelineError(
        'This timeline has titles, and no font was supplied to draw them with.'
      );
    }
    titles.forEach((title, index) => {
      const next = `title-${index}`;
      const style = resolvedTitleStyle(title);
      const family = style.fontFamily ?? 'sans';
      const font = input.titleFontPaths?.get(`${family}:${style.fontWeight}`)
        ?? (family === 'sans' ? (style.fontWeight === 'bold' ? input.titleBoldFontPath ?? input.titleFontPath : input.titleFontPath) : undefined);
      if (!font) throw new FfmpegTimelineError(`The selected ${family} ${style.fontWeight} title font is unavailable.`);
      const bytes = input.titleFontBytes?.get(`${family}:${style.fontWeight}`);
      const measure = bytes ? createFontTextMeasurer(bytes) : null;
      const layout = layoutCaptionText(title, input, measure ?? ((text, size) => [...text].length * size));
      let lineInput = currentVideoLabel;
      const moving = measure !== null && (style.highlightColor !== undefined || (style.animation ?? 'none') !== 'none');
      const blockBackground = (moving || layout.lines.length > 1) && style.backgroundOpacity > 0;
      if (blockBackground) {
        const position = titleOutputPosition(title, input);
        const width = Math.ceil(layout.blockWidthPx + 2 * style.paddingPx);
        const height = Math.ceil(layout.lines.length * layout.lineHeightPx + 2 * style.paddingPx);
        const background = `${next}-box`;
        filters.push(`[${lineInput}]drawbox=x=(iw-${width})/2+${Math.round(position.x)}:y=(ih-${height})/2+${Math.round(position.y)}:w=${width}:h=${height}:color=${style.backgroundColor}@${Number(style.backgroundOpacity.toFixed(3))}:t=fill:enable='${titleEnableExpression(title)}'[${background}]`);
        lineInput = background;
      }
      if (moving) {
        filters.push(...movingCaptionFilters(title, layout, font, input, measure, lineInput, next));
        currentVideoLabel = next;
        return;
      }
      layout.lines.forEach((line, lineIndex) => {
        const lineOutput = lineIndex === layout.lines.length - 1 ? next : `${next}-line-${lineIndex}`;
        filters.push(titleFilter({ ...title, text: line || ' ', sizePx: layout.fontSizePx, ...(blockBackground ? { style: { ...style, backgroundOpacity: 0 } } : {}) }, font, undefined,
          input, lineInput, lineOutput, (lineIndex - (layout.lines.length - 1) / 2) * layout.lineHeightPx));
        lineInput = lineOutput;
      });
      currentVideoLabel = next;
    });
  }

  const { progressBar } = input.timeline;
  if (progressBar !== undefined && input.soundOnly === undefined) {
    const y = progressBar.edge === 'top' ? 0 : input.height - progressBar.heightPx, color = progressBar.color.replace('#', '0x');
    if (frameAtMs !== undefined) {
      const filled = Math.round(input.width * frameAtMs / durationMs);
      if (filled > 0) filters.push(`[${currentVideoLabel}]drawbox=x=0:y=${y}:w=${filled}:h=${progressBar.heightPx}:color=${color}:t=fill[progress]`);
      if (filled > 0) currentVideoLabel = 'progress';
    } else {
      // A bar as wide as the frame that slides in, since a box cannot grow over time.
      filters.push(`color=c=${color}:s=${input.width}x${progressBar.heightPx}:r=${input.frameRate}:d=${seconds(durationMs)}[progress-bar]`,
        `[${currentVideoLabel}][progress-bar]overlay=x='-W+W*t/${seconds(durationMs)}':y=${y}:eof_action=pass[progress]`);
      currentVideoLabel = 'progress';
    }
  }

  if (frameAtMs !== undefined) {
    filters.push(`[${currentVideoLabel}]scale=w='min(iw,${FRAME_IMAGE_WIDTH_PX})':h=-2,format=yuvj420p[video-out]`);
    args.push('-filter_complex', filters.join(';'), '-map', '[video-out]', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2', '-update', '1', input.outputPath);
    return { args, durationMs, hasSound: false };
  }

  if (input.soundOnly === undefined) filters.push(`[${currentVideoLabel}]format=yuv420p[video-out]`);

  const audioLabels: string[] = [];
  const ducked = new Map<string, { readonly duckDb: number; readonly labels: string[] }>();
  audioClips.forEach(({ track, clip, inputIndex: clipInputIndex }, index) => {
    const label = `audio-clip-${index}`;
    filters.push(audioFilter(track, clip, clipInputIndex, label));
    const duckDb = track.mix.duckDb ?? 0;
    if (duckDb <= 0) { audioLabels.push(`[${label}]`); return; }
    const group = ducked.get(track.id) ?? { duckDb, labels: [] };
    group.labels.push(`[${label}]`);
    ducked.set(track.id, group);
  });
  videoAudioClips.forEach(({ clip, inputIndex: clipInputIndex }, index) => {
    const label = `video-audio-${index}`;
    filters.push(videoAudioFilter(clip, clipInputIndex, label, input.stillAssetIds?.has(clip.assetId) === true ? 0 : openedAtMs(clip, reachOf(clip))));
    audioLabels.push(`[${label}]`);
  });
  const mixed = (labels: readonly string[]): string => `${labels.join('')}amix=inputs=${labels.length}:duration=longest:normalize=0`;
  if (ducked.size > 0 && audioLabels.length > 0) {
    // The compressor stops when either side does and drops what the other still
    // had queued, so which one is read faster would decide where the music ends.
    // Neither side ends here: both are padded, and the result is cut to length.
    // `mix` sets the floor: however hard it squeezes, the untouched share
    // keeps the music from dropping further than asked.
    const groups = [...ducked.values()];
    filters.push(`${mixed(audioLabels.splice(0))},${MIX_FORMAT},apad,asplit=${groups.length + 1}[voice-padded]${groups.map((_, index) => `[voice-key-${index}]`).join('')}`);
    filters.push(`[voice-padded]atrim=end=${seconds(durationMs)}[voice]`);
    if (input.soundOnly === 'ducked') filters.push('[voice]anullsink');
    else audioLabels.push('[voice]');
    groups.forEach(({ duckDb, labels }, index) => {
      const mix = Number((1 - 10 ** (-duckDb / 20)).toFixed(4));
      filters.push(`${mixed(labels)},${MIX_FORMAT},apad[bed-${index}]`,
        `[bed-${index}][voice-key-${index}]sidechaincompress=threshold=0.01:ratio=20:attack=40:release=500:mix=${mix},atrim=end=${seconds(durationMs)}[ducked-${index}]`);
      audioLabels.push(`[ducked-${index}]`);
    });
  } else {
    // Asked for the music alone, any other sound would be an unused output here.
    if (input.soundOnly === 'ducked') filters.push(...audioLabels.splice(0).map((label) => `${label}anullsink`));
    audioLabels.push(...[...ducked.values()].flatMap(({ labels }) => labels));
  }
  if (audioLabels.length > 0) {
    // `loudnorm` works at 192 kHz internally and would leave the file there.
    const loudness = input.timeline.loudnessLufs === undefined ? '' : `,loudnorm=I=${input.timeline.loudnessLufs}:TP=-1.5:LRA=11,aresample=48000`;
    filters.push(`${mixed(audioLabels)}${loudness},asetpts=N/SR/TB[audio-out]`);
  }

  if (input.soundOnly !== undefined) {
    // Floating point, so a mix that would clip is measured as too loud rather than arriving already flattened.
    args.push('-filter_complex', filters.join(';'), '-map', '[audio-out]', '-c:a', 'pcm_f32le', '-ar', '48000', '-t', seconds(durationMs), input.outputPath);
    return { args, durationMs, hasSound: audioLabels.length > 0 };
  }

  args.push('-filter_complex', filters.join(';'), '-map', '[video-out]');
  if (audioLabels.length > 0) {
    args.push('-map', '[audio-out]', '-c:a', 'aac', '-b:a', '192k');
  } else {
    args.push('-an');
  }
  args.push(
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '20',
    '-pix_fmt', 'yuv420p',
    ...ffmpegMetadataPrivacyArgs(input.metadataPrivacyMode ?? DEFAULT_METADATA_PRIVACY_MODE),
    '-movflags', '+faststart',
    '-t', seconds(durationMs),
    input.outputPath
  );
  return { args, durationMs, hasSound: audioLabels.length > 0 };
}
