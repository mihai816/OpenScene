import { useI18n } from './i18n';
import { useRef, useState, type ReactElement } from 'react';
import { SidebarIcon } from './SidebarIcon';
import { AgentChatSessionPicker } from './AgentChatSessionPicker';
import { localizedVideoTabLabel, videoChatFolderProjectIds, type VideoChatFolder, type VideoChatTab, type VideoChatTreeNode } from './agentChatSessions';
import type { GroupProjectEditsInput, ProjectEditVersion } from '../../shared/timelineTypes';
import {
  Button, Input, Dialog, DialogContent, DialogTitle, DialogDescription,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger
} from '../components/ui';

type Project = { readonly id: string; readonly name: string; readonly storage?: string; readonly editVersion?: ProjectEditVersion };
type Props = {
  readonly projects: readonly Project[];
  readonly activeProjectId: string | null;
  readonly busy: boolean;
  readonly onSelect: (id: string) => void;
  readonly onCreate: (name: string) => Promise<boolean>;
  readonly onOpen: () => void;
  readonly onOpenChat: () => void;
  readonly editTabPending?: boolean;
  readonly onOpenVideo?: (projectId: string, view: 'shorts' | 'timeline' | 'canvas') => void;
  readonly onExportVideo?: (projectId: string) => void;
  readonly onOpenVideoChat?: (tab: VideoChatTab) => void;
  readonly onRename: (id: string, name: string) => Promise<boolean>;
  readonly onCloseProject: (id: string) => void;
  readonly onRemove: (id: string) => Promise<boolean>;
  readonly onRemoveEdits?: (rootProjectId: string, ids: readonly string[]) => Promise<boolean>;
  readonly onGroupEdits?: (input: GroupProjectEditsInput) => Promise<boolean>;
};
type Action = { kind: 'create' } | { kind: 'rename' | 'delete'; project: Project }
  | { kind: 'deleteEdits'; rootId: string; ids: readonly string[]; title: string }
  | { kind: 'group'; rootId: string; previousName?: string };

function editTree(project: Project, children: readonly Project[]): readonly VideoChatTab[] {
  type Branch = VideoChatTab & { children: VideoChatTreeNode[] };
  type Run = { runId: string; group?: string; children: VideoChatTreeNode[] };
  const root: Branch = { projectId: project.id, chatTab: 'edit', label: project.editVersion ? project.name : '편집 1', children: [] };
  const branches = new Map([[project.id, root]]);
  const runs = new Map<string, Run>();
  const groupOf = new Map<string, string | undefined>([[project.id, undefined]]);
  const parentOf = new Map(children.map(child => [child.id, child.editVersion!.parentProjectId ?? project.id]));
  // An edit sits under its nearest ancestor in the same group, so a group folder shows exactly its members.
  const ancestorInGroup = (child: Project): Branch | undefined => {
    const visited = new Set([child.id]);
    for (let id = parentOf.get(child.id); id !== undefined && !visited.has(id); id = parentOf.get(id)) {
      visited.add(id);
      if (branches.has(id) && groupOf.get(id) === child.editVersion!.group) return branches.get(id);
    }
    return undefined;
  };
  for (const child of [...children].sort((a, b) => a.editVersion!.number - b.editVersion!.number)) {
    const branch: Branch = { projectId: child.id, chatTab: 'edit', label: child.name, children: [] };
    const { group, autoClipRunId: runId } = child.editVersion!;
    let parent: { projectId: string; children: VideoChatTreeNode[] } = ancestorInGroup(child) ?? root;
    if (group !== undefined && parent === root) {
      let folder = runs.get(`group:${group}`);
      if (!folder) {
        folder = { runId: `group:${group}`, group, children: [] };
        runs.set(folder.runId, folder);
        root.children.push(folder);
      }
      parent = { projectId: folder.runId, children: folder.children };
    }
    groupOf.set(child.id, group);
    if (runId) {
      const key = `${parent.projectId}:${runId}`;
      let run = runs.get(key);
      if (!run) {
        run = { runId, children: [] };
        runs.set(key, run);
        parent.children.push(run);
      }
      run.children.push(branch);
    } else {
      parent.children.push(branch);
    }
    branches.set(child.id, branch);
  }
  return [root];
}

