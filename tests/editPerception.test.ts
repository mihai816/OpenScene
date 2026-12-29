import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AGENT_CHAT_READ_ONLY_TOOL_NAMES, createAgentChatTools } from '../src/main/agentChatTools';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { TranscriptionService } from '../src/main/transcriptionService';
import { agentApprovalGroup } from '../src/shared/agentApprovalGroups';
import { cutsThroughSound, musicBalance, reviewPacing, reviewText } from '../src/shared/editReview';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import type { SubtitleCue } from '../src/shared/narrationPlan';
import { socialSafeArea } from '../src/shared/socialSafeArea';
import { findSpeechSlips, mapSound, placementsOf, transcriptPage } from '../src/shared/sourceEvidence';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type PersistedTimelineClip, type TimelineDocument, type TimelineTitle } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);

const clip = (id: string, assetId: string, startMs: number, sourceStartMs: number, sourceEndMs: number, extra: Partial<PersistedTimelineClip> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: startMs, sourceStartMs, sourceEndMs, sourceDurationMs: 60_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [], ...extra });
const edit = (clips: readonly PersistedTimelineClip[], titles: readonly TimelineTitle[] = [], music: readonly PersistedTimelineClip[] = [], mix = {}): TimelineDocument => ({
  schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], titles, tracks: [
    { id: 'v', name: 'V', kind: 'video', clips },
    { id: 'm', name: 'Music', kind: 'audio', mix: { ...DEFAULT_AUDIO_TRACK_MIX, ...mix }, clips: music }
  ] });
const title = (id: string, startMs: number, endMs: number, extra: Partial<TimelineTitle> = {}): TimelineTitle =>
  ({ id, text: 'Hook', timelineStartMs: startMs, timelineEndMs: endMs, sizePx: 80, color: '#ffffff', positionX: 0, positionY: 0, ...extra });

describe('pacing', () => {
  it('measures shots and names stretches where nothing changes', () => {
    const review = reviewPacing(edit([clip('a', 's', 0, 0, 2000), clip('b', 's', 2000, 10_000, 16_000)]));
    expect(review).toMatchObject({ durationMs: 8000, shotCount: 2, averageShotMs: 4000, longestShot: { startMs: 2000, endMs: 8000 }, firstChangeMs: 2000, staticStretches: [{ startMs: 2000, endMs: 8000 }], emptyPicture: [], footageCutsCounted: false });
  });
  it('does not count a split that changes nothing, and does count a punch-in', () => {
    const carriedOn = [clip('a', 's', 0, 0, 3000), clip('b', 's', 3000, 3000, 6000)];
    expect(reviewPacing(edit(carriedOn))).toMatchObject({ shotCount: 1, staticStretches: [{ startMs: 0, endMs: 6000 }] });
    const punched = [carriedOn[0]!, { ...carriedOn[1]!, effects: { ...DEFAULT_CLIP_EFFECTS, scale: 1.2 } }];
    expect(reviewPacing(edit(punched))).toMatchObject({ shotCount: 2, staticStretches: [] });
  });
  it('counts cuts in the footage, camera moves and titles as change', () => {
    const long = clip('a', 's', 0, 10_000, 18_000);
    expect(reviewPacing(edit([long]), new Map([['s', [5000, 14_000]]]))).toMatchObject({ shotCount: 2, staticStretches: [], footageCutsCounted: true });
    expect(reviewPacing(edit([{ ...long, effects: { ...DEFAULT_CLIP_EFFECTS, motionPreset: 'kenBurnsIn' } }])).staticStretches).toEqual([]);
    expect(reviewPacing(edit([long], [title('t', 3500, 7000)])).staticStretches).toEqual([]);
    expect(reviewPacing(edit([long], [title('auto-caption-1', 3500, 7000)])).staticStretches).toEqual([{ startMs: 0, endMs: 8000 }]);
    const jump = { property: 'scale', interpolation: 'hold' } as const;
    expect(reviewPacing(edit([{ ...long, keyframes: [{ ...jump, timelineTimeMs: 0, value: 1 }, { ...jump, timelineTimeMs: 4000, value: 1.3 }] }])).staticStretches).toEqual([]);
  });
  it('finds moments with no picture, including a tail of sound', () => {
    const timeline = edit([clip('a', 's', 0, 0, 1000), clip('b', 's', 1500, 5000, 6000)], [], [clip('m', 'music', 0, 0, 4000)]);
    expect(reviewPacing(timeline).emptyPicture).toEqual([{ startMs: 1000, endMs: 1500 }, { startMs: 2500, endMs: 4000 }]);
  });
});

