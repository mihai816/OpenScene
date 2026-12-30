import { execFile } from 'node:child_process';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { levelsDb, readSoundEnergy, readSoundPeaks } from '../src/main/audioAnalysis';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import { keptRanges, pauseThresholdDb, songStart, speechPauses } from '../src/shared/audioRhythm';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type ClipEffects, type PersistedTimelineClip, type TimelineDocument } from '../src/shared/timelineTypes';

const run = promisify(execFile);
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const available = await run(ffmpeg, ['-version']).then(() => true, () => false);

const clip = (id: string, assetId: string, endMs: number, effects: Partial<ClipEffects> = {}): PersistedTimelineClip =>
  ({ id, assetId, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: endMs, sourceDurationMs: endMs, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] });
/** A talking picture and a music bed. */
const talk = (durationMs: number, mix = {}, effects: Partial<ClipEffects> = {}): TimelineDocument => ({ schemaVersion: TIMELINE_SCHEMA_VERSION, transitions: [], tracks: [
  { id: 'v', name: 'V', kind: 'video', clips: [clip('talk', 'voice', durationMs, effects)] },
  { id: 'm', name: 'Music', kind: 'audio', mix: { ...DEFAULT_AUDIO_TRACK_MIX, ...mix }, clips: [clip('bed', 'music', durationMs)] }
] });

describe('pauses', () => {
  const levels = (text: string) => [...text].flatMap((mark) => Array.from({ length: 50 }, () => mark === '#' ? -18 : -62));
  it('finds quiet stretches relative to the recording and leaves breath around words', () => {
    const levelsDb = levels('_##__##_');
    const thresholdDb = pauseThresholdDb(levelsDb)!;
    const pauses = speechPauses([{ startMs: 0, endMs: 4000, levelsDb, thresholdDb }], 4000, { minPauseMs: 450, paddingMs: 90 });
    expect(pauses).toEqual([{ startMs: 0, endMs: 410 }, { startMs: 1590, endMs: 2410 }, { startMs: 3590, endMs: 4000 }]);
    expect(keptRanges(pauses, 4000)).toEqual([{ startMs: 410, endMs: 1590 }, { startMs: 2410, endMs: 3590 }]);
  });
  it('does not call steady sound a pause, or cut where nobody is recorded', () => {
    expect(pauseThresholdDb(Array.from({ length: 100 }, (_, index) => -20 + index % 3))).toBeNull();
    expect(speechPauses([{ startMs: 0, endMs: 1000, levelsDb: levels('##'), thresholdDb: -40 }], 5000, { minPauseMs: 300, paddingMs: 0 })).toEqual([]);
  });
  it('keeps a moment when any voice is talking', () => {
    const voice = (text: string) => ({ startMs: 0, endMs: text.length * 500, levelsDb: levels(text), thresholdDb: -40 });
    expect(speechPauses([voice('#__#'), voice('_#__')], 2000, { minPauseMs: 300, paddingMs: 0 })).toEqual([{ startMs: 1000, endMs: 1500 }]);
  });
  it('lets a music bed play through the cuts', () => {
    const cut = retainTimelineRanges(talk(10_000, { duckDb: 12 }), [{ startMs: 0, endMs: 2000 }, { startMs: 5000, endMs: 8000 }], { continuousTrackIds: new Set(['m']) });
    expect(cut.tracks[0]!.clips).toHaveLength(2);
    expect(cut.tracks[1]!.clips).toMatchObject([{ id: 'bed', timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 5000 }]);
  });
});

