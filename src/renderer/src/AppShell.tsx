import type { OpenVideoResult } from './VideoResultActions';
import { ProviderUsageBar } from './ProviderUsageBar';
import { useI18n } from './i18n';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../components/ui';
import type { SettingsSectionId } from './SettingsWorkspace';
import { isWorkspacePageId, type AppPage, type AppPageId } from './appPages';
import { AgentChatPanel } from './AgentChatPanel';
import type { ProjectTab } from './projectTabs';
import { AgentChatProvider, useAgentChat, type AgentChatRestoreRequest } from './AgentChatContext';
import { projectAssetReference } from './editor/mediaAssetDrag';
import { readChatDraft, writeChatDraft } from './agentChatDraft';
import { ApplicationMenuProvider } from './ApplicationMenuContext';
import { ApplicationMenuBar } from './ApplicationMenuBar';
import { ExportPanel } from './editor/ExportPanel';
import { TimelineEditorLeftDock } from './editor/TimelineEditorLeftDock';
import { ChatPreviewSplitter, EditorLeftDockSplitter } from './editor/TimelineEditorLayoutControls';
import { clampEditorLeftDockWidth, setEditorChatPreviewPercent, toggleEditorLeftDock } from './editor/editorLayoutPreferences';
import { CompactInspectorHostProvider, isCompactInspectorLayout } from './editor/compactInspectorHost';
import { useEditorLayoutPreference } from './editor/useEditorLayoutPreference';
import type { EditorResourceTabId } from './editor/dockTabs';
import type { TimelineEditorController } from './editor/useTimelineEditor';
import { EditorGuide, EditorGuideToggle } from './guide/EditorGuide';
import { setEditorGuideEnabled, useEditorGuide } from './guide/editorGuidePreference';
import type { GuideView } from './guide/editorGuideSteps';
import './desktopNavigation.css';



type AppShellProps = {
  readonly inlineAgentChat?: boolean;
  readonly productionLayout?: boolean;
  readonly nodeEditor?: boolean;
  readonly onOpenEditorView?: (view: GuideView) => void;
  readonly activePage: AppPage;
  readonly children: ReactNode;
  readonly sidebar?: ReactNode;
  readonly exportEditor?: TimelineEditorController;
  readonly treeExportId?: string | null;
  readonly onTreeExportHandled?: () => void;
  readonly editorTabs?: ReactNode;
  readonly hasActiveProject: boolean;
  readonly onPageChange: (pageId: AppPageId) => void;
  readonly onOpenSettingsSection?: (sectionId: SettingsSectionId) => void;
  readonly activeProjectContext: EditAgentProjectContext | null;
  readonly contentRevision?: number;
  readonly contentFingerprint?: string | null;
  readonly prepareAgentProject?: () => Promise<boolean>;
  readonly hasUnsavedTimeline?: boolean;
  readonly studioLayout?: boolean;
  readonly projectTabs?: readonly ProjectTab[];
  readonly activeProjectId?: string | null;
  readonly onSelectProjectTab?: (projectId: string) => void;
  readonly onCloseProjectTab?: (projectId: string) => void;
  readonly chatRestoreRequest?: AgentChatRestoreRequest | null;
  readonly onChatRestoreHandled?: () => void;
  readonly canNavigateBack?: boolean;
  readonly onNavigateBack?: () => void;
  readonly onOpenVideoResult?: OpenVideoResult;
  readonly onOpenShortsReview?: ((sourceProjectId: string, jobId: string) => void) | undefined;
};

