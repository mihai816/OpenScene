import { useState, type ReactElement } from 'react';

import { EditorMediaLibrary, type MediaLibraryAsset } from './workbench/EditorMediaLibrary';
import { formatBytes, formatDuration } from '../format';
import { countTimelineAssetUsage, DEFAULT_MEDIA_LIBRARY_FILTERS, mediaLibraryFiltersActive, mediaLibraryView, MEDIA_LIBRARY_SORTS, timelineUsesMediaAsset, type MediaLibraryFilters } from '../../../shared/mediaLibraryView';
import { rangesLength, usableRanges } from '../../../shared/leftOut';
import type { MediaAsset } from '../../../shared/timelineTypes';
import { useI18n, type Translate } from '../i18n';
import { ClipNoteLabel, ClipNotesBar, useClipNotes } from '../../../features/clip-notes/renderer/clipNotes';
import { ClipPicture } from './clipPicture';
import { mediaAssetReady } from './editorTimelineView';
import { TIMELINE_MEDIA_DRAG_TYPE } from './mediaAssetDrag';
import type { TimelineEditorController } from './useTimelineEditor';

type AssetBinProps = {
  readonly editor: TimelineEditorController;
  readonly filter?: 'audio';
  readonly filters: MediaLibraryFilters;
  readonly onFiltersChange: (filters: MediaLibraryFilters) => void;
  readonly placeLabel?: string;
  readonly onUseAsset?: (assetId: string) => void;
  readonly allowUnreadyPlacement?: boolean;
  readonly allowImportWithoutProject?: boolean;
};

function durationLabel(asset: MediaAsset, failureMessage: string | undefined, t: Translate): string {
  if (failureMessage !== undefined) return failureMessage;
  if (asset.kind === 'image') return asset.leftOut ? t('Left out') : 'Still image';
  if (asset.metadata === null) return 'Reading metadata';
  if (asset.leftOut) return t('{used} of {total} used', { used: formatDuration(rangesLength(usableRanges(asset))), total: formatDuration(asset.metadata.durationMs) });
  return formatDuration(asset.metadata.durationMs);
}

export function AssetBin({ editor, filter, filters, onFiltersChange, placeLabel, onUseAsset, allowUnreadyPlacement, allowImportWithoutProject }: AssetBinProps): ReactElement {
  const { t } = useI18n();
  const project = editor.project;
  const usage = project === null ? new Map<string, number>() : countTimelineAssetUsage(project.timeline);
  const kind = filter ?? 'video';
  const clipNotes = useClipNotes(filter === undefined ? project?.id ?? null : null);
  const availableAssets = project?.assets.filter((asset) => asset.kind === kind) ?? [];
  const visibleAssets = mediaLibraryView(availableAssets, { ...filters, usage, durationMs: (asset) => asset.metadata?.durationMs ?? null });
  const assets: MediaLibraryAsset[] = visibleAssets.map((asset) => ({
    id: asset.id,
    displayName: asset.displayName,
    kind: asset.kind,
    byteLabel: formatBytes(asset.byteLength),
    durationLabel: durationLabel(asset, editor.metadataProbeFailuresByAssetId[asset.id], t),
    usageCount: usage.get(asset.id) ?? 0,
    ready: mediaAssetReady(asset),
    ...(clipNotes.status?.notes[asset.id] ? { note: <ClipNoteLabel note={clipNotes.status.notes[asset.id]!} onCorrect={what => clipNotes.correct(asset.id, what)} onAgain={() => clipNotes.act('again', asset.id)} /> } : {}),
    ...(project !== null && asset.kind === 'video' ? { picture: <ClipPicture projectId={project.id} assetId={asset.id} durationMs={asset.metadata?.durationMs ?? null} /> } : {}),
    ...(editor.metadataProbeFailuresByAssetId[asset.id] === undefined ? {} : { failureMessage: editor.metadataProbeFailuresByAssetId[asset.id] })
  }));

  return <>
  <EditorMediaLibrary
    status={filter === undefined ? <ClipNotesBar {...clipNotes} always /> : null}
    mode={filter === 'audio' ? 'audio' : 'media'}
    hasProject={project !== null}
    busy={editor.isBusy}
    availableCount={availableAssets.length}
    assets={assets}
    filters={filters}
    filtersActive={mediaLibraryFiltersActive(filters)}
    defaultFilters={DEFAULT_MEDIA_LIBRARY_FILTERS}
    sortOptions={MEDIA_LIBRARY_SORTS}
    selectedAssetId={editor.selectedAssetId}
    onFiltersChange={onFiltersChange}
    onImport={() => { void editor.importAssets([kind], { placeFirstVideo: true }); }}
    onDropFiles={(files) => { void editor.importAssets(undefined, { files, placeFirstVideo: true }); }}
    {...(filter === undefined ? { onImportReference: () => { void editor.importAssets(['image']); } } : {})}
    onSelect={(assetId) => {
      editor.setSelectedAssetId(assetId);
      editor.setSelectedClipId('');
    }}
    {...(placeLabel === undefined ? {} : { placeLabel })}
    {...(onUseAsset === undefined ? { placeLabel: 'Add to end', onPlaceOnNewTrack: editor.placeSelectedAssetOnNewTrack } : {})}
    {...(allowUnreadyPlacement === undefined ? {} : { allowUnreadyPlacement })}
    {...(allowImportWithoutProject === undefined ? {} : { allowImportWithoutProject })}
    onPlace={onUseAsset === undefined ? editor.placeSelectedAsset : () => onUseAsset(editor.selectedAssetId)}
    onActivateAsset={onUseAsset ?? ((assetId) => { void editor.placeAssetOnTimeline(assetId); })}
    onRetry={editor.retryAssetMetadataProbe}
    onRemove={assetId => { void editor.removeAsset(assetId); }}
    removalBlocked={project !== null && timelineUsesMediaAsset(project.timeline, editor.selectedAssetId)}
    onAssetDragStart={(event, assetId) => {
      event.dataTransfer.setData(TIMELINE_MEDIA_DRAG_TYPE, JSON.stringify({ kind: 'asset', assetId }));
      event.dataTransfer.effectAllowed = 'copy';
    }}
  />
  </>;
}
