import { describe, expect, it } from 'vitest';
import { beatWav, renderBeat, BEAT_RATE } from '../src/features/reels/shared/beatSynth';
import { compileStoryboard, fitReelText, roughTextWidth } from '../src/features/reels/shared/reelStoryboard';
import { evenLines, bestReps, crowdTiles, lineUpLifters, numberSpot, repInARow, planReelTemplate, reelTemplate, settle, REEL_SOUNDS, REEL_TEMPLATES, type ClipFacts, type Storyboard, type TemplateChoices } from '../src/features/reels/shared/reelTemplates';
import { parseReelTemplateStart } from '../src/features/reels/shared/reelTemplateTypes';
import { atRest, findRepMotion, fromOtherEnd, REP_PROFILE, type Rep, type RepMotion } from '../src/shared/repMotion';
import { createInitialTimeline, timelineDurationMs } from '../src/shared/timelineLogic';
import type { MediaAsset } from '../src/shared/timelineTypes';

/** A bright block that goes up and down in front of a still background, once every `cycle` seconds. */
function lifting(seconds: number, cycle: number, from = 0, to = seconds, height = 14): Uint8Array {
  const { width, height: tall, rate } = REP_PROFILE, frames = new Uint8Array(seconds * rate * width * tall);
  for (let frame = 0; frame < seconds * rate; frame += 1) {
    const time = frame / rate, moving = time >= from && time <= to, y = Math.round(28 - (moving ? (1 - Math.cos((time - from) / cycle * Math.PI * 2)) / 2 * height : 0));
    for (let row = 0; row < tall; row += 1) for (let column = 0; column < width; column += 1) {
      frames[(frame * tall + row) * width + column] = row >= y && row < y + 8 && column >= 16 && column < 30 ? 220 : 40 + (row * 7 + column * 3) % 30;
    }
  }
  return frames;
}
const reps = (count: number, startMs = 1_000, length = 2_400): Rep[] => Array.from({ length: count }, (_, index) => ({ startMs: startMs + index * length, turnMs: startMs + index * length + length / 2, endMs: startMs + (index + 1) * length, swing: 0.9 }));
const motion = (list: readonly Rep[], direction = 1): RepMotion => ({ reps: list, movement: [], rate: 12, focus: { x: 0.5, y: 0.4, width: 0.4, height: 0.4 }, swing: Array.from({ length: 144 }, (_, index) => direction * (index < 72 ? 1 : -1)), scene: Array.from({ length: 144 }, (_, index) => index % 7) });
const lifter = (index: number, more: Partial<ClipFacts> = {}): ClipFacts => ({ assetId: `clip-${index}`, name: `clip ${index}`, durationMs: 40_000, width: 1_440, height: 1_920, motion: motion(reps(8)), ...more });
const people = (count: number): ClipFacts[] => Array.from({ length: count }, (_, index) => lifter(index));
const looked = (index: number): ClipFacts => ({ assetId: `clip-${index}`, name: `clip ${index}`, durationMs: 20_000, width: 1_920, height: 1_080, looks: [3, 9, 14].map((second, order) => ({ timeMs: second * 1_000, seen: `Moment ${order}`, interest: (index * 3 + order * 5) % 10 })) });
const asset = (clip: ClipFacts): MediaAsset => ({ id: clip.assetId, displayName: clip.name, projectRelativePath: `assets/${clip.assetId}/original.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 10, metadata: { durationMs: clip.durationMs, width: clip.width, height: clip.height }, createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z' });
function story(id: string, clips: readonly ClipFacts[], choices: TemplateChoices = {}): Storyboard {
  const result = planReelTemplate(id, clips, choices);
  if (!result.success) throw new Error(result.error);
  return result.story;
}
const footage = (id: string): ClipFacts[] => REEL_TEMPLATES.find(item => item.id === id)!.finds === 'moments' ? Array.from({ length: 5 }, (_, index) => looked(index)) : people(id === 'count-the-reps' ? 1 : 5).map((clip, index) => id === 'which-one-are-you' ? { ...clip, style: `Laughs at rep ${index + 1}`, face: { timeMs: 9_000 + index * 700, lively: index * 2 } } : clip);

describe('finding repetitions', () => {
  it('finds each rep of a lift and leaves the standing around alone', () => {
    const found = findRepMotion(lifting(40, 2.5, 10, 30));
    expect(found.reps.length).toBeGreaterThanOrEqual(6);
    expect(found.reps.length).toBeLessThanOrEqual(9);
    for (const rep of found.reps) {
      expect(rep.startMs).toBeGreaterThan(8_000);
      expect(rep.endMs).toBeLessThan(32_000);
      expect(Math.abs(rep.endMs - rep.startMs - 2_500)).toBeLessThan(600);
      expect(rep.turnMs).toBeGreaterThan(rep.startMs);
    }
    expect(found.reps.every(rep => rep.usual! > 0.7)).toBe(true);
    expect(found.focus!.x).toBeGreaterThan(0.3);
    expect(found.focus!.x).toBeLessThan(0.65);
  });
  it('finds none in a picture that does not move', () => { expect(findRepMotion(lifting(20, 2.5, 90, 91)).reps).toEqual([]); });
  it('reads the same reps from the other end, without joining two sets', () => {
    const list = [...reps(2), ...reps(2, 20_000)], other = fromOtherEnd(list);
    expect(other.map(rep => [rep.startMs, rep.turnMs])).toEqual([[2_200, 3_400], [21_200, 22_400]]);
  });
  it('does not show the first rep after a pause when a better one follows', () => {
    const list = [...reps(1, 1_000), ...reps(3, 12_000)];
    expect(bestReps(list)[0]!.startMs).toBe(14_400);
  });
});

it('fits any tempo, because a real song is never exactly 120', () => {
  const clips = people(5), refused: string[] = [];
  for (const id of ['who-did-it-best', 'rep-relay', 'count-the-reps']) for (let bpm = 86; bpm < 170; bpm += 1.37) {
    const made = compileStoryboard(story(id, clips, { bpm }), 'plan-1234', createInitialTimeline(), clips.map(asset), null);
    if (!made.success) refused.push(`${id} at ${bpm}: ${made.error}`);
  }
  expect(refused).toEqual([]);
}, 30_000);

describe('counting', () => {
  it('stops at the last real rep, not at letting go of the bar', () => {
    const set = reps(8).map((rep, index) => ({ ...rep, usual: index === 7 ? 0.2 : 0.95 })), plan = story('count-the-reps', [lifter(0, { motion: motion(set) })]);
    expect(plan.texts.filter(text => text.role === 'count').map(text => text.text)).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(Math.max(...plan.shots.map(shot => shot.sourceEndMs))).toBeLessThanOrEqual(set[6]!.endMs + 100);
  });
  it('ignores the likeness where no two reps look alike', () => {
    const set = reps(6).map((rep, index) => ({ ...rep, usual: index === 2 ? 0.5 : 0.1 }));
    expect(story('count-the-reps', [lifter(0, { motion: motion(set) })]).texts.filter(text => text.role === 'count')).toHaveLength(6);
  });
});

describe('which end is the top', () => {
  it('turns round a clip that moves the other way when nobody looked', () => {
    const clips = [lifter(0), lifter(1, { motion: motion(reps(8), -1) }), lifter(2)];
    expect(lineUpLifters(clips).map(({ reps: list }) => list[0]!.startMs)).toEqual([1_000, 2_200, 1_000]);
  });
  it('believes a look at the picture over how alike two clips move', () => {
    const odd = motion(reps(8));
    const clips = [lifter(0, { peak: 'turn' }), lifter(1, { peak: 'start', motion: odd })];
    expect(lineUpLifters(clips).map(({ reps: list }) => list[0]!.startMs)).toEqual([1_000, 2_200]);
  });
});

describe.each(REEL_TEMPLATES.map(template => template.id))('%s', id => {
  it('covers its whole length with shots that fit their clips', () => {
    const clips = footage(id), plan = story(id, clips), base = plan.shots.filter(shot => shot.layer === 0).sort((left, right) => left.startMs - right.startMs);
    let at = 0;
    for (const shot of base) { expect(shot.startMs).toBe(at); at = shot.endMs; }
    expect(at).toBe(plan.durationMs);
    expect(plan.durationMs).toBeGreaterThanOrEqual(5_000);
    expect(plan.durationMs).toBeLessThan(35_000);
    for (const shot of plan.shots) {
      expect(shot.sourceStartMs).toBeGreaterThanOrEqual(0);
      expect(shot.sourceEndMs).toBeLessThanOrEqual(clips.find(clip => clip.assetId === shot.assetId)!.durationMs);
      const speed = (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs);
      expect(speed).toBeGreaterThan(0.2);
      expect(speed).toBeLessThan(2.7);
    }
  });
  it('cuts on the beat and says something in the first frame', () => {
    const plan = story(id, footage(id)), beat = 60_000 / plan.bpm;
    expect(Math.abs(plan.dropMs / beat - Math.round(plan.dropMs / beat))).toBeLessThan(0.01);
    // A format without words has none anywhere.
    if (reelTemplate(id)!.wordless) expect(plan.texts).toEqual([]);
    else expect(plan.texts.some(text => text.role === 'hook' && text.startMs === 0)).toBe(true);
  });
  it('becomes ordinary clips and titles, the same every time', () => {
    const clips = footage(id), assets = [...clips.map(asset), { ...asset(clips[0]!), id: 'beat', kind: 'audio' as const, mimeType: 'audio/wav', metadata: { durationMs: 60_000 } }];
    const compile = () => compileStoryboard(story(id, clips), 'abcdef12-0000', createInitialTimeline(), assets, { assetId: 'beat' });
    const made = compile();
    if (!made.success) throw new Error(made.error);
    expect(Math.abs(timelineDurationMs(made.timeline) - story(id, clips).durationMs)).toBeLessThanOrEqual(1);
    expect(compile()).toEqual(made);
  });
  it('uses the words it is given', () => {
    const plan = story(id, footage(id), { hook: 'MY WORDS', ending: 'BYE' });
    if (reelTemplate(id)!.wordless) { expect(plan.texts).toEqual([]); return; }
    expect(plan.texts.find(text => text.role === 'hook')!.text).toBe('MY WORDS');
    expect(plan.texts.some(text => text.text === 'BYE')).toBe(true);
  });
});

describe('who did it best', () => {
  it('shows a person once, and leaves out someone hidden behind others', () => {
    const clips = [lifter(0, { person: 'A' }), lifter(1, { person: 'A' }), lifter(2, { person: 'B' }), lifter(3, { person: 'C' }), lifter(4, { person: 'D', clear: 2 })], plan = story('who-did-it-best', clips);
    expect(new Set(plan.shots.map(shot => shot.assetId)).size).toBe(3);
    expect(plan.shots.some(shot => shot.assetId === 'clip-4')).toBe(false);
    expect(plan.warnings.join()).toContain('left out');
  });
  it('explains itself when too few people are left', () => {
    const result = planReelTemplate('who-did-it-best', [lifter(0, { person: 'A' }), lifter(1, { person: 'A' }), lifter(2, { person: 'B' })]);
    expect(result).toMatchObject({ success: false });
    expect(!result.success && result.error).toContain('Only 2');
  });
  it('holds everyone at the top together, ends low and starts again on the way up', () => {
    const plan = story('who-did-it-best', people(5)), first = plan.shots[0]!, last = plan.shots.filter(shot => shot.assetId === first.assetId && !shot.dim).at(-1)!;
    const reached = people(5)[0]!.motion!.reps, vote = plan.texts.find(text => text.role === 'vote')!, beat = 60_000 / plan.bpm;
    expect(Math.min(...reached.map(rep => Math.abs(last.sourceEndMs - rep.endMs)))).toBeLessThan(500);
    expect(reached.some(rep => first.sourceStartMs > rep.startMs && first.sourceStartMs < rep.turnMs)).toBe(true);
    // Two beats around the hardest point, for everyone at the same time.
    for (let person = 0; person < 5; person += 1) {
      const held = plan.shots.filter(shot => shot.assetId === `clip-${person}` && !shot.dim && shot.startMs >= vote.startMs && Math.abs(shot.startMs - vote.startMs - beat) < 2)[0]!;
      expect(held.endMs - held.startMs).toBeCloseTo(2 * beat, 0);
      expect(people(5)[person]!.motion!.reps.some(rep => held.sourceStartMs < rep.turnMs && held.sourceEndMs > rep.turnMs)).toBe(true);
    }
    expect(last.endMs).toBe(plan.durationMs);
  });
  it('fills the frame for two to six people without covering the closing words with app buttons', () => {
    for (let count = 2; count <= 6; count += 1) for (const shape of [0.5625, 0.75, 1.78]) {
      const { tiles, words } = crowdTiles(count, shape);
      expect(tiles).toHaveLength(count);
      for (const tile of tiles) { expect(tile.x - tile.width / 2).toBeGreaterThanOrEqual(-544); expect(tile.x + tile.width / 2).toBeLessThanOrEqual(544); expect(tile.y - tile.height / 2).toBeGreaterThanOrEqual(-961); }
      expect(words.y + words.height / 2).toBeLessThanOrEqual(660);
    }
  });
});

describe('words on screen', () => {
  it('keeps lines someone broke on purpose, and wraps the rest', () => {
    expect(fitReelText('WHO HAS THE\nBEST FORM?', 132, 64).text).toBe('WHO HAS THE\nBEST FORM?');
    const long = fitReelText('THIS OPENING LINE IS MUCH TOO LONG FOR ONE ROW', 132, 64);
    for (const line of long.text.split('\n')) expect(roughTextWidth(line) * long.sizePx).toBeLessThanOrEqual(860);
  });
});

describe('the backing beat', () => {
  it.each(REEL_SOUNDS.map(sound => sound.id))('%s is loud enough from the start, never clips and is the same every time', sound => {
    const bpm = REEL_SOUNDS.find(item => item.id === sound)!.bpm, plan = { sound, bpm, durationMs: 6_000, dropMs: 4 * 60_000 / bpm, accents: [3_000] }, { left } = renderBeat(plan);
    const level = (from: number, to: number): number => Math.sqrt(left.slice(from * BEAT_RATE, to * BEAT_RATE).reduce((sum, value) => sum + value * value, 0) / ((to - from) * BEAT_RATE));
    expect(left).toHaveLength(6 * BEAT_RATE);
    expect(Math.max(...Array.from({ length: 6 }, (_, second) => left.slice(second * BEAT_RATE, (second + 1) * BEAT_RATE).reduce((most, value) => Math.max(most, Math.abs(value)), 0)))).toBeLessThan(0.95);
    expect(level(0, 1.5)).toBeGreaterThan(0.03);
    expect(level(3, 5)).toBeGreaterThan(level(0, 1.5));
    // A phone speaker plays little below 200 Hz. What is left above it has to carry the beat.
    let low = 0, above = 0, all = 0; const step = 1 - Math.exp(-2 * Math.PI * 200 / BEAT_RATE);
    for (const value of left) { low += (value - low) * step; above += (value - low) ** 2; all += value * value; }
    expect(above / all).toBeGreaterThan(0.25);
    const wav = beatWav(plan);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(beatWav(plan)).toEqual(wav);
  }, 60_000);
});

it('accepts only complete requests from the app window', () => {
  const good = { projectId: 'p', templateId: 'rep-relay', assetIds: ['a'], hook: 'HI', sound: 'none', look: 'iron' };
  expect(parseReelTemplateStart(good)).toEqual(good);
  for (const bad of [{ ...good, templateId: 'x' }, { ...good, assetIds: [] }, { ...good, sound: 'loud' }, { ...good, look: 'x' }, { ...good, hook: 'x'.repeat(81) }, { ...good, extra: 1 }, null]) expect(parseReelTemplateStart(bad)).toBeNull();
});

describe('a day of clips', () => {
  const day = (interests: readonly number[], grey = 120): ClipFacts[] => interests.map((interest, index) => ({ assetId: `d${index}`, name: `d${index}`, durationMs: 9_000, width: 1920, height: 1080,
    motion: { reps: [], movement: [], rate: 12, scene: Array.from({ length: 2304 }, () => grey), focus: null, swing: [] }, looks: [{ timeMs: 4_000, seen: `Sight ${index}`, interest }] }) as unknown as ClipFacts);
  const story = (clips: readonly ClipFacts[]): Storyboard => { const made = planReelTemplate('day-in-seconds', clips); if (!made.success) throw new Error(made.error); return made.story; };

  it('gives lively moments more time, leaves dull ones out and has no gap', () => {
    const made = story(day([5, 9, 2, 6, 5, 8, 5, 6, 5, 5, 1, 7])), length = (id: string): number => { const shot = made.shots.find(item => item.assetId === id)!; return shot.endMs - shot.startMs; };
    expect(made.shots.some(shot => shot.assetId === 'd10' || shot.assetId === 'd2')).toBe(false);
    expect(length('d5')).toBeGreaterThan(length('d4'));
    for (const [index, shot] of made.shots.slice(1).entries()) expect(Math.abs(shot.startMs - made.shots[index]!.endMs)).toBeLessThanOrEqual(2);
    expect(made.shots.at(-1)!.endMs).toBe(made.durationMs);
  });

  it('says the real length in the opening words', () => {
    const made = story(day([5, 9, 4, 6]));
    expect(made.texts[0]!.text).toContain(`${Math.round(made.durationMs / 1000)} SECONDS`);
  });

  it('brightens only dark clips', () => {
    expect(story(day([5, 9, 4, 6], 60)).shots.every(shot => (shot.lift ?? 0) > 0.05 && shot.lift! <= 0.12)).toBe(true);
    expect(story(day([5, 9, 4, 6], 130)).shots.every(shot => shot.lift === undefined)).toBe(true);
  });
});

describe('wait for it', () => {
  const clip = (timeMs: number): ClipFacts => ({ assetId: 'w', name: 'w', durationMs: 20_000, width: 1920, height: 1080, looks: [{ timeMs, seen: 'A shirt is held up', interest: 9 }] });
  it('keeps a wide subject whole in a window with the words above it', () => {
    const planned = planReelTemplate('wait-for-it', [{ ...clip(12_000), looks: [{ timeMs: 12_000, seen: 'A shirt', interest: 9, point: { x: 0.4, y: 0.5 }, span: 0.7 }] }]);
    if (!planned.success) throw new Error(planned.error);
    const made = planned.story;
    expect(made.shots.filter(shot => shot.place.kind === 'tile')).toHaveLength(made.shots.length / 2);
    expect(made.shots.filter(shot => shot.place.kind === 'backdrop').every(shot => shot.heard === 0 && shot.layer === 0)).toBe(true);
    for (const shot of made.shots) if (shot.place.kind === 'tile' && shot.place.width < 1080 * 1.6) {
      // Nothing of the frame's width stays empty, and the subject is inside it.
      expect(Math.abs(shot.place.x)).toBeLessThanOrEqual((shot.place.width - 1080) / 2 + 1);
      expect((0.75 - 0.5) * shot.place.width + shot.place.x).toBeLessThanOrEqual(541);
      expect((0.05 - 0.5) * shot.place.width + shot.place.x).toBeGreaterThanOrEqual(-541);
    }
    expect(made.texts[0]!.y).toBeLessThan(-400);
  });
  it('stops the build-up just before the moment, and shortens it when there is little footage before', () => {
    for (const timeMs of [12_000, 2_400]) {
      const made = planReelTemplate('wait-for-it', [clip(timeMs)], { suggested: 'Worst gift ever?' });
      if (!made.success) throw new Error(made.error);
      const build = made.story.shots.filter(shot => shot.startMs === 0);
      expect(build.every(shot => shot.sourceEndMs <= timeMs - 150)).toBe(true);
      expect(made.story.texts.map(text => text.text)).toEqual(['WORST GIFT EVER?', 'WAIT FOR IT', 'SEND THIS TO\nTHAT FRIEND']);
      expect(made.story.texts[1]!.endMs).toBe(made.story.dropMs);
    }
    expect(planReelTemplate('wait-for-it', [clip(300)]).success).toBe(false);
  });
});

it('prefers a rep nobody walks through', () => {
  const rep = (startMs: number, passing: number): Rep => ({ startMs, turnMs: startMs + 1_000, endMs: startMs + 2_000, swing: 0.9, usual: 1, passing });
  expect(bestReps([rep(0, 0.4), rep(2_000, 1.9), rep(4_000, 0.5), rep(6_000, 1.8), rep(8_000, 0.4)])[0]!.startMs).toBe(4_000);
});

it('puts the numbers where they cover the fewest people', () => {
  // A spotter stands at the bottom left in two of three clips.
  const person = (index: number, spotter: boolean) => ({ clip: { assetId: `n${index}`, name: 'n', durationMs: 9_000, width: 1080, height: 1920, motion: { reps: [], movement: [], rate: 12, focus: null, swing: [],
    scene: Array.from({ length: 2304 }, (_, pixel) => { const x = pixel % 48, y = Math.floor(pixel / 48); return spotter && x < 20 && y > 24 ? 80 + index * 60 : x < 20 && y < 24 ? 40 + index * 20 : 20; }) } }, reps: [], point: { x: 0.5, y: 0.5 } }) as unknown as Parameters<typeof numberSpot>[0][number];
  expect(numberSpot([person(0, false), person(1, true), person(2, true)])).toEqual({ x: 310, y: -430 });
  expect(numberSpot([person(0, false), person(1, false)])).toEqual({ x: -330, y: 440 });
});

it('goes on into the next rep when there is one, and repeats a rep only when there is not', () => {
  const rep = (startMs: number): Rep => ({ startMs, turnMs: startMs + 1_000, endMs: startMs + 2_000, swing: 0.9 });
  const [one, next] = repInARow([rep(0), rep(2_000), rep(4_000), rep(9_000)]);
  expect(next.startMs).toBe(one.endMs);
  const [same, again] = repInARow([rep(0), rep(5_000), rep(10_000)]);
  expect(again).toBe(same);
});

describe('pick one', () => {
  const item = (index: number, interest: number): ClipFacts => ({ assetId: `p${index}`, name: 'p', durationMs: 9_000, width: 1920, height: 1080, looks: [{ timeMs: 5_000, seen: 'A shirt', interest, span: 0.6 }] });
  it('numbers up to six things, shows them together and asks for a choice', () => {
    for (const count of [3, 4, 5, 6, 8]) {
      const made = planReelTemplate('pick-one', Array.from({ length: count }, (_, index) => item(index, index)));
      if (!made.success) throw new Error(made.error);
      const shown = Math.min(6, count), numbers = made.story.texts.filter(text => text.role === 'number');
      const each = Array.from({ length: shown }, (_, index) => String(index + 1)), strips = shown <= 4;
      // Up to four wide pictures stand below each other with their big number beside them. More become a grid.
      expect(numbers.map(text => text.text)).toEqual(strips ? [...each, ...each] : each);
      expect(made.story.texts.filter(text => text.role === 'tile-number')).toHaveLength(strips ? 0 : shown);
      const wall = made.story.shots.flatMap(shot => shot.place.kind === 'tile' && shot.place.width <= 800 ? [shot.place] : []);
      if (strips) {
        // Whole pictures inside the frame, with the question between them and not over them.
        const middle = made.story.texts.find(text => text.role === 'vote')!.y!;
        expect(wall).toHaveLength(shown);
        for (const place of wall) { expect(Math.abs(place.x) + place.width / 2).toBeLessThanOrEqual(540); expect(Math.abs(place.y - middle)).toBeGreaterThanOrEqual(place.width * 9 / 32 + 50); }
      }
      expect(made.story.shots[0]!.assetId).toBe(`p${count - 1}`);
      expect(made.story.texts.find(text => text.role === 'vote')!.text).toContain('COMMENT');
      // The verdict names the most interesting one.
      expect(made.story.texts.at(-1)!.text).toBe(`IT'S ${shown}.\nFIGHT ME.`);
      expect(made.story.durationMs).toBeLessThan(18_000);
      expect(new Set(made.story.shots.map(shot => shot.assetId)).has('p0')).toBe(count <= 6);
    }
    expect(planReelTemplate('pick-one', [item(0, 5), item(1, 5)]).success).toBe(false);
  });
});