export function ProjectSidebar(props: Props): ReactElement {
  const { t } = useI18n();
  const projectIndex = new Map(props.projects.map(project => [project.id, project]));
  const projectRoots = props.projects.filter(project => !props.onOpenVideoChat ||
    project.editVersion === undefined || !projectIndex.has(project.editVersion.rootProjectId));
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState('');
  const [ungroupFailed, setUngroupFailed] = useState(false);
  const [members, setMembers] = useState<readonly string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const restoreFocus = useRef<HTMLElement | null>(null);
  const menuTriggers = useRef(new Map<string, HTMLElement>());
  const menuOpensDialog = useRef(false);
  const busy = props.busy || pending;
  const openAction = (next: Action, trigger?: HTMLElement): void => {
    restoreFocus.current = trigger ?? null;
    setError(''); setName(next.kind === 'rename' ? next.project.name : t('새 프로젝트')); setAction(next);
  };
  const editsOf = (rootId: string): readonly Project[] => props.projects
    .filter(project => project.id !== rootId && project.editVersion?.rootProjectId === rootId)
    .sort((a, b) => a.editVersion!.number - b.editVersion!.number);
  const editLabel = (id: string): string => localizedVideoTabLabel(projectIndex.get(id)?.name ?? id, t);
  const openGroup = (rootId: string, selected: readonly string[], previousName?: string, trigger?: HTMLElement): void => {
    openAction({ kind: 'group', rootId, ...(previousName === undefined ? {} : { previousName }) }, trigger);
    setMembers(selected); setName(previousName ?? '');
  };
  const deleting = action?.kind === 'delete' || action?.kind === 'deleteEdits';
  const incomplete = !deleting && (!name.trim() || (action?.kind === 'group' && members.length === 0));
  const submit = async (): Promise<void> => {
    if (!action || busy || incomplete) return;
    setPending(true); setError('');
    try {
      const success = action.kind === 'deleteEdits' ? await props.onRemoveEdits?.(action.rootId, action.ids.filter(id => projectIndex.has(id))) ?? false
        : action.kind === 'group' ? await props.onGroupEdits?.({ rootProjectId: action.rootId, name: name.trim(), projectIds: members,
          ...(action.previousName === undefined ? {} : { previousName: action.previousName }) }) ?? false
        : action.kind === 'delete' ? await props.onRemove(action.project.id)
        : action.kind === 'rename' ? await props.onRename(action.project.id, name.trim()) : await props.onCreate(name.trim());
      if (success) setAction(null);
      else setError(action.kind === 'deleteEdits' ? 'Some edits could not be deleted. Try again.'
        : action.kind === 'group' ? 'The group could not be saved. Try again.' : action.kind === 'delete' ? '프로젝트를 삭제하지 못했습니다. 다시 시도하세요.' : '프로젝트 변경을 저장하지 못했습니다. 다시 시도하세요.');
    } catch { setError('프로젝트 작업을 완료하지 못했습니다. 다시 시도하세요.'); }
    finally { setPending(false); }
  };
  const renderProjectMenu = (project: Project, videoOnly = false): ReactElement => {
    const rootId = project.editVersion && projectIndex.has(project.editVersion.rootProjectId) ? project.editVersion.rootProjectId : null;
    const openDialog = (kind: 'rename' | 'delete' | 'group'): void => {
      menuOpensDialog.current = true;
      const trigger = menuTriggers.current.get(`${project.id}:${videoOnly}`);
      if (kind === 'group') openGroup(rootId ?? project.id, rootId === null ? [] : [project.id], undefined, trigger);
      else if (kind === 'delete' && rootId !== null && props.onRemoveEdits) openAction({ kind: 'deleteEdits', rootId, ids: [project.id], title: t('Delete edit') }, trigger);
      else openAction({ kind, project }, trigger);
    };
    return <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="desktop-icon-button desktop-project-row__menu"
          ref={element => {
            const key = `${project.id}:${videoOnly}`;
            if (element) menuTriggers.current.set(key, element); else menuTriggers.current.delete(key);
          }}
          aria-label={t(videoOnly ? '{project} 영상 메뉴' : '{project} 프로젝트 메뉴', { project: project.name })} title={t(videoOnly ? '영상 메뉴' : '프로젝트 메뉴')}>⋯</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={event => {
        // A dialog opened from an item takes focus; do not pull it back to the trigger.
        if (menuOpensDialog.current) event.preventDefault();
        menuOpensDialog.current = false;
      }}>
        {props.onOpenVideo && ([
          ['timeline', 'Open in editor'], ['canvas', 'Open in nodes'], ['shorts', 'Open video chat']
        ] as const).map(([view, label]) => <DropdownMenuItem key={view} disabled={busy || props.editTabPending === true}
          onSelect={() => props.onOpenVideo?.(project.id, view)}>{t(label)}</DropdownMenuItem>)}
        {props.onExportVideo && <DropdownMenuItem disabled={busy || props.editTabPending === true}
          onSelect={() => props.onExportVideo?.(project.id)}>{t('Export video')}</DropdownMenuItem>}
        {!videoOnly && <>
          {(props.onOpenVideo || props.onExportVideo) && <DropdownMenuSeparator />}
          <DropdownMenuItem disabled={busy} onSelect={() => openDialog('rename')}>{t('이름 변경')}</DropdownMenuItem>
          {props.onGroupEdits && editsOf(rootId ?? project.id).length > 0 && <DropdownMenuItem disabled={busy} onSelect={() => openDialog('group')}>{t('Group edits…')}</DropdownMenuItem>}
          <DropdownMenuItem disabled={busy} onSelect={() => props.onCloseProject(project.id)}>{t('닫기')}</DropdownMenuItem>
          <DropdownMenuItem variant="destructive" disabled={busy} onSelect={() => openDialog('delete')}>{t('삭제')}</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>;
  };
  const ungroup = async (rootId: string, name: string): Promise<void> => {
    if (busy) return;
    setPending(true); setUngroupFailed(false);
    const saved = await props.onGroupEdits?.({ rootProjectId: rootId, name, projectIds: [], previousName: name }).catch(() => false);
    setUngroupFailed(saved !== true); setPending(false);
  };
  const renderFolderMenu = (rootId: string, folder: VideoChatFolder): ReactElement | null => {
    if (!props.onRemoveEdits || !props.onGroupEdits) return null;
    const ids = videoChatFolderProjectIds(folder);
    const label = folder.group ?? 'AutoClip';
    const key = `${rootId}:${folder.runId}`;
    const fromMenu = (open: (trigger?: HTMLElement) => void) => (): void => {
      menuOpensDialog.current = true;
      open(menuTriggers.current.get(key));
    };
    return <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="desktop-icon-button desktop-project-folder__menu"
          ref={element => { if (element) menuTriggers.current.set(key, element); else menuTriggers.current.delete(key); }}
          aria-label={t('Group menu for {group}', { group: label })} title={t('Group menu')}>⋯</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onCloseAutoFocus={event => {
        if (menuOpensDialog.current) event.preventDefault();
        menuOpensDialog.current = false;
      }}>
        {folder.group !== undefined && <>
          <DropdownMenuItem disabled={busy} onSelect={fromMenu(trigger => openGroup(rootId, ids, folder.group, trigger))}>{t('Edit group…')}</DropdownMenuItem>
          <DropdownMenuItem disabled={busy} onSelect={() => { void ungroup(rootId, folder.group!); }}>{t('Ungroup (keep edits)')}</DropdownMenuItem>
          <DropdownMenuSeparator />
        </>}
        <DropdownMenuItem variant="destructive" disabled={busy} onSelect={fromMenu(trigger => openAction({ kind: 'deleteEdits', rootId, ids, title: t('Delete group “{group}”', { group: label }) }, trigger))}>{t('Delete group and its edits')}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>;
  };
  const external = action?.kind === 'delete' && action.project.storage === 'external';
  const externalEdits = action?.kind === 'deleteEdits' && action.ids.some(id => projectIndex.get(id)?.storage === 'external');
  return <section className="desktop-projects" aria-label={t("프로젝트 목록")}>
    <div className="desktop-projects__heading"><span>{t("프로젝트")}</span><div className="desktop-projects__actions">
      <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("새 프로젝트")} title={t("새 프로젝트")} disabled={busy} onClick={event => openAction({ kind: 'create' }, event.currentTarget)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></Button>
    </div></div>
    {ungroupFailed && <p role="alert">{t('The group could not be saved. Try again.')}</p>}
    <div className="desktop-projects__list" onContextMenu={event => {
      const row = (event.target as Element).closest('.desktop-project-row, .desktop-project-video-row, .desktop-project-folder');
      const trigger = row?.querySelector<HTMLButtonElement>(':scope > [aria-haspopup="menu"]');
      if (!trigger || trigger.disabled) return;
      event.preventDefault();
      // Open the row's own menu through its keyboard path, so focus and dismissal work as usual.
      if (trigger.getAttribute('aria-expanded') !== 'true') trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    }}>
      {projectRoots.map(project => <div key={project.id}>
        <div className="desktop-project-row" data-active={project.id === props.activeProjectId}>
          <Button variant="ghost" size="sm" className="desktop-project-row__select" title={project.name} aria-current={project.id === props.activeProjectId ? 'page' : undefined} disabled={busy} onClick={() => props.onSelect(project.id)}><SidebarIcon name="folder" /><span>{project.name}</span></Button>
          {renderProjectMenu(project)}
        </div>
        {props.onOpenVideoChat ? <AgentChatSessionPicker busy={busy || props.editTabPending === true} onOpenChat={props.onOpenChat}
          videoChatTabs={editTree(project, props.projects.filter(child => child.editVersion?.rootProjectId === project.id))}
          onOpenVideoChat={props.onOpenVideoChat} renderVideoActions={projectId => {
            const version = projectIndex.get(projectId);
            return version && (version.id !== project.id || props.onExportVideo || props.onOpenVideo) ? renderProjectMenu(version, version.id === project.id) : null;
          }} renderFolderActions={folder => renderFolderMenu(project.id, folder)} /> : project.id === props.activeProjectId && <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
        {props.onGroupEdits && editsOf(project.id).length > 0 && <Button variant="ghost" size="sm" className="desktop-projects__group"
          title={t('Keep several edits in one folder, so you can compare or delete them together')} disabled={busy || props.editTabPending === true}
          onClick={event => openGroup(project.id, [], undefined, event.currentTarget)}><SidebarIcon name="folder" /><span>{t('Group edits…')}</span></Button>}
        {props.onOpenVideoChat && (project.id === props.activeProjectId || projectIndex.get(props.activeProjectId ?? '')?.editVersion?.rootProjectId === project.id) &&
          <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
      </div>)}
      {props.projects.length === 0 && <p className="desktop-projects__empty">{t("프로젝트를 만들거나 폴더를 여세요.")}</p>}
    </div>
    <Dialog open={action !== null} onOpenChange={open => { if (!open && !pending) setAction(null); }}>
      <DialogContent closeLabel={t("프로젝트 작업 닫기")} onCloseAutoFocus={event => { event.preventDefault(); restoreFocus.current?.focus(); }}>
        <DialogTitle>{action?.kind === 'deleteEdits' ? action.title : action?.kind === 'group' ? t(action.previousName === undefined ? 'Group edits' : 'Edit group') : action?.kind === 'delete' ? t("프로젝트 삭제") : action?.kind === 'rename' ? t("프로젝트 이름 변경") : t("새 프로젝트")}</DialogTitle>
        <DialogDescription>{action?.kind === 'deleteEdits' ? `${t('These edits are deleted permanently. Your other edits, chats and original videos stay.')}${externalEdits ? ` ${t('Edits saved in your own folders are only removed from the list; their files stay.')}` : ''}`
          : action?.kind === 'group' ? t('Choose the edits to keep together. You can delete the whole group later.') : action?.kind === 'delete' ? external ? t('목록에서 제거합니다. 폴더와 파일은 보존됩니다.') : t('앱 저장소의 프로젝트와 복사된 자산을 삭제합니다. 되돌릴 수 없습니다. 외부 원본 파일은 보존됩니다.') : t("프로젝트 이름을 입력하세요.")}</DialogDescription>
        <form className="desktop-projects__form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          {!deleting && <label>{t("이름")}<Input autoFocus value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>}
          {action?.kind === 'group' && <fieldset className="desktop-projects__edits" disabled={busy}>
            <legend>{t('Edits')}</legend>
            {editsOf(action.rootId).map(edit => <label key={edit.id}>
              <input type="checkbox" checked={members.includes(edit.id)}
                onChange={event => setMembers(event.target.checked ? [...members, edit.id] : members.filter(id => id !== edit.id))} />
              <span>{editLabel(edit.id)}</span>
              {edit.editVersion?.group !== undefined && edit.editVersion.group !== action.previousName && <small>{edit.editVersion.group}</small>}
            </label>)}
          </fieldset>}
          {action?.kind === 'deleteEdits' && <ul className="desktop-projects__edits">{action.ids.filter(id => projectIndex.has(id)).map(id => <li key={id}>{editLabel(id)}</li>)}</ul>}
          {action?.kind === 'delete' && <strong>{action.project.name}</strong>}
        {error && <p role="alert">{t(error)}</p>}
          <Button variant="primary" type="submit" disabled={busy || incomplete}>{pending ? t("처리 중…") : action?.kind === 'deleteEdits' ? t("영구 삭제") : action?.kind === 'delete' ? external ? t("목록에서 제거") : t("영구 삭제") : action?.kind === 'create' ? t("폴더 선택") : t("저장")}</Button>
          {action?.kind === 'create' && <Button variant="ghost" type="button" disabled={busy} onClick={() => { setAction(null); props.onOpen(); }}>{t("프로젝트 폴더 열기")}</Button>}
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
