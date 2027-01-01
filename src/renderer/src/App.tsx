import { useI18n } from './i18n';
import { ImportProgress } from './editor/ImportProgress';
import { releaseProject } from './releaseProject';
import { readActiveVideo, readClosedProjects, writeActiveVideo, writeClosedProjects } from './workspaceRestore';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import { timelineSummary } from '../../shared/timelineLogic';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import type { AgentChatRestoreRequest } from './AgentChatContext';
import { AppShell } from './AppShell';
import { OPEN_SETTINGS_EVENT } from './openSettings';
import { ProjectSidebar } from './ProjectSidebar';
import { ProductionStudio, type ProductionMode } from './ProductionStudio';
import { SidebarIcon } from './SidebarIcon';
import { EditVersionTabs } from './EditVersionTabs';
import { Button } from '../components/ui';
import type { RequestedShortsContext } from '../../features/shorts/renderer/RequestedShortsReview';
import { RequestedShortsWorkflow } from '../../features/shorts/renderer/RequestedShortsWorkflow';
import { offerEditorGuide } from './guide/editorGuidePreference';
import { FirstRunOnboarding } from './FirstRunOnboarding';
import { SettingsWorkspace, type SettingsSectionId } from './SettingsWorkspace';
import { popPageHistory, pushPageHistory } from './appNavigationHistory';
import type { AppPageId } from './appPages';
import { APP_PAGE_BY_ID, getDefaultAppPageId, isProjectRequiredPageId, isWorkspacePageId } from './appPages';
import type { AppWorkspaceId } from './appWorkspaces';
import { APP_WORKSPACES, getDefaultAppWorkspaceId } from './appWorkspaces';
import { AssetMetadataProbeHost } from './editor/AssetMetadataProbeHost';
import { TimelineEditor, type EditorViewMode } from './editor/TimelineEditor';
import { useTimelineEditor } from './editor/useTimelineEditor';
import { readFirstRunOnboardingCompletion, resetFirstRunOnboardingCompletion, writeFirstRunOnboardingCompletion } from './firstRunOnboardingPreference';

const [EDIT_WORKSPACE] = APP_WORKSPACES;
const CLOSED_EDIT_TABS_KEY = 'openscene-closed-edit-version-tabs';

function readClosedEditTabs(): readonly string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CLOSED_EDIT_TABS_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}
const EDITOR_MODES = [
  { view: 'shorts', label: '채팅' },
  { view: 'timeline', label: '편집' },
  { view: 'canvas', label: '노드' }
] as const satisfies readonly { view: EditorViewMode; label: string }[];