it('builds up to where a surprise starts and slows down at its best picture', () => {
  const made = planReelTemplate('wait-for-it', [{ assetId: 'w', name: 'w', durationMs: 30_000, width: 1080, height: 1920, looks: [{ timeMs: 17_000, startsMs: 13_000, seen: 'He falls over laughing', interest: 9 }] }]);
  if (!made.success) throw new Error(made.error);
  const [build, payoff, slow] = made.story.shots;
  expect(build!.sourceEndMs).toBeLessThan(13_000);
  expect(payoff!.sourceStartMs).toBeLessThan(17_000); expect(payoff!.sourceEndMs).toBeGreaterThan(17_000);
  expect(slow!.sourceStartMs).toBeLessThan(17_000); expect(slow!.sourceEndMs).toBeGreaterThan(17_000);
});

it('shows the label of a clip with it, and repeats no clip in the middle of a day', () => {
  const clip = (index: number, interest: number): ClipFacts => ({ assetId: `l${index}`, name: 'l', durationMs: 20_000, width: 1920, height: 1080, looks: [{ timeMs: 12_000, seen: 'x', interest, label: `thing ${index}` }] });
  const wait = story('wait-for-it', [clip(0, 9), clip(1, 5), clip(2, 4)]);
  // The best moment comes last. The others only lead up to it.
  expect([...wait.shots].sort((left, right) => left.startMs - right.startMs).map(shot => shot.assetId).filter((id, index, list) => id !== list[index - 1])).toEqual(['l1', 'l2', 'l0']);
  const day = story('day-in-seconds', Array.from({ length: 6 }, (_, index) => clip(index, index === 2 ? 9 : 5)));
  expect(day.texts.filter(text => text.role === 'label').map(text => text.text)).toEqual(['THING 0', 'THING 1', 'THING 3', 'THING 4', 'THING 5', 'THING 2']);
  expect(day.shots.filter(shot => shot.assetId === 'l2').map(shot => day.shots.indexOf(shot))).toEqual([0, day.shots.length - 1]);
  const pick = story('pick-one', [clip(0, 5), clip(1, 5), clip(2, 5)]);
  expect(pick.texts.filter(text => text.role === 'label')).toHaveLength(3);
});

