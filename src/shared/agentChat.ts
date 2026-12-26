import type { AgentArea } from './agentAreas';
import type { AgentFocusChoice } from './agentEditFocus';
import type { AgentApprovalGroup } from './agentApprovalGroups';
import type { EditAgentContextAsset, EditAgentProjectContext } from './editAgentContext';
import type { OpenAiAuthMode, ReasoningEffort } from './openAiAuth';

export type AgentChatMessageRole = 'user' | 'assistant' | 'tool';
export type AgentChatMessagePhase = 'commentary' | 'final_answer';
export function isAgentChatMessagePhase(value: unknown): value is AgentChatMessagePhase {
  return value === 'commentary' || value === 'final_answer';
}
export const CLAUDE_CODE_CHAT_MODEL_ID = 'local-cli:claude-code';
export const AGY_CHAT_MODEL_ID = 'local-cli:agy';
export const CODEX_CLI_CHAT_MODEL_ID = 'local-cli:codex';
export type LocalChatRuntime = 'claude-code' | 'agy' | 'codex' | 'opencode';
export const LOCAL_CHAT_MODEL_IDS: Readonly<Record<LocalChatRuntime, string>> = {
  'claude-code': CLAUDE_CODE_CHAT_MODEL_ID, agy: AGY_CHAT_MODEL_ID, codex: CODEX_CLI_CHAT_MODEL_ID, opencode: 'local-cli:opencode'
};
export const OPENCODE_CHAT_UNAVAILABLE = "OpenCode chat is unavailable because its text-only isolation cannot be enforced. Use another local CLI.";
export const AGY_CHAT_UNAVAILABLE = "Antigravity CLI is unavailable because global and plugin hooks cannot be isolated from project context. Choose Claude Code, Codex CLI, or a connected model provider.";
export type LocalChatRuntimeAction = 'status' | 'install' | 'connect';
export type LocalChatRuntimeStatus = 'not-installed' | 'sign-in-required' | 'connected' | 'unknown';
export type LocalChatModelRuntime = LocalChatRuntime;
export type LocalChatModel = { readonly id: string; readonly label: string; readonly efforts?: readonly string[]; readonly isDefault?: boolean };
export const LOCAL_CHAT_MODEL_NAME = /^[a-z0-9][a-z0-9._-]{0,127}$/i;
export const CLI_REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export function localReasoningLevels(values: readonly unknown[]): string[] {
  return CLI_REASONING_LEVELS.filter(level => values.includes(level));
}

export interface AgentChatDisplayMessage {
  readonly id: string;
  readonly role: AgentChatMessageRole;
  readonly text: string;
  /** Preserve provider lifecycle when assistant history is replayed. */
  readonly phase?: AgentChatMessagePhase | undefined;
  readonly toolName?: string | undefined;
  readonly durationMs?: number;
}

export interface AgentChatProgress {
  readonly conversationId: string;
  readonly messages: readonly AgentChatDisplayMessage[];
  readonly activity?: AgentChatToolActivity;
}

export type AgentChatToolProgress = {
  readonly stage?: 'queued' | 'normalizing' | 'transcribing' | 'saving' | 'rendering' | 'copying-media' | 'reviewing-subtitles' | 'analyzing-footage' | 'planning';
  readonly percent?: number;
};

export type AgentChatToolActivity = AgentChatToolProgress & { readonly toolName: string };

export interface AgentToolCallProposal {
  /** Main-process validated eligibility; omitted for exact-action/spend tools. */
  readonly approvalGroup?: AgentApprovalGroup;
  /** Plain words from the main process about what approving will do. */
  readonly summary?: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly args: Record<string, unknown>;
}

export type AgentChatStatus = 'idle' | 'thinking' | 'awaiting-approval' | 'error';
export type AgentChatInteractionMode = 'project-tools' | 'proposal-only';
/** `auto-edit` covers timeline edits to the open project; `full-access` covers all local work on its saved family. */
export type AgentChatApprovalMode = 'ask' | 'auto-edit' | 'full-access';

