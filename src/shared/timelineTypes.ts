import type { AiProjectDocument } from './aiProjectDomain';

/**
 * `image` is a still. It has no timeline of its own and is held rather than
 * played; see `timelineStills` for what that means to a renderer. Tracks are
 * still only video and audio — a still is picture and composites with the rest
 * of the picture, so it lives on a video track.
 */
export const MEDIA_KINDS = ['video', 'audio', 'image'] as const;
export const TIMELINE_SCHEMA_VERSION = 3 as const;
export const PROJECT_SCHEMA_VERSION = 4 as const;
export const CLIP_EFFECT_PROPERTIES = ['opacity', 'scale', 'positionX', 'positionY', 'rotation', 'volume'] as const;
export const KEYFRAME_INTERPOLATIONS = ['linear', 'hold', 'easeIn', 'easeOut', 'easeInOut'] as const;
export const TRANSITION_TYPES = ['fade', 'crossfade', 'dipToBlack', 'zoom', 'whip'] as const;
export const CLIP_EFFECT_EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const;
export const CLIP_MOTION_PRESETS = ['none', 'slideLeft', 'slideRight', 'slideUp', 'slideDown', 'zoomIn', 'zoomOut', 'pop'] as const;
export const CLIP_CONTINUOUS_MOTIONS = ['none', 'kenBurnsIn', 'kenBurnsOut', 'panLeft', 'panRight'] as const;

export type EffectEasing = (typeof CLIP_EFFECT_EASINGS)[number];
export type ClipMotionPreset = (typeof CLIP_MOTION_PRESETS)[number];
export type ClipContinuousMotion = (typeof CLIP_CONTINUOUS_MOTIONS)[number];

export const CLIP_FADE_MAX_MS = 30000;
export const CLIP_MOTION_DEFAULT_MS = 600;
export const CLIP_EFFECT_RANGES = {
  opacity: { min: 0, max: 1 },
  // Wide enough to fill a 1920px edge from a 240px one. Sliders stop at
  // CLIP_SCALE_CONTROL_MAX; only fitting a small source goes past it.
  scale: { min: 0, max: 8 },
  positionX: { min: -10_000, max: 10_000 },
  positionY: { min: -10_000, max: 10_000 },
  rotation: { min: 0, max: 360 },
  volume: { min: 0, max: 1 },
  // Slower than a quarter is a slideshow of held frames, and faster than four
  // is a source read faster than it can be decoded on a phone.
  speed: { min: 0.25, max: 4 },
  // Added, so 0 is neutral and the ends are a stop either way.
  brightness: { min: -1, max: 1 },
  // Multiplied, so 1 is neutral. Zero contrast is a flat grey card and zero
  // saturation is black and white, which is a filter rather than a mistake.
  contrast: { min: 0, max: 2 },
  saturation: { min: 0, max: 2 },
  // Strong enough that large letters in a full-frame picture cannot be read any more.
  blur: { min: 0, max: 80 },
  hue: { min: -180, max: 180 },
  definition: { min: 0, max: 1 },
  sharpness: { min: 0, max: 1 },
  deflicker: { min: 0, max: 1 },
  denoise: { min: 0, max: 1 },
  chromaKeyStrength: { min: 0, max: 1 },
  volumeDb: { min: -40, max: 0 },
  fadeInMs: { min: 0, max: CLIP_FADE_MAX_MS },
  fadeOutMs: { min: 0, max: CLIP_FADE_MAX_MS },
  motionInMs: { min: 0, max: CLIP_FADE_MAX_MS },
  motionOutMs: { min: 0, max: CLIP_FADE_MAX_MS }
} as const;

export const AUDIO_TRACK_MIX_RANGES = {
  gainDb: { min: -60, max: 12 },
  pan: { min: -1, max: 1 },
  duckDb: { min: 0, max: 30 }
} as const;

export const LOUDNESS_RANGE = { min: -24, max: -9 } as const;