it('does not swap one arm for the other when arms take turns', () => {
  const rep = (index: number, pose: number): Rep => ({ startMs: index * 2_000, turnMs: index * 2_000 + 1_000, endMs: (index + 1) * 2_000, swing: 0.9, passing: 0.5, poses: [0, pose, 0] });
  const [one, next] = repInARow([1, 2, 1, 2, 1, 2].map((pose, index) => rep(index, pose)));
  expect(next).toBe(one);
  const [first, after] = repInARow([1, 1, 1, 1].map((pose, index) => rep(index, pose)));
  expect(after).not.toBe(first);
  expect(fromOtherEnd([rep(0, 1), rep(1, 2)])[0]!.poses).toEqual([1, 0, 2]);
});

it('reaches the hardest point at the very end, also with slow reps', () => {
  const slow = people(4).map(clip => ({ ...clip, motion: motion(reps(5, 1_000, 6_400)) })), plan = story('rep-relay', slow), tops = slow[0]!.motion.reps.map(rep => rep.turnMs);
  for (const shot of plan.shots.filter(item => item.endMs === plan.durationMs && !item.dim)) expect(Math.min(...tops.map(top => Math.abs(top - shot.sourceEndMs)))).toBeLessThan(5);
});

it('counts the clip with clean reps, not the longer one with someone getting ready', () => {
  const as = (usual: number, passing: number) => (rep: Rep): Rep => ({ ...rep, usual, passing });
  const plan = story('count-the-reps', [lifter(0, { motion: motion(reps(12).map(as(0.1, 1.8))) }), lifter(1, { motion: motion(reps(6).map(as(1, 0.5))) }), lifter(2, { motion: motion(reps(7).map(as(0.6, 1.2))) })]);
  expect(new Set(plan.shots.map(shot => shot.assetId))).toEqual(new Set(['clip-1']));
});

