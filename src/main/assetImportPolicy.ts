import { ProjectStoreError } from './projectStoreSupport';

const GIBIBYTE = 1_024 * 1_024 * 1_024;

export type AssetImportLimits = {
  readonly maximumSelectedFileCount: number;
  readonly maximumFileBytes: number;
  readonly maximumRequestBytes: number;
  readonly maximumProjectBytes: number;
};

/** A camera fills several gigabytes in a few minutes. What protects the disk is the check of its free space. */
export const DEFAULT_ASSET_IMPORT_LIMITS: AssetImportLimits = {
  maximumSelectedFileCount: 100,
  maximumFileBytes: 64 * GIBIBYTE,
  maximumRequestBytes: 128 * GIBIBYTE,
  maximumProjectBytes: 512 * GIBIBYTE
};
/** Windows and the app itself need some room as well. */
const KEEP_FREE_BYTES = 2 * GIBIBYTE;

export function readableSize(bytes: number): string {
  return bytes >= GIBIBYTE / 10 ? `${Number((bytes / GIBIBYTE).toFixed(1))} GB` : `${bytes} bytes`;
}

export class AssetImportValidationError extends ProjectStoreError {
}

export function assertAssetSelectionCount(selectedFileCount: number, limits: AssetImportLimits): void {
  if (!Number.isSafeInteger(selectedFileCount) || selectedFileCount < 1) {
    throw new AssetImportValidationError('At least one media file must be selected.');
  }
  if (selectedFileCount > limits.maximumSelectedFileCount) {
    throw new AssetImportValidationError(
      `A maximum of ${limits.maximumSelectedFileCount} media files can be imported at once.`
    );
  }
}

export function assertAssetImportQuota(
  input: { readonly selectedFileBytes: readonly number[]; readonly selectedFileNames?: readonly string[]; readonly existingProjectBytes: number },
  limits: AssetImportLimits
): void {
  assertAssetSelectionCount(input.selectedFileBytes.length, limits);
  if (input.selectedFileBytes.some((bytes) => !Number.isSafeInteger(bytes) || bytes < 0)) {
    throw new AssetImportValidationError('Selected media size metadata is invalid.');
  }
  const oversized = input.selectedFileBytes.findIndex((bytes) => bytes > limits.maximumFileBytes);
  if (oversized >= 0) {
    const name = input.selectedFileNames?.[oversized];
    throw new AssetImportValidationError(`${name ? `"${name}"` : 'A selected file'} is ${readableSize(input.selectedFileBytes[oversized]!)}. One file can be up to ${readableSize(limits.maximumFileBytes)}.`);
  }
  const requestBytes = input.selectedFileBytes.reduce((total, bytes) => total + bytes, 0);
  if (!Number.isSafeInteger(requestBytes) || requestBytes > limits.maximumRequestBytes) {
    throw new AssetImportValidationError(`These files are ${readableSize(requestBytes)} together. Add up to ${readableSize(limits.maximumRequestBytes)} at once.`);
  }
  const projectBytes = input.existingProjectBytes + requestBytes;
  if (!Number.isSafeInteger(projectBytes) || projectBytes > limits.maximumProjectBytes) {
    throw new AssetImportValidationError(
      `This project would become ${readableSize(projectBytes)}. A project can hold up to ${readableSize(limits.maximumProjectBytes)}.`
    );
  }
}

/** Files are copied into the project. A full disk would stop the copy halfway and trouble everything else. */
export function assertRoomOnDisk(neededBytes: number, freeBytes: number | null): void {
  if (freeBytes === null || neededBytes + KEEP_FREE_BYTES <= freeBytes) return;
  throw new AssetImportValidationError(`Not enough free space on the disk. These files need ${readableSize(neededBytes)} and ${readableSize(freeBytes)} is free. Make room and try again.`);
}
