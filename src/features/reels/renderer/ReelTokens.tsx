import type { ReactElement } from 'react';
import { useI18n } from '../../../renderer/src/i18n';
import { allTokens } from '../../../shared/tokenUse';
import { REEL_TOKEN_STEPS, type ReelTokens as Tokens } from '../shared/reelTokens';

/** What the model used for this reel, closed until somebody is curious. */
export function ReelTokens({ tokens }: { readonly tokens: Tokens }): ReactElement {
  const { t, language } = useI18n(), number = new Intl.NumberFormat(language), all = allTokens(tokens), nameOf = new Map(REEL_TOKEN_STEPS.map(step => [step.id, step.name]));
  const money = (value: number): string => new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(value);
  return <details className="reel-tokens">
    <summary>{t('Tokens used: {count}', { count: number.format(all) })}</summary>
    <table>
      <thead><tr><th scope="col">{t('Step')}</th><th scope="col">{t('Questions')}</th><th scope="col">{t('Read')}</th><th scope="col">{t('Written')}</th>{tokens.costUsd !== null && <th scope="col">{t('List price')}</th>}</tr></thead>
      <tbody>{tokens.steps.map(step => <tr key={step.step}><th scope="row">{t(nameOf.get(step.step) ?? step.step)}</th><td>{number.format(step.calls)}</td><td>{number.format(allTokens(step) - step.output)}</td><td>{number.format(step.output)}</td>{tokens.costUsd !== null && <td>{money(step.costUsd ?? 0)}</td>}</tr>)}</tbody>
    </table>
    {tokens.costUsd !== null && <p>{t('At list prices this would be {price}. With a Claude plan you do not pay it: the tokens count towards the limits of your plan.', { price: money(tokens.costUsd) })}</p>}
    {tokens.partial && <p>{t('Some answers were cut off, so a little more was used than is shown.')}</p>}
    <p>{t('Clips that were watched before are not watched again, so another reel from the same clips uses fewer tokens.')}</p>
  </details>;
}