export type ClipEffects = {
  readonly opacity: number;
  readonly scale: number;
  readonly positionX: number;
  readonly positionY: number;
  readonly rotation: number;
  readonly volume: number;
  /**
   * Playback rate. 2 is twice as fast and half as long on the timeline.
   *
   * Optional, because every project written before speed existed has no such
   * key and must still open unchanged. Absent means 1 everywhere, and
   * `clipSpeed` is the only place that decides that.
   *
   * Unlike every other effect this one changes how much room the clip takes,
   * which is why the timeline length and the source window are now two separate
   * questions rather than the same subtraction.
   */
  readonly speed?: number;
  /** Played timeline milliseconds; absent/zero is neutral. */
  readonly fadeInMs?: number;
  readonly fadeOutMs?: number;
  /** Easing curve shared by fades and motion effects; absent is linear. */
  readonly easing?: EffectEasing;
  /** Entrance/exit and continuous camera motion; absent/'none' is neutral. */
  readonly motionIn?: ClipMotionPreset;
  readonly motionInMs?: number;
  readonly motionOut?: ClipMotionPreset;
  readonly motionOutMs?: number;
  readonly motionPreset?: ClipContinuousMotion;
  /**
   * Colour, as three numbers that mean what every grading control means.
   *
   * `brightness` is added, `contrast` and `saturation` are multiplied, and all
   * three are optional: absent is neutral, so a project written before colour
   * existed opens and saves back byte-identical. Neutral also renders
   * identically on all three renderers, which is what lets one of them not have
   * the feature yet without changing anybody's export.
   */
  readonly brightness?: number;
  readonly contrast?: number;
  readonly saturation?: number;
  readonly hue?: number;
  readonly blur?: number;
  /** Shading around shapes such as muscles, and fine detail such as veins. Absent/0 is neutral. */
  readonly definition?: number;
  readonly sharpness?: number;
  /** Evens out lamps that change brightness and colour from one frame to the next. Seen in the exported file only. */
  readonly deflicker?: number;
  /** Left and right swapped, for footage filmed through a mirror. Absent is the picture as it was filmed. */
  readonly mirrored?: boolean | undefined;
  /** Fills one row of a stacked layout. Absent is the ordinary full-frame picture. */
  readonly panel?: import('./clipPanel').ClipPanel | undefined;
  /** Cuts the picture to a shape. Absent is the whole picture; a panel ignores it. */
  readonly mask?: import('./clipMask').ClipMask | undefined;
  /** How hard to clean steady background noise out of the clip's sound. */
  readonly denoise?: number;
  /** Makes a green or blue screen transparent; absent/'none' is neutral. Strength is how much of it goes. */
  readonly chromaKey?: import('./chromaKey').ChromaKey;
  readonly chromaKeyStrength?: number;
};

export const DEFAULT_CLIP_EFFECTS: ClipEffects = Object.freeze({
  opacity: 1,
  scale: 1,
  positionX: 0,
  positionY: 0,
  rotation: 0,
  volume: 1
  // No `speed`. Absent is 1, and leaving the key off keeps every document
  // written before speed existed byte-identical when it is opened and saved.
});

export type ClipEffectProperty = (typeof CLIP_EFFECT_PROPERTIES)[number];
export type KeyframeInterpolation = (typeof KEYFRAME_INTERPOLATIONS)[number];
export type TransitionType = (typeof TRANSITION_TYPES)[number];

/** Where hand-operated scale controls, and the shorts recipe, stop. */
export const CLIP_SCALE_CONTROL_MAX = 2;

export type ClipKeyframe = {
  readonly timelineTimeMs: number;
  readonly property: ClipEffectProperty;
  readonly value: number;
  readonly interpolation: KeyframeInterpolation;
};

export type TransitionDescriptor = {
  readonly fromClipId: string;
  readonly toClipId: string;
  readonly type: TransitionType;
  readonly durationMs: number;
};

export type AudioTrackMix = {
  readonly gainDb: number;
  readonly pan: number;
  readonly muted: boolean;
  /** How far this track drops while anything on an unducked track is audible. Absent never drops. */
  readonly duckDb?: number;
};

