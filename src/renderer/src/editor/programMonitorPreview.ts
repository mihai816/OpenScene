import { afterLeftOut, playedMsAt } from '../../../shared/leftOut';
import type { TimelineRange } from '../../../shared/retainTimelineRanges';
import { heardTimeline } from '../../../shared/trackSound';
import { shownTimeline, trackIsHidden } from '../../../shared/trackVisibility';
import { clipFadeFactor } from '../../../shared/clipFades';
import { keyframedValue } from '../../../shared/clipKeyframes';
import { evaluateClipMotion } from '../../../shared/clipMotion';
import { clipSpeed } from '../../../shared/timelineClipGeometry';
import { clipDurationMs, clipTimelineEndMs } from '../../../shared/timelineLogic';
import { isClipActiveAt, sourceTimeForClip } from '../../../shared/timelinePlayback';
import { panelSlideAt } from '../../../shared/clipPanel';
import { crossfadeForClip, dipToBlackOpacityAt, transitionAlphaForClip, transitionMoveForClip } from '../../../shared/timelineTransitionLogic';
import { CLIP_EFFECT_PROPERTIES, DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS } from '../../../shared/timelineTypes';
import type {
  AudioTrackMix,
  ClipEffectProperty,
  ClipEffects,
  MediaAsset,
  PersistedTimelineClip,
  TimelineDocument,
  TimelineTrack,
  TransitionDescriptor
} from '../../../shared/timelineTypes';

type ProgramMonitorPreviewInput = {
  readonly assets: readonly MediaAsset[];
  readonly frameHeight?: number | undefined;
  readonly frameWidth?: number | undefined;
  readonly playheadMs: number;
  readonly timeline: TimelineDocument;
};

export type ProgramMonitorVisualLayer = {
  readonly asset: MediaAsset | null;
  readonly clip: PersistedTimelineClip;
  readonly effects: ClipEffects;
  readonly sourceTimeMs: number;
  readonly trackId: string;
};

export type ProgramMonitorDissolveLayer = ProgramMonitorVisualLayer & {
  readonly speed: number;
  /** The footage has run out, or the crossfade has not started, so one frame is held. */
  readonly held: boolean;
};

/** Two pictures to mix, `to` over `from`. `before` and `after` are for loading and handing over. */
export type ProgramMonitorDissolve = {
  readonly from: ProgramMonitorDissolveLayer;
  readonly to: ProgramMonitorDissolveLayer;
  readonly phase: 'before' | 'during' | 'after';
};

export type ProgramMonitorAudioLayer = {
  readonly asset: MediaAsset | null;
  readonly clip: PersistedTimelineClip;
  readonly leftGain: number;
  readonly mediaVolume: number;
  readonly rightGain: number;
  readonly sourceTimeMs: number;
  readonly trackId: string;
};

export type ProgramMonitorPreview = {
  readonly audioLayers: readonly ProgramMonitorAudioLayer[];
  readonly blackOpacity: number;
  readonly dissolve: ProgramMonitorDissolve | null;
  readonly meterLeft: number;
  readonly meterRight: number;
  readonly primaryVisualLayer: ProgramMonitorVisualLayer | null;
  /** Clips on lower video tracks at the same moment, top layer first: what an overlay or a panel row leaves in view, and heard either way. */
  readonly otherVisualLayers: readonly ProgramMonitorVisualLayer[];
};


const NO_PREVIEW: ProgramMonitorPreview = Object.freeze({
  audioLayers: [],
  blackOpacity: 0,
  dissolve: null,
  meterLeft: 0,
  meterRight: 0,
  primaryVisualLayer: null,
  otherVisualLayers: []
});

