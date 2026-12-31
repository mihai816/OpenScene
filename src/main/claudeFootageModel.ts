import { SystemMessage } from '@langchain/core/messages';
import { CLAUDE_CODE_CHAT_MODEL_ID, LOCAL_CHAT_MODEL_NAME } from '../shared/agentChat';
import type { FootageModel } from './footageIndex';
import type { invokeLocalChat } from './localCliChat';
import { VisualCueError } from './visualCueFinder';

const NOT_ALLOWED = 'Claude can look at your footage only after you allow it. Turn on "Let Claude look at my footage" in Settings, Data & Privacy, or choose a local model with vision.';

export const isClaudeCodeModel = (modelId: string): boolean => modelId.split('/')[0] === CLAUDE_CODE_CHAT_MODEL_ID;

/**
 * Claude, through the user's own Claude Code sign-in, for finding clips by sight.
 *
 * The answer is checked before every request, so turning sharing off also stops a
 * search that is already running.
 */
export function claudeFootageModel(modelId: string, allowed: () => boolean, invoke: typeof invokeLocalChat): FootageModel | string {
  if (!allowed()) return NOT_ALLOWED;
  const [, name, ...rest] = modelId.split('/');
  if (rest.length > 0 || (name !== undefined && !LOCAL_CHAT_MODEL_NAME.test(name))) return 'Choose a Claude model in the model menu.';
  let failures = 0;
  return { identity: modelId, handle: { invoke: async (messages, options) => {
    if (!allowed()) throw new VisualCueError(NOT_ALLOWED);
    const schema = options?.localOllamaJsonSchema;
    try {
      const response = await invoke('claude-code', schema ? [new SystemMessage(`Answer with one JSON object that matches this schema: ${JSON.stringify(schema)}`), ...messages] : messages,
        { ...(options?.signal ? { signal: options.signal } : {}), ...(schema ? { jsonSchema: schema } : {}), ...(options?.onTokens ? { onTokens: options.onTokens } : {}) }, name);
      failures = 0;
      return response;
    } catch (error) {
      failures += 1;
      // Signed out or out of quota fails every time. Stop instead of asking a hundred more times.
      if (failures < 2 || options?.signal?.aborted) throw error;
      const reason = error instanceof Error ? error.message : 'Claude Code could not finish.';
      // Claude Code does not say why it stopped, and a used-up plan is the likeliest reason mid-search.
      throw new VisualCueError(/could not finish/.test(reason) ? `${reason} If you are signed in, your plan may have reached its usage limit.` : reason);
    }
  } } };
}
