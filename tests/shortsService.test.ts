import type { LocalFfmpegRuntimeStatus } from '../src/shared/exportTypes';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShortsService } from '../src/features/shorts/main/shortsService';
import { MediaProcessError } from '../src/main/mediaProcess';
import { VisualCueError } from '../src/main/visualCueFinder';
import { DEFAULT_VISUAL_CUE } from '../src/shared/visualCue';
import { ProjectStore } from '../src/main/projectStore';
import { ProjectLocationRegistry } from '../src/main/projectLocations';
import { placeClip, INITIAL_AUDIO_TRACK_ID, INITIAL_VIDEO_TRACK_ID } from '../src/shared/timelineLogic';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import type { ExportIpcService } from '../src/main/exportIpcService';
import type { TranscriptionService } from '../src/main/transcriptionService';
import type { ShortsJob } from '../src/features/shorts/shared/shortsTypes';
import type { ShortsSelectionProvider } from '../src/features/shorts/shared/shortsCandidateSelection';
import type { ApiResponse } from '../src/shared/models';
import { parseShortsStart } from '../src/features/shorts/shared/shortsValidators';
import { createAgentChatTools, AGENT_CHAT_SPEND_TOOL_NAMES } from '../src/main/agentChatTools';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
function value<T>(response: ApiResponse<T>): T { if (!response.ok) throw new Error(response.error.message); return response.value; }
const cues = [
  { id: 'a', text: 'First complete fixture idea.', startMs: 1000, endMs: 5000 },
  { id: 'b', text: 'Second separate fixture idea.', startMs: 7000, endMs: 11000 }
];
const provider: ShortsSelectionProvider = async () => ({ candidates: cues.map(cue => ({ firstEvidenceId: cue.id, lastEvidenceId: cue.id, reason: cue.text,
  evidenceIds: [cue.id], context: { completeThought: true, notes: 'Complete fixed fixture passage.' } })) });

const rawF4Cues = [
  { id: 'intro', text: 'Production notes.', startMs: 0, endMs: 4960 },
  { id: 'setup', text: 'Check the wind before setting up the camera.', startMs: 4960, endMs: 9500 },
  { id: 'answer', text: 'The railing shields the interview from gusts.', startMs: 9500, endMs: 19960 },
  { id: 'outro', text: 'Pack the tripod.', startMs: 19960, endMs: 27960 }
];

