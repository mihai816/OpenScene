import { REEL_SOUNDS, reelTemplate, type ReelSoundId } from './reelTemplates';
import { hasAllowedKeys, isPlainRecord } from './timelineValidationPrimitives';
import { VISUAL_EFFECT_PRESETS } from './visualEffectPresets';

export type TemplateReelInput = {
  readonly projectId: string;
  /** One of the templates, or REEL_DRAFT to look at everything and decide. */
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
  /** A song from Instagram. It sets the tempo and is added when the reel is published, so the reel itself stays without music. */
  readonly instagramSongId?: string | undefined;
};
export type ReelTemplateStartInput = TemplateReelInput & { readonly modelId?: string; readonly ollamaBaseUrl?: string };
export type ReelWords = { /** The clip that the first opening line is about. */ readonly about?: string; readonly hooks: readonly string[]; readonly caption: string; readonly hashtags: readonly string[] };
export type ReelTemplateJob = {
  readonly id: string; readonly projectId: string; readonly state: 'running' | 'done' | 'failed' | 'cancelled';
  readonly stage: ReelTemplateStage; readonly percent?: number; readonly error?: string;
  readonly result?: { readonly projectId: string; readonly name: string; readonly durationMs: number; readonly summary: string; readonly words: ReelWords | null };
};
export type ReelTemplateStage = 'analyzing-footage' | 'planning' | 'copying-media';

export const REEL_TEMPLATE_CLIPS = 20;
/** Not a template: the app looks at all the footage and chooses the template, the clips and their order. */
export const REEL_DRAFT = 'auto', REEL_DRAFT_CLIPS = 60;
export const REEL_TEXT_LIMIT = 80, REEL_WEIGHT_LIMIT = 14, REEL_WISH_LIMIT = 500;

const short = (value: unknown, limit: number): boolean => value === undefined || typeof value === 'string' && value.length <= limit;
export function parseReelTemplateStart(value: unknown): ReelTemplateStartInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['projectId', 'templateId', 'assetIds', 'hook', 'ending', 'weight', 'sound', 'musicAssetId', 'look', 'wish', 'instagramSongId', 'modelId', 'ollamaBaseUrl'])) return null;
  const { projectId, templateId, assetIds, sound, look } = value;
  if (typeof projectId !== 'string' || !projectId || projectId.length > 128 || typeof templateId !== 'string' || templateId !== REEL_DRAFT && !reelTemplate(templateId)) return null;
  if (assetIds !== undefined && (!Array.isArray(assetIds) || assetIds.length < 1 || assetIds.length > REEL_TEMPLATE_CLIPS || assetIds.some(id => typeof id !== 'string'))) return null;
  if (sound !== undefined && sound !== 'none' && !REEL_SOUNDS.some(item => item.id === sound)) return null;
  if (value.instagramSongId !== undefined && (typeof value.instagramSongId !== 'string' || !/^\d{1,40}$/u.test(value.instagramSongId))) return null;
  if (look !== undefined && !VISUAL_EFFECT_PRESETS.some(item => item.id === look)) return null;
  return short(value.hook, REEL_TEXT_LIMIT) && short(value.ending, REEL_TEXT_LIMIT) && short(value.weight, REEL_WEIGHT_LIMIT) && short(value.wish, REEL_WISH_LIMIT) && short(value.musicAssetId, 128) && short(value.modelId, 300) && short(value.ollamaBaseUrl, 500) ? value as ReelTemplateStartInput : null;
}
