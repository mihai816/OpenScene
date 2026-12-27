import { LOCAL_CHAT_MODEL_NAME, type LocalChatModel, type LocalChatRuntime } from '../../shared/agentChat';
import { isPlainRecord } from '../../shared/timelineValidationPrimitives';

export type LocalChatSelection = { readonly runtime: LocalChatRuntime | null; readonly model: LocalChatModel | null };
const STORAGE_KEY = 'openscene.agent-chat.local-model.v1', NONE: LocalChatSelection = { runtime: null, model: null };

/** The model chosen last time. Choosing it again at every start is easy to forget, and then nothing on the page works. */
export function readLocalChatSelection(raw: string | null): LocalChatSelection {
  try {
    const saved: unknown = JSON.parse(raw ?? 'null');
    if (!isPlainRecord(saved) || (saved.runtime !== 'claude-code' && saved.runtime !== 'codex')) return NONE;
    const { model } = saved;
    return { runtime: saved.runtime, model: isPlainRecord(model) && typeof model.id === 'string' && LOCAL_CHAT_MODEL_NAME.test(model.id) && typeof model.label === 'string'
      ? { id: model.id, label: model.label.slice(0, 120), ...(Array.isArray(model.efforts) ? { efforts: model.efforts.filter((effort): effort is string => typeof effort === 'string') } : {}), ...(model.isDefault === true ? { isDefault: true } : {}) } : null };
  } catch { return NONE; }
}
export function storedLocalChatSelection(): LocalChatSelection {
  try { return readLocalChatSelection(window.localStorage.getItem(STORAGE_KEY)); } catch { return NONE; }
}
export function storeLocalChatSelection(selection: LocalChatSelection): void {
  try {
    if (selection.runtime) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(selection)); else window.localStorage.removeItem(STORAGE_KEY);
  } catch { /* The choice still holds for this session. */ }
}
