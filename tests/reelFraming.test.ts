import { describe, expect, it } from 'vitest';
import { frameStory, REEL_FRAMINGS, WIDE_NOTE, type ReelFraming } from '../src/features/reels/shared/reelFraming';
import { compileStoryboard } from '../src/features/reels/shared/reelStoryboard';
import { liveliness, mixClipSound, onSongBeats, planReelTemplate, REEL_STYLES, withoutSteadySound, type ClipFacts, type ReelStyle, type ReelShot, type Storyboard } from '../src/features/reels/shared/reelTemplates';
import { parseReelTemplateStart } from '../src/features/reels/shared/reelTemplateTypes';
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

describe('a clean cut', () => {
  // Three places, filmed one after the other: clips of one place look alike.
  const scene = (place: number): number[] => Array.from({ length: 144 }, (_, index) => (index * (place + 2)) % 23 + place * 60);
  const filmed = (index: number, interest: number, place = Math.floor(index / 3)): ClipFacts => wide(index, { motion: { reps: [], movement: [], rate: 12, focus: null, swing: [], scene: scene(place) }, looks: [5, 12, 20].map((second, order) => ({ timeMs: second * 1_000, seen: `Clip ${index}, moment ${order}`, interest: Math.max(0, interest - order * 2) })) });
  const session = [3, 6, 4, 9, 2, 5, 1, 7, 8].map((interest, index) => filmed(index, interest));
  const clean = (footage: readonly ClipFacts[], choices: Parameters<typeof planReelTemplate>[2] = {}): Storyboard => { const made = planReelTemplate('clean-cut', footage, choices); if (!made.success) throw new Error(made.error); return made.story; };
  const order = (story: Storyboard): string[] => [...story.shots].sort((left, right) => left.startMs - right.startMs).map(shot => shot.assetId);

  it('opens on the best moment, then goes through the clips as they were filmed, without a word', () => {
    const story = clean(session);
    expect(story.texts).toEqual([]);
    // Clip 3 has the best moment. The last clip of the day is the ending and stays last.
    expect(order(story)).toEqual(['clip-3', 'clip-0', 'clip-1', 'clip-2', 'clip-4', 'clip-5', 'clip-6', 'clip-7', 'clip-8']);
    // Every shot plays at its real speed and stays long enough to be taken in. The last one stays longest.
    const shots = [...story.shots].sort((left, right) => left.startMs - right.startMs), lengths = shots.map(shot => shot.endMs - shot.startMs);
    for (const shot of shots) expect((shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs)).toBeCloseTo(1, 1);
    expect(Math.min(...lengths)).toBeGreaterThanOrEqual(2_000);
    // The opening stays longer than a plain shot, and so does the liveliest before the song lifts: a third of them at most. After the lift the cuts are quick, and the ending is longest.
    expect(lengths[0]! / Math.min(...lengths)).toBeCloseTo(1.5, 1);
    expect(Math.max(...lengths) - lengths.at(-1)!).toBeLessThanOrEqual(2);
    expect(shots.filter(shot => shot.endMs - shot.startMs > Math.min(...lengths) * 1.25).map(shot => shot.assetId)).toEqual(['clip-3', 'clip-1', 'clip-8']);
    expect(story.look).toBe('original');
    expect(shots.every(shot => !shot.hit && shot.zoom === 1)).toBe(true);
  });

  it('never opens on the last clip, however good it is: that one is the ending', () => {
    const best = session.map((clip, index) => index === 8 ? filmed(8, 10) : clip);
    for (const seconds of [undefined, 12, 45]) {
      const used = order(clean(best, seconds === undefined ? {} : { seconds }));
      expect(used[0]).toBe('clip-3');
      expect(used.at(-1)).toBe('clip-8');
      // Its moments all come at the end, one after the other.
      expect(used.slice(0, used.indexOf('clip-8'))).not.toContain('clip-8');
      expect(new Set(used.slice(used.indexOf('clip-8')))).toEqual(new Set(['clip-8']));
    }
  });

  it('opens another version on the next best moment and leaves the rest of the day as it was', () => {
    const first = order(clean(session)), second = order(clean(session, { turn: 1 }));
    expect(second[0]).toBe('clip-7');
    expect(second.slice(1)).toEqual(first.filter(id => id !== 'clip-7').sort());
    expect(second.at(-1)).toBe('clip-8');
  });

  it('drops the dullest clips of a short reel, but keeps one of every place and the ending', () => {
    const story = clean(session, { seconds: 12 }), used = order(story);
    expect(used.length).toBeLessThan(session.length);
    expect(used[0]).toBe('clip-3');
    expect(used.at(-1)).toBe('clip-8');
    // One of each of the three places is still there, and they are still in the order they were filmed.
    for (const place of [0, 1, 2]) expect(used.some(id => Math.floor(Number(id.slice(5)) / 3) === place)).toBe(true);
    const rest = used.slice(1).map(id => Number(id.slice(5)));
    expect(rest).toEqual([...rest].sort((left, right) => left - right));
    expect(used).not.toContain('clip-6');
  });

  it('shows more moments of the liveliest clips when there are few clips for the length', () => {
    const few = session.slice(0, 4), story = clean(few, { seconds: 30 }), used = order(story);
    expect(used.length).toBeGreaterThan(few.length);
    // Never the same clip more than three times, and its moments in the order they happened.
    for (const clip of few) {
      const own = story.shots.filter(shot => shot.assetId === clip.assetId).sort((left, right) => left.startMs - right.startMs);
      expect(own.length).toBeLessThanOrEqual(3);
      if (clip.assetId !== used[0]) expect(own.map(shot => shot.sourceStartMs)).toEqual(own.map(shot => shot.sourceStartMs).sort((left, right) => left - right));
    }
  });

  it('comes out wide when nothing is to stand behind wide videos: the picture fills the video', () => {
    const story = clean(session), wideOne = frameStory(story, 'plain', session);
    expect(wideOne.wide).toBe(true);
    // The shots are the same ones. Only the frame they are put in changes.
    expect(wideOne.shots).toEqual(story.shots);
    expect(wideOne.warnings).toContain(WIDE_NOTE);
    const made = compileStoryboard(wideOne, 'plan-1234', createInitialTimeline(), session.map(asset), null);
    if (!made.success) throw new Error(made.error);
    expect(made.timeline.output).toEqual({ width: 1_920, height: 1_080 });
    expect(made.operations.filter(operation => operation.action === 'clip.fit').every(operation => operation.mode === 'contain')).toBe(true);
    // A clip of 3840 by 2160 fills 1920 by 1080 exactly, and is not moved.
    for (const clip of made.timeline.tracks.flatMap(track => track.clips)) expect(clip.effects).toMatchObject({ scale: 0.5 });
    // With words, or with an upright video among them, the reel stays upright and the picture has black around it.
    expect(frameStory(day(), 'plain', clips).wide).toBeUndefined();
    const mixed = session.map((clip, index) => index === 2 ? { ...clip, width: 1_080, height: 1_920 } : clip);
    expect(frameStory(clean(mixed), 'plain', mixed).wide).toBeUndefined();
    for (const framing of ['soft', 'stack'] satisfies ReelFraming[]) expect(frameStory(story, framing, session).wide).toBeUndefined();
  });

  it('turns sooner when three are in view at once, and stacks whole', () => {
    const calm = clean(session, { seconds: 30 }), quick = clean(session, { seconds: 30, stacked: true });
    expect(quick.shots.length).toBeGreaterThan(calm.shots.length);
    const stacked = frameStory(quick, 'stack', session);
    expect(stacked.shots.every(shot => shot.place.kind === 'row')).toBe(true);
    expect(stacked.texts).toEqual([]);
    compiles(stacked, session);
    compiles(frameStory(calm, 'soft', session), session);
  });
});

