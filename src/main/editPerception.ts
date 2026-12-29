import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findBeats, LEVEL_HOP_MS, pauseThresholdDb, type TimeRange } from '../shared/audioRhythm';
import { audioProbeArgs } from '../shared/audibleAssets';
import { resolvedTitleStyle } from '../shared/captionStyle';
import { propertyIsEverPositive } from '../shared/clipKeyframes';
import { CUT_REACH, type CutEdge, type CutEvidence, type SourceEvidence } from '../shared/cutPlacement';
import { cutsThroughSound, musicBalance, reviewPacing, reviewText, type MusicBalance } from '../shared/editReview';
import { EXPORT_DEFAULTS } from '../shared/exportTypes';
import { createFontTextMeasurer } from '../shared/fontGlyphCoverage';
import type { SubtitleCue } from '../shared/narrationPlan';
import { outputFrameFor } from '../shared/outputFrame';
import { socialSafeArea } from '../shared/socialSafeArea';
import { mapSound, type SoundMap } from '../shared/sourceEvidence';
import { clipSpeed, clipTimelineEndMs, timelineTimeMsAt } from '../shared/timelineClipGeometry';
import { timelineDurationMs } from '../shared/timelineLogic';
import type { LocalProjectSnapshot, PersistedTimelineClip, TimelineDocument } from '../shared/timelineTypes';
import type { TitleFontKey } from '../shared/titleTypography';
import { levelsDb, readSoundEnergy } from './audioAnalysis';
import { confinedAssetPaths } from './editedFrameRenderer';
import { ExportAssetStagingError } from './exportAssetStaging';
import { discoverFfmpeg } from './ffmpegDiscovery';
import { moveLongFilterToScript } from './ffmpegFilterScript';
import { heardTimeline } from '../shared/trackSound';
import { shownTimeline } from '../shared/trackVisibility';
import { compileFfmpegTimeline } from './ffmpegTimelineCompiler';
import { localProcesses } from './localProcesses';
import { prepareTimelineTitleFonts } from './timelineTitleFonts';
import type { TranscriptionService } from './transcriptionService';

const RENDER_TIMEOUT_MS = 10 * 60_000;
const MAX_OUTPUT_BYTES = 1_048_576;
/** Enough for a day's work on one project without holding every recording ever opened. */
const REMEMBERED_SOURCES = 24;
/** Enough sound around a cut to tell a voice from the room it is in. */
const HEARD_AROUND_MS = 6_000, SCENE_AROUND_MS = CUT_REACH.clipMs + CUT_REACH.sceneMs + 50, SHORTEST_REST_MS = 120, WORD_NEAR_MS = 500;
/** Beats of one song, and how sure they must be before a cut follows them. */
const BEAT_WINDOW_MS = 240_000, STEADY_BEAT = 0.25;
/** An edit is saved with what is known by then, rather than kept waiting. */
const CUT_EVIDENCE_LIMIT_MS = 25_000, SHOT_LIMIT_MS = 15_000;
/** Reading the picture of a longer stretch takes longer than looking at it is worth. */
const LONGEST_SHOT_SEARCH_MS = 180_000;

/** A failure worth showing as it is; anything else may carry a path. */
export class PerceptionError extends Error {}

async function requireFfmpeg(): Promise<string> {
  const ffmpeg = await discoverFfmpeg();
  if (ffmpeg.kind === 'unavailable') throw new PerceptionError('FFmpeg is unavailable. Check FFmpeg readiness in Settings → Local Tools.');
  return ffmpeg.executablePath;
}

export function run(executablePath: string, args: readonly string[], signal?: AbortSignal): Promise<{ readonly ok: boolean; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve({ ok: false, stdout: '', stderr: '' }); return; }
    const child = localProcesses.launch(() => spawn(executablePath, [...args], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }));
    let stdout = '', stderr = '';
    const stop = (): void => { child.kill('SIGKILL'); };
    child.stdout!.on('data', (chunk: Buffer) => { stdout += chunk.toString('utf8'); if (stdout.length > MAX_OUTPUT_BYTES) stop(); });
    // The answer is printed last, so only the end is worth keeping.
    child.stderr!.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString('utf8')).slice(-65_536); });
    const timeout = setTimeout(stop, RENDER_TIMEOUT_MS);
    signal?.addEventListener('abort', stop, { once: true });
    const finish = (ok: boolean): void => { clearTimeout(timeout); signal?.removeEventListener('abort', stop); resolve({ ok, stdout, stderr }); };
    child.once('error', () => finish(false));
    child.once('close', (code) => finish(code === 0));
  });
}

