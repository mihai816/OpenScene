import { execFile } from 'node:child_process';
import { mkdtemp, open, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { createEmptyAiProjectDocument } from '../src/shared/aiProjectDomain';
import { exportableAudioTracks, timelineWithoutAudioTracks } from '../src/shared/exportSound';
import { parseStartExportJobInput } from '../src/shared/exportValidators';
import { DEFAULT_CLIP_EFFECTS, PROJECT_SCHEMA_VERSION, TIMELINE_SCHEMA_VERSION, type LocalProjectSnapshot, type MediaAsset } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const at = '2026-12-26T00:00:00.000Z';
const asset = (id: string, kind: 'video' | 'audio'): MediaAsset => ({ id, displayName: id, projectRelativePath: `assets/${id}`, kind, mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav',
  byteLength: 4, metadata: kind === 'video' ? { durationMs: 1_000, width: 320, height: 180 } : { durationMs: 1_000 }, createdAt: at, updatedAt: at });
const clip = (assetId: string) => ({ id: `clip-${assetId}`, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 1_000, sourceDurationMs: 1_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: [] });
const project: LocalProjectSnapshot = {
  schemaVersion: PROJECT_SCHEMA_VERSION, id: 'project_01', name: 'Gym', createdAt: at, updatedAt: at, assets: [asset('picture', 'video'), asset('music', 'audio')], ai: createEmptyAiProjectDocument(),
  timeline: { schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], tracks: [
    { id: 'video-1', name: 'Video', kind: 'video', clips: [clip('picture')] },
    { id: 'audio 1', name: 'Audio', kind: 'audio', mix: { gainDb: 0, pan: 0, muted: false }, clips: [clip('music')] },
    { id: 'audio-2', name: 'Muted', kind: 'audio', mix: { gainDb: 0, pan: 0, muted: true }, clips: [clip('music')].map(row => ({ ...row, id: 'clip-muted' })) }
  ] }
};

describe('sound left out of one export', () => {
  it('offers audible audio tracks and accepts only audio tracks of the timeline', () => {
    expect(exportableAudioTracks(project.timeline).map(track => track.id)).toEqual(['audio 1']);
    expect(timelineWithoutAudioTracks(project.timeline, [])).toBe(project.timeline);
    expect(timelineWithoutAudioTracks(project.timeline, ['audio 1'])?.tracks.map(track => track.id)).toEqual(['video-1', 'audio-2']);
    expect(timelineWithoutAudioTracks(project.timeline, ['video-1'])).toBeNull();
    expect(timelineWithoutAudioTracks(project.timeline, ['gone'])).toBeNull();
    expect(parseStartExportJobInput({ projectId: 'project_01', excludedAudioTrackIds: ['audio 1'] })).toEqual({ projectId: 'project_01', excludedAudioTrackIds: ['audio 1'] });
    for (const wrong of ['audio 1', [1], [''], ['a', 'a']]) expect(parseStartExportJobInput({ projectId: 'project_01', excludedAudioTrackIds: wrong })).toBeNull();
  });

  describe('in the rendered file', () => {
    let root: string;
    beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'export-sound-')); });
    afterEach(async () => { await rm(root, { recursive: true, force: true }); });

    it('keeps the music by default and drops it only when asked', async context => {
      const ffmpeg = await discoverFfmpeg();
      if (ffmpeg.kind === 'unavailable') return context.skip();
      const files: Record<string, string> = { picture: join(root, 'picture.mp4'), music: join(root, 'music.wav') };
      await run(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=1', '-pix_fmt', 'yuv420p', files.picture!]);
      await run(ffmpeg.executablePath, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', files.music!]);
      const work: Promise<void>[] = [];
      let count = 0;
      const service = new ExportIpcService({
        projects: { open: async () => project }, jobs: new ExportJobStore({ createId: () => `export_${++count}` }), exportsRoot: join(root, 'exports'),
        assets: { openPlaybackSource: async (_project, id) => ({ file: await open(files[id]!, 'r'), filePath: files[id]!, mimeType: 'video/mp4', byteLength: (await stat(files[id]!)).size }) },
        discoverFfmpeg: async () => ffmpeg, runInBackground: task => { work.push(task()); }
      });
      const hasSound = async (input: object): Promise<boolean> => {
        const started = await service.startExportJob({ projectId: project.id, width: 320, height: 180, ...input });
        if (!started.ok) throw new Error(started.error.message);
        await Promise.all(work);
        expect(await service.getExportJob({ jobId: started.value.id })).toMatchObject({ value: { state: { kind: 'completed' } } });
        // A muted track still gives the file a silent stream, so loudness is what counts.
        const { stderr } = await run(ffmpeg.executablePath, ['-i', join(root, 'exports', `${started.value.id}.mp4`), '-af', 'volumedetect', '-vn', '-f', 'null', '-']);
        const loudest = Number(/max_volume: (-?[\d.]+) dB/u.exec(stderr)?.[1] ?? Number.NaN);
        expect(loudest).not.toBeNaN();
        return loudest > -60;
      };
      expect(await hasSound({})).toBe(true);
      expect(await hasSound({ excludedAudioTrackIds: ['audio 1'] })).toBe(false);
      const [kept, dropped] = await Promise.all(['export_1', 'export_2'].map(async id => JSON.parse(await readFile(join(root, 'exports', `${id}.provenance.json`), 'utf8'))));
      expect(kept.delivery).not.toHaveProperty('excludedAudioTrackIds');
      expect(dropped.delivery.excludedAudioTrackIds).toEqual(['audio 1']);
      expect(dropped.projectRevision).toEqual(kept.projectRevision);
      expect(await service.startExportJob({ projectId: project.id, excludedAudioTrackIds: ['gone'] })).toMatchObject({ ok: false, error: { code: 'EXPORT_REFUSED' } });
      expect(project.timeline.tracks).toHaveLength(3);
    }, 90_000);
  });
});
