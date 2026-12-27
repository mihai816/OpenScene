export const INSTAGRAM_SOUND_CHANNELS = { list: 'instagram-sounds:list', preview: 'instagram-sounds:preview', open: 'instagram-sounds:open' } as const;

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
  /** The user has this song in the music folder. */
  readonly own?: true;
  /** Instagram has a page where this sound can be heard. */
  readonly onInstagram?: true;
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
export type InstagramSoundPreview = { readonly bytes: Uint8Array; readonly mimeType: string; /** `apple`: a sample from Apple Music, which has to be named and linked. `own`: the user's own file. */ readonly courtesyOf?: 'apple' | 'own' };
/** `listen` is for the list of songs: there a sample from Apple may stand in. Apple does not allow it beside a video. */
export type PreviewInstagramSound = { readonly id: string; readonly listen?: true; /** Instagram's own preview did not play. */ readonly notInstagram?: true; /** For a song chosen earlier, to find it in the music folder. */ readonly title?: string; readonly by?: string };
export type OpenInstagramSound = { readonly id: string; readonly where: 'instagram' | 'apple' };

const plain = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[([].*?[)\]]/gu, ' ').replace(/\b(?:feat|ft|featuring|with)\b.*$/u, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** A slowed or live version is another recording, with another tempo. */
const VERSIONS = /\b(?:slowed|sped up|speed up|reverb|nightcore|remix|live|acoustic|instrumental|karaoke|cover)\b/gu;
const versions = (text: string): string => [...new Set(text.toLowerCase().match(VERSIONS) ?? [])].map(word => word === 'speed up' ? 'sped up' : word).sort().join();
const artistsOf = (by: string | undefined): readonly string[] => (by ?? '').split(/,|&|\bx\b|\band\b/iu).map(plain).filter(name => name.length > 1);
/** Files are usually called "Artist - Title", with a track number before it or a site behind it. */
export function matchesFileName(wanted: SoundName, name: string): boolean {
  const file = ` ${plain(name.replace(/_/gu, ' '))} `, title = plain(wanted.title);
  return title !== '' && file.includes(` ${title} `) && artistsOf(wanted.by).some(artist => file.includes(` ${artist} `)) && versions(wanted.title) === versions(name.replace(/_/gu, ' '));
}
/** The same song in another list. A sample of a cover or of another song with that title would mislead. */
export function sameSong(wanted: SoundName, found: { readonly title: string; readonly by: string }): boolean {
  const title = plain(wanted.title), other = plain(found.title), artists = artistsOf(wanted.by), by = plain(found.by);
  return versions(wanted.title) === versions(found.title) && title !== '' && (title === other || title.startsWith(`${other} `) || other.startsWith(`${title} `)) && other !== '' && artists.some(name => ` ${by} `.includes(` ${name} `));
}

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
