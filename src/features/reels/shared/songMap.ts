import { LEVEL_HOP_MS, QUIET_LEAD_MS } from '../../../shared/audioRhythm';

/**
 * A song as an editor hears it: its beats in bars, where it gets louder or quieter, and the places from which a reel can
 * start. Without a song the same shape holds a steady pulse, so shots are measured the same way with and without music.
 */
export type SongTurn = { /** Beats after the start. */ readonly afterBeats: number; /** How much louder it gets there, in dB. Below nothing is quieter. */ readonly db: number };
export type SongEntry = { readonly id: string; /** Which beat of the song it is. */ readonly beat: number; readonly atMs: number; readonly turns: readonly SongTurn[]; /** Its level over the next minute, one value for every two bars, in dB against the whole song. */ readonly levels: readonly number[]; /** The song's own beginning. */ readonly opening?: true };
export type SongMap = { readonly kind: 'song' | 'beat' | 'none'; readonly bpm: number; readonly beatsMs: readonly number[]; readonly songMs: number; readonly entries: readonly SongEntry[]; /** How loud its louder parts are, in dB of full scale. */ readonly db?: number | undefined };

const BAR = 4, MOST_ENTRIES = 8, AHEAD_MS = 75_000;
/** A change of this many dB between the four bars before and the four after is heard as a new part. */
const NEW_PART_DB = 2.5, RISE_DB = 3.5;

/** Half and double time read the same to a listener. In the middle, a beat is a useful measure for a shot. */
function evenBeats(beatsMs: readonly number[], bpm: number): { readonly beatsMs: readonly number[]; readonly bpm: number } {
  if (bpm < 85) return { bpm: bpm * 2, beatsMs: beatsMs.flatMap((at, index) => index + 1 < beatsMs.length ? [at, Math.round((at + beatsMs[index + 1]!) / 2)] : [at]) };
  if (bpm > 170) return { bpm: bpm / 2, beatsMs: beatsMs.filter((_, index) => index % 2 === 0) };
  return { bpm, beatsMs };
}