function assertNever(value: never): never {
  throw new Error(`Unhandled program monitor preview variant: ${String(value)}`);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function effectsWithProperty(effects: ClipEffects, property: ClipEffectProperty, value: number): ClipEffects {
  return { ...effects, [property]: value };
}

export function evaluateClipEffects(
  clip: PersistedTimelineClip,
  playheadMs: number,
  frameWidth?: number,
  frameHeight?: number
): ClipEffects {
  let effects = { ...(clip.effects ?? DEFAULT_CLIP_EFFECTS) };
  for (const property of CLIP_EFFECT_PROPERTIES) {
    effects = effectsWithProperty(effects, property, keyframedValue(clip, property, playheadMs));
  }
  const fade = clipFadeFactor(clip, playheadMs);
  // A panel row owns its placement, and the export skips camera moves for it too.
  const { motionIn: _in, motionOut: _out, motionPreset: _preset, ...still } = effects;
  const motion = evaluateClipMotion(playheadMs - clip.timelineStartMs, clipDurationMs(clip), effects.panel ? still : effects, frameWidth, frameHeight);
  // The place of a panel is its own, so what is left of its position is how far it still has to slide.
  if (effects.panel) {
    const slide = panelSlideAt(effects.panel, { width: frameWidth ?? 1920, height: frameHeight ?? 1080 }, playheadMs - clip.timelineStartMs, clipDurationMs(clip));
    effects = { ...effects, positionX: slide.x, positionY: slide.y };
  }
  const isNeutral =
    fade === 1 &&
    motion.scaleMultiplier === 1 &&
    motion.offsetX === 0 &&
    motion.offsetY === 0 &&
    motion.opacityMultiplier === 1;
  return isNeutral
    ? effects
    : {
        ...effects,
        opacity: effects.opacity * fade * motion.opacityMultiplier,
        volume: effects.volume * fade,
        scale: effects.scale * motion.scaleMultiplier,
        positionX: effects.positionX + motion.offsetX,
        positionY: effects.positionY + motion.offsetY
      };
}

function activeClipFromTrack(track: TimelineTrack, playheadMs: number): PersistedTimelineClip | null {
  return track.clips.find((clip) => isClipActiveAt(clip, playheadMs)) ?? null;
}

function findClipById(timeline: TimelineDocument, clipId: string): PersistedTimelineClip | null {
  for (const track of timeline.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip !== undefined) return clip;
  }
  return null;
}


function applyTransitionToEffects(
  effects: ClipEffects,
  timeline: TimelineDocument,
  activeClipId: string,
  playheadMs: number,
  frameWidth = 1920
): ClipEffects {
  // The rule itself lives in shared, because the phone preview and the FFmpeg
  // graph have to produce the same picture as this does. What used to be here
  // was the only implementation there was, which is how transitions came to be
  // visible in the editor and absent from every export.
  const alpha = transitionAlphaForClip(timeline, activeClipId, playheadMs);
  if (effects.panel) return alpha === 1 ? effects : { ...effects, opacity: effects.opacity * alpha };
  const move = transitionMoveForClip(timeline, activeClipId, playheadMs, frameWidth);
  if (alpha === 1 && move.scaleMultiplier === 1) return effects;
  return {
    ...effects,
    opacity: effects.opacity * alpha,
    scale: effects.scale * move.scaleMultiplier,
    positionX: effects.positionX + move.offsetX,
    ...(move.blurPx === 0 ? {} : { blur: Math.hypot(effects.blur ?? 0, move.blurPx) })
  };
}



/** How early both pictures of a crossfade are loaded, and how long they may stand in for the next clip. */
const DISSOLVE_MARGIN_MS = 1_500;
/** Seeking to the very end of a file can land past its last frame. */
const LAST_FRAME_MS = 40;

