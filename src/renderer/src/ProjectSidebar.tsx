import { useI18n } from './i18n';
import { useRef, useState, type ReactElement } from 'react';
import { SidebarIcon } from './SidebarIcon';
import { AgentChatSessionPicker } from './AgentChatSessionPicker';
import { EditCard, StarButton } from './EditCard';
import { compareEdits, editTree, type ListedEdit } from './editList';
import { localizedVideoTabLabel, videoChatFolderProjectIds, type VideoChatFolder, type VideoChatTab } from './agentChatSessions';
import type { GroupProjectEditsInput } from '../../shared/timelineTypes';
import {
  Button, Input, Dialog, DialogContent, DialogTitle, DialogDescription,
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger
} from '../components/ui';

type Project = ListedEdit & { readonly storage?: string };
type Props = {
  readonly projects: readonly Project[];
  readonly activeProjectId: string | null;
  /** Left out of the list and kept below it, until they are opened again. */
  readonly closedProjectIds?: readonly string[];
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
  readonly onStarEdit?: (id: string, starred: boolean) => Promise<boolean>;
};
type Action = { kind: 'create' } | { kind: 'rename' | 'delete'; project: Project }
  | { kind: 'deleteEdits'; rootId: string; ids: readonly string[]; title: string }
  | { kind: 'cleanUp'; rootId: string }
  | { kind: 'group'; rootId: string; previousName?: string };

