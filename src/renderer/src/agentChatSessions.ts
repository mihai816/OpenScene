import type { AgentChatHistoryEntry } from '../../shared/agentChat';
import type { EditAgentChatTab } from '../../shared/editAgentContext';

export type VideoChatTab = {
  readonly projectId: string;
  readonly chatTab: EditAgentChatTab;
  readonly label: string;
  readonly children?: readonly VideoChatTreeNode[];
};

/** A folder of edits: one AutoClip run, or a group the user named. */
export type VideoChatFolder = {
  readonly runId: string;
  readonly group?: string;
  readonly children: readonly VideoChatTreeNode[];
};

export type VideoChatTreeNode = VideoChatTab | VideoChatFolder;

export function videoChatFolderProjectIds(folder: VideoChatFolder): readonly string[] {
  const collect = (nodes: readonly VideoChatTreeNode[]): readonly string[] =>
    nodes.flatMap(node => [...('runId' in node ? [] : [node.projectId]), ...collect(node.children ?? [])]);
  return collect(folder.children);
}

export function localizedVideoTabLabel(name: string, translate: (message: string) => string): string {
  // Earlier versions saved generated names in Korean; current ones save English.
  const generated = /^(편집|쇼츠|Edit|Shorts) (\d+)$/.exec(name);
  if (!generated) return translate(name);
  const kind = generated[1] === '쇼츠' || generated[1] === 'Shorts' ? '쇼츠' : '편집';
  return `${translate(kind)} ${generated[2]}`;
}

export function latestChatForVideoTab(
  entries: readonly AgentChatHistoryEntry[],
  tab: Pick<VideoChatTab, 'projectId' | 'chatTab'>
): AgentChatHistoryEntry | undefined {
  return entries
    .filter(entry => entry.projectId === tab.projectId && (entry.chatTab ?? 'edit') === tab.chatTab)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
}

/**
 * Session list rules for the chat panel. Conversations are already persisted
 * per project in chats.json; these turn that history into the switcher rows,
 * including the session currently open, which has no history row until its
 * first turn is recorded.
 */

export const NEW_SESSION_TITLE = 'New session';

export type AgentChatSessionRow = {
  readonly conversationId: string;
  readonly title: string;
  /** ISO timestamp, or '' for a session with nothing recorded yet. */
  readonly updatedAt: string;
  readonly messageCount: number;
  readonly isActive: boolean;
};

export type AgentChatSessionRowsInput = {
  readonly entries: readonly AgentChatHistoryEntry[];
  /** Sessions are scoped to a project; null means no project is open. */
  readonly projectId: string | null;
  readonly activeConversationId: string;
};

export function buildAgentChatSessionRows({
  entries,
  projectId,
  activeConversationId
}: AgentChatSessionRowsInput): readonly AgentChatSessionRow[] {
  const rows: AgentChatSessionRow[] =
    projectId === null
      ? []
      : entries
          .filter((entry) => entry.projectId === projectId)
          .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .map((entry) => ({
            conversationId: entry.conversationId,
            title: entry.title,
            updatedAt: entry.updatedAt,
            messageCount: entry.messageCount,
            isActive: entry.conversationId === activeConversationId
          }));

  // The open session is listed even before its first turn is recorded, so the
  // switcher never looks like the conversation on screen does not exist.
  if (rows.some((row) => row.isActive)) return rows;
  return [
    { conversationId: activeConversationId, title: NEW_SESSION_TITLE, updatedAt: '', messageCount: 0, isActive: true },
    ...rows
  ];
}

/** Label for the switcher trigger: the open session's title. */
export function activeAgentChatSessionTitle(rows: readonly AgentChatSessionRow[]): string {
  return rows.find((row) => row.isActive)?.title ?? NEW_SESSION_TITLE;
}
