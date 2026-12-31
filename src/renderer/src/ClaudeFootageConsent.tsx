import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useI18n } from './i18n';

/** The one switch that lets still pictures from the user's videos go to Claude. `brief` takes one line once it is on. */
export function ClaudeFootageConsent({ brief = false, onChange }: { readonly brief?: boolean; readonly onChange?: (allowed: boolean | null) => void }): ReactElement {
  const { t } = useI18n();
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [words, setWords] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const changed = useRef(onChange);
  useEffect(() => { changed.current = onChange; }, [onChange]);
  useEffect(() => { changed.current?.(allowed); }, [allowed]);
  useEffect(() => {
    let active = true;
    void window.videoTool.getClaudeFootageAllowed().then(response => { if (active) setAllowed(response.ok && response.value); }).catch(() => { if (active) setAllowed(false); });
    return () => { active = false; };
  }, []);
  // The words need the first switch, so their answer is asked for again when that one changes.
  useEffect(() => {
    let active = true;
    void window.videoTool.getClaudeSongWordsAllowed().then(response => { if (active) setWords(response.ok && response.value); }).catch(() => { if (active) setWords(false); });
    return () => { active = false; };
  }, [allowed]);
  const changeWords = async (next: boolean): Promise<void> => {
    setError('');
    setWords(null);
    try {
      const response = await window.videoTool.setClaudeSongWordsAllowed(next);
      setWords(response.ok ? response.value : !next);
      if (!response.ok) setError(response.error.message);
    } catch (cause) {
      setWords(!next);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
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
  const all = <div className="claude-footage-consent">
    <label><input type="checkbox" checked={allowed === true} disabled={allowed === null} onChange={event => void change(event.target.checked)} />{t('Let Claude look at my footage')}</label>
    <p>{t('To find clips from a description, still pictures from the video and your description are sent to Anthropic through your Claude account. For clip notes, pictures of every video you add are sent in the background. For a directed reel, notes made on this computer go with them, such as when somebody talks or laughs. They count towards your plan\'s limits. When this is off, only a model on this computer can look at your footage.')}</p>
    {/* On a page where work waits for the first answer, the second one only takes room. */}
    {(!brief || allowed === true) && <>
      <label><input type="checkbox" checked={allowed === true && words === true} disabled={allowed !== true || words === null} onChange={event => void changeWords(event.target.checked)} />{t('Also send the words of my songs')}</label>
      <p>{t('For a directed reel or a Clean cut with your own song, Claude gets the name of the song and how loud it is over time. To choose a song for you, it gets the names of the songs in your music folder. With this on, a Clean cut also sends what is sung, as text that is made on this computer. The sound itself is never sent.')}</p>
    </>}
    {error && <p role="alert">{t(error)}</p>}
  </div>;
  // Until it is answered the whole text is there. Afterwards it is out of the way, and one press away.
  return brief && allowed !== false ? <details className="claude-footage-consent__done"><summary>{t('Claude may look at still pictures of your clips')}</summary>{all}</details> : all;
}