it('stays with a moment instead of following the camera away from it', () => {
  // The camera turns away half a second after the moment at five seconds.
  const movement = Array.from({ length: 240 }, (_, frame) => frame > 66 && frame < 90 ? 1 : 0.05), clip: ClipFacts = { ...looked(0), motion: { ...motion([]), movement } }, look = { timeMs: 5_000, seen: 'A shirt', interest: 8 };
  const part = settle(clip, look, 1_400);
  expect(part.toMs).toBeLessThanOrEqual(5_600);
  expect(part.fromMs).toBeLessThan(5_000);
  expect(part.toMs).toBeGreaterThan(5_000);
  expect(settle(looked(0), look, 1_000)).toEqual({ fromMs: 4_550, toMs: 5_550 });
  // The shirt is lifted into view during the second before the moment, then held up with a little sway.
  const raised = Array.from({ length: 240 }, (_, frame) => frame > 46 && frame < 58 ? 0.6 : frame >= 60 ? 0.12 : 0.01);
  expect(settle({ ...clip, motion: { ...motion([]), movement: raised } }, look, 1_400).fromMs).toBeGreaterThan(4_600);
});

it('stops right before a blur when the chosen moment lies on its edge', () => {
  const values = Array.from({ length: 60 }, (_, index) => index < 29 ? 0.9 : 0.2), look = { timeMs: 10_000, seen: '', interest: 0, sharp: { fromMs: 7_500, values } };
  expect(settle({ ...people(1)[0]!, motion: { ...motion(reps(8)), movement: new Array<number>(480).fill(0.1) } }, look, 900, 0.15, 4).toMs).toBeLessThanOrEqual(9_950);
});

it('ends the opening words before the first number, and loops on a strong beat', () => {
  for (const count of [4, 5, 6, 7, 12]) {
    const plan = story('count-the-reps', [lifter(0, { motion: motion(reps(count)) })]), beats = plan.durationMs / 60_000 * plan.bpm;
    expect(plan.texts.find(text => text.role === 'hook')!.endMs).toBeLessThanOrEqual(plan.texts.find(text => text.role === 'count')!.startMs);
    // The drums repeat every two beats.
    expect(Math.abs(beats / 2 - Math.round(beats / 2))).toBeLessThan(0.01);
  }
});

it('shows every number when the rep is at its hardest point, the last one too', () => {
  const plan = story('count-the-reps', [lifter(0)]), counts = plan.texts.filter(text => text.role === 'count'), tops = reps(8).map(rep => rep.turnMs);
  for (const [index, count] of counts.entries()) {
    const shot = plan.shots.find(item => item.startMs <= count.startMs && item.endMs > count.startMs)!, source = shot.sourceStartMs + (count.startMs - shot.startMs) / (shot.endMs - shot.startMs) * (shot.sourceEndMs - shot.sourceStartMs);
    expect(Math.abs(source - tops[index]!)).toBeLessThan(120);
  }
  expect(plan.texts.find(text => text.role === 'ending')!.text).toBe('BEAT 8?');
  // The answer to the opening question stays until the end.
  expect(counts.at(-1)!.endMs).toBeCloseTo(plan.durationMs, 0);
});

it('shows every rep whole and never sped up, so nobody doubts the count', () => {
  const long = reps(6, 0, 2_600), plan = story('count-the-reps', [lifter(0, { durationMs: 40_000, motion: motion(long) })]);
  for (const shot of plan.shots) expect((shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs)).toBeLessThanOrEqual(1.91);
  const takes = [...plan.shots].sort((left, right) => left.startMs - right.startMs);
  // Only the slowed-down last rep skips some of its rest.
  for (const [index, take] of takes.entries()) if (index && take.startMs < plan.dropMs - 3_000) expect(take.sourceStartMs).toBeCloseTo(takes[index - 1]!.sourceEndMs, 0);
});

it('turns a clip that was filmed through a mirror around and leaves the others alone', () => {
  const clips = people(3).map((clip, index) => ({ ...clip, ...(index === 1 ? { mirrored: true } : {}) })), plan = story('who-did-it-best', clips), compiled = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null);
  if (!compiled.success) throw new Error(compiled.error);
  const shown = compiled.timeline.tracks.flatMap(track => track.kind === 'video' ? track.clips : []);
  expect(new Set(shown.filter(clip => clip.effects.mirrored).map(clip => clip.assetId))).toEqual(new Set(['clip-1']));
  expect(shown.filter(clip => clip.assetId === 'clip-1').every(clip => clip.effects.mirrored)).toBe(true);
});

it('evens out the light of clips that flicker and leaves the others alone', () => {
  const clips = people(3).map((clip, index) => ({ ...clip, flicker: index === 1 ? 1.4 : 0.2 })), plan = story('who-did-it-best', clips);
  expect(new Set(plan.shots.filter(shot => shot.flickers).map(shot => shot.assetId))).toEqual(new Set(['clip-1']));
  const compiled = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null);
  if (!compiled.success) throw new Error(compiled.error);
  expect(compiled.operations.filter(item => item.action === 'clip.effects' && (item.effects as { deflicker?: number }).deflicker === 0.5)).toHaveLength(plan.shots.filter(shot => shot.flickers).length);
});

it('offers the same thing only once while enough others are left', () => {
  const thing = (index: number, name: string, interest: number): ClipFacts => ({ ...looked(index), looks: [{ timeMs: 5_000, seen: name, interest, thing: name }] });
  const used = (clips: readonly ClipFacts[]) => [...new Set(story('pick-one', clips).shots.filter((shot, _, all) => shot.startMs < all.at(-1)!.startMs).map(shot => shot.assetId))].sort();
  const twice = [thing(0, 'White shirt', 5), thing(1, 'Cement shirt', 4), thing(2, 'Red shirt', 5), thing(3, 'cement shirt', 8)];
  expect(used(twice)).toEqual(['clip-0', 'clip-2', 'clip-3']);
  // The ending shows the winner in its other clip, which is new to the viewer.
  expect(story('pick-one', twice).shots.at(-1)!.assetId).toBe('clip-1');
  expect(used([thing(0, 'White shirt', 5), thing(1, 'Cement shirt', 4), thing(2, 'Cement shirt', 8)])).toEqual(['clip-0', 'clip-1', 'clip-2']);
});

it('says how each person trains beside their number, clear of what the app covers', () => {
  const clips = people(4).map((clip, index) => ({ ...clip, style: `Style ${index + 1}` })), plan = story('rep-relay', clips), labels = plan.texts.filter(text => text.role === 'label'), names = plan.texts.filter(text => text.role === 'tile-name');
  expect(names.map(text => text.text)).toEqual(['STYLE 1', 'STYLE 2', 'STYLE 3', 'STYLE 4']);
  const question = plan.texts.find(text => text.role === 'hook')!;
  expect(question.y! + question.height! / 2).toBeLessThanOrEqual(labels[0]!.y! - labels[0]!.height! / 2);
  for (const name of names) { expect(name.x! + name.width! / 2).toBeLessThanOrEqual(420); expect(name.width!).toBeGreaterThan(200); }
  // The question leaves with the first person. From then on the label is the largest thing to read.
  expect(labels.map(label => label.text)).toEqual(['1: STYLE 1']);
  const large = plan.texts.filter(text => text.role === 'name');
  expect(large.map(label => label.text)).toEqual(['STYLE 2', 'STYLE 3', 'STYLE 4']);
  for (const label of large) { expect(label.startMs).toBeGreaterThanOrEqual(question.endMs - 1); expect(label.y! + label.height! / 2).toBeLessThanOrEqual(640); }
  const own = planReelTemplate('rep-relay', clips, { hook: 'Four friends and one very old bar' });
  if (!own.success) throw new Error(own.error);
  expect(own.story.texts.filter(text => text.role === 'label').map(text => text.text)).toEqual(['1: STYLE 1', '2: STYLE 2']);
  for (const label of labels) expect(label.y! + label.height! / 2).toBeLessThanOrEqual(640);
});

it('names everyone where their face says most, and opens and ends on the liveliest one', () => {
  const clips = people(4).map((clip, index) => ({ ...clip, style: `Laughs ${index + 1}`, face: { timeMs: 6_000 + index * 2_000, lively: [3, 9, 5, 2][index]! } })), plan = story('which-one-are-you', clips), order = [3, 0, 2, 1];
  expect(plan.shots[0]!.assetId).toBe('clip-1');
  expect(plan.shots.at(-1)!.assetId).toBe('clip-1');
  expect(plan.texts.at(-1)!.text).toBe('TAG YOUR\nNUMBER 4');
  // Whole bars, so the beat repeats cleanly.
  const bars = plan.durationMs / (240_000 / plan.bpm);
  expect(bars).toBeCloseTo(Math.round(bars), 2);
  for (const [index, name] of plan.texts.filter(text => text.role === 'name').slice(0, 4).entries()) {
    const face = clips[order[index]!]!.face.timeMs, shown = plan.shots.filter(shot => shot.layer === 0 && shot.startMs >= name.startMs && shot.endMs <= name.endMs);
    expect(shown.some(shot => shot.assetId === clips[order[index]!]!.assetId && shot.sourceStartMs <= face && shot.sourceEndMs >= face)).toBe(true);
  }
  expect(planReelTemplate('which-one-are-you', people(4))).toMatchObject({ success: false, error: expect.stringContaining('model that can see faces') });
});

it('keeps a shot out of the part where the focus hunts', () => {
  const look = { timeMs: 5_000, seen: 'A shirt', interest: 8, sharp: { fromMs: 2_500, values: Array.from({ length: 60 }, (_, index) => index < 30 ? 0.3 : 1) } }, clip: ClipFacts = { ...looked(0), motion: { ...motion([]), movement: Array<number>(240).fill(0.01) } };
  expect(settle(clip, look, 1_400).fromMs).toBeGreaterThan(4_800);
});