describe('sound settings', () => {
  it('are reachable as operations, saved, and kept through cuts', () => {
    const result = applyEditorOperations(talk(6000), [{ action: 'track.mix', trackId: 'm', mix: { duckDb: 12 } }, { action: 'audio.loudness', lufs: -14 }, { action: 'clip.effects', clipId: 'talk', effects: { denoise: 0.4 } }]);
    if (!result.success) throw new Error(result.error);
    const saved = parseTimelineDocument(JSON.parse(JSON.stringify(result.timeline)))!;
    expect(saved).toEqual(result.timeline);
    const cut = retainTimelineRanges(saved, [{ startMs: 1000, endMs: 3000 }]);
    expect(cut).toMatchObject({ loudnessLufs: -14, tracks: [{ clips: [{ effects: { denoise: 0.4 } }] }, { mix: { duckDb: 12 } }] });
    const off = applyEditorOperations(saved, [{ action: 'audio.loudness', lufs: null }]);
    expect(off.success && off.timeline).not.toHaveProperty('loudnessLufs');
  });
  it('refuse values outside their range', () => {
    for (const operation of [{ action: 'audio.loudness', lufs: -3 }, { action: 'track.mix', trackId: 'm', mix: { duckDb: 90 } }, { action: 'clip.effects', clipId: 'talk', effects: { denoise: 2 } }]) {
      expect(applyEditorOperations(talk(6000), [operation]).success).toBe(false);
    }
    expect(parseTimelineDocument({ ...talk(6000), loudnessLufs: 'loud' })).toBeNull();
  });
  it('leave the graph alone when unused', () => {
    const { args } = compileFfmpegTimeline({ timeline: talk(6000), assetPaths: new Map([['voice', 'v.mp4'], ['music', 'm.wav']]), outputPath: 'o.mp4', width: 320, height: 240, frameRate: 30 });
    expect(args.join(' ')).not.toMatch(/sidechaincompress|loudnorm|afftdn/);
  });
});

