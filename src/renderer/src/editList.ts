import type { LocalProjectSummary } from '../../shared/timelineTypes';
import type { VideoChatTab, VideoChatTreeNode } from './agentChatSessions';

export type ListedEdit = Pick<LocalProjectSummary, 'id' | 'name' | 'editVersion' | 'starred' | 'exportedAt' | 'durationMs' | 'clipCount'> & { readonly updatedAt?: string };

/** Starred edits first, then the newest. The number says when an edit was made, so opening or saving one never moves it. */
export function compareEdits(left: ListedEdit, right: ListedEdit): number {
  return Number(right.starred ?? false) - Number(left.starred ?? false) || (right.editVersion?.number ?? 1) - (left.editVersion?.number ?? 1);
}

/**
 * The edits of one project as a flat list, with the original at the end.
 *
 * What an edit was made from is said on its row and never moves it inward:
 * working on from the last edit is the normal way to work, and made every new
 * edit one step narrower. Only a folder holds edits: a group the user named, or
 * one AutoClip run. It takes the place of the first edit in it.
 */
export function editTree(project: ListedEdit, children: readonly ListedEdit[]): readonly VideoChatTreeNode[] {
  const list: VideoChatTreeNode[] = [];
  const folders = new Map<string, VideoChatTreeNode[]>();
  const folderIn = (parent: VideoChatTreeNode[], key: string, folder: { readonly runId: string; readonly group?: string }): VideoChatTreeNode[] => {
    let inside = folders.get(key);
    if (!inside) {
      inside = [];
      folders.set(key, inside);
      parent.push({ ...folder, children: inside });
    }
    return inside;
  };
  for (const child of [...children].sort(compareEdits)) {
    const { group, autoClipRunId: runId } = child.editVersion!;
    let parent = list;
    if (group !== undefined) parent = folderIn(parent, `group:${group}`, { runId: `group:${group}`, group });
    if (runId) parent = folderIn(parent, `run:${group ?? ''}:${runId}`, { runId });
    parent.push({ projectId: child.id, chatTab: 'edit', label: child.name });
  }
  const original: VideoChatTab = { projectId: project.id, chatTab: 'edit', label: project.editVersion ? project.name : '편집 1' };
  return [...list, original];
}
