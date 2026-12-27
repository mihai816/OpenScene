import { useEffect, useState, type ReactElement } from 'react';
import { useI18n } from './i18n';

/** A local model that is not in memory yet needs a while before its first word. */
const LOADING_AFTER_SECONDS = 6;

/** Shown while the model has said nothing yet. Without it a slow start looks as if the message got lost. */
export function AgentWaiting({ model, local }: { readonly model: string; readonly local: boolean }): ReactElement {
  const { t } = useI18n();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now(), timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1_000);
    return () => window.clearInterval(timer);
  }, []);
  return <div className="agent-chat-waiting">
    <span className="agent-chat-waiting__dots" aria-hidden="true"><i /><i /><i /></span>
    <span role="status">{model ? t('{model} is thinking…', { model }) : t('Thinking…')}</span>
    {/* Kept out of the status, which would be read aloud every second. */}
    {seconds > 1 && <span aria-hidden="true">{t('{seconds} s', { seconds })}</span>}
    {local && seconds >= LOADING_AFTER_SECONDS && <p>{t('The first answer takes longer, because the model is loaded into memory. Later ones are quicker.')}</p>}
  </div>;
}
