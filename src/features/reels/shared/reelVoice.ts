import type { ReelSoundId } from './reelTemplates';

/**
 * The feel-good format: an uplifting reel that somebody sends to a friend.
 *
 * It is not a template of its own. Like a first draft it looks at all the footage
 * and chooses one, and then holds the words, the ending and the beat to the voice
 * of the reel recipe in .agents/skills/reel-recipe/SKILL.md. What the user fills
 * in on the page is used as it is.
 */
export const REEL_FEEL_GOOD = 'feel-good';
export type ReelVoice = typeof REEL_FEEL_GOOD;

export const FEEL_GOOD = {
  name: 'Feel-good reel',
  promise: 'An uplifting video in a warm voice: a person first, a real moment and a kind ending. No bait.',
  footage: 'Clips with people in them. It picks the format that carries the feeling.',
  film: ['Faces first. A laugh or a struggle that ends well carries the feeling; a view does not.', 'Keep filming for five seconds after it is over. The high five and the grin come late.', 'One real moment is worth more than ten pretty shots. Film what people do together.']
} as const;

/** Told to the model that chooses the format and to the one that writes the words, after what the user asked for. */
const VOICE = 'Make it an uplifting, feel-good video that somebody sends to a friend. Choose the format that carries one warm feeling: pride in an effort, friends together, a real surprise or a good day. ' +
  'Every word is true to what is seen, warm and plain. Nobody is the joke. No bait such as "You won\'t believe", "Nobody was ready" or "Wait for the end", no shouting, and nobody is told to comment, like or follow.';

export function feelGoodWish(wish: string): string {
  const own = wish.trim();
  return own ? `${own}${/[.!?…]$/u.test(own) ? '' : '.'} ${VOICE}` : VOICE;
}

/** The post text, in place of one that invites comments. */
export const FEEL_GOOD_CAPTION = 'caption is one short, warm line for the post that says what happened, without hashtags. It may end with one kind invitation such as "Send this to a friend", and never tells anyone to comment, like or follow.';

const BAIT = /you won['’]?t believe|nobody (?:was|is|saw|expected)|no one (?:was|is|saw|expected)|wait (?:for|till|until|'til) (?:the )?end|\bpov\b|gone wrong|shocking|insane|only one did/iu;
export const isBait = (words: string): boolean => BAIT.test(words.replace(/\s+/gu, ' '));

/** The openings that keep the voice, in their order. All of them when none does: an opening is better than none. */
export function kindHooks(hooks: readonly string[]): readonly string[] {
  const kind = hooks.filter(hook => !isBait(hook));
  return kind.length > 0 ? kind : hooks;
}

/** Other closing words for a template that ends on an order to comment. Never longer than what they replace. */
export function kindEnding(ending: string): string | undefined {
  return /comment/iu.test(ending) ? ending.includes('\n') ? 'SEND TO\nA FRIEND' : 'SEND TO A FRIEND' : undefined;
}

/** A beat that suits the voice. A later version takes the other one. */
export function gentleSound(sound: ReelSoundId | undefined, turn: number): ReelSoundId {
  const order: readonly ReelSoundId[] = sound === 'tension' ? ['tension', 'sunny'] : ['sunny', 'tension'];
  return order[turn % 2]!;
}
