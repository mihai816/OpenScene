import { describe, expect, it } from 'vitest';

import type { LocalExportJob } from '../src/shared/exportTypes';
import type { ShortsJob } from '../src/features/shorts/shared/shortsTypes';
import { aggregateShortsExports, formatShortsStageLabel, shouldPollShortsJob } from '../src/features/shorts/renderer/shortsReviewState';

function makeJob(overrides: Partial<ShortsJob>): ShortsJob {
  return {
    id: 'job-1',
    sourceProjectId: 'proj-source',
    sourceAssetId: 'asset-video-1',
    stage: 'review',
    createdAt: '2026-11-24T00:00:00.000Z',
    updatedAt: '2026-11-24T00:00:00.000Z',
    cleanupComplete: true,
    items: [],
    ...overrides
  };
}
describe('shortsReviewState pure logic', () => {
  it('polls busy and uncleaned jobs but never auto-resumes interrupted jobs', () => {
    expect(shouldPollShortsJob(makeJob({ stage: 'transcribing', cleanupComplete: false }))).toBe(true);
    expect(shouldPollShortsJob(makeJob({ stage: 'selecting', cleanupComplete: false }))).toBe(true);
    expect(shouldPollShortsJob(makeJob({ stage: 'cancelling', cleanupComplete: false }))).toBe(true);
    expect(shouldPollShortsJob(makeJob({ stage: 'cancelled', cleanupComplete: false }))).toBe(true);
    expect(shouldPollShortsJob(makeJob({ stage: 'cancelled', cleanupComplete: true }))).toBe(false);
    expect(shouldPollShortsJob(makeJob({ stage: 'review', cleanupComplete: true }))).toBe(false);
    expect(
      shouldPollShortsJob(
        makeJob({ stage: 'failed', cleanupComplete: false, errorCode: 'interrupted' })
      )
    ).toBe(false);
    expect(formatShortsStageLabel('cancelling', false)).toContain('정리 중');
    expect(formatShortsStageLabel('cancelled', true)).toContain('정리 완료');
  });

  it('preserves prior completed exports on retry', () => {
    const reviewJob = makeJob({
      id: 'review-1',
      stage: 'completed',
      items: [
        { candidateId: 'cand-1', status: 'ready', resultProjectId: 'res-1' },
        { candidateId: 'cand-2', status: 'ready', resultProjectId: 'res-2' }
      ]
    });
    const exportRun1 = makeJob({
      id: 'exp-run-1',
      parentJobId: 'review-1',
      stage: 'partial',
      createdAt: '2026-11-24T00:01:00.000Z',
      items: [
        { candidateId: 'cand-1', status: 'completed', resultProjectId: 'res-1', exportJobId: 'ex-1' },
        { candidateId: 'cand-2', status: 'failed', resultProjectId: 'res-2', exportJobId: 'ex-2', error: 'FFmpeg failed.' }
      ]
    });
    const retryRun2 = makeJob({
      id: 'exp-run-2',
      parentJobId: 'exp-run-1',
      stage: 'completed',
      createdAt: '2026-11-24T00:02:00.000Z',
      items: [
        { candidateId: 'cand-2', status: 'completed', resultProjectId: 'res-2', exportJobId: 'ex-3' }
      ]
    });

    const exportJobsById: Record<string, LocalExportJob> = {
      'ex-1': {
        id: 'ex-1',
        projectId: 'res-1',
        createdAt: '2026-11-24T00:01:00.000Z',
        updatedAt: '2026-11-24T00:01:05.000Z',
        state: { kind: 'completed', completedAt: '2026-11-24T00:01:05.000Z', fileName: 'short-1.mp4', fileSizeBytes: 1024 }
      }
    };

    // Before retry completes, only cand-2 is in failedResultProjectIds while cand-1 stays completed.
    const partialSummary = aggregateShortsExports({
      reviewJob,
      exportRuns: [exportRun1],
      exportJobsById,
      unavailableExportJobIds: new Set()
    });
    expect(partialSummary.completedCount).toBe(1);
    expect(partialSummary.failedResultProjectIds).toEqual(['res-2']);
    expect(partialSummary.items[0]).toMatchObject({ status: 'completed', completedExportJobId: 'ex-1', canOpen: true });

    // After retry completes (with ex-1 unavailable from an earlier restart), cand-1 stays completed without crashing.
    const finalSummary = aggregateShortsExports({
      reviewJob,
      exportRuns: [exportRun1, retryRun2],
      exportJobsById: {},
      unavailableExportJobIds: new Set(['ex-1'])
    });
    expect(finalSummary.completedCount).toBe(2);
    expect(finalSummary.failedResultProjectIds).toEqual([]);
    expect(finalSummary.items[0]).toMatchObject({ status: 'completed', exportJobUnavailable: true, canOpen: false });
    expect(finalSummary.items[1]).toMatchObject({ status: 'completed', completedExportJobId: 'ex-3', canOpen: true });
  });
});
