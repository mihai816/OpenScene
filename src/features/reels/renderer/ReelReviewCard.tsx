import { useEffect, useRef, useState, type ReactElement } from 'react';
import type { ReelReview } from '../shared/reelReview';
import { Button } from '../../../renderer/components/ui';
import { useI18n } from '../../../renderer/src/i18n';

/** A second opinion before posting. It only says what it sees; nothing in the edit changes. */
export function ReelReviewCard({ projectId, modelId, modelName, ollamaBaseUrl, disabled }: {
  readonly projectId: string;
  /** Leave out while no model is ready. */ readonly modelId?: string | undefined;
  readonly modelName: string;
  readonly ollamaBaseUrl?: string | undefined;
  readonly disabled?: boolean | undefined;
}): ReactElement {
  const { t } = useI18n();
  const [review, setReview] = useState<ReelReview | null>(null), [error, setError] = useState(''), [since, setSince] = useState<number | null>(null), [seconds, setSeconds] = useState(0);
  const current = useRef(projectId);
  useEffect(() => { current.current = projectId; setReview(null); setError(''); setSince(null); return () => { current.current = ''; }; }, [projectId]);
  useEffect(() => {
    if (since === null) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds(Math.round((Date.now() - since) / 1000)), 1_000);
    return () => clearInterval(timer);
  }, [since]);
  const ask = async (): Promise<void> => {
    if (!modelId || since !== null) return;
    setSince(Date.now()); setError(''); setReview(null);
    try {
      const response = await window.videoTool.reelReview({ projectId, modelId, ...(ollamaBaseUrl ? { ollamaBaseUrl } : {}) });
      if (current.current !== projectId) return;
      if (response.ok) setReview(response.value); else setError(response.error.message);
    } catch (cause) {
      if (current.current === projectId) setError(cause instanceof Error ? cause.message : String(cause));
    }
    if (current.current === projectId) setSince(null);
  };
  return <section className="reel-review" aria-label={t('Review')}>
    <div className="reel-studio__row">
      <Button size="sm" disabled={disabled || !modelId || since !== null} title={t(modelId ? 'A strict look at the finished video: what works, and what to fix before you post it.' : 'Choose a model in the chat model menu first.')} onClick={() => void ask()}>{t(since !== null ? 'Reviewing…' : review ? 'Review again' : 'Review this reel')}</Button>
      <span role="status">{since !== null ? t('{model} is looking at the finished video. {seconds} s', { model: modelName, seconds }) : review ? null : t('Get a strict opinion before you post it.')}</span>
    </div>
    {error && <p role="alert">{t(error)}</p>}
    {review && <>
      <p><strong>{t('{score} of 100', { score: review.score })}</strong>{review.works && <> · {t('What works')}: {review.works}</>}</p>
      <ol>{review.problems.map(problem => <li key={`${problem.timeMs}:${problem.what}`}><strong>{(problem.timeMs / 1000).toFixed(1)} s</strong> {problem.what} <em>{t('Try')}: {problem.fix}</em></li>)}</ol>
      <small>{t('An opinion from {model}, from still pictures. It can be wrong, cannot hear the sound and does not predict views. 50 is an ordinary post, 70 is good.', { model: modelName })}</small>
    </>}
  </section>;
}
