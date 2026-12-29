import { expect, it, vi } from 'vitest';
import { ReelReviewService, reviewFacts } from '../src/features/reels/main/reelReviewService';
import { parseReelReview, parseReelReviewInput, reviewTimes } from '../src/features/reels/shared/reelReview';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

const clip = (start: number, end: number) => ({ id: `c${start}`, assetId: 'a', timelineStartMs: start, timelineEndMs: end, sourceStartMs: 0, sourceEndMs: end - start });
const project = { id: 'reel', assets: [], timeline: { tracks: [{ id: 'v', kind: 'video', clips: [clip(0, 2_000), clip(2_000, 8_000)] }, { id: 's', kind: 'audio', clips: [clip(0, 8_000)] }], titles: [{ id: 't', text: 'WHO\nWINS?', timelineStartMs: 0, timelineEndMs: 1_500, positionY: 384, sizePx: 100 }] } } as unknown as LocalProjectSnapshot;
const good = { score: 61.6, works: ' A clear  question. ', problems: [{ picture: 2, what: 'Nothing moves.', fix: 'Start later.' }] };

function service(answer: unknown = good, over: Partial<ConstructorParameters<typeof ReelReviewService>[0]> = {}) {
  const invoke = vi.fn().mockResolvedValue({ content: typeof answer === 'string' ? answer : JSON.stringify(answer) });
  const renderFrames = vi.fn(async ({ timestampsMs }: { timestampsMs: readonly number[] }) => ({ success: true as const, output: { width: 1_080, height: 1_920 }, frames: timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'x' })) }));
  const reviews = new ReelReviewService({ open: async () => project, directory: async () => 'C:/p', renderFrames: renderFrames as never, tile: async ({ frames }) => ({ jpegBase64: 'sheet', timesMs: frames.map(frame => frame.timeMs) }), ffmpegPath: async () => 'ffmpeg', ...over });
  return { reviews, invoke, renderFrames, model: { handle: { invoke } as never, identity: 'm' } };
}

it('looks most often at the first two seconds and never past the end', () => {
  const times = reviewTimes(10_000);
  expect(times.slice(0, 4)).toEqual([0, 500, 1_000, 1_600]);
  expect(times).toHaveLength(16);
  expect(times.at(-1)).toBe(9_940);
  expect(Math.max(...reviewTimes(700))).toBeLessThan(700);
  expect(Math.max(...reviewTimes(600_000))).toBeLessThanOrEqual(90_000);
});

it('turns picture numbers into times and leaves out what it cannot place', () => {
  const answer = { ...good, problems: [...good.problems, { picture: 9, what: 'x', fix: 'y' }, { picture: 1, what: 'No fix.', fix: '' }] };
  expect(parseReelReview(JSON.stringify(answer), [0, 500])).toEqual({ score: 62, works: 'A clear question.', problems: [{ timeMs: 500, what: 'Nothing moves.', fix: 'Start later.' }] });
  for (const bad of ['no json', '{}', JSON.stringify({ ...good, score: 'high' }), null]) expect(parseReelReview(bad, [0])).toBeNull();
});

it('tells the model what pictures do not show, and changes nothing', async () => {
  const { reviews, invoke, model } = service();
  expect((await reviews.review('reel', model)).problems[0]).toEqual({ timeMs: 500, what: 'Nothing moves.', fix: 'Start later.' });
  const facts = reviewFacts(project, [0, 500]);
  expect(facts).toContain('Length: 8.0 s.'); expect(facts).toContain('Cuts: 2.0 s.'); expect(facts).toContain('sound track: yes'); expect(facts).toContain('"WHO WINS?" 0.0 s to 1.5 s, 70% down, clear of app buttons');
  const low = { ...project, timeline: { ...project.timeline, titles: [{ ...project.timeline.titles![0]!, positionY: 800 }] } };
  expect(reviewFacts(low, [0])).toContain('partly under app buttons');
  expect(JSON.stringify(invoke.mock.calls[0]![0])).toContain('WHO WINS?');
});

it('explains why there is no review, and can be asked again', async () => {
  const { reviews, model } = service('nonsense');
  await expect(reviews.review('reel', model)).rejects.toThrow('no usable review');
  await expect(reviews.review('reel', model)).rejects.toThrow('no usable review');
  await expect(service(good, { open: async () => null }).reviews.review('gone', model)).rejects.toThrow('could not be opened');
});

it('accepts only complete requests from the app window', () => {
  expect(parseReelReviewInput({ projectId: 'p', modelId: 'm' })).toEqual({ projectId: 'p', modelId: 'm' });
  for (const bad of [{ projectId: 'p' }, { projectId: '', modelId: 'm' }, { projectId: 'p', modelId: 'm', extra: 1 }, null]) expect(parseReelReviewInput(bad)).toBeNull();
});
