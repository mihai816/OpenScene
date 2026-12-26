import { useEffect, useState, type ReactElement } from 'react';
import { SKILL_INSTRUCTIONS_MAX_LENGTH, SKILL_NAME_MAX_LENGTH, type AgentExtensionAction, type AgentExtensionSummary } from '../../shared/agentExtensions';
import { Button, Input, Textarea } from '../components/ui';
import { useI18n } from './i18n';

type SkillDraft = { readonly id?: string; readonly name: string; readonly instructions: string };

export function AgentExtensionSettings(): ReactElement {
  const { t } = useI18n();
  const [entries, setEntries] = useState<readonly AgentExtensionSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const request = async (action: AgentExtensionAction): Promise<readonly AgentExtensionSummary[] | null> => {
    setBusy(true);
    setError('');
    try {
      const response = await window.videoTool.agentExtensions(action);
      if (!response.ok) {
        setError(response.error.message);
        return null;
      }
      setEntries(response.value);
      return response.value;
    } catch {
      setError('Could not update agent extensions.');
      return null;
    } finally {
      setBusy(false);
    }
  };
  const update = async (action: AgentExtensionAction): Promise<boolean> => await request(action) !== null;
  const editSkill = async (id: string): Promise<void> => {
    const skill = (await request({ kind: 'read-skill', id }))?.find(entry => entry.id === id);
    if (skill?.kind === 'skill') setDraft({ id, name: skill.name, instructions: skill.instructions ?? '' });
  };
  useEffect(() => { void update({ kind: 'list' }); }, []);

  const renderSkillForm = (skill: SkillDraft): ReactElement => <form className="settings-list__row settings-skill-form" onSubmit={event => {
    event.preventDefault();
    void update({ kind: 'save-skill', ...skill }).then(saved => { if (saved) setDraft(null); });
  }}>
    <Input required autoFocus maxLength={SKILL_NAME_MAX_LENGTH} aria-label={t('Skill name')} placeholder={t('Skill name')}
      value={skill.name} onChange={event => setDraft({ ...skill, name: event.target.value })} disabled={busy} />
    <Textarea required rows={10} maxLength={SKILL_INSTRUCTIONS_MAX_LENGTH} aria-label={t('Skill instructions')}
      placeholder={t('For example: Start with the strongest shot. Keep each clip between 2 and 4 seconds. Cut on movement. Keep faces in the upper third.')}
      value={skill.instructions} onChange={event => setDraft({ ...skill, instructions: event.target.value })} disabled={busy} />
    <span className="settings-list__note">{t('Short, concrete rules work best, especially with small local models.')}</span>
    <div className="settings-control-row">
      <Button type="submit" variant="primary" disabled={busy || !skill.name.trim() || !skill.instructions.trim()}>{t('Save skill')}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>{t('Cancel')}</Button>
    </div>
  </form>;

  const renderEntry = (entry: AgentExtensionSummary): ReactElement => {
    const builtIn = entry.kind === 'skill' && entry.builtIn;
    if (draft?.id === entry.id) return <div key={entry.id}>{renderSkillForm(draft)}</div>;
    return <div className="settings-list__row" key={entry.id}>
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{entry.name}</span>
        <span className="settings-list__note">{entry.kind === 'mcp' ? entry.url : entry.description ? t(entry.description) : 'SKILL.md'}</span>
      </div>
      {builtIn ? <span className="settings-list__note">{t('Built-in')}</span>
        : <div className="settings-control-row">
          {entry.kind === 'skill' && <Button variant="ghost" disabled={busy || draft !== null} aria-label={t('Edit skill {name}', { name: entry.name })}
            onClick={() => void editSkill(entry.id)}>{t('Edit')}</Button>}
          <Button variant="ghost" disabled={busy} onClick={() => void update({ kind: 'remove', id: entry.id })}>{t('Remove extension')}</Button>
        </div>}
    </div>;
  };

  return <div className="settings-list">
    <div className="settings-list__row">
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{t('Skills')}</span>
        <span className="settings-list__note">{t('Write a skill here or import a SKILL.md file, then pick it in chat by typing /.')}</span>
      </div>
      <div className="settings-control-row">
        <Button disabled={busy || draft !== null} onClick={() => setDraft({ name: '', instructions: '' })}>{t('Create skill')}</Button>
        <Button disabled={busy} onClick={() => void update({ kind: 'import-skill' })}>{t('Import skill')}</Button>
      </div>
    </div>
    {draft && draft.id === undefined && renderSkillForm(draft)}
    {entries.filter(entry => entry.kind === 'skill').map(renderEntry)}
    <div className="settings-list__row">
      <div className="settings-list__main settings-list__main--stacked">
        <span className="settings-list__name">{t('MCP servers')}</span>
        <span className="settings-list__note">{t('Add a Streamable HTTP endpoint. The agent asks before contacting it.')}</span>
      </div>
    </div>
    <form className="settings-list__row settings-control-row settings-extension-form" onSubmit={event => {
      event.preventDefault();
      void update({ kind: 'add-mcp', name: name.trim(), url: url.trim() }).then(saved => {
        if (saved) { setName(''); setUrl(''); }
      });
    }}>
      <Input required maxLength={100} aria-label={t('Server name')} placeholder={t('Server name')}
        value={name} onChange={event => setName(event.target.value)} disabled={busy} />
      <Input required type="url" maxLength={2048} aria-label={t('MCP endpoint')} placeholder="https://example.com/mcp"
        value={url} onChange={event => setUrl(event.target.value)} disabled={busy} />
      <Button type="submit" disabled={busy || !name.trim() || !url.trim()}>{t('Add server')}</Button>
    </form>
    {entries.filter(entry => entry.kind === 'mcp').map(renderEntry)}
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
