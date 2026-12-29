import { tool, type DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import type { ApiResponse } from '../../../shared/models';
import { INSTAGRAM_SOUND_KINDS } from '../../music/shared/instagramSounds';
import { REEL_VOLUME } from '../shared/publishing';
import type { createInstagramSoundService } from '../../music/main/instagramSounds';
import type { createPublishingService } from './publishingService';

export type AgentPublishing = Pick<ReturnType<typeof createPublishingService>, 'accounts' | 'upload' | 'stats'>;
export type AgentInstagramSounds = Pick<ReturnType<typeof createInstagramSoundService>, 'list' | 'titleOf'>;
export const LIST_PUBLISH_ACCOUNTS_TOOL = 'listPublishingAccounts';
export const PUBLISH_VIDEO_TOOL = 'publishExportedVideo';
export const PUBLISH_STATS_TOOL = 'getPublishedVideoStats';
export const FIND_INSTAGRAM_SOUNDS_TOOL = 'findInstagramSounds';

const platform = z.enum(['youtube', 'tiktok', 'instagram']);
const volume = z.number().int().min(REEL_VOLUME.min).max(REEL_VOLUME.max);

/**
 * Publishing for the in-app agent only.
 *
 * Not decorated on the MCP server: an outside client has no approval card, and
 * nothing here may go public without somebody reading that card first.
 */
export function createPublishAgentTools(service: () => AgentPublishing | undefined, sounds: () => AgentInstagramSounds | undefined = () => undefined): DynamicStructuredTool[] {
  const answer = async <T>(call: (publishing: AgentPublishing) => Promise<ApiResponse<T>>, shape: (value: T) => object): Promise<string> => {
    const publishing = service();
    if (!publishing) return JSON.stringify({ success: false, error: 'Publishing is unavailable.' });
    const result = await call(publishing);
    return JSON.stringify(result.ok ? { success: true, ...shape(result.value) } : { success: false, error: result.error.message });
  };
  return [
    tool(async () => answer(publishing => publishing.accounts(), accounts => ({ accounts })), {
      name: LIST_PUBLISH_ACCOUNTS_TOOL,
      description: 'List the YouTube, TikTok and Instagram accounts connected in Settings. Reads local settings only. An empty list means the user has to connect one there.',
      schema: z.object({}).strict()
    }),
    tool(async input => {
      const listed = await sounds()?.list(input);
      if (!listed) return JSON.stringify({ success: false, error: 'Publishing is unavailable.' });
      return JSON.stringify(listed.ok ? { success: true, ...listed.value } : { success: false, error: listed.error.message });
    }, {
      name: FIND_INSTAGRAM_SOUNDS_TOOL,
      description: 'List the songs trending on Instagram, or search its songs with query, using the connected account. Without query, trend says whether a song is new on the list or how many checked days it has been there, and droppedOff names the ones that left. ' +
        'Instagram gives no play counts, growth or ranking: do not claim any. The songs cannot be downloaded or placed on the timeline; pass one to publishExportedVideo as song. Requires approval.',
      schema: z.object({ kind: z.enum(INSTAGRAM_SOUND_KINDS).describe('music unless the user asked for original sounds.'), query: z.string().trim().min(1).max(100).optional() }).strict()
    }),
    tool(async input => {
      // The approval card shows this title, so it has to be the one that belongs to the id.
      if (input.song && sounds()?.titleOf(input.song.id) !== input.song.title) {
        return JSON.stringify({ success: false, error: 'Nothing was published. Call findInstagramSounds and pass the id and title of one song exactly as returned.' });
      }
      return answer(publishing => publishing.upload(input), receipt => ({ ...receipt, platform: input.platform,
      ...(receipt.kind === 'draft' ? { next: 'It is a draft in the TikTok inbox. The user adds the caption and posts it in the app.' } : {}) }));
    }, {
      name: PUBLISH_VIDEO_TOOL,
      description: 'Upload a finished export to a connected account. Use it only when the user asked to publish. jobId is the exportJobId of a completed exportProjectVideo; accountId comes from listPublishingAccounts. YouTube uses title, caption and privacy. ' +
        'Instagram publishes a public reel at once, whatever privacy says. TikTok receives a draft without a caption. ' +
        'song adds one song from findInstagramSounds to an Instagram reel; Instagram starts it by itself and no start time can be set. When the edit already carries music, export without that track first (excludedAudioTrackIds), or both are heard. Asks for approval every time. If the result is unclear, do not upload again: ask the user to check the account.',
      schema: z.object({
        platform, jobId: z.string().min(1).max(128), accountId: z.string().min(1).max(200),
        title: z.string().trim().min(1).max(100), caption: z.string().max(5000).describe('Instagram allows 2200 characters.'),
        privacy: z.enum(['private', 'unlisted', 'public']).describe('private unless the user chose otherwise.'),
        madeForKids: z.boolean().describe('Ask the user when it is not obvious; YouTube requires a true answer.'),
        song: z.object({ id: z.string().min(1).max(40), title: z.string().min(1).max(300), songVolume: volume, videoVolume: volume }).strict().optional().describe('Instagram only.')
      }).strict()
    }),
    tool(async input => answer(publishing => publishing.stats(input), stats => ({ stats })), {
      name: PUBLISH_STATS_TOOL,
      description: 'Read how a video published from here is doing: views, likes and comments on YouTube; also reach, saves, shares and average watch time on Instagram when the connection allows it. videoId is the id publishExportedVideo returned. ' +
        'Numbers from the first hours are not a verdict. Compare several videos before drawing a lesson, and say how few there are. Requires approval.',
      schema: z.object({ platform, videoId: z.string().min(1).max(200) }).strict()
    })
  ] as unknown as DynamicStructuredTool[];
}
