import { hasAllowedKeys, isPlainRecord } from '../../../shared/timelineValidationPrimitives';
import type { ShortsStartInput } from './shortsTypes';
import { CUE_CLIP_LIMITS } from '../../../shared/visualCue';
export const isShortsId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(value);
export function parseShortsStart(value: unknown): ShortsStartInput | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, ['projectId', 'assetId', 'modelId', 'openAiAuthMode', 'ollamaBaseUrl', 'reasoningEffort', 'requestedCount', 'minDurationMs', 'maxDurationMs', 'outputMode', 'sourceMode', 'referenceNotes', 'referenceAssetId', 'musicAssetId', 'visualCue', 'wholePicture']) ||
    (value.referenceAssetId !== undefined && !isShortsId(value.referenceAssetId)) ||
    (value.musicAssetId !== undefined && (!isShortsId(value.musicAssetId) || value.outputMode !== 'edit-tabs')) ||
    (value.referenceNotes !== undefined && (typeof value.referenceNotes !== 'string' || value.referenceNotes.length > 4000)) ||
    (value.visualCue !== undefined && (typeof value.visualCue !== 'string' || !value.visualCue.trim() || value.visualCue.length > CUE_CLIP_LIMITS.maxCueLength)) ||
    (value.wholePicture !== undefined && value.wholePicture !== true) ||
    (value.sourceMode !== undefined && (value.sourceMode !== 'timeline' || value.outputMode !== 'edit-tabs')) ||
    (value.outputMode !== undefined && value.outputMode !== 'edit-tabs') ||
    !isShortsId(value.projectId) || !isShortsId(value.assetId) || typeof value.modelId !== 'string' || !value.modelId.trim() || value.modelId.length > 200 ||
    (value.openAiAuthMode !== undefined && value.openAiAuthMode !== 'api-key' && value.openAiAuthMode !== 'chatgpt') ||
    (value.ollamaBaseUrl !== undefined && (typeof value.ollamaBaseUrl !== 'string' || value.ollamaBaseUrl.length > 2000)) ||
    (value.reasoningEffort !== undefined && (typeof value.reasoningEffort !== 'string' || value.reasoningEffort.length > 50))) return null;
  for (const key of ['requestedCount', 'minDurationMs', 'maxDurationMs'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'number' || !Number.isSafeInteger(value[key]) || value[key] <= 0)) return null;
  }
  const cued = value.visualCue !== undefined, min = value.minDurationMs as number | undefined, max = value.maxDurationMs as number | undefined;
  if ((value.requestedCount as number | undefined ?? 1) > (cued ? CUE_CLIP_LIMITS.maxCount : 5)) return null;
  // A set of an exercise can be short, so a cue has no fixed default length to clash with.
  if (cued ? min !== undefined && max !== undefined && min > max : (min ?? 15000) > (max ?? 60000)) return null;
  return value as unknown as ShortsStartInput;
}
export function parseShortsAction(value: unknown, idsKey?: 'candidateIds' | 'resultProjectIds'): { jobId: string; ids: readonly string[] } | null {
  if (!isPlainRecord(value) || !hasAllowedKeys(value, idsKey === undefined ? ['jobId'] : ['jobId', idsKey]) || !isShortsId(value.jobId)) return null;
  const ids = idsKey === undefined ? [] : value[idsKey];
  if (!Array.isArray(ids) || (idsKey !== undefined && (ids.length < 1 || ids.length > CUE_CLIP_LIMITS.maxCount)) || !ids.every(isShortsId) || new Set(ids).size !== ids.length) return null;
  return { jobId: value.jobId, ids };
}