describe('text', () => {
  const frame = { width: 1080, height: 1920 }, measure = () => (text: string, size: number) => [...text].length * size * 0.5;
  const review = (titles: readonly TimelineTitle[]) => reviewText(edit([clip('a', 's', 0, 0, 9000)], titles), frame, socialSafeArea(frame), measure);
  it('separates text off the screen from text under app buttons', () => {
    const found = review([title('fine', 0, 2000), title('low', 2000, 4000, { positionY: 760 }), title('gone', 4000, 6000, { positionX: 520 })]);
    expect(found.outsideSafeArea.map((finding) => finding.titleId)).toEqual(['low']);
    expect(found.outsideFrame.map((finding) => finding.titleId)).toEqual(['gone']);
  });
  it('finds overlaps in time and place only', () => {
    const found = review([title('a', 0, 3000), title('b', 2000, 5000), title('c', 5000, 8000), title('d', 5000, 8000, { positionY: 300 })]);
    expect(found.overlapping).toEqual([{ titleIds: ['a', 'b'], atMs: 2000 }]);
  });
  it('flags a title nobody could finish, but not a caption that is also heard', () => {
    const text = 'This is a rather long hook that needs time';
    expect(review([title('hook', 0, 1000, { text }), title('auto-caption-1', 2000, 3000, { text })]).tooShortToRead).toMatchObject([{ titleId: 'hook', shownMs: 1000 }]);
  });
});

describe('source evidence', () => {
  it('says where source moments play after trims and speed', () => {
    const timeline = edit([clip('a', 's', 0, 1000, 3000), clip('b', 's', 2000, 10_000, 14_000, { effects: { ...DEFAULT_CLIP_EFFECTS, speed: 2 } })]);
    expect(placementsOf(timeline, 's', { startMs: 2500, endMs: 3500 })).toEqual([{ clipId: 'a', startMs: 1500, endMs: 2000 }]);
    expect(placementsOf(timeline, 's', { startMs: 12_000, endMs: 13_000 })).toEqual([{ clipId: 'b', startMs: 3000, endMs: 3500 }]);
    expect(placementsOf(timeline, 's', { startMs: 5000, endMs: 6000 })).toEqual([]);
  });
  const words = (text: string) => text.split(' ').map((word, index) => ({ text: word, startMs: index * 300, endMs: index * 300 + 250 }));
  it('finds fillers, repeats and lines started over', () => {
    expect(findSpeechSlips(words('So, um, this is'))).toEqual([{ kind: 'filler', text: 'um,', startMs: 300, endMs: 550 }]);
    expect(findSpeechSlips(words('and then and then we left'))).toEqual([{ kind: 'repeat', text: 'and then', startMs: 0, endMs: 600 }]);
    expect(findSpeechSlips(words('today I will show nothing okay Today I will show you'))).toMatchObject([{ kind: 'retake', startMs: 0, endMs: 1800 }]);
    expect(findSpeechSlips(words('one plain sentence with no trouble in it'))).toEqual([]);
  });
  it('pages a long transcript without splitting or losing a phrase', () => {
    const cues: SubtitleCue[] = Array.from({ length: 5 }, (_, index) => ({ id: String(index), text: '0123456789', startMs: index * 1000, endMs: index * 1000 + 900 }));
    const first = transcriptPage(cues, 0, 25), second = transcriptPage(cues, first.nextFromMs!, 25), third = transcriptPage(cues, second.nextFromMs!, 25);
    expect([...first.cues, ...second.cues, ...third.cues]).toEqual(cues);
    expect(third.nextFromMs).toBeUndefined();
  });
  it('maps loud moments and quiet stretches', () => {
    const energy = Array.from({ length: 2000 }, (_, hop) => hop >= 1000 && hop < 1050 ? 0.2 : hop >= 400 && hop < 700 ? 1e-7 : 0.002);
    const map = mapSound(energy, energy.map((value) => 10 * Math.log10(value)));
    expect(map.loudMoments).toMatchObject([{ atMs: 10_000 }]);
    expect(map.quietStretches).toEqual([{ startMs: 4000, endMs: 7000 }]);
  });
});

