import { describe, expect, it } from 'vitest';
import { closeLookAt, compileDirection, directReel, toPhraseEnd, LAYOUTS, mendReel, freeSeconds, placeholderStills, type DirectedClip, type DirectionFacts, type FootageMoment, type WantedReel, type WantedShot } from '../src/features/reels/shared/reelDirection';
import { REEL_APPROACHES } from '../src/features/reels/shared/reelApproaches';
import { freshSignatures, REEL_SIGNATURES, type ReelSignatureId } from '../src/features/reels/shared/reelSignatures';
import { describeSong, pulse, songMap } from '../src/features/reels/shared/songMap';
import { parseReelTemplateStart, REEL_DIRECTED } from '../src/features/reels/shared/reelTemplateTypes';
import { clipTimelineEndMs } from '../src/shared/timelineClipGeometry';
import type { MediaAsset, TimelineDocument } from '../src/shared/timelineTypes';

const clip = (id: string, over: Partial<DirectedClip> = {}): DirectedClip => ({ assetId: id, name: id, durationMs: 30_000, width: 1920, height: 1080, frameRate: 60, ...over });
const moment = (id: string, assetId: string, over: Partial<FootageMoment> = {}): FootageMoment => ({ id, assetId, clip: Number(assetId.slice(1)), fromMs: 2_000, toMs: 12_000, keyMs: 5_000, does: 'something', people: [], size: 'medium', role: 'doing', energy: 6, beauty: 6, feeling: 6, camera: 'still', moves: 'none', flaw: '', box: { left: 0.3, top: 0.2, right: 0.6, bottom: 0.9 }, ...over });
const clips = Array.from({ length: 10 }, (_, index) => clip(`c${index + 1}`)), moments = clips.map((item, index) => moment(`M${index + 1}`, item.assetId));
/** 120 beats a minute, quiet for eight bars after the first four, then loud. */
const LEVELS = (at: number): number => at < 8_000 ? 1 : at < 24_000 ? 0.25 : 2;
const energy = Array.from({ length: 12_000 }, (_, index) => LEVELS(index * 10) * (index % 50 < 8 ? 4 : 1) * (index % 200 < 8 ? 1.5 : 1)), beatsMs = Array.from({ length: 240 }, (_, index) => index * 500);
const song = songMap({ bpm: 120, beatsMs, songMs: 120_000, energy: { bass: energy, full: energy } });
const facts: DirectionFacts = { moments, clips, song, wide: true, seconds: 32 };
const shot = (id: string, over: Partial<WantedShot> = {}): WantedShot => ({ pictures: [{ moment: id, fromSeconds: 3, closer: false }], layout: 'whole', beats: 6, join: 'cut', push: 'none', slow: false, hear: 'under', why: '', ...over });
const wanted = (shots: readonly WantedShot[], over: Partial<WantedReel> = {}): WantedReel => ({ approach: 'building', idea: 'a day', songFrom: 'S1', peakShot: 7, shots, ...over });
const BEATS = [8, 6, 8, 10, 6, 10, 14, 8], good = wanted(BEATS.map((beats, index) => shot(`M${index + 1}`, { beats })), { songFrom: song.entries.find(entry => entry.opening)!.id });
const said = (reel: WantedReel, given = facts): string => directReel(reel, given).problems.map(problem => problem.text).join('\n');

describe('a song as an editor hears it', () => {
  it('finds the bars, where it gets quieter and louder, and places to start from', () => {
    const [first] = song.entries;
    expect(first).toMatchObject({ opening: true, atMs: 0 });
    expect(first!.turns.map(turn => [turn.afterBeats, Math.sign(turn.db)])).toEqual([[16, -1], [48, 1]]);
    expect(song.entries.every(entry => entry.beat % 4 === 0)).toBe(true);
    expect(describeSong(song)).toContain('louder by');
  });
  it('measures shots in beats of a middle tempo', () => {
    const slow = songMap({ bpm: 70, beatsMs: beatsMs.filter((_, index) => index % 2 === 0), songMs: 120_000, energy: { bass: energy, full: energy } });
    expect(slow.bpm).toBe(140);
    expect(slow.beatsMs[1]).toBe(500);
  });
});