export function resolveAgentChatInteractionMode(mode: AgentChatInteractionMode, text: string): AgentChatInteractionMode {
  const explicitNoApply = /(?:^|[.!?;]\s+)(?:please\s+)?(?:do\s+not|don['’]t)\s+(?:apply|execute|make)\s+(?:it|the (?:edit|changes?|proposal))(?:$|[.!?])/iu;
  const proposalOnly = /^(?:please\s+)?(?:show(?: me)?|provide|draft)\s+[^.!?\n]*\b(?:payload|proposal|plan)\s+only(?:$|[.!?])/iu;
  return mode === 'proposal-only' || explicitNoApply.test(text.trim()) || proposalOnly.test(text.trim())
    ? 'proposal-only'
    : 'project-tools';
}

export interface AgentChatEditDraft {
  readonly id: string;
  readonly projectId: string;
}

/**
 * How much of the model's context window the conversation is using, measured
 * from the last turn that reported usage. `limitTokens` is absent for models
 * whose context size the catalog does not publish.
 */
export interface AgentChatContextUsage {
  readonly usedTokens: number;
  readonly limitTokens?: number | undefined;
}

export interface AgentChatTurnState {
  readonly conversationId: string;
  readonly messages: readonly AgentChatDisplayMessage[];
  readonly pendingApproval: AgentToolCallProposal | null;
  readonly editDraft?: AgentChatEditDraft;
  /** Areas automatic focus chose for the latest request. */
  readonly focusAreas?: readonly AgentArea[];
  readonly status: AgentChatStatus;
  readonly error?: string | undefined;
  readonly contextUsage?: AgentChatContextUsage | undefined;
  /** The newest version this request saved, if any. */
  readonly savedProjectId?: string | undefined;
}

export interface AgentChatSendInput {
  readonly conversationId: string;
  readonly text: string;
  readonly modelId: string;
  readonly approvalMode?: AgentChatApprovalMode;
  /** Explicit opt-in; omitted requests retain ordinary project-tool behavior. */
  readonly interactionMode?: AgentChatInteractionMode | undefined;
  /** The one creative aspect the agent may change, or `auto` to let the app pick what the agent is shown. Omitted means everything. */
  readonly editFocus?: AgentFocusChoice | undefined;
  /** One step of a plan: the model sees this message alone, not the conversation around it. */
  readonly planStep?: boolean | undefined;
  readonly hasUnsavedTimeline?: boolean | undefined;
  /** Explicit renderer action to apply a main-owned draft in this conversation. */
  readonly applyEditDraftId?: string;
  readonly openAiAuthMode?: OpenAiAuthMode | undefined;
  readonly reasoningEffort?: ReasoningEffort | undefined;
  readonly ollamaBaseUrl?: string | undefined;
  /** Local Ollama models only. 0 turns the limit off. */
  readonly thinkingLimitSeconds?: number | undefined;
  readonly contextAssets?: readonly EditAgentContextAsset[] | undefined;
  readonly activeProject?: EditAgentProjectContext | undefined;
  /**
   * Transcript restored from persisted chat history. When the in-memory
   * conversation thread is empty (e.g. after a relaunch), these messages
   * re-seed the model so the conversation can continue where it left off.
   */
  readonly restoredMessages?: readonly AgentChatDisplayMessage[] | undefined;
}

/** Asks for a list of steps, one per editing focus. Nothing is edited. */
export type AgentChatPlanInput = Pick<AgentChatSendInput, 'conversationId' | 'text' | 'modelId' | 'openAiAuthMode' | 'reasoningEffort' | 'ollamaBaseUrl'> & { readonly projectId: string };

/**
 * `approve` runs the call once; `always` allows a validated scoped capability (when advertised), otherwise that tool for
 * the rest of the conversation; `deny` refuses it and may carry feedback that
 * reaches the model as a correction instead of a bare refusal.
 */
export type AgentToolApprovalDecision = 'approve' | 'always' | 'deny';

/** Persist the live project before executing saved-project tools. */
export async function prepareProjectForAgentApproval(_toolName: string, decision: AgentToolApprovalDecision, prepareProject?: () => Promise<boolean>, mode?: AgentChatInteractionMode): Promise<boolean> {
  return decision === 'deny' || mode === 'proposal-only' || !prepareProject ? true : prepareProject();
}
export async function prepareProjectForAgentSend(mode: AgentChatInteractionMode, prepareProject?: () => Promise<boolean>): Promise<boolean> {
  return mode === 'project-tools' && prepareProject ? prepareProject() : true;
}

export interface AgentChatApprovalInput {
  readonly conversationId: string;
  readonly toolCallId: string;
  readonly decision: AgentToolApprovalDecision;
  readonly feedback?: string | undefined;
}

/** Fold the conversation into a summary so it keeps fitting the context window. */
export interface AgentChatCompactInput {
  readonly conversationId: string;
}

export interface AgentChatResetInput {
  readonly conversationId: string;
}

/** Cancel the named conversation; main must settle input release before returning. */
export interface AgentChatCancelInput {
  readonly conversationId: string;
}

/** One persisted Edit Agent conversation, stored inside its project folder. */
export interface AgentChatStoredConversation {
  readonly id: string;
  readonly chatTab?: import('./editAgentContext').EditAgentChatTab;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: readonly AgentChatDisplayMessage[];
}

/** Path-free summary row for the home screen chat history list. */
export interface AgentChatHistoryEntry {
  readonly projectId: string;
  readonly chatTab?: import('./editAgentContext').EditAgentChatTab;
  readonly projectName: string;
  readonly conversationId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly messageCount: number;
}

export interface AgentChatHistoryGetInput {
  readonly projectId: string;
  readonly conversationId: string;
}