describe('sound rules', () => {
  it('compares music with the voice only while someone speaks', () => {
    const voice = Array.from({ length: 400 }, (_, hop) => hop < 200 ? 0.01 : 1e-9);
    expect(musicBalance(voice, voice.map(() => 0.0001), -40)).toEqual({ voiceAboveMusicDb: 20, buried: [] });
    expect(musicBalance(voice, voice.map((_, hop) => hop < 100 ? 0.02 : 0.0001), -40)!.buried).toEqual([{ startMs: 0, endMs: 1000, voiceAboveMusicDb: -3 }]);
    expect(musicBalance(voice.map(() => 1e-9), voice, -40)).toBeNull();
  });
  it('tells a cut through a word from a cut in a gap', () => {
    const levels = [...Array(10).fill(-20), ...Array(10).fill(-70), ...Array(10).fill(-20)] as number[];
    expect(cutsThroughSound(levels, 5, -45)).toBe(true);
    expect(cutsThroughSound(levels, 10, -45)).toBe(false);
    expect(cutsThroughSound(levels, 15, -45)).toBe(false);
  });
  it('compiles sound alone without opening silent pictures', () => {
    const timeline = edit([clip('a', 'voice', 0, 0, 2000), clip('b', 'silent', 2000, 0, 2000)], [title('t', 0, 1000)], [clip('m', 'music', 0, 0, 4000)], { duckDb: 12 });
    const base = { timeline, assetPaths: new Map([['voice', 'v.mp4'], ['silent', 's.mp4'], ['music', 'm.wav']]), audibleAssetIds: new Set(['voice', 'music']), outputPath: 'o.wav', width: 320, height: 240, frameRate: 30 };
    const mix = compileFfmpegTimeline({ ...base, soundOnly: 'mix' }).args.join(' ');
    expect(mix).not.toMatch(/s\.mp4|drawtext|overlay|libx264|video-out/);
    expect(mix).toContain('[audio-out]');
    expect(compileFfmpegTimeline({ ...base, soundOnly: 'ducked' }).args.join(' ')).toContain('[voice]anullsink');
    expect(compileFfmpegTimeline({ ...base, timeline: edit([clip('b', 'silent', 0, 0, 2000)]), soundOnly: 'mix' }).hasSound).toBe(false);
  });
});

describe('chat wiring', () => {
  it('asks before a transcript leaves the computer and not before a measurement', async () => {
    const names = (await createAgentChatTools(new OpenVideoMcpServer())).map((tool) => tool.name);
    for (const name of ['readProjectTranscript', 'mapProjectSource', 'measureProjectEdit']) expect(names.filter((candidate) => candidate === name)).toHaveLength(1);
    expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('readProjectTranscript')).toBe(false);
    expect(agentApprovalGroup('readProjectTranscript')).toBe('transcription');
    expect(AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('mapProjectSource') && AGENT_CHAT_READ_ONLY_TOOL_NAMES.has('measureProjectEdit')).toBe(true);
  });
});