async function setup(options: { provider?: ShortsSelectionProvider; transcript?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'shorts-service-')); roots.push(root);
  const projects = new ProjectStore(join(root, 'projects'), new ProjectLocationRegistry(join(root, 'locations.json')));
  const assets = new AssetLibraryStore(join(root, 'projects'), projects);
  const project = await projects.create({ name: 'Original' });
  const sourcePath = join(root, 'source.mp4'); await writeFile(sourcePath, 'synthetic import bytes, not decodable video');
  const imported = await assets.import({ projectId: project.id, sourcePath, displayName: 'Source', kind: 'video', mimeType: 'video/mp4' });
  const asset = await assets.updateMetadata({ projectId: project.id, assetId: imported.id, durationMs: 12000, width: 640, height: 360 });
  if (options.transcript !== false) await projects.saveAiProjectDocument(project.id, { ...project.ai, transcriptionDraft: {
    id: 'draft', sourceAssetId: asset.id, cues, language: 'en', status: 'approved', engine: 'whisper.cpp', modelName: 'fixture', createdAt: new Date().toISOString()
  } });
  let exportCounter = 0;
  const exportStates = new Map<string, 'completed' | 'cancelled'>();
  const exports = {
    getFfmpegRuntimeStatus: vi.fn(async (): Promise<ApiResponse<LocalFfmpegRuntimeStatus>> => ({ ok: true, value: { kind: 'system' } })),
    startExportJob: vi.fn(async (input: { projectId: string }) => {
      const id = `export-${++exportCounter}`; exportStates.set(id, 'completed');
      return { ok: true, value: { id, projectId: input.projectId, state: { kind: 'queued' } } };
    }),
    getExportJob: vi.fn(async (input: { jobId: string }) => ({ ok: true, value: { id: input.jobId, state: { kind: exportStates.get(input.jobId) } } })),
    completedOutput: vi.fn(async () => ({ ok: true, value: sourcePath })),
    discardTemporaryOutput: vi.fn(async () => undefined),
    isSettled: vi.fn(() => true), cancelExportJob: vi.fn(async () => ({ ok: true, value: { cancelled: true } }))
  };
  const transcription = {
    runtimeStatus: vi.fn(async () => ({ ready: true })),
    start: vi.fn(async () => ({ ok: true, value: { id: 'transcription-1' } })),
    get: vi.fn(() => ({ id: 'transcription-1', status: 'completed', progressPercent: 100, draft: { cues } })),
    isSettled: vi.fn(() => true), cancel: vi.fn()
  };
  const dependencies = { projects, assets, exports: exports as unknown as ExportIpcService, transcription: transcription as unknown as TranscriptionService,
    jobsDirectory: join(root, 'shorts-jobs'), providerFor: () => options.provider ?? provider, measureSource: async () => ({ durationMs: 12000, width: 640, height: 360 }), pollMs: 1 };
  const service = new ShortsService(dependencies);
  const request = { projectId: project.id, assetId: asset.id, modelId: 'fixture', minDurationMs: 1000, maxDurationMs: 12000 };
  return { root, sourcePath, projects, assets, project, asset, service, exports, transcription, dependencies, request };
}
async function settled(service: ShortsService, id: string): Promise<ShortsJob> {
  for (let n = 0; n < 1000; n++) {
    const job = value(await service.get({ jobId: id }));
    if (job.cleanupComplete) return job;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error('Run did not settle.');
}

describe('local multi-shorts service', () => {
  it('uses the measured source end for fresh ASR, then waits for explicit candidate review', async () => {
    const raw = [...rawF4Cues, { id: 'outside', text: 'Outside the measured source.', startMs: 27960, endMs: 30000 }];
    const choose = vi.fn<ShortsSelectionProvider>(async () => ({ candidates: [{
      firstEvidenceId: 'setup', lastEvidenceId: 'answer', reason: 'Complete interview.',
      evidenceIds: ['setup', 'answer'], context: { completeThought: true, notes: 'Setup and answer.' }
    }] }));
    const s = await setup({ transcript: false, provider: choose });
    const before = await s.projects.open(s.project.id);
    const completed = { ...s.transcription.get(), draft: { cues: raw } };
    let transcriptionSettled = false;
    s.transcription.get.mockImplementation(() => transcriptionSettled
      ? completed : { ...completed, status: 'transcribing', progressPercent: 60, draft: { cues: [] } });
    s.transcription.isSettled.mockImplementation(() => { transcriptionSettled = true; return true; });
    const service = new ShortsService({ ...s.dependencies,
      measureSource: async () => ({ durationMs: 25000, width: 1280, height: 720 }) });
    const job = await settled(service, value(await service.start({ ...s.request, requestedCount: 1, maxDurationMs: 17000 })).id);
    const expected = [...rawF4Cues.slice(0, 3), { ...rawF4Cues[3]!, endMs: 25000 }];
    expect(choose).toHaveBeenCalledOnce();
    expect(choose.mock.calls[0]?.[0]).toMatchObject({ transcript: expected, sourceDurationMs: 25000 });
    expect(job).toMatchObject({ stage: 'review', transcription: { status: 'completed', progressPercent: 100 }, captions: expected, items: [],
      selection: { candidates: [{ startMs: 4960, endMs: 19960, evidenceIds: ['setup', 'answer'] }] } });
    expect(raw[3]?.endMs).toBe(27960);
    expect(raw[4]?.id).toBe('outside');
    expect(await s.projects.list()).toHaveLength(1);
    expect(await s.projects.open(s.project.id)).toEqual(before);
    expect(s.exports.startExportJob).not.toHaveBeenCalled();
  });

  it.each([
    [...rawF4Cues, { id: 'intro', text: 'Duplicate beyond source.', startMs: 27960, endMs: 29000 }],
    [...rawF4Cues, { id: 'outside', text: 'Reversed timestamps.', startMs: 29000, endMs: 28000 }],
    [...rawF4Cues, { id: 'outside', text: '', startMs: 27960, endMs: 29000 }],
    [rawF4Cues[1]!, rawF4Cues[0]!]
  ].map(cues => [cues] as const))('rejects malformed fresh evidence before clipping or contacting the provider', async malformed => {
    const choose = vi.fn<ShortsSelectionProvider>(provider);
    const s = await setup({ transcript: false, provider: choose });
    s.transcription.get.mockReturnValue({ ...s.transcription.get(), draft: { cues: malformed } });
    const service = new ShortsService({ ...s.dependencies,
      measureSource: async () => ({ durationMs: 25000, width: 1280, height: 720 }) });
    const job = await settled(service, value(await service.start(s.request)).id);
    expect(job).toMatchObject({ stage: 'failed', failureKind: 'transcription', errorCode: 'transcription_failed' });
    expect(choose).not.toHaveBeenCalled();
  });

  it('preserves approved cues and rejects saved evidence beyond the measured source', async () => {
    const choose = vi.fn<ShortsSelectionProvider>(provider);
    const s = await setup({ provider: choose });
    const saved = (await s.projects.open(s.project.id))!;
    const approved = await s.projects.saveAiProjectDocument(s.project.id, {
      ...saved.ai, transcriptionDraft: { ...saved.ai.transcriptionDraft!, cues: rawF4Cues }
    });
    const service = new ShortsService({ ...s.dependencies,
      measureSource: async () => ({ durationMs: 25000, width: 1280, height: 720 }) });
    const job = await settled(service, value(await service.start(s.request)).id);
    expect(job).toMatchObject({ stage: 'failed', captions: rawF4Cues });
    expect(await s.projects.open(s.project.id)).toEqual(approved);
    expect(s.transcription.start).not.toHaveBeenCalled();
    expect(choose).not.toHaveBeenCalled();
  });

  it('renders the active timeline with separate audio and saves MP4s under durable child edits', async () => {
    const s = await setup();
    const parent = await s.projects.createEditVersion(s.project.id, async (projectId, assetId) =>
      (await s.assets.openPlaybackSource(projectId, assetId))?.file ?? null);
    const audioPath = join(s.root, 'speech.opus');
    await writeFile(audioPath, 'fixture audio');
    const audio = await s.assets.import({ projectId: parent.id, sourcePath: audioPath, displayName: 'Speech', kind: 'audio', mimeType: 'audio/ogg' });
    await s.assets.updateMetadata({ projectId: parent.id, assetId: audio.id, durationMs: 12000 });
    const video = parent.assets.find(item => item.kind === 'video')!;
    const clip = { timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 12000, sourceDurationMs: 12000 };
    const withVideo = placeClip(parent.timeline, { trackId: INITIAL_VIDEO_TRACK_ID, clip: { ...clip, id: 'video-clip', assetId: video.id } })!;
    const withAudio = placeClip(withVideo, { trackId: INITIAL_AUDIO_TRACK_ID, clip: { ...clip, id: 'audio-clip', assetId: audio.id } })!;
    const before = await s.projects.saveTimeline(parent.id, withAudio);
    const mcp = new OpenVideoMcpServer();
    mcp.setShortsService(s.service);
    const autoClip = (await createAgentChatTools(mcp)).find(tool => tool.name === 'createAutoClipShorts')!;
    expect(AGENT_CHAT_SPEND_TOOL_NAMES.has(autoClip.name)).toBe(true);
    const { modelId, ...args } = s.request;
    const activeProject = { projectId: parent.id, name: parent.name, assetCount: 2, trackCount: 2 };
    const response = JSON.parse(await autoClip.invoke({ ...args, projectId: parent.id, requestedCount: 2 }, {
      configurable: { modelId, editProjectContext: JSON.stringify(activeProject) }
    }));
    const job = value<ShortsJob>(response);
    expect(job).toMatchObject({ outputMode: 'edit-tabs', stage: 'completed', cleanupComplete: true });
    expect(job.items).toHaveLength(2);
    const reopened = new ProjectStore(join(s.root, 'projects'), new ProjectLocationRegistry(join(s.root, 'locations.json')));
    for (const [index, item] of job.items.entries()) {
      expect(item.status).toBe('completed');
      const edit = await reopened.open(item.resultProjectId!);
      expect(edit?.editVersion).toEqual({ rootProjectId: s.project.id, parentProjectId: parent.id, number: index + 3, kind: 'shorts', autoClipRunId: job.id });
      expect(edit?.timeline.tracks.flatMap(track => track.clips)).toHaveLength(1);
      const folder = await reopened.resolveDirectory(item.resultProjectId!);
      expect(folder).toContain(join(await reopened.resolveDirectory(s.project.id), `AutoClip-${job.id}`));
      expect(await readFile(join(folder, 'short.mp4'))).toEqual(await readFile(s.sourcePath));
    }
    expect(await reopened.open(parent.id)).toEqual(before);
    // The working copy stays in the app. The finished shorts go to the project they were made from.
    expect(s.exports.startExportJob).toHaveBeenNthCalledWith(1, expect.objectContaining({ projectId: parent.id }), { temporary: true });
    for (const call of [2, 3]) expect(s.exports.startExportJob).toHaveBeenNthCalledWith(call, expect.anything(), { ownerProjectId: parent.id });
    expect(s.exports.startExportJob).toHaveBeenCalledTimes(3);
    expect(s.transcription.start).toHaveBeenCalledWith(expect.objectContaining({ projectId: expect.not.stringMatching(parent.id), assetId: expect.not.stringMatching(video.id) }));
    expect(s.exports.discardTemporaryOutput).toHaveBeenCalledWith('export-1');
  });

  it.each([false, true])('creates an editable visual short when no speech is available (has audio: %s)', async (hasSoundTrack) => {
    const s = await setup({ transcript: false });
    s.transcription.get.mockReturnValue({
      id: 'transcription-1', status: 'failed', progressPercent: 90, draft: undefined,
      errorCode: 'no_spoken_segments'
    } as unknown as ReturnType<typeof s.transcription.get>);
    const service = new ShortsService({
      ...s.dependencies,
      measureSource: async () => ({ durationMs: 12000, width: 640, height: 360, hasSoundTrack }),
      detectSceneCuts: async () => [4500],
      providerFor: () => { throw new Error('Visual fallback should work locally'); }
    });

    const started = value(await service.start({ ...s.request, requestedCount: 2, outputMode: 'edit-tabs' }));
    const job = await settled(service, started.id);
    expect(job).toMatchObject({ stage: 'completed', captions: [], cleanupComplete: true });
    expect(job.items).toHaveLength(2);
    expect(job.selection?.candidates.map(({ startMs, endMs }) => [startMs, endMs])).toEqual([[0, 4500], [4500, 12000]]);
    for (const item of job.items) {
      expect(item.status).toBe('ready');
      const project = await s.projects.open(item.resultProjectId!);
      expect(project?.timeline.tracks.flatMap((track) => track.clips)).toHaveLength(1);
      expect(project?.timeline.titles ?? []).toEqual([]);
    }
    expect(s.transcription.start).toHaveBeenCalledTimes(hasSoundTrack ? 1 : 0);
  });

  it('lays a song from this computer under every short, in a copy of its own, quieter while somebody speaks', async () => {
    const s = await setup();
    const songPath = join(s.root, 'song.mp3'); await writeFile(songPath, 'song bytes');
    const imported = await s.assets.import({ projectId: s.project.id, sourcePath: songPath, displayName: 'Trage de fiare.mp3', kind: 'audio', mimeType: 'audio/mpeg' });
    const request = { ...s.request, outputMode: 'edit-tabs' as const, musicAssetId: imported.id };
    // Its length is needed to place it.
    expect(await s.service.start(request)).toMatchObject({ ok: false, error: { code: 'ASSET_NOT_FOUND' } });
    await s.assets.updateMetadata({ projectId: s.project.id, assetId: imported.id, durationMs: 3_000 });
    expect(await s.service.start({ ...request, musicAssetId: s.asset.id })).toMatchObject({ ok: false, error: { code: 'ASSET_NOT_FOUND' } });
    expect(parseShortsStart({ ...request, outputMode: undefined })).toBeNull();

    const job = await settled(s.service, value(await s.service.start(request)).id);
    expect(job, JSON.stringify(job)).toMatchObject({ stage: 'completed' });
    expect(job.items).toHaveLength(2);
    for (const item of job.items) {
      const child = (await s.projects.open(item.resultProjectId!))!, song = child.assets.find(asset => asset.kind === 'audio')!, track = child.timeline.tracks.find(entry => entry.kind === 'audio')!;
      expect(song).toMatchObject({ displayName: 'Trage de fiare.mp3', metadata: { durationMs: 3_000 } });
      // A song that is shorter than the short ends before it.
      expect(track).toMatchObject({ name: 'Music', mix: { duckDb: 14 }, clips: [{ assetId: song.id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 3_000 }] });
      expect(child.timeline.loudnessLufs).toBe(-14);
      expect(await s.assets.getPlaybackSource(child.id, song.id)).not.toBeNull();
    }
  });

  const cueClips = (candidates = [{ id: 'shorts:cue:1', startMs: 30_000, endMs: 45_000, reason: 'Deadlifting', evidenceIds: ['visual-cue:30000:45000'], context: { completeThought: true, notes: '' }, focus: { x: 0.5, y: 0.5 } }]) =>
    vi.fn<NonNullable<ConstructorParameters<typeof ShortsService>[0]['findCueClips']>>(async () => ({ status: 'completed', candidates, warnings: ['1 more part fits the description, near 6:20.'] }));

  it('follows a visual cue without transcribing music or rendering an untouched timeline, and keeps only the part around each clip', async () => {
    const s = await setup({ transcript: false });
    const before = await s.projects.saveTimeline(s.project.id, placeClip((await s.projects.open(s.project.id))!.timeline, { trackId: INITIAL_VIDEO_TRACK_ID,
      clip: { id: 'whole', assetId: s.asset.id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 12_000, sourceDurationMs: 12_000 } })!);
    const sectionPath = join(s.root, 'section.mp4');
    await writeFile(sectionPath, 'one part');
    const discard = vi.fn(async () => undefined), extractSection = vi.fn(async () => ({ path: sectionPath, discard })), findCueClips = cueClips();
    const service = new ShortsService({ ...s.dependencies, findCueClips, extractSection,
      providerFor: () => { throw new Error('No transcript is selected from.'); },
      measureSource: async (projectId: string) => projectId === s.project.id ? { durationMs: 600_000, width: 1920, height: 1080, hasSoundTrack: true } : { durationMs: 35_000, width: 1920, height: 1080, hasSoundTrack: true } });
    const { minDurationMs: _min, maxDurationMs: _max, ...request } = s.request;
    const job = await settled(service, value(await service.start({ ...request, assetId: 'timeline', visualCue: ' every deadlift ', outputMode: 'edit-tabs', sourceMode: 'timeline' })).id);
    expect(job, JSON.stringify(job)).toMatchObject({ stage: 'completed', captions: [], selection: { warnings: ['1 more part fits the description, near 6:20.'] }, recipes: [{ section: { startMs: 20_000, endMs: 55_000 }, output: { fit: 'cover' } }] });
    expect(findCueClips).toHaveBeenCalledWith(expect.objectContaining({ projectId: s.project.id, assetId: s.asset.id, visualCue: 'every deadlift' }), expect.objectContaining({ durationMs: 600_000 }), expect.anything(), expect.any(Function));
    expect(s.transcription.start).not.toHaveBeenCalled();
    // Only the finished short is rendered.
    expect(s.exports.startExportJob).toHaveBeenCalledOnce();
    expect(extractSection).toHaveBeenCalledWith(expect.any(String), { startMs: 20_000, endMs: 55_000 }, expect.anything());
    expect(discard).toHaveBeenCalledOnce();
    const child = (await s.projects.open(job.items[0]!.resultProjectId!))!, clip = child.timeline.tracks.flatMap(track => track.clips)[0]!;
    expect([clip.sourceStartMs, clip.sourceEndMs, clip.sourceDurationMs]).toEqual([10_000, 25_000, 35_000]);
    expect(clip.effects.scale * 1080).toBeCloseTo(1920, 1);
    expect(child.assets[0]!.byteLength).toBe('one part'.length);
    expect(await s.projects.open(s.project.id)).toEqual(before);
  });

  it('refuses a cue the selected model cannot follow, but without one falls back to scene cuts', async () => {
    const s = await setup({ transcript: false });
    const findCueClips = vi.fn(async () => { throw new VisualCueError('Choose a local model with vision.'); });
    const service = new ShortsService({ ...s.dependencies, findCueClips, measureSource: async () => ({ durationMs: 12_000, width: 640, height: 360, hasSoundTrack: false }), detectSceneCuts: async () => [4500] });
    expect(await settled(service, value(await service.start({ ...s.request, visualCue: 'squats' })).id)).toMatchObject({ stage: 'failed', errorCode: 'visual_cue_failed', error: 'Choose a local model with vision.', cleanupComplete: true });
    expect(await settled(service, value(await service.start({ ...s.request, requestedCount: 2 })).id)).toMatchObject({ stage: 'review', selection: { candidates: [{ endMs: 4500 }, {}] } });
  });

  it('looks for action by itself when a recording has no speech, and refuses a source that changed', async () => {
    const s = await setup({ transcript: false });
    const findCueClips = cueClips(), extractSection = vi.fn();
    const service = new ShortsService({ ...s.dependencies, findCueClips, extractSection, measureSource: async () => ({ durationMs: 600_000, width: 1920, height: 1080, hasSoundTrack: false }) });
    const job = await settled(service, value(await service.start({ ...s.request, wholePicture: true })).id);
    expect(job).toMatchObject({ stage: 'review', recipes: [{ output: { fit: 'contain' } }] });
    expect(findCueClips).toHaveBeenCalledWith(expect.objectContaining({ visualCue: DEFAULT_VISUAL_CUE, requestedCount: 4 }), expect.anything(), expect.anything(), expect.any(Function));
    await writeFile((await s.assets.getPlaybackSource(s.project.id, s.asset.id))!.filePath, 'SYNTHETIC import bytes, not decodable video');
    value(await service.materialize({ jobId: job.id, candidateIds: ['shorts:cue:1'] }));
    expect(await settled(service, job.id)).toMatchObject({ stage: 'failed', items: [{ status: 'failed', error: 'Source changed since selection; select again.' }] });
    expect(extractSection).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-media', 'media', 'scene_media_invalid'],
    ['runtime-unavailable', 'configuration', 'scene_runtime_unavailable']
  ] as const)('reports a settled %s scene analysis failure', async (kind, failureKind, errorCode) => {
    const s = await setup({ transcript: false });
    const service = new ShortsService({
      ...s.dependencies,
      measureSource: async () => ({ durationMs: 12000, width: 640, height: 360, hasSoundTrack: false }),
      detectSceneCuts: async () => { throw new MediaProcessError(kind); }
    });
    const job = await settled(service, value(await service.start(s.request)).id);
    expect(job).toMatchObject({ stage: 'failed', failureKind, errorCode, cleanupComplete: true });
    expect(s.transcription.start).not.toHaveBeenCalled();
  });

  it('uses measured evidence, approves isolated editable projects and exports on fresh runs', async () => {
    const s = await setup();
    const before = await s.projects.open(s.project.id);
    const selected = await settled(s.service, value(await s.service.start(s.request)).id);
    expect(selected).toMatchObject({ stage: 'review', selection: { status: 'insufficient-evidence' }, captions: cues });
    const ids = selected.selection!.candidates.map(item => item.id);
    expect(ids).toHaveLength(2);
    expect((await s.projects.list())).toHaveLength(1); // Selection is read-only.
    value(await s.service.materialize({ jobId: selected.id, candidateIds: ids }));
    const created = await settled(s.service, selected.id);
    expect(created.stage).toBe('completed');
    expect(created.items.every(item => item.status === 'ready')).toBe(true);
    for (const [index, item] of created.items.entries()) {
      const output = await s.projects.open(item.resultProjectId!);
      expect(output?.editVersion).toMatchObject({ rootProjectId: s.project.id, parentProjectId: s.project.id, kind: 'shorts' });
      const clip = output!.timeline.tracks.flatMap(track => track.clips)[0]!;
      expect([clip.timelineStartMs, clip.sourceStartMs, clip.sourceEndMs]).toEqual([0, cues[index]!.startMs, cues[index]!.endMs]);
      expect(output!.timeline.titles?.map(title => [title.text, title.timelineStartMs, title.timelineEndMs])).toEqual([[cues[index]!.text, 0, 4000]]);
      expect(output!.assets[0]!.id).not.toBe(s.asset.id);
    }
    expect(await s.projects.open(s.project.id)).toEqual(before);
    expect(await readFile(s.sourcePath, 'utf8')).toBe('synthetic import bytes, not decodable video');
    const resultIds = created.items.map(item => item.resultProjectId!);
    const exportRun = value(await s.service.export({ jobId: created.id, resultProjectIds: resultIds }));
    expect(exportRun.id).not.toBe(created.id);
    const exported = await settled(s.service, exportRun.id);
    expect(exported.items.map(item => item.exportJobId)).toEqual(['export-1', 'export-2']);
    expect(s.exports.startExportJob.mock.calls[0]![0]).toMatchObject({ width: 1080, height: 1920, frameRate: 30 });
    const retry = await settled(s.service, value(await s.service.export({ jobId: exported.id, resultProjectIds: [resultIds[0]!] })).id);
    expect(retry.items[0]!.exportJobId).toBe('export-3');
    expect(value(await s.service.get({ jobId: exported.id })).items).toEqual(exported.items);
    const reopened = new ShortsService(s.dependencies);
    expect(value(await reopened.list({ projectId: s.project.id }))).toHaveLength(3);
  });
  it('publishes a child when a caption-based candidate ID exceeds the project name limit', async () => {
    const longCues = cues.map((cue, index) => ({ ...cue, id: `imported-subtitle-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-${index}` }));
    const s = await setup({ provider: async () => ({ candidates: longCues.map(cue => ({
      firstEvidenceId: cue.id, lastEvidenceId: cue.id, evidenceIds: [cue.id], reason: cue.text,
      context: { completeThought: true, notes: 'Complete passage' }
    })) }) });
    const source = (await s.projects.open(s.project.id))!;
    const draft = source.ai.transcriptionDraft!;
    await s.projects.saveAiProjectDocument(source.id, { ...source.ai, transcriptionDraft: { ...draft, cues: longCues } });
    const ready = await settled(s.service, value(await s.service.start({ ...s.request, outputMode: 'edit-tabs', requestedCount: 1 })).id);
    expect(ready.stage, JSON.stringify(ready.items)).toBe('completed');
    expect(ready.items[0]?.candidateId.length).toBeGreaterThan(80);
    const child = await s.projects.open(ready.items[0]!.resultProjectId!);
    expect(child?.editVersion).toMatchObject({ kind: 'shorts', parentProjectId: source.id });
  });

  it('automatically starts local transcription when missing and reports configuration separately', async () => {
    const s = await setup({ transcript: false });
    expect((await settled(s.service, value(await s.service.start(s.request)).id)).stage).toBe('review');
    expect(s.transcription.start).toHaveBeenCalledWith({ projectId: s.project.id, assetId: s.asset.id, language: 'auto' });
    s.transcription.runtimeStatus.mockResolvedValue({ ready: false });
    expect(await settled(s.service, value(await s.service.start(s.request)).id)).toMatchObject({ stage: 'failed', errorCode: 'transcription_not_configured' });
  });
  it('distinguishes insufficient evidence, provider failure and invalid input', async () => {
    const empty = await setup({ provider: async () => ({ candidates: [] }) });
    expect(await settled(empty.service, value(await empty.service.start(empty.request)).id)).toMatchObject({ stage: 'review', selection: { status: 'insufficient-evidence', candidates: [] } });
    const bad = await setup({ provider: async () => { throw new Error('provider secret and /private/path must stay private'); } });
    const failed = await settled(bad.service, value(await bad.service.start(bad.request)).id);
    expect(failed).toMatchObject({ stage: 'failed', errorCode: 'provider_failed' });
    expect(JSON.stringify(failed)).not.toContain('/private/path');
    expect(await bad.service.start({ ...bad.request, sourcePath: '/tmp/x' })).toMatchObject({ ok: false });
    expect(parseShortsStart({ ...bad.request, minDurationMs: NaN })).toBeNull();
  });
  it('keeps cancellation accepted separate from actual provider settlement', async () => {
    let release!: (value: unknown) => void;
    let started = false;
    const s = await setup({ provider: async () => { started = true; return new Promise(resolve => { release = resolve; }); } });
    const job = value(await s.service.start(s.request));
    while (!started) await new Promise(resolve => setTimeout(resolve, 1));
    expect(await s.service.cancel({ jobId: job.id })).toEqual({ ok: true, value: { accepted: true } });
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(value(await s.service.get({ jobId: job.id }))).toMatchObject({ stage: 'cancelling', cleanupComplete: false });
    release({ candidates: [] });
    expect(await settled(s.service, job.id)).toMatchObject({ stage: 'cancelled', cleanupComplete: true });
    expect(await s.projects.list()).toHaveLength(1);
  });
  it('keeps completed results through partial materialization and deletes failed projects', async () => {
    const s = await setup();
    const job = await settled(s.service, value(await s.service.start(s.request)).id);
    const actual = s.projects.saveTimeline.bind(s.projects);
    vi.spyOn(s.projects, 'saveTimeline').mockImplementationOnce(actual).mockRejectedValueOnce(new Error('Disk failure'));
    value(await s.service.materialize({ jobId: job.id, candidateIds: job.selection!.candidates.map(item => item.id) }));
    const result = await settled(s.service, job.id);
    expect(result.stage).toBe('partial');
    expect(result.items.map(item => item.status)).toEqual(['ready', 'failed']);
    expect(await s.projects.list()).toHaveLength(2);
  });
  it('waits beyond cancelled export status until cleanup settles', async () => {
    const s = await setup();
    const selection = await settled(s.service, value(await s.service.start(s.request)).id);
    value(await s.service.materialize({ jobId: selection.id, candidateIds: [selection.selection!.candidates[0]!.id] }));
    const created = await settled(s.service, selection.id);
    let clean = false;
    s.exports.isSettled.mockImplementation(() => clean);
    s.exports.getExportJob.mockImplementation(async ({ jobId }) => ({ ok: true, value: { id: jobId, state: { kind: 'cancelled' } } }));
    const exportRun = value(await s.service.export({ jobId: created.id, resultProjectIds: [created.items[0]!.resultProjectId!] }));
    while (!s.exports.startExportJob.mock.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
    value(await s.service.cancel({ jobId: exportRun.id }));
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(value(await s.service.get({ jobId: exportRun.id }))).toMatchObject({ stage: 'cancelling', cleanupComplete: false });
    clean = true;
    expect(await settled(s.service, exportRun.id)).toMatchObject({ stage: 'cancelled', cleanupComplete: true });
    expect(await s.projects.open(created.items[0]!.resultProjectId!)).not.toBeNull();
  });
  it('refuses changed media after review and cleans copied results', async () => {
    const s = await setup();
    const job = await settled(s.service, value(await s.service.start(s.request)).id);
    const source = await s.assets.getPlaybackSource(s.project.id, s.asset.id);
    await writeFile(source!.filePath, 'changed source after evidence review');
    value(await s.service.materialize({ jobId: job.id, candidateIds: [job.selection!.candidates[0]!.id] }));
    expect(await settled(s.service, job.id)).toMatchObject({ stage: 'failed', items: [{ status: 'failed' }] });
    expect(await s.projects.list()).toHaveLength(1);
  });
  it('cancels during a copy, waits for that copy, and removes only the incomplete project', async () => {
    const s = await setup();
    const job = await settled(s.service, value(await s.service.start(s.request)).id);
    let release!: () => void;
    let copying = false;
    const actual = s.assets.import.bind(s.assets);
    vi.spyOn(s.assets, 'import').mockImplementation(async input => {
      copying = true;
      await new Promise<void>(resolve => { release = resolve; });
      return actual(input);
    });
    value(await s.service.materialize({ jobId: job.id, candidateIds: job.selection!.candidates.map(item => item.id) }));
    while (!copying) await new Promise(resolve => setTimeout(resolve, 1));
    value(await s.service.cancel({ jobId: job.id }));
    expect(value(await s.service.get({ jobId: job.id }))).toMatchObject({ stage: 'cancelling', cleanupComplete: false });
    release();
    const cancelled = await settled(s.service, job.id);
    expect(cancelled.items.map(item => item.status)).toEqual(['cancelled', 'cancelled']);
    expect(await s.projects.list()).toHaveLength(1);
  });
  it('loads interrupted runs without resuming or claiming crash cleanup', async () => {
    const s = await setup();
    const job = await settled(s.service, value(await s.service.start(s.request)).id);
    await writeFile(join(s.root, 'shorts-jobs', `${job.id}.json`), JSON.stringify({ ...job, stage: 'exporting', cleanupComplete: false }));
    const restarted = new ShortsService(s.dependencies);
    expect(value(await restarted.get({ jobId: job.id }))).toMatchObject({ stage: 'failed', errorCode: 'interrupted', cleanupComplete: false });
    expect(s.exports.startExportJob).not.toHaveBeenCalled();
  });
});

describe('shorts from a video with left-out parts', () => {
  const marked = async (leftOut: readonly { startMs: number; endMs: number }[], options: Parameters<typeof setup>[0] = {}) => {
    const s = await setup(options);
    await s.projects.saveLeftOut(s.project.id, new Map([[s.asset.id, leftOut]]));
    return s;
  };
  it('chooses no speech from them, and every copy of the file keeps the marks', async () => {
    const choose = vi.fn<ShortsSelectionProvider>(async () => ({ candidates: [{ firstEvidenceId: 'b', lastEvidenceId: 'b', reason: 'Second', evidenceIds: ['b'], context: { completeThought: true, notes: '' } }] })), leftOut = [{ startMs: 2_000, endMs: 6_000 }], s = await marked(leftOut, { provider: choose });
    const job = await settled(s.service, value(await s.service.start(s.request)).id);
    expect(choose.mock.calls[0]![0].transcript.map(cue => cue.id)).toEqual(['b']);
    const made = await settled(s.service, value(await s.service.materialize({ jobId: job.id, candidateIds: [job.selection!.candidates[0]!.id] })).id);
    expect((await s.projects.open(made.items[0]!.resultProjectId!))!.assets[0]!.leftOut).toEqual(leftOut);
  });
  it('drops a short that is mostly left out', async () => {
    const s = await marked([{ startMs: 5_100, endMs: 6_900 }], { provider: async () => ({ candidates: [{ firstEvidenceId: 'a', lastEvidenceId: 'b', reason: 'Both', evidenceIds: ['a', 'b'], context: { completeThought: true, notes: '' } }] }) });
    const kept = await settled(s.service, value(await s.service.start(s.request)).id), dropped = await settled(s.service, value(await s.service.start({ ...s.request, minDurationMs: 9_000 })).id);
    expect(kept.selection!.candidates).toHaveLength(1);
    expect(dropped.selection).toMatchObject({ candidates: [], warnings: expect.arrayContaining([expect.stringContaining('Remove people')]) });
  });
  it('cuts by scene only inside what stays', async () => {
    const s = await marked([{ startMs: 4_000, endMs: 7_000 }], { transcript: false });
    const service = new ShortsService({ ...s.dependencies, measureSource: async () => ({ durationMs: 12_000, width: 640, height: 360, hasSoundTrack: false }) });
    const job = await settled(service, value(await service.start({ ...s.request, minDurationMs: 3_000, requestedCount: 2 })).id);
    expect(job.selection!.candidates.map(clip => [clip.startMs, clip.endMs])).toEqual([[0, 4_000], [7_000, 12_000]]);
  });
  it('looks only at what stays, and keeps no left-out footage around a clip', async () => {
    const leftOut = [{ startMs: 4_000, endMs: 5_000 }], s = await marked(leftOut, { transcript: false }), sections: unknown[] = [];
    const findCueClips = vi.fn(async () => ({ status: 'completed' as const, warnings: [], candidates: [{ id: 'shorts:cue:1', startMs: 6_000, endMs: 9_000, reason: 'Set', evidenceIds: ['x'], context: { completeThought: true, notes: '' } }] }));
    const service = new ShortsService({ ...s.dependencies, findCueClips, extractSection: async (_file, section) => { sections.push(section); return { path: s.sourcePath, discard: async () => {} }; } });
    const job = await settled(service, value(await service.start({ ...s.request, visualCue: 'squats' })).id);
    expect(findCueClips).toHaveBeenCalledWith(expect.objectContaining({ leftOut }), expect.anything(), expect.anything(), expect.anything());
    expect(job.recipes![0]!.section!.startMs).toBe(5_000);
    // The choice changed after the clips were found, and this one is no longer wanted.
    await s.projects.saveLeftOut(s.project.id, new Map([[s.asset.id, [{ startMs: 7_000, endMs: 8_000 }]]]));
    const made = await settled(service, value(await service.materialize({ jobId: job.id, candidateIds: ['shorts:cue:1'] })).id);
    expect(made.items[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('Remove people') });
    expect(sections).toEqual([]);
  });
});

it('refuses automatic shorts before transcription or source rendering when caption rendering is unavailable', async () => {
  const s = await setup();
  s.exports.getFfmpegRuntimeStatus.mockResolvedValue({ ok: true, value: { kind: 'unavailable', reason: 'Caption rendering is unavailable.' } });
  expect(await s.service.start({ ...s.request, outputMode: 'edit-tabs' })).toMatchObject({ ok: false, error: { message: 'Caption rendering is unavailable.' } });
  expect(s.transcription.start).not.toHaveBeenCalled();
  expect(s.exports.startExportJob).not.toHaveBeenCalled();
});
