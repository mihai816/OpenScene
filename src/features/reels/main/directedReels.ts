import { createHash, randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { isClaudeCodeModel } from '../../../main/claudeFootageModel';
import type { FootageModel } from '../../../main/footageIndex';
import { VisualCueError } from '../../../main/visualCueFinder';
import type { ContactSheet, extractCloseLook, ExtractedFrame, extractContactSheet } from '../../../main/videoFrameAnalysis';
import type { LocalProjectSnapshot } from '../../../shared/timelineTypes';
import { VISIBLE_FLICKER } from '../../../shared/clipFlicker';
import { touchesLeftOut } from '../../../shared/leftOut';
import { sourceOfClip } from '../../../shared/usableFootage';
import type { ReelApproachId } from '../shared/reelApproaches';
import { reelApproach } from '../shared/reelApproaches';
import { closeLookAt, compileDirection, placeholderStills, type DirectedClip, type DirectedReel } from '../shared/reelDirection';
import type { ReelSignatureId } from '../shared/reelSignatures';
import type { SongMap } from '../shared/songMap';
import type { SoundSpan } from '../shared/clipSounds';
import { ask, DATA, kept, line, object, quoted, text } from './askModel';
import type { HearClip } from './clipHearing';
import { logFootage, type FootageLog } from './footageLog';
import { direct } from './reelDirector';
import { cleanEdges } from './shotEdges';
import { forStep } from './tokenLedger';

export type DirectedDependencies = {
  readonly openClip: (project: LocalProjectSnapshot, clipId: string) => Promise<{ readonly filePath: string; readonly file: FileHandle; readonly fromMs: number } | null>;
  readonly readVoice?: ((ffmpegPath: string, filePath: string, durationMs: number, signal: AbortSignal, fromMs?: number) => Promise<readonly number[] | null>) | undefined;
  readonly readFrameRate?: ((ffmpegPath: string, filePath: string, signal: AbortSignal) => Promise<number | null>) | undefined;
  /** The energy of all of a clip's sound every ten milliseconds. */
  readonly readSound?: DirectedDependencies['readVoice'];
  readonly hearClip?: HearClip | undefined;
  readonly readFlicker: (ffmpegPath: string, filePath: string, durationMs: number, signal: AbortSignal, fromMs?: number) => Promise<number>;
  readonly extractSheet: typeof extractContactSheet;
  /** Pictures of an edit as the export draws them. */
  readonly drawEdit: (project: LocalProjectSnapshot, timestampsMs: readonly number[], signal: AbortSignal) => Promise<readonly ExtractedFrame[] | null>;
  readonly closeLook: typeof extractCloseLook;
  readonly tile: (input: { readonly ffmpegPath: string; readonly frames: readonly ExtractedFrame[]; readonly columns: number; readonly widthPx?: number; readonly numbers?: boolean | readonly number[] }) => Promise<ContactSheet | null>;
};
export type DirectedRequest = {
  readonly project: LocalProjectSnapshot; readonly clips: readonly Omit<DirectedClip, 'voice' | 'frameRate' | 'flickers' | 'sounds' | 'loud'>[]; readonly model: FootageModel; readonly ffmpegPath: string; readonly directory: string; readonly signal: AbortSignal;
  /** One song, or several to choose from for these clips. */
  readonly songs: readonly { readonly assetId: string | null; readonly name: string; readonly map: SongMap; readonly songMs?: number }[];
  /** Songs from elsewhere that could belong to what was seen. When there are none, `songs` is used. */
  readonly moreSongs?: ((about: string) => Promise<DirectedRequest['songs']>) | undefined;
  readonly wish: string; readonly seconds?: number | undefined; readonly approach?: ReelApproachId | undefined; readonly shape?: 'wide' | 'tall' | undefined; readonly mute: boolean; readonly made: readonly ReelApproachId[]; readonly recent: readonly ReelSignatureId[]; readonly lately: readonly ReelApproachId[];
  readonly onProgress: (stage: 'watching' | 'directing', fraction: number) => void;
};
export type DirectedPlanned = { /** The song that was used, by its file. */ readonly songId: string | null; readonly songName: string; readonly songMs: number; readonly songWhy: string; readonly reel: DirectedReel; readonly caption: string; readonly hashtags: readonly string[]; readonly why: string };

const FACTS_VERSION = 4, INSTANTS = 5, SHOTS_PER_SHEET = 7, CLOSE_LOOKS = 12, CLOSE_PX = 560, CLOSE_SHOWN_PX = 380, LISTEN_MS = 1_800_000, SHORTEST_PICTURE_MS = 1_000;
export const NEEDS_CLAUDE = 'A directed reel needs a Claude model, because it has to look at every clip closely and judge its own draft. Choose Claude Code in the model menu, or another format.';

/** The shape in which most of the footage was filmed loses the least of it. */
export function shapeOf(clips: readonly Pick<DirectedClip, 'width' | 'height' | 'durationMs'>[]): 'wide' | 'tall' {
  const weight = (tall: boolean): number => clips.filter(clip => clip.height > clip.width === tall).reduce((sum, clip) => sum + 1 + Math.min(clip.durationMs, 30_000) / 30_000, 0);
  return weight(true) >= weight(false) ? 'tall' : 'wide';
}

/** Looks at the clips, directs a reel from them and gives it back with times in the files themselves. */
export async function planDirectedReel(deps: DirectedDependencies, request: DirectedRequest): Promise<DirectedPlanned> {
  const { project, model, ffmpegPath, directory, signal, onProgress } = request;
  if (!isClaudeCodeModel(model.identity)) throw new Error(NEEDS_CLAUDE);
  const read: (DirectedClip | null)[] = [], nameOf = (clipId: string): string => project.assets.find(asset => asset.id === sourceOfClip(clipId).assetId)?.displayName ?? 'A clip';
  const waiting = [...request.clips.entries()];
  const measure = async (): Promise<void> => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      signal.throwIfAborted();
      const [index, clip] = next, size = project.assets.find(asset => asset.id === sourceOfClip(clip.assetId).assetId)?.byteLength ?? 0;
      const facts = await kept(directory, 'heard', [FACTS_VERSION, clip.assetId, clip.durationMs, size], async () => {
        const opened = await deps.openClip(project, clip.assetId);
        if (!opened) return null;
        try {
          // The sound of a file can go on after its last picture, and a file can be broken. Both are found out before a reel depends on it.
          let pictureMs = 0;
          for (const at of [clip.durationMs - 300, ...[0.95, 0.9, 0.8, 0.65, 0.5, 0.3].map(share => clip.durationMs * share)]) {
            const seen = await deps.extractSheet({ ffmpegPath, filePath: opened.filePath, timestampsMs: [Math.max(0, Math.round(at)) + opened.fromMs], columns: 1, widthPx: 160, numbers: false }).catch(() => null);
            signal.throwIfAborted();
            if (seen) { pictureMs = at === clip.durationMs - 300 ? clip.durationMs : Math.round(at); break; }
          }
          if (pictureMs < SHORTEST_PICTURE_MS) return { pictureMs: 0, voice: null, loud: null, frameRate: null, flickers: false, sounds: null };
          const levels = await deps.readVoice?.(ffmpegPath, opened.filePath, Math.min(clip.durationMs, LISTEN_MS), signal, opened.fromMs).catch(() => null) ?? null;
          const voice = levels && Array.from({ length: Math.floor(levels.length / 10) }, (_, at) => Math.round(10 * Math.log10(Math.max(1e-10, ...levels.slice(at * 10, at * 10 + 10)))));
          const energy = levels ? await deps.readSound?.(ffmpegPath, opened.filePath, Math.min(clip.durationMs, LISTEN_MS), signal, opened.fromMs).catch(() => null) ?? null : null;
          const loud = energy && Array.from({ length: Math.floor(energy.length / 10) }, (_, at) => Math.round(10 * Math.log10(Math.max(1e-10, energy.slice(at * 10, at * 10 + 10).reduce((sum, value) => sum + value, 0) / 10))));
          const sounds = levels ? await deps.hearClip?.({ ffmpegPath, filePath: opened.filePath, fromMs: opened.fromMs, durationMs: Math.min(clip.durationMs, LISTEN_MS), signal }) ?? null : null;
          const frameRate = await deps.readFrameRate?.(ffmpegPath, opened.filePath, signal).catch(() => null) ?? null, flickers = await deps.readFlicker(ffmpegPath, opened.filePath, pictureMs, signal, opened.fromMs).catch(() => 0) >= VISIBLE_FLICKER;
          // What was cut off by a stop is not a fact about the clip, and is not kept.
          signal.throwIfAborted();
          return { pictureMs, voice, loud, frameRate, flickers, sounds };
        } finally { await opened.file.close(); }
      });
      read[index] = !facts?.pictureMs ? null : { ...clip, durationMs: facts.pictureMs, flickers: facts.flickers, ...(facts.voice ? { voice: facts.voice } : {}), ...(facts.loud ? { loud: facts.loud } : {}), ...(facts.sounds ? { sounds: facts.sounds } : {}), ...(facts.frameRate ? { frameRate: facts.frameRate } : {}) };
    }
  };
  onProgress('watching', 0);
  await Promise.all([measure(), measure(), measure()]);
  signal.throwIfAborted();
  const measured = read.filter(clip => clip !== null), unread = [...new Set(request.clips.filter((_, index) => !read[index]).map(clip => nameOf(clip.assetId)))];
  const without = unread.length ? `${unread.slice(0, 3).map(quoted).join(', ')}${unread.length > 3 ? ` and ${unread.length - 3} more` : ''} could not be read` : '';
  if (measured.length === 0) throw new VisualCueError(`${without}. Convert the file to MP4, or choose other clips.`);
  onProgress('watching', 0.1);
  const sheet = async (clip: DirectedClip, timesMs: readonly number[], { columns, widthPx }: { readonly columns: number; readonly widthPx: number }): Promise<ContactSheet | null> => {
    const opened = await deps.openClip(project, clip.assetId);
    if (!opened) return null;
    try { return await deps.extractSheet({ ffmpegPath, filePath: opened.filePath, timestampsMs: timesMs.map(at => at + opened.fromMs), columns, widthPx }); } catch { signal.throwIfAborted(); return null; } finally { await opened.file.close(); }
  };
  const log = await logFootage({ clips: measured, model, signal, directory, sheet, onProgress: fraction => onProgress('watching', 0.1 + fraction * 0.9) });
  if (log.moments.length < 3) throw new VisualCueError('Too little could be made out in these clips for a reel. Choose more clips, or longer ones.');
  onProgress('directing', 0);
  const found = request.moreSongs ? await request.moreSongs(aboutClips(log)) : [], songs = found.length ? found : request.songs;
  const chosen = songs.length > 1 ? await chooseSong({ ...request, songs }, log) : { song: songs[0]!, why: '' };
  const wide = (request.shape ?? shapeOf(measured)) === 'wide';
  const inFiles = (reel: DirectedReel): DirectedReel => ({ ...reel, shots: reel.shots.map(shot => ({ ...shot, ...(shot.hold ? { hold: { ...shot.hold, sourceMs: shot.hold.sourceMs + sourceOfClip(shot.pictures[0]!.assetId).fromMs } } : {}), pictures: shot.pictures.map(picture => { const { assetId, fromMs } = sourceOfClip(picture.assetId); return { ...picture, assetId, sourceStartMs: picture.sourceStartMs + fromMs, sourceEndMs: picture.sourceEndMs + fromMs }; }) })) });
  const builds = (reel: DirectedReel): string | null => {
    const { assets, stills } = placeholderStills(reel), made = compileDirection(inFiles(reel), randomUUID(), project.timeline, [...project.assets, ...assets], null, false, stills);
    return made.success ? null : made.error;
  };
  const draft = async (reel: DirectedReel): Promise<readonly ContactSheet[] | null> => {
    const made = compileDirection(inFiles(reel), randomUUID(), project.timeline, project.assets, null);
    // What was left out is never drawn for a model to see.
    if (!made.success || made.timeline.tracks.some(track => track.clips.some(clip => touchesLeftOut(project.assets.find(asset => asset.id === clip.assetId), clip.sourceStartMs, clip.sourceEndMs)))) return null;
    const times = reel.shots.flatMap(shot => Array.from({ length: INSTANTS }, (_, index) => Math.round(shot.startMs + 60 + (shot.endMs - shot.startMs - 160) * index / (INSTANTS - 1))));
    const frames = await deps.drawEdit({ ...project, timeline: made.timeline }, times, signal);
    if (!frames || frames.length !== times.length) return null;
    const sheets = await Promise.all(Array.from({ length: Math.ceil(reel.shots.length / SHOTS_PER_SHEET) }, (_, index) => deps.tile({ ffmpegPath, frames: frames.slice(index * SHOTS_PER_SHEET * INSTANTS, (index + 1) * SHOTS_PER_SHEET * INSTANTS), columns: INSTANTS, widthPx: wide ? 312 : 190, numbers: false })));
    // A face that is out of focus looks fine in a small picture, so one part of each shot is shown as large as it will be. The reel does not depend on it.
    const looks: { readonly number: number; readonly frame: ExtractedFrame }[] = [], waiting = [...reel.shots.entries()];
    const look = async (): Promise<void> => {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        const [index, shot] = next, part = shot.pictures.at(-1)!, moment = log.moments.find(item => item.id === part.moment), clip = measured.find(item => item.assetId === part.assetId);
        if (!moment || !clip || signal.aborted) continue;
        const opened = await deps.openClip(project, clip.assetId);
        if (!opened) continue;
        try {
          const { sizePx, at } = closeLookAt(part, moment.box, clip, wide, CLOSE_PX), instant = Math.min(part.sourceEndMs - 100, Math.max(part.sourceStartMs + 100, moment.keyMs));
          const frame = await deps.closeLook({ ffmpegPath, filePath: opened.filePath, timeMs: instant + opened.fromMs, sizePx, at, widthPx: CLOSE_SHOWN_PX });
          if (frame) looks.push({ number: index + 1, frame });
        } catch { signal.throwIfAborted(); } finally { await opened.file.close(); }
      }
    };
    await Promise.all([look(), look(), look()]);
    looks.sort((left, right) => left.number - right.number);
    const near = await Promise.all(Array.from({ length: Math.ceil(looks.length / CLOSE_LOOKS) }, (_, index) => { const some = looks.slice(index * CLOSE_LOOKS, (index + 1) * CLOSE_LOOKS); return deps.tile({ ffmpegPath, frames: some.map(item => item.frame), columns: 4, numbers: some.map(item => item.number) }).catch(() => null); }));
    return [...sheets, ...near].filter(item => item !== null);
  };
  const made = await direct({ moments: log.moments, clips: measured, song: chosen.song.map, wide, seconds: request.seconds, approach: request.approach, mute: request.mute, log, model, signal, directory, wish: request.wish, songName: chosen.song.name, made: request.made, recent: request.recent, lately: request.lately, builds, draft, onProgress: fraction => onProgress('directing', fraction * 0.94) });
  const strip = async (clip: DirectedClip, timesMs: readonly number[], columns: number): Promise<ContactSheet | null> => {
    const opened = await deps.openClip(project, clip.assetId);
    if (!opened) return null;
    try { return await deps.extractSheet({ ffmpegPath, filePath: opened.filePath, timestampsMs: timesMs.map(at => at + opened.fromMs), columns, widthPx: clip.height > clip.width ? 130 : 220, numbers: false }); } finally { await opened.file.close(); }
  };
  const reel = await cleanEdges({ reel: made.reel, clips: measured, moments: log.moments, model, signal, directory, strip }).catch(() => { signal.throwIfAborted(); return made.reel; });
  onProgress('directing', 1);
  return { ...made, songId: chosen.song.assetId, songName: chosen.song.name, songMs: chosen.song.songMs ?? 0, songWhy: chosen.why, reel: inFiles(without ? { ...reel, notes: [...reel.notes, `${without}, so the reel was made without ${unread.length === 1 ? 'it' : 'them'}.`] } : reel) };
}

