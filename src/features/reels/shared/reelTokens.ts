import { addTokens, type TokenUse } from '../../../shared/tokenUse';

/** The questions that making a reel asks, in the order in which they come. */
export const REEL_TOKEN_STEPS = [
  { id: 'stretches', name: 'Finding the best parts of long recordings' },
  { id: 'people', name: 'Learning who is in the clips' },
  { id: 'clips', name: 'Watching the clips' },
  { id: 'songs', name: 'Choosing a song' },
  { id: 'plan', name: 'Planning the cuts' },
  { id: 'improve', name: 'Looking at the draft and improving it' },
  { id: 'edges', name: 'Checking where shots begin and end' },
  { id: 'other', name: 'Other questions' }
] as const;
export type ReelTokenStep = typeof REEL_TOKEN_STEPS[number]['id'];
/** One question to the model. It says how much was sent and never what. */
export type ReelTokenCall = { readonly step: ReelTokenStep; readonly ms: number; readonly answered: boolean; readonly pictures: number; readonly pictureKb: number; readonly letters: number; readonly use: TokenUse };
export type ReelStepTokens = TokenUse & { readonly step: ReelTokenStep; readonly calls: number; readonly failed: number; readonly pictures: number };
export type ReelTokens = TokenUse & { readonly calls: number; readonly steps: readonly ReelStepTokens[] };

export function reelTokens(calls: readonly ReelTokenCall[]): ReelTokens {
  const steps = REEL_TOKEN_STEPS.flatMap(({ id }): ReelStepTokens[] => {
    const own = calls.filter(call => call.step === id);
    return own.length ? [{ step: id, calls: own.length, failed: own.filter(call => !call.answered).length, pictures: own.reduce((sum, call) => sum + call.pictures, 0), ...addTokens(own.map(call => call.use)) }] : [];
  });
  return { calls: calls.length, steps, ...addTokens(calls.map(call => call.use)) };
}
