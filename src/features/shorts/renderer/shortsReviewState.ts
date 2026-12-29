import type { LocalExportJob } from '../../../shared/exportTypes';
import type { ShortsItem, ShortsJob, ShortsJobStage } from '../shared/shortsTypes';
import { getExportProgressPercent } from '../../../renderer/src/editor/exportUiState';

const BUSY_STAGES: ReadonlySet<ShortsJobStage> = new Set([
  'transcribing',
  'selecting',
  'creating',
  'exporting',
  'cancelling'
]);

/**
 * Poll while a run is actively working or waiting for cancellation/final cleanup.
 * Interrupted runs loaded from disk have `cleanupComplete: false` and `errorCode: 'interrupted'`
 * and are never resumed automatically, so polling must stop for them.
 */
export function shouldPollShortsJob(job: ShortsJob | null): boolean {
  if (job === null) return false;
  if (job.errorCode === 'interrupted') return false;
  return BUSY_STAGES.has(job.stage) || !job.cleanupComplete;
}

export type ShortsExportItemAggregate = {
  readonly candidateId: string;
  readonly resultProjectId: string;
  readonly status: 'ready' | 'exporting' | 'completed' | 'failed' | 'cancelled';
  readonly activeExportJobId?: string;
  readonly completedExportJobId?: string;
  readonly completedRunId?: string;
  readonly latestRunId?: string;
  readonly error?: string;
  readonly progressPercent: number;
  readonly exportJob?: LocalExportJob;
  readonly exportJobUnavailable: boolean;
  readonly canOpen: boolean;
  readonly canReveal: boolean;
};

export type ShortsExportAggregateSummary = {
  readonly items: readonly ShortsExportItemAggregate[];
  readonly latestExportRun: ShortsJob | null;
  readonly readyResultProjectIds: readonly string[];
  readonly failedResultProjectIds: readonly string[];
  readonly completedCount: number;
  readonly failedCount: number;
  readonly totalCount: number;
  readonly overallPercent: number;
  readonly isExporting: boolean;
  readonly isCancelling: boolean;
};

export function aggregateShortsExports(input: {
  readonly reviewJob: ShortsJob | null;
  readonly exportRuns: readonly ShortsJob[];
  readonly exportJobsById: Readonly<Record<string, LocalExportJob>>;
  readonly unavailableExportJobIds: ReadonlySet<string>;
}): ShortsExportAggregateSummary {
  const { reviewJob, exportRuns, exportJobsById, unavailableExportJobIds } = input;
  const orderedRuns = exportRuns.slice().sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  const latestExportRun = orderedRuns.length > 0 ? orderedRuns[orderedRuns.length - 1]! : null;

  const materializedItems = (reviewJob?.items ?? []).filter(
    (item): item is ShortsItem & { readonly resultProjectId: string } => typeof item.resultProjectId === 'string' && item.resultProjectId.length > 0
  );

  const items: ShortsExportItemAggregate[] = materializedItems.map((baseItem) => {
    let status: ShortsExportItemAggregate['status'] = baseItem.status === 'ready' ? 'ready' : 'failed';
    let activeExportJobId: string | undefined;
    let completedExportJobId: string | undefined;
    let completedRunId: string | undefined;
    let latestRunId: string | undefined;
    let error: string | undefined = baseItem.error;

    for (const run of orderedRuns) {
      const match = run.items.find((entry) => entry.resultProjectId === baseItem.resultProjectId);
      if (match === undefined) continue;
      latestRunId = run.id;
      if (match.status === 'completed' && match.exportJobId !== undefined) {
        completedExportJobId = match.exportJobId;
        completedRunId = run.id;
        status = 'completed';
        activeExportJobId = match.exportJobId;
        error = undefined;
      } else if (completedExportJobId === undefined) {
        status = match.status === 'creating' ? 'ready' : match.status;
        activeExportJobId = match.exportJobId;
        error = match.error;
      } else if (match.status === 'exporting') {
        status = 'exporting';
        activeExportJobId = match.exportJobId;
      }
    }

    const effectiveJobId = activeExportJobId ?? completedExportJobId;
    const exportJob = effectiveJobId === undefined ? undefined : exportJobsById[effectiveJobId];
    const exportJobUnavailable = effectiveJobId !== undefined && unavailableExportJobIds.has(effectiveJobId);
    const resolvedError =
      status === 'failed'
        ? (exportJob?.state.kind === 'failed' && exportJob.state.reason.trim().length > 0
            ? exportJob.state.reason
            : error)
        : error;

    const progressPercent =
      status === 'completed'
        ? 100
        : exportJob !== undefined
          ? getExportProgressPercent(exportJob)
          : 0;

    // Opening/revealing requires a live completed exportJobId in the current session's ExportJobStore.
    const completedJobLive =
      completedExportJobId !== undefined &&
      !unavailableExportJobIds.has(completedExportJobId) &&
      (exportJobsById[completedExportJobId] === undefined || exportJobsById[completedExportJobId]?.state.kind === 'completed');

    return {
      candidateId: baseItem.candidateId,
      resultProjectId: baseItem.resultProjectId,
      status,
      ...(activeExportJobId === undefined ? {} : { activeExportJobId }),
      ...(completedExportJobId === undefined ? {} : { completedExportJobId }),
      ...(completedRunId === undefined ? {} : { completedRunId }),
      ...(latestRunId === undefined ? {} : { latestRunId }),
      ...(resolvedError === undefined ? {} : { error: resolvedError }),
      progressPercent,
      ...(exportJob === undefined ? {} : { exportJob }),
      exportJobUnavailable,
      canOpen: completedJobLive,
      canReveal: completedJobLive
    };
  });

  const totalCount = items.length;
  const completedCount = items.filter((item) => item.status === 'completed').length;
  const failedCount = items.filter((item) => item.status === 'failed' || item.status === 'cancelled').length;
  const overallPercent =
    totalCount === 0
      ? 0
      : Math.round(items.reduce((sum, item) => sum + item.progressPercent, 0) / totalCount);

  return {
    items,
    latestExportRun,
    readyResultProjectIds: items.map((item) => item.resultProjectId),
    failedResultProjectIds: items
      .filter((item) => item.status === 'failed' || item.status === 'cancelled')
      .map((item) => item.resultProjectId),
    completedCount,
    failedCount,
    totalCount,
    overallPercent,
    isExporting: latestExportRun !== null && (latestExportRun.stage === 'exporting' || (latestExportRun.stage === 'cancelling' && !latestExportRun.cleanupComplete)),
    isCancelling: latestExportRun !== null && latestExportRun.stage === 'cancelling' && !latestExportRun.cleanupComplete
  };
}

export function formatShortsStageLabel(stage: ShortsJobStage, cleanupComplete: boolean): string {
  switch (stage) {
    case 'transcribing':
      return '음성 전사 중';
    case 'selecting':
      return 'AI 쇼츠 후보 선정 중';
    case 'review':
      return '후보 검토 대기';
    case 'creating':
      return '쇼츠 프로젝트 생성 중';
    case 'exporting':
      return '일괄 내보내기 중';
    case 'completed':
      return '완료';
    case 'partial':
      return '부분 완료';
    case 'failed':
      return '실패';
    case 'cancelling':
      return cleanupComplete ? '취소 정리 완료' : '취소 수락됨 · 정리 중';
    case 'cancelled':
      return cleanupComplete ? '취소됨 (정리 완료)' : '취소됨 (정리 대기 중)';
  }
}