export function App(): ReactElement {
  const { t } = useI18n();
  const editor = useTimelineEditor();
  const [savedVideo] = useState(readActiveVideo);
  const [restoringVideo, setRestoringVideo] = useState(savedVideo !== null);
  const [editorView, setEditorView] = useState<EditorViewMode>(savedVideo?.view ?? 'shorts');
  const [productionMode, setProductionMode] = useState<ProductionMode | null>(null);
  const projectId = editor.project?.id ?? null;
  const [previewSelection, setPreviewSelection] = useState<{ projectId: string; source: boolean } | null>(null);
  const reopenProject = useRef(editor.openProject);
  reopenProject.current = editor.openProject;
  useEffect(() => {
    if (savedVideo === null) return;
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      try {
        await reopenProject.current(savedVideo.projectId, { isCurrent: () => active });
      } finally {
        if (active) setRestoringVideo(false);
      }
    });
    return () => { active = false; };
  }, [savedVideo]);
  const sourcePreview = previewSelection?.projectId === projectId && previewSelection.source;
  const rootEditId = editor.project?.editVersion?.rootProjectId ?? projectId;
  const refreshProjects = editor.refreshProjects;
  // The list shows what an edit became, so it is read again once the edit is left.
  const listedProjectId = useRef(projectId);
  useEffect(() => {
    if (listedProjectId.current !== null && listedProjectId.current !== projectId) void refreshProjects();
    listedProjectId.current = projectId;
  }, [projectId, refreshProjects]);
  // The open edit is ahead of the saved list.
  const listedProjects = useMemo(() => {
    const open = editor.project;
    return open === null ? editor.projects : editor.projects.map(item => item.id === open.id ? { ...item, updatedAt: open.updatedAt, ...timelineSummary(open.timeline) } : item);
  }, [editor.project, editor.projects]);
  useEffect(() => {
    if (!restoringVideo) writeActiveVideo(projectId === null ? null : { projectId, source: false, view: editorView });
  }, [restoringVideo, projectId, editorView]);
  const setSourcePreview = useCallback((source: boolean) => {
    setPreviewSelection(projectId !== null ? { projectId, source } : null);
  }, [projectId]);
  const [closedProjects, setClosedProjects] = useState(readClosedProjects);
  // An edit whose original is gone stands for its project.
  const openRootId = editor.projects.some(item => item.id === rootEditId) ? rootEditId : projectId;
  // However a project is opened, it is back in the list.
  useEffect(() => {
    if (openRootId !== null) setClosedProjects(current => current.includes(openRootId) ? current.filter(id => id !== openRootId) : current);
  }, [openRootId]);
  useEffect(() => { writeClosedProjects(closedProjects); }, [closedProjects]);
  // Nothing is done in the background for a closed project. Said only once the projects are known: before that, their edits are not.
  const closedWithEdits = editor.projects.length === 0 ? null
    : JSON.stringify(editor.projects.filter(item => closedProjects.includes(item.id) || closedProjects.includes(item.editVersion?.rootProjectId ?? '')).map(item => item.id));
  useEffect(() => {
    if (closedWithEdits !== null) void window.videoTool.setClosedProjects?.({ projectIds: JSON.parse(closedWithEdits) as string[] }).catch(() => undefined);
  }, [closedWithEdits]);
  const [closedEditTabs, setClosedEditTabs] = useState(readClosedEditTabs);
  const editTabNavigation = useRef(false);
  const [treeExportId, setTreeExportId] = useState<string | null>(null);
  const [editTabPending, setEditTabPending] = useState(false);
  const [navigationError, setNavigationError] = useState('');
  const [dismissedStatus, setDismissedStatus] = useState<typeof editor.statusMessage | null>(null);
  const statusAlert = editor.statusMessage !== dismissedStatus && (editor.statusMessage?.tone === 'danger' || editor.statusMessage?.tone === 'warning')
    ? editor.statusMessage.text : '';

  useEffect(() => {
    try {
      window.localStorage.setItem(CLOSED_EDIT_TABS_KEY, JSON.stringify(closedEditTabs));
    } catch {
      // Tab visibility remains usable when local storage is unavailable.
    }
  }, [closedEditTabs]);
  const projectPickerPending = useRef(false);
  const [activePageId, setActivePageId] = useState<AppPageId>(() => getDefaultAppPageId());
  const [settingsSectionId, setSettingsSectionId] = useState<SettingsSectionId>('providers');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<AppWorkspaceId>(() => getDefaultAppWorkspaceId());
  const [showFirstRunOnboarding, setShowFirstRunOnboarding] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !readFirstRunOnboardingCompletion(window.localStorage).completed;
  });
  const pagePanelRefs = useRef<Partial<Record<AppPageId, HTMLElement>>>({});
  const pendingFocusPageRef = useRef<AppPageId | null>(null);
  const [chatRestoreRequest, setChatRestoreRequest] = useState<AgentChatRestoreRequest | null>(null);
  const shortsReviewActivationRef = useRef(0);
  const [shortsReview, setShortsReview] = useState<{
    readonly context: RequestedShortsContext;
    readonly visible: boolean;
    readonly activationId: number;
  } | null>(null);
  const [pageHistory, setPageHistory] = useState<readonly AppPageId[]>([]);
  const activePage = APP_PAGE_BY_ID[activePageId];
  const activeProjectContext = useMemo<EditAgentProjectContext | null>(() => {
    if (editor.project === null) return null;
    const claimedRoot = editor.project.editVersion?.rootProjectId;
    const rootProjectId =
      claimedRoot && editor.projects.some(project => project.id === claimedRoot)
        ? claimedRoot
        : editor.project.id;

    return {
      projectId: editor.project.id,
      rootProjectId,
      familyProjectIds: editor.projects
        .filter(project => project.id === rootProjectId || project.editVersion?.rootProjectId === rootProjectId)
        .map(project => project.id),
      chatTab: 'edit',
      name: editor.project.name,
      assetCount: editor.project.assets.length,
      trackCount: editor.project.timeline.tracks.length
    };
  }, [editor.project, editor.projects]);

  const setPagePanelRef = useCallback((pageId: AppPageId) => (element: HTMLElement | null): void => {
    if (element === null) {
      delete pagePanelRefs.current[pageId];
      return;
    }

    pagePanelRefs.current[pageId] = element;
  }, []);

  const focusPagePanel = useCallback((pageId: AppPageId): void => {
    window.requestAnimationFrame(() => {
      pagePanelRefs.current[pageId]?.focus();
    });
  }, []);

  const requestPageFocus = useCallback((pageId: AppPageId): void => {
    pendingFocusPageRef.current = pageId;
  }, []);

  const hasActiveProject = editor.project !== null;

  const navigateToPage = useCallback((pageId: AppPageId): void => {
    if (pageId === activePageId) {
      focusPagePanel(pageId);
      return;
    }

    setPageHistory((current) => pushPageHistory(current, activePageId));
    requestPageFocus(pageId);
    setActivePageId(pageId);
  }, [activePageId, focusPagePanel, requestPageFocus]);
  useEffect(() => {
    const open = (event: Event): void => { setSettingsSectionId((event as CustomEvent<SettingsSectionId>).detail); navigateToPage('settings'); };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, [navigateToPage]);

  const navigateBack = useCallback((): void => {
    const { target, rest } = popPageHistory(pageHistory);
    if (target === null) return;
    setPageHistory(rest);
    // Same guard as forward navigation: a project-required page in history
    // becomes Projects when the project is gone.
    const resolved = isProjectRequiredPageId(target) && editor.project === null ? 'projects' : target;
    requestPageFocus(resolved);
    if (isWorkspacePageId(resolved)) setActiveWorkspaceId(resolved);
    setActivePageId(resolved);
  }, [editor.project, pageHistory, requestPageFocus]);

  const setActivePage = useCallback((pageId: AppPageId): void => {
    if (pageId === 'projects') {
      if (projectPickerPending.current) return;
      projectPickerPending.current = true;
      void (async () => {
        try {
          if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
          const opened = await editor.openProjectFolder('editing');
          if (opened) { setPreviewSelection(null); navigateToPage('edit'); }
        } finally { projectPickerPending.current = false; }
      })();
      return;
    }
    if (isProjectRequiredPageId(pageId) && !hasActiveProject) {
      navigateToPage('edit');
      return;
    }

    navigateToPage(pageId);
  }, [editor, hasActiveProject, navigateToPage]);


  const completeFirstRunOnboarding = useCallback((): void => {
    writeFirstRunOnboardingCompletion(window.localStorage);
    setShowFirstRunOnboarding(false);
    offerEditorGuide();
  }, []);

  const replayFirstRunOnboarding = useCallback((): void => {
    resetFirstRunOnboardingCompletion(window.localStorage);
    setShowFirstRunOnboarding(true);
  }, []);

  useEffect(() => {
    const pendingFocusPageId = pendingFocusPageRef.current;
    if (pendingFocusPageId === null || pendingFocusPageId !== activePageId) return;

    pendingFocusPageRef.current = null;
    focusPagePanel(activePageId);
  }, [activePageId, focusPagePanel]);

  useEffect(() => {
    // If the active project disappears (deleted or failed to load) while on a
    // project-required page, keep the natural intake visible.
    if (hasActiveProject || !isProjectRequiredPageId(activePageId)) return;

    navigateToPage('edit');
  }, [activePageId, hasActiveProject, navigateToPage]);

  const removeProject = useCallback(async (projectId: string): Promise<boolean> => {
    // Removing the open project has to clear the editor too, which
    // deleteCurrentProject already does; other rows only need the store call.
    if (editor.project?.id === projectId) {
      return await editor.deleteCurrentProject();
    } else {
      const response = await window.videoTool.deleteProject({ projectId });
      if (!response.ok || !response.value.deleted) return false;
      await editor.refreshProjects();
      return true;
    }
  }, [editor]);

  const clearChatRestoreRequest = useCallback((): void => {
    setChatRestoreRequest(null);
  }, []);

  const openShortsReview = useCallback((sourceProjectId: string, jobId: string): void => {
    if (editor.project === null) return;
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => ({
      context:
        current?.context.sourceProjectId === sourceProjectId && current.context.jobId === jobId
          ? current.context
          : { sourceProjectId, jobId },
      visible: true,
      activationId
    }));
    navigateToPage('edit');
  }, [editor.project, navigateToPage]);

  const closeShortsReview = useCallback((): void => {
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => (current === null ? null : { ...current, visible: false, activationId }));
  }, []);

  const reopenShortsReview = useCallback((): void => {
    const activationId = ++shortsReviewActivationRef.current;
    setShortsReview((current) => (current === null ? null : { ...current, visible: true, activationId }));
  }, []);

  const invalidateShortsReview = useCallback((): void => {
    shortsReviewActivationRef.current += 1;
    setShortsReview(null);
  }, []);

  useEffect(() => {
    if (editor.project !== null) return;
    shortsReviewActivationRef.current += 1;
    setShortsReview(null);
  }, [editor.project]);

  const workspaceIsVisible = isWorkspacePageId(activePageId);
  /**
   * There is one editor, so the timeline in memory belongs to whichever project
   * is open. Persist unsaved work before loading the next one rather than
   * dropping it on a click.
   */
  const selectProject = useCallback(async (projectId: string): Promise<void> => {
    if (editor.project?.id === projectId) { setPreviewSelection(null); navigateToPage('edit'); return; }
    if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
    const opened = await editor.openProject(projectId);
    if (opened) { setPreviewSelection(null); navigateToPage('edit'); }
  }, [editor, navigateToPage]);

  const editVersions = editor.projects
    .filter(item => item.id === rootEditId || item.editVersion?.rootProjectId === rootEditId)
    .map(item => ({ id: item.id, number: item.editVersion?.number ?? 1, label: item.editVersion === undefined ? t('편집 1') : item.name }));
  if (editor.project && !editVersions.some(item => item.id === projectId)) {
    editVersions.push({ id: editor.project.id, number: editor.project.editVersion?.number ?? 1, label: editor.project.editVersion ? editor.project.name : t('편집 1') });
  }
  editVersions.sort((left, right) => left.number - right.number || left.id.localeCompare(right.id));

  const withEditTabNavigation = async (navigate: () => Promise<void>): Promise<void> => {
    if (editTabNavigation.current || editor.isBusy || editor.isSavingTimeline) return;
    editTabNavigation.current = true;
    setEditTabPending(true);
    try {
      setNavigationError('');
      await navigate();
    } catch {
      setNavigationError('편집본을 열거나 저장하지 못했습니다.');
    } finally {
      editTabNavigation.current = false;
      setEditTabPending(false);
    }
  };

  const openEditTab = async (id: string): Promise<boolean> => {
    if (editor.hasUnsavedTimeline && projectId !== id && !await editor.saveTimeline()) return false;
    if (projectId !== id) {
      const navigation = editor.prepareProjectNavigation();
      if (!await navigation.openProject(id, () => editTabNavigation.current)) return false;
    }
    setPreviewSelection({ projectId: id, source: false });
    setClosedEditTabs(current => current.filter(closed => closed !== id));
    navigateToPage('edit');
    return true;
  };

  const removeEdits = async (rootId: string, ids: readonly string[]): Promise<boolean> => {
    let removed = false;
    await withEditTabNavigation(async () => {
      // Leave an open edit before its files go, so nothing saves to it or holds its media.
      if (projectId !== null && ids.includes(projectId) && !await openEditTab(rootId)) return;
      const response = await window.videoTool.deleteProjectEdits({ rootProjectId: rootId, projectIds: ids });
      await editor.refreshProjects();
      if (!response.ok) return;
      const { deletedIds, failedIds } = response.value;
      setClosedEditTabs(current => current.filter(closed => !deletedIds.includes(closed)));
      removed = failedIds.length === 0;
    });
    return removed;
  };

  const openVideoWorkspace = (id: string, view: EditorViewMode | 'export'): void => {
    void withEditTabNavigation(async () => {
      if (await openEditTab(id)) {
        setProductionMode(null);
        setEditorView(view === 'export' ? 'timeline' : view);
        if (view === 'export') setTreeExportId(id);
      }
    });
  };

  const markClosed = (id: string): void => setClosedProjects(current => [id, ...current.filter(closed => closed !== id)]);
  /** False when its last changes could not be saved, and then it stays open. */
  const leaveProject = async (): Promise<boolean> => {
    if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return false;
    releaseProject(editor.closeProject);
    return true;
  };

  const closeEditTab = async (id: string): Promise<void> => {
    if (projectId === id) {
      const next = editVersions.find(version => version.id !== id && !closedEditTabs.includes(version.id));
      if (next) {
        if (!await openEditTab(next.id)) return;
      } else {
        // Nothing of the project is open any more, so the project is closed.
        if (!await leaveProject()) return;
        if (openRootId !== null) markClosed(openRootId);
      }
    }
    setClosedEditTabs(current => current.includes(id) ? current : [...current, id]);
  };

  /**
   * A closed project is gone from the list until it is opened again from Recent. Its edits belong to it, so it is left
   * from whichever of them is open. Closing an edit closes its tab.
   */
  const closeFromSidebar = async (id: string): Promise<void> => {
    const original = editor.projects.find(item => item.id === id)?.editVersion?.rootProjectId;
    if (original !== undefined && editor.projects.some(item => item.id === original)) { await closeEditTab(id); return; }
    if (id === openRootId) {
      if (!await leaveProject()) return;
      navigateToPage('edit');
    }
    markClosed(id);
  };

  return (
      <AppShell
        exportEditor={editor}
        treeExportId={treeExportId}
        onTreeExportHandled={() => setTreeExportId(null)}
        editorTabs={productionMode === null && workspaceIsVisible && projectId !== null && <EditVersionTabs
          activeId={projectId} versions={editVersions} closedIds={closedEditTabs}
          busy={editTabPending || editor.isBusy || editor.isSavingTimeline}
          onSelect={id => { void withEditTabNavigation(async () => { await openEditTab(id); }); }}
          onClose={id => { void withEditTabNavigation(() => closeEditTab(id)); }}
          onCreate={() => { void withEditTabNavigation(async () => {
            const id = await editor.createEditVersion();
            if (id !== null) setPreviewSelection({ projectId: id, source: false });
          }); }}
        />}
        sidebar={<>
          <nav className="desktop-editor-modes desktop-workspace-menu" aria-label={t('Production')}>
            {([
              { mode: null, label: 'Video editing', icon: 'timeline' },
              { mode: 'people', label: 'Remove people', icon: 'people' },
              { mode: 'reelTemplates', label: 'Make a reel', icon: 'reelTemplates' },
              { mode: 'shortStudio', label: 'Shorts editing', icon: 'shortStudio' },
              { mode: 'shotStudio', label: 'Generate video', icon: 'shotStudio' }
            ] as const).map(({ mode, label, icon }) => (
              <div className="desktop-workspace-menu__group" key={label}>
                <Button variant="navigation" size="sm" aria-expanded={mode === null ? workspaceIsVisible && productionMode === null : undefined}
                  aria-current={workspaceIsVisible && productionMode === mode ? 'page' : undefined}
                  disabled={editor.isBusy} onClick={() => {
                    setProductionMode(mode);
                    if (mode === null) { setSourcePreview(false); setEditorView('timeline'); }
                    navigateToPage('edit');
                  }}>
                  <SidebarIcon name={icon} /><span>{t(label)}</span>
                </Button>
                {workspaceIsVisible && mode === null && productionMode === null && <div className="desktop-workspace-menu__children" data-guide="views">
                  {EDITOR_MODES.map(({ view, label: viewLabel }) => (
                    <Button key={view} variant="navigation" size="sm" aria-pressed={editorView === view}
                      disabled={editor.isBusy} onClick={() => {
                        if (view === 'timeline') setSourcePreview(false);
                        setEditorView(view);
                      }}>
                      <SidebarIcon name={view} /><span>{t(viewLabel)}</span>
                    </Button>
                  ))}
                </div>}
              </div>
            ))}
          </nav>
          <ProjectSidebar projects={listedProjects} closedProjectIds={closedProjects} activeProjectId={editor.project?.id ?? null} busy={editor.isBusy}
            editTabPending={editTabPending || editor.isSavingTimeline}
            onExportVideo={id => { void withEditTabNavigation(async () => {
              if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return;
              const navigation = editor.prepareProjectNavigation();
              if (id !== projectId && !await navigation.openProject(id, () => editTabNavigation.current)) return;
              setPreviewSelection({ projectId: id, source: false });
              setClosedEditTabs(current => current.filter(closed => closed !== id));
              navigateToPage('edit');
              setTreeExportId(id);
            }); }}
            onOpenVideo={openVideoWorkspace}
            onOpenVideoChat={tab => openVideoWorkspace(tab.projectId, productionMode === null ? editorView : 'timeline')}
            onSelect={id => { void selectProject(id); }} onOpen={() => setActivePage('projects')}
            onOpenChat={() => { setProductionMode(null); setSourcePreview(false); setEditorView('shorts'); navigateToPage('edit'); }}
            onCreate={async name => { if (editor.hasUnsavedTimeline && !await editor.saveTimeline()) return false; const created = await editor.createProject(name); if (created) { setProductionMode(null); setEditorView('shorts'); navigateToPage('edit'); } return created; }}
            onRename={async (id, name) => { if (id === editor.project?.id) return await editor.renameProject(name); const response = await window.videoTool.renameProject({ projectId: id, name }); if (!response.ok) return false; await editor.refreshProjects(); return true; }}
            onCloseProject={id => { void withEditTabNavigation(() => closeFromSidebar(id)); }} onRemove={removeProject}
            onRemoveEdits={removeEdits}
            onStarEdit={async (id, starred) => { const response = await window.videoTool.starEdit({ projectId: id, starred }); await editor.refreshProjects(); return response.ok; }}
            onGroupEdits={async input => { const response = await window.videoTool.groupProjectEdits(input); await editor.refreshProjects(); return response.ok; }} />
          {editor.project && (
            <RequestedShortsWorkflow
              editor={editor}
              active={workspaceIsVisible}
              reviewContext={shortsReview?.context ?? null}
              reviewVisible={shortsReview?.visible ?? false}
              reviewActivationId={shortsReview?.activationId ?? 0}
              onCloseReview={closeShortsReview}
              onReopenReview={reopenShortsReview}
              onInvalidateReview={invalidateShortsReview}
              onEdit={() => { setProductionMode(null); setSourcePreview(false); setEditorView('timeline'); navigateToPage('edit'); }}
            />
          )}
        </>}
        inlineAgentChat={productionMode !== null || editorView === 'shorts'}
        productionLayout={productionMode !== null}
        nodeEditor={productionMode === null && editorView === 'canvas'}
        onOpenEditorView={view => {
          setProductionMode(null);
          if (view === 'timeline') setSourcePreview(false);
          setEditorView(view === 'chat' ? 'shorts' : view);
        }}
        activePage={activePage}
        hasActiveProject={hasActiveProject}
        onPageChange={setActivePage}
        onOpenSettingsSection={sectionId => {
          setSettingsSectionId(sectionId);
          setActivePage('settings');
        }}
        activeProjectContext={activeProjectContext}
        hasUnsavedTimeline={editor.hasUnsavedTimeline}
        contentRevision={editor.contentRevision}
        contentFingerprint={editor.contentFingerprint}
        prepareAgentProject={() => editor.hasUnsavedTimeline ? editor.saveTimeline() : Promise.resolve(true)}
        studioLayout={false}
        activeProjectId={editor.project?.id ?? null}
        chatRestoreRequest={chatRestoreRequest}
        onChatRestoreHandled={clearChatRestoreRequest}
        canNavigateBack={pageHistory.length > 0}
        onNavigateBack={navigateBack}
        onOpenShortsReview={openShortsReview}
        onOpenVideoResult={openVideoWorkspace}
      >
      <div className="app-page-stack">
          <ImportProgress progress={editor.importProgress} />
          {(navigationError || statusAlert) && <div className="desktop-navigation-error">
            <p role="alert">{t(navigationError || statusAlert)}</p>
            <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Dismiss message')} title={t('Dismiss message')}
              onClick={() => { if (navigationError) setNavigationError(''); else setDismissedStatus(editor.statusMessage); }}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="m4 4 8 8m0-8-8 8" /></svg>
            </Button>
          </div>}
          <section className={productionMode === null ? "app-stack local-edit-bay" : "production-page"} hidden={!workspaceIsVisible}
            id={EDIT_WORKSPACE.panelId} ref={setPagePanelRef('edit')} role="region" aria-label="Editing workspace" tabIndex={-1}>
            {productionMode !== null && workspaceIsVisible && <ProductionStudio
              editor={editor} mode={productionMode} onOpenResult={openVideoWorkspace} onOpenReels={() => setProductionMode('reelTemplates')} onMakeReel={id => { void withEditTabNavigation(async () => { if (await openEditTab(id)) setProductionMode('reelTemplates'); }); }} onOpenGenerationSettings={() => {
                setSettingsSectionId('video-generation'); navigateToPage('settings');
              }} />}
            {/* The timeline editor reads the length of new files itself. On the other pages nothing else would. */}
            {productionMode !== null && <AssetMetadataProbeHost failuresByAssetId={editor.metadataProbeFailuresByAssetId} onMetadata={editor.updateAssetMetadata} onProbeFailure={editor.reportMetadataProbeFailure}
              project={editor.project} retryRevisionsByAssetId={editor.metadataProbeRetryRevisionsByAssetId} />}
            {productionMode === null && <TimelineEditor editor={editor} useDesktopChrome sourcePreview={sourcePreview} onSourcePreviewChange={setSourcePreview} editorView={editorView} onEditorViewChange={setEditorView} active={workspaceIsVisible} onOpenSettings={() => setActivePage('settings')}
              onProjects={() => setActivePage('projects')} onSelectProject={(id) => { void selectProject(id); }} />}
          </section>
          <section
            aria-labelledby="settings-title"
            className="app-page app-page--settings"
            hidden={activePageId !== 'settings'}
            id="app-page-panel-settings"
            ref={setPagePanelRef('settings')}
            role="region"
            tabIndex={-1}
          >
            <SettingsWorkspace onReplayFirstRunOnboarding={replayFirstRunOnboarding}
              activeSectionId={settingsSectionId} onSectionChange={setSettingsSectionId} visible={activePageId === 'settings'}
              onBack={() => pageHistory.length > 0 ? navigateBack() : setActivePage('edit')} />
          </section>
      </div>
      {showFirstRunOnboarding && <FirstRunOnboarding onComplete={completeFirstRunOnboarding} />}
      </AppShell>
  );
}