function dissolveAt(input: ProgramMonitorPreviewInput, track: TimelineTrack, activeClip: PersistedTimelineClip, assetById: ReadonlyMap<string, MediaAsset>): ProgramMonitorDissolve | null {
  const { playheadMs } = input;
  const moment = crossfadeForClip(input.timeline, activeClip.id, playheadMs, DISSOLVE_MARGIN_MS);
  if (moment === null) return null;
  const layerFor = (clipId: string, alpha: number, offset: { readonly x: number; readonly y: number }): ProgramMonitorDissolveLayer | null => {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip === undefined) return null;
    const asset = assetById.get(clip.assetId) ?? null;
    const speed = clipSpeed(clip);
    // Outside its own edges a clip keeps the look it had there and shows the
    // footage trimmed off it, or its first or last frame once that runs out.
    const lookMs = clamp(playheadMs, clip.timelineStartMs, clipTimelineEndMs(clip));
    const effects = evaluateClipEffects(clip, lookMs, input.frameWidth ?? asset?.metadata?.width, input.frameHeight ?? asset?.metadata?.height);
    const wantedMs = clip.sourceStartMs + (clamp(playheadMs, moment.startMs, moment.endMs) - clip.timelineStartMs) * speed;
    const sourceTimeMs = clamp(wantedMs, 0, Math.max(0, clip.sourceDurationMs - LAST_FRAME_MS));
    const width = input.frameWidth ?? 1920, height = input.frameHeight ?? 1080, blur = Math.hypot(effects.blur ?? 0, moment.blur * width);
    return { asset, clip, effects: { ...effects, opacity: effects.opacity * alpha, positionX: effects.positionX + offset.x * width, positionY: effects.positionY + offset.y * height, ...(blur > 0 ? { blur } : {}) }, sourceTimeMs, speed, trackId: track.id,
      held: sourceTimeMs !== wantedMs || playheadMs < moment.startMs || playheadMs > moment.endMs };
  };
  const from = layerFor(moment.fromClipId, moment.fromAlpha, moment.fromOffset), to = layerFor(moment.toClipId, moment.toAlpha, moment.toOffset);
  if (from === null || to === null) return null;
  return { from, to, phase: playheadMs < moment.startMs ? 'before' : playheadMs > moment.endMs ? 'after' : 'during' };
}

function gainFromDb(db: number): number {
  return 10 ** (db / 20);
}

function audioPanGains(volume: number, mix: AudioTrackMix): Pick<ProgramMonitorAudioLayer, 'leftGain' | 'mediaVolume' | 'rightGain'> {
  if (mix.muted) return { leftGain: 0, mediaVolume: 0, rightGain: 0 };
  const mediaVolume = clamp(volume * gainFromDb(mix.gainDb), 0, 1);
  return {
    leftGain: mediaVolume * (mix.pan <= 0 ? 1 : 1 - mix.pan),
    mediaVolume,
    rightGain: mediaVolume * (mix.pan >= 0 ? 1 : 1 + mix.pan)
  };
}

export function buildProgramMonitorPreview(request: ProgramMonitorPreviewInput): ProgramMonitorPreview {
  const input: ProgramMonitorPreviewInput = { ...request, timeline: heardTimeline(shownTimeline(request.timeline)) };
  const hiddenTrackIds = new Set(request.timeline.tracks.filter(trackIsHidden).map((track) => track.id));
  const assetById = new Map(input.assets.map((asset) => [asset.id, asset]));
  let primaryVisualLayer: ProgramMonitorVisualLayer | null = null;
  const otherVisualLayers: ProgramMonitorVisualLayer[] = [];
  const hiddenLayers: ProgramMonitorVisualLayer[] = [];
  let dissolve: ProgramMonitorDissolve | null = null;
  const audioLayers: ProgramMonitorAudioLayer[] = [];

  for (const track of input.timeline.tracks) {
    const activeClip = activeClipFromTrack(track, input.playheadMs);
    if (activeClip === null) continue;
    const activeAsset = assetById.get(activeClip.assetId) ?? null;
    const frameWidth =
      input.frameWidth !== undefined && input.frameWidth > 0
        ? input.frameWidth
        : activeAsset?.metadata?.width !== undefined && activeAsset.metadata.width > 0
          ? activeAsset.metadata.width
          : undefined;
    const frameHeight =
      input.frameHeight !== undefined && input.frameHeight > 0
        ? input.frameHeight
        : activeAsset?.metadata?.height !== undefined && activeAsset.metadata.height > 0
          ? activeAsset.metadata.height
          : undefined;
    const effects = evaluateClipEffects(activeClip, input.playheadMs, frameWidth, frameHeight);
    const sourceTimeMs = sourceTimeForClip(activeClip, input.playheadMs);

    switch (track.kind) {
      case 'video': {
        const layer: ProgramMonitorVisualLayer = {
          asset: activeAsset,
          clip: activeClip,
          effects: applyTransitionToEffects(effects, input.timeline, activeClip.id, input.playheadMs, frameWidth),
          sourceTimeMs,
          trackId: track.id
        };
        // Still played for its sound, and never in front of a picture that can be seen.
        if (hiddenTrackIds.has(track.id)) hiddenLayers.push(layer);
        else if (primaryVisualLayer === null) {
          primaryVisualLayer = layer;
          // Rows are drawn separately, so a crossfade inside one previews as its cut. The export dissolves it.
          dissolve = activeClip.effects.panel ? null : dissolveAt(input, track, activeClip, assetById);
        }
        else otherVisualLayers.push(layer);
        break;
      }
      case 'audio': {
        const gains = audioPanGains(effects.volume, track.mix ?? DEFAULT_AUDIO_TRACK_MIX);
        audioLayers.push({
          asset: assetById.get(activeClip.assetId) ?? null,
          clip: activeClip,
          leftGain: gains.leftGain,
          mediaVolume: gains.mediaVolume,
          rightGain: gains.rightGain,
          sourceTimeMs,
          trackId: track.id
        });
        break;
      }
      default:
        assertNever(track);
    }
  }

  primaryVisualLayer ??= hiddenLayers.shift() ?? null;
  otherVisualLayers.push(...hiddenLayers);

  if (primaryVisualLayer === null && audioLayers.length === 0) return NO_PREVIEW;
  return {
    audioLayers,
    blackOpacity: dipToBlackOpacityAt(input.timeline, input.playheadMs),
    dissolve,
    meterLeft: clamp(audioLayers.reduce((total, layer) => total + layer.leftGain, 0), 0, 1),
    meterRight: clamp(audioLayers.reduce((total, layer) => total + layer.rightGain, 0), 0, 1),
    primaryVisualLayer,
    otherVisualLayers
  };
}