describe('a directed reel', () => {
  it('puts every cut on a beat, the high point on the rise and the key instant on a beat', () => {
    const { reel, problems } = directReel({ ...good, shots: good.shots.map((item, index) => index === 2 ? { ...item, beats: 6 } : item) }, facts);
    expect(problems.filter(problem => problem.must)).toEqual([]);
    expect(reel!.shots.every(item => item.startMs % 500 === 0)).toBe(true);
    // Two beats short of the rise as it was asked for.
    expect(reel!.peakMs).toBe(24_000);
    const [picture] = reel!.shots[0]!.pictures;
    expect((5_000 - picture!.sourceStartMs) % 500).toBe(0);
  });

  it('lets the great instant fall on the rise, not the wait before it', () => {
    // The key instant is two seconds, four beats, into the shot.
    const late = { ...good, shots: good.shots.map((item, index) => index === 6 ? { ...item, pictures: [{ moment: 'M7', fromSeconds: 3, closer: false }] } : item) }, { reel } = directReel(late, facts);
    expect(reel!.peakMs).toBe(24_000);
    expect(reel!.shots[6]!.startMs).toBe(22_000);
    expect(5_000 - reel!.shots[6]!.pictures[0]!.sourceStartMs).toBe(2_000);
  });

  it('never needs footage from outside the part that may be used', () => {
    const short = { ...facts, clips: clips.map((item, index) => index === 1 ? { ...item, durationMs: 6_100 } : item) };
    const { reel } = directReel({ ...good, shots: good.shots.map((item, index) => index === 2 ? { ...item, join: 'dissolve' as const } : item) }, short);
    const { spareMs } = reel!.shots[1]!.pictures[0]!;
    expect(spareMs).toBeLessThanOrEqual(500);
    expect((reel!.shots[2]!.join?.ms ?? 0) / 2).toBeLessThanOrEqual(spareMs);
  });

  it('can be built with a soft change on both sides of a short shot, and beside a shot that stops', () => {
    const project: MediaAsset[] = clips.map(item => ({ id: item.assetId, displayName: item.assetId, projectRelativePath: `assets/${item.assetId}/original.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 30_000, width: 1920, height: 1080 }, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }));
    const built = (change: (item: WantedShot, index: number) => WantedShot): ReturnType<typeof compileDirection> => { const reel = directReel({ ...good, approach: 'flow', shots: good.shots.map(change) }, facts).reel!, { assets, stills } = placeholderStills(reel); return compileDirection(reel, '12345678-0000-4000-8000-000000000000', { schemaVersion: 3, tracks: [], transitions: [] }, [...project, ...assets], null, false, stills); };
    const both = built((item, index) => index === 2 ? { ...item, beats: 3, join: 'dissolve' } : index === 3 ? { ...item, join: 'slideLeft' } : item);
    expect(both.success && both.timeline.transitions).toHaveLength(2);
    // The stop leaves half a second of its shot before the next one dissolves in, or half a second before it.
    for (const [fromSeconds, soft] of [[1.5, 4], [4.5, 3]] as const) expect(built((item, index) => index === 3 ? { ...item, hold: 'stop', pictures: [{ moment: 'M4', fromSeconds, closer: false }], ...(soft === 3 ? { join: 'dissolve' } : {}) } : index === soft ? { ...item, join: 'dissolve' } : item), String(fromSeconds)).toMatchObject({ success: true });
  });

  it('lets a built-in beat go quiet for a sound that is heard alone', () => {
    const beat = pulse('beat', 120, 60_000), reel = directReel({ ...good, songFrom: 'S1', shots: good.shots.map((item, index) => index === 5 ? { ...item, hear: 'alone' as const } : item) }, { ...facts, song: beat }).reel!;
    const assets: MediaAsset[] = [...clips.map(item => ({ id: item.assetId, kind: 'video' as const })), { id: 'beat', kind: 'audio' as const }].map(item => ({ ...item, displayName: item.id, projectRelativePath: `assets/${item.id}/original.mp4`, mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 60_000, width: 1920, height: 1080 }, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }));
    const made = compileDirection(reel, '12345678-0000-4000-8000-000000000000', { schemaVersion: 3, tracks: [], transitions: [] }, assets, { assetId: 'beat' }, true);
    const { startMs, endMs } = reel.shots[5]!, sound = made.success ? made.timeline.tracks.flatMap(track => track.clips).find(item => item.assetId === 'beat')! : null;
    expect(sound!.keyframes!.filter(key => key.value === 0 && key.timelineTimeMs > startMs && key.timelineTimeMs < endMs)).toHaveLength(2);
  });

  it('is shorter when there is little to show', () => {
    expect(freeSeconds(moments)).toEqual({ least: 28, most: 55 });
    expect(freeSeconds(moments.slice(0, 5))).toEqual({ least: 18, most: 35 });
    // Ten good moments of one recording.
    expect(freeSeconds(moments.map(item => ({ ...item, assetId: 'c1' })))).toEqual({ least: 12, most: 22 });
    expect(freeSeconds([moment('M1', 'c1', { toMs: 14_000 })])).toEqual({ least: 9, most: 17 });
    expect(freeSeconds(moments.slice(0, 5).map(item => ({ ...item, energy: 3, beauty: 4, feeling: 3 })))).toEqual({ least: 9, most: 18 });
  });

  it('says when a head is cut off in a shot', () => {
    expect(said(good, { ...facts, moments: moments.map((item, index) => index === 3 ? { ...item, badMs: [5_200], flaw: 'head cut off' } : item) })).toContain('5.2 s, where it cannot be used (head cut off)');
  });

  it('lets the song wait while a clip is heard alone', () => {
    const { reel } = directReel({ ...good, shots: good.shots.map((item, index) => index === 5 ? { ...item, hear: 'alone' as const } : item) }, facts);
    expect(reel!.song).toHaveLength(2);
    const [before, after] = reel!.song;
    expect(after!.sourceStartMs).toBe(before!.sourceEndMs);
    expect(after!.startMs).toBe(reel!.shots[6]!.startMs);
    expect(before!.startMs + before!.sourceEndMs - before!.sourceStartMs).toBe(reel!.shots[5]!.startMs);
  });

  it('puts the high point on the rise also when the song waited before it', () => {
    /** Where in the song the great instant of the high point falls. The song gets louder at 24 s. */
    const heardAt = (reel: NonNullable<ReturnType<typeof directReel>['reel']>, atMs: number): number => { const part = [...reel.song].reverse().find(item => item.startMs <= atMs)!; return part.sourceStartMs + atMs - part.startMs; };
    const waiting = (alone: number, more: number): WantedReel => ({ ...good, shots: good.shots.map((item, index) => index === alone ? { ...item, hear: 'alone' as const } : index === 3 ? { ...item, beats: item.beats + more } : item) });
    // Straight before the high point, and with another shot between them.
    for (const alone of [5, 4]) {
      const wait = BEATS[alone]!, { reel } = directReel(waiting(alone, wait - 2), { ...facts, seconds: 38 });
      expect(reel!.song).toHaveLength(2);
      expect(heardAt(reel!, reel!.peakMs)).toBe(24_000);
      // The wait keeps its own length, because it cannot move the song.
      expect(reel!.shots[alone]!.endMs - reel!.shots[alone]!.startMs).toBe(wait * 500);
    }
    // A high point heard alone: the song comes back louder right after it.
    const { reel } = directReel(waiting(6, 0), { ...facts, seconds: 38 });
    expect(heardAt(reel!, reel!.shots[7]!.startMs)).toBe(24_000);
  });

  it('says when a pause of the song keeps the high point from its rise', () => {
    // The shots add up to the rise, but ten of their beats are heard without the song.
    const paused = said({ ...good, shots: good.shots.map((item, index) => index === 5 ? { ...item, hear: 'alone' as const } : item) });
    expect(paused).toContain('beats of the song, but the song gets louder after 48 beats');
    expect(paused).toContain('Shots heard alone do not count');
    expect(said(good)).not.toContain('gets louder after');
  });

  it('says what cannot be built', () => {
    expect(said(wanted([shot('M1'), shot('M99'), shot('M2')]))).toContain('not in the list');
    expect(said(wanted([shot('M1'), shot('M2', { layout: 'halves' }), shot('M3')]))).toContain('exactly 2 pictures');
    expect(said({ ...good, shots: good.shots.map((item, index) => index === 4 ? shot('M1', { beats: 6 }) : item) })).toContain('shot 1 shows already');
    expect(said({ ...good, songFrom: 'S99' })).toContain('songFrom');
    expect(said(good, { ...facts, seconds: 60 })).toContain('about 60');
  });

  it('notices what looks made by a machine', () => {
    expect(said({ ...good, shots: good.shots.map(item => ({ ...item, beats: 8 })) })).toMatch(/all last \d beats[\s\S]*No shot stays clearly longer/u);
    const twice = { ...good, shots: good.shots.map((item, index) => index === 1 ? shot('M1', { beats: 6, pictures: [{ moment: 'M1', fromSeconds: 8, closer: false }] }) : item) };
    expect(said(twice)).toContain('looks like a mistake');
    expect(said({ ...twice, shots: twice.shots.map((item, index) => index === 1 ? { ...item, pictures: [{ ...item.pictures[0]!, closer: true }] } : item) })).not.toContain('looks like a mistake');
    expect(said({ ...good, shots: good.shots.map(item => ({ ...item, join: 'dissolve' as const })) })).toContain('more than a cut');
    const shared = { ...facts, moments: moments.map((item, index) => ({ ...item, people: [index < 7 ? 'one' : 'other'] })) };
    expect(said(good, { ...shared, moments: shared.moments.map((item, index) => index > 6 || index % 2 ? item : { ...item, people: ['one'] }) })).toContain('They matter equally');
    expect(said(good, { ...shared, uneven: true })).not.toContain('They matter equally');
  });

  it('goes back to people after one empty view, and ends on them', () => {
    const views = { ...facts, moments: moments.map((item, index) => [1, 2, 7].includes(index) ? { ...item, energy: 2 } : { ...item, people: ['one'] }) };
    expect(said(good, views)).toMatch(/Shots 2 and 3 both show a place[\s\S]*Nobody is seen for[\s\S]*last picture has nobody/u);
    // Something that moves with force is not an empty view.
    expect(said(good, { ...views, moments: views.moments.map(item => ({ ...item, energy: 8 })) })).not.toContain('nobody');
  });

  it('wants the high point at about two thirds of the time, not of the shots', () => {
    expect(said(good)).not.toContain('That is early');
    // The same number of shots before it, but short ones.
    expect(said({ ...good, peakShot: 5, shots: [4, 4, 4, 4, 14, 10, 14, 10].map((beats, index) => shot(`M${index + 1}`, { beats })) })).toContain('That is early');
  });

  it('mends a plan with mistakes by leaving shots out', () => {
    const right = (reel: WantedReel | null): boolean => reel !== null && directReel(reel, { ...facts, seconds: undefined }).problems.every(problem => !problem.must);
    const free = { ...facts, seconds: undefined }, unknown = mendReel({ ...good, shots: good.shots.map((item, index) => index === 2 ? shot('M99', { beats: 8 }) : item) }, free);
    expect(unknown!.shots.map(item => item.pictures[0]!.moment)).toEqual(['M1', 'M2', 'M4', 'M5', 'M6', 'M7', 'M8']);
    // The high point is still the same shot.
    expect(unknown!.peakShot).toBe(6);
    expect(right(unknown)).toBe(true);
    // The same view twice, and the same seconds twice.
    const twice = mendReel({ ...good, shots: good.shots.map((item, index) => index === 4 ? { ...item, pictures: [{ moment: 'M4', fromSeconds: 3, closer: false }] } : item) }, free);
    expect(twice!.shots).toHaveLength(7);
    expect(right(twice)).toBe(true);
    expect(mendReel({ ...good, songFrom: 'S99' }, facts)!.songFrom).toBe('S1');
    expect(mendReel({ ...good, shots: good.shots.map(item => ({ ...item, pictures: [{ moment: 'M99', fromSeconds: 3, closer: false }] })) }, facts)).toBeNull();
  });

  it('finds the announced signature in the shots, or says what it needs', () => {
    const as = (signature: ReelSignatureId, change: (item: WantedShot, index: number) => WantedShot = item => item, given = facts): string => said({ ...good, signature, shots: good.shots.map(change) }, given);
    for (const { id } of REEL_SIGNATURES) expect(id === 'unbroken' ? as(id, (item, index) => index === 6 ? { ...item, beats: 12 } : item) : as(id)).toContain(`"${id}", is not in the shots`);
    const missing = 'is not in the shots';
    expect(as('voice', (item, index) => index === 3 ? { ...item, hear: 'alone' } : item)).not.toContain(missing);
    expect(as('portrait', (item, index) => index === 3 ? { ...item, hold: 'stop' } : item)).not.toContain(missing);
    expect(as('passage', (item, index) => index === 3 ? { ...item, join: 'slideLeft' } : item)).not.toContain(missing);
    expect(as('passage', undefined, { ...facts, moments: moments.map((item, index) => index === 3 || index === 4 ? { ...item, moves: 'left' } : item) })).not.toContain(missing);
    expect(as('together', (item, index) => index === 3 ? { ...item, layout: 'halves', join: 'dissolve', pictures: [...item.pictures, { moment: 'M9', fromSeconds: 3, closer: false }] } : item)).not.toContain(missing);
    expect(as('circle', undefined, { ...facts, moments: moments.map((item, index) => index === 0 || index === 7 ? { ...item, people: ['one in red'] } : item) })).not.toContain(missing);
    expect(as('unbroken', (item, index) => index === 6 ? { ...item, beats: 16 } : item)).not.toContain(missing);
    // One idea stands out, not two.
    expect(as('circle', (item, index) => index === 3 ? { ...item, hear: 'alone' } : item)).toContain('Let the song play on');
  });

  it('never plays the music of a clip under the song', () => {
    const music = { ...facts, clips: clips.map((item, index) => index === 2 ? { ...item, sounds: [{ kind: 'music' as const, fromMs: 0, toMs: 30_000 }] } : { ...item, sounds: [] }) };
    const hears = (hear: WantedShot['hear'], given: DirectionFacts = music): readonly [string, string] => { const { reel, problems } = directReel({ ...good, shots: good.shots.map((item, index) => index === 2 ? { ...item, hear } : item) }, given); return [reel!.shots[2]!.hear, problems.map(problem => problem.text).join(' ')]; };
    expect(hears('under')[0]).toBe('off');
    expect(hears('under')[1]).not.toContain('two pieces of music');
    expect(hears('over')).toEqual(['off', expect.stringContaining('two pieces of music')]);
    // When the song stops for it, there is only one.
    expect(hears('alone')[0]).toBe('alone');
    expect(hears('under', { ...music, song: pulse('none', 120, 60_000) })[0]).toBe('under');
    // Nobody could tell what is in the clip, so it is as it was asked for.
    expect(hears('under', facts)[0]).toBe('under');
  });

  it('lets people talk above the song, or not at all', () => {
    const talk = [{ kind: 'talk' as const, fromMs: 3_000, toMs: 7_000 }], voice = Array.from({ length: 300 }, (_, at) => at >= 30 && at < 70 ? -34 : -60), given = { ...facts, clips: clips.map((item, index) => index === 3 ? { ...item, sounds: talk, voice } : { ...item, sounds: [] }) };
    const as = (hear: WantedShot['hear'], over: Partial<WantedShot> = {}): ReturnType<typeof directReel> => directReel({ ...good, shots: good.shots.map((item, index) => index === 3 ? { ...item, hear, ...over } : item) }, given);
    expect(as('under').reel!.shots[3]!.hear).toBe('off');
    expect(as('under').problems.map(problem => problem.text).join(' ')).toContain('only a mumble');
    const { reel } = as('talk'), [, , , shown] = reel!.shots;
    expect(shown).toMatchObject({ hear: 'talk', gainDb: 12 });
    expect(reel!.mix!.low).toBeLessThan(0.21);
    expect(reel!.mix!.song).toBeGreaterThanOrEqual(0.4);
    expect(as('talk', { beats: 6, pictures: [{ moment: 'M4', fromSeconds: 3, closer: false }] }).problems.map(problem => problem.text).join(' ')).toContain('while somebody is still talking');
    // Wind around a quiet voice is not brought up with it, and an engine is turned down to the song.
    const noisy = (level: number, hear: WantedShot['hear']) => directReel({ ...good, shots: good.shots.map((item, index) => index === 3 ? { ...item, hear } : item) }, { ...given, song: { ...song, db: -18 }, clips: given.clips.map((item, index) => index === 3 ? { ...item, loud: Array.from({ length: 300 }, () => level) } : item) }).reel!.shots[3]!.gainDb;
    expect(noisy(-26, 'talk')).toBe(5);
    expect(noisy(-12, 'alone')).toBe(-9);
    // Nobody talks in the other clips.
    expect(directReel({ ...good, shots: good.shots.map((item, index) => index === 4 ? { ...item, hear: 'talk' } : item) }, given).reel!.shots[4]!.hear).toBe('over');
  });

  it('ends where a phrase of the song ends', () => {
    const room = { least: 5, most: 40 };
    expect(toPhraseEnd([20, 38, 8], 66, room)).toEqual([20, 38, 7]);
    expect(toPhraseEnd([20, 41, 8], 69, room)).toEqual([20, 41, 11]);
    expect(toPhraseEnd([20, 36, 8], 64, room)).toEqual([20, 36, 8]);
    // In a fast song four beats are no longer than two in a slow one.
    expect(toPhraseEnd([20, 47, 9], 76, { least: 7, most: 20 })).toEqual([20, 47, 9]);
    expect(toPhraseEnd([20, 47, 9], 76, { least: 7, most: 20 }, 4)).toEqual([20, 47, 13]);
    // Neither longer than its footage nor too short for an ending.
    expect(toPhraseEnd([20, 41, 8], 69, { least: 5, most: 9 })).toEqual([20, 41, 8]);
    const { reel } = directReel({ ...good, shots: good.shots.map((item, index) => index === 7 ? { ...item, beats: 7 } : item) }, facts), beats = (reel!.durationMs / 500) % 8;
    expect(beats).toBeLessThanOrEqual(1);
    // When the clip does not allow it, the director is told.
    const brief = { ...facts, clips: clips.map((item, index) => index === 7 ? { ...item, durationMs: 3_100 } : item), moments: moments.map((item, index) => index === 7 ? { ...item, fromMs: 0, toMs: 3_000, keyMs: 1_500 } : item) };
    const told = said({ ...good, shots: good.shots.map((item, index) => index === 7 ? { ...item, beats: 6, pictures: [{ moment: 'M8', fromSeconds: 0, closer: false }] } : index === 6 ? { ...item, beats: 12 } : item) }, brief);
    expect(told).toContain('so it breaks off');
    expect(said(good)).not.toContain('so it breaks off');
  });

  it('wants an opening that is understood at once, and a camera that rests', () => {
    const dull = { ...facts, moments: moments.map((item, index) => index === 0 ? { ...item, energy: 3, beauty: 4, feeling: 3 } : item) };
    expect(said(good, dull)).toContain('The first picture is weaker');
    expect(said(good, { ...facts, moments: moments.map((item, index) => index === 0 ? { ...item, flaw: 'out of focus' } : item) })).toContain('The first picture has a flaw');
    expect(said(good, { ...facts, moments: [...moments.map((item, index) => index < 3 ? { ...item, camera: 'shaky' } : item), ...moments.map(item => ({ ...item, id: `${item.id}b` }))] })).toContain('The camera shakes in shots 1, 2, 3');
  });

  it('offers other signatures than the last reels had', () => {
    expect(freshSignatures(['voice', 'portrait', 'circle', 'together']).map(item => item.id)).toEqual(['voice', 'passage', 'unbroken']);
    expect(freshSignatures([])).toHaveLength(REEL_SIGNATURES.length);
  });

  it('looks at faces as large as they will be in the finished picture', () => {
    const box = { left: 0.6, top: 0.1, right: 0.8, bottom: 0.9 };
    // Two pixels of a 4K clip become one.
    expect(closeLookAt({ area: null, zoom: 1 }, box, clip('c1', { width: 3840, height: 2160 }), true, 560)).toEqual({ sizePx: 1120, at: { x: expect.closeTo(0.7), y: expect.closeTo(0.307, 2) } });
    expect(closeLookAt({ area: null, zoom: 2 }, box, clip('c1'), true, 560).sizePx).toBe(280);
  });

  it('does not end on a weak picture', () => {
    const weak = 'The last picture is one of the weaker ones', ending = (over: Partial<FootageMoment>): DirectionFacts => ({ ...facts, moments: moments.map((item, index) => index === 7 ? { ...item, ...over } : item) });
    expect(said(good)).not.toContain(weak);
    expect(said(good, ending({ beauty: 4 }))).toContain(weak);
    expect(said(good, ending({ flaw: 'faces very dark' }))).toContain(`${weak} (faces very dark)`);
  });

  it('comes close to people who are far away, as far as the picture stays sharp', () => {
    const far = { ...facts, moments: moments.map(item => ({ ...item, people: ['one'], box: { left: 0.4, top: 0.4, right: 0.5, bottom: 0.55 } })) }, close = { ...good, shots: good.shots.map(item => ({ ...item, pictures: [{ ...item.pictures[0]!, closer: true }] })) };
    expect(said(good, far)).toContain('People are small in shots 1, 2');
    expect(said(close, far)).not.toContain('People are small');
    const zoom = (width: number, height: number): number => directReel(close, { ...far, clips: clips.map(item => ({ ...item, width, height })) }).reel!.shots[0]!.pictures[0]!.zoom;
    expect(zoom(3840, 2160)).toBe(2.2);
    expect(zoom(1920, 1080)).toBe(1.22);
  });

  it('asks of every approach only what it can give', () => {
    for (const approach of REEL_APPROACHES) {
      expect(approach.usual[0]).toBeGreaterThanOrEqual(approach.shortest);
      // Nothing here is about one kind of footage.
      expect(`${approach.name} ${approach.hint} ${approach.recipe}`).not.toMatch(/\b(?:gym|bench|rep|dumbbell|lift)\b/iu);
    }
  });
});

describe('a directed reel as an edit', () => {
  const at = '2026-12-31T00:00:00.000Z', assets: readonly MediaAsset[] = [...clips.map(item => ({ id: item.assetId, displayName: item.name, projectRelativePath: `assets/${item.assetId}/original.mp4`, kind: 'video' as const, mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: item.durationMs, width: item.width, height: item.height }, createdAt: at, updatedAt: at })),
    { id: 'song', displayName: 'song', projectRelativePath: 'assets/song/original.mp3', kind: 'audio', mimeType: 'audio/mpeg', byteLength: 1, metadata: { durationMs: 120_000 }, createdAt: at, updatedAt: at }];
  const empty: TimelineDocument = { schemaVersion: 3, transitions: [], tracks: [] }, id = '12345678-0000-0000-0000-000000000000';

  it('is built from ordinary clips, scene changes, panels and a song that steps back', () => {
    const shots = good.shots.map((item, index) => index === 2 ? { ...item, join: 'slideLeft' as const } : index === 4 ? shot('M5', { beats: 8, layout: 'thirds', join: 'slideUp', pictures: ['M5', 'M9', 'M10'].map(name => ({ moment: name, fromSeconds: 3, closer: false })) }) : index === 5 ? { ...item, hear: 'alone' as const } : item);
    const { reel } = directReel({ ...good, shots }, { ...facts, seconds: 34 }), made = compileDirection(reel!, id, empty, assets, { assetId: 'song' });
    if (!made.success) throw new Error(made.error);
    const { tracks, transitions } = made.timeline, whole = tracks.find(track => track.name === 'Reel')!, panels = tracks.filter(track => track.name.startsWith('Panel')), music = tracks.find(track => track.kind === 'audio')!;
    expect(transitions).toEqual([expect.objectContaining({ type: 'slideLeft' })]);
    expect(panels.flatMap(track => track.clips)).toHaveLength(3);
    expect(panels.flatMap(track => track.clips).every(item => item.effects.panel?.enter)).toBe(true);
    // The picture before stays below the panels until they have arrived.
    expect(clipTimelineEndMs(whole.clips[3]!) - reel!.shots[4]!.startMs).toBe(700);
    expect(music.clips).toHaveLength(2);
    expect(made.timeline.output).toEqual({ width: 1920, height: 1080 });
    expect(JSON.stringify(compileDirection(reel!, id, empty, assets, { assetId: 'song' }))).toBe(JSON.stringify(made));
  });

  it('lets a picture stand still on somebody and go on from there', () => {
    const shots = good.shots.map((item, index) => index === 3 ? { ...item, hold: 'stop' as const } : item), { reel, problems } = directReel({ ...good, shots }, facts), { hold, startMs, endMs, pictures } = reel!.shots[3]!;
    expect(problems.map(problem => problem.text).join()).not.toContain('nothing in it is remembered');
    expect(hold).toMatchObject({ ms: 1_000, sourceMs: 5_000 });
    expect(hold!.atMs % 500).toBe(0);
    expect(pictures[0]!.sourceEndMs - pictures[0]!.sourceStartMs).toBe(endMs - startMs - 1_000);
    const image: MediaAsset = { id: 'still', displayName: 'Still 1', projectRelativePath: 'assets/still/original.png', kind: 'image', mimeType: 'image/png', byteLength: 1, metadata: { durationMs: 4_000, width: 1920, height: 1080 }, createdAt: at, updatedAt: at };
    const made = compileDirection(reel!, id, empty, [...assets, image], { assetId: 'song' }, false, new Map([['s4', 'still']]));
    if (!made.success) throw new Error(made.error);
    const parts = made.timeline.tracks.find(track => track.name === 'Reel')!.clips.filter(item => item.timelineStartMs >= startMs && item.timelineStartMs < endMs);
    expect(parts.map(item => [item.assetId, item.timelineStartMs, clipTimelineEndMs(item)])).toEqual([['c4', startMs, hold!.atMs], ['still', hold!.atMs, hold!.atMs + 1_000], ['c4', hold!.atMs + 1_000, endMs]]);
    // A draft that is only looked at has no still yet, and no hole either.
    const draft = compileDirection(reel!, id, empty, assets, null);
    expect(draft.success && draft.timeline.tracks.find(track => track.name === 'Reel')!.clips.every((item, index, all) => index === 0 || Math.abs(clipTimelineEndMs(all[index - 1]!) - item.timelineStartMs) < 2)).toBe(true);
    // Little is left after a long stop, less than a clip can be stretched over.
    const [picture] = pictures, tight = { ...reel!, shots: reel!.shots.map(item => item.id === 's4' ? { ...item, hold: { ...hold!, ms: endMs - hold!.atMs - 300 }, pictures: [{ ...picture!, sourceEndMs: hold!.sourceMs + 300 }] } : item) };
    for (const drawn of [compileDirection(tight, id, empty, assets, null), compileDirection(tight, id, empty, [...assets, image], null, false, new Map([['s4', 'still']]))]) {
      if (!drawn.success) throw new Error(drawn.error);
      expect(drawn.timeline.tracks.find(track => track.name === 'Reel')!.clips.every((item, index, all) => index === 0 || Math.abs(clipTimelineEndMs(all[index - 1]!) - item.timelineStartMs) < 2)).toBe(true);
    }
  });

  it('asks for one thing that is remembered', () => {
    expect(said(good)).toContain('nothing in it is remembered');
    expect(said({ ...good, approach: 'quiet' })).not.toContain('nothing in it is remembered');
  });

  it('fills every layout without a gap in both shapes', () => {
    for (const layout of Object.values(LAYOUTS)) for (const cells of [layout.wide, layout.tall]) expect(cells.reduce((sum, [, , width, height]) => sum + width! * height!, 0)).toBeCloseTo(1);
  });
});

describe('what the page and the chat may ask for', () => {
  it('takes a directed reel with an approach and a shape', () => {
    const base = { projectId: 'p', templateId: REEL_DIRECTED };
    expect(parseReelTemplateStart({ ...base, approach: 'quiet', shape: 'tall', seconds: 45 })).not.toBeNull();
    expect(parseReelTemplateStart({ ...base, approach: 'loud' })).toBeNull();
    expect(parseReelTemplateStart({ ...base, shape: 'round' })).toBeNull();
    expect(pulse('none', 120, 10_000).beatsMs[2]).toBe(1_000);
  });
});
