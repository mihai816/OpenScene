import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { startFfmpegExportProcess } from '../src/main/ffmpegExportProcess';
import { compileFfmpegTimeline } from '../src/main/ffmpegTimelineCompiler';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION } from '../src/shared/timelineTypes';
import type { TimelineDocument } from '../src/shared/timelineTypes';

const execFileAsync = promisify(execFile);

describe('FFmpeg export end to end', () => {
  it('renders a v3 timeline to a playable H.264/AAC MP4 through the discovered local binary', async () => {
    const discovery = await discoverFfmpeg();
    if (discovery.kind === 'unavailable') {
      throw new Error(discovery.reason);
    }
    const root = await mkdtemp(join(tmpdir(), 'ffmpeg-export-e2e-'));
    const sourcePath = join(root, 'source clip.mp4');
    const outputPath = join(root, 'output.mp4');
    await execFileAsync(discovery.executablePath, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:r=24:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', sourcePath
    ]);
    const timeline: TimelineDocument = {
      schemaVersion: TIMELINE_SCHEMA_VERSION,
      tracks: [
        {
          id: 'video-track', name: 'Video', kind: 'video', clips: [{
            id: 'video-clip', assetId: 'video-asset', timelineStartMs: 0, sourceStartMs: 0,
            sourceEndMs: 1_000, sourceDurationMs: 1_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: []
          }]
        },
        {
          id: 'audio-track', name: 'Audio', kind: 'audio', mix: DEFAULT_AUDIO_TRACK_MIX, clips: [{
            id: 'audio-clip', assetId: 'audio-asset', timelineStartMs: 0, sourceStartMs: 0,
            sourceEndMs: 1_000, sourceDurationMs: 1_000, effects: DEFAULT_CLIP_EFFECTS, keyframes: []
          }]
        }
      ],
      transitions: []
    };
    const compiled = compileFfmpegTimeline({
      timeline,
      assetPaths: new Map([['video-asset', sourcePath], ['audio-asset', sourcePath]]),
      outputPath,
      width: 64,
      height: 64,
      frameRate: 24
    });

    await startFfmpegExportProcess({
      executablePath: discovery.executablePath,
      args: compiled.args,
      durationMs: compiled.durationMs,
      onProgress: () => undefined
    }).completion;
    const inspected = await execFileAsync(discovery.executablePath, ['-hide_banner', '-i', outputPath, '-f', 'null', '-']);

    expect(inspected.stderr).toContain('Video: h264');
    expect(inspected.stderr).toContain('Audio: aac');
  }, 20_000);

  it('shows no black frame where two pieces of slowed footage meet', async () => {
    const discovery = await discoverFfmpeg();
    if (discovery.kind === 'unavailable') throw new Error(discovery.reason);
    const root = await mkdtemp(join(tmpdir(), 'ffmpeg-slow-cuts-')), sourcePath = join(root, 'source.mp4'), outputPath = join(root, 'output.mp4');
    await execFileAsync(discovery.executablePath, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=white:s=64x64:r=60:d=4', '-c:v', 'mpeg4', '-an', sourcePath]);
    // Slower than half speed, 60 fps footage has no new frame for some output frames, and the cuts do not fall on one.
    const cuts = [0, 607, 1_231, 1_846, 2_469, 3_077], clips = cuts.slice(1).map((endMs, index) => {
      const startMs = cuts[index]!, sourceEndMs = Math.round((endMs - startMs) * 0.41);
      return { id: `piece-${index}`, assetId: 'source', timelineStartMs: startMs, sourceStartMs: 0, sourceEndMs, sourceDurationMs: 4_000, effects: { ...DEFAULT_CLIP_EFFECTS, speed: sourceEndMs / (endMs - startMs) }, keyframes: [] };
    });
    const compiled = compileFfmpegTimeline({ timeline: { schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'video', name: 'Video', kind: 'video', clips }], transitions: [] },
      assetPaths: new Map([['source', sourcePath]]), outputPath, width: 64, height: 64, frameRate: 30 });
    await startFfmpegExportProcess({ executablePath: discovery.executablePath, args: compiled.args, durationMs: compiled.durationMs, onProgress: () => undefined }).completion;
    const levels = await execFileAsync(discovery.executablePath, ['-hide_banner', '-loglevel', 'error', '-i', outputPath, '-vf', 'scale=1:1,format=gray', '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer' });
    const frames = [...levels.stdout];
    expect(frames.length).toBeGreaterThanOrEqual(92);
    expect(frames.flatMap((level, index) => level < 200 ? [index] : [])).toEqual([]);
  }, 20_000);
});