describe.skipIf(!available)('on real media', () => {
  let directory = '', projectId = '', voiceId = '', musicId = '', beatId = '';
  let store: ProjectStore, server: OpenVideoMcpServer;
  const transcribe = vi.fn(async (input: { range?: { startMs: number; endMs: number } }): Promise<readonly SubtitleCue[]> => {
    expect(input.range).toBeDefined();
    return [{ id: 'one', text: 'um hello there', startMs: 1000, endMs: 2000, words: [{ text: 'um', startMs: 1000, endMs: 1200 }, { text: 'hello', startMs: 1200, endMs: 1600 }, { text: 'there', startMs: 1600, endMs: 2000 }] }];
  });
  const file = (name: string) => join(directory, name);
  /** Picture: red for 3 s then blue. Voice: tone at 1–2 s and 4–5 s over silence, with a loud hit at 4.5 s. */
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-perception-'));
    const voice = "aevalsrc='0.1*sin(2*PI*880*t)*(between(t,1,2)+between(t,4,5)*(1+7*between(t,4.5,5)))':d=6:s=48000";
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x120:r=30:d=3', '-f', 'lavfi', '-i', 'color=blue:s=160x120:r=30:d=3', '-f', 'lavfi', '-i', voice,
      '-filter_complex', '[0:v][1:v]concat=n=2[v]', '-map', '[v]', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file('voice.mp4')]);
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=6:r=48000', file('music.wav')]);
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*90*t)*lt(mod(t,0.5),0.06)':d=8:s=48000", file('beat.wav')]);
    const root = file('projects');
    store = new ProjectStore(root);
    const assets = new AssetLibraryStore(root, store);
    const project = await store.create({ name: 'Talk' });
    projectId = project.id;
    voiceId = (await assets.import({ projectId, sourcePath: file('voice.mp4'), displayName: 'voice', kind: 'video', mimeType: 'video/mp4' })).id;
    musicId = (await assets.import({ projectId, sourcePath: file('music.wav'), displayName: 'music', kind: 'audio', mimeType: 'audio/wav' })).id;
    await assets.updateMetadata({ projectId, assetId: voiceId, durationMs: 6000, width: 160, height: 120 });
    await assets.updateMetadata({ projectId, assetId: musicId, durationMs: 6000 });
    beatId = (await assets.import({ projectId, sourcePath: file('beat.wav'), displayName: 'beat', kind: 'audio', mimeType: 'audio/wav' })).id;
    await assets.updateMetadata({ projectId, assetId: beatId, durationMs: 8000 });
    server = new OpenVideoMcpServer();
    server.setServices(store);
    server.setEditAssetOpener(async (id, assetId) => (await assets.openPlaybackSource(id, assetId))?.file ?? null);
    server.setTranscriptionService(new TranscriptionService({
      getAsset: async (id, assetId) => (await store.open(id))?.assets.find((asset) => asset.id === assetId) ?? null,
      openAsset: (id, assetId) => assets.openPlaybackSource(id, assetId),
      resolveRuntime: async () => ({ status: { ready: true, checksumVerified: true }, runtime: { modelName: 'test' } as never }), transcribe
    }));
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });
  const six = (id: string, assetId: string, extra: Partial<PersistedTimelineClip> = {}) => clip(id, assetId, 0, 0, 6000, { sourceDurationMs: 6000, ...extra });

  it('maps cuts and sound of a source', async () => {
    await store.saveTimeline(projectId, edit([six('v1', voiceId)]));
    const map = await server.mapProjectSource({ projectId, assetId: voiceId }) as { success: boolean; cuts: { atMs: number }[]; sound: { loudMoments: { atMs: number; placements: unknown[] }[] } };
    expect(map.success).toBe(true);
    expect(map.cuts).toHaveLength(1);
    expect(Math.abs(map.cuts[0]!.atMs - 3000)).toBeLessThan(50);
    expect(map.sound.loudMoments[0]).toMatchObject({ atMs: 4500, placements: [{ clipId: 'v1', atMs: 4500 }] });
    expect(await server.mapProjectSource({ projectId, assetId: 'nope' })).toMatchObject({ success: false });
  }, 60_000);

  it('measures loudness, buried speech and a cut through a word', async () => {
    const trimmed = { sourceStartMs: 1500, sourceEndMs: 6000 };
    await store.saveTimeline(projectId, edit([six('v1', voiceId, trimmed)], [title('low', 0, 2000, { positionY: 60 })], [six('bed', musicId)]));
    const loud = await server.measureProjectEdit({ projectId, musicTrackIds: ['m'] });
    if (!loud.success || !('sound' in loud) || !loud.sound) throw new Error(JSON.stringify(loud));
    expect(loud.sound.loudness.integratedLufs).toBeLessThan(-5);
    expect(loud.sound.loudness.truePeakDb).not.toBeNull();
    expect(loud.sound.cutsThroughSound).toEqual([{ clipId: 'v1', edge: 'start', atMs: 0 }]);
    expect(loud.sound.musicUnderVoice!.buried.length).toBeGreaterThan(0);
    expect(loud.pacing).toMatchObject({ shotCount: 3, footageCutsCounted: true, emptyPicture: [{ startMs: 4500, endMs: 6000 }] });
    await store.saveTimeline(projectId, edit([six('v1', voiceId)], [], [six('bed', musicId)], { duckDb: 24 }));
    const ducked = await server.measureProjectEdit({ projectId });
    if (!ducked.success || !('sound' in ducked) || !ducked.sound) throw new Error(JSON.stringify(ducked));
    expect(ducked.sound.musicUnderVoice!.voiceAboveMusicDb).toBeGreaterThan(loud.sound.musicUnderVoice!.voiceAboveMusicDb + 10);
    expect(ducked.sound.cutsThroughSound).toEqual([]);
    expect(await server.measureProjectEdit({ projectId, musicTrackIds: ['v'] })).toMatchObject({ success: false });
    expect(await server.measureProjectEdit({ projectId, sound: false })).not.toHaveProperty('sound');
  }, 120_000);

  const savedEdit = async (params: Parameters<OpenVideoMcpServer['createProjectEdit']>[0]) => {
    const saved = await server.createProjectEdit(params) as { success: boolean; projectId: string; cutsSettled?: { moves: { byMs: number; to: string }[] } };
    if (!saved.success) throw new Error(JSON.stringify(saved));
    return { ...saved, clips: (await store.open(saved.projectId))!.timeline.tracks[0]!.clips };
  };
  it('puts the cuts of an edit in the pauses it hears, unless exact times were asked for', async () => {
    await store.saveTimeline(projectId, edit([six('v1', voiceId)]));
    const ranges = [{ startMs: 1500, endMs: 4600 }], { clips: [kept], cutsSettled } = await savedEdit({ projectId, ranges });
    // The voice sounds from 1 to 2 and from 4 to 5 seconds.
    expect(kept!.sourceStartMs).toBeGreaterThan(850); expect(kept!.sourceStartMs).toBeLessThan(1000);
    expect(kept!.sourceEndMs).toBeGreaterThan(5000); expect(kept!.sourceEndMs).toBeLessThan(5200);
    expect(cutsSettled!.moves.map((move) => move.to)).toEqual(['pause', 'pause']);
    const exact = await savedEdit({ projectId, ranges, exact: true });
    expect(exact.clips[0]).toMatchObject({ sourceStartMs: 1500, sourceEndMs: 4600 });
    expect(exact).not.toHaveProperty('cutsSettled');
  }, 60_000);

  it('leaves out the last frames of the shot before', async () => {
    await store.saveTimeline(projectId, edit([six('v1', voiceId)]));
    const { clips: [kept] } = await savedEdit({ projectId, ranges: [{ startMs: 2850, endMs: 6000 }] });
    expect(Math.abs(kept!.sourceStartMs - 3000)).toBeLessThan(40);
  }, 60_000);

  it('cuts silent footage to the beat of the music on the timeline', async () => {
    const silent = { effects: { ...DEFAULT_CLIP_EFFECTS, volume: 0 } };
    await store.saveTimeline(projectId, edit([], [], [clip('song', beatId, 0, 0, 4000, { sourceDurationMs: 8000 })]));
    const add = (id: string, startMs: number, sourceStartMs: number, sourceEndMs: number) => ({ action: 'clip.add', id, assetId: voiceId, trackId: 'v', startMs, sourceStartMs, sourceEndMs });
    const { clips, cutsSettled } = await savedEdit({ projectId, operations: [add('one', 0, 100, 2000), add('two', 1900, 3200, 5300), { action: 'clip.effects', clipId: 'one', effects: silent.effects }, { action: 'clip.effects', clipId: 'two', effects: silent.effects }] });
    expect(cutsSettled!.moves).toMatchObject([{ to: 'beat' }]);
    expect(Math.abs(clips[1]!.timelineStartMs % 500 - 250)).toBeGreaterThan(200);
    expect(clips[1]!.timelineStartMs).toBeGreaterThan(1950);
    expect(clips[1]!.sourceEndMs - clips[1]!.sourceStartMs).toBeCloseTo(4000 - clips[1]!.timelineStartMs, 0);
  }, 60_000);

  it('watches every shot, and adds what is said only once the transcript was read', async () => {
    const before = await server.watchProjectVideo({ projectId, assetId: voiceId, maxFrames: 4 }) as { summary: string; frames: { timeMs: number }[] };
    expect(before.summary).toMatch(/The picture cuts at (29|30)\d\d ms/);
    expect(before.summary).not.toContain('Said around');
    // The server alone, without a chat that was allowed to, never passes words on.
    expect(before.frames.filter((frame) => frame.timeMs < 3000)).toHaveLength(2);
  }, 60_000);

  it('reads a whole source once, and the finished mix on the timeline clock', async () => {
    await store.saveTimeline(projectId, edit([six('v1', voiceId, { sourceStartMs: 1000, sourceEndMs: 5000 })]));
    const read = await server.readProjectTranscript({ projectId, assetId: voiceId });
    expect(read).toMatchObject({ success: true, clock: 'source', phrases: [{ startMs: 1000, endMs: 2000, text: 'um hello there', placements: [{ clipId: 'v1', startMs: 0, endMs: 1000 }] }],
      slips: [{ kind: 'filler', startMs: 1000, endMs: 1200, placements: [{ startMs: 0, endMs: 200 }] }] });
    const tools = await createAgentChatTools(server), call = async (name: string, chat: string, modelId: string, args: object = {}) => String(await tools.find((tool) => tool.name === name)!.invoke({ projectId, assetId: voiceId, ...args }, { configurable: { thread_id: chat, modelId } }));
    await call('readProjectTranscript', 'chat-1', 'local');
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(await call('watchProjectVideo', 'chat-1', 'local', { maxFrames: 4 })).toMatch(/Said around the frames.*hello/);
    // Another chat, or the same one with another model, was never allowed to read it.
    expect(await call('watchProjectVideo', 'chat-2', 'local', { maxFrames: 4 })).not.toContain('Said around');
    expect(await call('watchProjectVideo', 'chat-1', 'cloud', { maxFrames: 4 })).not.toContain('Said around');
    const heard = await server.readProjectTranscript({ projectId });
    expect(heard).toMatchObject({ success: true, clock: 'timeline', phrases: [{ startMs: 1000, endMs: 2000 }] });
    expect(heard).not.toHaveProperty('assetId');
    expect(transcribe).toHaveBeenLastCalledWith(expect.objectContaining({ sourceFileName: 'edit-mix.wav', range: { startMs: 0, endMs: 4000 } }));
  }, 60_000);
});