it('finds the real top of a rep that turns into a struggle', () => {
  // Five easy reps, then one that stalls near the top, sinks a little and is finished two seconds later.
  const { width, height: tall, rate } = REP_PROFILE, lift: number[] = [];
  for (let rep = 0; rep < 5; rep += 1) for (let frame = 0; frame < 30; frame += 1) lift.push((1 - Math.cos(frame / 30 * Math.PI * 2)) / 2);
  const path: readonly (readonly [number, number])[] = [[0, 0], [16, 0.98], [24, 0.86], [36, 0.97], [54, 0]];
  for (let frame = 0; frame < 54; frame += 1) { const next = path.findIndex(([at]) => at > frame), [from, low] = path[next - 1]!, [to, high] = path[next]!; lift.push(low + (high - low) * (1 - Math.cos((frame - from) / (to - from) * Math.PI)) / 2); }
  for (let frame = 0; frame < 24; frame += 1) lift.push(0);
  const frames = new Uint8Array(lift.length * width * tall);
  for (const [frame, up] of lift.entries()) for (let row = 0; row < tall; row += 1) for (let column = 0; column < width; column += 1) { const top = 30 - up * 16, share = Math.max(0, Math.min(1, row + 1 - top)) * Math.max(0, Math.min(1, top + 8 - row)); frames[(frame * tall + row) * width + column] = column >= 16 && column < 30 ? 40 + 180 * share : 40; }
  const last = findRepMotion(frames).reps.at(-1)!;
  expect(last.turnMs * rate / 1000).toBeGreaterThan(150 + 31);
  expect(last.turnMs * rate / 1000).toBeLessThan(150 + 40);
});

it('shows four faces two by two, clear of what an app covers, and three as strips across the screen', () => {
  const clips = people(4).map((clip, index) => ({ ...clip, width: 1_920, height: 1_080, style: `Laughs ${index + 1}`, face: { timeMs: 9_000, lively: index, at: { x: 0.8, y: 0.3 }, tall: 0.4 } })), plan = story('which-one-are-you', clips);
  const strips = plan.shots.filter(shot => shot.place.kind === 'row');
  expect(strips.map(shot => shot.place)).toEqual([[1, 'left'], [1, 'right'], [2, 'left'], [2, 'right']].map(([row, half]) => ({ kind: 'row', row, rows: 2, half })));
  for (const text of plan.texts.filter(item => item.startMs === strips[0]!.startMs)) expect([text.y! - text.height! / 2 >= -710, text.y! + text.height! / 2 <= 640]).toEqual([true, true]);
  expect(story('which-one-are-you', clips.slice(0, 3)).shots.filter(shot => shot.place.kind === 'row').map(shot => shot.place)).toEqual([1, 2, 3].map(row => ({ kind: 'row', row, rows: 3 })));
  // Every close picture is centred on the face, not on the weight.
  for (const shot of plan.shots) expect(shot.point.x).toBe(0.8);
  expect(compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null).success).toBe(true);
});

it('asks for one more while the last rep is fought for, and names a weight only when it was read', () => {
  const plan = story('count-the-reps', [lifter(0)], { suggested: '+20 kg. How many?' }), more = plan.texts.find(text => text.text === 'ONE MORE?')!, last = plan.texts.filter(text => text.role === 'count').at(-1)!;
  expect(more.endMs).toBe(last.startMs);
  expect(plan.texts.find(text => text.role === 'hook')!.text).toBe('+20 KG.\nHOW MANY?');
  expect(story('count-the-reps', [lifter(0)], { suggested: 'Can you beat 8?' }).texts.find(text => text.role === 'hook')!.text).toBe('HOW MANY\nCAN YOU DO?');
  for (const count of [5, 6, 7, 8]) { const made = story('count-the-reps', [{ ...lifter(0), motion: motion(reps(count)) }]), bars = made.durationMs / (120_000 / made.bpm); expect(bars).toBeCloseTo(Math.round(bars), 2); }
});

it('breaks opening words into even lines', () => {
  expect(evenLines('WHICH ROW FACE ARE YOU?')).toBe('WHICH\nROW FACE\nARE YOU?');
  expect(evenLines('HOW MANY\nCAN YOU DO?')).toBe('HOW MANY\nCAN YOU DO?');
  expect(evenLines('WHO WINS?')).toBe('WHO WINS?');
  expect(evenLines('EXTRAORDINARILY LONG')).toBe('EXTRAORDINARILY\nLONG');
});

it('lets a wide picture move along when the camera drifts away from the subject', () => {
  const path = Array.from({ length: 60 }, (_, index) => ({ x: 0.5 - Math.max(0, index - 24) * 0.006, y: 0.5 }));
  const clips = people(3).map((clip, index) => ({ ...clip, width: 1_920, height: 1_080, looks: [{ timeMs: 10_000, seen: 'A shirt', interest: index, thing: `shirt ${index}`, span: 0.5, point: { x: 0.5, y: 0.5 }, sharp: { fromMs: 8_000, values: path.map(() => 1), path } }] }));
  const plan = story('pick-one', clips), moving = plan.shots.filter(shot => shot.follow);
  expect(moving.length).toBeGreaterThan(0);
  const made = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null);
  expect(made.success).toBe(true);
  if (!made.success) return;
  const keys = made.timeline.tracks.flatMap(track => track.clips).flatMap(clip => clip.keyframes ?? []).filter(key => key.property === 'positionX');
  expect(Math.max(...keys.map(key => key.value))).toBeGreaterThan(20);
});

it('takes a later stretch when the subject comes to rest there', () => {
  const path = Array.from({ length: 60 }, (_, index) => ({ x: index < 24 ? 0.7 : index < 34 ? 0.7 - (index - 24) * 0.02 : 0.5, y: 0.5 })), sharp = { fromMs: 8_000, values: path.map(() => 1), path, followed: [20, 59] as const };
  const part = settle(people(1)[0]!, { timeMs: 10_000, seen: 'A shirt', interest: 5, sharp }, 900);
  expect(part.fromMs).toBeGreaterThan(10_700);
  // Without having been followed that far, the chosen moment stays in view.
  expect(settle(people(1)[0]!, { timeMs: 10_000, seen: 'A shirt', interest: 5, sharp: { ...sharp, followed: [22, 26] } }, 900).fromMs).toBeLessThan(10_100);
});

it('builds up with what causes the moment and lets a real laugh be heard', () => {
  const clip: ClipFacts = { assetId: 'w', name: 'w', durationMs: 30_000, width: 1080, height: 1920, looks: [{ timeMs: 24_000, startsMs: 22_000, seen: 'He lies on the floor laughing', interest: 9, soundDb: -16 }, { timeMs: 14_000, seen: 'The shirt', interest: 7 }] };
  const plan = story('wait-for-it', [clip]), [build] = plan.shots;
  expect(build!.sourceStartMs).toBeLessThan(14_000); expect(build!.sourceEndMs).toBeGreaterThan(14_000);
  expect(plan.hush!.fromMs).toBeGreaterThan(plan.dropMs);
  const made = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), [asset(clip), { ...asset(clip), id: 'song', kind: 'audio', metadata: { durationMs: 60_000 } } as ReturnType<typeof asset>], { assetId: 'song' });
  expect(made.success).toBe(true);
  if (made.success) expect(made.timeline.tracks.find(track => track.kind === 'audio')!.clips[0]!.keyframes!.filter(key => key.property === 'volume').map(key => key.value)).toEqual([1, 1, 0.2, 0.2, 1]);
  expect(story('wait-for-it', [{ ...clip, looks: [{ ...clip.looks![0]!, soundDb: -44 }] }]).hush).toBeUndefined();
});

it('brings a face into the middle of its strip', () => {
  const clips = people(3).map((clip, index) => ({ ...clip, style: `Laughs ${index + 1}`, face: { timeMs: 9_000, lively: index, at: { x: 0.5, y: 0.25 }, tall: 0.17 } })), plan = story('which-one-are-you', clips);
  const made = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null);
  if (!made.success) throw new Error(made.error);
  const panels = made.timeline.tracks.flatMap(track => track.clips).flatMap(clip => clip.effects.panel ? [clip.effects.panel] : []);
  expect(panels).toHaveLength(3);
  // A strip shows a third of an upright picture, so the crop starts at a sixth.
  for (const panel of panels) expect(panel.focusY * (1 - 1 / 3 / panel.zoom) + 1 / 6 / panel.zoom).toBeCloseTo(0.25, 1);
});

it('opens on a glimpse of the reaction, counts what came before it and answers its own question', () => {
  const shirt = (index: number): ClipFacts => ({ ...looked(index), looks: [{ timeMs: 5_000, seen: `Shirt ${index}`, interest: 4, thing: `shirt ${index}` }] });
  const values = Array.from({ length: 60 }, (_, index) => index < 12 ? 0.2 : 0.9), path = values.map(() => ({ x: 0.5, y: 0.5 }));
  const laugh: ClipFacts = { ...looked(9), looks: [{ timeMs: 12_000, startsMs: 9_500, seen: 'He falls over laughing', interest: 9, sharp: { fromMs: 9_500, values, path, followed: [12, 59] } }, { timeMs: 4_000, seen: 'The last shirt', interest: 6 }] };
  const plan = story('wait-for-it', [shirt(0), shirt(1), laugh], { suggested: 'Which shirt broke him?' }), at = plan.dropMs;
  const [opening] = plan.shots.filter(shot => shot.place.kind === 'tile');
  expect(opening).toMatchObject({ assetId: 'clip-9', startMs: 0 });
  expect(opening!.sourceStartMs).toBeGreaterThan(10_400);
  expect(plan.texts.filter(text => text.role === 'number').map(text => [text.text, text.endMs <= at])).toEqual([['1', true], ['2', true], ['3', true]]);
  expect(plan.texts.find(text => text.startMs === at)!.text).toBe('NUMBER 3!');
  expect(plan.texts.at(-1)!.text).toBe('WHICH ONE\nGETS YOU?');
  // One take that goes on. The second part starts where the first one stopped.
  const [first, second] = plan.shots.filter(shot => shot.place.kind === 'tile' && shot.startMs >= at);
  expect(second!.sourceStartMs).toBe(first!.sourceEndMs);
});

