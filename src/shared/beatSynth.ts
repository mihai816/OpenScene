import type { ReelSoundId } from './reelTemplates';

/**
 * A plain backing beat made from arithmetic, so a reel has sound that lands on
 * its cuts and belongs to nobody. It is a starting point: people who post with a
 * song from the app they post to can remove the track and the cuts still fit
 * anything at the same tempo.
 */
export const BEAT_RATE = 48_000;
export type BeatPlan = { readonly sound: ReelSoundId; readonly bpm: number; readonly durationMs: number; readonly dropMs: number; /** Moments to mark with a sweep into a hit. */ readonly accents?: readonly number[] };

const TAU = Math.PI * 2;
const note = (semitones: number, root: number): number => root * 2 ** (semitones / 12);

/** `id` marks a wave with no memory, which is the same each time it is played. */
type Wave = ((t: number) => number) & { readonly id?: string };
const same = (id: string, wave: (t: number) => number): Wave => Object.assign(wave, { id });

class Mix {
  readonly left: Float32Array; readonly right: Float32Array;
  constructor(readonly length: number) { this.left = new Float32Array(length); this.right = new Float32Array(length); }
  /** Notes that sound the same every time are worked out once. */
  private readonly notes = new Map<string, Float32Array>();
  private samples(wave: Wave, count: number): Float32Array {
    const key = wave.id && `${wave.id}:${count}`, known = key ? this.notes.get(key) : undefined;
    if (known) return known;
    const made = new Float32Array(count);
    for (let index = 0; index < count; index += 1) made[index] = wave(index / BEAT_RATE);
    if (key) this.notes.set(key, made);
    return made;
  }
  /** `wave` is given seconds since the start of the note. */
  add(atSeconds: number, seconds: number, gain: number, wave: Wave, pan = 0): void {
    const from = Math.round(atSeconds * BEAT_RATE), whole = Math.round(seconds * BEAT_RATE), count = Math.min(whole, this.length - from), note = this.samples(wave, whole);
    const [l, r] = [gain * Math.min(1, 1 - pan), gain * Math.min(1, 1 + pan)];
    for (let index = Math.max(0, -from); index < count; index += 1) {
      const value = note[index]!; this.left[from + index]! += value * l; this.right[from + index]! += value * r;
    }
  }
}

/** Noise that is the same every time. */
function noise(seed: number): () => number { let state = seed >>> 0 || 1; return () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 2_147_483_648 - 1; }; }
const fall = (t: number, seconds: number): number => Math.exp(-t / seconds);
/** Noise with the low end taken out. */
function hiss(seed: number, smooth: number): (t: number) => number { const next = noise(seed); let low = 0; return () => { const value = next(); low += (value - low) * smooth; return value - low; }; }

const kick = (hard: number): Wave => same(`kick${hard}`, t => Math.tanh((Math.sin(TAU * (48 * t + 7.5 * (1 - Math.exp(-t * 32)))) * fall(t, 0.16) + (t < 0.004 ? 0.5 : 0)) * hard));
const clap = (seed: number): ((t: number) => number) => { const wash = hiss(seed, 0.35); return t => wash(t) * ((t < 0.011 ? 0.7 : 0) + (t >= 0.011 && t < 0.022 ? 0.8 : 0) + (t >= 0.022 ? fall(t - 0.022, 0.09) : 0)); };
const hat = (seed: number, seconds: number): ((t: number) => number) => { const wash = hiss(seed, 0.7); return t => wash(t) * fall(t, seconds); };
const cowbell = (pitch: number): Wave => same(`bell${pitch}`, t => Math.tanh((Math.sign(Math.sin(TAU * pitch * t)) + Math.sign(Math.sin(TAU * pitch * 1.504 * t))) * 0.55 * (0.75 * fall(t, 0.05) + 0.35 * fall(t, 0.22))));
const bass = (pitch: number, drive: number, seconds: number): Wave => same(`bass${pitch}:${drive}:${seconds}`, t => Math.tanh(Math.sin(TAU * pitch * t + 0.4 * fall(t, 0.03)) * drive) * Math.min(1, t * 400) * fall(t, seconds));
const pluck = (pitch: number): Wave => same(`pluck${pitch}`, t => (Math.sin(TAU * pitch * t) + 0.4 * Math.sin(TAU * pitch * 2 * t) * fall(t, 0.08) + 0.15 * Math.sin(TAU * pitch * 3 * t) * fall(t, 0.04)) * fall(t, 0.28) * Math.min(1, t * 500));

