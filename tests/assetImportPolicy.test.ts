import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ASSET_IMPORT_LIMITS,
  assertAssetImportQuota,
  assertRoomOnDisk,
  type AssetImportLimits
} from '../src/main/assetImportPolicy';

const TEST_LIMITS: AssetImportLimits = {
  maximumSelectedFileCount: 2,
  maximumFileBytes: 6,
  maximumRequestBytes: 8,
  maximumProjectBytes: 20
};

describe('asset import policy', () => {
  it('given named production constraints, when inspected, then every import boundary has an explicit finite limit', () => {
    // Given / When / Then
    expect(DEFAULT_ASSET_IMPORT_LIMITS).toEqual({
      maximumSelectedFileCount: 100,
      maximumFileBytes: 64 * 1_024 * 1_024 * 1_024,
      maximumRequestBytes: 128 * 1_024 * 1_024 * 1_024,
      maximumProjectBytes: 512 * 1_024 * 1_024 * 1_024
    });
  });

  it('given file counts and byte totals beyond a configured boundary, when quota is checked, then each request is rejected safely', () => {
    // Given / When / Then
    expect(() => assertAssetImportQuota({ selectedFileBytes: [1, 1, 1], existingProjectBytes: 0 }, TEST_LIMITS)).toThrow(
      'A maximum of 2 media files can be imported at once.'
    );
    expect(() => assertAssetImportQuota({ selectedFileBytes: [7], existingProjectBytes: 0 }, TEST_LIMITS)).toThrow(
      'A selected file is 7 bytes. One file can be up to 6 bytes.'
    );
    expect(() => assertAssetImportQuota({ selectedFileBytes: [5, 4], existingProjectBytes: 0 }, TEST_LIMITS)).toThrow(
      'These files are 9 bytes together. Add up to 8 bytes at once.'
    );
    expect(() => assertAssetImportQuota({ selectedFileBytes: [4], existingProjectBytes: 17 }, TEST_LIMITS)).toThrow(
      'This project would become 21 bytes. A project can hold up to 20 bytes.'
    );
  });

  it('takes camera files of several gigabytes, and names one that is too large in plain units', () => {
    const gigabyte = 1_024 ** 3;
    expect(() => assertAssetImportQuota({ selectedFileBytes: [2.5 * gigabyte, 12 * gigabyte], existingProjectBytes: 30 * gigabyte }, DEFAULT_ASSET_IMPORT_LIMITS)).not.toThrow();
    expect(() => assertAssetImportQuota({ selectedFileBytes: [gigabyte, 70.25 * gigabyte], selectedFileNames: ['a.mp4', 'long day.mp4'], existingProjectBytes: 0 }, DEFAULT_ASSET_IMPORT_LIMITS)).toThrow('"long day.mp4" is 70.3 GB. One file can be up to 64 GB.');
  });

  it('refuses files that would fill the disk, and asks nothing of a disk that does not say', () => {
    const gigabyte = 1_024 ** 3;
    expect(() => assertRoomOnDisk(5 * gigabyte, 6 * gigabyte)).toThrow('These files need 5 GB and 6 GB is free.');
    expect(() => assertRoomOnDisk(5 * gigabyte, 7 * gigabyte)).not.toThrow();
    expect(() => assertRoomOnDisk(5 * gigabyte, null)).not.toThrow();
  });
});
