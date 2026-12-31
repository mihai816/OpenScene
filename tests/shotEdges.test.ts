import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage } from '@langchain/core/messages';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FootageModel } from '../src/main/footageIndex';
import { cleanEdges, freeSteps } from '../src/features/reels/main/shotEdges';
import type { DirectedClip, DirectedReel } from '../src/features/reels/shared/reelDirection';

let directory: string, asked: string[];
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'openscene-edges-')); asked = []; });
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

const clip = (assetId: string): DirectedClip => ({ assetId, durationMs: 10_000, width: 1920, height: 1080 } as unknown as DirectedClip);
const clips = [clip('a'), clip('b'), clip('c')];
const shot = (assetId: string, startMs: number, from: number, over: object = {}): object => ({
  startMs, endMs: startMs + 2_000, layout: 'whole', speed: 1, hear: 'under', why: '', ...over,
  pictures: [{ moment: 'M1', assetId, sourceStartMs: from, sourceEndMs: from + 2_000, spareMs: 500 }]
});
/** The third shot holds the high point. */
const reel = (over: readonly object[] = []): DirectedReel => ({ peakMs: 4_500, durationMs: 8_000, shots: [shot('a', 0, 3_000), shot('b', 2_000, 100), shot('c', 4_000, 3_000), shot('a', 6_000, 5_300), ...over] } as unknown as DirectedReel);
const model = (moves: unknown): FootageModel => ({ identity: 'm', handle: { invoke: async (messages: readonly { readonly content: unknown }[]) => { asked.push(JSON.stringify(messages[1]!.content)); return new AIMessage(JSON.stringify({ moves })); } } } as unknown as FootageModel);
const clean = (moves: unknown, strip: Parameters<typeof cleanEdges>[0]['strip'] = async (_clip, timesMs) => ({ jpegBase64: 'AA==', timesMs }), made = reel()): Promise<DirectedReel> => cleanEdges({ reel: made, clips, moments: [], model: model(moves), signal: new AbortController().signal, directory, strip });
const starts = (made: DirectedReel): number[] => made.shots.map(item => item.pictures[0]!.sourceStartMs);

describe('a last look at how the shots begin and end', () => {
  it('keeps a moved shot inside its clip and off the seconds of another shot', () => {
    // The last shot shows the same clip from 5.3 s, so only one step to the right is free.
    expect(freeSteps(reel(), 0, clips[0]!)).toEqual([-3, -2, -1, 0, 1]);
    expect(freeSteps(reel(), 1, clips[1]!)).toEqual([0, 1, 2, 3]);
  });

  it('moves a shot in its clip and leaves every cut where it is', async () => {
    const made = await clean([{ strip: 2, column: 6, why: 'A post covers the car.' }]);
    expect(starts(made)).toEqual([3_000, 700, 3_000, 5_300]);
    expect(made.shots[1]!.pictures[0]!.sourceEndMs).toBe(2_700);
    expect(made.shots.map(item => [item.startMs, item.endMs])).toEqual(reel().shots.map(item => [item.startMs, item.endMs]));
  });

  it('neither shows nor moves the high point, and refuses a column that is not free', async () => {
    const made = await clean([{ strip: 2, column: 1, why: '' }, { strip: 1, column: 7, why: '' }, { strip: 40, column: 5, why: '' }]);
    expect(starts(made)).toEqual(starts(reel()));
    expect(asked[0]).not.toContain('from shot 3');
  });

  it('checks two moves in one clip against each other', async () => {
    const made = await clean([{ strip: 1, column: 5, why: '' }, { strip: 3, column: 3, why: '' }]);
    expect(starts(made)).toEqual([3_300, 100, 3_000, 5_300]);
  });

  it('moves one picture of a shared screen and leaves the one beside it', async () => {
    const halves = { startMs: 8_000, endMs: 10_000, layout: 'halves', speed: 1, hear: 'under', why: '', pictures: [{ moment: 'M1', assetId: 'b', sourceStartMs: 4_000, sourceEndMs: 6_000, spareMs: 500 }, { moment: 'M2', assetId: 'b', sourceStartMs: 6_300, sourceEndMs: 8_300, spareMs: 500 }] };
    expect(freeSteps(reel([halves]), 4, clips[1]!, 1)).toEqual([-1, 0, 1, 2, 3]);
    const made = await clean([{ strip: 4, column: 2, why: 'Black at the end.' }, { strip: 5, column: 6, why: '' }], undefined, reel([halves]));
    expect(made.shots[4]!.pictures.map(item => item.sourceStartMs)).toEqual([3_400, 6_900]);
    expect(asked[0]).toContain('Strip 5, from shot 5, which shows several pictures at once');
  });

  it('asks nothing when no picture could be drawn', async () => {
    expect(starts(await clean([], async () => { throw new Error('FFmpeg could not.'); }))).toEqual(starts(reel()));
    expect(asked).toHaveLength(0);
  });
});
