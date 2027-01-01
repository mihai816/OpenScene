import { basename, extname } from 'node:path';
import { parseProjectType } from '../shared/projectTypes';

import { parseSaveAiProjectDocumentInput } from '../shared/aiProjectDomain';
import { MEDIA_PLAYBACK_SCHEME } from '../shared/mediaPlaybackUrls';
import type { ApiResponse } from '../shared/models';
import type {
  CreateProjectInput,
  CreateProjectResult,
  ImportProjectAssetsInput,
  DeleteProjectEditsResult,
  LocalProjectSnapshot,
  LocalProjectSummary,
  MediaAsset,
  MediaKind,
  OpenProjectFolderResult
} from '../shared/timelineTypes';
import {
  parseCreateProjectInput,
  parseDeleteProjectEditsInput,
  parseDeleteProjectInput,
  parseGroupProjectEditsInput,
  parseGetAssetPlaybackUrlInput,
  parseImportProjectAssetsInput,
  parseListProjectsInput,
  parseOpenProjectInput,
  parseSaveTimelineInput,
  parseStarEditInput,
  parseUpdateAssetMetadataInput
} from '../shared/timelineValidators';
import type { AssetImportProgress } from '../shared/assetImportProgress';
import { assertAssetSelectionCount, AssetImportValidationError, DEFAULT_ASSET_IMPORT_LIMITS } from './assetImportPolicy';
import {
  AssetLibraryStore,
  type AssetPlaybackSource,
  type ImportAssetFromPathInput,
  type OpenedAssetPlaybackSource
} from './assetLibraryStore';
import { supportedAssetDialogExtensions, supportedAssetFormatForExtension } from './assetLibrarySupport';
import type { EditMarks } from './editMarks';
import type { EditPictures } from './editPictures';
import { fail, ok } from './ipcResponses';
import { ProjectStore } from './projectStore';
import { ProjectStoreError } from './projectStoreSupport';

type NativeFileDialogResult = {
  readonly canceled: boolean;
  readonly filePaths: readonly string[];
};

type TimelineIpcServiceDependencies = {
  /** How far the files the user is adding are. */
  readonly onImportProgress?: (progress: AssetImportProgress) => void;
  readonly onProjectsClosed?: (projectIds: readonly string[]) => void;
  readonly projects: ProjectStore;
  readonly assets: AssetLibraryStore;
  readonly selectMediaFiles?: (input: ImportProjectAssetsDialogInput) => Promise<NativeFileDialogResult>;
  readonly selectProjectDirectory?: () => Promise<NativeFileDialogResult>;
  /** The shape of a file's sound. Null when it has none. */
  readonly readSoundPeaks?: (filePath: string) => Promise<readonly number[] | null>;
  /** What is kept outside the project about it has to go as well. */
  /** Files the user just added to a project. */
  readonly onAssetsImported?: (projectId: string, assets: readonly MediaAsset[]) => void;
  readonly marks?: EditMarks;
  readonly pictures?: EditPictures;
  readonly onProjectsDeleted?: (projectIds: readonly string[]) => Promise<void>;
};

type ImportProjectAssetsDialogInput = {
  readonly acceptedKinds?: readonly MediaKind[];
  readonly extensions: readonly string[];
};

type ImportProjectAssetsResult = {
  readonly assets: readonly MediaAsset[];
};

type AssetPlaybackUrl = {
  readonly url: string;
};

function projectMissing(projectId: string): ApiResponse<LocalProjectSnapshot> {
  return fail('PROJECT_NOT_FOUND', `Project ${projectId} was not found.`);
}

function safeProjectError<T>(error: unknown, code: 'UNKNOWN_ERROR' | 'FILE_WRITE_FAILED', message: string): ApiResponse<T> {
  return error instanceof ProjectStoreError ? fail(code, error.message) : fail(code, message);
}

export class TimelineIpcService {
  private readonly selectMediaFiles: (input: ImportProjectAssetsDialogInput) => Promise<NativeFileDialogResult>;
  private readonly selectProjectDirectory: () => Promise<NativeFileDialogResult>;

  constructor(private readonly dependencies: TimelineIpcServiceDependencies) {
    this.selectMediaFiles = dependencies.selectMediaFiles ?? (async () => ({ canceled: true, filePaths: [] }));
    this.selectProjectDirectory = dependencies.selectProjectDirectory ?? (async () => ({ canceled: true, filePaths: [] }));
  }

