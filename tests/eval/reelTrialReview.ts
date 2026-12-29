/** One reel of a trial, as `tests/reelRecipeTrial.test.ts` records it. */
export type TrialReel = {
  readonly brief: string; readonly model: string; readonly asked: string; readonly file?: string; readonly name?: string; readonly seconds?: number;
  readonly versions: number; readonly modelCalls: number; readonly minutes: number; readonly areas: string; readonly error?: string;
  readonly plans: readonly unknown[]; readonly reply: string;
  readonly steps: readonly { readonly who: string; readonly text: string; readonly calls?: readonly { readonly name: string; readonly args: unknown }[] }[];
};

const safe = (text: string): string => text.replace(/[&<>"']/gu, letter => `&#${letter.charCodeAt(0)};`);
/** For data inside a script element, where a model's words must not end the script. */
const data = (value: unknown): string => JSON.stringify(value).replace(/</gu, '\\u003c');
export const trialLabel = (reel: Pick<TrialReel, 'brief' | 'model'>): string => `${reel.brief}-${reel.model.split('/').pop()}`;

/**
 * A page to watch the reels of a trial side by side, one row for each request, and to write down what to change.
 * It opens from the folder, needs no network, keeps what is written in the browser and copies it as text.
 */
export function trialReviewPage(reels: readonly TrialReel[], title: string): string {
  const briefs = [...new Set(reels.map(reel => reel.brief))];
  const card = (reel: TrialReel): string => {
    const label = trialLabel(reel), model = reel.model.split('/').pop()!;
    const recipe = /^.*Recipe:.*$/mu.exec(reel.reply)?.[0].replace(/[`*]/gu, '').trim();
    return `<article data-reel="${safe(label)}">
  <h3>${safe(model)}</h3>
  ${reel.file ? `<video controls preload="metadata" playsinline src="reels/${safe(reel.file)}#t=0.5"></video>` : `<p class="missing">No reel was made. ${safe(reel.error ?? 'The agent saved nothing.')}</p>`}
  <div class="beside">
  <p class="facts">${reel.seconds ? `${reel.seconds} s · ` : ''}${reel.modelCalls} model calls · ${reel.minutes} min · ${reel.versions} saved version${reel.versions === 1 ? '' : 's'}${reel.file && reel.error ? ` · ${safe(reel.error)}` : ''}</p>
  ${recipe ? `<p class="recipe">${safe(recipe)}</p>` : ''}
  <label>What to change<textarea data-note="${safe(label)}" rows="4" placeholder="What works, what does not, what you would change"></textarea></label>
  <details><summary>What the agent said</summary><pre>${safe(reel.reply || 'Nothing.')}</pre></details>
  <details><summary>The plan it saved</summary><pre>${safe(reel.plans.map(plan => typeof plan === 'string' ? plan : JSON.stringify(plan, null, 2)).join('\n\n') || 'None.')}</pre></details>
  <details><summary>The tools it called</summary><pre>${safe(reel.steps.flatMap(step => step.calls ?? []).map(call => `${call.name} ${JSON.stringify(call.args)}`).join('\n\n') || 'None.')}</pre></details>
  <p class="facts"><a href="reels/${safe(label)}.md">Every step, as text</a></p>
  </div>
</article>`;
  };
  const rows = briefs.map(brief => {
    const pair = reels.filter(reel => reel.brief === brief);
    return `<section>
  <h2>${safe(brief)}</h2>
  <p class="asked">${safe(pair[0]!.asked)}</p>
  <fieldset><legend>Which one is better?</legend>${[...pair.map(reel => reel.model.split('/').pop()!), 'Neither', 'Both fine'].map(choice =>
    `<label class="choice"><input type="radio" name="best-${safe(brief)}" data-best="${safe(brief)}" value="${safe(choice)}"> ${safe(choice)}</label>`).join('')}</fieldset>
  <div class="pair">${pair.map(card).join('\n')}</div>
</section>`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${safe(title)}</title>
<style>
  :root { color-scheme: dark; --ground: #14161a; --panel: #1d2026; --line: #333843; --text: #e8eaee; --quiet: #9aa1ad; --mark: #f2b84b; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px 24px 120px; background: var(--ground); color: var(--text); font: 15px/1.5 system-ui, "Segoe UI", sans-serif; }
  h1 { margin: 0 0 4px; font-size: 24px; } h2 { margin: 0; font-size: 19px; text-transform: capitalize; } h3 { margin: 0 0 8px; font-size: 15px; text-transform: capitalize; color: var(--mark); }
  p { margin: 6px 0; } .quiet, .facts, .asked { color: var(--quiet); } .facts { font-size: 13px; } a { color: var(--mark); }
  section { margin-top: 28px; padding-top: 20px; border-top: 1px solid var(--line); }
  .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 20px; margin-top: 12px; }
  /* The video stays beside its notes, so both are on screen while it plays. */
  article { display: grid; grid-template-columns: minmax(180px, 270px) minmax(0, 1fr); gap: 4px 16px; align-items: start; min-width: 0; padding: 14px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; }
  article h3 { grid-column: 1 / -1; }
  .beside { min-width: 0; } .beside > :first-child { margin-top: 0; }
  video { display: block; width: 100%; aspect-ratio: 9 / 16; background: #000; border-radius: 6px; }
  .recipe { font: 13px/1.45 ui-monospace, Consolas, monospace; overflow-wrap: anywhere; }
  .missing { margin: 0; padding: 12px; border: 1px dashed var(--line); border-radius: 6px; }
  fieldset { margin: 10px 0 0; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; } legend { padding: 0 6px; color: var(--quiet); }
  .choice { display: inline-flex; align-items: center; gap: 6px; margin-right: 18px; text-transform: capitalize; cursor: pointer; }
  label { display: block; margin-top: 10px; color: var(--quiet); font-size: 13px; }
  textarea { display: block; width: 100%; margin-top: 4px; padding: 8px; background: var(--ground); color: var(--text); border: 1px solid var(--line); border-radius: 6px; font: inherit; resize: vertical; }
  details { margin-top: 8px; } summary { cursor: pointer; color: var(--quiet); }
  pre { margin: 8px 0 0; padding: 10px; max-height: 360px; overflow: auto; background: var(--ground); border-radius: 6px; font: 12px/1.45 ui-monospace, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
  footer { position: fixed; left: 0; right: 0; bottom: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 24px; background: var(--panel); border-top: 1px solid var(--line); }
  button { padding: 9px 16px; background: var(--mark); color: #1a1405; border: 0; border-radius: 6px; font: inherit; font-weight: 600; cursor: pointer; }
  button.plain { background: transparent; color: var(--text); border: 1px solid var(--line); font-weight: 400; }
  #copied { width: 100%; display: none; } #copied textarea { height: 160px; }
</style></head><body>
<h1>${safe(title)}</h1>
<p class="quiet">Every row is one request, made once with each model. Watch both, choose, and write what to change. What you write stays in this browser. "Copy my review" puts it together as text to paste into the next session.</p>
<label>What all of them should do differently<textarea id="overall" data-note="overall" rows="3" placeholder="Anything that holds for every reel: length, words, music, cuts, the look"></textarea></label>
${rows}
<footer>
  <button id="copy" title="Puts your choices and notes together as text and copies them.">Copy my review</button>
  <button id="clear" class="plain" title="Removes every choice and note on this page.">Clear my notes</button>
  <span id="said" class="quiet" role="status"></span>
  <div id="copied"><label>Your review. If it was not copied, select it here and copy it.<textarea id="text" readonly></textarea></label></div>
</footer>
<script>
  const KEY = 'openscene-reel-trial:' + ${data(title)};
  const REELS = ${data(reels.map(reel => ({ label: trialLabel(reel), brief: reel.brief, asked: reel.asked, recipe: /^.*Recipe:.*$/mu.exec(reel.reply)?.[0].replace(/[`*]/gu, '').trim() ?? '', made: Boolean(reel.file) })))};
  const said = document.getElementById('said');
  let kept = {};
  try { kept = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { said.textContent = 'This browser does not keep notes for pages opened from a folder. Copy your review before closing the page.'; }
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { said.textContent = 'Your notes could not be kept. Copy your review before closing the page.'; } };
  for (const box of document.querySelectorAll('[data-note]')) {
    box.value = kept['note:' + box.dataset.note] || '';
    box.addEventListener('input', () => { kept['note:' + box.dataset.note] = box.value; keep(); });
  }
  for (const choice of document.querySelectorAll('[data-best]')) {
    choice.checked = kept['best:' + choice.dataset.best] === choice.value;
    choice.addEventListener('change', () => { kept['best:' + choice.dataset.best] = choice.value; keep(); });
  }
  document.getElementById('copy').addEventListener('click', async () => {
    const lines = ['Review of ' + ${data(title)}, ''];
    if (kept['note:overall']) lines.push('For every reel: ' + kept['note:overall'], '');
    for (const brief of [...new Set(REELS.map(reel => reel.brief))]) {
      lines.push('## ' + brief, 'Asked: ' + REELS.find(reel => reel.brief === brief).asked, 'Better: ' + (kept['best:' + brief] || 'not chosen'));
      for (const reel of REELS.filter(item => item.brief === brief)) lines.push('- ' + reel.label + (reel.made ? '' : ' (no reel)') + ': ' + (kept['note:' + reel.label] || 'no note'), ...(reel.recipe ? ['  ' + reel.recipe] : []));
      lines.push('');
    }
    const text = lines.join('\\n'), box = document.getElementById('text');
    box.value = text;
    document.getElementById('copied').style.display = 'block';
    try { await navigator.clipboard.writeText(text); said.textContent = 'Copied. Paste it into the next session.'; }
    catch { box.focus(); box.select(); said.textContent = document.execCommand('copy') ? 'Copied. Paste it into the next session.' : 'Not copied. Select the text below and copy it.'; }
  });
  document.getElementById('clear').addEventListener('click', () => {
    if (!confirm('Remove every choice and note on this page?')) return;
    kept = {}; keep();
    for (const box of document.querySelectorAll('[data-note]')) box.value = '';
    for (const choice of document.querySelectorAll('[data-best]')) choice.checked = false;
    said.textContent = 'Cleared.';
  });
</script>
</body></html>
`;
}
