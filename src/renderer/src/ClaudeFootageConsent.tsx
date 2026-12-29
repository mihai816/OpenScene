import { useEffect, useState, type ReactElement } from 'react';
import { useI18n } from './i18n';

/** The one switch that lets still pictures from the user's videos go to Claude. */
export function ClaudeFootageConsent(): ReactElement {
  const { t } = useI18n();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void window.videoTool.getClaudeFootageAllowed().then(response => { if (active) setAllowed(response.ok && response.value); }).catch(() => { if (active) setAllowed(false); });
    return () => { active = false; };
  }, []);
  const change = async (next: boolean): Promise<void> => {
    const before = allowed;
    setError('');
    setAllowed(null);
    try {
      const response = await window.videoTool.setClaudeFootageAllowed(next);
      setAllowed(response.ok ? response.value : before);
      if (!response.ok) setError(response.error.message);
    } catch (cause) {
      setAllowed(before);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  return <div className="claude-footage-consent">
    <label><input type="checkbox" checked={allowed === true} disabled={allowed === null} onChange={event => void change(event.target.checked)} />{t('Let Claude look at my footage')}</label>
    <p>{t('To find clips from a description, still pictures from the video and your description are sent to Anthropic through your Claude account. For clip notes, pictures of every video you add are sent in the background. They count towards your plan\'s limits. When this is off, only a model on this computer can look at your footage.')}</p>
    {error && <p role="alert">{t(error)}</p>}
  </div>;
}
