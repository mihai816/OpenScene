import type { TimelineRange } from '../../../shared/retainTimelineRanges';
import type { ShortsCandidate, ShortsSelectionResult } from './shortsCandidateSelection';
import type { ShortsStartInput } from './shortsTypes';

/** `usable` names the parts of the video that may be used, all of it when it is missing. No clip goes from one part into the next. */
export function selectVisualShorts(
  durationMs: number,
  sceneCuts: readonly number[],
  bounds: Pick<ShortsStartInput, 'requestedCount' | 'minDurationMs' | 'maxDurationMs'>,
  usable: readonly TimelineRange[] = [{ startMs: 0, endMs: durationMs }]
): ShortsSelectionResult {
  const count = bounds.requestedCount ?? 4;
  const minMs = bounds.minDurationMs ?? Math.min(Math.max(0, ...usable.map(part => part.endMs - part.startMs)), 15_000);
  const maxMs = bounds.maxDurationMs ?? 60_000;
  const candidates: ShortsCandidate[] = [];
  for (const { part, share } of shares(usable, count, minMs)) {
    let startMs = part.startMs;
    for (let left = share; left > 0 && part.endMs - startMs >= minMs; left -= 1) {
      const remainingMs = part.endMs - startMs;
      const latestEndMs = Math.min(startMs + maxMs, part.endMs - (left - 1) * minMs);
      const preferredEndMs = Math.min(latestEndMs, startMs + Math.ceil(remainingMs / left));
      let sceneEndMs: number | undefined;
      for (const cut of sceneCuts) {
        if (!Number.isSafeInteger(cut) || cut < startMs + minMs || cut > latestEndMs || cut >= part.endMs) continue;
        if (sceneEndMs === undefined || Math.abs(cut - preferredEndMs) < Math.abs(sceneEndMs - preferredEndMs)) {
          sceneEndMs = cut;
        }
      }
      const endMs = sceneEndMs ?? preferredEndMs;
      const evidenceId = `visual-range:${startMs}:${endMs}`;
      candidates.push({
        id: `shorts:visual:${candidates.length + 1}`,
        startMs,
        endMs,
        reason: sceneEndMs === undefined ? 'A time-based segment from the video.' : 'Ends at a detected visual scene change.',
        evidenceIds: [evidenceId],
        context: { completeThought: true, notes: 'No spoken transcript was used for this segment.' }
      });
      startMs = endMs;
    }
  }
  return {
    status: candidates.length < count ? 'insufficient-evidence' : 'completed',
    candidates,
    warnings: ['No spoken transcript was available. Candidates use scene changes or measured video duration.']
  };
}

/** How many clips each part gives: one at a time to the part that has the most room for another. */
function shares(usable: readonly TimelineRange[], count: number, minMs: number): readonly { readonly part: TimelineRange; readonly share: number }[] {
  const given = usable.map(part => ({ part, share: 0 }));
  if (minMs <= 0) return [];
  const room = ({ part, share }: { part: TimelineRange; share: number }): number => (part.endMs - part.startMs) / (share + 1);
  for (let left = count; left > 0; left -= 1) {
    const next = [...given].sort((one, other) => room(other) - room(one))[0];
    if (!next || room(next) < minMs) break;
    next.share += 1;
  }
  return given.filter(item => item.share > 0);
}
