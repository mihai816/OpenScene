import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, realpath, rm, statfs } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';

import type { AssetImportProgress } from '../shared/assetImportProgress';
import type { LocalProjectSnapshot, MediaAsset, MediaKind, ResultAssetOrigin } from '../shared/timelineTypes';
import { parseImportMediaInput } from '../shared/timelineValidators';
import { copyAssetFile, type CopyAssetFile } from './assetFileCopy';
import {
  AssetImportValidationError,
  assertAssetImportQuota,
  assertAssetSelectionCount,
  assertRoomOnDisk,
  type AssetImportLimits
} from './assetImportPolicy';
import { supportedAssetExtension } from './assetLibrarySupport';
import type { ProjectStore } from './projectStore';
import {
  PROJECT_ASSETS_DIRECTORY,
  ProjectStoreError,
  assertOpaqueId,
  isInsideDirectory,
  projectAssetPathWithinDirectory
} from './projectStoreSupport';

export type ImportAssetFromPathInput = {
  readonly projectId: string;
  readonly sourcePath: string;
  readonly displayName: string;
  readonly kind: MediaKind;
  readonly mimeType: string;
  /** Main-process-only idempotency key for completed app results. */
  readonly resultOrigin?: ResultAssetOrigin;
};

type PreparedImport = {
  readonly asset: MediaAsset;
  readonly sourcePath: string;
  readonly assetDirectory: string;
  readonly destinationPath: string;
};

type EnsuredAssetsDirectory = {
  readonly path: string;
  readonly created: boolean;
};

type ImportBatchInput = {
  readonly rootDirectory: string;
  readonly projects: ProjectStore;
  readonly imports: readonly ImportAssetFromPathInput[];
  readonly limits: AssetImportLimits;
  readonly freeBytes?: (directory: string) => Promise<number | null>;
  readonly copyFile?: CopyAssetFile;
  readonly onProgress?: (progress: AssetImportProgress) => void;
  readonly now: Date;
};

/** While one file is checked the next is copied. More would only wait for the same disk. */
const FILES_AT_ONCE = 2;
const PROGRESS_EVERY_MS = 100;

const assetImportGates = new Map<string, Promise<void>>();

async function withAssetImportGate<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = assetImportGates.get(key) ?? Promise.resolve();
  let release = (): void => undefined;
  const current = new Promise<void>((resolveGate) => {
    release = resolveGate;
  });
  assetImportGates.set(key, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (assetImportGates.get(key) === current) assetImportGates.delete(key);
  }
}

function resolveAssetsDirectory(projectPath: string): string {
  const assetsPath = join(projectPath, PROJECT_ASSETS_DIRECTORY);
  if (!isInsideDirectory(projectPath, assetsPath)) {
    throw new ProjectStoreError('Resolved assets path escaped its project directory.');
  }
  return assetsPath;
}

async function ensureAssetsDirectory(projectPath: string): Promise<EnsuredAssetsDirectory> {
  const assetsPath = resolveAssetsDirectory(projectPath);
  let created = false;
  try {
    const stats = await lstat(assetsPath);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new ProjectStoreError('Project assets path must be an app-owned directory.');
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      await mkdir(assetsPath, { mode: 0o700 });
      created = true;
    } else {
      throw error;
    }
  }
  const [projectRealPath, assetsRealPath] = await Promise.all([realpath(projectPath), realpath(assetsPath)]);
  if (!isInsideDirectory(projectRealPath, assetsRealPath)) {
    throw new ProjectStoreError('Project assets path escaped its project directory.');
  }
  await chmod(assetsPath, 0o700);
  return { path: assetsPath, created };
}

async function prepareImport(
  projectPath: string,
  assetsDirectory: string,
  input: ImportAssetFromPathInput,
  timestamp: string
): Promise<PreparedImport> {
  if (!isAbsolute(input.sourcePath) || resolve(input.sourcePath) !== input.sourcePath) {
    throw new AssetImportValidationError('Asset source path must be absolute and normalized.');
  }
  const extension = supportedAssetExtension(extname(input.sourcePath).toLowerCase(), input.kind, input.mimeType);
  if (extension === null) {
    throw new AssetImportValidationError(`"${basename(input.sourcePath)}" is not a supported file type for this import.`);
  }
  const sourceStats = await lstat(input.sourcePath);
  if (sourceStats.isSymbolicLink()) {
    throw new AssetImportValidationError('Asset source cannot be a symbolic link.');
  }
  if (!sourceStats.isFile()) {
    throw new AssetImportValidationError('Asset source must be a regular file.');
  }
  const assetId = randomUUID();
  const projectRelativePath = `${PROJECT_ASSETS_DIRECTORY}/${assetId}/original${extension}`;
  const parsedInput = parseImportMediaInput({
    projectId: input.projectId,
    displayName: input.displayName,
    projectRelativePath,
    kind: input.kind,
    mimeType: input.mimeType,
    byteLength: sourceStats.size
  });
  if (parsedInput === null) {
    throw new AssetImportValidationError('Invalid asset import input.');
  }
  const asset: MediaAsset = {
    id: assetId,
    displayName: parsedInput.displayName,
    projectRelativePath,
    kind: parsedInput.kind,
    mimeType: parsedInput.mimeType,
    byteLength: sourceStats.size,
    metadata: null,
    ...(input.resultOrigin === undefined ? {} : { resultOrigin: input.resultOrigin }),
    createdAt: timestamp,
    updatedAt: timestamp
  };
  return {
    asset,
    sourcePath: input.sourcePath,
    assetDirectory: join(assetsDirectory, assetId),
    destinationPath: projectAssetPathWithinDirectory(projectPath, projectRelativePath)
  };
}

