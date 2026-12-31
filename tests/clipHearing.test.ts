import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadHearing } from '../src/features/reels/main/clipHearingWorker';
import { describeSounds, shareOf, SOUND_KINDS, soundSpans, type SoundKind } from '../src/features/reels/shared/clipSounds';

const scores = (over: Partial<Record<SoundKind, readonly number[]>>, length: number): Record<SoundKind, readonly number[]> => Object.fromEntries(SOUND_KINDS.map(kind => [kind, over[kind] ?? Array.from({ length }, () => 0)])) as Record<SoundKind, readonly number[]>;

describe('what is heard in a clip', () => {
  it('joins talk over a short pause and forgets a single cough', () => {
    const talk = [0, 0.6, 0.7, 0, 0.5, 0.6, 0, 0, 0, 0, 0, 0.1, 0, 0];
    expect(soundSpans(scores({ talk }, 14), 7_000)).toEqual([{ kind: 'talk', fromMs: 720, toMs: 3_120 }]);
  });

  it('takes music that is covered by talk for a moment as going on', () => {
    const music = [0.8, 0.9, 0.7, 0, 0, 0.6, 0.8, 0.9, 0.8, 0.7], [span] = soundSpans(scores({ music }, 10), 5_200);
    expect(span).toMatchObject({ kind: 'music', fromMs: 0 });
    expect(shareOf('music', [span!], 0, 5_000)).toBeGreaterThan(0.95);
  });

  it('says it in words, and gives talk to its end so that nobody is cut off', () => {
    const spans = [{ kind: 'talk' as const, fromMs: 2_000, toMs: 6_500 }, { kind: 'music' as const, fromMs: 0, toMs: 20_000 }, { kind: 'laughter' as const, fromMs: 15_000, toMs: 16_000 }];
    expect(describeSounds(spans, 1_000, 5_000)).toBe('talk 2.0-6.5 s; music of its own all the time');
    expect(describeSounds(undefined, 0, 5_000)).toBe('');
  });

  it.each([true, false])('runs the network that comes with the app, native %s', async native => {
    const hear = await loadHearing(join(import.meta.dirname, '../resources/sound-model/yamnet.onnx'), native), rate = 16_000;
    // Four chords with a steady beat, and a second of nothing.
    const chords = [[262, 330, 392], [220, 262, 330], [175, 220, 262], [196, 247, 294]], song = Float32Array.from({ length: rate * 6 }, (_, index) => {
      const at = index / rate, beat = at % 0.5, chord = chords[Math.floor(at / 1.5) % 4]!;
      return chord.reduce((sum, tone) => sum + Math.sin(2 * Math.PI * tone * at) + 0.4 * Math.sin(4 * Math.PI * tone * at), 0) * 0.08 * Math.exp(-beat * 3) + Math.sin(2 * Math.PI * 60 * at) * Math.exp(-beat * 18) * 0.5;
    });
    const heard = await hear(song), quiet = await hear(new Float32Array(rate));
    expect(Math.max(...heard.music)).toBeGreaterThan(0.3);
    expect(Math.max(...heard.talk)).toBeLessThan(0.2);
    expect(quiet.talk).toHaveLength(quiet.music.length);
    expect(Math.max(...quiet.music, ...quiet.talk)).toBeLessThan(0.14);
  }, 30_000);
});