const aboutClips = (log: FootageLog): string => `${log.about}\nThe strongest moments:\n${[...log.moments].sort((left, right) => right.feeling + right.beauty + right.energy - left.feeling - left.beauty - left.energy).slice(0, 14).map(moment => `- ${moment.does}`).join('\n')}`;

/** Which of the person's songs belongs to these pictures. Any of them is better than no reel. */
async function chooseSong({ songs, model, directory, signal, wish }: DirectedRequest, log: FootageLog): Promise<{ readonly song: DirectedRequest['songs'][number]; readonly why: string }> {
  const listed = songs.map((song, index) => `${index + 1}. ${JSON.stringify(line(song.name, 160))}, ${Math.round(song.map.bpm)} beats a minute. ${song.map.entries.length ? `Level every 8 beats from its beginning: ${song.map.entries[0]!.levels.join(' ')}. ${song.map.entries[0]!.turns.some(turn => turn.db > 0 && turn.afterBeats * 60 / song.map.bpm >= 12 && turn.afterBeats * 60 / song.map.bpm <= 45) ? 'It gets clearly louder in time for a high point' : 'It has no clear rise in the first 45 seconds'}` : ''}`).join('\n');
  const request = `${wish ? `What the person asks for: "${wish}".\n` : ''}What the clips are: ${aboutClips(log)}\n\nThe songs:\n${listed}`;
  try {
    const answer = await kept(directory, 'song-choice', [model.identity, request], () => ask<{ song: number; why: string }>(forStep(model, 'songs'), `You choose the music for a short reel made from somebody's own clips. Go by what you know of each song: its mood, its energy, what it sings about and what people connect with it. The mood of the pictures and of the song should lift each other. The reel is warm and alive, so of two songs that fit take the one with more life and a clearer groove. A rise in time for a high point helps, but the right mood comes first. why: one short sentence to the person. ${DATA}`, request, object({ song: { type: 'integer', minimum: 1, maximum: songs.length }, why: text }), signal));
    return { song: songs[answer.song - 1] ?? songs[0]!, why: line(answer.why, 200) };
  } catch { signal.throwIfAborted(); return { song: songs[0]!, why: '' }; }
}