it('fills the screen with two people at a time when the footage is wide', () => {
  const plan = story('who-did-it-best', people(4).map((clip, index) => ({ ...clip, width: 1920, height: 1080, style: `Claim ${index + 1}` }))), beat = 60_000 / plan.bpm;
  expect(plan.shots.every(shot => shot.place.kind === 'row')).toBe(true);
  const rounds = [4, 10].map(at => plan.shots.filter(shot => Math.abs(shot.startMs - at * beat) < 2));
  expect(rounds.map(round => round.map(shot => shot.place))).toEqual([0, 1].map(() => [1, 2].map(row => ({ kind: 'row', row, rows: 2 }))));
  expect(new Set(rounds.flat().map(shot => shot.assetId)).size).toBe(4);
  // Numbers and names stay clear of the app's own buttons, also in the vote.
  for (const text of plan.texts.filter(item => item.role !== 'hook' && item.role !== 'vote')) {
    expect(text.x! + text.width! / 2, text.text).toBeLessThanOrEqual(420);
    expect(text.y! - text.height! / 2, text.text).toBeGreaterThanOrEqual(-750);
    expect(text.y! + text.height! / 2, text.text).toBeLessThanOrEqual(725);
  }
});

it('lands the biggest hit of the music on the last number', () => {
  const plan = story('count-the-reps', [lifter(0)]), last = plan.texts.filter(text => text.role === 'count').at(-1)!;
  expect(plan.dropMs).toBe(last.startMs);
});

it('opens and ends a day on the thing its opening words are about, and shows every other clip once', () => {
  const clip = (index: number): ClipFacts => ({ assetId: `a${index}`, name: 'a', durationMs: 20_000, width: 1920, height: 1080, looks: [12_000, 6_000].map((timeMs, place) => ({ timeMs, seen: 'x', interest: index === 1 ? 9 - place : 6 - place, label: `thing ${index}` })) });
  const clips = Array.from({ length: 6 }, (_, index) => clip(index)), order = (extra: object): string[] => story('day-in-seconds', clips, extra).shots.map(shot => shot.assetId);
  expect(order({ suggested: 'We found a pagoda that floats', about: 'a4' })).toEqual(['a4', 'a0', 'a1', 'a2', 'a3', 'a5', 'a4']);
  // A livelier clip of the same thing does not push out the promised one. It makes the ending instead.
  const same = clips.map((item, index) => index === 1 || index === 4 ? { ...item, looks: item.looks!.map(look => ({ ...look, thing: 'Floating pagoda', seen: 'A pagoda on the water' })) } : item);
  expect(story('day-in-seconds', same, { suggested: 'We found a pagoda', about: 'a4' }).shots.map(shot => shot.assetId)).toEqual(['a4', 'a0', 'a2', 'a3', 'a5', 'a1']);
  const behind = same.map((item, index) => index === 1 ? { ...item, looks: item.looks!.map(look => ({ ...look, seen: 'Tour boat passes a floating pagoda' })) } : item);
  expect(story('day-in-seconds', behind, { suggested: 'We found a pagoda', about: 'a4' }).shots.at(-1)!.assetId).toBe('a4');
  const answered = same.map((item, index) => ({ ...item, looks: item.looks!.map(look => ({ ...look, label: `Label ${index}` })) })), told = story('day-in-seconds', answered, { suggested: 'Does this pagoda float?', about: 'a4' });
  expect(told.shots.at(-1)!.assetId).toBe('a1');
  expect(told.texts.filter(text => text.role === 'label').at(-1)!.text).toBe('LABEL 4');
  // Someone's own opening words are about something nobody here knows, so the best moment opens.
  expect(order({ hook: 'OUR TRIP', about: 'a4' })[0]).toBe('a1');
});

it('gives everyone one unbroken take in the vote when their reps do not follow each other', () => {
  const apart = [0, 1, 2, 3].map(index => ({ ...reps(1)[0]!, startMs: index * 6_000 + 1_000, turnMs: index * 6_000 + 2_000, endMs: index * 6_000 + 3_000 }));
  const plan = story('who-did-it-best', people(4).map(clip => ({ ...clip, motion: motion(apart) }))), vote = plan.texts.find(text => text.role === 'vote')!;
  const shown = plan.shots.filter(shot => shot.startMs >= vote.startMs && !shot.dim);
  for (let person = 0; person < 4; person += 1) {
    const take = shown.filter(shot => shot.assetId === `clip-${person}`).sort((left, right) => left.startMs - right.startMs);
    expect(take.length).toBeGreaterThan(0);
    for (const [index, part] of take.entries()) if (index) expect(part.sourceStartMs).toBeCloseTo(take[index - 1]!.sourceEndMs, 0);
  }
});

it('puts everyone to the same test, away from the weight, and only then uses words about that test', () => {
  const clips = (styles: readonly string[]) => people(4).map((clip, index) => ({ ...clip, style: styles[index]! })), same = story('who-did-it-best', clips(Array(4).fill('Elbow Still?')), { suggested: 'Whose elbow never moves?' });
  expect(same.texts.find(text => text.role === 'hook')!.text.replaceAll('\n', ' ')).toBe('WHOSE ELBOW NEVER MOVES?');
  // The question already names the test. Without it everyone gets a reminder.
  expect(same.texts.some(text => text.role === 'label')).toBe(false);
  expect(story('who-did-it-best', clips(Array(4).fill('Elbow Still?'))).texts.filter(text => text.role === 'label').map(text => text.text.replaceAll('\n', ' '))).toEqual(Array(4).fill('ELBOW STILL?'));
  const wide = story('who-did-it-best', clips(Array(4).fill('Full Lockout?')).map(clip => ({ ...clip, width: 1920, height: 1080 })));
  expect(wide.texts.filter(text => text.role === 'vote').map(text => text.text.replaceAll('\n', ' '))).toEqual(['FULL LOCKOUT?', 'FULL LOCKOUT?', 'WHO WINS, 1 TO 4?']);
  expect(wide.texts.some(text => text.role === 'label')).toBe(false);
  expect(story('who-did-it-best', clips(['A?', 'B?', 'C?', 'D?']), { suggested: 'Whose elbow never moves?' }).texts.find(text => text.role === 'hook')!.text).toBe('WHO HAS THE\nBEST FORM?');
});

it('says what everyone lifts, but only when every weight could be read', () => {
  const clips = (loads: readonly (string | undefined)[]) => people(4).map((clip, index) => ({ ...clip, style: 'Full Curl?', ...(loads[index] ? { load: loads[index]! } : {}) })), said = (plan: Storyboard, role: string) => plan.texts.filter(text => text.role === role).map(text => text.text.replaceAll('\n', ' '));
  const all = story('who-did-it-best', clips(['14 kg', '18 kg', '18 kg', '14 kg']), { suggested: 'Who gets the full curl?' });
  // The heaviest last, so it builds up.
  expect(said(all, 'label')).toEqual(['14 KG', '14 KG', '18 KG', '18 KG']);
  expect(said(all, 'tile-name')).toEqual(['14 KG', '14 KG', '18 KG', '18 KG']);
  // The question opened the video, so the last words say how to answer it.
  expect(said(all, 'hook')).toEqual(['WHO GETS THE FULL CURL?']);
  expect(said(all, 'vote')).toEqual(['WHO WINS, 1 TO 4?']);
  const some = story('who-did-it-best', clips(['14 kg', undefined, '18 kg', '14 kg']), { suggested: 'Who gets the full curl?' });
  expect([...said(some, 'label'), ...said(some, 'tile-name')]).toEqual([]);
});

it('asks for the vote above all choices, so it does not split the list', () => {
  const plan = story('pick-one', people(3).map((_, index) => ({ ...looked(index), width: 1920, height: 1080 }))), vote = plan.texts.find(text => text.role === 'vote')!, numbers = plan.texts.filter(text => text.role === 'number' && text.startMs === vote.startMs);
  expect(numbers).toHaveLength(3);
  for (const number of numbers) expect(vote.y!).toBeLessThan(number.y!);
  expect(vote.y!).toBeGreaterThan(-710);
});

it('names the weight in the opening and closing words when someone gives it', () => {
  const said = (extra: object): string[] => story('count-the-reps', [lifter(0)], extra).texts.filter(text => text.role === 'hook' || text.role === 'ending').map(text => text.text);
  expect(said({ weight: '+20 kg', suggested: 'Can you beat 8?' })).toEqual(['+20 KG.\nHOW MANY?', 'BEAT 8\nWITH +20 KG?']);
  expect(said({ weight: '+20 kg', hook: 'MY WORDS', ending: 'BYE' })).toEqual(['MY WORDS', 'BYE']);
  expect(parseReelTemplateStart({ projectId: 'p', templateId: 'count-the-reps', weight: 'x'.repeat(15) })).toBeNull();
});

it('keeps the choice between wide clips inside what an app leaves free', () => {
  const plan = story('pick-one', Array.from({ length: 4 }, (_, index) => looked(index)).map(clip => ({ ...clip, width: 1920, height: 1080 }))), vote = plan.texts.find(text => text.role === 'vote')!;
  for (const shot of plan.shots) if (shot.startMs === vote.startMs && shot.place.kind === 'tile') {
    const { x, y, width } = shot.place, high = width * 9 / 16;
    expect([x + width / 2 <= 421, y - high / 2 >= -711, y + high / 2 <= 641]).toEqual([true, true, true]);
  }
});