describe.skipIf(!available)('rendered sound', () => {
  let directory = '';
  const file = (name: string) => join(directory, name);
  /** Voice: 880 Hz bursts at 1–2 s and 4–5 s over faint hiss. Music: a steady 220 Hz tone. Beat: clicks at 120 BPM. */
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'openscene-audio-'));
    const voice = "aevalsrc='0.4*sin(2*PI*880*t)*(between(t,1,2)+between(t,4,5))+0.004*(random(0)*2-1)':d=6:s=48000";
    await Promise.all([
      run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x120:r=30:d=6', '-f', 'lavfi', '-i', voice, '-c:v', 'libx264', '-c:a', 'aac', file('voice.mp4')]),
      run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=220:d=6:r=48000,volume=2', file('music.wav')]),
      run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.7*sin(2*PI*70*t)*exp(-18*mod(t,0.5))+0.15*sin(2*PI*440*t)+0.2*(random(0)*2-1)*exp(-40*mod(t,0.25))':d=16:s=44100", file('beat.wav')])
    ]);
  }, 60_000);
  afterAll(async () => { await rm(directory, { recursive: true, force: true }); });

  const paths = () => new Map([['voice', file('voice.mp4')], ['music', file('music.wav')]]);
  async function render(timeline: TimelineDocument, name: string): Promise<string> {
    const { args } = compileFfmpegTimeline({ timeline, assetPaths: paths(), audibleAssetIds: new Set(['voice']), outputPath: file(name), width: 160, height: 120, frameRate: 30 });
    await run(ffmpeg, args);
    return file(name);
  }
  async function level(path: string, startS: number, endS: number, filter = 'anull'): Promise<number> {
    const { stderr } = await run(ffmpeg, ['-hide_banner', '-ss', String(startS), '-t', (endS - startS).toFixed(3), '-i', path, '-vn', '-af', `${filter},volumedetect`, '-f', 'null', '-']);
    return Number(/mean_volume: (-?[\d.]+)/.exec(stderr)![1]);
  }
  const musicOnly = 'lowpass=f=300,lowpass=f=300,lowpass=f=300';

  it('drops music under speech by the amount asked and brings it back', async () => {
    const [plain, ducked] = await Promise.all([render(talk(6000), 'plain.mp4'), render(talk(6000, { duckDb: 12 }), 'ducked.mp4')]);
    const drop = async (from: number, to: number) => await level(plain, from, to, musicOnly) - await level(ducked, from, to, musicOnly);
    expect(await drop(1.4, 1.9)).toBeGreaterThan(9);
    expect(await drop(1.4, 1.9)).toBeLessThan(12.5);
    expect(await drop(0.2, 0.9)).toBeLessThan(1);
    expect(await drop(3.3, 3.9)).toBeLessThan(1.5);
    // The voice itself is untouched, and the bed plays to the end after it stops.
    expect(Math.abs(await level(plain, 1.4, 1.9, 'highpass=f=700') - await level(ducked, 1.4, 1.9, 'highpass=f=700'))).toBeLessThan(1);
    expect(await level(ducked, 5.6, 5.95)).toBeGreaterThan(-40);
  }, 60_000);

  it('brings the whole mix to the chosen loudness at a normal sample rate', async () => {
    const path = await render({ ...talk(6000), loudnessLufs: -14 }, 'loud.mp4');
    const { stderr } = await run(ffmpeg, ['-hide_banner', '-i', path, '-vn', '-af', 'ebur128', '-f', 'null', '-']);
    const loudness = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+)/.exec(stderr)![1]);
    expect(Math.abs(loudness + 14)).toBeLessThan(1.5);
    expect(stderr).toMatch(/Audio: aac.*48000 Hz/);
  }, 60_000);

  it('cleans hiss without touching the voice', async () => {
    const quiet = { ...talk(6000), tracks: talk(6000).tracks.slice(0, 1) };
    const clean = { ...talk(6000, {}, { denoise: 0.8 }), tracks: talk(6000, {}, { denoise: 0.8 }).tracks.slice(0, 1) };
    const [before, after] = await Promise.all([render(quiet, 'hiss.mp4'), render(clean, 'clean.mp4')]);
    expect(await level(before, 2.6, 3.8) - await level(after, 2.6, 3.8)).toBeGreaterThan(6);
    expect(Math.abs(await level(before, 1.2, 1.9) - await level(after, 1.2, 1.9))).toBeLessThan(1);
  }, 60_000);

  it('cuts pauses into a child edit and finds beats on the timeline', async () => {
    const root = file('projects');
    const store = new ProjectStore(root), assets = new AssetLibraryStore(root, store);
    const project = await store.create({ name: 'Talk' });
    const voice = await assets.import({ projectId: project.id, sourcePath: file('voice.mp4'), displayName: 'voice', kind: 'video', mimeType: 'video/mp4' });
    const music = await assets.import({ projectId: project.id, sourcePath: file('beat.wav'), displayName: 'beat', kind: 'audio', mimeType: 'audio/wav' });
    await assets.updateMetadata({ projectId: project.id, assetId: voice.id, durationMs: 6000 });
    await assets.updateMetadata({ projectId: project.id, assetId: music.id, durationMs: 16_000 });
    const base = talk(6000, { duckDb: 12 });
    await store.saveTimeline(project.id, { ...base, tracks: [
      { ...base.tracks[0]!, clips: [{ ...clip('talk', voice.id, 6000) }] },
      { ...base.tracks[1]!, clips: [{ ...clip('bed', music.id, 16_000), timelineStartMs: 1000, sourceStartMs: 2000 }] }
    ] as TimelineDocument['tracks'] });
    const server = new OpenVideoMcpServer();
    server.setServices(store);
    server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);

    const beats = await server.findProjectBeats({ projectId: project.id, clipId: 'bed' }) as { success: boolean; bpm: number; beatsMs: number[] };
    expect(beats.success).toBe(true);
    expect(beats.bpm).toBeGreaterThan(118); expect(beats.bpm).toBeLessThan(122);
    for (const beat of beats.beatsMs.slice(1, -1)) expect(Math.abs(beat / 500 - Math.round(beat / 500)) * 500).toBeLessThanOrEqual(30);

    const cut = await server.removeProjectPauses({ projectId: project.id });
    expect(cut).toMatchObject({ success: true, pausesCut: 3 });
    const child = (await store.open((cut as { projectId: string }).projectId))!;
    const spoken = child.timeline.tracks[0]!.clips;
    expect(spoken).toHaveLength(2);
    expect(Math.abs(spoken[0]!.sourceStartMs - 910)).toBeLessThan(60);
    expect(Math.abs(spoken[1]!.sourceEndMs - 5090)).toBeLessThan(60);
    expect(child.timeline.tracks[1]!.clips).toHaveLength(1);
    expect(await server.removeProjectPauses({ projectId: project.id, assetIds: ['missing'] })).toMatchObject({ success: false });
  }, 60_000);

  it('reads levels in ten millisecond steps', async () => {
    const energy = await readSoundEnergy({ ffmpegPath: ffmpeg, filePath: file('voice.mp4'), startMs: 1000, endMs: 3000 });
    expect(Math.abs(energy!.full.length - 200)).toBeLessThan(3);
    const levels = levelsDb(energy!.full);
    expect(levels[50]! - levels[150]!).toBeGreaterThan(30);
    expect(await readSoundEnergy({ ffmpegPath: ffmpeg, filePath: file('missing.wav'), startMs: 0, endMs: 1000 })).toBeNull();
  });

  it('reads the shape of a sound, one side alone included', async () => {
    const path = file('one-side.mov');
    // Two seconds: silence, then a tone on the right side only.
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64:r=10:d=2', '-f', 'lavfi', '-i', "aevalsrc='0|0.5*sin(2*PI*440*t)*gte(t,1)':s=48000:d=2", '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', '-y', path]);
    const peaks = await readSoundPeaks({ ffmpegPath: ffmpeg, filePath: path, peaksPerSecond: 20 });
    expect(Math.abs(peaks!.length - 40)).toBeLessThan(2);
    expect(Math.max(...peaks!.slice(0, 18))).toBeLessThan(0.01);
    expect(Math.min(...peaks!.slice(22, 38))).toBeGreaterThan(0.4);
    const silent = file('no-sound.mov');
    await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64:r=10:d=1', '-c:v', 'mpeg4', '-y', silent]);
    expect(await readSoundPeaks({ ffmpegPath: ffmpeg, filePath: silent, peaksPerSecond: 20 })).toBeNull();
  });

  it('reads media in every container a project takes, but no list that points to other files', async () => {
    const peaks = (name: string) => readSoundPeaks({ ffmpegPath: ffmpeg, filePath: file(name), peaksPerSecond: 20 });
    for (const [name, codec] of [['tone.wav', 'pcm_s16le'], ['tone.mp4', 'aac'], ['tone.mov', 'aac'], ['tone.m4a', 'aac'], ['tone.mp3', 'libmp3lame'], ['tone.webm', 'libopus'], ['tone.opus', 'libopus']] as const) {
      await run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=440:d=1', '-c:a', codec, '-y', file(name)]);
      expect(await peaks(name), name).not.toBeNull();
    }
    await writeFile(file('list.mp4'), "ffconcat version 1.0\nfile 'tone.wav'\n");
    expect(await peaks('list.mp4')).toBeNull();
  });
});

