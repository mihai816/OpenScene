import { useEffect, useState, type ReactElement } from 'react';
import { Button } from '../../../renderer/components/ui';
import type { LocalChatModel } from '../../../shared/agentChat';
import type { ClipNotesSettings as Settings } from '../shared/clipNotes';
import { ollamaLlmModel } from '../../../shared/ollamaModels';
import { ClaudeFootageConsent } from '../../../renderer/src/ClaudeFootageConsent';
import { useI18n } from '../../../renderer/src/i18n';
import { useLlmModel } from '../../../renderer/src/LlmProviderContext';
import './clipNotes.css';

const CLAUDE = 'local-cli:claude-code';
const DEFAULT_ENDPOINT = 'http://localhost:11434';

/** Which model looks at new videos, and whether any does. */
export function ClipNotesSettings(): ReactElement {
  const { t } = useI18n();
  const { ollama, connectOllama, providerConfig } = useLlmModel();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [claudeModels, setClaudeModels] = useState<readonly LocalChatModel[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void window.videoTool.getClipNotesSettings().then(response => { if (!live) return; if (response.ok) setSettings(response.value); else setError(response.error.message); }).catch(() => { if (live) setError('The clip notes could not be read or saved. Try again.'); });
    void window.videoTool.localChatModels('claude-code').then(response => { if (live) setClaudeModels(response.ok ? response.value : []); }).catch(() => { if (live) setClaudeModels([]); });
    return () => { live = false; };
  }, []);
  const save = async (next: Settings): Promise<void> => {
    const before = settings;
    setError(''); setSaving(true); setSettings(next);
    try {
      const response = await window.videoTool.saveClipNotesSettings(next);
      setSettings(response.ok ? response.value : before);
      if (!response.ok) setError(response.error.message);
    } catch { setSettings(before); setError('The clip notes could not be read or saved. Try again.'); }
    finally { setSaving(false); }
  };
  const claude = [...(claudeModels ?? []).map(model => ({ id: `${CLAUDE}/${model.id}`, label: model.label }))];
  const local = ollama.models.filter(model => model.vision).map(model => ({ id: ollamaLlmModel(model).id, label: model.name }));
  const chosen = settings?.modelId ?? '', usesClaude = chosen.split('/')[0] === CLAUDE;
  // What was chosen stays visible while its list is loading or its program is not running.
  if (chosen && ![...claude, ...local].some(model => model.id === chosen)) (usesClaude ? claude : local).unshift({ id: chosen, label: usesClaude ? `Claude ${chosen.split('/')[1] ?? ''}`.trim() : chosen.slice(chosen.indexOf('/') + 1) });
  const choose = (modelId: string): void => {
    if (!settings) return;
    // Words that stay on this computer were allowed, which does not allow sending them to Anthropic.
    const speech = settings.speech && (usesClaude || modelId.split('/')[0] !== CLAUDE) ? { speech: settings.speech } : {};
    void save(modelId.split('/')[0] === CLAUDE ? { enabled: settings.enabled, modelId, ...speech } : { enabled: settings.enabled, modelId, ...speech, ollamaBaseUrl: providerConfig.ollamaBaseUrl?.trim() || DEFAULT_ENDPOINT });
  };
  return <div className="clip-notes-settings">
    <p>{t('When you add videos, OpenScene looks at a few pictures of each one in the background and writes down what happens, who is there and the best moments. The agent reads these notes, so it can find the right clips without watching everything again.')}</p>
    <label className="clip-notes-settings__switch"><input type="checkbox" checked={settings?.enabled === true} disabled={settings === null || saving}
      onChange={event => { if (settings) void save({ ...settings, enabled: event.target.checked }); }} />{t('Describe new videos in the background')}</label>
    <label className="clip-notes-settings__model"><span>{t('Model that looks at the videos')}</span>
      <select value={chosen} disabled={settings === null || saving || !settings.enabled} onChange={event => choose(event.target.value)}>
        <optgroup label={t('Claude, through your Claude account')}>
          {claude.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
          {claude.length === 0 && <option disabled>{t(claudeModels === null ? 'Loading models…' : 'Claude Code is not connected')}</option>}
        </optgroup>
        <optgroup label={t('On this computer, through Ollama')}>
          {local.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
          {local.length === 0 && <option disabled>{t(ollama.status === 'connected' ? 'No model that can see pictures' : 'Ollama is not connected')}</option>}
        </optgroup>
      </select>
    </label>
    <div className="clip-notes-settings__local">
      <Button type="button" size="sm" disabled={ollama.status === 'connecting'} onClick={() => { void connectOllama(); }}>{t(ollama.status === 'connecting' ? 'Looking for local models…' : 'Look for local models')}</Button>
      <span>{t(ollama.status === 'error' ? 'Ollama did not answer. Start it, then look again.' : ollama.status === 'connected' && ollama.models.every(model => !model.vision) ? 'None of your Ollama models can see pictures. Install one that can, such as qwen3.5.' : 'Only models that can see pictures are listed.')}</span>
    </div>
    <p>{t(usesClaude ? 'One sheet of pictures per video goes to Anthropic and counts towards your Claude plan. In a test on real footage Sonnet named most activities correctly and Haiku far fewer.' : 'The pictures stay on this computer. The notes are shown to the model you chat with. Local models name activities wrong more often than Claude Sonnet.')}</p>
    <label className="clip-notes-settings__switch"><input type="checkbox" checked={settings?.speech === true} disabled={settings === null || saving || !settings.enabled}
      onChange={event => { if (settings) { const { speech: _speech, ...rest } = settings; void save(event.target.checked ? { ...rest, speech: true } : rest); } }} />{t('Also use what is said in the video')}</label>
    <p>{t(usesClaude ? 'Helps when people name what they do. Whisper writes down the first minutes on this computer, and those words go to Anthropic with the pictures. The notes can then contain things that were said, and the model you chat with reads the notes.' : 'Helps when people name what they do. Whisper writes down the first minutes on this computer. The notes can then contain things that were said, and the model you chat with reads the notes.')}</p>
    <p>{t('It works on one video at a time and waits while a game or another program keeps your computer busy.')}</p>
    {usesClaude && <ClaudeFootageConsent />}
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
