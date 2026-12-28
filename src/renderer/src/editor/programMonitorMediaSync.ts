export interface TimelineMediaElement {
  currentTime: number;
  playbackRate?: number;
  readonly seeking?: boolean;
  pause(): void;
  play(): Promise<void>;
}

export interface TimelineMediaEffectsElement extends TimelineMediaElement {
  volume: number;
}

type TimelineMediaPlaybackSyncInput = {
  readonly media: TimelineMediaElement | null;
  readonly shouldPlay: boolean;
  readonly onPlayRejected: () => void;
};

type TimelineMediaVolumeSyncInput = {
  readonly media: TimelineMediaEffectsElement | null;
  readonly volume: number | null;
};

export const TIMELINE_MEDIA_SYNC_TOLERANCE_SECONDS = 0.08;

export function syncTimelineMediaTime(media: TimelineMediaElement | null, sourceTimeMs: number | null): void {
  if (media === null || sourceTimeMs === null) return;

  const sourceTimeSeconds = sourceTimeMs / 1_000;
  if (Math.abs(media.currentTime - sourceTimeSeconds) > TIMELINE_MEDIA_SYNC_TOLERANCE_SECONDS) {
    media.currentTime = sourceTimeSeconds;
  }
}

export function syncTimelineMediaPlayback({ media, shouldPlay, onPlayRejected }: TimelineMediaPlaybackSyncInput): void {
  if (media === null) return;
  if (!shouldPlay) {
    media.pause();
    return;
  }

  try {
    void media.play().then(undefined, onPlayRejected);
  } catch {
    onPlayRejected();
  }
}

export function syncTimelineMediaVolume({ media, volume }: TimelineMediaVolumeSyncInput): void {
  if (media === null || volume === null || media.volume === volume) return;
  media.volume = volume;
}

/** Closer than this and the media keeps its own pace. */
const CLOSE_SECONDS = 0.04;
/** Up to this far off, a slightly different speed catches up unseen. Further, only a seek does. */
const CATCH_UP_SECONDS = 0.5;
/** A target that moved by more than playing explains: a scrub or a cut inside one file. */
const JUMP_SECONDS = 0.2;
/** After a skip only a picture that is already right may stay. */
const SKIP_SECONDS = 0.02;
/** A seek needs time to land. Seeking again before that only starts the wait over. */
const SEEK_COOLDOWN_MS = 1_000;

export type TimelineMediaTarget = {
  readonly sourceTimeMs: number | null;
  readonly speed: number;
  readonly playing: boolean;
  /** Changes when playing jumped over something, however short, so that part is never played through. */
  readonly stretch?: number;
};

export type TimelineMediaFollower = (media: TimelineMediaElement | null, target: TimelineMediaTarget, nowMs?: number) => void;

/**
 * Holds one media element to the playhead.
 *
 * Seeking a large video freezes it for longer than the drift being corrected,
 * so it is late again and seeks again. While playing, small drift is made up
 * with the playback speed instead, and only a real jump seeks.
 */
export function createTimelineMediaFollower(): TimelineMediaFollower {
  let followed: TimelineMediaElement | null = null;
  let last: { readonly targetSeconds: number; readonly atMs: number; readonly stretch: number } | null = null;
  let soughtAtMs = Number.NEGATIVE_INFINITY;

  return (media, { sourceTimeMs, speed, playing, stretch = 0 }, nowMs = performance.now()) => {
    if (media !== followed) {
      followed = media;
      last = null;
      soughtAtMs = Number.NEGATIVE_INFINITY;
    }
    if (media === null || sourceTimeMs === null) {
      last = null;
      return;
    }
    const targetSeconds = sourceTimeMs / 1_000;
    if (!playing) {
      last = null;
      setPlaybackRate(media, speed);
      syncTimelineMediaTime(media, sourceTimeMs);
      return;
    }
    const jumped = last === null || Math.abs(targetSeconds - last.targetSeconds - (nowMs - last.atMs) / 1_000 * speed) > JUMP_SECONDS;
    const skipped = last !== null && last.stretch !== stretch;
    last = { targetSeconds, atMs: nowMs, stretch };
    const drift = targetSeconds - media.currentTime;
    const distance = Math.abs(drift);
    const seek = skipped ? distance > SKIP_SECONDS : jumped
      ? distance > TIMELINE_MEDIA_SYNC_TOLERANCE_SECONDS
      : distance > CATCH_UP_SECONDS && media.seeking !== true && nowMs - soughtAtMs > SEEK_COOLDOWN_MS;
    if (seek) {
      soughtAtMs = nowMs;
      media.currentTime = targetSeconds;
      setPlaybackRate(media, speed);
      return;
    }
    const nudge = distance <= CLOSE_SECONDS ? 0 : distance <= 0.12 ? 0.05 : 0.15;
    setPlaybackRate(media, speed * (1 + Math.sign(drift) * nudge));
  };
}

function setPlaybackRate(media: TimelineMediaElement, rate: number): void {
  if (media.playbackRate !== rate) media.playbackRate = rate;
}
