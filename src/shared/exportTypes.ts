import type { ExportReview } from './exportReview';
import type { MetadataPrivacyMode, MetadataPrivacyVerification } from './metadataPrivacy';
import type { SubtitleDelivery } from './subtitleDelivery';

export const EXPORT_DEFAULTS = {
  width: 1920,
  height: 1080,
  frameRate: 30
} as const;

/**
 * The frame rate that shows videos as they were filmed: their own, or half of it above 30.
 *
 * Videos at 25 pictures a second in a 30 a second file show every fifth picture twice, which stutters in every pan
 * and every movement. Nothing when the videos differ or one is not known. Then the usual rate is used.
 */
export function footageFrameRate(rates: readonly (number | undefined)[]): number | undefined {
  const named = rates.map(rate => { const usual = rate === undefined ? undefined : [24, 25, 30, 48, 50, 60].find(value => Math.abs(rate / value - 1) < 0.011); return usual !== undefined && usual > 30 ? usual / 2 : usual; });
  return named.length && named.every(rate => rate !== undefined && rate === named[0]) ? named[0] : undefined;
}

export type StartExportJobInput = {
  readonly projectId: string;
  readonly width?: number;
  readonly height?: number;
  readonly frameRate?: number;
  /** Absent preserves pre-caption export behavior: burn timeline captions and create no sidecar. */
  readonly subtitleDelivery?: SubtitleDelivery;
  /** Absent preserves container metadata for backward compatibility. */
  readonly metadataPrivacyMode?: MetadataPrivacyMode;
  /** Audio tracks left out of this file only, such as a song that will be added in the posting app. The project keeps them. */
  readonly excludedAudioTrackIds?: readonly string[];
};

export type ExportJobActionInput = {
  readonly jobId: string;
};

export type LocalFfmpegRuntimeStatus =
  | { readonly kind: 'configured' }
  | { readonly kind: 'system' }
  | { readonly kind: 'unavailable'; readonly reason: string };

export type ExportProgress = {
  readonly processedMs: number;
  readonly durationMs: number;
  readonly ratio: number;
};

export type ExportJobState =
  | { readonly kind: 'queued'; readonly queuedAt: string }
  | { readonly kind: 'running'; readonly startedAt: string; readonly progress: ExportProgress }
  | {
      readonly kind: 'completed';
      readonly completedAt: string;
      readonly fileName: string;
      readonly fileSizeBytes: number;
      readonly subtitleFileName?: string;
      readonly provenanceFileName?: string;
      /** Actual allowlisted tag-name inventory; never contains metadata values or paths. */
      readonly metadataPrivacyVerification?: MetadataPrivacyVerification;
      /**
       * What the finished file turned out to be, read back off the file.
       *
       * Optional because a machine without FFprobe cannot answer, and an
       * unchecked export is not a failed one — see `reviewExport`.
       */
      readonly review?: ExportReview;
    }
  | { readonly kind: 'cancelled'; readonly cancelledAt: string }
  | { readonly kind: 'failed'; readonly failedAt: string; readonly reason: string };

export type LocalExportJob = {
  readonly id: string;
  readonly projectId: string;
  readonly state: ExportJobState;
  readonly createdAt: string;
  readonly updatedAt: string;
};