/** What a directed reel is made of, for the approval card and the page. */
export function describeDirected(reel: DirectedReel, project: Pick<LocalProjectSnapshot, 'assets'>, words: { readonly caption: string; readonly hashtags: readonly string[] } | null): string {
  const names = new Map(project.assets.map(asset => [asset.id, asset.displayName])), used = [...new Set(reel.shots.flatMap(shot => shot.pictures.map(picture => picture.assetId)))];
  return [`Directed by Claude, "${reelApproach(reel.approach)?.name ?? 'its own way'}": ${(reel.durationMs / 1000).toFixed(1)} seconds, ${reel.wide ? 'wide' : 'upright'}, ${reel.shots.length} shots.`, `The idea: ${quoted(reel.idea)}`,
    `Clips: ${used.map(id => names.get(id) ?? 'Unknown video').join(', ')}.`, ...(words?.caption ? [`Suggested post text: ${quoted(`${words.caption} ${words.hashtags.join(' ')}`.trim())}`] : []), ...reel.notes.map(note => `Note: ${note}`)].join('\n');
}
export const directedAssets = (reel: DirectedReel): readonly string[] => reel.shots.flatMap(shot => shot.pictures.map(picture => picture.assetId));
export const directedKey = (reel: DirectedReel): string => createHash('sha256').update(JSON.stringify(reel.shots.map(({ why: _why, ...shot }) => shot))).digest('hex');
