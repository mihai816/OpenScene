import { createAgentChatModel } from './agentChatModel';
import { claudeFootageModel, isClaudeCodeModel } from './claudeFootageModel';
import type { CredentialStore } from './credentialStore';
import type { FootageModel } from './footageIndex';
import type { FootageSharingStore } from './footageSharing';
import { invokeLocalChat } from './localCliChat';
import { discoveredOllamaModel, isLocalOllamaEditModel } from './ollamaDiscovery';

export interface FootageModelChoice { modelId: string; ollamaBaseUrl?: string | undefined; openAiAuthMode?: unknown }

/** Which models may look at footage. A string instead of a model says what to change. */
export interface FootageModels {
  /** The chosen model when it may look at footage: one on this computer, or Claude once the user has allowed that. */
  chosen(selection: FootageModelChoice): FootageModel | string;
  /** Only a model on this computer. */
  local(selection: FootageModelChoice): FootageModel | string;
  /** Whether what is sung in the user's songs may go to Claude, asked each time. */
  readonly songWordsAllowed: boolean;
}

export function createFootageModels(credentials: CredentialStore, footageSharing: Pick<FootageSharingStore, 'claudeAllowed' | 'songWordsAllowed'>): FootageModels {
  const local = ({ modelId, ollamaBaseUrl, openAiAuthMode }: FootageModelChoice): FootageModel | string => {
    if (!isLocalOllamaEditModel(modelId, ollamaBaseUrl, openAiAuthMode)) return 'Watching whole recordings needs a local Ollama model. Choose one in the model menu; your footage stays on this computer.';
    const discovered = discoveredOllamaModel(modelId, ollamaBaseUrl);
    if (!discovered?.vision) return 'This model cannot see video frames. Choose a local model with vision, such as qwen3.5.';
    return { identity: `${discovered.name}@${discovered.digest ?? 'unknown'}`,
      handle: createAgentChatModel([], credentials, null)({ modelId, ollamaBaseUrl, openAiAuthMode: undefined, reasoningEffort: undefined }) };
  };
  return { local, get songWordsAllowed() { return footageSharing.songWordsAllowed; }, chosen: selection => isClaudeCodeModel(selection.modelId)
    ? claudeFootageModel(selection.modelId, () => footageSharing.claudeAllowed, invokeLocalChat) : local(selection) };
}