it('shows the best moment itself, also when the sharpest pictures come after it', () => {
  // Measured on a real laugh: the face is there at 24.5 seconds, and sharper once a hand covers it.
  const values = [2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 5, 4, 4, 4, 3, 4, 4, 4, 4, 3, 4, 5, 6, 4, 5, 6, 7, 6, 6, 5, 9, 10, 6, 6, 6, 4, 4, 4, 4, 3, 3, 3, 3, 5, 4, 3], path = values.map(() => ({ x: 0.5, y: 0.5 }));
  const shirt = (index: number): ClipFacts => ({ ...looked(index), looks: [{ timeMs: 5_000, seen: `Shirt ${index}`, interest: 4, thing: `shirt ${index}` }] });
  const laugh: ClipFacts = { ...looked(9), durationMs: 40_000, looks: [{ timeMs: 24_469, startsMs: 20_269, seen: 'He laughs', interest: 9, sharp: { fromMs: 22_000, values, path, followed: [26, 56] } }, { timeMs: 14_000, seen: 'A shirt', interest: 6 }] };
  const plan = story('wait-for-it', [shirt(0), shirt(1), laugh]), payoff = plan.shots.find(shot => shot.startMs === plan.dropMs && shot.place.kind === 'tile')!;
  expect(payoff.sourceStartMs).toBeGreaterThan(23_700);
  expect(payoff.sourceStartMs).toBeLessThan(24_100);
  expect(plan.shots.find(shot => shot.startMs === 0 && shot.place.kind === 'tile')!.assetId).toBe('clip-9');
});

it('gives the liveliest face in the relay the last word', () => {
  const plain = people(4).map((clip, index) => ({ ...clip, style: `Style ${index + 1}` })), clips = plain.map((clip, index) => ({ ...clip, face: { timeMs: 9_000, lively: index === 2 ? 9 : 3, at: { x: 0.5, y: 0.25 }, tall: 0.17 } }));
  const plan = story('rep-relay', clips), named = plan.texts.filter(text => text.role === 'name'), name = named.at(-1)!, beat = 60_000 / plan.bpm;
  expect(name.text).toBe('STYLE 3');
  // Their name is a secret until then, and they are the last number.
  expect(named.map(text => text.text)).toEqual(['STYLE 2', 'STYLE 4', '???', 'STYLE 3']);
  expect(plan.texts.some(text => text.role === 'tile-name')).toBe(false);
  expect(plan.texts.filter(text => text.role === 'number').at(-1)!.text).toBe('4');
  // The face is seen for a beat before the words about it.
  expect(name.endMs - name.startMs).toBeCloseTo(2 * beat, -1);
  expect(name.startMs - plan.texts.find(text => text.role === 'vote')!.endMs).toBeCloseTo(beat, -1);
  expect(plan.shots.some(shot => Math.abs(shot.startMs - plan.texts.find(text => text.role === 'hook')!.endMs) < 2)).toBe(true);
  expect(name.endMs).toBe(plan.durationMs);
  expect(plan.durationMs).toBe(story('rep-relay', plain).durationMs);
  expect(story('rep-relay', plain).texts.filter(text => text.role === 'name')).toHaveLength(3);
});

it('repeats a weight that was read in the closing words', () => {
  expect(story('count-the-reps', [lifter(0)], { suggested: "+20 kg. Don't lose count." }).texts.find(text => text.role === 'ending')!.text).toBe('BEAT 8\nWITH +20 KG?');
});

it('answers the winner with a real laugh and never offers that laugh as a choice', () => {
  const clips = people(4).map((_, index) => looked(index)).map((clip, index) => index === 1 ? { ...clip, looks: [...clip.looks!, { timeMs: 18_000, seen: 'Someone laughs about it', interest: 10, reaction: true as const }] } : clip);
  const plan = story('pick-one', clips), laughs = plan.shots.filter(shot => shot.assetId === 'clip-1' && shot.sourceStartMs > 16_500 && shot.sourceEndMs < 19_500);
  const [laugh, ...more] = laughs.filter(shot => shot.place.kind !== 'backdrop'), verdict = plan.texts.find(text => text.text.includes('FIGHT ME'))!, at = (ms: number) => plan.shots.filter(shot => shot.place.kind !== 'backdrop' && shot.startMs <= ms && shot.endMs > ms);
  expect(more).toEqual([]);
  expect(laugh!.heard).toBe(1);
  // The laugh builds up to the answer. The winner comes last and is also the first picture, so the video leads back into itself.
  expect(laugh!.endMs).toBeCloseTo(verdict.startMs, 0);
  expect(verdict.endMs).toBeCloseTo(plan.durationMs, 0);
  expect(at(verdict.startMs + 10)[0]!.assetId).toBe(at(10)[0]!.assetId);
  expect(plan.texts.find(text => text.text.includes('WINNER IS'))!.endMs).toBeCloseTo(verdict.startMs, 0);
});

it('lasts whole bars in every template with people, so the music does not stumble when it starts again', () => {
  const faces = people(4).map((clip, index) => ({ ...clip, style: `Style ${index + 1}`, face: { timeMs: 9_000, lively: index === 2 ? 9 : 3, at: { x: 0.5, y: 0.25 }, tall: 0.17 } }));
  for (const clips of [people(4), faces]) for (const id of ['who-did-it-best', 'rep-relay'] as const) {
    const plan = story(id, clips), bars = plan.durationMs / (4 * 60_000 / plan.bpm);
    expect([id, Math.abs(bars - Math.round(bars)) < 0.01]).toEqual([id, true]);
  }
});

it('gives each of three people a whole lift and more people only the way up, always in whole bars', () => {
  for (const count of [3, 4, 5, 6]) {
    const plan = story('who-did-it-best', people(count)), bars = plan.durationMs / (4 * 60_000 / plan.bpm), numbers = plan.texts.filter(text => text.role === 'number');
    expect([count, Math.abs(bars - Math.round(bars)) < 0.01]).toEqual([count, true]);
    expect(numbers).toHaveLength(count);
    for (const number of numbers) {
      const shown = plan.shots.filter(shot => shot.layer === 0 && shot.startMs >= number.startMs - 2 && shot.endMs <= number.endMs + 2), rep = reps(8).find(item => shown[0]!.sourceStartMs >= item.startMs - 2 && shown[0]!.sourceStartMs < item.endMs);
      expect(shown.at(-1)!.endMs).toBeCloseTo(number.endMs, -1);
      if (rep && count > 3) expect(shown.at(-1)!.sourceEndMs).toBeLessThan((rep.turnMs + rep.endMs) / 2 + 60);
    }
  }
});

it('sets the first repetition of each person against a later one, and names the real repetition', () => {
  const at = (rep: number) => reps(8)[rep - 1]!.turnMs, clips = people(4).map((clip, index) => ({ ...clip, motion: motion(reps(8)), face: { timeMs: at([7, 2, 5, 8][index]!), lively: [5, 9, 8, 3][index]!, at: { x: 0.5, y: 0.25 }, tall: 0.17, ...(index === 1 ? { next: { timeMs: at(6) } } : {}) } }));
  const plan = story('first-rep-last-rep', clips), counts = plan.texts.filter(text => text.role === 'count'), shotAt = (ms: number) => plan.shots.find(shot => shot.startMs <= ms + 1 && shot.endMs > ms + 1)!;
  // The liveliest person laughed at repetition 2 already, so their other face counts, and they come last.
  expect(counts.map(text => text.text)).toEqual(['REP 8', 'REP 7', 'REP 5', 'REP 6']);
  expect(plan.texts.find(text => text.role === 'hook')!.text).toBe('REP 1 VS REP 5'); // The runner-up opens, so the best face is new at the end.
  for (const count of counts) {
    const late = shotAt(count.startMs), early = shotAt(count.startMs - 200), rep = reps(8)[Number(count.text.slice(4)) - 1]!;
    expect(early.assetId).toBe(late.assetId);
    expect(early.sourceEndMs).toBeLessThanOrEqual(at(1) + 1);
    expect(late.sourceStartMs).toBeLessThan(rep.endMs); expect(late.sourceEndMs).toBeGreaterThan(rep.startMs);
  }
  const opening = plan.shots.filter(shot => shot.startMs === 0);
  expect(opening.map(shot => shot.assetId)).toEqual(['clip-2', 'clip-2']);
  expect(plan.texts.at(-1)!.endMs).toBe(plan.durationMs);
  expect(planReelTemplate('first-rep-last-rep', people(4).map(clip => ({ ...clip, motion: motion(reps(3)) })))).toMatchObject({ success: false, error: expect.stringContaining('four repetitions') });
});

it('moves each end of a repetition to the moment the weight stands still, when there is one', () => {
  const rate = 12, movement = Array.from({ length: 80 }, () => 0.7), reps = [{ startMs: 1_000, turnMs: 3_000, endMs: 5_000, swing: 1 }, { startMs: 5_000, turnMs: 5_500, endMs: 6_000, swing: 1 }];
  movement[32] = 0.2; movement[40] = 0.1; movement[13] = 0.6; movement[58] = 0.3; movement[69] = 0.1;
  const [first, second] = atRest(reps, movement, rate);
  // Frame 32 is a third of a second before the measured top. Frame 40 is quieter, but a third of a second after it, so it wins.
  expect(first).toMatchObject({ startMs: 1_000, turnMs: 3_333 });
  // A shared end stays shared. The quiet frame 69 lies too close to the next end of a quick rep, so nothing passes anything.
  expect(first!.endMs).toBe(second!.startMs);
  expect(second!.startMs).toBeLessThan(second!.turnMs); expect(second!.turnMs).toBeLessThan(second!.endMs);
});