/** Null when the disk does not say, as some network drives do. */
async function freeDiskBytes(directory: string): Promise<number | null> {
  try { const { bavail, bsize } = await statfs(directory); return bavail * bsize; } catch { return null; }
}

function projectAssetBytes(project: LocalProjectSnapshot): number {
  return project.assets.reduce((total, asset) => total + asset.byteLength, 0);
}

/** Counts what was copied and checked, and tells it a few times a second. */
function followImport(input: ImportBatchInput, projectId: string, prepared: readonly PreparedImport[]) {
  const bytesTotal = prepared.reduce((total, { asset }) => total + asset.byteLength, 0);
  let filesDone = 0, handled = 0, toldAt = 0;
  const tell = (): void => {
    toldAt = Date.now();
    input.onProgress?.({ projectId, filesDone, filesTotal: prepared.length, bytesDone: Math.min(bytesTotal, Math.round(handled / 2)), bytesTotal });
  };
  tell();
  return {
    bytes: (bytes: number): void => { handled += bytes; if (Date.now() - toldAt >= PROGRESS_EVERY_MS) tell(); },
    fileDone: (): void => { filesDone += 1; tell(); }
  };
}

async function importAssetBatchForProject(
  input: ImportBatchInput,
  firstImport: ImportAssetFromPathInput
): Promise<readonly MediaAsset[]> {
  const project = await input.projects.open(firstImport.projectId);
  if (project === null) {
    throw new ProjectStoreError(`Project ${firstImport.projectId} was not found.`);
  }
  const projectPath = await input.projects.resolveDirectory(firstImport.projectId);
  const assetsDirectory = resolveAssetsDirectory(projectPath);
  const timestamp = input.now.toISOString();
  const prepared = await Promise.all(
    input.imports.map((candidate) => prepareImport(projectPath, assetsDirectory, candidate, timestamp))
  );
  assertAssetImportQuota(
    { selectedFileBytes: prepared.map(({ asset }) => asset.byteLength), selectedFileNames: prepared.map(({ asset }) => asset.displayName), existingProjectBytes: projectAssetBytes(project) },
    input.limits
  );
  assertRoomOnDisk(prepared.reduce((total, { asset }) => total + asset.byteLength, 0), await (input.freeBytes ?? freeDiskBytes)(projectPath));
  const ensuredAssetsDirectory = await ensureAssetsDirectory(projectPath);
  const createdDirectories: string[] = [];
  try {
    const progress = followImport(input, firstImport.projectId, prepared), waiting = [...prepared], copyFile = input.copyFile ?? copyAssetFile;
    let failed = false;
    const copyWaiting = async (): Promise<void> => {
      for (let candidate = waiting.shift(); candidate !== undefined && !failed; candidate = waiting.shift()) {
        try {
          await mkdir(candidate.assetDirectory, { mode: 0o700 });
          createdDirectories.push(candidate.assetDirectory);
          const copiedBytes = await copyFile({
            sourcePath: candidate.sourcePath,
            destinationDirectory: candidate.assetDirectory,
            destinationPath: candidate.destinationPath,
            maximumBytes: input.limits.maximumFileBytes,
            expectedBytes: candidate.asset.byteLength
          }, progress.bytes);
          if (copiedBytes !== candidate.asset.byteLength) {
            throw new ProjectStoreError('Copied asset size did not match its validated source size.');
          }
          progress.fileDone();
        } catch (error) { failed = true; throw error; }
      }
    };
    // All of them have to be finished before a failure removes what was copied.
    const lanes = await Promise.allSettled(Array.from({ length: FILES_AT_ONCE }, copyWaiting));
    const failure = lanes.find(lane => lane.status === 'rejected');
    if (failure) throw failure.reason;
    return await input.projects.registerAssets({
      projectId: firstImport.projectId,
      assets: prepared.map(({ asset }) => asset),
      limits: input.limits
    }, input.now);
  } catch (error) {
    await Promise.all(createdDirectories.map((directory) => rm(directory, { recursive: true, force: true })));
    if (ensuredAssetsDirectory.created) {
      await rm(ensuredAssetsDirectory.path, { recursive: true, force: true });
    }
    throw error;
  }
}

export async function importAssetBatch(input: ImportBatchInput): Promise<readonly MediaAsset[]> {
  assertAssetSelectionCount(input.imports.length, input.limits);
  const firstImport = input.imports[0];
  if (firstImport === undefined || input.imports.some((candidate) => candidate.projectId !== firstImport.projectId)) {
    throw new AssetImportValidationError('Asset imports must target one known project.');
  }
  assertOpaqueId(firstImport.projectId, 'project id');
  const gateKey = JSON.stringify([input.rootDirectory, firstImport.projectId]);
  return withAssetImportGate(gateKey, () => importAssetBatchForProject(input, firstImport));
}
