import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';

import {
  AI_DOMAIN_MODEL_STORAGE_KEY,
  aiDomainModelSelectionKey,
  parseAiDomainModelPreferences,
  resolveAiDomainModelPreference,
  UNSELECTED_DOMAIN_MODEL,
  type AiDomain,
  type AiDomainModelConfig,
  type AiDomainModelPreferences
} from '../../shared/aiDomainModels';
import { useLlmModel } from './LlmProviderContext';
import { useChatGptAuth } from './ChatGptAuthContext';
import { isProviderConnected, LLM_PROVIDERS } from '../../shared/llmProviders';
import { ollamaDomainModels } from '../../shared/ollamaModels';

type AiDomainModelContextValue = {
  readonly preferences: AiDomainModelPreferences;
  readonly models: readonly AiDomainModelConfig[];
  readonly modelsLoading: boolean;
  readonly refreshModels: () => void;
  readonly modelLoadErrors: Readonly<Record<string, string>>;
  readonly hasConnectedProvider: boolean;
  readonly selectedModelId: (domain: AiDomain) => string;
  readonly selectedModel: (domain: AiDomain) => AiDomainModelConfig;
  readonly setSelectedModelId: (domain: AiDomain, modelId: string) => void;
};

const AiDomainModelContext = createContext<AiDomainModelContextValue | null>(null);

function getStoredPreferences(): AiDomainModelPreferences {
  if (typeof window === 'undefined') return parseAiDomainModelPreferences(null);

  try {
    const raw = window.localStorage.getItem(AI_DOMAIN_MODEL_STORAGE_KEY);
    if (raw === null) return parseAiDomainModelPreferences(null);
    const stored = JSON.parse(raw) as Partial<Record<AiDomain, string>>;
    const preference = stored?.['edit-agent'];
    return typeof preference === 'string' ? { 'edit-agent': preference } : parseAiDomainModelPreferences(null);
  } catch {
    return parseAiDomainModelPreferences(null);
  }
}

