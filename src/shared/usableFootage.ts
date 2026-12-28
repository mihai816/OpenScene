import { usableRanges } from './leftOut';
import type { MediaAsset } from './timelineTypes';

/** A stretch of a video that may be used, treated as a clip of its own. Its times count from its start. */
export type UsableClip = { readonly assetId: string; readonly name: string; readonly durationMs: number; readonly width: number; readonly height: number };

const clock = (ms: number): string => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
/** Names the stretch as well as the file. A file that nothing was left out of keeps its own id. */
const idOf = (assetId: string, startMs: number): string => `${assetId}@${startMs}`;
export function sourceOfClip(id: string): { readonly assetId: string; readonly fromMs: number } {
  const at = id.lastIndexOf('@'), fromMs = at < 0 ? 0 : Number(id.slice(at + 1));
  return at < 0 || !Number.isSafeInteger(fromMs) ? { assetId: id, fromMs: 0 } : { assetId: id.slice(0, at), fromMs };
}

/** The stretches of these videos that may be used and are long enough. */
export function usableClips(assets: readonly MediaAsset[], shortestMs: number): readonly UsableClip[] {
  return assets.flatMap(asset => {
    const { durationMs, width, height } = asset.metadata ?? {};
    if (!durationMs || !width || !height) return [];
    if (!asset.leftOut?.length) return durationMs >= shortestMs ? [{ assetId: asset.id, name: asset.displayName, durationMs, width, height }] : [];
    return usableRanges(asset).filter(range => range.endMs - range.startMs >= shortestMs)
      .map(range => ({ assetId: idOf(asset.id, range.startMs), name: `${asset.displayName} from ${clock(range.startMs)}`, durationMs: range.endMs - range.startMs, width, height }));
  });
}

/** At most `most` of them, in their order: the longest of every video first, then the second longest, and so on. */
export function fairShare(clips: readonly UsableClip[], most: number): readonly UsableClip[] {
  if (clips.length <= most) return clips;
  const turns = new Map<UsableClip, number>(), files = new Map<string, UsableClip[]>();
  for (const clip of clips) { const { assetId } = sourceOfClip(clip.assetId); files.set(assetId, [...files.get(assetId) ?? [], clip]); }
  for (const list of files.values()) [...list].sort((left, right) => right.durationMs - left.durationMs).forEach((clip, turn) => turns.set(clip, turn));
  const kept = new Set([...clips].sort((left, right) => turns.get(left)! - turns.get(right)!).slice(0, most));
  return clips.filter(clip => kept.has(clip));
}
