export const PUBLISH_CHANNELS = {
  accounts: 'publish:accounts',
  connect: 'publish:connect',
  disconnect: 'publish:disconnect',
  upload: 'publish:upload',
  saveFile: 'publish:save-file'
} as const;

export const PUBLISH_PLATFORMS = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram Reels' }
] as const;

export type PublishPlatform = (typeof PUBLISH_PLATFORMS)[number]['id'];
export type PublishAccount = { readonly platform: PublishPlatform; readonly id: string; readonly label: string };
export type ConnectPublishAccount = {
  readonly platform: PublishPlatform;
  readonly clientId?: string;
  readonly clientSecret?: string;
  readonly accessToken?: string;
  readonly instagramAccountId?: string;
};

/** Instagram accepts 1 to 100 for both, so neither can be silenced here. */
export const REEL_VOLUME = { min: 1, max: 100 } as const;
export type ReelSong = {
  readonly id: string;
  readonly title: string;
  readonly songVolume: number;
  readonly videoVolume: number;
};

export type PublishVideo = {
  readonly jobId: string;
  readonly accountId: string;
  readonly platform: PublishPlatform;
  readonly title: string;
  readonly caption: string;
  readonly privacy: 'private' | 'unlisted' | 'public';
  readonly madeForKids: boolean;
  /** Instagram only: a song from its library, joined to the reel by Instagram when it is published. */
  readonly song?: ReelSong;
};

export type PublishStats = {
  readonly platform: PublishPlatform;
  readonly id: string;
  readonly visibility?: string;
  readonly publishedAt?: string;
  readonly views?: number;
  readonly likes?: number;
  readonly comments?: number;
  readonly reach?: number;
  readonly saves?: number;
  readonly shares?: number;
  readonly averageWatchMs?: number;
  readonly note?: string;
};

export type PublishReceipt = { readonly id: string; readonly kind: 'uploaded' | 'draft' | 'published' };
