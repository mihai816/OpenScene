import type { ReelTokens } from './reelTokens';
import { isClipSound, isReelStyle, REEL_SOUNDS, reelTemplate, type ClipSound, type ReelSoundId, type ReelStyle, type ReelTemplateId } from './reelTemplates';
import { isReelFraming, type ReelFraming } from './reelFraming';
import { isReelApproach, type ReelApproachId } from './reelApproaches';
import { REEL_FEEL_GOOD, type ReelVoice } from './reelVoice';
import { hasAllowedKeys, isPlainRecord } from '../../../shared/timelineValidationPrimitives';
import { VISUAL_EFFECT_PRESETS } from '../../../shared/visualEffectPresets';

export type TemplateReelInput = {
  readonly projectId: string;
  /** One of the templates, REEL_DRAFT or REEL_FEEL_GOOD to look at everything and choose one, or REEL_DIRECTED for no template at all. */
  readonly templateId: string;
  /** What the user asked for in their own words. */
  readonly wish?: string | undefined;
  /** Omit to use every video in the project. */
  readonly assetIds?: readonly string[] | undefined;
  readonly hook?: string | undefined;
  readonly ending?: string | undefined;
  /** What was lifted, such as "+20 kg". Only the person who was there knows it, and it makes the count mean something. */
  readonly weight?: string | undefined;
  /** A built-in beat, `none`, or leave out for the one that suits the template. */
  readonly sound?: ReelSoundId | 'none' | undefined;
  /** An imported song. Its own tempo sets the cuts. */
  readonly musicAssetId?: string | undefined;
  readonly look?: string | undefined;
  /** How a wide video sits in the upright frame. Left out, the picture is cut to fill the screen. */
  readonly framing?: ReelFraming | undefined;
  /** A way of cutting, for a format that has several. Left out, calm. */
  readonly style?: ReelStyle | undefined;
  /** For a directed reel: the way to tell it, and its shape. Left out, both are chosen from the clips. */
  readonly approach?: ReelApproachId | undefined;
  readonly shape?: ReelShape | undefined;
  /** How the clips' own sound goes with the music. Left out, as the format does it. */
  readonly clipSound?: ClipSound | undefined;
  /** About how long it should be. Left out, it is as short as its format allows. */
  readonly seconds?: number | undefined;
  /** A song from Instagram. It sets the tempo and is added when the reel is published, so the reel itself stays without music. */
  readonly instagramSongId?: string | undefined;
  /** Set by the app for the feel-good format, never by the page or the chat: the words, the ending and the beat keep that voice. */
  readonly voice?: ReelVoice | undefined;
  /** The templates of the versions that already exist. The next one is made to differ from them in what was left open. */
  readonly made?: readonly (ReelTemplateId | ReelApproachId)[] | undefined;
};
export type ReelTemplateStartInput = Omit<TemplateReelInput, 'made' | 'voice'> & { readonly modelId?: string; readonly ollamaBaseUrl?: string; /** How many to make, to choose from. One when left out. */ readonly versions?: number };
export type ReelWords = { /** The clip that the first opening line is about. */ readonly about?: string; readonly hooks: readonly string[]; readonly caption: string; readonly hashtags: readonly string[] };
export type ReelTemplateJob = {
  readonly id: string; readonly projectId: string; readonly state: 'running' | 'done' | 'failed' | 'cancelled';
  readonly stage: ReelTemplateStage; readonly percent?: number; readonly error?: string;
  /** Which of several versions is being made now. */
  readonly making?: { readonly version: number; readonly of: number };
  /** Every version that is saved, also while others are still being made or after they were stopped. */
  readonly results: readonly ReelResult[];
  /** Why there are fewer versions than asked for. */
  readonly note?: string;
  /** What the model used so far, for all versions together, also when no reel came of it. */
  readonly tokens?: ReelTokens;
};
export type ReelResult = { readonly projectId: string; readonly name: string; readonly durationMs: number; readonly summary: string; readonly words: ReelWords | null; /** The opening words on screen, on one line. */ readonly opening: string };
export type ReelTemplateStage = 'analyzing-footage' | 'planning' | 'copying-media';

