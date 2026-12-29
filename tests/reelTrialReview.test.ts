import { expect, it } from 'vitest';
import { trialReviewPage, type TrialReel } from './eval/reelTrialReview';

const reel = (model: string, extra: Partial<TrialReel> = {}): TrialReel => ({ brief: 'open', model: `claude-code/${model}`, asked: 'Make a <b>feel-good</b> reel.', versions: 1, modelCalls: 5, minutes: 6.2, areas: 'reel',
  plans: ['"A day in seconds": 30.0 seconds'], reply: 'Saved as "Edit 2".\n`Recipe: feel-good · together · opening "Come train with us" · ending "" · 30 s · sunny`', steps: [{ who: 'ai', text: '', calls: [{ name: 'planTemplateReel', args: { templateId: 'feel-good' } }] }], ...extra });

it('shows the reels of one request side by side, with the choice, the notes and what the agent did', () => {
  const page = trialReviewPage([reel('sonnet', { file: 'open-sonnet.mp4', seconds: 30 }), reel('opus', { error: 'Claude Code could not finish.' })], 'Reels from clips');
  expect(page.match(/<video /gu)).toHaveLength(1);
  expect(page).toContain('src="reels/open-sonnet.mp4#t=0.5"');
  expect(page).toContain('No reel was made. Claude Code could not finish.');
  expect(page).toContain('value="sonnet"');
  expect(page).toContain('value="Neither"');
  expect(page).toContain('data-note="open-opus"');
  expect(page).toContain('Recipe: feel-good · together');
  expect(page).toContain('planTemplateReel {&#34;templateId&#34;:&#34;feel-good&#34;}');
  // Words from a request or a model never become markup.
  expect(page).not.toContain('<b>feel-good</b>');
  expect(page).toContain('Copy my review');
});