/** How early the next clip is loaded. A large video needs most of this to have its first picture ready. */
const NEXT_CLIP_LEAD_MS = 1_500;
/** Clip edges are whole milliseconds, so pieces of one recording can miss each other by one. */
const CONTINUOUS_MS = 2;

/**
 * Names the player a clip is shown with.
 *
 * Pieces of one recording that follow on from each other share it, so a split
 * without a cut plays straight through. Every other clip gets its own, which
 * lets the next one load while this one is still playing.
 */
export function programMonitorPlayerKey(timeline: TimelineDocument, layer: Pick<ProgramMonitorVisualLayer, 'clip' | 'trackId'>): string {
  const clips = timeline.tracks.find((track) => track.id === layer.trackId)?.clips ?? [];
  let first = layer.clip;
  for (let steps = 0; steps < clips.length; steps += 1) {
    const previous = clips.find((clip) => clip.id !== first.id && clip.assetId === first.assetId && clip.timelineStartMs < first.timelineStartMs &&
      Math.abs(clipTimelineEndMs(clip) - first.timelineStartMs) <= CONTINUOUS_MS && Math.abs(clip.sourceEndMs - first.sourceStartMs) <= CONTINUOUS_MS);
    if (previous === undefined) break;
    first = previous;
  }
  return JSON.stringify([layer.trackId, first.id, first.assetId]);
}

/** The pictures the next clip start brings, soon enough to load them, or null when none is near. */
export function upcomingProgramMonitorPreview(input: ProgramMonitorPreviewInput, gone: readonly TimelineRange[] = []): ProgramMonitorPreview | null {
  let nextMs = Number.POSITIVE_INFINITY;
  for (const track of input.timeline.tracks) {
    if (track.kind !== 'video') continue;
    for (const clip of track.clips) if (clip.timelineStartMs > input.playheadMs) nextMs = Math.min(nextMs, clip.timelineStartMs);
  }
  if (nextMs === Number.POSITIVE_INFINITY) return null;
  // Where playing lands when the start of that clip was left out.
  nextMs = afterLeftOut(gone, nextMs);
  return playedMsAt(gone, nextMs) - playedMsAt(gone, input.playheadMs) > NEXT_CLIP_LEAD_MS ? null : buildProgramMonitorPreview({ ...input, playheadMs: nextMs });
}
