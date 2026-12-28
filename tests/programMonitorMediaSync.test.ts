import { describe, expect, it, vi } from 'vitest';

import {
  createTimelineMediaFollower,
  syncTimelineMediaPlayback,
  syncTimelineMediaTime,
  syncTimelineMediaVolume,
  type TimelineMediaEffectsElement,
  type TimelineMediaElement
} from '../src/renderer/src/editor/programMonitorMediaSync';

class FakeTimelineMediaElement implements TimelineMediaElement {
  currentTime: number;
  pauseCalls = 0;
  playCalls = 0;

  constructor(
    currentTime = 0,
    private readonly playImplementation: () => Promise<void> = () => Promise.resolve()
  ) {
    this.currentTime = currentTime;
  }

  pause(): void {
    this.pauseCalls += 1;
  }

  play(): Promise<void> {
    this.playCalls += 1;
    return this.playImplementation();
  }
}

class FakeTimelineMediaEffectsElement extends FakeTimelineMediaElement implements TimelineMediaEffectsElement {
  constructor(
    currentTime = 0,
    readonly initialVolume = 1
  ) {
    super(currentTime);
    this.volume = initialVolume;
  }

  volume: number;
}

describe('program monitor media synchronization', () => {
  it('does nothing when media is null', () => {
    const onPlayRejected = vi.fn();

    expect(() => syncTimelineMediaTime(null, 1_000)).not.toThrow();
    expect(() => syncTimelineMediaPlayback({ media: null, shouldPlay: true, onPlayRejected })).not.toThrow();
    expect(onPlayRejected).not.toHaveBeenCalled();
  });

  it('does not seek when source time is null', () => {
    const media = new FakeTimelineMediaElement(3);

    syncTimelineMediaTime(media, null);

    expect(media.currentTime).toBe(3);
  });

  it('does not seek when drift is exactly 0.08 seconds', () => {
    const media = new FakeTimelineMediaElement();

    syncTimelineMediaTime(media, 80);

    expect(media.currentTime).toBe(0);
  });

  it('seeks when drift is greater than 0.08 seconds', () => {
    const media = new FakeTimelineMediaElement();

    syncTimelineMediaTime(media, 81);

    expect(media.currentTime).toBe(0.081);
  });

  it('plays media when playback should continue', () => {
    const media = new FakeTimelineMediaElement();

    syncTimelineMediaPlayback({ media, shouldPlay: true, onPlayRejected: vi.fn() });

    expect(media.playCalls).toBe(1);
    expect(media.pauseCalls).toBe(0);
  });

  it('pauses media when playback should stop', () => {
    const media = new FakeTimelineMediaElement();

    syncTimelineMediaPlayback({ media, shouldPlay: false, onPlayRejected: vi.fn() });

    expect(media.pauseCalls).toBe(1);
    expect(media.playCalls).toBe(0);
  });

  it('reports an asynchronously rejected play request', async () => {
    const playError = new Error('Playback rejected.');
    const media = new FakeTimelineMediaElement(0, () => Promise.reject(playError));
    const onPlayRejected = vi.fn();

    syncTimelineMediaPlayback({ media, shouldPlay: true, onPlayRejected });
    await Promise.resolve();

    expect(onPlayRejected).toHaveBeenCalledTimes(1);
  });

  it('reports a synchronously thrown play request without rethrowing', () => {
    const media = new FakeTimelineMediaElement(0, () => {
      throw new Error('Playback threw.');
    });
    const onPlayRejected = vi.fn();

    expect(() => syncTimelineMediaPlayback({ media, shouldPlay: true, onPlayRejected })).not.toThrow();
    expect(onPlayRejected).toHaveBeenCalledTimes(1);
  });

  describe('following the playhead while playing', () => {
    class CountingMedia extends FakeTimelineMediaElement {
      seeks = 0;
      playbackRate = 1;
      seeking = false;
      private seconds: number;
      constructor(seconds: number) {
        super();
        this.seconds = seconds;
        Object.defineProperty(this, 'currentTime', {
          get: () => this.seconds,
          set: (value: number) => { this.seeks += 1; this.seconds = value; }
        });
      }
      run(ms: number): void { this.seconds += ms / 1_000 * this.playbackRate; }
    }

    it('catches up a late start with speed and never seeks', () => {
      const media = new CountingMedia(9.7), follow = createTimelineMediaFollower();
      media.run(0);
      follow(media, { sourceTimeMs: 9_700, speed: 1, playing: true }, 0);
      for (let ms = 100; ms <= 5_000; ms += 100) {
        // The first 300 ms pass before the picture moves.
        if (ms > 300) media.run(100);
        follow(media, { sourceTimeMs: 9_700 + ms, speed: 1, playing: true }, ms);
      }
      expect(media.seeks).toBe(0);
      expect(Math.abs(media.currentTime - 14.7)).toBeLessThanOrEqual(0.06);
      expect(media.playbackRate).toBeLessThanOrEqual(1.05);
    });

    it('plays slow motion at the speed of the clip instead of pulling it back', () => {
      const media = new CountingMedia(49.167), follow = createTimelineMediaFollower();
      follow(media, { sourceTimeMs: 49_167, speed: 0.5, playing: true }, 0);
      expect(media.playbackRate).toBe(0.5);
      for (let ms = 100; ms <= 1_400; ms += 100) {
        media.run(100);
        follow(media, { sourceTimeMs: 49_167 + ms / 2, speed: 0.5, playing: true }, ms);
      }
      expect(media.seeks).toBe(0);
    });

    it('seeks at once for a short cut inside one file, and exactly while paused', () => {
      const media = new CountingMedia(1), follow = createTimelineMediaFollower();
      follow(media, { sourceTimeMs: 1_000, speed: 1, playing: true }, 0);
      media.run(100);
      follow(media, { sourceTimeMs: 1_400, speed: 1, playing: true }, 100);
      expect([media.seeks, media.currentTime]).toEqual([1, 1.4]);
      follow(media, { sourceTimeMs: 1_550, speed: 1, playing: false }, 200);
      expect([media.seeks, media.currentTime]).toEqual([2, 1.55]);
    });

    it('seeks over a short left-out part instead of playing through it', () => {
      const media = new CountingMedia(1), follow = createTimelineMediaFollower();
      follow(media, { sourceTimeMs: 1_000, speed: 1, playing: true, stretch: 0 }, 0);
      media.run(30);
      follow(media, { sourceTimeMs: 1_090, speed: 1, playing: true, stretch: 1 }, 30);
      expect([media.seeks, media.currentTime]).toEqual([1, 1.09]);
    });

    it('gives a seek time to land before trying again', () => {
      const media = new CountingMedia(0), follow = createTimelineMediaFollower();
      follow(media, { sourceTimeMs: 0, speed: 1, playing: true }, 0);
      for (let ms = 100; ms <= 1_500; ms += 100) follow(media, { sourceTimeMs: ms, speed: 1, playing: true }, ms);
      expect(media.seeks).toBe(1);
    });
  });

  it('syncs clip volume to media elements and ignores null inputs', () => {
    const media = new FakeTimelineMediaEffectsElement(0, 1);

    syncTimelineMediaVolume({ media, volume: 0.25 });
    syncTimelineMediaVolume({ media: null, volume: 0.5 });
    syncTimelineMediaVolume({ media, volume: null });

    expect(media.volume).toBe(0.25);
  });
});
