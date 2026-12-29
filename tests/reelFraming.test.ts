import { describe, expect, it } from 'vitest';
import { frameStory, REEL_FRAMINGS, type ReelFraming } from '../src/shared/reelFraming';
import { compileStoryboard } from '../src/shared/reelStoryboard';
import { planReelTemplate, type ClipFacts, type ReelShot, type Storyboard } from '../src/shared/reelTemplates';
import { parseReelTemplateStart } from '../src/shared/reelTemplateTypes';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import type { MediaAsset } from '../src/shared/timelineTypes';

const wide = (index: number, more: Partial<ClipFacts> = {}): ClipFacts => ({ assetId: `clip-${index}`, name: `clip ${index}`, durationMs: 30_000, width: 3_840, height: 2_160,
  looks: [4, 11, 19].map((second, order) => ({ timeMs: second * 1_000, seen: `Moment ${order}`, label: `Label ${index}`, interest: (index * 3 + order * 5) % 10 })), ...more });
const asset = (clip: ClipFacts): MediaAsset => ({ id: clip.assetId, displayName: clip.name, projectRelativePath: `assets/${clip.assetId}/original.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 10, metadata: { durationMs: clip.durationMs, width: clip.width, height: clip.height }, createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' });
const clips = Array.from({ length: 6 }, (_, index) => wide(index));
function day(footage: readonly ClipFacts[] = clips, seconds = 24): Storyboard {
  const made = planReelTemplate('day-in-seconds', footage, { suggested: 'One good day', ending: 'Send to a friend', seconds });
  if (!made.success) throw new Error(made.error);
  return made.story;
}
const compiles = (story: Storyboard, footage: readonly ClipFacts[] = clips): void => {
  const compiled = compileStoryboard(story, 'plan-1234', createInitialTimeline(), footage.map(asset), null);
  expect(compiled.success ? '' : compiled.error).toBe('');
};
/** Every moment of the reel has a picture in this place. */
const covered = (story: Storyboard, shots: readonly ReelShot[]): boolean => {
  const sorted = [...shots].sort((left, right) => left.startMs - right.startMs);
  return sorted[0]?.startMs === 0 && sorted.at(-1)!.endMs === story.durationMs && sorted.every((shot, index) => index === 0 || shot.startMs === sorted[index - 1]!.endMs);
};

describe('how a wide video sits in an upright reel', () => {
  const plain = day();

  it('leaves the reel alone when the screen is to be filled', () => {
    expect(plain.shots.every(shot => shot.place.kind === 'full')).toBe(true);
    expect(frameStory(plain, undefined, clips)).toBe(plain);
    expect(frameStory(plain, 'fill', clips)).toBe(plain);
  });

  it('keeps the whole picture across the middle over a soft copy of itself', () => {
    const story = frameStory(plain, 'soft', clips), pictures = story.shots.filter(shot => shot.place.kind === 'tile'), behind = story.shots.filter(shot => shot.place.kind === 'backdrop');
    expect(pictures).toHaveLength(plain.shots.length);
    expect(behind).toHaveLength(plain.shots.length);
    // The whole width, in the middle, at the times and from the footage the template chose.
    expect(pictures.every(shot => shot.place.kind === 'tile' && shot.place.width === 1080 && shot.place.x === 0 && shot.place.y === 0 && shot.zoom === 1 && !shot.hit)).toBe(true);
    expect(pictures.map(({ assetId, startMs, endMs, sourceStartMs, sourceEndMs }) => [assetId, startMs, endMs, sourceStartMs, sourceEndMs])).toEqual(plain.shots.map(({ assetId, startMs, endMs, sourceStartMs, sourceEndMs }) => [assetId, startMs, endMs, sourceStartMs, sourceEndMs]));
    // The soft copy lies below its picture and is not heard twice.
    for (const picture of pictures) expect(behind.find(shot => shot.startMs === picture.startMs)).toMatchObject({ assetId: picture.assetId, heard: 0, layer: picture.layer - 1 });
    // The opening stands in the soft part above the picture and the ending below it, not across a face.
    expect(story.texts.find(text => text.role === 'hook')).toMatchObject({ y: -580, height: 280 });
    expect(story.texts.find(text => text.role === 'ending')).toMatchObject({ y: 600 });
    expect(story.durationMs).toBe(plain.durationMs);
    expect(story.warnings.at(-1)).toContain('soft copy');
    compiles(story);
  });

  it('keeps the original shape with nothing behind it', () => {
    const story = frameStory(plain, 'plain', clips);
    expect(story.shots).toHaveLength(plain.shots.length);
    expect(story.shots.every(shot => shot.place.kind === 'tile')).toBe(true);
    expect(covered(story, story.shots)).toBe(true);
    compiles(story);
  });

  it('plays three wide videos below each other, and every cut changes one of them', () => {
    const story = frameStory(plain, 'stack', clips), rows = [1, 2, 3].map(row => story.shots.filter(shot => shot.place.kind === 'row' && shot.place.row === row));
    expect(story.shots.every(shot => shot.place.kind === 'row' && shot.place.rows === 3)).toBe(true);
    expect(story.shots).toHaveLength(plain.shots.length);
    // No row is ever empty, from the first picture to the last.
    for (const row of rows) expect(covered(story, row)).toBe(true);
    // Rows that are seen together lie on tracks of their own.
    expect(new Set(rows.map(row => row[0]!.layer)).size).toBe(3);
    // Cuts stay where the template put them: after the opening, each one starts one new picture.
    const cuts = plain.shots.map(shot => shot.startMs).slice(3);
    expect(story.shots.map(shot => shot.startMs).filter(start => start > 0).sort((left, right) => left - right)).toEqual(cuts);
    // Nothing plays slower than a phone's pictures allow, and nothing is asked of a video beyond its end.
    for (const shot of story.shots) {
      expect((shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs)).toBeGreaterThanOrEqual(0.5);
      expect(shot.sourceStartMs).toBeGreaterThanOrEqual(0);
      expect(shot.sourceEndMs).toBeLessThanOrEqual(30_000);
    }
    // The same video is never seen in two rows at once.
    for (const shot of story.shots) expect(story.shots.filter(other => other !== shot && other.assetId === shot.assetId && other.startMs < shot.endMs && shot.startMs < other.endMs)).toEqual([]);
    // A label stands at the top of its own picture.
    const labels = story.texts.filter(text => text.role === 'label');
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect([-840, -200, 440]).toContain(label.y);
    compiles(story);
  });

  it('shows a video that is too short for a row whole instead, and leaves upright videos as they are', () => {
    const short = clips.map((clip, index) => index === 0 ? { ...clip, durationMs: 1_500, looks: [{ timeMs: 700, seen: 'A wave', interest: 9 }] } : clip), few = frameStory(day(short), 'stack', short);
    expect(covered(few, few.shots.filter(shot => shot.place.kind === 'row' && shot.place.row === 1) .length ? few.shots.filter(shot => shot.place.kind === 'row' && shot.place.row === 1) : few.shots.filter(shot => shot.place.kind === 'tile'))).toBe(true);
    compiles(few, short);
    const upright = clips.map(clip => ({ ...clip, width: 1_080, height: 1_920 })), story = day(upright);
    for (const framing of ['soft', 'plain', 'stack'] satisfies ReelFraming[]) expect(frameStory(story, framing, upright)).toBe(story);
  });

  it('is a choice the page and the chat can send, and nothing else is', () => {
    const start = { projectId: 'p', templateId: 'day-in-seconds' };
    for (const { id, label, hint } of REEL_FRAMINGS) { expect(parseReelTemplateStart({ ...start, framing: id })).not.toBeNull(); expect(label).toBeTruthy(); expect(hint.endsWith('.')).toBe(true); }
    expect(parseReelTemplateStart({ ...start, framing: 'sideways' })).toBeNull();
  });
});