export function songMap(song: { readonly bpm: number; readonly beatsMs: readonly number[]; readonly songMs: number; readonly energy: { readonly bass: readonly number[]; readonly full: readonly number[] } }): SongMap {
  const { bpm, beatsMs } = evenBeats(song.beatsMs, song.bpm), { full, bass } = song.energy;
  const mean = (levels: readonly number[], fromMs: number, toMs: number): number => {
    const part = levels.slice(Math.max(0, Math.round(fromMs / LEVEL_HOP_MS)), Math.max(1, Math.round(toMs / LEVEL_HOP_MS)));
    return part.reduce((sum, value) => sum + value, 0) / Math.max(1, part.length);
  };
  const usual = [full, bass].map(levels => mean(levels, 0, levels.length * LEVEL_HOP_MS) || 1e-9), level = (fromMs: number, toMs: number): number =>
    [full, bass].reduce((sum, levels, index) => sum + Math.max(-30, 10 * Math.log10(mean(levels, fromMs, toMs) / usual[index]! + 1e-9)), 0) / 2;
  // The bass drum comes in on the first beat of a bar more often than anywhere else.
  const heard = beatsMs.filter(at => at < full.length * LEVEL_HOP_MS), hit = (at: number): number => Math.max(0, mean(bass, at, at + 90) - mean(bass, at - 90, at));
  const first = [0, 1, 2, 3].reduce((best, phase) => { const sum = (from: number): number => heard.reduce((total, at, index) => index % BAR === from ? total + hit(at) : total, 0); return sum(phase) > sum(best) * 1.05 ? phase : best; }, 0);
  const bars = heard.flatMap((at, index) => index % BAR === first && index + BAR < heard.length ? [{ beat: index, atMs: at, db: level(at, heard[index + BAR]!) }] : []);
  const around = (index: number): number => {
    const part = (from: number, to: number): number => { const list = bars.slice(Math.max(0, from), to); return list.reduce((sum, bar) => sum + bar.db, 0) / Math.max(1, list.length); };
    return index === 0 ? 0 : part(index, index + 4) - part(index - 4, index);
  };
  const change = bars.map((_, index) => around(index)), turns = bars.flatMap((bar, index) => {
    const strength = Math.abs(change[index]!), near = change.slice(Math.max(0, index - 3), index + 4);
    // The sharpest bar of a slow rise is where the new part starts.
    return strength >= NEW_PART_DB && near.every(other => Math.abs(other) <= strength) ? [{ ...bar, change: change[index]!, index }] : [];
  });
  const opening = bars.findIndex(bar => bar.db > -14), starts = new Map<number, true | undefined>();
  if (opening >= 0) starts.set(opening, true);
  for (const turn of turns) {
    if (turn.db > -8) starts.set(turn.index, undefined);
    // A run-up of four or eight bars lets a rise come somewhere in the reel instead of at its start.
    if (turn.change >= RISE_DB) for (const before of [16, 8, 4]) if (turn.index - before >= 0) starts.set(turn.index - before, starts.get(turn.index - before));
  }
  const entries = [...starts].map(([index, isOpening]) => ({ index, isOpening, bar: bars[index]! })).filter(({ index, bar }) => {
    if (song.songMs - bar.atMs < 20_000) return false;
    let quietMs = 0;
    for (let at = index; at < bars.length && bars[at]!.db < -9; at += 1) quietMs += (bars[at + 1]?.atMs ?? bars[at]!.atMs) - bars[at]!.atMs;
    return quietMs <= QUIET_LEAD_MS;
  }).map(({ index, isOpening, bar }) => ({
    bar, ...(isOpening ? { opening: true as const } : {}),
    turns: turns.filter(turn => turn.index > index && turn.atMs - bar.atMs <= AHEAD_MS).map(turn => ({ afterBeats: turn.beat - bar.beat, db: Math.round(turn.change) })),
    levels: Array.from({ length: Math.min(20, Math.floor((bars.length - index) / 2)) }, (_, step) => Math.round((bars[index + step * 2]!.db + bars[index + step * 2 + 1]!.db) / 2))
  }));
  // The song's own opening first, then the places from which something happens within the reel.
  const worth = (entry: typeof entries[number]): number => (entry.opening ? 100 : 0) + Math.max(0, ...entry.turns.filter(turn => turn.afterBeats >= 12 && turn.afterBeats <= 110).map(turn => turn.db)) - entry.bar.atMs / 60_000;
  const kept = [...entries].sort((left, right) => worth(right) - worth(left)).slice(0, MOST_ENTRIES).sort((left, right) => left.bar.atMs - right.bar.atMs);
  const listed = kept.length ? kept : [{ bar: { beat: 0, atMs: heard[0] ?? 0, db: 0 }, turns: [], levels: [], opening: true as const }];
  const loud = [...full].sort((left, right) => right - left), third = loud.slice(0, Math.max(1, Math.ceil(loud.length / 3)));
  return { kind: 'song', db: Math.round(10 * Math.log10(third.reduce((sum, value) => sum + value, 0) / third.length + 1e-9)), bpm, beatsMs, songMs: song.songMs, entries: listed.map(({ bar, ...entry }, index) => ({ id: `S${index + 1}`, beat: bar.beat, atMs: bar.atMs, ...entry })) };
}

/** A pulse to measure shots with, for a built-in beat or for no music at all. */
export function pulse(kind: 'beat' | 'none', bpm: number, forMs: number): SongMap {
  const beatMs = 60_000 / bpm;
  return { kind, bpm, songMs: Infinity, beatsMs: Array.from({ length: Math.ceil(forMs / beatMs) + 2 }, (_, index) => Math.round(index * beatMs)), entries: [{ id: 'S1', beat: 0, atMs: 0, turns: [], levels: [], opening: true }] };
}

/** The song in lines that a model can choose from. */
export function describeSong(map: SongMap): string {
  if (map.kind !== 'song') return '';
  return map.entries.map(({ id, atMs, turns, levels, opening }) => `${id} | from ${Math.floor(atMs / 60_000)}:${String(Math.floor(atMs / 1000) % 60).padStart(2, '0')}${opening ? ', the beginning of the song' : ''} | ${turns.length ? turns.map(({ afterBeats, db }) => `${db > 0 ? 'louder' : 'quieter'} by ${Math.abs(db)} dB after ${afterBeats} beats`).join(', ') : 'no clear change'} | level every 8 beats: ${levels.join(' ')}`).join('\n');
}