  async listProjects(payload: unknown): Promise<ApiResponse<readonly LocalProjectSummary[]>> {
    if (parseListProjectsInput(payload) === null) {
      return fail('INVALID_INPUT', 'The project list payload was not valid.');
    }
    try {
      const projects = await this.dependencies.projects.list(), { marks } = this.dependencies;
      if (!marks) return ok(projects);
      // Marks are extra: the projects are listed even when their marks cannot be read.
      return ok(await Promise.all(projects.map(async project => ({ ...project, ...await marks.of(project.id).catch(() => ({})) }))));
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'Projects could not be listed.');
    }
  }

  async createProject(payload: unknown): Promise<ApiResponse<CreateProjectResult>> {
    const input: CreateProjectInput | null = parseCreateProjectInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The project creation payload was not valid.');
    }
    try {
      if (input.inAppStorage) return ok({ cancelled: false, project: await this.dependencies.projects.create(input) });
      const dialogResult = await this.selectProjectDirectory();
      const parentDirectory = dialogResult.filePaths[0];
      if (dialogResult.canceled || parentDirectory === undefined) {
        return ok({ cancelled: true });
      }
      const project = await this.dependencies.projects.createInFolder({ ...input, parentDirectory });
      return ok({ cancelled: false, project });
    } catch (error: unknown) {
      return safeProjectError(error, 'FILE_WRITE_FAILED', 'The project could not be created.');
    }
  }

  async openProjectFolder(payload: unknown): Promise<ApiResponse<OpenProjectFolderResult>> {
    if (payload !== undefined && (typeof payload !== 'object' || payload === null || Array.isArray(payload) || Object.keys(payload).some(key => key !== 'projectType'))) {
      return fail('INVALID_INPUT', 'The project folder payload was not valid.');
    }
    const projectType = parseProjectType((payload as { projectType?: unknown } | undefined)?.projectType);
    if (projectType === null) return fail('INVALID_INPUT', 'Invalid project type.');
    try {
      const dialogResult = await this.selectProjectDirectory();
      const directory = dialogResult.filePaths[0];
      if (dialogResult.canceled || directory === undefined) {
        return ok({ cancelled: true });
      }
      const result = await this.dependencies.projects.openOrInitializeFolder(directory, new Date(), projectType ?? 'editing');
      if (result === null) {
        return fail('INVALID_INPUT', 'The selected folder has a project file that could not be read, so it was left untouched.');
      }
      return ok({ cancelled: false, created: result.created, project: result.project });
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The project folder could not be opened.');
    }
  }

  async createEditVersion(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = parseOpenProjectInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The edit version payload was not valid.');
    try {
      return ok(await this.dependencies.projects.createEditVersion(input.projectId, async (projectId, assetId) =>
        (await this.dependencies.assets.openPlaybackSource(projectId, assetId))?.file ?? null));
    } catch (error: unknown) {
      return safeProjectError(error, 'FILE_WRITE_FAILED', 'The edit version could not be created.');
    }
  }

  async openProject(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = parseOpenProjectInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The project lookup payload was not valid.');
    }
    try {
      const project = await this.dependencies.projects.open(input.projectId);
      return project === null ? projectMissing(input.projectId) : ok(project);
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The project could not be opened.');
    }
  }

  async deleteProject(payload: unknown): Promise<ApiResponse<{ readonly deleted: boolean }>> {
    const input = parseDeleteProjectInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The project delete payload was not valid.');
    }
    try {
      const deleted = await this.dependencies.projects.delete(input.projectId);
      if (deleted) await this.dependencies.onProjectsDeleted?.([input.projectId]);
      return ok({ deleted });
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The project could not be deleted.');
    }
  }

  async deleteProjectEdits(payload: unknown): Promise<ApiResponse<DeleteProjectEditsResult>> {
    const input = parseDeleteProjectEditsInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The edit delete payload was not valid.');
    try {
      const result = await this.dependencies.projects.deleteEdits(input.rootProjectId, input.projectIds);
      if (result.deletedIds.length > 0) await this.dependencies.onProjectsDeleted?.(result.deletedIds);
      return ok(result);
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The edits could not be deleted.');
    }
  }

  async groupProjectEdits(payload: unknown): Promise<ApiResponse<{ readonly grouped: true }>> {
    const input = parseGroupProjectEditsInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The edit group payload was not valid.');
    try {
      await this.dependencies.projects.groupEdits(input);
      return ok({ grouped: true });
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The edits could not be grouped.');
    }
  }

  async starEdit(payload: unknown): Promise<ApiResponse<{ readonly starred: boolean }>> {
    const input = parseStarEditInput(payload);
    if (input === null || !this.dependencies.marks) return fail('INVALID_INPUT', 'The star payload was not valid.');
    try {
      await this.dependencies.marks.setStarred(input.projectId, input.starred);
      return ok({ starred: input.starred });
    } catch {
      return fail('FILE_WRITE_FAILED', 'The star could not be saved. Try again.');
    }
  }

  /** Every project that is closed now, edits included, so that no background work is done for them. */
  async setClosedProjects(payload: unknown): Promise<ApiResponse<{ readonly closed: number }>> {
    const ids = typeof payload === 'object' && payload !== null ? (payload as { readonly projectIds?: unknown }).projectIds : undefined;
    if (!Array.isArray(ids) || ids.length > 10_000 || !ids.every((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128)) return fail('INVALID_INPUT', 'The closed projects were not valid.');
    this.dependencies.onProjectsClosed?.(ids);
    return ok({ closed: ids.length });
  }

  /** Null when the edit has nothing to show yet. */
  async editPicture(payload: unknown): Promise<ApiResponse<{ readonly dataUrl: string | null }>> {
    const input = parseOpenProjectInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The edit picture payload was not valid.');
    try {
      return ok({ dataUrl: await this.dependencies.pictures?.get(input.projectId) ?? null });
    } catch {
      return fail('UNKNOWN_ERROR', 'The picture of this edit could not be made.');
    }
  }

  async renameProject(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = payload as { projectId?: unknown; name?: unknown } | undefined;
    if (typeof input?.projectId !== 'string' || typeof input.name !== 'string') {
      return fail('INVALID_INPUT', 'The project rename payload was not valid.');
    }
    try {
      return ok(await this.dependencies.projects.rename(input.projectId, input.name));
    } catch (error: unknown) {
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The project could not be renamed.');
    }
  }

  async importProjectAssets(payload: unknown): Promise<ApiResponse<ImportProjectAssetsResult>> {
    const input = parseImportProjectAssetsInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The media import payload was not valid.');
    }
    try {
      const dialogInput: ImportProjectAssetsDialogInput = input.acceptedKinds === undefined
        ? { extensions: supportedAssetDialogExtensions() }
        : { acceptedKinds: input.acceptedKinds, extensions: supportedAssetDialogExtensions(input.acceptedKinds) };
      const selectedFiles = await this.selectMediaFiles(dialogInput);
      if (selectedFiles.canceled) {
        return ok({ assets: [] });
      }
      return await this.importSelectedFiles(input, selectedFiles.filePaths);
    } catch (error: unknown) {
      return safeProjectError(error, 'FILE_WRITE_FAILED', 'Selected media could not be imported.');
    }
  }

  /** Files dropped from the system's file manager. The preload reads their paths; the page never sees them. */
  async importDroppedAssets(payload: unknown): Promise<ApiResponse<ImportProjectAssetsResult>> {
    const { filePaths, ...request } = (typeof payload === 'object' && payload !== null ? payload : {}) as { readonly filePaths?: unknown };
    const input = parseImportProjectAssetsInput(request);
    if (input === null || !Array.isArray(filePaths) || !filePaths.every((path): path is string => typeof path === 'string' && path.length > 0)) {
      return fail('INVALID_INPUT', 'Only files from this computer can be dropped here.');
    }
    return this.importSelectedFiles(input, filePaths);
  }

  private async importSelectedFiles(input: ImportProjectAssetsInput, filePaths: readonly string[]): Promise<ApiResponse<ImportProjectAssetsResult>> {
    try {
      assertAssetSelectionCount(filePaths.length, DEFAULT_ASSET_IMPORT_LIMITS);
      const imports = filePaths.map((sourcePath) => this.createSelectedAssetInput(input.projectId, input.acceptedKinds, sourcePath));
      const assets = await this.dependencies.assets.importMany(imports, undefined, this.dependencies.onImportProgress);
      this.dependencies.onAssetsImported?.(input.projectId, assets);
      return ok({ assets });
    } catch (error: unknown) {
      if (error instanceof AssetImportValidationError) {
        return fail('INVALID_INPUT', error.message);
      }
      return safeProjectError(error, 'FILE_WRITE_FAILED', 'Selected media could not be imported.');
    }
  }

  async removeAsset(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = parseGetAssetPlaybackUrlInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The remove file request was invalid.');
    try {
      return ok(await this.dependencies.projects.removeAsset(input.projectId, input.assetId));
    } catch (error) {
      return safeProjectError(error, 'FILE_WRITE_FAILED', 'The file could not be removed from the project.');
    }
  }

  async updateAssetMetadata(payload: unknown): Promise<ApiResponse<MediaAsset>> {
    const input = parseUpdateAssetMetadataInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The asset metadata payload was not valid.');
    }
    try {
      return ok(await this.dependencies.assets.updateMetadata(input));
    } catch (error: unknown) {
      if (error instanceof ProjectStoreError && error.message.startsWith('Asset ')) {
        return fail('ASSET_NOT_FOUND', 'The requested asset is not available.');
      }
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The asset metadata could not be updated.');
    }
  }

  async saveTimeline(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = parseSaveTimelineInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The timeline save payload was not valid.');
    }
    try {
      return ok(await this.dependencies.projects.saveTimeline(input.projectId, input.timeline));
    } catch (error: unknown) {
      if (error instanceof ProjectStoreError) {
        return fail('INVALID_INPUT', error.message);
      }
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The timeline could not be saved.');
    }
  }

  async saveAiProjectDocument(payload: unknown): Promise<ApiResponse<LocalProjectSnapshot>> {
    const input = parseSaveAiProjectDocumentInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The AI project document payload was not valid.');
    }
    try {
      return ok(await this.dependencies.projects.saveAiProjectDocument(input.projectId, input.ai));
    } catch (error: unknown) {
      if (error instanceof ProjectStoreError) {
        return fail('INVALID_INPUT', error.message);
      }
      return safeProjectError(error, 'UNKNOWN_ERROR', 'The AI project document could not be saved.');
    }
  }

  async getAssetPlaybackUrl(payload: unknown): Promise<ApiResponse<AssetPlaybackUrl>> {
    const input = parseGetAssetPlaybackUrlInput(payload);
    if (input === null) {
      return fail('INVALID_INPUT', 'The asset playback payload was not valid.');
    }
    const playbackSource = await this.resolveAssetPlaybackSource(input.projectId, input.assetId);
    return playbackSource === null
      ? fail('ASSET_NOT_FOUND', 'The requested asset is not available for playback.')
      : ok({ url: `${MEDIA_PLAYBACK_SCHEME}://playback/${input.projectId}/${input.assetId}` });
  }

  async getAssetSoundPeaks(payload: unknown): Promise<ApiResponse<readonly number[]>> {
    const input = parseGetAssetPlaybackUrlInput(payload);
    if (input === null) return fail('INVALID_INPUT', 'The asset sound payload was not valid.');
    try {
      const source = await this.resolveAssetPlaybackSource(input.projectId, input.assetId);
      if (source === null) return fail('ASSET_NOT_FOUND', 'The requested asset is not available.');
      return ok(await this.dependencies.readSoundPeaks?.(source.filePath) ?? []);
    } catch {
      return fail('UNKNOWN_ERROR', 'The sound of this file could not be read.');
    }
  }

  async resolveAssetPlaybackSource(projectId: string, assetId: string): Promise<AssetPlaybackSource | null> {
    return this.dependencies.assets.getPlaybackSource(projectId, assetId);
  }

  async openAssetPlaybackSource(projectId: string, assetId: string): Promise<OpenedAssetPlaybackSource | null> {
    return this.dependencies.assets.openPlaybackSource(projectId, assetId);
  }

  private createSelectedAssetInput(
    projectId: string,
    acceptedKinds: readonly MediaKind[] | undefined,
    sourcePath: string
  ): ImportAssetFromPathInput {
    const format = supportedAssetFormatForExtension(extname(sourcePath).toLowerCase(), acceptedKinds?.length === 1 ? acceptedKinds[0] : undefined);
    if (format === null || (acceptedKinds !== undefined && !acceptedKinds.includes(format.kind))) {
      throw new AssetImportValidationError(`"${basename(sourcePath)}" is not a supported file type for this import.`);
    }
    return {
      projectId,
      sourcePath,
      displayName: basename(sourcePath),
      kind: format.kind,
      mimeType: format.mimeType
    };
  }
}