function riser(mix: Mix, from: number, to: number, gain: number): void {
  const wash = noise(77), span = to - from; let low = 0, phase = 0;
  if (span > 0.2) mix.add(from, span, gain, t => { const part = t / span; low += (wash() - low) * (0.02 + 0.5 * part * part); phase += TAU * (180 + 900 * part * part) / BEAT_RATE; return (low * 0.8 + Math.sin(phase) * 0.12) * part ** 1.8; });
}
function impact(mix: Mix, at: number, gain: number): void {
  const wash = hiss(5, 0.15);
  mix.add(at, 1.6, gain, t => Math.sin(TAU * (38 * t + 5 * (1 - Math.exp(-t * 14)))) * fall(t, 0.45) + wash(t) * 0.35 * fall(t, 0.3));
}

const PHONK = [0, null, 0, 3, null, 0, null, -2, 0, null, 5, 3, null, 0, -2, null] as const;
const CHORDS = [[0, 4, 7, 11], [-3, 0, 4, 7], [-7, -3, 0, 5], [-5, -1, 2, 7]] as const;

export function renderBeat(plan: BeatPlan): { readonly left: Float32Array; readonly right: Float32Array } {
  const seconds = plan.durationMs / 1000, beat = 60 / plan.bpm, drop = plan.dropMs / 1000, mix = new Mix(Math.ceil(seconds * BEAT_RATE)), beats = Math.ceil(seconds / beat - 1e-6);
  const dropBeat = Math.round(drop / beat);
  if (dropBeat > 0) riser(mix, Math.max(0, drop - 4 * beat), drop, plan.sound === 'sunny' ? 0.25 : 0.5);
  if (plan.sound !== 'sunny') { impact(mix, 0, 0.5); }
  impact(mix, drop, plan.sound === 'sunny' ? 0.35 : 0.8);
  for (let index = 0; index < beats; index += 1) {
    const at = index * beat, full = index >= dropBeat, inBar = (((index - dropBeat) % 4) + 4) % 4, bar = Math.floor((index - dropBeat) / 4);
    if (plan.sound === 'phonk') {
      for (let step = 0; step < 4; step += 1) {
        const tone = PHONK[((index - dropBeat) * 4 + step + 1600) % 16];
        if (tone !== null && tone !== undefined) mix.add(at + step * beat / 4, 0.4, full ? 0.2 : 0.22, cowbell(note(tone + (bar % 4 === 3 ? 1 : 0), 587)), step % 2 ? 0.15 : -0.15);
      }
      if (!full) {
        // Half the band, not a whisper: the first two seconds decide whether someone stays.
        mix.add(at, 0.35, 0.5, kick(1.8));
        mix.add(at, beat * 0.9, 0.26, bass(note(0, 49), 1.8, 0.35));
        mix.add(at + beat / 2, 0.06, 0.12, hat(index + 15, 0.03), 0.2);
        continue;
      }
      mix.add(at, 0.4, 0.75, kick(3));
      if (inBar % 2 === 1) mix.add(at, 0.3, 0.42, clap(index + 11));
      for (const step of [0, 0.5]) mix.add(at + step * beat, 0.08, step ? 0.2 : 0.1, hat(index * 2 + step * 2 + 31, step ? 0.045 : 0.02), 0.2);
      if (inBar === 3) for (const step of [0.5, 0.67, 0.83]) mix.add(at + step * beat, 0.05, 0.12, hat(index + 90 + step * 10, 0.02), -0.25);
      mix.add(at + beat / 2, beat * 0.5, 0.42, bass(note(bar % 4 === 3 ? -2 : 0, 49), 3.2, 0.22));
      if (inBar === 0) mix.add(at + beat * 0.02, beat * 1.4, 0.36, bass(note(bar % 4 === 3 ? -2 : 0, 49), 2.4, 0.4));
    } else if (plan.sound === 'tension') {
      if (!full) {
        // A heartbeat that doubles as the drop gets close.
        const near = dropBeat - index;
        for (const step of near <= 4 ? [0, 0.5] : [0]) { mix.add(at + step * beat, 0.35, 0.7, kick(1.4)); mix.add(at + (step + 0.17) * beat, 0.3, 0.28, kick(1.1)); }
        for (let step = 0; step < 2; step += 1) mix.add(at + step * beat / 2, 0.06, 0.05 + 0.08 * index / Math.max(1, dropBeat), hat(index * 2 + step + 3, 0.02), step ? 0.3 : -0.3);
        mix.add(at, beat, 0.18, t => Math.tanh(Math.sin(TAU * 55 * t) * 2 + Math.sin(TAU * 55.4 * t)) * 0.8);
        continue;
      }
      mix.add(at, 0.4, 0.8, kick(2.6));
      if (inBar % 2 === 1) mix.add(at, 0.35, 0.45, clap(index + 7));
      mix.add(at + beat / 2, 0.07, 0.2, hat(index + 40, 0.05));
      for (const step of [0.5, 0.75]) mix.add(at + step * beat, beat * 0.25, 0.4, bass(note([0, 0, -4, -2][((bar % 4) + 4) % 4]!, 55), 3, 0.16));
      mix.add(at, beat * 0.9, 0.09, t => { const root = note([0, 0, -4, -2][((bar % 4) + 4) % 4]!, 220); return (((root * t) % 1) + ((root * 1.498 * t) % 1) + ((root * 2.005 * t) % 1) - 1.5) * Math.min(1, t / (beat * 0.45)); });
    } else {
      const chord = CHORDS[((bar % 4) + 4) % 4]!;
      for (const [step, tone] of [[0, 0], [0.5, 2], [1, 1], [1.5, 3]] as const) if (index % 2 === 0) mix.add(at + step * beat, 0.8, full ? 0.17 : 0.22, pluck(note(chord[tone]! + 12, 261.6)), step % 1 ? 0.35 : -0.35);
      if (inBar === 0) for (const [voice, tone] of chord.entries()) mix.add(at, beat * 4, 0.045, t => Math.sin(TAU * note(tone, 261.6) * t + 0.3 * Math.sin(TAU * 0.7 * t)) * Math.min(1, t * 6) * Math.min(1, (beat * 4 - t) * 6), voice % 2 ? 0.4 : -0.4);
      if (!full) { mix.add(at, 0.06, 0.08, hat(index + 5, 0.03)); continue; }
      mix.add(at, 0.35, 0.6, kick(1.7));
      if (inBar % 2 === 1) mix.add(at, 0.25, 0.26, clap(index + 21));
      mix.add(at + beat / 2, 0.09, 0.16, hat(index + 61, 0.06), 0.15);
      mix.add(at + beat / 2, beat * 0.5, 0.32, bass(note(chord[0], 65.4), 1.6, 0.25)); if (inBar % 2 === 0) mix.add(at, beat * 0.45, 0.28, bass(note(chord[0], 65.4), 1.6, 0.25));
    }
  }
  for (const [index, accentMs] of (plan.accents ?? []).entries()) {
    const at = accentMs / 1000, lead = Math.min(0.22, at), sweep = hiss(index + 400, 0.25);
    if (lead > 0.05) mix.add(at - lead, lead, 0.3, t => sweep(t) * (t / lead) ** 2.5, index % 2 ? 0.4 : -0.4);
    mix.add(at, 0.5, 0.4, t => Math.sin(TAU * (62 * t + 4 * (1 - Math.exp(-t * 24)))) * fall(t, 0.13) + (Math.sin(TAU * 1_870 * t) + 0.6 * Math.sin(TAU * 2_953 * t)) * 0.22 * fall(t, 0.09));
  }
  // Phone speakers hardly play the deep end, so what lies above it carries the beat there. Without this lift a reel sounds thin and far away.
  const step = 1 - Math.exp(-TAU * 220 / BEAT_RATE);
  for (const side of [mix.left, mix.right]) { let low = 0; for (let index = 0; index < side.length; index += 1) { const value = side[index]!; low += (value - low) * step; side[index] = low * 0.8 + (value - low) * 2; } }
  // Soft limit, and no click at either end.
  const edge = Math.round(0.008 * BEAT_RATE);
  for (const side of [mix.left, mix.right]) for (let index = 0; index < side.length; index += 1) side[index] = Math.tanh(side[index]! * 1.1) * 0.9 * Math.min(1, index / edge, (side.length - index) / edge);
  return mix;
}

/** 16-bit stereo WAV. */
export function beatWav(plan: BeatPlan): Uint8Array {
  const { left, right } = renderBeat(plan), bytes = new Uint8Array(44 + left.length * 4), view = new DataView(bytes.buffer);
  const word = (at: number, text: string): void => { for (let index = 0; index < 4; index += 1) view.setUint8(at + index, text.charCodeAt(index)); };
  word(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); word(8, 'WAVE'); word(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true);
  view.setUint32(24, BEAT_RATE, true); view.setUint32(28, BEAT_RATE * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true); word(36, 'data'); view.setUint32(40, left.length * 4, true);
  for (let index = 0; index < left.length; index += 1) { view.setInt16(44 + index * 4, Math.round(left[index]! * 32_767), true); view.setInt16(46 + index * 4, Math.round(right[index]! * 32_767), true); }
  return bytes;
}
