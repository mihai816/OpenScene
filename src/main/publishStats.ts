import { z } from 'zod';
import type { PublishPlatform, PublishStats } from '../shared/publishing';
import { INSTAGRAM_API, platformJson } from './publishVideo';

const count = z.union([z.number().nonnegative(), z.string().regex(/^\d{1,18}$/u).transform(Number)]);
const INSTAGRAM_METRICS = { views: 'views', reach: 'reach', likes: 'likes', comments: 'comments', saved: 'saves', shares: 'shares', ig_reels_avg_watch_time: 'averageWatchMs' } as const;

/** What a platform reports about one of the connected account's own videos. */
export async function readVideoStats(platform: PublishPlatform, videoId: string, account: { readonly accessToken: string; readonly accountId: string }, signal: AbortSignal): Promise<PublishStats> {
  const options = { signal, headers: { Authorization: `Bearer ${account.accessToken}` } }, id = encodeURIComponent(videoId);
  if (platform === 'youtube') {
    const { items } = await platformJson(`https://www.googleapis.com/youtube/v3/videos?part=statistics,status,snippet&id=${id}`, z.object({ items: z.array(z.object({
      snippet: z.object({ channelId: z.string(), publishedAt: z.string().optional() }), status: z.object({ privacyStatus: z.string() }),
      statistics: z.object({ viewCount: count.optional(), likeCount: count.optional(), commentCount: count.optional() }) })) }), options);
    const video = items[0];
    if (!video || video.snippet.channelId !== account.accountId) throw new Error('That video is not on the connected YouTube channel.');
    const { viewCount: views, likeCount: likes, commentCount: comments } = video.statistics;
    return { platform, id: videoId, visibility: video.status.privacyStatus, ...(video.snippet.publishedAt === undefined ? {} : { publishedAt: video.snippet.publishedAt }),
      ...(views === undefined ? {} : { views }), ...(likes === undefined ? {} : { likes }), ...(comments === undefined ? {} : { comments }) };
  }
  if (platform === 'tiktok') throw new Error('TikTok receives a draft from OpenScene, and its statistics need a permission this connection does not ask for. Read them in TikTok.');
  const media = await platformJson(`${INSTAGRAM_API}/${id}?fields=owner,like_count,comments_count,timestamp`,
    z.object({ owner: z.object({ id: z.string() }).optional(), like_count: count.optional(), comments_count: count.optional(), timestamp: z.string().optional() }), options);
  if (media.owner !== undefined && media.owner.id !== account.accountId) throw new Error('That reel is not on the connected Instagram account.');
  const basic: PublishStats = { platform, id: videoId, ...(media.timestamp === undefined ? {} : { publishedAt: media.timestamp }),
    ...(media.like_count === undefined ? {} : { likes: media.like_count }), ...(media.comments_count === undefined ? {} : { comments: media.comments_count }) };
  try {
    const { data } = await platformJson(`${INSTAGRAM_API}/${id}/insights?metric=${Object.keys(INSTAGRAM_METRICS).join(',')}`,
      z.object({ data: z.array(z.object({ name: z.string(), values: z.array(z.object({ value: count })).min(1) })) }), options);
    return { ...basic, ...Object.fromEntries(data.flatMap(({ name, values }) => Object.hasOwn(INSTAGRAM_METRICS, name) ? [[INSTAGRAM_METRICS[name as keyof typeof INSTAGRAM_METRICS], values[0]!.value]] : [])) };
  } catch {
    signal.throwIfAborted();
    return { ...basic, note: 'Views, reach and watch time need the instagram_manage_insights permission on the connected token.' };
  }
}
