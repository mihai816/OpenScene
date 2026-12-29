import { ipcMain, shell } from 'electron';
import { VIDEO_GENERATION_CREDENTIAL_PREFIX } from '../features/ai-video/main/videoGenerationService';
import { PUBLISH_CREDENTIAL_PREFIX } from '../features/publishing/main/publishingService';
import { IPC_CHANNELS } from '../shared/ipc';
import { getLlmProvider } from '../shared/llmProviders';
import { isWorkspaceSender } from './appContext';
import type { ChatGptOAuthService } from './chatGptOAuthService';
import type { CredentialStore } from './credentialStore';
import { fail, ok } from './ipcResponses';
import { readLocalCliUsage } from './localCliUsage';
import { discoverProviderModels } from './providerModelDiscovery';
import { providerRequestUsage, readCodexQuota } from './providerUsage';
import { registerChatGptOAuthIpcHandlers } from './registerChatGptOAuthIpcHandlers';

/** Keys saved by connections the app no longer has. They stay on disk untouched, but are neither shown nor written. */
const RETIRED_CREDENTIAL_SLOTS: ReadonlySet<string> = new Set(['minimax-video-payg', 'typesafe-jev']);

/** Accounts, keys, models and usage of the chat model providers. */
export function registerProviderIpc(credentials: CredentialStore, chatGptOAuth: ChatGptOAuthService): void {
  ipcMain.handle(IPC_CHANNELS.getProviderUsage, async (event, payload: unknown) => {
    if (!isWorkspaceSender(event)) return fail('INVALID_INPUT', 'Untrusted usage request.');
    if (payload !== undefined) return fail('INVALID_INPUT', 'Usage reads do not accept a payload.');
    try {
      const connected = (await chatGptOAuth.getStatus()).kind === 'connected';
      const [codex, cliUsage] = await Promise.all([connected ? readCodexQuota(chatGptOAuth) : null, readLocalCliUsage()]);
      return ok({ codex, ...cliUsage, recentRequests: providerRequestUsage.snapshot() });
    } catch { return fail('UNKNOWN_ERROR', 'Provider usage is unavailable.'); }
  });
  registerChatGptOAuthIpcHandlers({
    service: {
      getStatus: () => chatGptOAuth.getStatus(),
      startDeviceAuthorization: () => { providerRequestUsage.invalidate(); return chatGptOAuth.startDeviceAuthorization(); },
      cancelAuthorization: () => chatGptOAuth.cancelAuthorization(),
      logout: () => { providerRequestUsage.invalidate(); return chatGptOAuth.logout(); }
    },
    openDeviceAuthorizationPage: (url) => shell.openExternal(url),
    registerHandler: (channel, handler) => ipcMain.handle(channel, (_event, payload: unknown) => handler(payload))
  });

  ipcMain.handle(IPC_CHANNELS.getProviderCredentials, async () => {
    try {
      const status = await credentials.getCredentialStatus();
      for (const key of Object.keys(status)) {
        if (key.startsWith(PUBLISH_CREDENTIAL_PREFIX) || key.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX) || RETIRED_CREDENTIAL_SLOTS.has(key)) delete status[key];
      }
      return ok(status);
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to retrieve credential status');
    }
  });

  ipcMain.handle(IPC_CHANNELS.setProviderCredential, async (_event, provider: unknown, apiKey: string) => {
    if (typeof provider !== 'string') return fail('INVALID_INPUT', 'Invalid credential provider.');
    if (provider.startsWith(VIDEO_GENERATION_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use video generation connection operations.');
    if (provider.startsWith(PUBLISH_CREDENTIAL_PREFIX)) return fail('PERMISSION_DENIED', 'Use publishing account operations.');
    if (provider.startsWith('@accounts/')) return fail('PERMISSION_DENIED', 'Use provider account operations.');
    if (RETIRED_CREDENTIAL_SLOTS.has(provider)) return fail('PERMISSION_DENIED', 'This connection is no longer used.');
    try {
      providerRequestUsage.invalidate();
      await credentials.setCredential(provider, apiKey);
      return ok({ updated: true });
    } catch (err) {
      return fail('UNKNOWN_ERROR', err instanceof Error ? err.message : 'Failed to save credential');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerAccounts, async (_event, providerId: unknown, action: unknown) => {
    if (typeof providerId !== 'string' || !action || typeof action !== 'object' || !('kind' in action)) {
      return fail('INVALID_INPUT', 'Invalid provider account operation.');
    }
    const provider = getLlmProvider(providerId);
    if (action.kind !== 'list') providerRequestUsage.invalidate();
    try {
      if (providerId === 'chatgpt') {
        if (action.kind === 'select' && 'id' in action && typeof action.id === 'string') await chatGptOAuth.selectAccount(action.id);
        else if (action.kind === 'remove' && 'id' in action && typeof action.id === 'string') await chatGptOAuth.removeAccount(action.id);
        else if (action.kind !== 'list') return fail('INVALID_INPUT', 'Use device authorization to manage ChatGPT credentials.');
        return ok(await chatGptOAuth.listAccounts());
      }
      if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown provider.');
      if (action.kind === 'add' && 'key' in action && typeof action.key === 'string' && action.key.trim()
        && action.key.length <= 16384 && 'label' in action && typeof action.label === 'string' && action.label.length <= 80) {
        await credentials.updateProviderAccounts(provider.credentialKey, { kind: 'add', key: action.key.trim(), label: action.label.trim() });
      } else if ((action.kind === 'select' || action.kind === 'remove') && 'id' in action && typeof action.id === 'string') {
        await credentials.updateProviderAccounts(provider.credentialKey, { kind: action.kind, id: action.id });
      } else if (action.kind !== 'list') {
        return fail('INVALID_INPUT', 'Invalid provider account operation.');
      }
      return ok(await credentials.listProviderAccounts(provider.credentialKey));
    } catch {
      return fail('UNKNOWN_ERROR', 'Could not update provider accounts.');
    }
  });

  ipcMain.handle(IPC_CHANNELS.providerModels, async (_event, providerId: unknown) => {
    if (typeof providerId !== 'string') return fail('INVALID_INPUT', 'Invalid model provider.');
    const provider = getLlmProvider(providerId === 'chatgpt' ? 'openai' : providerId);
    if (!provider?.credentialKey || provider.adapter === 'media') return fail('INVALID_INPUT', 'Unknown model provider.');
    try {
      if (providerId === 'chatgpt') {
        return ok(await discoverProviderModels(provider, '', await chatGptOAuth.acquireCredentials()));
      }
      const key = await credentials.getCredentialValue(provider.credentialKey);
      if (!key) return fail('INVALID_INPUT', 'No active provider account.');
      return ok(await discoverProviderModels(provider, key));
    } catch (error) {
      return fail('UNKNOWN_ERROR', error instanceof Error ? error.message : 'Could not load provider models.');
    }
  });
}