/** Where the picture changes on its own, with FFmpeg's 0–1 score for how much. */
async function detectCuts(ffmpegPath: string, filePath: string, signal?: AbortSignal, range?: TimeRange): Promise<readonly { readonly atMs: number; readonly score: number }[]> {
  // The times FFmpeg prints are those of the frames, so a variable frame rate does no harm. After a seek they count from it.
  const seek = range === undefined ? [] : ['-ss', (range.startMs / 1_000).toFixed(3), '-t', ((range.endMs - range.startMs) / 1_000).toFixed(3)];
  const result = await run(ffmpegPath, ['-nostdin', '-hide_banner', '-v', 'error', '-protocol_whitelist', 'file', ...seek, '-i', filePath, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', "scale=320:-2,select='gt(scene,0.3)',metadata=mode=print:key=lavfi.scene_score:file=-", '-f', 'null', '-'], signal);
  if (!result.ok) throw new PerceptionError(signal?.aborted ? 'Cancelled.' : 'FFmpeg could not read the picture of this file.');
  return [...result.stdout.matchAll(/pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)/g)]
    .map((match) => ({ atMs: Math.round(Number(match[1]) * 1_000 + (range?.startMs ?? 0)), score: Number(Number(match[2]).toFixed(2)) }));
}

const merged = (ranges: readonly TimeRange[]): readonly TimeRange[] => [...ranges].sort((left, right) => left.startMs - right.startMs).reduce<TimeRange[]>((all, range) => {
  const last = all.at(-1);
  if (last !== undefined && range.startMs <= last.endMs) all[all.length - 1] = { startMs: last.startMs, endMs: Math.max(last.endMs, range.endMs) }; else all.push(range);
  return all;
}, []);

/**
 * Where a voice rests between `fromMs` and the end of `levels`, and where one is heard at all.
 *
 * `words` are measured, so they decide whether somebody speaks. Without them the
 * sound has to rise and fall clearly, which music and a loud room do not.
 */
export function voiceRests(levels: readonly number[], fromMs: number, words: readonly TimeRange[] | null): Pick<SourceEvidence, 'pauses' | 'heard'> {
  const endMs = fromMs + levels.length * LEVEL_HOP_MS, threshold = pauseThresholdDb(levels), here = words?.filter((word) => word.endMs > fromMs && word.startMs < endMs) ?? null;
  const heard = here === null ? threshold === null ? [] : [{ startMs: fromMs, endMs }]
    : merged(here.map((word) => ({ startMs: Math.max(fromMs, word.startMs - WORD_NEAR_MS), endMs: Math.min(endMs, word.endMs + WORD_NEAR_MS) })));
  if (heard.length === 0) return { pauses: [], heard };
  const pauses: TimeRange[] = [];
  if (threshold === null) {
    // The room is as loud as the voice, so only the words say where one ends.
    for (const [index, word] of here!.entries()) {
      const startMs = index === 0 ? fromMs : here![index - 1]!.endMs;
      if (word.startMs - startMs >= SHORTEST_REST_MS) pauses.push({ startMs, endMs: word.startMs });
    }
    if (endMs - here!.at(-1)!.endMs >= SHORTEST_REST_MS) pauses.push({ startMs: here!.at(-1)!.endMs, endMs });
    return { pauses, heard };
  }
  for (let at = 0; at < levels.length; at += 1) {
    if (levels[at]! >= threshold) continue;
    let end = at;
    while (end < levels.length && levels[end]! < threshold) end += 1;
    if ((end - at) * LEVEL_HOP_MS >= SHORTEST_REST_MS) pauses.push({ startMs: fromMs + at * LEVEL_HOP_MS, endMs: fromMs + end * LEVEL_HOP_MS });
    at = end;
  }
  return { pauses, heard };
}

export type SourceMap = { readonly cuts: readonly { readonly atMs: number; readonly score: number }[]; readonly sound: SoundMap | null };
export type Loudness = { readonly integratedLufs: number | null; readonly truePeakDb: number | null; readonly rangeLu: number | null };
export type SoundReview = {
  readonly loudness: Loudness;
  readonly musicUnderVoice: MusicBalance | null;
  /** Edges of a clip that fall while its sound is still going, usually a word cut through. */
  readonly cutsThroughSound: readonly { readonly clipId: string; readonly edge: 'start' | 'end'; readonly atMs: number }[];
  readonly silences: readonly { readonly startMs: number; readonly endMs: number }[];
  readonly notes: readonly string[];
};

/**
 * What an agent cannot get from frames: what is said, what is loud, and what the
 * finished edit measures.
 *
 * Everything is read on this computer. Results are kept in memory only, so
 * nothing outlives the app or a deleted project.
 */
export class EditPerception {
  private readonly remembered = new Map<string, Promise<unknown>>();
  /** What was already transcribed for the agent, by file. */
  private readonly spoken = new Map<string, readonly SubtitleCue[]>();
  /** Which chats, each with its model, the user let read the words of a file. */
  private readonly readers = new Map<string, Set<string>>();

  constructor(private readonly resolveDirectory: (projectId: string) => Promise<string>) {}

  /** One reading per file and question, shared by callers that ask at the same time. */
  private remember<T>(key: string, read: () => Promise<T>): Promise<T> {
    const known = this.remembered.get(key) as Promise<T> | undefined;
    if (known !== undefined) {
      this.remembered.delete(key);
      this.remembered.set(key, known);
      return known;
    }
    const reading = read();
    this.remembered.set(key, reading);
    // A failure or a cancelled reading must not be the answer next time.
    reading.catch(() => { if (this.remembered.get(key) === reading) this.remembered.delete(key); });
    while (this.remembered.size > REMEMBERED_SOURCES) this.remembered.delete(this.remembered.keys().next().value!);
    return reading;
  }

  private async sourcePath(project: LocalProjectSnapshot, assetId: string): Promise<{ readonly path: string; readonly key: string }> {
    const path = (await confinedAssetPaths(project, await this.resolveDirectory(project.id), new Set([assetId]))).get(assetId);
    if (path === undefined) throw new PerceptionError('That media file is not in this project.');
    const identity = await stat(path);
    return { path, key: `${path}|${identity.size}|${identity.mtimeMs}` };
  }

  async mapSource(project: LocalProjectSnapshot, assetId: string, signal?: AbortSignal): Promise<SourceMap> {
    const asset = project.assets.find((candidate) => candidate.id === assetId);
    if (asset === undefined || asset.kind === 'image') throw new PerceptionError('Choose a video or audio file from this project.');
    const { path, key } = await this.sourcePath(project, assetId);
    return this.remember(`map|${key}`, async () => {
      const ffmpegPath = await requireFfmpeg();
      const durationMs = asset.metadata?.durationMs;
      if (!durationMs) throw new PerceptionError('The length of this file is unknown. Open the project in the editor to read it.');
      const [cuts, energy] = await Promise.all([
        asset.kind === 'video' ? detectCuts(ffmpegPath, path, signal) : [],
        readSoundEnergy({ ffmpegPath, filePath: path, startMs: 0, endMs: durationMs, signal })
      ]);
      signal?.throwIfAborted();
      return { cuts, sound: energy === null ? null : mapSound(energy.full, levelsDb(energy.full)) };
    });
  }

  async transcribeSource(project: LocalProjectSnapshot, assetId: string, language: string, service: TranscriptionService, signal?: AbortSignal, onProgress?: (percent: number) => void): Promise<readonly SubtitleCue[]> {
    const asset = project.assets.find((candidate) => candidate.id === assetId), durationMs = asset?.metadata?.durationMs;
    if (asset === undefined || asset.kind === 'image') throw new PerceptionError('Choose a video or audio file from this project.');
    if (!durationMs) throw new PerceptionError('The length of this file is unknown. Open the project in the editor to read it.');
    const { key } = await this.sourcePath(project, assetId);
    return this.remember(`words|${language}|${key}`, async () => {
      const result = await service.transcribeWords({ projectId: project.id, assetId, startMs: 0, endMs: Math.round(durationMs), language, signal, onProgress });
      if (!result.success) throw new PerceptionError(result.error);
      this.spoken.delete(key);
      this.spoken.set(key, result.cues);
      while (this.spoken.size > REMEMBERED_SOURCES) this.spoken.delete(this.spoken.keys().next().value!);
      return result.cues;
    });
  }

  /** The user approved sending the words of this file to this chat and its model. */
  async allowReader(project: LocalProjectSnapshot, assetId: string, reader: string): Promise<void> {
    const { key } = await this.sourcePath(project, assetId);
    this.readers.set(key, (this.readers.get(key) ?? new Set()).add(reader));
  }

  /** The words of a file for a chat that was allowed to read them; null for any other. */
  async speechFor(project: LocalProjectSnapshot, assetId: string, reader: string): Promise<readonly SubtitleCue[] | null> {
    const { key } = await this.sourcePath(project, assetId);
    return this.readers.get(key)?.has(reader) ? this.spoken.get(key) ?? null : null;
  }

  /** The words of a file when they were transcribed before. For work on this computer: a model gets them through `speechFor`. Never transcribes. */
  async knownSpeech(project: LocalProjectSnapshot, assetId: string): Promise<readonly SubtitleCue[] | null> {
    return this.spoken.get((await this.sourcePath(project, assetId)).key) ?? null;
  }

  /** Where new shots begin inside a stretch of a video. Null when finding out would take too long. */
  async shotStarts(project: LocalProjectSnapshot, assetId: string, range: TimeRange, signal?: AbortSignal): Promise<readonly number[] | null> {
    const { path, key } = await this.sourcePath(project, assetId), whole = this.remembered.get(`map|${key}`) as Promise<SourceMap> | undefined;
    const inside = (cuts: SourceMap['cuts']): readonly number[] => cuts.map((cut) => cut.atMs).filter((atMs) => atMs > range.startMs && atMs < range.endMs);
    if (whole !== undefined) return inside((await whole).cuts);
    if (range.endMs - range.startMs > LONGEST_SHOT_SEARCH_MS) return null;
    return this.remember(`shots|${range.startMs}|${range.endMs}|${key}`, async () => inside(await detectCuts(await requireFfmpeg(), path, AbortSignal.any([AbortSignal.timeout(SHOT_LIMIT_MS), ...(signal ? [signal] : [])]), range)));
  }

  /**
   * What the sound, the picture and the music say around the places an edit cuts.
   *
   * Only those places are read, so an hour of footage costs no more than a
   * minute. What could not be read in time is left out: the cut stays as asked.
   */
  async cutEvidence(project: LocalProjectSnapshot, timeline: TimelineDocument, edges: readonly CutEdge[],
    options: { readonly beats: boolean; /** Videos known to show somebody talking, or known not to. */ readonly talking?: ReadonlyMap<string, boolean> | undefined }, signal?: AbortSignal): Promise<CutEvidence> {
    const limit = AbortSignal.any([AbortSignal.timeout(CUT_EVIDENCE_LIMIT_MS), ...(signal ? [signal] : [])]), ffmpegPath = await requireFfmpeg();
    const assetOf = (id: string) => project.assets.find((asset) => asset.id === id), durationMs = timelineDurationMs(timeline);
    const audible = heardTimeline(timeline).tracks.filter((track) => track.kind === 'video' || !track.mix.muted)
      .flatMap((track) => track.clips.filter((clip) => propertyIsEverPositive(clip, 'volume')).map((clip) => ({ track, clip })));
    const songs = audible.filter(({ track, clip }) => track.kind === 'audio' && ((track.mix.duckDb ?? 0) > 0
      || (assetOf(clip.assetId)?.kind === 'audio' && clipTimelineEndMs(clip) - clip.timelineStartMs >= durationMs / 2))).map(({ clip }) => clip);
    const wanted = new Set([...edges.map((edge) => edge.assetId), ...(options.beats ? songs.map((clip) => clip.assetId) : [])].filter((id) => ['video', 'audio'].includes(assetOf(id)?.kind ?? '')));
    const paths = await confinedAssetPaths(project, await this.resolveDirectory(project.id), wanted);
    const beatsMs = !options.beats ? [] : (await Promise.all(songs.slice(0, 4).map(async (clip) => {
      const path = paths.get(clip.assetId), endMs = Math.min(clip.sourceEndMs, clip.sourceStartMs + BEAT_WINDOW_MS);
      const energy = path === undefined ? null : await readSoundEnergy({ ffmpegPath, filePath: path, startMs: clip.sourceStartMs, endMs, signal: limit });
      const found = energy === null ? null : findBeats(energy.bass, energy.full);
      return found === null || found.confidence < STEADY_BEAT ? [] : found.beatsMs.map((beat) => timelineTimeMsAt(clip, clip.sourceStartMs + beat));
    }))).flat();
    const music = new Set(beatsMs.length > 0 ? songs.map((clip) => clip.id) : songs.filter((clip) => audible.some(({ track, clip: other }) => other.id === clip.id && track.kind === 'audio' && (track.mix.duckDb ?? 0) > 0)).map((clip) => clip.id));
    const voices = new Set(audible.filter(({ clip }) => !music.has(clip.id)).map(({ clip }) => clip.id));

    const sources = new Map<string, { pauses: TimeRange[]; heard: TimeRange[]; scenes: number[] }>(), work: (() => Promise<void>)[] = [];
    for (const [assetId, path] of paths) {
      const mine = edges.filter((edge) => edge.assetId === assetId), asset = assetOf(assetId)!, length = asset.metadata?.durationMs ?? Infinity;
      if (mine.length === 0) continue;
      const found = { pauses: [] as TimeRange[], heard: [] as TimeRange[], scenes: [] as number[] };
      sources.set(assetId, found);
      const around = (places: readonly CutEdge[], reachMs: number): readonly TimeRange[] => merged(places.map((edge) => ({ startMs: Math.max(0, Math.floor(edge.sourceMs - reachMs)), endMs: Math.min(length, Math.ceil(edge.sourceMs + reachMs)) })));
      const words = (await this.knownSpeech(project, assetId).catch(() => null))?.flatMap((cue) => cue.words ?? [cue]) ?? null;
      // Over music, footage that nobody talks in is cut to the beat, however much the room rattles.
      const mayTalk = words !== null || beatsMs.length === 0 || options.talking?.get(assetId) !== false;
      const spoken = mine.filter((edge) => voices.has(edge.clipId) || timeline.tracks.some((track) => track.kind === 'audio' && track.clips.some((clip) => clip.assetId === assetId && voices.has(clip.id))));
      if (mayTalk) for (const range of around(spoken, HEARD_AROUND_MS)) work.push(async () => {
        const energy = await readSoundEnergy({ ffmpegPath, filePath: path, ...range, signal: limit });
        if (energy === null) return;
        const rests = voiceRests(levelsDb(energy.full), range.startMs, words);
        found.pauses.push(...rests.pauses); found.heard.push(...rests.heard);
      });
      if (asset.kind === 'video') for (const range of around(mine, SCENE_AROUND_MS)) work.push(async () => {
        found.scenes.push(...(await detectCuts(ffmpegPath, path, limit, range).catch(() => [])).map((cut) => cut.atMs));
      });
    }
    await Promise.all(Array.from({ length: 4 }, async () => { for (let next = work.shift(); next !== undefined && !limit.aborted; next = work.shift()) await next(); }));
    signal?.throwIfAborted();
    return { sources, voices, beatsMs };
  }

  /** What a listener hears in the finished edit, on the timeline clock. */
  async transcribeEdit(project: LocalProjectSnapshot, language: string, service: TranscriptionService, signal?: AbortSignal, onProgress?: (percent: number) => void): Promise<readonly SubtitleCue[]> {
    return this.remember(`heard|${language}|${project.id}|${JSON.stringify(project.timeline)}`, () => this.withSoundRenderer(project, signal, async (render) => {
      const mix = await render(project.timeline, 'mix');
      if (mix === null) throw new PerceptionError('This edit has no sound.');
      const result = await service.transcribeWordsInFile({ filePath: mix, durationMs: Math.round(timelineDurationMs(project.timeline)), language, signal, onProgress });
      if (!result.success) throw new PerceptionError(result.error);
      return result.cues;
    }));
  }

  /** Write the sound the export will carry to one file. False when the edit has none. */
  async renderSound(project: LocalProjectSnapshot, outputPath: string, signal?: AbortSignal): Promise<boolean> {
    return this.withSoundRenderer(project, signal, async (render) => await render(project.timeline, 'mix', outputPath) !== null);
  }

  private async withSoundRenderer<T>(project: LocalProjectSnapshot, signal: AbortSignal | undefined,
    work: (render: (timeline: TimelineDocument, part: 'mix' | 'ducked', playTo?: string) => Promise<string | null>, ffmpegPath: string, paths: ReadonlyMap<string, string>, audible: ReadonlySet<string>) => Promise<T>): Promise<T> {
    const ffmpegPath = await requireFfmpeg();
    const { timeline } = project, frame = outputFrameFor({ timeline, assets: project.assets });
    const directory = await mkdtemp(join(tmpdir(), 'openscene-edit-sound-'));
    try {
      const paths = await confinedAssetPaths(project, await this.resolveDirectory(project.id), new Set(timeline.tracks.flatMap((track) => track.clips.map((clip) => clip.assetId))));
      const audible = new Set<string>();
      await Promise.all([...paths].map(async ([id, path]) => { if ((await run(ffmpegPath, audioProbeArgs(path), signal)).ok) audible.add(id); }));
      let count = 0;
      return await work(async (part, soundOnly, playTo) => {
        if (timelineDurationMs(part) <= 0) return null;
        const name = `sound-${count++}`, outputPath = playTo ?? join(directory, `${name}.wav`);
        const { args, hasSound } = compileFfmpegTimeline({ timeline: part, assetPaths: paths, audibleAssetIds: audible, outputPath, ...frame, frameRate: EXPORT_DEFAULTS.frameRate, soundOnly });
        if (!hasSound) return null;
        const { ok } = await run(ffmpegPath, await moveLongFilterToScript(ffmpegPath, playTo === undefined ? args : args.map((arg) => arg === 'pcm_f32le' ? 'pcm_s16le' : arg), join(directory, `${name}.txt`)), signal);
        signal?.throwIfAborted();
        if (!ok) throw new PerceptionError('FFmpeg could not mix the sound of this edit.');
        return outputPath;
      }, ffmpegPath, paths, audible);
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Cuts inside the footage, for the sources already mapped; the rest are read now. */
  private async footageCuts(project: LocalProjectSnapshot, signal?: AbortSignal): Promise<ReadonlyMap<string, readonly number[]>> {
    const shown = new Set(project.timeline.tracks.filter((track) => track.kind === 'video').flatMap((track) => track.clips.map((clip) => clip.assetId)));
    const cuts = new Map<string, readonly number[]>();
    for (const assetId of shown) {
      if (project.assets.find((asset) => asset.id === assetId)?.kind !== 'video') { cuts.set(assetId, []); continue; }
      const map = await this.mapSource(project, assetId, signal).catch((error: unknown) => { if (signal?.aborted) throw error; return null; });
      if (map !== null) cuts.set(assetId, map.cuts.map((cut) => cut.atMs));
    }
    return cuts;
  }

  async measureEdit(project: LocalProjectSnapshot, options: { readonly musicTrackIds?: readonly string[] | undefined; readonly sound: boolean }, signal?: AbortSignal) {
    const timeline = shownTimeline(project.timeline);
    if (timelineDurationMs(timeline) <= 0) throw new PerceptionError('This timeline has no clips yet.');
    const frame = outputFrameFor({ timeline: project.timeline, assets: project.assets }), ffmpegPath = await requireFfmpeg();
    const fonts = await prepareTimelineTitleFonts(ffmpegPath, timeline.titles ?? []);
    const text = reviewText(timeline, frame, socialSafeArea(frame), (title) => {
      const style = resolvedTitleStyle(title), key: TitleFontKey = `${style.fontFamily ?? 'sans'}:${style.fontWeight}`;
      return createFontTextMeasurer(fonts.titleFontBytes.get(key)!) ?? ((value, size) => [...value].length * size * 0.55);
    });
    const pacing = reviewPacing(timeline, await this.footageCuts(project, signal));
    signal?.throwIfAborted();
    return { output: frame, pacing, text, ...(options.sound ? { sound: await this.measureSound(project, options.musicTrackIds, signal) } : {}) };
  }

  private measureSound(project: LocalProjectSnapshot, musicTrackIds: readonly string[] | undefined, signal?: AbortSignal): Promise<SoundReview | null> {
    const timeline = heardTimeline(project.timeline);
    const unknown = musicTrackIds?.find((id) => !timeline.tracks.some((track) => track.id === id && track.kind === 'audio'));
    if (unknown !== undefined) throw new PerceptionError(`${unknown} is not an audio track of this edit.`);
    return this.withSoundRenderer(project, signal, async (render, ffmpegPath, paths, audible) => {
      const mix = await render(timeline, 'mix');
      if (mix === null) return null;
      const durationMs = timelineDurationMs(timeline), notes: string[] = [];
      const energyOf = async (path: string | null): Promise<readonly number[]> => path === null ? [] : (await readSoundEnergy({ ffmpegPath, filePath: path, startMs: 0, endMs: durationMs, signal }))?.full ?? [];
      const isDucked = (id: string): boolean => timeline.tracks.some((track) => track.id === id && track.kind === 'audio' && (track.mix.duckDb ?? 0) > 0);
      const music = new Set([...timeline.tracks.filter((track) => isDucked(track.id)).map((track) => track.id), ...(musicTrackIds ?? [])]);
      // The loudness pass would lift each part on its own and hide the balance between them.
      const { loudnessLufs: _loudness, ...level } = timeline;
      const only = (keep: (id: string) => boolean): TimelineDocument => ({ ...level, transitions: [], tracks: timeline.tracks.filter((track) => keep(track.id)) });
      const voice = music.size === 0 ? null : await render(only((id) => !music.has(id)), 'mix');
      let musicUnderVoice: MusicBalance | null = null;
      if (music.size === 0) {
        if (timeline.tracks.some((track) => track.kind === 'audio' && track.clips.length > 0)) notes.push('Music was not compared with the voice: pass musicTrackIds, or set duckDb on the music track.');
      } else {
        const voiceEnergy = await energyOf(voice);
        const ducked = await energyOf(await render(level, 'ducked')), plain = await energyOf(await render(only((id) => music.has(id) && !isDucked(id)), 'mix'));
        const bed = Array.from({ length: Math.max(ducked.length, plain.length) }, (_, index) => (ducked[index] ?? 0) + (plain[index] ?? 0));
        const threshold = pauseThresholdDb(levelsDb(voiceEnergy));
        if (threshold === null) notes.push('Music was not compared with the voice: the other tracks have no clear speech, only steady sound or none.');
        else musicUnderVoice = musicBalance(voiceEnergy, bed, threshold);
      }
      const loud = await run(ffmpegPath, ['-nostdin', '-hide_banner', '-i', mix, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], signal);
      const mixed = levelsDb(await energyOf(mix));
      signal?.throwIfAborted();
      return {
        loudness: parseLoudness(loud.stderr), musicUnderVoice,
        cutsThroughSound: await this.wordsCut(timeline, music, ffmpegPath, paths, audible, signal),
        silences: silentRanges(mixed, durationMs), notes
      };
    });
  }

  private async wordsCut(timeline: TimelineDocument, music: ReadonlySet<string>, ffmpegPath: string, paths: ReadonlyMap<string, string>, audible: ReadonlySet<string>, signal?: AbortSignal): Promise<SoundReview['cutsThroughSound']> {
    const found: { clipId: string; edge: 'start' | 'end'; atMs: number }[] = [];
    for (const track of timeline.tracks) {
      if (music.has(track.id) || (track.kind === 'audio' && track.mix.muted)) continue;
      const clips = track.clips.filter((clip) => audible.has(clip.assetId) && propertyIsEverPositive(clip, 'volume')).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
      for (const [index, clip] of clips.entries()) {
        if (found.length >= 20) return found;
        const before = clips[index - 1], after = clips[index + 1];
        // Judged against the whole clip, so read it once and look at both edges.
        const reachMs = 200, fromMs = Math.max(0, clip.sourceStartMs - reachMs);
        const energy = await readSoundEnergy({ ffmpegPath, filePath: paths.get(clip.assetId)!, startMs: fromMs, endMs: Math.min(clip.sourceDurationMs, clip.sourceEndMs + reachMs), signal });
        signal?.throwIfAborted();
        if (energy === null) continue;
        // Raw levels: smoothing would blur exactly the gap this looks for.
        const levels = energy.full.map((value) => 10 * Math.log10(Math.max(1e-10, value))), threshold = pauseThresholdDb(levels);
        if (threshold === null) continue;
        const cut = (sourceMs: number): boolean => cutsThroughSound(levels, Math.round((sourceMs - fromMs) / LEVEL_HOP_MS), threshold);
        const joined = (first: PersistedTimelineClip | undefined, second: PersistedTimelineClip | undefined): boolean => first !== undefined && second !== undefined
          && first.assetId === second.assetId && Math.abs(first.sourceEndMs - second.sourceStartMs) < 20 && Math.abs(clipTimelineEndMs(first) - second.timelineStartMs) < 20 && clipSpeed(first) === clipSpeed(second);
        if (clip.sourceStartMs > 40 && !joined(before, clip) && !(clip.effects.fadeInMs ?? 0) && cut(clip.sourceStartMs)) found.push({ clipId: clip.id, edge: 'start', atMs: Math.round(clip.timelineStartMs) });
        if (clip.sourceEndMs < clip.sourceDurationMs - 40 && !joined(clip, after) && !(clip.effects.fadeOutMs ?? 0) && cut(clip.sourceEndMs)) found.push({ clipId: clip.id, edge: 'end', atMs: Math.round(clipTimelineEndMs(clip)) });
      }
    }
    return found;
  }
}

/** `loudnorm` prints its first pass as one JSON object at the end. Silence measures as `-inf`. */
export function parseLoudness(stderr: string): Loudness {
  const value = (key: string): number | null => {
    const found = Number(new RegExp(`"${key}"\\s*:\\s*"(-?[\\d.]+)"`).exec(stderr)?.[1] ?? NaN);
    return Number.isFinite(found) ? found : null;
  };
  return { integratedLufs: value('input_i'), truePeakDb: value('input_tp'), rangeLu: value('input_lra') };
}

function silentRanges(levels: readonly number[], durationMs: number): readonly { readonly startMs: number; readonly endMs: number }[] {
  const steps = Math.floor(durationMs / LEVEL_HOP_MS), silences: { startMs: number; endMs: number }[] = [];
  for (let at = 0; at < steps; at += 1) {
    if ((levels[at] ?? -100) > -55) continue;
    let end = at;
    while (end < steps && (levels[end] ?? -100) <= -55) end += 1;
    if ((end - at) * LEVEL_HOP_MS >= 500) silences.push({ startMs: at * LEVEL_HOP_MS, endMs: end * LEVEL_HOP_MS });
    at = end;
  }
  return silences.slice(0, 12);
}

export function perceptionFailure(error: unknown, signal: AbortSignal | undefined, fallback: string): string {
  if (signal?.aborted) return 'Cancelled.';
  return error instanceof PerceptionError || error instanceof ExportAssetStagingError ? error.message : fallback;
}
