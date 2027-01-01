import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import type { AssetImportProgress } from '../../../shared/assetImportProgress';
import { mergeImportedAssets } from '../../../shared/projectAssetMerge';
import type { LocalProjectSnapshot, MediaKind } from '../../../shared/timelineTypes';
import { errorMessage, type StatusMessage } from '../appTypes';
import { projectAssetImportFailureMessage } from './projectAssetImportFeedback';

type ProjectAssetImportState = {
  readonly project: LocalProjectSnapshot | null;
  readonly createProjectForImport?: () => Promise<LocalProjectSnapshot | null>;
  readonly onVideoImported?: (projectId: string, assetId: string) => void;
  readonly setIsBusy: Dispatch<SetStateAction<boolean>>;
  readonly setProject: Dispatch<SetStateAction<LocalProjectSnapshot | null>>;
  readonly setSelectedAssetId: Dispatch<SetStateAction<string>>;
  readonly setStatusMessage: Dispatch<SetStateAction<StatusMessage>>;
};

type PendingImportPresentation = {
  readonly projectId: string;
  readonly selectedAssetId: string | null;
  readonly statusMessage: StatusMessage;
};


export function useProjectAssetImports({ project, createProjectForImport, onVideoImported, setIsBusy, setProject, setSelectedAssetId, setStatusMessage }: ProjectAssetImportState) {
  const [importProgress, setImportProgress] = useState<AssetImportProgress | null>(null);
  const [presentationVersion, setPresentationVersion] = useState(0);
  const pendingPresentationRef = useRef<PendingImportPresentation | null>(null);

  useEffect(() => {
    const pendingPresentation = pendingPresentationRef.current;
    if (pendingPresentation === null) return;
    pendingPresentationRef.current = null;
    if (project?.id !== pendingPresentation.projectId) return;
    if (pendingPresentation.selectedAssetId !== null) setSelectedAssetId(pendingPresentation.selectedAssetId);
    setStatusMessage(pendingPresentation.statusMessage);
  }, [presentationVersion, project?.id, setSelectedAssetId, setStatusMessage]);

  const presentProjectImport = useCallback((presentation: PendingImportPresentation) => {
    pendingPresentationRef.current = presentation;
    setPresentationVersion((current) => current + 1);
  }, []);

  const mergeAssetsIntoProject = useCallback((projectId: string, importedAssets: LocalProjectSnapshot['assets']) => {
    setProject((current) => current === null || current.id !== projectId ? current : { ...current, assets: mergeImportedAssets(current.assets, importedAssets) });
  }, [setProject]);

  const importAssets = useCallback(async (acceptedKinds?: readonly MediaKind[], options?: { readonly placeFirstVideo?: boolean; readonly files?: readonly File[] }) => {
    const targetProject = project ?? await createProjectForImport?.();
    if (targetProject == null) return;
    const projectId = targetProject.id;
    setIsBusy(true);
    // Said from the first file on. Nothing is shown while the files are still being chosen.
    const unfollow = window.videoTool.onAssetImportProgress?.(progress => { if (progress.projectId === projectId) setImportProgress(progress); });
    const input = acceptedKinds === undefined ? { projectId } : { projectId, acceptedKinds };
    let response: Awaited<ReturnType<typeof window.videoTool.importProjectAssets>>;
    try {
      response = await (options?.files ? window.videoTool.importDroppedAssets(projectId, options.files) : window.videoTool.importProjectAssets(input));
    } catch (error: unknown) {
      presentProjectImport({ projectId, selectedAssetId: null, statusMessage: { tone: 'danger', text: projectAssetImportFailureMessage(error) } });
      return;
    } finally {
      unfollow?.();
      setImportProgress(null);
      setIsBusy(false);
    }
    if (response.ok) {
      const importedAssetId = response.value.assets[0]?.id ?? null;
      if (options?.placeFirstVideo) {
        const video = response.value.assets.find((asset) => asset.kind === 'video');
        if (video !== undefined) onVideoImported?.(projectId, video.id);
      }
      mergeAssetsIntoProject(projectId, response.value.assets);
      presentProjectImport({ projectId, selectedAssetId: importedAssetId, statusMessage: { tone: 'success', text: response.value.assets.length === 0 ? 'Import canceled.' : `Imported ${response.value.assets.length} asset(s).` } });
      return response.value.assets;
    }
    presentProjectImport({ projectId, selectedAssetId: null, statusMessage: { tone: 'danger', text: errorMessage(response.error) } });
  }, [createProjectForImport, mergeAssetsIntoProject, onVideoImported, presentProjectImport, project, setIsBusy]);

  return { importAssets, importProgress, mergeAssetsIntoProject };
}
