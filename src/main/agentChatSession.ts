import { randomUUID } from 'node:crypto';
import { restoredEditResult, readRestoredEditResult } from './agentChatRestoredEdits';
import { Command, INTERRUPT, isInterrupted, type StateSnapshot } from '@langchain/langgraph';
import type { AgentChatCompactInput } from '../shared/agentChat';
import type { AgentChatContextUsage } from '../shared/agentChat';
import type { BaseMessage } from '@langchain/core/messages';
import type {
  AgentChatApprovalInput,
  AgentChatApprovalMode,
  AgentChatEditDraft,
  AgentChatInteractionMode,
  AgentChatProgress,
  AgentChatToolActivity,
  AgentChatCancelInput,
  AgentChatDisplayMessage,
  AgentChatResetInput,
  AgentChatSendInput,
  AgentChatTurnState,
  AgentToolCallProposal
} from '../shared/agentChat';
import type { AgentArea } from '../shared/agentAreas';
import { agentFocusRefusal, isAgentFocusChoice, type AgentEditFocus } from '../shared/agentEditFocus';
import type { EditAgentContextAsset, EditAgentProjectContext } from '../shared/editAgentContext';
import { getDomainModel } from '../shared/aiDomainModels';
import { buildContextUsage, type TurnTokenUsage } from '../shared/agentChatUsage';
import type { OpenAiAuthMode, ReasoningEffort } from '../shared/openAiAuth';
import { isAiLike, isHumanMessage, isSystemMessage, isToolMessage, savedEdits, type AgentChatGraphBundle, type AgentChatProgressSink } from './agentChatGraph';
import { modelUsesResponsesApi } from './agentChatModel';
import { isAgentChatMessagePhase, resolveAgentChatInteractionMode } from '../shared/agentChat';
import { normalizeThinkingLimitSeconds } from '../shared/ollamaModels';
import { projectEditInput, repairProjectId, resolveEditRanges } from '../shared/projectEditBatch';
import type { OpenVideoMcpServer } from './openVideoMcpServer';
import { agentAssistantPhase, EDITOR_CHECK_METADATA_KEY, REPLACES_REPLY_METADATA_KEY, isEditorCheck, isInternalVisualEvidence } from './agentChatMessageMetadata';

interface ConversationConfig {
  readonly familyRootId: string | null;
  readonly approvalMode: AgentChatApprovalMode;
  readonly interactionMode: AgentChatInteractionMode;
  readonly editFocus: AgentEditFocus;
  /** The app picks what the agent is shown. It limits nothing, so the focus itself is then everything. */
  readonly autoFocus: boolean;
  readonly planStep: boolean;
  readonly modelId: string;
  readonly openAiAuthMode: OpenAiAuthMode | undefined;
  readonly reasoningEffort: ReasoningEffort | undefined;
  readonly ollamaBaseUrl: string | undefined;
  readonly thinkingLimitSeconds: number;
  readonly contextAssets: readonly EditAgentContextAsset[];
  readonly activeProject: EditAgentProjectContext | null;
}

type EditDraft = {
  readonly reference: AgentChatEditDraft;
  readonly payload: Parameters<OpenVideoMcpServer['createProjectEdit']>[0];
  readonly revision: string;
  /** The limit in force when it was proposed; applying it later must not lift that. */
  readonly editFocus: AgentEditFocus;
};

/** What automatic focus showed the agent, for the chat to name. */
function shownAreas(values: unknown): { focusAreas?: readonly AgentArea[] } {
  const areas = (values as { focusAreas?: readonly AgentArea[] | null } | undefined)?.focusAreas;
  return areas ? { focusAreas: areas } : {};
}

