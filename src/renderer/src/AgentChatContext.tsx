import { storedLocalChatSelection, storeLocalChatSelection, type LocalChatSelection } from './localChatSelection';
import { createContext, useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { AgentChatApprovalMode, AgentChatEditDraft, AgentChatToolActivity } from '../../shared/agentChat';
import type { AgentArea } from '../../shared/agentAreas';
import type { AgentFocusChoice } from '../../shared/agentEditFocus';
import { agentPlanBase, editAgentPlanSteps, settleAgentPlanStep, startAgentPlan, type AgentPlanRun, type AgentPlanStep } from '../../shared/agentTaskPlan';
import type { AgentChatContextUsage, AgentChatDisplayMessage, AgentChatHistoryEntry, AgentChatStatus, AgentToolApprovalDecision, AgentToolCallProposal, AgentChatInteractionMode, AgentChatTurnState } from '../../shared/agentChat';
import { LOCAL_CHAT_MODEL_IDS, prepareProjectForAgentApproval, prepareProjectForAgentSend, resolveAgentChatInteractionMode, type LocalChatModel, type LocalChatRuntime } from '../../shared/agentChat';
import type { EditAgentProjectContext } from '../../shared/editAgentContext';
import type { AiDomainModelConfig } from '../../shared/aiDomainModels';
import { isProviderConnected } from '../../shared/llmProviders';
import { type ReasoningEffort } from '../../shared/openAiAuth';
import {
  REASONING_EFFORT_STORAGE_KEY,
  parseReasoningEfforts,
  resolveReasoningEffort,
  serializeReasoningEfforts,
  withReasoningEffort
} from './reasoningEffortPreferences';
import { buildAgentChatSessionRows, type AgentChatSessionRow } from './agentChatSessions';
import { mergePendingUserMessage } from './agentChatTranscript';
import { useAiDomainModel } from './AiDomainModelContext';
import { useLlmModel } from './LlmProviderContext';
import { readProjectChatDraft, writeProjectChatDraft } from './workspaceRestore';

const FULL_ACCESS_STORAGE_KEY = 'openvideo-agent-full-access-v1';

function createConversationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `conv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const NO_AREAS: readonly AgentArea[] = [];

/** Keeps the permission it was written under. */
type QueuedMessage = { readonly id: string; readonly text: string; readonly mode: AgentChatInteractionMode; readonly approvalMode: AgentChatApprovalMode };
type PlanTurn = { readonly step: AgentPlanStep; readonly projectId: string };
type TurnScope = { readonly projectId: string | null; readonly conversationId: string; readonly mode: AgentChatInteractionMode };

/** The one permission choice shown in the chat. `plan` proposes edits; the others run them with fewer and fewer questions. */
export type AgentChatPermission = 'plan' | AgentChatApprovalMode;

const APPROVAL_ORDER: readonly AgentChatApprovalMode[] = ['ask', 'auto-edit', 'full-access'];
/** Work given earlier never gains access from a later choice, but a stricter choice holds at once. */
const stricterApproval = (given: AgentChatApprovalMode, now: AgentChatApprovalMode): AgentChatApprovalMode =>
  APPROVAL_ORDER[Math.min(APPROVAL_ORDER.indexOf(given), APPROVAL_ORDER.indexOf(now))]!;

interface AgentChatController {
  readonly permission: AgentChatPermission;
  readonly setPermission: (permission: AgentChatPermission) => void;
  readonly editFocus: AgentFocusChoice;
  readonly setEditFocus: (focus: AgentFocusChoice) => void;
  /** Areas automatic focus chose for the latest request in this conversation. */
  readonly focusAreas: readonly AgentArea[];
  /** Requests become a list of steps, one per focus, that the user checks before they run. */
  readonly stepByStep: boolean;
  readonly chooseStepByStep: () => void;
  readonly plan: AgentPlanRun | null;
  readonly isPlanning: boolean;
  readonly editPlanSteps: (steps: readonly AgentPlanStep[]) => void;
  /** Runs the unfinished steps, or everything from the given step on. */
  readonly runPlan: (fromId?: string) => void;
  readonly dismissPlan: () => void;
  readonly activity: AgentChatToolActivity | null;
  readonly editDraft: AgentChatEditDraft | null;
  readonly hasUnsavedTimeline: boolean;
  readonly applyEditDraft: (label: string) => Promise<void>;
  readonly selectedModel: AiDomainModelConfig;
  readonly isLocalModel: boolean;
  readonly hasConnectedProvider: boolean;
  /** True when the selected model's provider is usable: local, or cloud with a stored key. */
  readonly modelReady: boolean;
  readonly localChatRuntime: LocalChatRuntime | null;
  readonly localChatModel: LocalChatModel | null;
  readonly setLocalChatRuntime: (runtime: LocalChatRuntime | null, model?: LocalChatModel) => void;
  /** Thinking effort chosen for the active model (undefined = provider default). */
  readonly reasoningEffort: ReasoningEffort | undefined;
  readonly setReasoningEffort: (effort: ReasoningEffort | undefined) => void;
  readonly input: string;
  readonly setInput: (value: string) => void;
  readonly messages: readonly AgentChatDisplayMessage[];
  readonly pendingApproval: AgentToolCallProposal | null;
  readonly status: AgentChatStatus;
  readonly error: string | undefined;
  readonly isBusy: boolean;
  readonly activeProject: EditAgentProjectContext | null;
  /** Context window consumed by the conversation, when a turn reported it. */
  readonly contextUsage: AgentChatContextUsage | undefined;
  /** Saved conversations for this project, plus the one currently open. */
  readonly sessions: readonly AgentChatSessionRow[];
  readonly historyEntries: readonly AgentChatHistoryEntry[];
  readonly startNewSession: () => void;
  readonly switchSession: (conversationId: string) => Promise<void>;
  readonly deleteSession: (conversationId: string) => Promise<boolean>;
  readonly sendMessage: (text: string) => Promise<void>;
  readonly queuedMessages: readonly QueuedMessage[];
  readonly isCancelling: boolean;
  readonly sendMessageNow: (text: string) => void;
  readonly prioritizeQueuedMessage: (id: string) => void;
  readonly removeQueuedMessage: (id: string) => void;
  readonly respondToApproval: (decision: AgentToolApprovalDecision, feedback?: string) => Promise<void>;
  readonly cancelConversation: () => Promise<void>;
  readonly resetConversation: () => Promise<void>;
  /** Folds the conversation into a summary so it keeps fitting the window. */
  readonly compactConversation: () => Promise<void>;
}

const AgentChatContext = createContext<AgentChatController | null>(null);

/** A persisted conversation to load into the chat panel (from home screen history). */
export type AgentChatRestoreRequest = {
  readonly conversationId: string;
  readonly messages: readonly AgentChatDisplayMessage[];
};

type AgentChatProviderProps = {
  readonly hasUnsavedTimeline?: boolean;
  readonly activeProject: EditAgentProjectContext | null;
  readonly prepareProject?: () => Promise<boolean>;
  readonly restoreRequest?: AgentChatRestoreRequest | null;
  readonly onRestoreHandled?: () => void;
  readonly children: ReactNode;
};

export function AgentChatProvider({ activeProject, prepareProject, hasUnsavedTimeline = true, restoreRequest = null, onRestoreHandled, children }: AgentChatProviderProps): ReactElement {
  const [interactionMode, setInteractionMode] = useState<AgentChatInteractionMode>('project-tools');
  const { providerConfig, credentialStatus } = useLlmModel();
  const { selectedModel: getSelectedDomainModel, hasConnectedProvider } = useAiDomainModel();
  const selectedModel = getSelectedDomainModel('edit-agent');
  const [{ runtime: localChatRuntime, model: localChatModel }, setLocalSelection] = useState<LocalChatSelection>(storedLocalChatSelection);
  const setLocalChatRuntime = (runtime: LocalChatRuntime | null, model?: LocalChatModel): void => {
    const selection = { runtime, model: runtime && model ? model : null };
    setLocalSelection(selection);
    storeLocalChatSelection(selection);
  };
  const localModelId = localChatRuntime
    ? `${LOCAL_CHAT_MODEL_IDS[localChatRuntime]}${localChatModel ? `/${localChatModel.id}` : ''}` : null;
  const conversationIdRef = useRef<string>(createConversationId());

  const projectId = activeProject?.rootProjectId ?? activeProject?.projectId ?? null;
  const sessionKey = projectId;
  const readSharedDraft = () => readProjectChatDraft(projectId, activeProject ? [
    `${activeProject.projectId}:${activeProject.chatTab ?? 'edit'}`, `${projectId}:edit`, `${projectId}:original`
  ] : []);
  const [input, setInputState] = useState(readSharedDraft);
  const setInput = (draft: string): void => {
    setInputState(draft);
    writeProjectChatDraft(projectId, draft);
  };
  const [messages, setMessages] = useState<readonly AgentChatDisplayMessage[]>([]);
  const [pendingApproval, setPendingApprovalState] = useState<AgentToolCallProposal | null>(null);
  const [editDraft, setEditDraft] = useState<AgentChatEditDraft | null>(null);
  const activeChatProjectIdRef = useRef<string | null>(null);
  activeChatProjectIdRef.current = projectId;
  const approvalScopeRef = useRef<TurnScope | null>(null);
  const setPendingApproval = (proposal: AgentToolCallProposal | null, scope: TurnScope = {
    projectId: activeChatProjectIdRef.current, conversationId: conversationIdRef.current, mode: 'project-tools'
  }): void => {
    approvalScopeRef.current = proposal === null ? null : scope;
    setPendingApprovalState(proposal);
  };
  const [status, setStatus] = useState<AgentChatStatus>('idle');
  const [activity, setActivity] = useState<AgentChatToolActivity | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const [isBusy, setIsBusy] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [queues, setQueues] = useState<ReadonlyMap<string, readonly QueuedMessage[]>>(new Map());
  const queuedMessages = queues.get(conversationIdRef.current) ?? [];
  const pausedQueues = useRef(new Set<string>());
  const turnInFlight = useRef(false);
  const turnRevision = useRef(0);
  const [contextUsage, setContextUsage] = useState<AgentChatContextUsage | undefined>(undefined);
  const [historyEntries, setHistoryEntries] = useState<readonly AgentChatHistoryEntry[]>([]);
  const [historyProjectId, setHistoryProjectId] = useState<string | null>(null);
  // Re-read after each turn so a session that just got its title shows it.
  const [historyRevision, setHistoryRevision] = useState(0);
  const [activeConversationId, setActiveConversationId] = useState(conversationIdRef.current);
  const [automaticConversation, setAutomaticConversation] = useState<string | null>(null);
  // Full access is a standing choice, so it outlives the chat and the app session. Auto-edit covers one chat.
  const [fullAccess, setFullAccess] = useState(() => {
    try { return window.localStorage.getItem(FULL_ACCESS_STORAGE_KEY) === 'true'; } catch { return false; }
  });
  const approvalMode = fullAccess ? 'full-access' : automaticConversation === activeConversationId ? 'auto-edit' : 'ask';
  const setApprovalMode = (mode: AgentChatApprovalMode): void => {
    setFullAccess(mode === 'full-access');
    setAutomaticConversation(mode === 'auto-edit' ? activeConversationId : null);
    try { window.localStorage.setItem(FULL_ACCESS_STORAGE_KEY, String(mode === 'full-access')); } catch { /* The choice still holds for this session. */ }
  };
  const permission: AgentChatPermission = interactionMode === 'proposal-only' ? 'plan' : approvalMode;
  /** What was allowed when the steps were started. */
  const planApproval = useRef<AgentChatApprovalMode>('ask');
  const setPermission = (next: AgentChatPermission): void => {
    setInteractionMode(next === 'plan' ? 'proposal-only' : 'project-tools');
    // Planning also ends full access, so it never comes back unasked in the next chat.
    setApprovalMode(next === 'plan' ? 'ask' : next);
  };
  // Kept with its conversation, so a new one never starts quietly restricted.
  const [focusChoice, setFocusChoice] = useState<{ readonly conversationId: string; readonly focus: AgentFocusChoice; readonly stepByStep?: true } | null>(null);
  const [chosenAreas, setChosenAreas] = useState<{ readonly conversationId: string; readonly areas: readonly AgentArea[] } | null>(null);
  const editFocus = focusChoice?.conversationId === activeConversationId ? focusChoice.focus : 'auto';
  const focusAreas = editFocus === 'auto' && chosenAreas?.conversationId === activeConversationId ? chosenAreas.areas : NO_AREAS;
  const stepByStep = focusChoice?.conversationId === activeConversationId && focusChoice.stepByStep === true;
  const [storedPlan, setPlan] = useState<AgentPlanRun | null>(null);
  const plan = storedPlan?.conversationId === activeConversationId ? storedPlan : null;
  const [isPlanning, setIsPlanning] = useState(false);
  /** How the last turn ended; null until it does. */
  const [turnOutcome, setTurnOutcome] = useState<{ readonly savedProjectId?: string | undefined; readonly problem?: string | undefined } | null>(null);
  // Transcript restored from history: sent along with the next message so the
  // main process can re-seed an empty (e.g. post-relaunch) conversation thread.
  const restoredSeedRef = useRef<readonly AgentChatDisplayMessage[] | null>(null);
  const cancelInFlightRef = useRef<Promise<void> | null>(null);
  // Effort is stored per model, so switching models keeps each choice.
  const [reasoningEfforts, setReasoningEfforts] = useState<Readonly<Record<string, ReasoningEffort>>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      return parseReasoningEfforts(window.localStorage.getItem(REASONING_EFFORT_STORAGE_KEY));
    } catch {
      return {};
    }
  });

  const isLocalModel = selectedModel.executionPath === 'local';
  // OpenAI has two connection methods: a stored API key, or ChatGPT sign-in for
  // Codex-family models. Either one makes the model runnable.
  const openAiAuthMode = selectedModel.openAiAuthMode ?? 'api-key';
  const reasoningModel = localModelId ? { id: localModelId, efforts: localChatModel?.efforts } : selectedModel;
  const reasoningEffort = resolveReasoningEffort(reasoningEfforts, reasoningModel);

  const setReasoningEffort = (effort: ReasoningEffort | undefined): void => {
    setReasoningEfforts((current) => {
      const next = withReasoningEffort(current, reasoningModel.id, effort);
      if (next !== current) {
        try {
          window.localStorage.setItem(REASONING_EFFORT_STORAGE_KEY, serializeReasoningEfforts(next));
        } catch {
          // The in-memory choice stays usable when local storage is unavailable.
        }
      }
      return next;
    });
  };
  const modelReady = localModelId !== null || (selectedModel.available && selectedModel.id.length > 0 &&
    (openAiAuthMode === 'chatgpt' || isProviderConnected(selectedModel.providerId, credentialStatus)));

  const activeSessionKeyRef = useRef(sessionKey);
  activeSessionKeyRef.current = sessionKey;
  const previousSessionKeyRef = useRef(sessionKey);
  const [renderedSessionKey, setRenderedSessionKey] = useState(sessionKey);
  const hydratedSessionsRef = useRef(new Set<string>());
  const projectSessionsRef = useRef(new Map<string, {
    conversationId: string;
    messages: readonly AgentChatDisplayMessage[];
    input: string;
    contextUsage: AgentChatContextUsage | undefined;
  }>());

  const activateSession = (conversationId: string, transcript: readonly AgentChatDisplayMessage[] | null, draft = '', preserveInteractionMode = false): void => {
    conversationIdRef.current = conversationId;
    setActiveConversationId(conversationId);
    restoredSeedRef.current = transcript;
    if (!preserveInteractionMode) setInteractionMode('project-tools');
    setEditDraft(null);
    setMessages(transcript ?? []);
    setPendingApproval(null);
    setStatus('idle');
    setActivity(null);
    setError(undefined);
    setInputState(draft);
    setContextUsage(undefined);
  };

  useEffect(() => {
    const previousKey = previousSessionKeyRef.current;
    if (previousKey === sessionKey) return;
    if (previousKey !== null) {
      projectSessionsRef.current.set(previousKey, { conversationId: conversationIdRef.current, messages, input, contextUsage });
    }

    previousSessionKeyRef.current = sessionKey;
    setRenderedSessionKey(sessionKey);
    const session = sessionKey === null ? undefined : projectSessionsRef.current.get(sessionKey);
    activateSession(session?.conversationId ?? createConversationId(), session?.messages ?? null, session?.input ?? readSharedDraft());
    if (session !== undefined) {
      setContextUsage(session.contextUsage);
    }
  }, [sessionKey]);

  useEffect(() => {
    if (restoreRequest === null) return;
    activateSession(restoreRequest.conversationId, restoreRequest.messages);
    onRestoreHandled?.();
  }, [restoreRequest, onRestoreHandled]);

  useEffect(() => {
    if (projectId === null) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await window.videoTool.agentChatHistoryList();
        if (!cancelled && response.ok) {
          setHistoryEntries(response.value);
          setHistoryProjectId(projectId);
        }
      } catch {
        // Keep a usable conversation when history is temporarily unavailable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, historyRevision]);

  const sessions = buildAgentChatSessionRows({ entries: historyEntries, projectId, activeConversationId });

  const startNewSession = (): void => {
    if (isBusy || pendingApproval) return;
    activateSession(createConversationId(), null);
    setHistoryRevision((revision) => revision + 1);
  };

  const switchSession = async (conversationId: string, preserveDraft = false): Promise<void> => {
    if (isBusy || pendingApproval || projectId === null || conversationId === conversationIdRef.current) return;
    const previousConversationId = conversationIdRef.current;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatHistoryGet({ projectId, conversationId });
      if (activeSessionKeyRef.current !== sessionKey || conversationIdRef.current !== previousConversationId) return;
      if (!response.ok || response.value === null) {
        setStatus('error');
        setError(response.ok ? 'That conversation is no longer in this project.' : response.error.message);
        return;
      }
      // Automatic hydration belongs to the current composer, including a mode selected during the lookup.
      activateSession(conversationId, response.value.messages, preserveDraft ? input : '', preserveDraft);
    } catch (cause) {
      if (activeSessionKeyRef.current === sessionKey && conversationIdRef.current === previousConversationId) {
        setStatus('error');
        setError(cause instanceof Error ? cause.message : 'Could not open the chat session.');
      }
    } finally {
      setIsBusy(false);
    }
  };

  /** Forget one saved chat. Deleting the open chat continues in a new, empty one. */
  const deleteSession = async (conversationId: string): Promise<boolean> => {
    if (isBusy || pendingApproval || projectId === null) return false;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatHistoryDelete({ projectId, conversationId });
      if (!response.ok) return false;
      for (const [key, session] of projectSessionsRef.current) {
        if (session.conversationId === conversationId) projectSessionsRef.current.delete(key);
      }
      updateQueue(conversationId, () => []);
      pausedQueues.current.delete(conversationId);
      setPlan(current => current?.conversationId === conversationId ? null : current);
      setHistoryEntries(entries => entries.filter(entry => entry.conversationId !== conversationId));
      setHistoryRevision(revision => revision + 1);
      if (conversationIdRef.current === conversationId) activateSession(createConversationId(), null);
      return true;
    } catch {
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  useEffect(() => {
    if (historyProjectId !== projectId || isBusy || projectId === null || sessionKey === null || sessionKey !== renderedSessionKey ||
      hydratedSessionsRef.current.has(sessionKey)) return;
    hydratedSessionsRef.current.add(sessionKey);
    const cached = projectSessionsRef.current.get(sessionKey);
    if (cached?.messages.length || messages.length) return;
    const saved = historyEntries.filter(entry => entry.projectId === projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    if (saved) void switchSession(saved.conversationId, true);
  }, [sessionKey, renderedSessionKey, historyProjectId, historyEntries, isBusy]);

  const subscribeToTurnProgress = (conversationId: string): (() => void) | undefined =>
    window.videoTool.onAgentChatProgress?.(progress => {
      if (progress.conversationId === conversationId && conversationIdRef.current === conversationId &&
        activeSessionKeyRef.current === sessionKey && cancelInFlightRef.current === null) {
        setMessages(progress.messages);
        setActivity(progress.activity ?? null);
      }
    });

  const recordOutcome = (turn: AgentChatTurnState): void => {
    if (turn.pendingApproval) return;
    const reply = turn.messages.at(-1);
    const problem = turn.error ?? (turn.savedProjectId ? undefined : reply?.role === 'assistant' ? reply.text : undefined);
    setTurnOutcome({ savedProjectId: turn.savedProjectId, problem });
  };

  const sendTurn = async (text: string, clearDraft: boolean, mode: AgentChatInteractionMode, applyEditDraftId?: string, planTurn?: PlanTurn, allowed: AgentChatApprovalMode = approvalMode): Promise<void> => {
    if (turnInFlight.current || cancelInFlightRef.current || pendingApproval || (!modelReady && !applyEditDraftId) || renderedSessionKey !== sessionKey) return;
    turnInFlight.current = true;
    const revision = ++turnRevision.current;
    const requestScope = { projectId: activeChatProjectIdRef.current, conversationId: conversationIdRef.current, mode };
    const isCurrent = () => revision === turnRevision.current &&
      activeChatProjectIdRef.current === requestScope.projectId && conversationIdRef.current === requestScope.conversationId;

    // Echo the turn immediately. The main-process round trip takes as long as
    // the model does, so waiting for it leaves the panel looking like the
    // message was dropped.
    const pendingUserMessage: AgentChatDisplayMessage = {
      id: `pending-user-${createConversationId()}`,
      role: 'user',
      text
    };
    setMessages((current) => [...current, pendingUserMessage]);
    setIsBusy(true);
    setError(undefined);


    setStatus('thinking');
    setEditDraft(null);
    setTurnOutcome(null);
    if (clearDraft) setInput('');

    let unsubscribe: (() => void) | undefined;
    try {
      if (!applyEditDraftId && activeProject !== null && !await prepareProjectForAgentSend(mode, prepareProject)) {
        throw new Error('Save the open timeline before asking the agent to edit it.');
      }
      if (!isCurrent()) return;
      unsubscribe = subscribeToTurnProgress(requestScope.conversationId);
      const response = await window.videoTool.agentChatSend({
        conversationId: conversationIdRef.current,
        text,
        // Running a plan is the approval for its edits. Paid and external tools still ask.
        approvalMode: planTurn && allowed === 'ask' ? 'auto-edit' : allowed,
        modelId: localModelId ?? selectedModel.id,
        interactionMode: mode,
        editFocus: planTurn?.step.focus ?? editFocus,
        ...(planTurn ? { planStep: true } : {}),
        ...(applyEditDraftId === undefined ? {} : { applyEditDraftId }),
        hasUnsavedTimeline,
        ollamaBaseUrl: providerConfig.ollamaBaseUrl,
        thinkingLimitSeconds: providerConfig.ollamaThinkingLimitSeconds,
        activeProject: activeProject === null ? undefined : planTurn ? { ...activeProject, projectId: planTurn.projectId } : activeProject,
        openAiAuthMode: localModelId === null ? openAiAuthMode : undefined,
        reasoningEffort,
        restoredMessages: restoredSeedRef.current ?? undefined
      });

      if (!isCurrent()) return;
      if (response.ok) {
        const emptyEarlyError = response.value.status === 'error' && response.value.messages.length === 0;
        if (!emptyEarlyError) {
          restoredSeedRef.current = null;
          setMessages(
            response.value.status === 'error'
              ? mergePendingUserMessage(response.value.messages, pendingUserMessage)
              : response.value.messages
          );
        }
        setContextUsage(response.value.contextUsage);
        setHistoryRevision((revision) => revision + 1);
        setPendingApproval(response.value.pendingApproval, requestScope);
        setEditDraft(response.value.editDraft ?? null);
        setChosenAreas({ conversationId: requestScope.conversationId, areas: response.value.focusAreas ?? NO_AREAS });
        setStatus(response.value.status);
        setError(response.value.error);
        recordOutcome(response.value);


      } else {
        // The echoed turn stays on screen so the error reads as a reply to it.
        setStatus('error');
        setError(response.error.message);
        setTurnOutcome({ problem: response.error.message });

      }
    } catch (cause) {
      if (!isCurrent()) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent request failed.');
      setTurnOutcome({ problem: cause instanceof Error ? cause.message : 'Agent request failed.' });

    } finally {
      unsubscribe?.();
      turnInFlight.current = false;
      setActivity(null);
      setIsBusy(false);
    }
  };

  const respondToApproval = async (decision: AgentToolApprovalDecision, feedback?: string): Promise<void> => {
    if (!pendingApproval || isBusy || turnInFlight.current || cancelInFlightRef.current) return;
    turnInFlight.current = true;
    const revision = ++turnRevision.current;
    const proposal = pendingApproval;
    const scope = approvalScopeRef.current;
    const assertApprovalScope = (): void => {
      if (scope === null || approvalScopeRef.current !== scope || activeChatProjectIdRef.current !== scope.projectId || conversationIdRef.current !== scope.conversationId) {
        throw new Error('The approval belongs to another project or conversation. Cancel it before continuing.');
      }
    };

    setIsBusy(true);
    setError(undefined);

    let unsubscribe: (() => void) | undefined;
    try {
      assertApprovalScope();
      if (activeProject !== null && !await prepareProjectForAgentApproval(proposal.toolName, decision, prepareProject, scope?.mode)) {
        throw new Error('Save the open timeline before approving the agent edit.');
      }
      if (revision !== turnRevision.current) return;
      assertApprovalScope();
      unsubscribe = subscribeToTurnProgress(scope!.conversationId);
      const response = await window.videoTool.agentChatApprove({
        conversationId: scope!.conversationId,
        toolCallId: proposal.toolCallId,
        decision,
        ...(feedback === undefined || feedback.trim().length === 0 ? {} : { feedback })
      });

      if (revision !== turnRevision.current || conversationIdRef.current !== scope?.conversationId) return;
      if (response.ok) {
        setContextUsage(response.value.contextUsage);
        setMessages(response.value.messages);
        setPendingApproval(response.value.pendingApproval, scope!);
        setStatus(response.value.status);
        setError(response.value.error);
        recordOutcome(response.value);


      } else {
        setStatus('error');
        setError(response.error.message);

      }
    } catch (cause) {
      if (revision !== turnRevision.current) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Agent approval failed.');

    } finally {
      unsubscribe?.();
      turnInFlight.current = false;
      setActivity(null);
      setIsBusy(false);
    }
  };

  const stopCurrentTurn = async (): Promise<void> => {
    if (typeof window.videoTool?.agentChatCancel !== 'function') return;
    if (cancelInFlightRef.current !== null) return cancelInFlightRef.current;
    const conversationId = conversationIdRef.current;
    ++turnRevision.current;
    setEditDraft(null);
    setIsCancelling(true);
    const promise = Promise.resolve().then(async () => {
      try {
        const response = await window.videoTool.agentChatCancel({ conversationId });
        if (conversationIdRef.current !== conversationId) return;
        if (response.ok) {
          restoredSeedRef.current = response.value.messages;
          setContextUsage(response.value.contextUsage);
          setMessages(response.value.messages);
          setPendingApproval(response.value.pendingApproval);
          setStatus(response.value.status);
          setError(response.value.error);
        } else {
          setStatus('error');
          setError(response.error.message);
        }
      } catch (cause) {
        if (conversationIdRef.current !== conversationId) return;
        setStatus('error');
        setError(cause instanceof Error ? cause.message : '요청을 중지하지 못했습니다. 다시 시도하세요.');
      } finally {
        setTurnOutcome({ problem: 'Stopped.' });
        cancelInFlightRef.current = null;
        setIsCancelling(false);
      }
    });
    cancelInFlightRef.current = promise;
    return promise;
  };

  const cancelConversation = async (): Promise<void> => {
    if (isPlanning) {
      ++turnRevision.current;
      setStatus('idle');
      await window.videoTool.agentChatPlanCancel({ conversationId: conversationIdRef.current });
      return;
    }
    pausedQueues.current.add(conversationIdRef.current);
    await stopCurrentTurn();
  };

  const updateQueue = (conversationId: string, update: (queue: readonly QueuedMessage[]) => readonly QueuedMessage[]): void => {
    setQueues(current => {
      const next = new Map(current);
      const queue = update(current.get(conversationId) ?? []);
      if (queue.length) next.set(conversationId, queue);
      else next.delete(conversationId);
      return next;
    });
  };
  const enqueue = (text: string, first = false): boolean => {
    if (!text.trim() || !modelReady || renderedSessionKey !== sessionKey) return false;
    const entry: QueuedMessage = { id: createConversationId(), text, mode: resolveAgentChatInteractionMode(interactionMode, text), approvalMode };
    updateQueue(conversationIdRef.current, queue => first ? [entry, ...queue] : [...queue, entry]);
    setInput('');
    return true;
  };
  const planSteps = async (text: string): Promise<boolean> => {
    if (turnInFlight.current || cancelInFlightRef.current || activeProject === null) return false;
    turnInFlight.current = true;
    const revision = ++turnRevision.current, conversationId = conversationIdRef.current, startProjectId = activeProject.projectId;
    setIsBusy(true);
    setIsPlanning(true);
    setStatus('thinking');
    setError(undefined);
    try {
      if (!await prepareProjectForAgentSend('project-tools', prepareProject)) throw new Error('Save the open timeline before asking the agent to edit it.');
      const response = await window.videoTool.agentChatPlan({ conversationId, text, projectId: startProjectId, modelId: localModelId ?? selectedModel.id,
        openAiAuthMode: localModelId === null ? openAiAuthMode : undefined, reasoningEffort, ollamaBaseUrl: providerConfig.ollamaBaseUrl });
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return false;
      if (!response.ok) throw new Error(response.error.message);
      setPlan({ conversationId, request: text, startProjectId, running: false, steps: response.value.map(task => ({ ...task, id: createConversationId(), status: 'waiting' })) });
      setStatus('idle');
      return true;
    } catch (cause) {
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return false;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'The steps could not be planned.');
      return false;
    } finally {
      turnInFlight.current = false;
      setIsPlanning(false);
      setIsBusy(false);
    }
  };
  const runPlan = (fromId?: string): void => {
    if (!plan || plan.running || permission === 'plan' || isBusy || turnInFlight.current || isCancelling || pendingApproval || !modelReady) return;
    pausedQueues.current.delete(plan.conversationId);
    setTurnOutcome(null);
    planApproval.current = approvalMode;
    setPlan(startAgentPlan(plan, fromId));
  };
  const sendMessage = async (text: string): Promise<void> => {
    if (!text.trim() || !modelReady || isPlanning || renderedSessionKey !== sessionKey) return;
    if (isBusy || turnInFlight.current || isCancelling || pendingApproval || plan?.running || queuedMessages.length) {
      enqueue(text);
      return;
    }
    pausedQueues.current.delete(conversationIdRef.current);
    const mode = resolveAgentChatInteractionMode(interactionMode, text);
    if (stepByStep && mode === 'project-tools') {
      if (await planSteps(text)) setInput('');
      return;
    }
    await sendTurn(text, true, mode);
  };

  const applyEditDraft = async (label: string): Promise<void> => {
    if (!editDraft || activeProject?.projectId !== editDraft.projectId || hasUnsavedTimeline ||
        queuedMessages.length > 0 || !label.trim()) return;
    await sendTurn(label, false, 'project-tools', editDraft.id);
  };
  const unblockQueue = (): void => {
    pausedQueues.current.delete(conversationIdRef.current);
    if (isBusy || pendingApproval || turnInFlight.current) void stopCurrentTurn();
    else if (status === 'error') setStatus('idle');
  };
  const sendMessageNow = (text: string): void => {
    if (!isCancelling && enqueue(text, true)) unblockQueue();
  };
  const prioritizeQueuedMessage = (id: string): void => {
    const message = queuedMessages.find(item => item.id === id);
    if (!message || isCancelling || !modelReady) return;
    updateQueue(conversationIdRef.current, queue => [message, ...queue.filter(item => item.id !== id)]);
    unblockQueue();
  };
  const removeQueuedMessage = (id: string) => updateQueue(conversationIdRef.current, queue => queue.filter(item => item.id !== id));

  useEffect(() => {
    const conversationId = conversationIdRef.current;
    const next = queuedMessages[0];
    if (!next || isBusy || turnInFlight.current || isCancelling || pendingApproval || plan?.running || status === 'error' ||
      !modelReady || renderedSessionKey !== sessionKey || pausedQueues.current.has(conversationId)) return;
    updateQueue(conversationId, queue => queue.filter(item => item.id !== next.id));
    const mode = permission === 'plan' ? 'proposal-only' : next.mode;
    if (stepByStep && mode === 'project-tools') void planSteps(next.text);
    else void sendTurn(next.text, false, mode, undefined, undefined, stricterApproval(next.approvalMode, approvalMode));
  }, [queues, activeConversationId, isBusy, isCancelling, pendingApproval, plan?.running, status, modelReady, renderedSessionKey, sessionKey]);

  // One step at a time, each on the version the step before it saved.
  useEffect(() => {
    if (!storedPlan?.running) return;
    if (plan === null) {
      setPlan(settleAgentPlanStep({ ...storedPlan, running: false }, {}));
      return;
    }
    if (isBusy || turnInFlight.current || isCancelling || pendingApproval || renderedSessionKey !== sessionKey) return;
    if (plan.steps.some(step => step.status === 'running')) {
      const settled = settleAgentPlanStep(plan, turnOutcome ?? {});
      // Follow-ups were written for the finished video, so they wait for the user after a stop.
      if (!settled.running && settled.steps.some(step => step.status !== 'done')) pausedQueues.current.add(plan.conversationId);
      setPlan(settled);
      return;
    }
    // Chosen while the steps were running: the one in progress ends, and no other starts.
    if (permission === 'plan') {
      pausedQueues.current.add(plan.conversationId);
      setPlan({ ...plan, running: false });
      return;
    }
    const step = plan.steps.find(candidate => candidate.status === 'waiting');
    if (!step) {
      setPlan({ ...plan, running: false });
      return;
    }
    setPlan({ ...plan, steps: plan.steps.map(candidate => candidate.id === step.id ? { ...candidate, status: 'running' } : candidate) });
    setTurnOutcome(null);
    void sendTurn(step.instruction, false, 'project-tools', undefined, { step, projectId: agentPlanBase(plan, step.id) },
      stricterApproval(planApproval.current, approvalMode));
  }, [storedPlan, plan, permission, isBusy, isCancelling, pendingApproval, turnOutcome, renderedSessionKey, sessionKey]);

  const compactConversation = async (): Promise<void> => {
    if (isBusy || pendingApproval || cancelInFlightRef.current) return;
    const revision = ++turnRevision.current;
    const conversationId = conversationIdRef.current;
    setIsBusy(true);
    setStatus('thinking');
    try {
      const response = await window.videoTool.agentChatCompact({ conversationId });
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      if (!response.ok) {
        setStatus('error');
        setError(response.error.message);

        return;
      }
      restoredSeedRef.current = null;
      setMessages(response.value.messages);
      setPendingApproval(response.value.pendingApproval);
      setStatus(response.value.status);
      setError(response.value.error);

      setContextUsage(response.value.contextUsage);
    } catch (cause) {
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Could not compact the conversation.');

    } finally {
      setIsBusy(false);
    }
  };

  const resetConversation = async (): Promise<void> => {
    if (isBusy || cancelInFlightRef.current) return;
    const revision = ++turnRevision.current;
    const conversationId = conversationIdRef.current;
    setIsBusy(true);
    try {
      const response = await window.videoTool.agentChatReset({ conversationId });
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      if (!response.ok) {
        setStatus('error');
        setError(response.error.message);

        return;
      }

      restoredSeedRef.current = null;
      updateQueue(conversationId, () => []);
      pausedQueues.current.delete(conversationId);
      setMessages([]);
      setPendingApproval(null);
      setEditDraft(null);
      setPlan(null);
      setStatus('idle');
      setError(undefined);


    } catch (cause) {
      if (revision !== turnRevision.current || conversationIdRef.current !== conversationId) return;
      setStatus('error');
      setError(cause instanceof Error ? cause.message : 'Could not reset the agent conversation.');

    } finally {
      setIsBusy(false);
    }
  };

  const controller: AgentChatController = {
    permission,
    setPermission,
    activity,
    editFocus,
    focusAreas,
    setEditFocus: focus => setFocusChoice({ conversationId: activeConversationId, focus }),
    stepByStep,
    chooseStepByStep: () => setFocusChoice({ conversationId: activeConversationId, focus: 'everything', stepByStep: true }),
    plan,
    isPlanning,
    editPlanSteps: steps => { if (plan) setPlan(steps.length ? editAgentPlanSteps(plan, steps) : null); },
    runPlan,
    dismissPlan: () => { if (!plan?.running) setPlan(null); },
    editDraft,
    hasUnsavedTimeline,
    applyEditDraft,
    selectedModel,
    hasConnectedProvider,
    isLocalModel,
    modelReady,
    localChatRuntime,
    localChatModel,
    setLocalChatRuntime,
    reasoningEffort,
    setReasoningEffort,
    input,
    setInput,
    messages,
    pendingApproval,
    status,
    error,
    isBusy,
    activeProject,
    contextUsage,
    sessions,
    historyEntries,
    startNewSession,
    switchSession,
    deleteSession,
    sendMessage,
    queuedMessages,
    isCancelling,
    sendMessageNow,
    prioritizeQueuedMessage,
    removeQueuedMessage,
    respondToApproval,
    cancelConversation,
    resetConversation,
    compactConversation
  };

  return <AgentChatContext.Provider value={controller}>{children}</AgentChatContext.Provider>;
}

export function useAgentChat(): AgentChatController {
  const context = useContext(AgentChatContext);
  if (context === null) {
    throw new Error('useAgentChat must be used within AgentChatProvider.');
  }
  return context;
}
