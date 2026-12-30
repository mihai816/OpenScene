import { expect, it } from 'vitest';
import { REEL_SOUNDS, REEL_TEMPLATES } from '../src/features/reels/shared/reelTemplates';
import { isReelDraft, parseReelTemplateStart, REEL_DRAFT } from '../src/features/reels/shared/reelTemplateTypes';
import { feelGoodWish, gentleSound, isBait, kindEnding, kindHooks, REEL_FEEL_GOOD } from '../src/features/reels/shared/reelVoice';

it('knows bait from an honest opening', () => {
  for (const bait of ['You won\'t believe this', 'NOBODY WAS\nREADY FOR THIS', 'Wait for the end', 'wait till the end!', 'POV: you said yes', 'No one saw it coming', 'It went so wrong: gone wrong']) expect(isBait(bait), bait).toBe(true);
  for (const honest of ['Who finishes the last rep?', 'Last set of the year', 'Come train with us', 'Try not to smile', 'Which curl face are you?', 'Wait for it', 'Our viewpoint over the bay']) expect(isBait(honest), honest).toBe(false);
});

it('offers only openings that keep the voice, and all of them when none does', () => {
  expect(kindHooks(['Nobody was ready for this', 'Sunday by the canal', 'Who laughs first?'])).toEqual(['Sunday by the canal', 'Who laughs first?']);
  expect(kindHooks(['Nobody was ready', 'You won\'t believe it'])).toEqual(['Nobody was ready', 'You won\'t believe it']);
  expect(kindHooks([])).toEqual([]);
});

it('gives every template that orders a comment other closing words that fit in the same place', () => {
  const ordering = REEL_TEMPLATES.filter(template => /comment/iu.test(template.ending));
  expect(ordering.map(template => template.id)).toEqual(['rep-relay', 'which-one-are-you', 'pick-one']);
  for (const { id, ending } of ordering) {
    const kind = kindEnding(ending)!, lines = kind.split('\n'), before = ending.split('\n');
    expect(kind, id).not.toMatch(/comment|follow|like/iu);
    expect(lines.length, id).toBe(before.length);
    expect(Math.max(...lines.map(line => line.length)), id).toBeLessThanOrEqual(Math.max(...before.map(line => line.length)));
  }
  // An ending that asks kindly stays.
  for (const { id, ending } of REEL_TEMPLATES.filter(template => !ordering.includes(template))) expect(kindEnding(ending), id).toBeUndefined();
});

it('never chooses the hard beat, and takes the other light one for the next version', () => {
  for (const sound of [undefined, ...REEL_SOUNDS.map(item => item.id)]) for (const turn of [0, 1, 2, 3]) expect(gentleSound(sound, turn)).not.toBe('phonk');
  expect([0, 1, 2].map(turn => gentleSound('phonk', turn))).toEqual(['sunny', 'tension', 'sunny']);
  expect([0, 1].map(turn => gentleSound('tension', turn))).toEqual(['tension', 'sunny']);
});

it('puts what the user asked for before the voice', () => {
  expect(feelGoodWish('  End with the swim ')).toMatch(/^End with the swim\. Make it an uplifting/u);
  expect(feelGoodWish('Is this fun?')).toMatch(/^Is this fun\? Make it an uplifting/u);
  expect(feelGoodWish('')).toMatch(/^Make it an uplifting/u);
});

it('is a format that chooses the template itself, and the voice cannot be set from outside', () => {
  expect([REEL_DRAFT, REEL_FEEL_GOOD, 'pick-one', 'nonsense'].map(isReelDraft)).toEqual([true, true, false, false]);
  expect(parseReelTemplateStart({ projectId: 'p', templateId: REEL_FEEL_GOOD, wish: 'A good day', seconds: 30, versions: 2 })).not.toBeNull();
  // As many clips as a first draft may look at.
  expect(parseReelTemplateStart({ projectId: 'p', templateId: REEL_FEEL_GOOD, assetIds: Array.from({ length: 40 }, (_, index) => `v${index}`) })).not.toBeNull();
  expect(parseReelTemplateStart({ projectId: 'p', templateId: 'pick-one', voice: REEL_FEEL_GOOD })).toBeNull();
  expect(parseReelTemplateStart({ projectId: 'p', templateId: REEL_FEEL_GOOD, voice: REEL_FEEL_GOOD })).toBeNull();
});