export const DEFAULT_AUDIO_TRACK_MIX: AudioTrackMix = Object.freeze({
  gainDb: 0,
  pan: 0,
  muted: false
});

export type MediaKind = (typeof MEDIA_KINDS)[number];

export type BrowserAssetMetadata = {
  readonly durationMs: number;
  readonly width?: number;
  readonly height?: number;
};

export const RESULT_ASSET_ORIGIN_KINDS = ['recording', 'ai-generation', 'shot-reference'] as const;

/** Path-free identity of a completed app result imported into the project. */
export type ResultAssetOrigin = {
  readonly kind: (typeof RESULT_ASSET_ORIGIN_KINDS)[number];
  readonly resultId: string;
};

export function resultAssetOriginKey(origin: ResultAssetOrigin): string {
  return `${origin.kind}:${origin.resultId}`;
}

export type MediaAsset = {
  readonly id: string;
  readonly displayName: string;
  readonly projectRelativePath: string;
  readonly kind: MediaKind;
  readonly mimeType: string;
  readonly byteLength: number;
  readonly metadata: BrowserAssetMetadata | null;
  /** Absent for user imports and projects written before idempotent result import. */
  readonly resultOrigin?: ResultAssetOrigin;
  /** Parts nobody should see, in the time of the file, in order. The file itself stays whole. See `leftOut.ts`. */
  readonly leftOut?: readonly { readonly startMs: number; readonly endMs: number }[];
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type TimelineClip = {
  readonly id: string;
  readonly assetId: string;
  readonly timelineStartMs: number;
  readonly sourceStartMs: number;
  readonly sourceEndMs: number;
  readonly sourceDurationMs: number;
  readonly effects?: ClipEffects;
  readonly keyframes?: readonly ClipKeyframe[];
};

export type PersistedTimelineClip = TimelineClip & {
  readonly effects: ClipEffects;
  readonly keyframes: readonly ClipKeyframe[];
};

type TimelineTrackBase = {
  readonly id: string;
  readonly name: string;
  readonly clips: readonly PersistedTimelineClip[];
  /** While any track is solo, only solo tracks are heard. Absent is off. */
  readonly solo?: boolean;
};

export type VideoTimelineTrack = TimelineTrackBase & {
  readonly kind: 'video';
  /** Silences the sound of its clips and keeps their picture. Absent is heard. */
  readonly muted?: boolean;
  /** Takes its clips out of the picture and keeps their sound. Absent is shown. */
  readonly hidden?: boolean;
};

export type AudioTimelineTrack = TimelineTrackBase & {
  readonly kind: 'audio';
  readonly mix: AudioTrackMix;
};

export type TimelineTrack = VideoTimelineTrack | AudioTimelineTrack;

/**
 * Words on the picture.
 *
 * A title is not an asset — there is no file to import — so it does not fit the
 * clip model, which is a range of a source. It belongs to the document: what it
 * says, when it says it, and where.
 *
 * The geometry is in output-frame pixels rather than fractions, matching
 * `ClipEffects.positionX/Y`, so a title placed against a 1920-wide render means
 * the same distance to every renderer. `positionX/Y` are offsets from the centre
 * of the frame, which is where a title sits when nobody has moved it.
 */
export type TimelineTitle = {
  readonly id: string;
  readonly text: string;
  readonly timelineStartMs: number;
  readonly timelineEndMs: number;
  /** Cap height in output-frame pixels. */
  readonly sizePx: number;
  /** `#rrggbb`. Validators refuse anything else, because every renderer parses it differently. */
  readonly color: string;
  readonly positionX: number;
  readonly positionY: number;
  /** When each word is said, from the caption's own start. Absent on captions nobody timed. */
  readonly words?: readonly CaptionWord[];
  /** Absent means the legacy unboxed regular style, keeping older projects readable. */
  readonly style?: TimelineTitleStyle;
};

export type CaptionWord = { readonly text: string; readonly startMs: number; readonly endMs: number };

export type TimelineTitleStyle = {
  /** Lights the word being said. */
  readonly highlightColor?: string;
  /** How the words arrive. */
  readonly animation?: import('./captionStyle').CaptionAnimation;
  readonly fontFamily?: import('./titleTypography').TitleFontFamily;
  readonly shadow?: import('./titleTypography').TitleShadow;
  readonly fontWeight: 'regular' | 'bold';
  readonly outlineColor: string;
  readonly outlineWidthPx: number;
  readonly backgroundColor: string;
  readonly backgroundOpacity: number;
  readonly paddingPx: number;
  /** `free` uses only positionX/Y; the other values add an aspect-aware title-safe anchor. */
  readonly placement: 'free' | 'top' | 'center' | 'lower' | 'bottom';
};

export const DEFAULT_TITLE: Omit<TimelineTitle, 'id' | 'timelineStartMs' | 'timelineEndMs'> = {
  text: 'Title',
  sizePx: 72,
  color: '#ffffff',
  positionX: 0,
  positionY: 0
};

export type TimelineDocument = {
  readonly schemaVersion: typeof TIMELINE_SCHEMA_VERSION;
  readonly tracks: readonly TimelineTrack[];
  readonly transitions: readonly TransitionDescriptor[];
  /**
   * Optional, because every project written before titles existed has none and
   * must still open. Absent and empty mean the same thing.
   */
  readonly titles?: readonly TimelineTitle[];
  /** Takes every title and caption out of the picture. Absent is shown. */
  readonly titlesHidden?: boolean;
  readonly canvas?: import('./videoCanvasGraph').VideoCanvasGraph;
  /** Overall loudness the export is brought to, in LUFS. Absent leaves levels as mixed. */
  readonly loudnessLufs?: number;
  /** A line along one edge that fills as the video plays. Absent draws none. */
  readonly progressBar?: import('./progressBar').ProgressBar;
  /**
   * The frame this cut is made for, in pixels. Absent means the leading clip's
   * own frame, which is what every project written before this key meant.
   *
   * Pixels rather than a shape name, because clips are scaled against it: a
   * frame that followed whichever clip came first would undo every fit when the
   * clips were reordered.
   */
  readonly output?: import('./outputFrame').OutputFrame;
};

export type ProjectEditVersion = {
  readonly kind?: 'shorts';
  readonly shotNotes?: import('./productionAssets').ShotNotes;
  readonly autoClipRunId?: string;
  /** User-chosen folder name shared by a batch of edits in the same project. */
  readonly group?: string;
  /** The approved plan this draft came from, so repeating an approval never makes a second one. */
  readonly reelPlanId?: string;
  readonly rootProjectId: string;
  readonly parentProjectId?: string;
  readonly number: number;
};

export type LocalProjectSnapshot = {
  readonly brandStyle?: string;
  readonly editVersion?: ProjectEditVersion;
  readonly projectType?: import('./projectTypes').ProjectType;
  readonly schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly assets: readonly MediaAsset[];
  readonly timeline: TimelineDocument;
  /** Script, storyboard and generation lineage stored beside the authoritative timeline. */
  readonly ai: AiProjectDocument;
};

/** Folder-picker backed results: the user can cancel the native dialog. */
export type CreateProjectResult =
  | { readonly cancelled: true }
  | { readonly cancelled: false; readonly project: LocalProjectSnapshot };

export type OpenProjectFolderResult =
  | { readonly cancelled: true }
  | { readonly cancelled: false; readonly created: boolean; readonly project: LocalProjectSnapshot };

export type LocalProjectSummary = {
  readonly editVersion?: ProjectEditVersion;
  readonly projectType?: import('./projectTypes').ProjectType;
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Where the project lives: the private internal store or a user-chosen real folder. */
  readonly storage?: 'internal' | 'external';
  /** Folder name (never the full path) for externally stored projects. */
  readonly folderName?: string;
  readonly durationMs?: number;
  readonly clipCount?: number;
  /** The user wants to keep this edit in reach. */
  readonly starred?: true;
  /** When the last finished video of it was made. */
  readonly exportedAt?: string;
};

export type StarEditInput = { readonly projectId: string; readonly starred: boolean };

export type PlaceClipInput = {
  readonly trackId: string;
  readonly clip: TimelineClip;
};

export type MoveClipInput = {
  readonly clipId: string;
  readonly targetTrackId: string;
  readonly timelineStartMs: number;
};

export type TrimClipLeftInput = {
  readonly clipId: string;
  readonly timelineStartMs: number;
};

export type TrimClipRightInput = {
  readonly clipId: string;
  readonly timelineEndMs: number;
};

export type SplitClipInput = {
  readonly clipId: string;
  readonly atMs: number;
  readonly rightClipId: string;
};

export type UpdateClipEffectsInput = {
  readonly clipId: string;
  readonly effects: Partial<ClipEffects>;
};

export type AddClipKeyframeInput = {
  readonly clipId: string;
  readonly keyframe: ClipKeyframe;
};

export type RemoveClipKeyframeInput = {
  readonly clipId: string;
  readonly property: ClipEffectProperty;
  readonly timelineTimeMs: number;
};

export type UpdateClipKeyframeInput = RemoveClipKeyframeInput & {
  readonly keyframe: ClipKeyframe;
};

export type RemoveTransitionInput = {
  readonly fromClipId: string;
  readonly toClipId: string;
};

export type UpdateAudioTrackMixInput = {
  readonly trackId: string;
  readonly mix: Partial<AudioTrackMix>;
};

export type AddTrackInput = {
  readonly id: string;
  readonly name: string;
  readonly kind: MediaKind;
};

export type CreateProjectInput = {
  readonly projectType?: import('./projectTypes').ProjectType;
  readonly name: string;
  /** Keep the project with the app's own files instead of asking for a folder. */
  readonly inAppStorage?: true;
};

export type ListProjectsInput = Readonly<Record<string, never>>;

type ProjectRequestInput = {
  readonly projectId: string;
};

export type OpenProjectInput = ProjectRequestInput;
export type DeleteProjectInput = ProjectRequestInput;

export type DeleteProjectEditsInput = {
  readonly rootProjectId: string;
  readonly projectIds: readonly string[];
};

/** Edits that could not be removed stay listed in `failedIds`. */
export type DeleteProjectEditsResult = {
  readonly deletedIds: readonly string[];
  readonly failedIds: readonly string[];
};

/** Puts `projectIds` in the group `name`; members of `previousName` left out are ungrouped. */
export type GroupProjectEditsInput = {
  readonly rootProjectId: string;
  readonly name: string;
  readonly projectIds: readonly string[];
  readonly previousName?: string;
};

export type ImportProjectAssetsInput = ProjectRequestInput & {
  readonly acceptedKinds?: readonly MediaKind[];
};

export type ImportRecordingResultAssetInput = ProjectRequestInput & {
  readonly sessionId: string;
};

export type ImportTtsResultAssetInput = ProjectRequestInput & {
  readonly jobId: string;
};

export type ImportMediaInput = ProjectRequestInput & {
  readonly displayName: string;
  readonly projectRelativePath: string;
  readonly kind: MediaKind;
  readonly mimeType: string;
  readonly byteLength: number;
};

export type UpdateAssetMetadataInput = ProjectRequestInput & {
  readonly assetId: string;
  readonly durationMs: number;
  readonly width?: number;
  readonly height?: number;
};

export type SaveTimelineInput = ProjectRequestInput & {
  readonly timeline: TimelineDocument;
};

export type GetAssetPlaybackUrlInput = ProjectRequestInput & {
  readonly assetId: string;
};

/** Extracts the first native audio stream from a project video asset. */
export type DetachVideoAudioInput = ProjectRequestInput & {
  readonly assetId: string;
};

export type DetachVideoAudioResult = {
  readonly asset: MediaAsset;
};

export type ImportProjectAssetsResult = {
  readonly assets: readonly MediaAsset[];
};
