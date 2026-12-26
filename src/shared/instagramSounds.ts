export const INSTAGRAM_SOUND_CHANNELS = { list: 'instagram-sounds:list', preview: 'instagram-sounds:preview' } as const;

export const INSTAGRAM_SOUND_KINDS = ['music', 'original_sound'] as const;
export type InstagramSoundKind = (typeof INSTAGRAM_SOUND_KINDS)[number];

export type SoundName = { readonly id: string; readonly title: string; readonly by?: string };
/** What the trending list held on one day. */
export type SoundDay = { readonly date: string; readonly kind: InstagramSoundKind; readonly sounds: readonly SoundName[] };

/**
 * What the saved days say about a song. Instagram gives the list without
 * numbers or a documented order, so this never claims growth or a rank.
 */
export type SoundTrend =
  | { readonly kind: 'first-check' }
  | { readonly kind: 'new' }
  | { readonly kind: 'staying'; readonly days: number };

export type InstagramSound = SoundName & {
  readonly kind: InstagramSoundKind;
  readonly durationMs?: number;
  readonly canPreview: boolean;
  /** Only on the trending list, not on search results. */
  readonly trend?: SoundTrend;
};

export type InstagramSoundListing = {
  readonly kind: InstagramSoundKind;
  readonly sounds: readonly InstagramSound[];
  /** On the list at the last check before today and gone now. */
  readonly droppedOff: readonly SoundName[];
  /** The first saved day, once there is one before today. */
  readonly trackedSince?: string;
};

export type ListInstagramSounds = { readonly kind: InstagramSoundKind; readonly query?: string; readonly refresh?: boolean };
export type InstagramSoundPreview = { readonly bytes: Uint8Array; readonly mimeType: string };

export const SOUND_DAYS_KEPT = 60;

/** The day where the user is, so a check late in the evening is not filed under tomorrow. */
export function soundDate(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Keeps one list per day and kind; a later check on the same day replaces the earlier one. */
export function recordSoundDay(days: readonly SoundDay[], day: SoundDay): readonly SoundDay[] {
  const others = days.filter((saved) => saved.kind !== day.kind);
  const same = [...days.filter((saved) => saved.kind === day.kind && saved.date !== day.date), day]
    .sort((left, right) => left.date.localeCompare(right.date)).slice(-SOUND_DAYS_KEPT);
  return [...others, ...same];
}

export function describeSoundDays(days: readonly SoundDay[], kind: InstagramSoundKind, today: string): {
  readonly trendOf: (id: string) => SoundTrend;
  readonly droppedOff: readonly SoundName[];
  readonly trackedSince?: string;
} {
  const own = days.filter((day) => day.kind === kind).sort((left, right) => left.date.localeCompare(right.date));
  const earlier = own.filter((day) => day.date < today), current = own.find((day) => day.date === today);
  const last = earlier.at(-1);
  if (last === undefined) return { trendOf: () => ({ kind: 'first-check' }), droppedOff: [] };
  const listed = new Set(current?.sounds.map((sound) => sound.id));
  return {
    trendOf: (id) => {
      const before = earlier.filter((day) => day.sounds.some((sound) => sound.id === id)).length;
      return before === 0 ? { kind: 'new' } : { kind: 'staying', days: before + 1 };
    },
    droppedOff: current === undefined ? [] : last.sounds.filter((sound) => !listed.has(sound.id)),
    trackedSince: earlier[0]!.date
  };
}
