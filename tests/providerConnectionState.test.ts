// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AI_DOMAIN_MODEL_STORAGE_KEY, aiDomainModelSelectionKey, type AiDomainModelConfig } from '../src/shared/aiDomainModels';

const auth = vi.hoisted(() => ({ isConnected: false }));
vi.mock('../src/renderer/src/ChatGptAuthContext', () => ({ useChatGptAuth: () => auth }));

it('requires explicit connection and selection, and rejects discovery completed for a previous endpoint', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  let resolveOld!: (value: unknown) => void;
  const stale = new Promise(resolve => { resolveOld = resolve; });
  const discovered = { ok: true, value: { models: [{ name: 'custom/qwen:latest', tools: true, vision: true }] } };
  const discover = vi.fn().mockReturnValueOnce(stale).mockResolvedValue(discovered);
  Object.assign(window, { videoTool: { getProviderCredentialStatus: async () => ({ ok: true, value: {} }), discoverOllama: discover } });
  const providerPath = '../src/renderer/src/LlmProviderContext'; const domainPath = '../src/renderer/src/AiDomainModelContext';
  const { LlmProvider, useLlmModel } = await import(providerPath);
  const { AiDomainModelProvider, useAiDomainModel } = await import(domainPath);
  let llm!: ReturnType<typeof useLlmModel>; let domain!: ReturnType<typeof useAiDomainModel>;
  function Probe() { llm = useLlmModel(); domain = useAiDomainModel(); return null; }
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LlmProvider, {}, createElement(AiDomainModelProvider, {}, createElement(Probe)))));
    expect(domain.selectedModel('edit-agent').id).toBe('');
    expect(discover).not.toHaveBeenCalled();
    act(() => llm.updateProviderConfig({ ollamaBaseUrl: 'http://first:11434' }));
    let pending!: Promise<void>; act(() => { pending = llm.connectOllama(); });
    act(() => llm.updateProviderConfig({ ollamaBaseUrl: 'http://second:11434' }));
    await act(async () => { resolveOld(discovered); await pending; });
    expect(llm.ollama.status).toBe('disconnected'); expect(llm.ollama.models).toEqual([]);
    await act(async () => { await llm.connectOllama(); });
    expect(llm.ollama.status).toBe('connected'); expect(domain.selectedModel('edit-agent').id).toBe('');
    act(() => domain.setSelectedModelId('edit-agent', 'local_ollama/custom/qwen:latest'));
    expect(domain.selectedModel('edit-agent').id).toBe('local_ollama/custom/qwen:latest');
    act(() => llm.disconnectOllama());
    expect(domain.selectedModel('edit-agent').id).toBe(''); expect(llm.credentialStatus.local_ollama).toBe(false);
  } finally { act(() => root.unmount()); window.localStorage.clear(); }
});

it('keeps API and ChatGPT choices distinct through reload and leaves a previous account unselected after switching', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  window.localStorage.clear();
  auth.isConnected = true;
  const model: AiDomainModelConfig = {
    id: 'openai/gpt-5.4', providerId: 'openai', label: 'Shared slug', providerLabel: 'OpenAI',
    description: 'Mock', executionPath: 'api', domains: ['edit-agent'], available: true
  };
  window.localStorage.setItem(AI_DOMAIN_MODEL_STORAGE_KEY, JSON.stringify({ 'edit-agent': model.id }));
  let activeChatGpt = 'chatgpt-a';
  Object.assign(window, {
    videoTool: {
      getProviderCredentialStatus: async () => ({ ok: true, value: { openaiApiKey: true } }),
      providerAccounts: async (source: string) => ({
        ok: true,
        value: source === 'chatgpt'
          ? [{ id: 'chatgpt-a', active: activeChatGpt === 'chatgpt-a' }, { id: 'chatgpt-b', active: activeChatGpt === 'chatgpt-b' }]
          : [{ id: 'api-a', active: true }]
      }),
      providerModels: async (source: string) => ({
        ok: true,
        value: [source === 'chatgpt' ? { ...model, openAiAuthMode: 'chatgpt' } : model]
      })
    }
  });
  const providerPath = '../src/renderer/src/LlmProviderContext';
  const domainPath = '../src/renderer/src/AiDomainModelContext';
  const { LlmProvider, useLlmModel } = await import(providerPath);
  const { AiDomainModelProvider, useAiDomainModel } = await import(domainPath);
  let llm!: ReturnType<typeof useLlmModel>;
  let domain!: ReturnType<typeof useAiDomainModel>;
  function Probe() { llm = useLlmModel(); domain = useAiDomainModel(); return null; }
  const root = createRoot(document.createElement('div'));
  async function render(key: string) {
    await act(async () => root.render(createElement(LlmProvider, {}, createElement(AiDomainModelProvider, { key }, createElement(Probe)))));
  }

  try {
    await render('first');
    expect(domain.models.map((row: AiDomainModelConfig) => row.id)).toEqual([model.id, model.id]);
    expect(domain.selectedModel('edit-agent').id).toBe('');
    const savedRoute = domain.models.find((row: AiDomainModelConfig) => row.connection?.route === 'codex-device')!;
    act(() => domain.setSelectedModelId('edit-agent', aiDomainModelSelectionKey(savedRoute)));
    expect(domain.selectedModel('edit-agent').openAiAuthMode).toBe('chatgpt');
    expect(domain.selectedModelId('edit-agent')).toBe(model.id);

    await render('reloaded');
    expect(domain.selectedModel('edit-agent').connection?.id).toBe('chatgpt-a');
    activeChatGpt = 'chatgpt-b';
    await act(async () => llm.refreshCredentialStatus());
    expect(domain.models.find((row: AiDomainModelConfig) => row.openAiAuthMode === 'chatgpt')?.connection?.id).toBe('chatgpt-b');
    expect(domain.selectedModel('edit-agent').id).toBe('');
    auth.isConnected = false;
    await render('chatgpt-disconnected');
    expect(domain.models.map((row: AiDomainModelConfig) => row.connection?.route)).toEqual(['api-key']);
    expect(domain.selectedModel('edit-agent').id).toBe('');
  } finally {
    act(() => root.unmount());
    auth.isConnected = false;
    window.localStorage.clear();
  }
});
