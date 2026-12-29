import { planAutoClipEdit } from '../../../shared/autoClipPlan';
import { fitClipToFrame } from '../../../shared/clipFraming';
import { applyEditorOperations } from '../../../shared/editorOperations';
import { createInitialTimeline, INITIAL_AUDIO_TRACK_ID } from '../../../shared/timelineLogic';
import { applyTranscriptionCues } from '../../../shared/transcription';
import { CLIP_SCALE_CONTROL_MAX, type MediaAsset, type TimelineDocument } from '../../../shared/timelineTypes';
import type { ShortsRecipe } from './shortsTypes';

/** How far a song steps back while somebody speaks. */
const UNDER_SPEECH_DB = 14;

/** Build a fresh editable timeline; never accepts the source project's timeline. */
export function buildShortsTimeline(asset: MediaAsset, recipe: ShortsRecipe, song?: MediaAsset): TimelineDocument {
  const { startMs, endMs } = recipe.candidate;
  const { width, height } = recipe.sourceDimensions;
  if (asset.kind !== 'video' || !Number.isSafeInteger(recipe.sourceDurationMs) || recipe.sourceDurationMs <= 0 ||
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
    !Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs <= startMs || endMs > recipe.sourceDurationMs ||
    recipe.evidenceSnapshot.some(cue => !Number.isSafeInteger(cue.startMs) || !Number.isSafeInteger(cue.endMs) || cue.startMs < 0 || cue.endMs <= cue.startMs || cue.endMs > recipe.sourceDurationMs)) {
    throw new Error('Invalid source range or caption evidence.');
  }
  const timeline = createInitialTimeline();
  const plan = planAutoClipEdit(timeline, [asset], {
    assetId: asset.id, prefix: 'shorts', segments: [{ start_time: startMs / 1000, end_time: endMs / 1000 }]
  });
  if (!plan.success) throw new Error(plan.error);
  // The existing compiler scales source pixels, then centers them on the output.
  // Keep its persisted effect rule and 2x editor limit; never silently crop a wide source.
  const scale = Math.min(recipe.output.width / width, recipe.output.height / height, CLIP_SCALE_CONTROL_MAX);
  // Filling is chosen only when the crop keeps the subject. A source too small to fill the frame is shown whole.
  const fill = recipe.output.fit === 'cover' ? fitClipToFrame({ ...asset, metadata: { durationMs: recipe.sourceDurationMs, width, height } }, recipe.output, 'cover', recipe.candidate.focus) : null;
  const effects = fill?.success ? fill.effects : { scale };
  const cues = recipe.evidenceSnapshot.filter(cue => cue.startMs < endMs && cue.endMs > startMs);
  if (song && (song.kind !== 'audio' || !song.metadata)) throw new Error('The song could not be read. Choose another one.');
  // The song has its own track, so it can be moved, made quieter or removed later.
  const music = song ? [{ action: 'clip.add', id: 'shorts:song', assetId: song.id, trackId: INITIAL_AUDIO_TRACK_ID, startMs: 0, sourceStartMs: 0, sourceEndMs: Math.min(song.metadata!.durationMs, endMs - startMs) },
    { action: 'track.rename', trackId: INITIAL_AUDIO_TRACK_ID, name: 'Music' },
    ...(cues.length > 0 ? [{ action: 'track.mix', trackId: INITIAL_AUDIO_TRACK_ID, mix: { duckDb: UNDER_SPEECH_DB } }] : []),
    // Two full sounds together would be too loud.
    { action: 'audio.loudness', lufs: -14 }] : [];
  const edit = applyEditorOperations(timeline, [...plan.operations, { action: 'clip.effects', clipId: 'shorts:clip:0', effects }, ...music], song ? [asset, song] : [asset]);
  if (!edit.success) throw new Error(edit.error);
  if (cues.length === 0) return edit.timeline;
  return applyTranscriptionCues(edit.timeline, {
    id: 'shorts-captions', sourceAssetId: asset.id, engine: 'whisper.cpp', modelName: 'source-transcript',
    language: 'auto', createdAt: recipe.createdAt, status: 'approved', cues
  });
}