function AppShellContent({ activePage, children, sidebar, onPageChange, onOpenSettingsSection, activeProjectContext, inlineAgentChat = false, productionLayout = false, nodeEditor = false, hasUnsavedTimeline, onOpenShortsReview, onOpenVideoResult, exportEditor, editorTabs, treeExportId, onTreeExportHandled, onOpenEditorView }: AppShellProps): ReactElement {
  const { t } = useI18n();
  const { isBusy, pendingApproval, input, setInput } = useAgentChat();
  const navigationLocked = isBusy || pendingApproval !== null;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [resourceTab, setResourceTab] = useState<EditorResourceTabId>('media');
  const [compactWorkspace, setCompactWorkspace] = useState(false);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const { layoutPreference, updateLayoutPreference } = useEditorLayoutPreference();
  const settingsActive = activePage.id === 'settings';
  const sidebarVisible = sidebarOpen && !settingsActive;
  const editorActive = activePage.id === 'edit' && !productionLayout;
  const guide = useEditorGuide();
  const naturalVisible = inlineAgentChat && isWorkspacePageId(activePage.id);
  const chatPreviewVisible = naturalVisible && editorActive;
  const chatPreviewPercent = chatPreviewVisible ? layoutPreference.chatPreviewPercent : undefined;
  const guideView: GuideView | null = !editorActive ? null : naturalVisible ? 'chat' : nodeEditor ? 'canvas' : 'timeline';
  const precisionEditorActive = editorActive && !naturalVisible && !nodeEditor && exportEditor !== undefined;
  const inspectorInRightSidebar = precisionEditorActive && compactWorkspace && layoutPreference.inspectorPlacement !== 'floating';
  const resourcesVisible = editorActive && layoutPreference.leftDockVisible && exportEditor !== undefined;
  const canEditHistory = editorActive && !navigationLocked && exportEditor?.project != null && !exportEditor.isBusy;
  const saving = exportEditor?.isSavingTimeline === true;
  const unsaved = hasUnsavedTimeline === true;
  const canExport = activePage.id === 'edit' && !navigationLocked && exportEditor?.project != null && !exportEditor.isBusy;
  useEffect(() => {
    const element = workspaceRef.current;
    if (!element) return;
    const measure = (width?: number): void => {
      const workspaceWidth = width ?? element.getBoundingClientRect().width;
      const windowWidth = typeof window === 'undefined' ? 0 : window.innerWidth;
      setCompactWorkspace(isCompactInspectorLayout(workspaceWidth, windowWidth));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver((entries) => {
          const entry = entries?.[0];
          measure(entry?.contentRect?.width);
        });
    observer?.observe(element);
    const onResize = (): void => measure();
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);
  useEffect(() => {
    if (!inspectorInRightSidebar && resourceTab === 'properties') {
      setResourceTab('media');
    }
  }, [inspectorInRightSidebar, resourceTab]);
  const toggleCompactInspector = useCallback((): void => {
    if (resourcesVisible && resourceTab === 'properties') {
      updateLayoutPreference(current => ({ ...current, leftDockVisible: false }));
      return;
    }
    setResourceTab('properties');
    updateLayoutPreference(current => ({
      ...current,
      leftDockVisible: true,
      inspectorVisible: true,
      inspectorPlacement: current.inspectorPlacement === 'floating' ? 'right' : current.inspectorPlacement
    }));
  }, [resourceTab, resourcesVisible, updateLayoutPreference]);
  const compactInspectorHost = useMemo(
    () => ({ inspectorInRightSidebar, toggleCompactInspector }),
    [inspectorInRightSidebar, toggleCompactInspector]
  );
  useEffect(() => {
    if (treeExportId && treeExportId === exportEditor?.project?.id) {
      setExportOpen(true);
      onTreeExportHandled?.();
    }
  }, [treeExportId, exportEditor?.project?.id, onTreeExportHandled]);
  // Projects that only hold clips have an empty timeline. Exporting one next to a finished reel would save the wrong video.
  const shownTimeline = exportEditor?.project?.timeline, nothingToExport = !!shownTimeline && shownTimeline.tracks.every(track => track.clips.length === 0) && !shownTimeline.titles?.length;
  const openExport = (): void => {
    if (!canExport || !exportEditor) return;
    void (async () => {
      if (!exportEditor.hasUnsavedTimeline || await exportEditor.saveTimeline()) setExportOpen(true);
    })();
  };
  const toggleResources = (): void => updateLayoutPreference(toggleEditorLeftDock);
  const insertPrompt = (text: string): void => {
    if (!naturalVisible || navigationLocked) return;
    const draft = readChatDraft(input);
    const existing = draft.text.trimEnd();
    setInput(writeChatDraft({ ...draft, text: existing ? `${existing}\n${text}` : text }));
    document.getElementById('edit-agent-prompt')?.focus();
  };
  const insertAssetReference = (assetId: string): void => {
    const asset = exportEditor?.project?.assets.find(item => item.id === assetId);
    if (asset) insertPrompt(projectAssetReference(asset, t));
  };
  return <main className="app-shell desktop-shell app-shell--workspace" data-sidebar-open={sidebarVisible} data-resources-open={resourcesVisible} data-compact-inspector={inspectorInRightSidebar}
    style={{ '--desktop-resource-width': `${resourcesVisible ? layoutPreference.leftDockWidth : 0}px` } as CSSProperties}>
    <header className="product-chrome desktop-shell__chrome" aria-label={t("Application chrome")}>
      <div className="desktop-shell__chrome-content" data-has-tabs={editorActive && Boolean(editorTabs)}>
        <div className="desktop-shell__chrome-leading">
        <ApplicationMenuBar brandLabel="OpenScene" editorActive={editorActive && !isBusy && !exportEditor?.isBusy}
          onExport={exportEditor === undefined ? undefined : openExport}
          canExport={canExport} onProjects={() => { if (!navigationLocked) onPageChange('projects'); }} onSettings={() => { if (!navigationLocked) onPageChange('settings'); }} onToggleAssistant={() => {}} assistantVisible={naturalVisible} canToggleAssistant={false} />
        {!settingsActive && <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("프로젝트 사이드바 전환")} title={t("프로젝트 사이드바")} aria-controls="desktop-sidebar" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(value => !value)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>
        </Button>}

        {editorActive && exportEditor?.project != null && <>
          <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Undo')} title={t('Undo (Cmd/Ctrl+Z)')}
            disabled={!canEditHistory || !exportEditor.canUndoTimeline} onClick={exportEditor.undoTimeline}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
          </Button>
          <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Redo')} title={t('Redo (Cmd/Ctrl+Shift+Z)')}
            disabled={!canEditHistory || !exportEditor.canRedoTimeline} onClick={exportEditor.redoTimeline}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" /></svg>
          </Button>
        </>}
        {/* The sidebar's Save button carries this state while it is visible. */}
        {unsaved && !sidebarVisible && editorActive && Boolean(editorTabs) && <span className="desktop-shell__unsaved" role="status" aria-label={t("저장하지 않은 편집 내용")} title={t("저장하지 않은 편집 내용")}>·</span>}
        </div>
        {editorActive && editorTabs ? (
          <>
            <span className="desktop-shell__title visually-hidden">{activeProjectContext?.name ?? 'OpenScene'}</span>
            <div className="desktop-shell__editor-tabs" inert={navigationLocked}>{editorTabs}</div>
          </>
        ) : (
          <span className="desktop-shell__title" title={activeProjectContext?.name ?? "OpenScene"}>{activePage.id === 'settings' ? t("설정") : activeProjectContext?.name ?? 'OpenScene'}{hasUnsavedTimeline && activePage.id !== 'settings' ? ' ·' : ''}</span>
        )}
        <div className="desktop-shell__drag-space" aria-hidden="true" />

        <div className="desktop-shell__chrome-trailing">
        {editorActive && exportEditor && (
          <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("소스 사이드바 전환")}
            title={t("파일, 오디오, 텍스트")} aria-controls="desktop-resource-sidebar" aria-expanded={resourcesVisible}
            onClick={toggleResources}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M15 4v16" />
            </svg>
          </Button>
        )}

        </div>
      </div>
    </header>
    <div className="desktop-shell__layout">
      <aside id="desktop-sidebar" className="desktop-sidebar" aria-label={t("프로젝트 탐색")} hidden={!sidebarVisible} inert={navigationLocked}>
        <div className="desktop-sidebar__scroll">{sidebar}</div>
        <div className="desktop-sidebar__footer">
        <Button variant="ghost" size="icon" className="desktop-icon-button desktop-shell__settings"
          aria-label={activePage.id === 'settings' ? t("편집으로 돌아가기") : t("설정")}
          aria-pressed={activePage.id === 'settings'}
          title={activePage.id === 'settings' ? t("편집으로 돌아가기") : t("설정")}
          disabled={navigationLocked} onClick={() => onPageChange(activePage.id === 'settings' ? 'edit' : 'settings')}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="3" />
            <path d="M9.8 3h4.4l.5 2.4 1.3.8 2.3-.8 2.2 3.8-1.8 1.6v1.6l1.8 1.6-2.2 3.8-2.3-.8-1.3.8-.5 2.4H9.8l-.5-2.4-1.3-.8-2.3.8-2.2-3.8 1.8-1.6v-1.6L3.5 9.2l2.2-3.8 2.3.8 1.3-.8z" />
          </svg>
        </Button>
        {onOpenSettingsSection && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t('Help')} title={t('Help')} disabled={navigationLocked}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-1 .7-1.5 1-1.5 2M12 16h.01" />
              </svg>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={6}>
            {!settingsActive && <DropdownMenuItem onSelect={() => setEditorGuideEnabled(!guide.enabled)}>{t(guide.enabled ? 'Turn off guide' : 'Turn on guide')}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => onOpenSettingsSection('shortcuts')}>{t('Shortcuts')}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenSettingsSection('local-tools')}>{t('Local Tools')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        {activePage.id === 'edit' && exportEditor && <div className="desktop-sidebar__footer-editor">
          {exportEditor.project != null && <Button variant="ghost" size="sm" className="desktop-sidebar__save"
            title={t(saving ? 'Saving…' : unsaved ? 'Save changes (Cmd/Ctrl+S)' : 'All changes are saved')}
            disabled={!canExport || saving || !unsaved} onClick={() => { void exportEditor.saveTimeline(); }}>
            <span role="status">{t(saving ? 'Saving…' : unsaved ? 'Save' : 'Saved')}</span>
          </Button>}
          <Button variant="default" size="sm" data-guide="export" aria-label={t('Export video')} title={t(nothingToExport ? 'The timeline of this project is empty, so there is nothing to export yet.' : 'Export video')}
            disabled={!canExport || nothingToExport} onClick={openExport}>{t('Export')}</Button>
        </div>}
        </div>
      </aside>
      <div className={`desktop-shell__content${naturalVisible ? productionLayout ? ' desktop-shell__content--production' : ' desktop-shell__content--natural' : ''}`}
        data-preview-sized={chatPreviewPercent !== undefined}
        style={chatPreviewPercent === undefined ? undefined : { '--chat-preview-share': chatPreviewPercent / 100 } as CSSProperties}>
        <div ref={workspaceRef} className="desktop-shell__workspace" aria-busy={isBusy} inert={isBusy}>
          <CompactInspectorHostProvider value={compactInspectorHost}>
            {children}
          </CompactInspectorHostProvider>
        </div>
        {chatPreviewVisible && <ChatPreviewSplitter percent={chatPreviewPercent}
          onPercentChange={percent => updateLayoutPreference(current => setEditorChatPreviewPercent(current, percent))} />}
        <div className="desktop-shell__chat" hidden={!naturalVisible}>
          <AgentChatPanel inline projectAssets={exportEditor?.project?.assets ?? []} onOpenSettings={() => onPageChange('settings')}
            onOpenShortsReview={onOpenShortsReview} {...(onOpenVideoResult ? { onOpenVideoResult } : {})} onDropAsset={insertAssetReference} />
        </div>
      </div>
      {editorActive && exportEditor && <>
        <EditorLeftDockSplitter leftDockVisible={resourcesVisible} leftDockWidth={layoutPreference.leftDockWidth} rightAligned
          onLeftDockWidthChange={width => updateLayoutPreference(current => ({ ...current, leftDockWidth: clampEditorLeftDockWidth(width) }))} />
        <aside id="desktop-resource-sidebar" className="desktop-resource-sidebar" aria-label={t(inspectorInRightSidebar ? "파일, 오디오, 텍스트, 속성" : "파일, 오디오, 텍스트")}
          style={{ width: layoutPreference.leftDockWidth }} hidden={!resourcesVisible} inert={navigationLocked}>
          <TimelineEditorLeftDock includeProperties={inspectorInRightSidebar} activeTabId={resourceTab} editor={exportEditor} leftDockVisible={resourcesVisible}
            projectPanelFloating={false} onActiveTabChange={setResourceTab}
            destination={naturalVisible ? 'chat' : nodeEditor ? 'canvas' : 'timeline'} onInsertPrompt={insertPrompt} onInsertAssetReference={insertAssetReference} />
        </aside>
      </>}
    </div>
    <ProviderUsageBar onManageAccounts={() => { if (onOpenSettingsSection) onOpenSettingsSection('providers'); else onPageChange('settings'); }}
      trailing={!settingsActive && <EditorGuideToggle />} />
    {guide.enabled && !settingsActive && <EditorGuide view={guideView} onOpenView={onOpenEditorView} locked={navigationLocked || exportEditor?.isBusy === true} editor={exportEditor} />}
    {exportEditor && <ExportPanel editor={exportEditor} dialog={{ open: exportOpen, onOpenChange: setExportOpen }}
      onOpenPublishing={onOpenSettingsSection ? () => { setExportOpen(false); onOpenSettingsSection('publishing'); } : undefined} />}
  </main>;
}

export function AppShell(props: AppShellProps): ReactElement {
  return <AgentChatProvider activeProject={props.activeProjectContext} hasUnsavedTimeline={props.hasUnsavedTimeline ?? true}
    {...(props.prepareAgentProject === undefined ? {} : { prepareProject: props.prepareAgentProject })}
    restoreRequest={props.chatRestoreRequest ?? null} {...(props.onChatRestoreHandled === undefined ? {} : { onRestoreHandled: props.onChatRestoreHandled })}>
    <ApplicationMenuProvider><AppShellContent {...props} /></ApplicationMenuProvider>
  </AgentChatProvider>;
}
