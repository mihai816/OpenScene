import { useState, type ReactElement } from 'react';
import { reelApproach } from '../shared/reelApproaches';
import { REEL_GUIDE, REEL_GUIDE_ALWAYS, type ReelGuide } from '../shared/reelGuide';
import { Button } from '../../../renderer/components/ui';
import { useI18n } from '../../../renderer/src/i18n';

/** Closed until somebody wants it: what to film, and what to set for clips like theirs. */
export function ReelGuidePanel({ disabled, onUse }: { readonly disabled: boolean; readonly onUse: (guide: ReelGuide) => void }): ReactElement {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(REEL_GUIDE[0]!.id), [used, setUsed] = useState('');
  const guide = REEL_GUIDE.find(item => item.id === chosen)!, list = (title: string, lines: readonly string[]): ReactElement => <div><strong>{t(title)}</strong><ul>{lines.map(line => <li key={line}>{t(line)}</li>)}</ul></div>;
  return <details className="reel-fold reel-guide">
    <summary title={t('For the best result on the first try.')}><strong>{t('Guide')}</strong><span>{t('What to film, and what to set for your kind of clips')}</span></summary>
    <div className="reel-fold__body">
      <div className="reel-studio__row" role="group" aria-label={t('What is in your clips?')}>
        <strong>{t('What is in your clips?')}</strong>
        {REEL_GUIDE.map(item => <Button key={item.id} size="sm" variant={item.id === chosen ? 'primary' : 'default'} aria-pressed={item.id === chosen} onClick={() => { setChosen(item.id); setUsed(''); }}>{t(item.name)}</Button>)}
      </div>
      <div className="reel-guide__parts">
        {list('Film this', guide.film)}
        <div><strong>{t('Set this')}</strong>
          <dl>
            <dt>{t('Say')}</dt><dd>“{t(guide.wish)}”</dd>
            <dt>{t('How to tell it')}</dt><dd>{t(guide.approach ? reelApproach(guide.approach)!.name : 'Let Claude decide')}</dd>
            <dt>{t('How long')}</dt><dd>{guide.seconds ? t('{count} s', { count: guide.seconds }) : t('Let Claude decide')}</dd>
            <dt>{t('Music')}</dt><dd>{t(guide.music)}</dd>
            <dt>{t('Better not')}</dt><dd>{t(guide.avoid)}</dd>
          </dl>
          <div className="reel-studio__row"><Button size="sm" disabled={disabled} title={t('Fills in the sentence, the way to tell it and the length. You can change all of it.')} onClick={() => { onUse(guide); setUsed(guide.id); }}>{t('Use these settings')}</Button>
            <span role="status">{used === guide.id && t('Filled in below.')}</span></div>
        </div>
        {list('Always', REEL_GUIDE_ALWAYS)}
      </div>
    </div>
  </details>;
}
