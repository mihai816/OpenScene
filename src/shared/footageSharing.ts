/** Whether still pictures from the user's videos may go to Claude to find clips. Off until the user turns it on. */
export const FOOTAGE_SHARING_CHANNELS = { get: 'footage-sharing:get', set: 'footage-sharing:set' } as const;

export interface FootageSharingApi {
  getClaudeFootageAllowed(): Promise<import('./models').ApiResponse<boolean>>;
  setClaudeFootageAllowed(allowed: boolean): Promise<import('./models').ApiResponse<boolean>>;
}