export function ProjectSidebar(props: Props): ReactElement {
  const { t } = useI18n();
  const projectIndex = new Map(props.projects.map(project => [project.id, project]));
  const projectRoots = props.projects.filter(project => !props.onOpenVideoChat ||
    project.editVersion === undefined || !projectIndex.has(project.editVersion.rootProjectId));
  const isClosed = (project: Project): boolean => props.closedProjectIds?.includes(project.id) === true;
  const openRoots = projectRoots.filter(project => !isClosed(project)), closedRoots = projectRoots.filter(isClosed);
  const [showClosed, setShowClosed] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [name, setName] = useState('');
  const [ungroupFailed, setUngroupFailed] = useState(false);
  const [starFailed, setStarFailed] = useState(false);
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
    .sort(compareEdits);
  const editLabel = (id: string): string => localizedVideoTabLabel(projectIndex.get(id)?.name ?? id, t);
  const openGroup = (rootId: string, selected: readonly string[], previousName?: string, trigger?: HTMLElement): void => {
    openAction({ kind: 'group', rootId, ...(previousName === undefined ? {} : { previousName }) }, trigger);
    setMembers(selected); setName(previousName ?? '');
  };
  /** What an edit was made from. Nothing for the original, or when that edit is gone. */
  const madeFrom = (edit: Project): string | undefined => {
    const parentId = edit.editVersion?.parentProjectId;
    if (parentId === undefined || !projectIndex.has(parentId)) return undefined;
    return parentId === edit.editVersion!.rootProjectId ? t('the original') : editLabel(parentId);
  };
  const openCleanUp = (rootId: string, trigger: HTMLElement): void => {
    openAction({ kind: 'cleanUp', rootId }, trigger);
    // Without a star nothing says which edits matter, so nothing is picked.
    const edits = editsOf(rootId), anyStar = edits.some(edit => edit.starred);
    setMembers(anyStar ? edits.filter(edit => !edit.starred && edit.exportedAt === undefined && edit.id !== props.activeProjectId).map(edit => edit.id) : []);
  };
  const star = async (id: string, starred: boolean): Promise<void> => {
    setStarFailed(await props.onStarEdit?.(id, starred).catch(() => false) !== true);
  };
  const deleting = action?.kind === 'delete' || action?.kind === 'deleteEdits' || action?.kind === 'cleanUp';
  const incomplete = action?.kind === 'cleanUp' ? members.length === 0 : !deleting && (!name.trim() || (action?.kind === 'group' && members.length === 0));
  const submit = async (): Promise<void> => {
    if (!action || busy || incomplete) return;
    setPending(true); setError('');
    try {
      const success = action.kind === 'deleteEdits' || action.kind === 'cleanUp'
        ? await props.onRemoveEdits?.(action.rootId, (action.kind === 'cleanUp' ? members : action.ids).filter(id => projectIndex.has(id))) ?? false
        : action.kind === 'group' ? await props.onGroupEdits?.({ rootProjectId: action.rootId, name: name.trim(), projectIds: members,
          ...(action.previousName === undefined ? {} : { previousName: action.previousName }) }) ?? false
        : action.kind === 'delete' ? await props.onRemove(action.project.id)
        : action.kind === 'rename' ? await props.onRename(action.project.id, name.trim()) : await props.onCreate(name.trim());
      if (success) setAction(null);
      else setError(action.kind === 'deleteEdits' || action.kind === 'cleanUp' ? 'Some edits could not be deleted. Try again.'
        : action.kind === 'group' ? 'The group could not be saved. Try again.' : action.kind === 'delete' ? '프로젝트를 삭제하지 못했습니다. 다시 시도하세요.' : '프로젝트 변경을 저장하지 못했습니다. 다시 시도하세요.');
    } catch { setError('프로젝트 작업을 완료하지 못했습니다. 다시 시도하세요.'); }
    finally { setPending(false); }
  };
  const renderProjectMenu = (project: Project, videoOnly = false): ReactElement => {
    const rootId = project.editVersion && projectIndex.has(project.editVersion.rootProjectId) ? project.editVersion.rootProjectId : null;
    // A project can leave the list whether it is open or not. An edit only has a tab to close while it is open.
    const canClose = rootId === null ? !isClosed(project) : project.id === props.activeProjectId;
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
          {canClose && <DropdownMenuItem disabled={busy || props.editTabPending === true} onSelect={() => props.onCloseProject(project.id)}>{t(rootId === null ? 'Close project' : 'Close edit')}</DropdownMenuItem>}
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
  const externalEdits = (action?.kind === 'deleteEdits' || action?.kind === 'cleanUp') && (action.kind === 'cleanUp' ? members : action.ids).some(id => projectIndex.get(id)?.storage === 'external');
  return <section className="desktop-projects" aria-label={t("프로젝트 목록")}>
    <div className="desktop-projects__heading"><span>{t("프로젝트")}</span><div className="desktop-projects__actions">
      <Button variant="ghost" size="icon" className="desktop-icon-button" aria-label={t("새 프로젝트")} title={t("새 프로젝트")} disabled={busy} onClick={event => openAction({ kind: 'create' }, event.currentTarget)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></Button>
    </div></div>
    {ungroupFailed && <p role="alert">{t('The group could not be saved. Try again.')}</p>}
    {starFailed && <p role="alert">{t('The star could not be saved. Try again.')}</p>}
    <div className="desktop-projects__list" onContextMenu={event => {
      const row = (event.target as Element).closest('.desktop-project-row, .desktop-project-video-row, .desktop-project-folder');
      const trigger = row?.querySelector<HTMLButtonElement>(':scope > [aria-haspopup="menu"], :scope > .edit-card__actions > [aria-haspopup="menu"]');
      if (!trigger || trigger.disabled) return;
      event.preventDefault();
      // Open the row's own menu through its keyboard path, so focus and dismissal work as usual.
      if (trigger.getAttribute('aria-expanded') !== 'true') trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    }}>
      {openRoots.map(project => <div key={project.id}>
        <div className="desktop-project-row" data-active={project.id === props.activeProjectId}>
          <Button variant="ghost" size="sm" className="desktop-project-row__select" title={project.name} aria-current={project.id === props.activeProjectId ? 'page' : undefined} disabled={busy} onClick={() => props.onSelect(project.id)}><SidebarIcon name="folder" /><span>{project.name}</span></Button>
          {renderProjectMenu(project)}
        </div>
        {props.onOpenVideoChat ? <AgentChatSessionPicker busy={busy || props.editTabPending === true} onOpenChat={props.onOpenChat}
          videoChatTabs={editTree(project, props.projects.filter(child => child.editVersion?.rootProjectId === project.id))}
          onOpenVideoChat={props.onOpenVideoChat} renderVideoCard={(tab, open) => {
            const edit = projectIndex.get(tab.projectId);
            return edit ? <EditCard edit={edit} label={localizedVideoTabLabel(tab.label, t)} madeFrom={madeFrom(edit)} open={open} /> : null;
          }} renderVideoActions={projectId => {
            const version = projectIndex.get(projectId);
            if (!version) return null;
            const menu = version.id !== project.id || props.onExportVideo || props.onOpenVideo ? renderProjectMenu(version, version.id === project.id) : null;
            // The original always has its place at the end, so a star would do nothing there.
            const starButton = version.id !== project.id && props.onStarEdit
              ? <StarButton label={editLabel(version.id)} starred={version.starred ?? false} onChange={starred => { void star(version.id, starred); }} /> : null;
            return menu || starButton ? <span className="edit-card__actions">{starButton}{menu}</span> : null;
          }} renderFolderActions={folder => renderFolderMenu(project.id, folder)} /> : project.id === props.activeProjectId && <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
        {editsOf(project.id).length > 0 && <div className="desktop-projects__tools">
        {props.onGroupEdits && <Button variant="ghost" size="sm" className="desktop-projects__group"
          title={t('Keep several edits in one folder, so you can compare or delete them together')} disabled={busy || props.editTabPending === true}
          onClick={event => openGroup(project.id, [], undefined, event.currentTarget)}><SidebarIcon name="folder" /><span>{t('Group edits…')}</span></Button>}
        {props.onRemoveEdits && <Button variant="ghost" size="sm" className="desktop-projects__group"
          title={t('Delete the edits you do not need. You see the list first, and starred edits are kept.')} disabled={busy || props.editTabPending === true}
          onClick={event => openCleanUp(project.id, event.currentTarget)}><SidebarIcon name="broom" /><span>{t('Clean up…')}</span></Button>}
        </div>}
        {props.onOpenVideoChat && (project.id === props.activeProjectId || projectIndex.get(props.activeProjectId ?? '')?.editVersion?.rootProjectId === project.id) &&
          <AgentChatSessionPicker busy={busy} onOpenChat={props.onOpenChat} />}
      </div>)}
      {openRoots.length === 0 && <p className="desktop-projects__empty">{t("프로젝트를 만들거나 폴더를 여세요.")}</p>}
      {closedRoots.length > 0 && <div>
        <Button variant="ghost" size="sm" className="desktop-projects__group" aria-expanded={showClosed}
          title={t('Projects you closed. Nothing was deleted: click one to open it again.')}
          onClick={() => setShowClosed(!showClosed)}><span>{t('Closed projects ({count})', { count: closedRoots.length })}</span><span aria-hidden="true">{showClosed ? '▴' : '▾'}</span></Button>
        {showClosed && closedRoots.map(project => <div className="desktop-project-row desktop-project-row--closed" key={project.id}>
          <Button variant="ghost" size="sm" className="desktop-project-row__select" title={t('Open {project} again', { project: project.name })} disabled={busy} onClick={() => props.onSelect(project.id)}><SidebarIcon name="folder" /><span>{project.name}</span></Button>
          {renderProjectMenu(project)}
        </div>)}
      </div>}
    </div>
    <Dialog open={action !== null} onOpenChange={open => { if (!open && !pending) setAction(null); }}>
      <DialogContent closeLabel={t("프로젝트 작업 닫기")} onCloseAutoFocus={event => { event.preventDefault(); restoreFocus.current?.focus(); }}>
        <DialogTitle>{action?.kind === 'deleteEdits' ? action.title : action?.kind === 'cleanUp' ? t('Clean up edits') : action?.kind === 'group' ? t(action.previousName === undefined ? 'Group edits' : 'Edit group') : action?.kind === 'delete' ? t("프로젝트 삭제") : action?.kind === 'rename' ? t("프로젝트 이름 변경") : t("새 프로젝트")}</DialogTitle>
        <DialogDescription>{action?.kind === 'cleanUp' && !editsOf(action.rootId).some(edit => edit.starred) ? t('Tick the edits to delete. If you star the ones you like first, the rest are ticked for you.')
          : action?.kind === 'deleteEdits' || action?.kind === 'cleanUp' ? `${action.kind === 'cleanUp' ? `${t('Starred and exported edits and the one you have open are not ticked.')} ` : ''}${t('These edits are deleted permanently. Your other edits, chats and original videos stay.')}${externalEdits ? ` ${t('Edits saved in your own folders are only removed from the list; their files stay.')}` : ''}`
          : action?.kind === 'group' ? t('Choose the edits to keep together. You can delete the whole group later.') : action?.kind === 'delete' ? external ? t('목록에서 제거합니다. 폴더와 파일은 보존됩니다.') : t('앱 저장소의 프로젝트와 복사된 자산을 삭제합니다. 되돌릴 수 없습니다. 외부 원본 파일은 보존됩니다.') : t("프로젝트 이름을 입력하세요.")}</DialogDescription>
        <form className="desktop-projects__form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          {!deleting && <label>{t("이름")}<Input autoFocus value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>}
          {(action?.kind === 'group' || action?.kind === 'cleanUp') && <fieldset className="desktop-projects__edits" disabled={busy}>
            <legend>{t('Edits')}</legend>
            {editsOf(action.rootId).map(edit => <label key={edit.id}>
              <input type="checkbox" checked={members.includes(edit.id)}
                onChange={event => setMembers(event.target.checked ? [...members, edit.id] : members.filter(id => id !== edit.id))} />
              <span>{editLabel(edit.id)}</span>
              {action.kind === 'cleanUp' ? <small>{[edit.starred && t('Starred'), edit.exportedAt !== undefined && t('Exported'), edit.id === props.activeProjectId && t('Open now')].filter(Boolean).join(' · ')}</small>
                : edit.editVersion?.group !== undefined && edit.editVersion.group !== action.previousName && <small>{edit.editVersion.group}</small>}
            </label>)}
          </fieldset>}
          {action?.kind === 'deleteEdits' && <ul className="desktop-projects__edits">{action.ids.filter(id => projectIndex.has(id)).map(id => <li key={id}>{editLabel(id)}</li>)}</ul>}
          {action?.kind === 'delete' && <strong>{action.project.name}</strong>}
        {error && <p role="alert">{t(error)}</p>}
          <Button variant="primary" type="submit" disabled={busy || incomplete}>{pending ? t("처리 중…") : action?.kind === 'cleanUp' && members.length > 0 ? t(members.length === 1 ? 'Delete 1 edit' : 'Delete {count} edits', { count: members.length }) : action?.kind === 'deleteEdits' || action?.kind === 'cleanUp' ? t("영구 삭제") : action?.kind === 'delete' ? external ? t("목록에서 제거") : t("영구 삭제") : action?.kind === 'create' ? t("폴더 선택") : t("저장")}</Button>
          {action?.kind === 'create' && <Button variant="ghost" type="button" disabled={busy} onClick={() => { setAction(null); props.onOpen(); }}>{t("프로젝트 폴더 열기")}</Button>}
        </form>
      </DialogContent>
    </Dialog>
  </section>;
}
