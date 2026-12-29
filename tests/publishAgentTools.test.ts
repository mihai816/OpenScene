import { afterEach, describe, expect, it, vi } from 'vitest';
import { AGENT_CHAT_READ_ONLY_TOOL_NAMES, createAgentChatTools, isAgentProposalTool } from '../src/main/agentChatTools';
import { ok } from '../src/main/ipcResponses';
import { getOpenVideoMcpDefinition, OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { createPublishingService } from '../src/features/publishing/main/publishingService';
import { agentApprovalGroup, FULL_ACCESS_LOCAL_MODEL_TOOL_NAMES, FULL_ACCESS_TOOL_NAMES } from '../src/shared/agentApprovalGroups';

afterEach(() => { vi.unstubAllGlobals(); });

const saved = (extra: object = {}) => JSON.stringify({ accountId: 'channel-1', label: 'My channel', accessToken: 'fixture-token', expiresAt: Date.now() + 3_600_000, ...extra });
function service(credentials: Record<string, string>) {
  const setCredential = vi.fn(async (name: string, value: string) => { credentials[name] = value; });
  return { setCredential, publishing: createPublishingService({ getCredentialValue: async (name: string) => credentials[name] ?? null, setCredential } as never, { completedOutput: async () => ok('unused.mp4') } as never, async () => undefined, async () => undefined) };
}
const youtubeVideo = (channelId = 'channel-1') => Response.json({ items: [{ snippet: { channelId, publishedAt: '2026-12-01T00:00:00Z' }, status: { privacyStatus: 'public' }, statistics: { viewCount: '1200', likeCount: '80' } }] });

describe('publishing tools', () => {
  it('ask before every upload and stay out of the MCP server', async () => {
    const names = (await createAgentChatTools(new OpenVideoMcpServer())).map((tool) => tool.name), served = (getOpenVideoMcpDefinition()?.tools ?? []).map((tool) => tool.name);
    for (const name of ['publishExportedVideo', 'getPublishedVideoStats', 'findInstagramSounds']) {
      expect(names).toContain(name); expect(served).not.toContain(name);
      expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(name) || FULL_ACCESS_TOOL_NAMES.has(name) || FULL_ACCESS_LOCAL_MODEL_TOOL_NAMES.has(name)).toBe(false);
      expect(agentApprovalGroup(name)).toBeUndefined();
    }
    expect(served).not.toContain('listPublishingAccounts'); expect(isAgentProposalTool('listPublishingAccounts')).toBe(false);
  });
  it('pass the request on and never return a credential', async () => {
    const server = new OpenVideoMcpServer();
    const upload = vi.fn(async () => ok({ id: 'draft-1', kind: 'draft' as const }));
    server.publishing = { ...service({ '@publishing/youtube': saved() }).publishing, upload };
    const tools = await createAgentChatTools(server), call = async (name: string, args: object) => String(await tools.find((tool) => tool.name === name)!.invoke(args));
    const accounts = await call('listPublishingAccounts', {});
    expect(JSON.parse(accounts)).toEqual({ success: true, accounts: [{ platform: 'youtube', id: 'channel-1', label: 'My channel' }] });
    expect(accounts).not.toContain('fixture-token');
    const input = { platform: 'tiktok', jobId: 'job-1', accountId: 'me', title: 'Title', caption: '', privacy: 'private', madeForKids: false };
    expect(JSON.parse(await call('publishExportedVideo', input))).toMatchObject({ success: true, id: 'draft-1', kind: 'draft' });
    expect(upload).toHaveBeenCalledWith(input);
  });
  it('publish a song only under the title Instagram gave it', async () => {
    const server = new OpenVideoMcpServer(), upload = vi.fn(async () => ok({ id: 'reel-1', kind: 'published' as const }));
    server.publishing = { ...service({}).publishing, upload };
    server.instagramSounds = { list: vi.fn(async () => ok({ kind: 'music' as const, sounds: [], droppedOff: [] })), titleOf: id => id === '1' ? 'Real title' : undefined };
    const tools = await createAgentChatTools(server), call = async (name: string, args: object) => JSON.parse(String(await tools.find((tool) => tool.name === name)!.invoke(args)));
    expect(await call('findInstagramSounds', { kind: 'music' })).toMatchObject({ success: true, sounds: [] });
    const input = { platform: 'instagram', jobId: 'job-1', accountId: 'me', title: 'Title', caption: '', privacy: 'public', madeForKids: false, song: { id: '1', title: 'Another title', songVolume: 100, videoVolume: 50 } };
    expect(await call('publishExportedVideo', input)).toMatchObject({ success: false });
    expect(upload).not.toHaveBeenCalled();
    expect(await call('publishExportedVideo', { ...input, song: { ...input.song, title: 'Real title' } })).toMatchObject({ success: true, id: 'reel-1' });
  });
});

describe('video statistics', () => {
  it('reads the numbers of a video on the connected channel only', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(youtubeVideo()).mockResolvedValueOnce(youtubeVideo('someone-else'));
    vi.stubGlobal('fetch', fetch);
    const { publishing } = service({ '@publishing/youtube': saved() });
    expect(await publishing.stats({ platform: 'youtube', videoId: 'abc' })).toEqual(ok({ platform: 'youtube', id: 'abc', visibility: 'public', publishedAt: '2026-12-01T00:00:00Z', views: 1200, likes: 80 }));
    expect(await publishing.stats({ platform: 'youtube', videoId: 'abc' })).toMatchObject({ ok: false });
    expect(await publishing.stats({ platform: 'youtube', videoId: '../x?y' })).toMatchObject({ ok: false });
    expect(await publishing.stats({ platform: 'instagram', videoId: 'abc' })).toMatchObject({ ok: false });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('renews an expired token once and keeps the new one', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ access_token: 'renewed', expires_in: 3600 })).mockResolvedValueOnce(youtubeVideo());
    vi.stubGlobal('fetch', fetch);
    const { publishing, setCredential } = service({ '@publishing/youtube': saved({ expiresAt: 1, refreshToken: 'refresh', clientId: 'id', clientSecret: 'secret' }) });
    expect(await publishing.stats({ platform: 'youtube', videoId: 'abc' })).toMatchObject({ ok: true });
    expect(fetch.mock.calls[1]?.[1]?.headers).toEqual({ Authorization: 'Bearer renewed' });
    expect(JSON.parse(setCredential.mock.calls[0]![1])).toMatchObject({ accessToken: 'renewed', refreshToken: 'refresh' });
  });
  it('falls back to likes and comments when Instagram refuses insights', async () => {
    const media = () => Response.json({ owner: { id: 'channel-1' }, like_count: 5, comments_count: 2 });
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(media()).mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(media()).mockResolvedValueOnce(Response.json({ data: [{ name: 'views', values: [{ value: 900 }] }, { name: 'ig_reels_avg_watch_time', values: [{ value: 4200 }] }] })));
    const { publishing } = service({ '@publishing/instagram': saved() });
    expect(await publishing.stats({ platform: 'instagram', videoId: '1' })).toMatchObject({ ok: true, value: { likes: 5, comments: 2, note: expect.stringContaining('instagram_manage_insights') } });
    expect(await publishing.stats({ platform: 'instagram', videoId: '1' })).toEqual(ok({ platform: 'instagram', id: '1', likes: 5, comments: 2, views: 900, averageWatchMs: 4200 }));
  });
});