describe('what makes a clean cut more than a row of shots', () => {
  const SIDE = 48, scene = (place: number, light = 120): number[] => Array.from({ length: SIDE * SIDE }, (_, index) => Math.max(0, Math.min(255, light + (index * (place + 2)) % 23 - 11 + place * 17 % 9)));
  // Repetitions every three seconds from the fourth second on: the far end a second and a half in.
  const lifting = (place: number, light = 120): NonNullable<ClipFacts['motion']> => ({ rate: 12, movement: [], scene: scene(place, light), focus: { x: 0.5, y: 0.5, width: 0.4, height: 0.5 }, swing: [],
    reps: Array.from({ length: 6 }, (_, index) => ({ startMs: 4_000 + index * 3_000, turnMs: 5_500 + index * 3_000, endMs: 7_000 + index * 3_000, swing: 1, usual: 1 })) });
  const still = (place: number, light = 120): NonNullable<ClipFacts['motion']> => ({ rate: 12, movement: [], scene: scene(place, light), focus: null, swing: [], reps: [] });
  const clip = (index: number, interest: number, motion: NonNullable<ClipFacts['motion']>, more: Partial<ClipFacts> = {}): ClipFacts => wide(index, { motion, looks: [6, 14, 22].map((second, order) => ({ timeMs: second * 1_000, seen: `Clip ${index}, moment ${order}`, interest: Math.max(0, interest - order * 2), point: { x: 0.5, y: 0.5 } })), ...more });
  // Arriving, two sets on the same bench, a machine, and a pose at the end.
  const gym = [clip(0, 4, still(0)), clip(1, 7, lifting(1)), clip(2, 6, lifting(1)), clip(3, 5, still(2)), clip(4, 3, still(2)), clip(5, 8, still(3))];
  const clean = (footage: readonly ClipFacts[], choices: Parameters<typeof planReelTemplate>[2] = {}): Storyboard => { const made = planReelTemplate('clean-cut', footage, choices); if (!made.success) throw new Error(made.error); return made.story; };
  const built = (story: Storyboard, footage: readonly ClipFacts[], song = false) => {
    const made = compileStoryboard(story, 'plan-1234', createInitialTimeline(), [...footage.map(asset), ...(song ? [{ ...asset(footage[0]!), id: 'song', kind: 'audio' as const, displayName: 'song.mp3', mimeType: 'audio/mpeg', metadata: { durationMs: 200_000 } }] : [])], song ? { assetId: 'song' } : null);
    if (!made.success) throw new Error(made.error);
    return made;
  };

  it('shows two sets of the same exercise at once, with a repetition of each reaching its far end together', () => {
    const story = clean(gym), two = story.shots.filter(shot => shot.together);
    expect(two.map(shot => [shot.assetId, shot.place])).toEqual([['clip-1', { kind: 'row', row: 1, rows: 2 }], ['clip-2', { kind: 'row', row: 2, rows: 2 }]]);
    expect(two[0]!.startMs).toBe(two[1]!.startMs);
    expect(two[0]!.endMs).toBe(two[1]!.endMs);
    // The last clean repetition of each: its far end is equally far into both shots, and on a beat.
    const into = two.map(shot => 20_500 - shot.sourceStartMs), beat = 60_000 / story.bpm;
    expect(into[0]).toBe(into[1]);
    expect(into[0]! / beat).toBeCloseTo(Math.round(into[0]! / beat), 2);
    // One, the other, then both: it comes right after the second of them was seen alone.
    const alone = story.shots.filter(shot => !shot.together && shot.startMs > 0).sort((left, right) => left.startMs - right.startMs), before = alone.filter(shot => shot.endMs <= two[0]!.startMs).at(-1)!;
    expect(before.assetId).toBe('clip-2');
    expect(before.endMs).toBe(two[0]!.startMs);
    // The song lifts there.
    expect(story.dropMs).toBe(two[0]!.startMs);
    expect(story.warnings.some(note => note.startsWith('Two clips of the same exercise are shown at once at 0:'))).toBe(true);
    built(story, gym);
    // Getting on and off the machine moves too. However much of that there is, a repetition that looks like the others is shown.
    const messy = lifting(1), fuss = [19_500, 21_500, 23_500, 25_500, 27_500].map(startMs => ({ startMs, turnMs: startMs + 600, endMs: startMs + 1_800, swing: 0.8, usual: 0 }));
    const fussy = clean([gym[0]!, clip(1, 7, { ...messy, reps: [...messy.reps.slice(0, 5), ...fuss] }), ...gym.slice(2)]).shots.filter(shot => shot.together);
    expect(17_500 - fussy[0]!.sourceStartMs).toBe(20_500 - fussy[1]!.sourceStartMs);
    // Clips from different places, or without repetitions, are never put together.
    expect(clean([clip(0, 4, still(0)), clip(1, 7, lifting(1)), clip(2, 6, lifting(4)), clip(3, 5, still(2))]).shots.some(shot => shot.together)).toBe(false);
  });

  it('keeps two at once whole in every picture: above each other, side by side in a wide video, and as two of three', () => {
    const story = clean(gym), at = story.shots.find(shot => shot.together)!.startMs;
    const soft = frameStory(story, 'soft', gym), softTwo = soft.shots.filter(shot => shot.together);
    expect(softTwo.map(shot => shot.place)).toEqual([{ kind: 'tile', x: 0, y: -310, width: 1_080 }, { kind: 'tile', x: 0, y: 310, width: 1_080 }]);
    expect(soft.shots.filter(shot => shot.place.kind === 'backdrop' && shot.startMs === at)).toHaveLength(1);
    built(soft, gym);
    const wideOne = frameStory(story, 'plain', gym), sideBySide = wideOne.shots.filter(shot => shot.together);
    expect(wideOne.wide).toBe(true);
    expect(sideBySide.map(shot => shot.place)).toEqual([{ kind: 'tile', x: -480, y: 0, width: 960 }, { kind: 'tile', x: 480, y: 0, width: 960 }]);
    expect(built(wideOne, gym).timeline.output).toEqual({ width: 1_920, height: 1_080 });
    const stack = frameStory(clean(gym, { stacked: true }), 'stack', gym), rows = stack.shots.filter(shot => shot.together);
    expect(rows).toHaveLength(2);
    expect(rows.every(shot => shot.place.kind === 'row' && shot.place.rows === 3)).toBe(true);
    expect(new Set(rows.map(shot => shot.place.kind === 'row' && shot.place.row)).size).toBe(2);
    expect(rows[0]!.startMs).toBe(rows[1]!.startMs);
    // Every row has a picture from the first moment to the last.
    for (const row of [1, 2, 3]) expect(covered(stack, stack.shots.filter(shot => shot.place.kind === 'row' && shot.place.row === row))).toBe(true);
    built(stack, gym);
  });

  it('cuts the same clips in six ways', () => {
    const speed = (shot: Storyboard['shots'][number]): number => (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs), length = (shot: Storyboard['shots'][number]): number => shot.endMs - shot.startMs;
    const way = (style: ReelStyle, more: Parameters<typeof planReelTemplate>[2] = {}): Storyboard => clean(gym, { seconds: 45, bpm: 120, style, ...more });
    // Every one of them can be made, in every picture, and says which way it was cut.
    for (const { id, label } of REEL_STYLES) for (const framing of ['soft', 'plain', 'stack'] as const) {
      const story = way(id, { stacked: framing === 'stack' });
      expect(story.warnings.some(note => note.startsWith(`Cut the "${label}" way.`)), id).toBe(id !== 'calm');
      built(frameStory(story, framing, gym), gym, true);
    }
    // Two threads: the two halves of the day in turn, shorter and shorter, the two at once kept for the end, the colours as filmed and no fade.
    const threads = way('converging'), solo = threads.shots.filter(shot => !shot.together).slice(1, -1), half = (shot: Storyboard['shots'][number]): number => Number(shot.assetId.slice(5)) < gym.length / 2 ? 0 : 1;
    expect(solo.slice(0, 4).map(half)).toEqual([0, 1, 0, 1]);
    expect(length(solo.at(-1)!)).toBeLessThan(length(solo[0]!));
    expect(threads.shots.filter(shot => shot.together).every(shot => shot.startMs >= solo.at(-1)!.endMs)).toBe(true);
    expect(threads).toMatchObject({ look: 'original' });
    expect(threads.fadeMs).toBeUndefined();
    // Restless: short shots that go closer, one long take, and one moment at half speed.
    // Slow motion needs pictures to spare: clips at 50 a second have them.
    const smooth = gym.map(item => ({ ...item, frameRate: 50 }));
    const restless = clean(smooth, { seconds: 45, bpm: 120, style: 'kinetic' }), calm = way('calm');
    // At 25 a second half speed would stutter, so nothing is slowed and the reel says why.
    const filmed = clean(gym.map(item => ({ ...item, frameRate: 25 })), { seconds: 45, bpm: 120, style: 'kinetic' });
    expect(filmed.shots.some(shot => speed(shot) < 0.9)).toBe(false);
    expect(filmed.warnings).toContain('Nothing is slowed down: your clips have 25 pictures a second, and at half speed they would stutter. Film at 50 or more for slow motion.');
    expect(restless.warnings.some(note => note.startsWith('Nothing is slowed down'))).toBe(false);
    expect(way('kinetic').warnings.some(note => note.startsWith('Nothing is slowed down: how many pictures a second your clips have is not known'))).toBe(true);
    expect(restless.shots.length).toBeGreaterThan(calm.shots.length);
    expect(restless.shots.some(shot => shot.zoom === 1.35)).toBe(true);
    expect(restless.shots.filter(shot => Math.abs(speed(shot) - 0.5) < 0.02)).toHaveLength(1);
    expect(Math.max(...restless.shots.filter(shot => !shot.together).slice(1, -1).map(length))).toBeGreaterThanOrEqual(3 * Math.min(...restless.shots.map(length)));
    // Faces: a shot moves closer slowly or is shown whole and then closer, light moments too, in a softer look.
    const faces = way('faces');
    expect(faces.shots.some(shot => shot.hit === 'push' && shot.zoom === 1)).toBe(true);
    expect(faces).toMatchObject({ look: 'soft' });
    expect(faces.shots.some(shot => shot.zoom === 1.3)).toBe(true);
    // Chapters: a glimpse of the last clip first, black between the parts, a hard cut at the end.
    const chapters = way('chapters'), inOrder = [...chapters.shots].sort((left, right) => left.startMs - right.startMs);
    expect(inOrder[0]).toMatchObject({ assetId: 'clip-5', reason: 'A glimpse of the ending' });
    expect(inOrder.some((shot, index) => index > 0 && shot.startMs > Math.max(...inOrder.slice(0, index).map(other => other.endMs)))).toBe(true);
    expect(chapters.fadeMs).toBeUndefined();
    expect(way('chapters', { stacked: true }).shots.every((shot, _, all) => shot.startMs === 0 || all.some(other => other.endMs === shot.startMs))).toBe(true);
    // Composed: the colours as filmed, a closer look at the same moment, a long last picture and a longer fade.
    const composed = way('composed');
    expect(composed).toMatchObject({ look: 'original' });
    expect(composed.shots.some(shot => shot.zoom === 1.5)).toBe(true);
    expect(composed.fadeMs).toBeGreaterThan(calm.fadeMs!);
    expect(length(composed.shots.at(-1)!)).toBeGreaterThanOrEqual(length(calm.shots.at(-1)!));
    // A look the user chose stays, and the wide picture goes closer where the style does.
    expect(way('composed', { look: 'vivid' })).toMatchObject({ look: 'vivid' });
    const wideOne = frameStory(composed, 'plain', gym);
    expect(wideOne.wide).toBe(true);
    expect(built(wideOne, gym).operations.some(operation => operation.action === 'clip.punch' && operation.zoom === 1.5)).toBe(true);
  });

  it('moves every cut onto a beat the song really has, without changing the speed of a clip', () => {
    const story = clean(gym, { seconds: 30, bpm: 120 }), beat = 500;
    // A band that speeds up: beats 530 ms apart at first and 470 at the end, 500 on average.
    const beats: number[] = [];
    for (let index = 0, at = 1_000; index < 300; index += 1, at += 530 - 60 * index / 299) beats.push(Math.round(at));
    const anchor = { atMs: story.dropMs, songMs: beats[150]! }, moved = onSongBeats(story, beats, anchor)!;
    expect(moved).not.toBeNull();
    // The cut that carried the lift is on its beat, and so is every other cut that was on a beat of the plan.
    expect(moved.startMs + moved.story.dropMs).toBe(beats[150]);
    const offBeat = (shot: Storyboard['shots'][number]): number => Math.min(...beats.map(at => Math.abs(at - moved.startMs - shot.startMs)));
    const whole = moved.story.shots.filter((_, index) => story.shots[index]!.startMs % beat === 0);
    expect(whole.length).toBeGreaterThan(5);
    expect(Math.max(...whole.map(offBeat))).toBeLessThanOrEqual(1);
    // Planned at the average, the same cuts were well away from them.
    expect(Math.max(...story.shots.filter(shot => shot.startMs % beat === 0).map(shot => Math.min(...beats.map(at => Math.abs(at - (beats[150]! - story.dropMs) - shot.startMs)))))).toBeGreaterThan(60);
    // Nothing overlaps or opens up, two at once still start and end together, and no clip runs faster or slower.
    const speedOf = (shot: Storyboard['shots'][number]): number => (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs);
    for (const [index, shot] of moved.story.shots.entries()) {
      const was = story.shots[index]!;
      expect(Math.abs(speedOf(shot) - speedOf(was))).toBeLessThan(0.01);
      expect(shot.sourceStartMs).toBeGreaterThanOrEqual(0);
      for (const other of story.shots.filter(item => item.startMs === was.endMs)) expect(moved.story.shots[story.shots.indexOf(other)]!.startMs).toBe(shot.endMs);
      if (shot.speaks) expect(shot.speaks.toMs).toBeLessThanOrEqual(shot.endMs - shot.startMs);
    }
    expect(moved.story.durationMs).toBe(Math.max(...moved.story.shots.map(shot => shot.endMs)));
    built(frameStory(moved.story, 'stack', gym), gym, true);
    built(frameStory(onSongBeats(clean(gym, { seconds: 30, bpm: 120, stacked: true }), beats, anchor)!.story, 'stack', gym), gym, true);
    // A reel cut at double the tempo of a slow song lands on its beats and between them.
    const slowSong = beats.map(at => at * 2);
    expect(onSongBeats(story, slowSong, { atMs: story.dropMs, songMs: slowSong[75]! })).not.toBeNull();
    // Beats at another tempo, too few of them, or a start before the song: the reel stays as planned.
    expect(onSongBeats(story, beats.map(at => Math.round(at * 1.4)), anchor)).toBeNull();
    expect(onSongBeats(story, beats.slice(0, 5), anchor)).toBeNull();
    expect(onSongBeats(story, beats, { atMs: story.durationMs, songMs: beats[2]! })).toBeNull();
  });

  it('mixes the clips\' own sound with the music as it was chosen', () => {
    const shout = (at: number): number[] => Array.from({ length: 300 }, (_, index) => index === at || index === at + 1 ? -28 : index === 220 ? -33.5 : -40 + index % 3);
    const moving = Array.from({ length: 360 }, (_, index) => index / 12 >= 12 ? 0.4 : 0.05);
    const loud = gym.map((item, index) => ({ ...item, soundRange: 4, voice: index === 1 ? shout(64) : shout(-10), motion: { ...item.motion!, movement: moving } })), story = clean(loud, { seconds: 30, bpm: 120 });
    // Nothing chosen: as the format made it.
    expect(mixClipSound(story, loud, undefined)).toBe(story);
    // Not heard: only the music, and it says so.
    const off = mixClipSound(story, loud, 'off');
    expect(off.shots.every(shot => shot.heard === 0 && !shot.speaks)).toBe(true);
    expect(off.warnings).toContain('Your clips are not heard. Only the music is.');
    expect(off.warnings.some(note => note.startsWith('Your clips\' own sound is heard at'))).toBe(false);
    // Follows the action: every clip under the music, lower where little moves, and more of what stands out, each by as much as it does.
    const follow = mixClipSound(story, loud, 'follow'), front = follow.shots.filter(shot => shot.place.kind !== 'backdrop');
    expect(front.every(shot => shot.heard >= 0.05 && shot.heard <= 0.3)).toBe(true);
    expect(new Set(front.map(shot => shot.heard)).size).toBeGreaterThan(1);
    const still = front.filter(shot => shot.sourceEndMs <= 12_000 && !shot.together), lively = front.filter(shot => shot.sourceStartMs >= 12_000 && !shot.together);
    expect(Math.max(...still.map(shot => shot.heard))).toBeLessThan(Math.min(...lively.map(shot => shot.heard)));
    expect(follow.shots.filter(shot => shot.speaks).length).toBeGreaterThan(story.shots.filter(shot => shot.speaks).length);
    expect(follow.shots.some(shot => shot.speaks?.level !== undefined && shot.speaks.level < 1)).toBe(true);
    expect(follow.warnings.some(note => note.startsWith('Your clips are heard under the music all the way'))).toBe(true);
    // The music steps back by as much as a clip comes up.
    const music = built(follow, loud, true).timeline.tracks.flatMap(track => track.clips).find(item => item.assetId === 'song')!, levels = music.keyframes!.filter(frame => frame.property === 'volume').map(frame => frame.value);
    expect(Math.min(...levels)).toBe(0.3);
    expect(levels.some(value => value > 0.3 && value < 1)).toBe(true);
    // Another format, which brings nothing up by itself, gets its stand-out moments when asked.
    const plain = { ...story, shots: story.shots.map(({ speaks: _speaks, ...shot }) => shot) };
    expect(mixClipSound(plain, loud, 'moments').shots.filter(shot => shot.speaks)).toHaveLength(story.shots.filter(shot => shot.speaks).length);
  });

  it('comes out about as long as asked, with what is heard and the light moments counted in', () => {
    // A shout in two clips and a laugh in two more: each adds a moment that the length has to make room for.
    const shout = (at: number): number[] => Array.from({ length: 300 }, (_, index) => index === at || index === at + 1 ? -28 : -40 + index % 3);
    const full = gym.map((item, index) => ({ ...item, soundRange: 4, voice: index === 1 ? shout(250) : index === 3 ? shout(180) : shout(-10), looks: item.looks!.map((look, order) => order === 2 && (index === 2 || index === 4) ? { ...look, reaction: true as const } : look) }));
    for (const bpm of [94.5, 120.5, 128]) for (const seconds of [15, 30, 45]) for (const stacked of [false, true]) {
      const story = clean(full, { seconds, bpm, stacked });
      expect(Math.abs(story.durationMs - seconds * 1_000), `${seconds} s at ${bpm}${stacked ? ', three below each other' : ''}: ${story.durationMs}`).toBeLessThanOrEqual(4_500);
    }
  });

  it('passes over a moment in which nobody moves for one in which something happens', () => {
    // The machine clip: nothing moves for its first ten seconds, while somebody gets ready. Its best picture is in there, at six seconds.
    const moving = (from: number): number[] => Array.from({ length: 360 }, (_, index) => index / 12 >= from ? 0.3 + index % 5 * 0.02 : 0.02);
    const waits = gym.map((item, index) => index === 3 ? { ...item, motion: { ...item.motion!, movement: moving(10) } } : item);
    const shown = (footage: readonly ClipFacts[]) => clean(footage).shots.filter(shot => shot.assetId === 'clip-3');
    expect(shown(gym).some(shot => shot.sourceStartMs < 6_000 && shot.sourceEndMs > 6_000)).toBe(true);
    expect(shown(waits).length).toBeGreaterThan(0);
    for (const shot of shown(waits)) expect(shot.sourceEndMs).toBeGreaterThan(10_500);
    expect(shown(waits)[0]!.reason).toBe('Clip 3, moment 1');
    // Getting ready ends just before the best picture: the shot moves to where it is under way and still shows that picture.
    const starts = gym.map((item, index) => index === 3 ? { ...item, motion: { ...item.motion!, movement: moving(5.5) } } : item), first = shown(starts)[0]!;
    expect(first.reason).toBe('Clip 3, moment 0');
    expect(first.sourceStartMs).toBeLessThanOrEqual(6_000);
    expect(liveliness(starts[3]!, first.sourceStartMs, first.sourceEndMs)).toBeGreaterThanOrEqual(0.7);
    // A video that moves about as much all the way through has no dead part.
    expect(liveliness({ ...gym[3]!, motion: { ...gym[3]!.motion!, movement: Array.from({ length: 360 }, (_, index) => 0.05 + index % 3 * 0.01) } }, 0, 2_000)).toBe(1);
  });

  it('brings up a clip\'s own sound where a voice stands out, and lets the music step back for it', () => {
    // Steady gym noise, and a shout at 6.4 seconds of the second clip.
    const shout = (at: number): number[] => Array.from({ length: 300 }, (_, index) => index === at || index === at + 1 ? -28 : -40 + index % 3);
    const loud = gym.map((item, index) => ({ ...item, soundRange: 4, voice: index === 1 ? shout(64) : shout(-10) }));
    const story = withoutSteadySound(clean(loud), loud), spoken = story.shots.filter(shot => shot.speaks);
    expect(spoken).toHaveLength(1);
    expect(spoken[0]!.assetId).toBe('clip-1');
    // The wall around it stays silent, and the shout is inside the shot with room after it.
    expect(story.shots.every(shot => shot.heard === 0)).toBe(true);
    const { speaks, startMs, endMs, sourceStartMs } = spoken[0]!;
    expect(sourceStartMs + speaks!.fromMs).toBeLessThanOrEqual(6_400);
    expect(sourceStartMs + speaks!.toMs).toBeGreaterThan(6_500);
    expect(speaks!.toMs).toBeLessThanOrEqual(endMs - startMs);
    expect(story.warnings.some(note => note.startsWith('Your clips\' own sound is heard at 0:'))).toBe(true);
    const made = built(story, loud, true), all = made.timeline.tracks.flatMap(track => track.clips), said = all.find(item => item.assetId === 'clip-1' && item.keyframes?.some(frame => frame.property === 'volume'))!;
    expect(Math.max(...said.keyframes!.filter(frame => frame.property === 'volume').map(frame => frame.value))).toBe(1);
    expect(said.keyframes!.filter(frame => frame.property === 'volume')[0]!.value).toBe(0);
    const music = all.find(item => item.assetId === 'song')!;
    expect(Math.min(...music.keyframes!.filter(frame => frame.property === 'volume').map(frame => frame.value))).toBe(0.3);
    // A soft copy behind a picture says nothing, and three below each other keep the moment where it was.
    expect(frameStory(story, 'soft', loud).shots.filter(shot => shot.speaks)).toHaveLength(1);
    const stacked = frameStory(withoutSteadySound(clean(loud, { stacked: true }), loud), 'stack', loud);
    const heardAt = (shot: Storyboard['shots'][number]): readonly [number, number] => { const speed = (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs); return [shot.sourceStartMs + shot.speaks!.fromMs * speed, shot.sourceStartMs + shot.speaks!.toMs * speed]; };
    expect(stacked.shots.filter(item => item.speaks)).toHaveLength(1);
    for (const shot of stacked.shots.filter(item => item.speaks)) { expect(heardAt(shot)[0]).toBeLessThanOrEqual(6_400); expect(heardAt(shot)[1]).toBeGreaterThan(6_500); }
    built(stacked, loud, true);
    // Near the end of a video the longer shot of a row starts earlier in it. What is heard is still the shout.
    const late = gym.map((item, index) => ({ ...item, soundRange: 4, voice: index === 1 ? shout(285) : shout(-10) }));
    const below = frameStory(withoutSteadySound(clean(late, { stacked: true }), late), 'stack', late).shots.filter(item => item.speaks);
    expect(below).toHaveLength(1);
    const before = withoutSteadySound(clean(late, { stacked: true }), late).shots.find(item => item.speaks)!;
    expect(Math.abs(heardAt(below[0]!)[0] - heardAt(before)[0])).toBeLessThan(20);
    expect(below[0]!.sourceStartMs).toBeLessThan(before.sourceStartMs);
    expect(heardAt(below[0]!)[0]).toBeLessThanOrEqual(28_500);
    expect(heardAt(below[0]!)[1]).toBeGreaterThan(28_600);
    // A shout far from every moment that was picked from the pictures becomes a moment of its own.
    const far = withoutSteadySound(clean(gym.map((item, index) => ({ ...item, soundRange: 4, voice: index === 3 ? shout(180) : shout(-10) }))), gym), own = far.shots.filter(shot => shot.speaks);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ assetId: 'clip-3', reason: 'Something is heard over the room here' });
    expect(own[0]!.sourceStartMs).toBeLessThan(18_000);
    expect(own[0]!.sourceStartMs + own[0]!.speaks!.toMs).toBeGreaterThan(18_100);
    // Without a level that stands out nothing is brought up.
    expect(clean(gym.map(item => ({ ...item, voice: shout(-10) }))).shots.some(shot => shot.speaks)).toBe(false);
  });

  it('keeps a laugh as a breather, even when the clip has better pictures', () => {
    const light = gym.map((item, index) => index === 3 ? { ...item, looks: [...item.looks!, { timeMs: 27_000, seen: 'They laugh', interest: 1, reaction: true as const }] } : item);
    const story = clean(light, { seconds: 20 }), easy = story.shots.filter(shot => shot.reason.startsWith('A light moment'));
    expect(easy).toHaveLength(1);
    expect(easy[0]!.assetId).toBe('clip-3');
    // It is a short one, and the clip it comes from is not dropped for being dull.
    expect(easy[0]!.endMs - easy[0]!.startMs - Math.min(...story.shots.map(shot => shot.endMs - shot.startMs))).toBeLessThanOrEqual(2);
    expect(clean(gym, { seconds: 20 }).shots.some(shot => shot.reason.startsWith('A light moment'))).toBe(false);
  });

  it('makes everybody about as light as the others, and fades out at the end', () => {
    // The fourth clip is dark where the person is, and the first very bright.
    const uneven = gym.map((item, index) => index === 3 ? { ...item, motion: still(2, 50) } : index === 0 ? { ...item, motion: still(0, 215) } : item);
    const story = clean(uneven), lift = (id: string): number | undefined => story.shots.find(shot => shot.assetId === id)!.lift;
    expect(lift('clip-3')).toBeGreaterThanOrEqual(0.03);
    expect(lift('clip-0')).toBeLessThan(0);
    expect(lift('clip-0')).toBeGreaterThanOrEqual(-0.05);
    expect(lift('clip-1') || 0).toBe(0);
    const made = built(story, uneven, true), all = made.timeline.tracks.flatMap(track => track.clips), last = all.filter(item => item.assetId !== 'song').sort((left, right) => right.timelineStartMs - left.timelineStartMs)[0]!;
    expect(all.find(item => item.assetId === 'clip-3')!.effects.brightness).toBeGreaterThan(0);
    expect(all.find(item => item.assetId === 'clip-0')!.effects.brightness).toBeLessThan(0);
    // The picture and the sound of the last shot fade, and so does the song.
    expect(story.fadeMs).toBeGreaterThan(300);
    expect(last.effects.fadeOutMs).toBe(story.fadeMs);
    expect(all.find(item => item.assetId === 'song')!.effects.fadeOutMs).toBe(story.fadeMs);
    expect(all.filter(item => item.effects.fadeOutMs).length).toBe(2);
  });

  it('is calm before the song lifts and quick after it', () => {
    const story = clean(gym), shots = story.shots.filter(shot => !shot.together).sort((left, right) => left.startMs - right.startMs), plain = Math.min(...shots.map(shot => shot.endMs - shot.startMs));
    const after = shots.filter(shot => shot.startMs >= story.dropMs).slice(0, -1);
    for (const shot of after) expect(shot.endMs - shot.startMs - plain).toBeLessThanOrEqual(2);
    expect(shots.filter(shot => shot.endMs <= story.dropMs).some(shot => shot.endMs - shot.startMs > plain * 1.3)).toBe(true);
    // The lift is somewhere in the middle, not on the first cut.
    expect(story.dropMs).toBeGreaterThan(story.durationMs * 0.25);
    expect(story.dropMs).toBeLessThan(story.durationMs * 0.8);
  });
});
