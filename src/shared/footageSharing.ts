/** Whether still pictures from the user's videos may go to Claude to find clips. Off until the user turns it on. */
export const FOOTAGE_SHARING_CHANNELS = { get: 'footage-sharing:get', set: 'footage-sharing:set', getSongWords: 'footage-sharing:get-song-words', setSongWords: 'footage-sharing:set-song-words' } as const;

export interface FootageSharingApi {
  getClaudeFootageAllowed(): Promise<import('./models').ApiResponse<boolean>>;
  setClaudeFootageAllowed(allowed: boolean): Promise<import('./models').ApiResponse<boolean>>;
  /** Whether what is sung in the user's songs may go to Claude as well. Off until the user turns it on. */
  getClaudeSongWordsAllowed(): Promise<import('./models').ApiResponse<boolean>>;
  setClaudeSongWordsAllowed(allowed: boolean): Promise<import('./models').ApiResponse<boolean>>;
}