/** A directed reel chooses among the person's songs that are longer than this. */
export const SHORTEST_SONG_MS = 30_000;
export const REEL_TEMPLATE_CLIPS = 20, REEL_VERSIONS = 4;
/** Not a template: the app looks at all the footage and chooses the template, the clips and their order. */
export const REEL_DRAFT = 'auto', REEL_DRAFT_CLIPS = 60;
/** Not a template either: Claude looks at every clip closely, directs the reel shot by shot, watches its draft and improves it. */
export const REEL_DIRECTED = 'directed';
export const REEL_SHAPES = ['wide', 'tall'] as const;
export type ReelShape = (typeof REEL_SHAPES)[number];
/** The formats that choose a template themselves. */
export const isReelDraft = (templateId: string): boolean => templateId === REEL_DRAFT || templateId === REEL_FEEL_GOOD;
/** The lengths that can be asked for, in seconds. */
export const REEL_SECONDS = { min: 10, max: 90, choices: [15, 30, 45, 60, 90] } as const;
export const REEL_TEXT_LIMIT = 80, REEL_WEIGHT_LIMIT = 14, REEL_WISH_LIMIT = 500;

const short = (value: unknown, limit: number): boolean => value === undefined || typeof value === 'string' && value.length <= limit;
export function parseReelTemplateStart(value: unknown): ReelTemplateStartInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['projectId', 'templateId', 'assetIds', 'hook', 'ending', 'weight', 'sound', 'musicAssetId', 'look', 'framing', 'clipSound', 'style', 'wish', 'instagramSongId', 'seconds', 'versions', 'modelId', 'ollamaBaseUrl', 'approach', 'shape'])) return null;
  const { projectId, templateId, assetIds, sound, look } = value;
  if (typeof projectId !== 'string' || !projectId || projectId.length > 128 || typeof templateId !== 'string' || templateId !== REEL_DIRECTED && !isReelDraft(templateId) && !reelTemplate(templateId)) return null;
  if (assetIds !== undefined && (!Array.isArray(assetIds) || assetIds.length < 1 || assetIds.length > (isReelDraft(templateId) || templateId === REEL_DIRECTED ? REEL_DRAFT_CLIPS : REEL_TEMPLATE_CLIPS) || assetIds.some(id => typeof id !== 'string'))) return null;
  if (value.versions !== undefined && !(Number.isInteger(value.versions) && (value.versions as number) >= 1 && (value.versions as number) <= REEL_VERSIONS)) return null;
  if (value.seconds !== undefined && !(Number.isInteger(value.seconds) && (value.seconds as number) >= REEL_SECONDS.min && (value.seconds as number) <= REEL_SECONDS.max)) return null;
  if (sound !== undefined && sound !== 'none' && !REEL_SOUNDS.some(item => item.id === sound)) return null;
  if (value.instagramSongId !== undefined && (typeof value.instagramSongId !== 'string' || !/^\d{1,40}$/u.test(value.instagramSongId))) return null;
  if (look !== undefined && !VISUAL_EFFECT_PRESETS.some(item => item.id === look)) return null;
  if (value.framing !== undefined && !isReelFraming(value.framing)) return null;
  if (value.clipSound !== undefined && !isClipSound(value.clipSound)) return null;
  if (value.style !== undefined && !isReelStyle(value.style)) return null;
  if (value.approach !== undefined && !isReelApproach(value.approach)) return null;
  if (value.shape !== undefined && !(REEL_SHAPES as readonly unknown[]).includes(value.shape)) return null;
  return short(value.hook, REEL_TEXT_LIMIT) && short(value.ending, REEL_TEXT_LIMIT) && short(value.weight, REEL_WEIGHT_LIMIT) && short(value.wish, REEL_WISH_LIMIT) && short(value.musicAssetId, 128) && short(value.modelId, 300) && short(value.ollamaBaseUrl, 500) ? value as ReelTemplateStartInput : null;
}