describe('where a song starts', () => {
  // 60 seconds at 120 beats a minute: building up, then a drop at 24 s, then a quieter ending from 44 s.
  const steps = 6_000, beats = Array.from({ length: 120 }, (_, index) => index * 500);
  const level = (low: number, high: number, dropAt: number, endAt: number): number[] => Array.from({ length: steps }, (_, index) => { const ms = index * 10, near = ms % 500 < 100 ? 1 : 0.2; return near * (ms >= dropAt && ms < endAt ? high : low); });
  const energy = { bass: level(0.05, 1, 24_000, 44_000), full: level(0.3, 1, 24_000, 44_000) };

  it('puts the lift of the song on the big moment of the picture', () => {
    expect(songStart(energy, beats, { dropMs: 8_000, durationMs: 14_000, songMs: 60_000 })).toEqual({ startMs: 16_000, dropMs: 24_000, lifts: true });
  });

  it('does not wait long in a quiet opening for the lift', () => {
    // Next to nothing for 24 seconds, as a song with sirens before the band comes in.
    const sirens = { bass: level(0.001, 1, 24_000, 60_000), full: level(0.02, 1, 24_000, 60_000) };
    // The only lift there is comes in after four seconds instead of after twelve.
    expect(songStart(sirens, beats, { dropMs: 12_000, durationMs: 30_000, songMs: 60_000 })).toEqual({ startMs: 20_000, dropMs: 24_000, lifts: true, landsMs: 4_000 });
    // A lift that is no further in than that is on the big moment as ever.
    expect(songStart(sirens, beats, { dropMs: 3_000, durationMs: 30_000, songMs: 60_000 })).toEqual({ startMs: 21_000, dropMs: 24_000, lifts: true });
    // A second lift with the song playing before it is taken instead: a break from 40 to 44 seconds.
    const again = { bass: sirens.bass.map((value, index) => index >= 4_000 && index < 4_400 ? value * 0.02 : value), full: sirens.full.map((value, index) => index >= 4_000 && index < 4_400 ? value * 0.05 : value) };
    expect(songStart(again, beats, { dropMs: 12_000, durationMs: 14_000, songMs: 60_000 })).toEqual({ startMs: 32_000, dropMs: 44_000, lifts: true });
  });

  it('never starts before the song or runs past its end', () => {
    // The lift comes too soon for the eight seconds before it, so a loud beat that fits is taken.
    const early = { bass: level(0.01, 1, 4_000, 44_000), full: level(0.05, 1, 4_000, 44_000) }, start = songStart(early, beats, { dropMs: 8_000, durationMs: 14_000, songMs: 60_000 })!;
    expect(start.startMs).toBeGreaterThanOrEqual(0);
    expect(start.lifts).toBe(false);
    expect(start.dropMs).toBeLessThan(40_000);
    expect(songStart(energy, beats, { dropMs: 8_000, durationMs: 61_000, songMs: 60_000 })).toBeNull();
  });
});