function persistPreferences(preferences: AiDomainModelPreferences): void {
  try {
    window.localStorage.setItem(AI_DOMAIN_MODEL_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // The in-memory preference remains usable when local storage is unavailable.
  }
}

export function AiDomainModelProvider({ children }: { readonly children: ReactNode }): ReactElement {
  const { credentialStatus, ollama, providerConfig, accountRevision } = useLlmModel();
  const { isConnected: chatGptConnected } = useChatGptAuth();
  const [catalog, setCatalog] = useState<{ key: string; revision: number; models: readonly AiDomainModelConfig[] }>({ key: '', revision: 0, models: [] });
  const [catalogRevision, setCatalogRevision] = useState(0);
  const refreshModels = useCallback(() => setCatalogRevision(revision => revision + 1), []);
  const [modelLoadErrors, setModelLoadErrors] = useState<Record<string, string>>({});
  const cloudProviderIds = LLM_PROVIDERS.filter(provider => provider.kind === 'cloud' && provider.adapter !== 'media'
    && isProviderConnected(provider.id, credentialStatus)).map(provider => provider.id);
  if (chatGptConnected) cloudProviderIds.push('chatgpt');
  const sourceKey = cloudProviderIds.join(',');
  const catalogKey = `${accountRevision}:${sourceKey}`;
  useEffect(() => {
    let current = true;
    setModelLoadErrors({});
    if (!sourceKey) {
      setCatalog({ key: catalogKey, revision: catalogRevision, models: [] });
      return;
    }
    const sources = sourceKey.split(',');
    void Promise.all(sources.map(async (source) => {
      try {
        const accounts = await window.videoTool.providerAccounts(source, { kind: 'list' });
        if (!accounts.ok) return { source, error: accounts.error.message };
        const active = accounts.value.find(account => account.active);
        if (active === undefined) return { source, error: 'No active provider account.' };
        const result = await window.videoTool.providerModels(source);
        if (!result.ok) return { source, error: result.error.message };
        const currentAccounts = await window.videoTool.providerAccounts(source, { kind: 'list' });
        if (!currentAccounts.ok) return { source, error: currentAccounts.error.message };
        if (!currentAccounts.value.some(account => account.active && account.id === active.id)) {
          return { source, error: 'The provider account changed. Refresh model lists.' };
        }
        const route = source === 'chatgpt' ? 'codex-device' : 'api-key';
        const connection = { id: active.id, route, allowsLegacySelection: currentAccounts.value.length === 1 } as const;
        const models = result.value
          .filter(model => (model.openAiAuthMode === 'chatgpt') === (route === 'codex-device'))
          .map(model => ({ ...model, connection }));
        return { source, models };
      } catch {
        return { source, error: 'Could not load models.' };
      }
    })).then(results => {
      if (!current) return;
      const merged = new Map<string, AiDomainModelConfig>();
      const errors: Record<string, string> = {};
      for (const result of results) {
        if (result.models !== undefined) for (const model of result.models) merged.set(aiDomainModelSelectionKey(model), model);
        if (result.error !== undefined) errors[result.source] = result.error;
      }
      setCatalog({ key: catalogKey, revision: catalogRevision, models: [...merged.values()] });
      setModelLoadErrors(errors);
    });
    return () => { current = false; };
  }, [catalogKey, catalogRevision, sourceKey]);
  const ollamaEndpoint = providerConfig.ollamaBaseUrl;
  const models = useMemo(() => {
    const cloudModels = catalog.key === catalogKey && catalog.revision === catalogRevision ? catalog.models : [];
    if (!ollamaEndpoint) return cloudModels;
    const connection = { id: ollamaEndpoint, route: 'ollama', allowsLegacySelection: true } as const;
    const localModels = ollamaDomainModels(ollama?.models ?? []).map(model => ({ ...model, connection }));
    return [...cloudModels, ...localModels];
  }, [catalog, catalogKey, catalogRevision, ollama?.models, ollamaEndpoint]);
  const connected = useCallback((model: AiDomainModelConfig) => model.openAiAuthMode === 'chatgpt'
    ? chatGptConnected : isProviderConnected(model.providerId, credentialStatus), [credentialStatus, chatGptConnected]);
  const [preferences, setPreferences] = useState<AiDomainModelPreferences>(getStoredPreferences);

  const setSelectedModelId = useCallback((domain: AiDomain, modelId: string): void => {
    const model = resolveAiDomainModelPreference(models.filter(candidate => candidate.domains.includes(domain)), modelId);
    if (modelId && (model === undefined || !connected(model))) return;
    setPreferences((current) => {
      const normalized = { ...current, [domain]: model === undefined ? '' : aiDomainModelSelectionKey(model) };
      persistPreferences(normalized);
      return normalized;
    });
  }, [models, connected]);

  const preference = preferences['edit-agent'];
  useEffect(() => {
    if (!preference || preference.startsWith('[')) return;
    const model = resolveAiDomainModelPreference(models, preference);
    if (model === undefined || !connected(model)) return;
    setPreferences(current => {
      if (current['edit-agent'] !== preference) return current;
      const migrated = { ...current, 'edit-agent': aiDomainModelSelectionKey(model) };
      persistPreferences(migrated);
      return migrated;
    });
  }, [connected, models, preference]);

  const selectedModel = useCallback((domain: AiDomain): AiDomainModelConfig => {
    const saved = preferences[domain];
    if (!saved.startsWith('[')) return UNSELECTED_DOMAIN_MODEL;
    const model = resolveAiDomainModelPreference(models.filter(candidate => candidate.domains.includes(domain)), saved);
    return model !== undefined && connected(model) ? model : UNSELECTED_DOMAIN_MODEL;
  }, [connected, models, preferences]);

  const value = useMemo<AiDomainModelContextValue>(
    () => ({
      preferences,
      models,
      modelsLoading: sourceKey.length > 0 && (catalog.key !== catalogKey || catalog.revision !== catalogRevision),
      refreshModels,
      modelLoadErrors,
      hasConnectedProvider: ollama?.status === 'connected' || sourceKey.length > 0,
      selectedModelId: (domain) => selectedModel(domain).id,
      selectedModel,
      setSelectedModelId
    }),
    [preferences, selectedModel, setSelectedModelId, models, ollama?.status, sourceKey, modelLoadErrors, refreshModels, catalog.key, catalog.revision, catalogKey, catalogRevision]
  );

  return <AiDomainModelContext.Provider value={value}>{children}</AiDomainModelContext.Provider>;
}

export function useAiDomainModel(): AiDomainModelContextValue {
  const context = useContext(AiDomainModelContext);
  if (context === null) {
    throw new Error('useAiDomainModel must be used within AiDomainModelProvider.');
  }
  return context;
}