function parseEditDraftBody(draft: string | undefined): EditDraft['payload'] | null {
  if (!draft || draft.length > 64_000) return null;
  try {
    const parsed = projectEditInput.safeParse(JSON.parse(draft));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Undefined means an unrelated reply. Null means a malformed or ambiguous draft.
function readEditDraftPayload(text: string): EditDraft['payload'] | null | undefined {
  const drafts: (string | undefined)[] = [];
  let canonical = text.includes('```openscene-edit-draft');
  let openFence: { marker: string; start: number; isDraft: boolean } | undefined;
  for (const match of text.matchAll(/^ {0,3}(\x60{3,}|~{3,})([^\r\n]*)(?:\r?\n|$)/gmu)) {
    const marker = match[1]!;
    const label = match[2]!.trim().toLowerCase();
    if (openFence) {
      if (label || marker[0] !== openFence.marker[0] || marker.length < openFence.marker.length) continue;
      if (openFence.isDraft) drafts.push(text.slice(openFence.start, match.index));
      openFence = undefined;
    } else {
      canonical ||= label === 'openscene-edit-draft';
      openFence = { marker, start: match.index + match[0].length, isDraft: label === 'openscene-edit-draft' || label === 'json' };
    }
  }
  if (openFence?.isDraft) drafts.push(undefined);
  if (!canonical && drafts.length === 0 && /^\s*\{/u.test(text)) {
    return parseEditDraftBody(text) ?? undefined;
  }
  const parsed = drafts.map(parseEditDraftBody);
  if (!canonical && !parsed.some(payload => payload !== null)) return undefined;
  return parsed.length === 1 ? parsed[0] ?? null : null;
}

const FENCED_BLOCK = /^( {0,3})(`{3,}|~{3,})([^\r\n]*\r?\n)([\s\S]*?)^ {0,3}\2[ \t]*$/gmu;

/** Shows the times that will be used in place of a moment and a length. */
function showExactRanges(text: string, payload: EditDraft['payload']): string {
  const exact = JSON.stringify(payload, null, 2);
  if (parseEditDraftBody(text)) return `\`\`\`openscene-edit-draft\n${exact}\n\`\`\``;
  return text.replace(FENCED_BLOCK, (block, indent: string, marker: string, label: string, body: string) =>
    parseEditDraftBody(body) ? `${indent}${marker}${label}${exact}\n${marker}` : block);
}

function draftRejection(payload: EditDraft['payload'] | null, durationMs: number | null): string {
  const seconds = (ms: number) => `${Number((ms / 1000).toFixed(3))} s`;
  const overrun = durationMs ? payload?.ranges?.flatMap(range => 'endMs' in range ? [range] : []).find(range => range.endMs > durationMs) : undefined;
  return overrun && durationMs
    ? `The proposed range ${seconds(overrun.startMs)} to ${seconds(overrun.endMs)} runs past the end of the saved timeline, which is ${seconds(durationMs)} long. Nothing was changed. Ask for a range that ends by ${seconds(durationMs)}.`
    : 'The proposed edit could not be validated against the saved timeline. Request a fresh proposal.';
}

/** The ranges that do fit. The model still decides which one the user meant. */
function overrunCorrection(payload: EditDraft['payload'] | null, durationMs: number | null): string | null {
  const range = payload?.ranges?.length === 1 ? payload.ranges[0]! : undefined;
  if (!range || !('endMs' in range) || !durationMs || range.endMs <= durationMs || range.startMs >= durationMs) return null;
  const end = Math.floor(durationMs), lengthMs = range.endMs - range.startMs;
  return `[OpenScene check] The range ${range.startMs} to ${range.endMs} ms does not fit: the saved timeline ends at ${end} ms. ` +
    (lengthMs <= end ? `If the user asked for a fixed length, use startMs ${end - lengthMs} and endMs ${end}. ` : '') +
    `If the user named the start time, use startMs ${range.startMs} and endMs ${end}. ` +
    'Say in one sentence what changed and show the corrected openscene-edit-draft JSON block. Do not call tools.';
}

export class AgentChatSessionManager {
  private readonly graph: AgentChatGraphBundle['graph'];
  private readonly checkpointer: AgentChatGraphBundle['checkpointer'];
  private readonly createModel: AgentChatGraphBundle['createModel'];
  private readonly resolveProjectFamily: AgentChatGraphBundle['resolveProjectFamily'];
  private readonly conversationConfigs = new Map<string, ConversationConfig>();
  private readonly editDrafts = new Map<string, EditDraft>();
  private readonly activeTurns = new Map<string, { controller: AbortController; settled: Promise<void> }>();
  private readonly cancellations = new Map<string, Promise<AgentChatTurnState>>();
  private shuttingDown = false;
  constructor(
    bundle: AgentChatGraphBundle,
    private readonly editDraftService?: Pick<OpenVideoMcpServer, 'getSavedTimelineDurationMs' | 'getProjectEditDraftRevision' | 'validateProjectEditDraft' | 'createProjectEdit'>
  ) {
    this.graph = bundle.graph;
    this.checkpointer = bundle.checkpointer;
    this.createModel = bundle.createModel;
    this.resolveProjectFamily = bundle.resolveProjectFamily;
  }

  async sendMessage(input: AgentChatSendInput, onProgress?: (progress: AgentChatProgress) => void): Promise<AgentChatTurnState> {
    return this.runExclusive(input.conversationId, () => this.sendMessageUnchecked(input, onProgress), 'empty');
  }

  private async sendMessageUnchecked(input: AgentChatSendInput, onProgress?: (progress: AgentChatProgress) => void): Promise<AgentChatTurnState> {
    const requestedMode = input.interactionMode ?? 'project-tools';
    if (requestedMode !== 'project-tools' && requestedMode !== 'proposal-only') {
      return { conversationId: input.conversationId, messages: [], pendingApproval: null, status: 'error', error: 'Unsupported agent interaction mode.' };
    }
    const mode = resolveAgentChatInteractionMode(requestedMode, input.text);
    // An unknown focus must not fall back to unrestricted editing.
    const focusChoice = input.editFocus ?? 'everything';
    if (!isAgentFocusChoice(focusChoice)) return { conversationId: input.conversationId, messages: [], pendingApproval: null, status: 'error', error: 'Choose a supported editing focus.' };
    const autoFocus = focusChoice === 'auto', editFocus = autoFocus ? 'everything' : focusChoice;
    let familyRootId: string | null = null;
    if (this.resolveProjectFamily) {
      try {
        const family = input.activeProject ? await this.resolveProjectFamily(input.activeProject.projectId) : null;
        familyRootId = family?.rootProjectId ?? null;
        const previousRoot = this.conversationConfigs.get(input.conversationId)?.familyRootId;
        if ((input.activeProject && !familyRootId) || (previousRoot && previousRoot !== familyRootId)) {
          return { conversationId: input.conversationId, messages: [], pendingApproval: null, status: 'error',
            error: 'This conversation belongs to another project or its saved relationships are unavailable. Open that project or start a new project conversation.' };
        }
      } catch {
        return { conversationId: input.conversationId, messages: [], pendingApproval: null, status: 'error', error: 'The project conversation scope could not be verified.' };
      }
    }
    const existing = await this.graph.getState(this.runnableConfig(input.conversationId)).catch(() => null);
    const pending = existing ? findPendingProposal(existing) : null;
    if (pending) return { conversationId: input.conversationId,
      messages: toDisplayMessages((existing!.values as { messages?: BaseMessage[] }).messages ?? []),
      pendingApproval: pending, status: 'awaiting-approval', error: 'Respond to the current approval or cancel it before sending another request.' };
    if (input.applyEditDraftId !== undefined) {
      return this.applyEditDraft(input, mode);
    }
    this.editDrafts.delete(input.conversationId);
    this.conversationConfigs.set(input.conversationId, {
      familyRootId,
      approvalMode: input.approvalMode === 'auto-edit' || input.approvalMode === 'full-access' ? input.approvalMode : 'ask',
      interactionMode: mode,
      editFocus,
      autoFocus,
      planStep: input.planStep === true && mode === 'project-tools',
      modelId: input.modelId,
      openAiAuthMode: input.openAiAuthMode,
      reasoningEffort: input.reasoningEffort,
      ollamaBaseUrl: input.ollamaBaseUrl,
      thinkingLimitSeconds: normalizeThinkingLimitSeconds(input.thinkingLimitSeconds),
      contextAssets: input.contextAssets ?? [],
      activeProject: input.activeProject ? { ...input.activeProject, ...(familyRootId ? { rootProjectId: familyRootId } : {}) } : null
    });
    const { HumanMessage } = await import('@langchain/core/messages');

    try {
      const sourceProjectId = input.activeProject?.projectId;
      const revision = mode === 'proposal-only' && sourceProjectId
        ? await this.editDraftService?.getProjectEditDraftRevision(sourceProjectId)
        : null;
      const durationMs = mode === 'proposal-only' && sourceProjectId
        ? await this.editDraftService?.getSavedTimelineDurationMs(sourceProjectId) ?? null
        : null;
      const base = this.runnableConfig(input.conversationId, onProgress);
      const config = durationMs === null ? base : { ...base, configurable: { ...base.configurable, savedTimelineDurationMs: durationMs } };
      const seed = await this.restoredSeed(input);
      const result = await this.graph.invoke(
        { messages: [...seed, new HumanMessage(input.text)], consecutiveCommentary: 0, rejectedCalls: 0, retryPending: null, toolFailure: null },
        config
      );
      let turn = await this.toTurnState(input.conversationId, result);
      let reply = turn.messages.at(-1);
      if (mode === 'proposal-only' && turn.status === 'idle' && reply?.role === 'assistant') {
        let payload = readEditDraftPayload(reply.text);
        // One chance to correct itself. Still a proposal: nothing is saved either way.
        const correction = overrunCorrection(payload ?? null, durationMs);
        if (correction) {
          turn = await this.toTurnState(input.conversationId, await this.graph.invoke(
            { messages: [new HumanMessage({ content: correction, additional_kwargs: { [EDITOR_CHECK_METADATA_KEY]: true } })], consecutiveCommentary: 0, rejectedCalls: 0, retryPending: null, toolFailure: null }, config));
          reply = turn.messages.at(-1);
          if (turn.status !== 'idle' || reply?.role !== 'assistant') return turn;
          payload = readEditDraftPayload(reply.text) ?? null;
        }
        if (payload === undefined) return turn;
        const repairedId = repairProjectId(payload?.projectId, sourceProjectId);
        const moment = durationMs !== null && payload?.ranges?.some(range => 'aroundMs' in range);
        if (payload && (repairedId || moment)) {
          try {
            payload = { ...payload, ...(repairedId ? { projectId: repairedId } : {}), ...(moment ? { ranges: resolveEditRanges(payload.ranges!, durationMs) } : {}) };
          } catch (error) {
            return { ...turn, error: `${(error as Error).message} Nothing was changed.` };
          }
          turn = await this.rewriteReply(input.conversationId, text => showExactRanges(text, payload!));
        }
        if (revision && sourceProjectId && payload?.projectId === sourceProjectId &&
            agentFocusRefusal(editFocus, 'createProjectEdit', payload) === null &&
            await this.editDraftService?.validateProjectEditDraft(payload, revision, config.signal, editFocus)) {
          config.signal?.throwIfAborted();
          const reference = { id: randomUUID(), projectId: sourceProjectId };
          this.editDrafts.set(input.conversationId, { reference, payload, revision, editFocus });
          return { ...turn, editDraft: reference };
        }
        return { ...turn, error: draftRejection(payload, durationMs) };
      }
      return turn;
    } catch (err) {
      return this.errorState(input.conversationId, err);
    }
  }

  /** Replaces the text of the newest reply, so the user and later turns both see the same words. */
  private async rewriteReply(conversationId: string, rewrite: (text: string) => string): Promise<AgentChatTurnState> {
    const { AIMessage } = await import('@langchain/core/messages');
    const config = this.runnableConfig(conversationId);
    const read = async () => (await this.graph.getState(config)).values as { messages?: BaseMessage[] };
    const last = (await read()).messages?.at(-1);
    if (last && isAiLike(last)) {
      const content = typeof last.content === 'string' ? rewrite(last.content)
        : last.content.map(block => block.type === 'text' && typeof block.text === 'string' ? { ...block, text: rewrite(block.text) } : block);
      const usage = (last as InstanceType<typeof AIMessage>).usage_metadata;
      await this.graph.updateState(config, { messages: [new AIMessage({ ...(last.id ? { id: last.id } : {}), content: content as string,
        additional_kwargs: { ...last.additional_kwargs, [REPLACES_REPLY_METADATA_KEY]: true }, response_metadata: last.response_metadata, ...(usage ? { usage_metadata: usage } : {}) })] }, 'agent');
    }
    return this.toTurnState(conversationId, await read());
  }

  private async applyEditDraft(input: AgentChatSendInput, mode: AgentChatInteractionMode): Promise<AgentChatTurnState> {
    const { conversationId } = input;
    const draft = this.editDrafts.get(conversationId);
    if (!draft || draft.reference.id !== input.applyEditDraftId || draft.reference.projectId !== input.activeProject?.projectId ||
        mode !== 'project-tools' || !this.editDraftService) {
      return this.errorState(conversationId, new Error('This proposal is no longer available for the open project.'));
    }
    if (input.hasUnsavedTimeline !== false) {
      const turn = await this.errorState(conversationId, new Error('Save or discard your unsaved changes before applying a proposal.'));
      return { ...turn, editDraft: draft.reference };
    }

    // Consume this exact proposal before starting the write. A lost response or
    // second click must never start another child transaction.
    this.editDrafts.delete(conversationId);
    const config = this.runnableConfig(conversationId);
    try {
      const result = await this.editDraftService.createProjectEdit(draft.payload, config.signal, undefined, draft.revision, draft.editFocus);
      if (!result.success || !('name' in result)) {
        return this.errorState(conversationId, new Error(result.error ?? 'The proposal could not be applied.'));
      }
      const { AIMessage, HumanMessage, ToolMessage } = await import('@langchain/core/messages');
      const callId = draft.reference.id;
      const messages = [
        new HumanMessage(input.text),
        new AIMessage({ content: '', tool_calls: [{ id: callId, name: 'createProjectEdit', args: draft.payload }] }),
        new ToolMessage({ name: 'createProjectEdit', tool_call_id: callId, content: JSON.stringify(result) }),
        new AIMessage(`Created editable child ${result.name}.`)
      ];
      await this.graph.updateState(config, { messages }, 'agent');
      const snapshot = await this.graph.getState(config);
      return this.toTurnState(conversationId, snapshot.values);
    } catch (error) {
      return this.errorState(conversationId, error);
    }
  }

  /** Project the given conversation is scoped to, if any. */
  getActiveProject(conversationId: string): EditAgentProjectContext | null {
    return this.conversationConfigs.get(conversationId)?.activeProject ?? null;
  }

  /**
   * When a conversation restored from persisted history continues after the
   * in-memory thread is gone (e.g. app relaunch), replay the transcript into
   * the empty thread so the model keeps its context. A thread that already
   * has messages wins over the restored copy.
   */
  private async restoredSeed(input: AgentChatSendInput): Promise<BaseMessage[]> {
    const restored = input.restoredMessages ?? [];
    if (restored.length === 0) return [];

    const snapshot = await this.graph.getState(this.runnableConfig(input.conversationId)).catch(() => null);
    const existing = ((snapshot?.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
    if (existing.length > 0) return [];

    const { AIMessage, HumanMessage } = await import('@langchain/core/messages');
    const family = input.activeProject && this.resolveProjectFamily ? await this.resolveProjectFamily(input.activeProject.projectId) : null;
    const keepPhase = modelUsesResponsesApi(input.modelId, input.openAiAuthMode);
    return restored.flatMap((message): BaseMessage[] => {
      if (!message.text.trim()) return [];
      if (message.role === 'tool') {
        const reference = family ? restoredEditResult(message, family) : null;
        return reference ? [reference] : [];
      }
      return [message.role === 'user' ? new HumanMessage(message.text) : new AIMessage({
        content: keepPhase && isAgentChatMessagePhase(message.phase) ? [{ type: 'text', text: message.text, phase: message.phase }] : message.text
      })];
    });
  }

  async respondToApproval(input: AgentChatApprovalInput, onProgress?: (progress: AgentChatProgress) => void): Promise<AgentChatTurnState> {
    return this.runExclusive(input.conversationId, () => this.respondToApprovalUnchecked(input, onProgress));
  }

  private async respondToApprovalUnchecked(input: AgentChatApprovalInput, onProgress?: (progress: AgentChatProgress) => void): Promise<AgentChatTurnState> {
    const config = this.runnableConfig(input.conversationId, onProgress);

    try {
      const snapshot = await this.graph.getState(config);
      const actualPending = findPendingProposal(snapshot);

      if (!actualPending || actualPending.toolCallId !== input.toolCallId) {
        const messages = ((snapshot.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
        return {
          conversationId: input.conversationId,
          messages: toDisplayMessages(messages),
          pendingApproval: actualPending,
          status: actualPending ? 'awaiting-approval' : 'idle',
          error: 'This approval no longer matches the agent\'s current pending action. Ignored.'
        };
      }

      if (this.conversationConfigs.get(input.conversationId)?.interactionMode !== 'project-tools') {
        return this.errorState(input.conversationId, new Error('This turn cannot approve a project action.'));
      }

      if (input.feedback !== undefined && input.feedback.trim().length > 0) {
        await this.graph.updateState(config, { toolFeedback: { [input.toolCallId]: input.feedback } });
      }
      const result = await this.graph.invoke(new Command({ resume: input.decision }), config);
      return await this.toTurnState(input.conversationId, result);
    } catch (err) {
      return this.errorState(input.conversationId, err);
    }
  }

  /**
   * Summarizes the conversation and restarts the thread from that summary plus
   * the most recent turns, so a long session can keep going instead of hitting
   * the model's context window. Mirrors opencode's compaction: a structured
   * summary replaces the old history, the recent tail stays verbatim.
   */
  async compactConversation(input: AgentChatCompactInput): Promise<AgentChatTurnState> {
    return this.runExclusive(input.conversationId, () => this.compactConversationUnchecked(input));
  }

  private async compactConversationUnchecked(input: AgentChatCompactInput): Promise<AgentChatTurnState> {
    const config = this.runnableConfig(input.conversationId);
    const stored = this.conversationConfigs.get(input.conversationId);
    if (stored === undefined) {
      return this.errorState(input.conversationId, new Error('This conversation has nothing to compact yet.'));
    }

    try {
      const snapshot = await this.graph.getState(config);
      const messages = ((snapshot.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
      const pendingApproval = findPendingProposal(snapshot);
      if (pendingApproval) return { conversationId: input.conversationId, messages: toDisplayMessages(messages),
        pendingApproval, status: 'awaiting-approval', error: 'Respond to the current approval or cancel it before compacting.' };
      const conversation = messages.filter((message) => !isSystemMessage(message));
      if (conversation.length <= COMPACTION_KEEP_RECENT) {
        return this.errorState(input.conversationId, new Error('This conversation is too short to compact.'));
      }

      const { HumanMessage } = await import('@langchain/core/messages');
      const older = conversation.slice(0, conversation.length - COMPACTION_KEEP_RECENT);
      const recent = conversation.slice(conversation.length - COMPACTION_KEEP_RECENT);

      const model = this.createModel({
        modelId: stored.modelId,
        openAiAuthMode: stored.openAiAuthMode,
        reasoningEffort: stored.reasoningEffort,
        ollamaBaseUrl: stored.ollamaBaseUrl,
        interactionMode: stored.interactionMode
      });
      const summaryReply = await model.invoke([
        new HumanMessage(`${COMPACTION_PROMPT}\n\n<conversation>\n${transcriptForSummary(older)}\n</conversation>`)
      ]);
      const summary = contentToText(summaryReply.content).trim();
      if (summary.length === 0) {
        return this.errorState(input.conversationId, new Error('The model returned an empty summary; nothing was compacted.'));
      }

      // Restart the thread so the old turns stop being resent, then seed it
      // with the summary followed by the untouched recent tail.
      await this.checkpointer.deleteThread(input.conversationId);
      const seeded = [new HumanMessage(`${COMPACTION_SUMMARY_PREFIX}\n\n${summary}`), ...recent];
      await this.graph.updateState(config, { messages: seeded,
        approvedToolScopes: (snapshot.values as { approvedToolScopes?: string[] }).approvedToolScopes ?? []
      });

      const state = await this.graph.getState(config);
      const compacted = ((state.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
      return {
        conversationId: input.conversationId,
        messages: toDisplayMessages(compacted),
        pendingApproval: null,
        status: 'idle'
      };
    } catch (err) {
      return this.errorState(input.conversationId, err);
    }
  }

  async resetConversation(input: AgentChatResetInput): Promise<AgentChatTurnState> {
    const cancelled = await this.cancelConversation(input);
    this.conversationConfigs.delete(input.conversationId);
    await this.checkpointer.deleteThread(input.conversationId);
    return { conversationId: input.conversationId, messages: [], pendingApproval: null, status: 'idle' };
  }

  /** Abort the active provider/tool request before checkpoint cancellation. */
  abortConversation(conversationId: string): void {
    this.activeTurns.get(conversationId)?.controller.abort();
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    const turns = [...this.activeTurns.values()];
    for (const { controller } of turns) controller.abort();
    await Promise.allSettled([...turns.map(turn => turn.settled), ...this.cancellations.values()]);
  }

  cancelConversation(input: AgentChatCancelInput): Promise<AgentChatTurnState> {
    const existing = this.cancellations.get(input.conversationId);
    if (existing) return existing;
    this.abortConversation(input.conversationId);
    // Install one cancellation promise and settle the active turn before removing its checkpoint.
    const cancellation = Promise.resolve().then(async () => {
      await this.activeTurns.get(input.conversationId)?.settled;
      const previous = await this.errorState(input.conversationId, new Error('Cancelled'));
      this.editDrafts.delete(input.conversationId);
      await this.checkpointer.deleteThread(input.conversationId);
      return { ...previous, pendingApproval: null, status: 'idle' as const, error: undefined };
    }).finally(() => { this.cancellations.delete(input.conversationId); });
    this.cancellations.set(input.conversationId, cancellation);
    return cancellation;
  }

  private async runExclusive(conversationId: string, run: () => Promise<AgentChatTurnState>, conflictState: 'existing' | 'empty' = 'existing'): Promise<AgentChatTurnState> {
    const conflict = (error: string): Promise<AgentChatTurnState> => conflictState === 'empty'
      ? Promise.resolve({ conversationId, messages: [], pendingApproval: null, status: 'error', error })
      : this.errorState(conversationId, new Error(error));
    if (this.shuttingDown) return conflict('OpenScene is shutting down.');
    if (this.activeTurns.has(conversationId) || this.cancellations.has(conversationId)) return conflict('An agent turn is already running.');
    const controller = new AbortController();
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    this.activeTurns.set(conversationId, { controller, settled });
    try {
      return await run();
    }
    finally { this.activeTurns.delete(conversationId); settle(); }
  }

  private runnableConfig(conversationId: string, onProgress?: (progress: AgentChatProgress) => void): { configurable: Record<string, string | number | boolean | AgentChatProgressSink | undefined>; signal?: AbortSignal; recursionLimit: number } {
    const stored = this.conversationConfigs.get(conversationId);
    const signal = this.activeTurns.get(conversationId)?.controller.signal;
    return {
      recursionLimit: 64,
      ...(signal ? { signal } : {}),
      configurable: {
        thread_id: conversationId,
        approvalMode: stored?.approvalMode,
        ...(onProgress ? { agentChatProgress: (messages: readonly BaseMessage[], activity?: AgentChatToolActivity) => {
          if (!signal?.aborted) onProgress({
            conversationId, messages: toDisplayMessages(messages),
            ...(activity ? { activity } : {})
          });
        } } : {}),
        interactionMode: stored?.interactionMode ?? 'project-tools',
        editFocus: stored?.editFocus ?? 'everything',
        autoFocus: stored?.autoFocus ?? false,
        ...(stored?.planStep ? { planStep: true } : {}),
        modelId: stored?.modelId,
        openAiAuthMode: stored?.openAiAuthMode,
        reasoningEffort: stored?.reasoningEffort,
        ollamaBaseUrl: stored?.ollamaBaseUrl,
        thinkingLimitSeconds: stored?.thinkingLimitSeconds,
        editAssetContext: JSON.stringify(stored?.contextAssets ?? []),
        editProjectContext: JSON.stringify(stored?.activeProject ?? null)
      }
    };
  }

  private async toTurnState(conversationId: string, invokeResult: unknown): Promise<AgentChatTurnState> {
    if (isInterrupted<AgentToolCallProposal>(invokeResult)) {
      const proposal = invokeResult[INTERRUPT][0]?.value ?? null;
      const snapshot = await this.graph.getState(this.runnableConfig(conversationId));
      const messages = ((snapshot.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
      return {
        conversationId,
        messages: toDisplayMessages(messages),
        pendingApproval: proposal,
        status: 'awaiting-approval',
        ...shownAreas(snapshot.values),
        ...this.contextUsageFor(conversationId, messages)
      };
    }

    const messages = ((invokeResult as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
    return {
      conversationId,
      messages: toDisplayMessages(messages),
      pendingApproval: null,
      status: 'idle',
      ...shownAreas(invokeResult),
      ...savedVersion(messages),
      ...this.contextUsageFor(conversationId, messages)
    };
  }

  /**
   * Context size comes from the newest turn that reported usage: provider
   * prompt tokens already cover the whole conversation, so the latest total is
   * the current context, not a running sum.
   */
  private contextUsageFor(conversationId: string, messages: readonly BaseMessage[]): { contextUsage?: AgentChatContextUsage } {
    const usage = latestTokenUsage(messages);
    const modelId = this.conversationConfigs.get(conversationId)?.modelId;
    const contextWindow = modelId === undefined ? undefined : getDomainModel('edit-agent', modelId)?.contextWindow;
    const contextUsage = buildContextUsage(usage, contextWindow);
    return contextUsage === undefined ? {} : { contextUsage };
  }

  /**
   * A failed turn reports the error over the conversation that already exists —
   * returning an empty transcript here made the panel blank the whole chat, so
   * a single provider error looked like the conversation was lost.
   */
  private async errorState(conversationId: string, err: unknown): Promise<AgentChatTurnState> {
    const snapshot = await this.graph.getState(this.runnableConfig(conversationId)).catch(() => null);
    const messages = ((snapshot?.values as { messages?: BaseMessage[] } | undefined)?.messages ?? []) as BaseMessage[];
    return {
      conversationId,
      messages: toDisplayMessages(messages),
      pendingApproval: null,
      status: 'error',
      error: err instanceof Error ? err.message : 'Agent chat failed unexpectedly.',
    };
  }
}

function savedVersion(messages: readonly BaseMessage[]): { savedProjectId?: string } {
  const saved = savedEdits(messages).at(-1);
  return saved ? { savedProjectId: saved.projectId } : {};
}

function findPendingProposal(snapshot: StateSnapshot): AgentToolCallProposal | null {
  for (const task of snapshot.tasks) {
    for (const pendingInterrupt of task.interrupts) {
      if (pendingInterrupt.value) {
        return pendingInterrupt.value as AgentToolCallProposal;
      }
    }
  }
  return null;
}

/** How many trailing messages survive a compaction verbatim. */
const COMPACTION_KEEP_RECENT = 6;

const COMPACTION_SUMMARY_PREFIX = '[Compacted conversation summary]';

const COMPACTION_PROMPT =
  'Summarize the video-editing conversation below so it can continue with the history dropped. ' +
  'Output exactly these Markdown sections, in this order, and nothing else:\n' +
  '## Objective\n## Important details\n## Work state\n## Next move\n' +
  'Under each, use short bullets, or "(none)". Keep project ids, asset ids, clip ids, and timings ' +
  'exactly as written — they are how the tools address things.';

/** Plain transcript of the turns being folded into a summary. */
function transcriptForSummary(messages: readonly BaseMessage[]): string {
  return messages
    .map((message) => {
      const text = contentToText(message.content).trim();
      if (text.length === 0) return '';
      const role = readRestoredEditResult(message) ? 'tool' : isInternalVisualEvidence(message) ? 'visual evidence' : isEditorCheck(message) ? 'editor check' : isHumanMessage(message) ? 'user' : isToolMessage(message) ? 'tool' : 'assistant';
      // Tool payloads are the bulk of a long session and the least reusable.
      const body = role === 'tool' && text.length > 500 ? `${text.slice(0, 500)}\n[truncated]` : text;
      return `${role}: ${body}`;
    })
    .filter((line) => line.length > 0)
    .join('\n\n');
}

/** Newest reported provider usage, however the adapter spells the field. */
function latestTokenUsage(messages: readonly BaseMessage[]): TurnTokenUsage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined || !isAiLike(message)) continue;
    const usage = (message as unknown as { usage_metadata?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } }).usage_metadata;
    if (usage === undefined) continue;
    const turn: TurnTokenUsage = {
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      totalTokens: usage.total_tokens
    };
    if (turn.inputTokens !== undefined || turn.outputTokens !== undefined || turn.totalTokens !== undefined) return turn;
  }
  return undefined;
}

function toDisplayMessages(messages: readonly BaseMessage[]): AgentChatDisplayMessage[] {
  const display: AgentChatDisplayMessage[] = [];

  messages.forEach((message, index) => {
    if (isInternalVisualEvidence(message) || isEditorCheck(message)) return;
    const reference = readRestoredEditResult(message);
    if (reference) { display.push({ id: `msg-${index}`, role: 'tool', ...reference }); return; }
    if (isHumanMessage(message)) {
      display.push({ id: `msg-${index}`, role: 'user', text: contentToText(message.content) });
      return;
    }
    if (isAiLike(message)) {
      const text = contentToText(message.content);
      if (text.trim().length > 0) {
        const phase = agentAssistantPhase(message);
        display.push({ id: `msg-${index}`, role: 'assistant', text, ...(phase === undefined ? {} : { phase }) });
      }
      return;
    }
    if (isToolMessage(message)) {
      const durationMs = message.additional_kwargs.durationMs;
      display.push({
        id: `msg-${index}`,
        role: 'tool',
        text: contentToText(message.content),
        toolName: message.name,
        ...(typeof durationMs === 'number' && Number.isSafeInteger(durationMs) && durationMs >= 0 ? { durationMs } : {})
      });
    }
  });

  return display;
}

function contentToText(content: BaseMessage['content']): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}