it('leaves room for a head that moves during its close-up', () => {
  const clips = (travel: number): ClipFacts[] => people(4).map((clip, index) => ({ ...clip, style: `Laughs ${index + 1}`, face: { timeMs: 9_000, lively: 5, at: { x: 0.5, y: 0.3 }, tall: 0.17,
    sharp: { fromMs: 6_500, values: Array.from({ length: 60 }, () => 5), path: Array.from({ length: 60 }, (_, step) => ({ x: 0.5, y: 0.3 + travel * Math.sin(step / 3) })), followed: [0, 59] as const } } }));
  const close = (travel: number): number => Math.max(...story('which-one-are-you', clips(travel)).shots.filter(shot => shot.reason.startsWith('Number 1: ')).map(shot => shot.zoom));
  expect(close(0.2)).toBeLessThan(close(0));
  expect(close(0.2)).toBeGreaterThanOrEqual(1);
});

it('answers a joke right away and asks for the vote once everyone is known', () => {
  const clips = people(4).map((clip, index) => ({ ...clip, style: `Laughs ${index + 1}`, face: { timeMs: 6_000, lively: [3, 5, 4, 9][index]!, ...(index === 3 ? { next: { timeMs: 12_000, name: 'It was me' }, tag: 'always adds one more' } : {}) } }));
  const plan = story('which-one-are-you', clips), names = plan.texts.filter(text => text.role === 'name'), setup = names.find(text => text.text === 'LAUGHS 4')!, answer = names.find(text => text.text.replace('\n', ' ') === 'IT WAS ME')!, vote = plan.texts.find(text => text.role === 'vote')!;
  expect(setup.endMs).toBe(answer.startMs);
  expect(answer.endMs).toBe(vote.startMs);
  expect(names.at(-1)!.text.replaceAll('\n', ' ')).toBe('TAG THE ONE WHO ALWAYS ADDS ONE MORE');
  // All numbers are there from the first moment of the vote, because people need that time to choose.
  const counted = plan.texts.filter(text => text.role === 'number' && text.startMs >= vote.startMs && text.endMs === vote.endMs);
  expect(counted.map(text => text.text)).toEqual(counted.map((_, index) => String(index + 1)));
  expect(counted).toHaveLength(4);
  expect(new Set(counted.map(text => text.startMs))).toEqual(new Set([vote.startMs]));
  const bars = plan.durationMs / (240_000 / plan.bpm);
  expect(bars).toBeCloseTo(Math.round(bars), 2);
});

it('keeps the numbers off a face that dips down to where they stand', () => {
  const clips = (y: number) => people(4).map((clip, index) => ({ ...clip, width: 1_920, height: 1_080, style: `Laughs ${index + 1}`, face: { timeMs: 9_000, lively: index, at: { x: 0.45, y: 0.3 }, tall: 0.4,
    // Someone bends down to the lower left.
    sharp: { fromMs: 6_500, values: Array.from({ length: 60 }, () => 1), path: Array.from({ length: 60 }, (_, frame) => frame % 24 < 12 ? { x: 0.6, y: 0.3 } : { x: 0.5, y }), followed: [0, 59] as const } } }));
  const numbers = (y: number) => new Set(story('which-one-are-you', clips(y)).texts.filter(text => text.role === 'number' && text.y === 208).map(text => text.x));
  expect([...numbers(0.3)]).toEqual([-330]);
  expect([...numbers(0.75)]).toEqual([330]);
});

describe('a chosen length', () => {
  /** Silent gym clips: half a minute each, a few moments worth seeing, and whole sets. */
  const plenty = (id: string): ClipFacts[] => {
    const looks = (index: number): ClipFacts['looks'] => [3, 7, 11, 15, 19, 23, 27].map((second, order) => ({ timeMs: second * 1_000 + index * 50, seen: `Moment ${order}`, interest: 4 + (index * 3 + order) % 6, point: { x: 0.5, y: 0.4 }, thing: `thing ${index}` }));
    if (REEL_TEMPLATES.find(item => item.id === id)!.finds === 'moments') return Array.from({ length: 10 }, (_, index) => ({ assetId: `clip-${index}`, name: `clip ${index}`, durationMs: 30_000, width: 1_080, height: 1_920, looks: looks(index)! }));
    return people(id === 'count-the-reps' ? 1 : 4).map((clip, index) => ({ ...clip, durationMs: 90_000, motion: motion(reps(id === 'count-the-reps' ? 30 : 14)), style: `Style ${index}`, face: { timeMs: 20_000, lively: 5 + index % 3, at: { x: 0.5, y: 0.3 }, tall: 0.2 } }));
  };
  const lengths = [15, 30, 45, 60, 90];

  describe.each(REEL_TEMPLATES.map(template => template.id))('%s', id => {
    it.each(lengths)('has no gap and real speeds at %i seconds', seconds => {
      const clips = plenty(id), plan = story(id, clips, { seconds, picked: true }), base = plan.shots.filter(shot => shot.layer === 0).sort((left, right) => left.startMs - right.startMs), usual = story(id, clips, { picked: true });
      let at = 0;
      for (const shot of base) { expect(shot.startMs).toBe(at); at = shot.endMs; }
      expect(at).toBe(plan.durationMs);
      for (const shot of plan.shots) {
        const speed = (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs);
        expect(shot.sourceStartMs).toBeGreaterThanOrEqual(0);
        expect(shot.sourceEndMs).toBeLessThanOrEqual(clips.find(clip => clip.assetId === shot.assetId)!.durationMs);
        expect(speed).toBeGreaterThan(0.2);
        expect(speed).toBeLessThan(2.7);
      }
      for (const text of plan.texts) { expect(text.endMs).toBeGreaterThan(text.startMs); expect(text.endMs).toBeLessThanOrEqual(plan.durationMs + 2); }
      expect(new Set([...plan.shots, ...plan.texts].map(item => item.id)).size).toBe(plan.shots.length + plan.texts.length);
      expect(plan.durationMs).toBeGreaterThanOrEqual(Math.min(usual.durationMs, seconds * 1000) - 2_100);
      expect(plan.durationMs).toBeLessThanOrEqual(Math.max(usual.durationMs, seconds * 1000) + 4_500);
      // It still opens and ends the way it was designed.
      expect(plan.shots[0]).toMatchObject({ startMs: 0, assetId: usual.shots[0]!.assetId });
      expect(plan.texts.some(text => text.role === 'hook' && text.startMs === 0)).toBe(!reelTemplate(id)!.wordless);
      // Building the timeline is slow for a long reel. The shortest and the longest show whether it can be built.
      if (seconds === 15 || seconds === 90) { const made = compileStoryboard(plan, 'plan-1234', createInitialTimeline(), clips.map(asset), null); expect(made.success ? '' : made.error).toBe(''); }
    });
    it('lasts about half a minute when the footage is there', () => {
      const { durationMs } = story(id, plenty(id), { seconds: 30, picked: true });
      expect(Math.abs(durationMs - 30_000)).toBeLessThanOrEqual(4_500);
    });
  });
  it('works at any tempo', () => {
    const refused: string[] = [];
    for (const { id } of REEL_TEMPLATES) for (let bpm = 86; bpm < 170; bpm += 9.37) {
      const clips = plenty(id), made = compileStoryboard(story(id, clips, { bpm, seconds: 45, picked: true }), 'plan-1234', createInitialTimeline(), clips.map(asset), null);
      if (!made.success) refused.push(`${id} at ${bpm}: ${made.error}`);
    }
    expect(refused).toEqual([]);
  }, 30_000);
  it('stays shorter instead of showing the same repetition again', () => {
    const plan = story('who-did-it-best', people(3).map(clip => ({ ...clip, motion: motion(reps(4)) })), { seconds: 90, picked: true });
    expect(plan.durationMs).toBeLessThan(45_000);
  });
  it('keeps the number of a person for the whole turn, and gives the ending away nowhere', () => {
    const lifts = story('who-did-it-best', plenty('who-did-it-best'), { seconds: 45, picked: true }), numbers = lifts.texts.filter(text => text.role === 'number');
    expect(numbers.map(text => text.text)).toEqual(['1', '2', '3', '4']);
    for (const [index, number] of numbers.slice(1).entries()) expect(number.startMs).toBe(numbers[index]!.endMs);
    const waiting = story('wait-for-it', plenty('wait-for-it'), { seconds: 45 }), payoff = waiting.shots.find(shot => shot.startMs === waiting.dropMs)!;
    expect(waiting.shots.filter(shot => shot.assetId === payoff.assetId && shot.startMs < waiting.dropMs && shot.sourceEndMs > payoff.sourceStartMs + 100)).toEqual([]);
    expect(waiting.dropMs).toBeGreaterThan(waiting.durationMs * 0.7);
  });
  it('counts more of a long set at its real speed', () => {
    const plan = story('count-the-reps', plenty('count-the-reps'), { seconds: 45 }), speeds = plan.shots.map(shot => (shot.sourceEndMs - shot.sourceStartMs) / (shot.endMs - shot.startMs)).sort((left, right) => left - right);
    expect(plan.texts.filter(text => text.role === 'count').length).toBeGreaterThan(12);
    expect(speeds[speeds.length >> 1]).toBeLessThan(1.3);
  });
  it('is checked before it reaches the app', () => {
    const good = { projectId: 'p', templateId: 'auto', seconds: 45 };
    expect(parseReelTemplateStart(good)).toEqual(good);
    for (const seconds of [5, 91, 30.5, '30', null]) expect(parseReelTemplateStart({ ...good, seconds })).toBeNull();
  });
});
