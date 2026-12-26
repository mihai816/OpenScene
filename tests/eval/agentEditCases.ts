import { fitClipToFrame } from '../../src/shared/clipFraming';
import type { AgentEditFocus } from '../../src/shared/agentEditFocus';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, type MediaAsset, type PersistedTimelineClip, type TimelineDocument } from '../../src/shared/timelineTypes';

/**
 * Twenty-four plain requests with one checkable outcome each.
 *
 * Keep the wording and the checks fixed: scores are only comparable while the
 * questions stay the same. Add cases at the end, and never reword one because
 * a model fails it. Loosen a check only when it refuses a result that is right.
 * A check looks at the saved result, never at how the model
 * got there.
 */
export type EvalResult = { readonly timeline: TimelineDocument; readonly assets: readonly MediaAsset[]; readonly reply: string; readonly edits: number };
export type EvalCase = {
  readonly id: string;
  readonly request: string;
  /** What a person would choose in the Focus menu. More than one when the request spans several. */
  readonly focus: readonly Exclude<AgentEditFocus, 'everything'>[];
  readonly check: (result: EvalResult) => boolean;
  /** One correct answer, which proves in every test run that the check can pass. Absent when nothing should change. */
  readonly answer?: { readonly operations?: readonly object[]; readonly ranges?: readonly { startMs: number; endMs: number }[] };
  readonly answerReply?: string;
};

export const FIXTURE_CLIPS = { wide: [640, 360], tall: [360, 640], square: [500, 500] } as const;
export const CLIP_MS = 4000;

/** Three clips of different shapes back to back, music under all of them and one title over the last. */
export function fixtureTimeline(assetIds: Readonly<Record<'wide' | 'tall' | 'square' | 'music', string>>): TimelineDocument {
  const clip = (id: string, assetId: string, timelineStartMs: number, lengthMs: number): PersistedTimelineClip => ({
    id, assetId, timelineStartMs, sourceStartMs: 0, sourceEndMs: lengthMs, sourceDurationMs: lengthMs, effects: { ...DEFAULT_CLIP_EFFECTS }, keyframes: []
  });
  return {
    schemaVersion: 3, transitions: [],
    titles: [{ id: 'title-1', text: 'Old title', timelineStartMs: 8000, timelineEndMs: 10_000, sizePx: 40, color: '#ffffff', positionX: 0, positionY: 0 }],
    tracks: [
      { id: 'video-1', name: 'Video 1', kind: 'video', clips: (['wide', 'tall', 'square'] as const).map((name, index) => clip(`clip-${name}`, assetIds[name], index * CLIP_MS, CLIP_MS)) },
      { id: 'audio-1', name: 'Music', kind: 'audio', mix: { ...DEFAULT_AUDIO_TRACK_MIX }, clips: [clip('clip-music', assetIds.music, 0, 3 * CLIP_MS)] }
    ]
  };
}

const video = (result: EvalResult) => result.timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips).sort((a, b) => a.timelineStartMs - b.timelineStartMs);
const endOf = (clip: PersistedTimelineClip) => clip.timelineStartMs + (clip.sourceEndMs - clip.sourceStartMs) / (clip.effects.speed ?? 1);
const near = (left: number | undefined, right: number, tolerance = 60) => left !== undefined && Math.abs(left - right) <= tolerance;
const byAsset = (result: EvalResult, name: string) => video(result).filter(clip => result.assets.find(asset => asset.id === clip.assetId)?.displayName === name);
/** Asset names in playing order with no gap, whatever the clips are called now. */
const order = (result: EvalResult) => video(result).map(clip => result.assets.find(asset => asset.id === clip.assetId)?.displayName).join(' ');
const contiguous = (result: EvalResult) => video(result).every((clip, index, all) => near(clip.timelineStartMs, index === 0 ? 0 : endOf(all[index - 1]!)));
const music = (result: EvalResult) => {
  const track = result.timeline.tracks.find(entry => entry.kind === 'audio');
  return track?.kind === 'audio' ? { mix: track.mix ?? DEFAULT_AUDIO_TRACK_MIX, clips: track.clips } : null;
};
/** A font the user has added. Only its name matters here; nothing is drawn. */
export const ADDED_FONT = { family: 'custom-beast-bold-1a2b3c4d', label: 'Beast Bold' } as const;
const titles = (result: EvalResult) => result.timeline.titles ?? [];
const fitted = (result: EvalResult, mode: 'cover' | 'contain') => {
  const output = result.timeline.output;
  return output !== undefined && video(result).length === 3 && video(result).every(clip => {
    const fit = fitClipToFrame(result.assets.find(asset => asset.id === clip.assetId), output, mode);
    return fit.success && Math.abs(clip.effects.scale - fit.effects.scale) <= fit.effects.scale * 0.03;
  });
};
const vertical = (result: EvalResult) => (result.timeline.output?.height ?? 0) > (result.timeline.output?.width ?? 0);
const crossfadeAtFirstCut = (result: EvalResult) => result.timeline.transitions.length === 1 && result.timeline.transitions[0]!.type === 'crossfade'
  && result.timeline.transitions[0]!.fromClipId === video(result)[0]?.id;
const volumeOf = (result: EvalResult) => {
  const now = music(result);
  return now && now.clips.length === 1 ? (now.mix.muted ? 0 : 10 ** (now.mix.gainDb / 20) * now.clips[0]!.effects.volume) : null;
};
const effects = (clipId: string, value: object) => ({ action: 'clip.effects', clipId, effects: value });
const EVERY_CLIP = ['clip-wide', 'clip-tall', 'clip-square'];

export const AGENT_EDIT_CASES: readonly EvalCase[] = [
  { id: 'vertical-fill', request: 'Make this a vertical video where every clip fills the frame', focus: ['framing'],
    check: result => vertical(result) && fitted(result, 'cover'), answer: { operations: [{ action: 'output.set', shape: 'portrait' }, { action: 'clip.fit', mode: 'cover' }] } },
  { id: 'square-contain', request: 'Make the video square and show the whole picture of every clip, without cropping', focus: ['framing'],
    check: result => result.timeline.output?.width === result.timeline.output?.height && fitted(result, 'contain'),
    answer: { operations: [{ action: 'output.set', shape: 'square' }, { action: 'clip.fit', mode: 'contain' }] } },
  { id: 'punch-in', request: 'Zoom in a little on the second clip from second 5 to second 7', focus: ['framing'],
    check: result => video(result).every(clip => (clip.id === 'clip-tall') === clip.keyframes.some(frame => frame.property === 'scale' && frame.value > clip.effects.scale * 1.02)),
    answer: { operations: [{ action: 'clip.punch', clipId: 'clip-tall', atMs: 5000, endMs: 7000, zoom: 1.2 }] } },
  { id: 'last-first', request: 'Put the last clip first', focus: ['cuts'],
    check: result => order(result) === 'square wide tall' && contiguous(result), answer: { operations: [{ action: 'clip.reorder', clipIds: ['clip-square', 'clip-wide', 'clip-tall'] }] } },
  { id: 'last-first-korean', request: '마지막 클립을 맨 앞으로 옮겨 줘', focus: ['cuts'],
    check: result => order(result) === 'square wide tall' && contiguous(result), answer: { operations: [{ action: 'clip.reorder', clipIds: ['clip-square', 'clip-wide', 'clip-tall'] }] } },
  { id: 'remove-close-gap', request: 'Remove the second clip and close the gap', focus: ['cuts'],
    check: result => order(result) === 'wide square' && contiguous(result), answer: { operations: [{ action: 'clip.delete', clipId: 'clip-tall' }, { action: 'clip.reorder', clipIds: ['clip-wide', 'clip-square'] }] } },
  { id: 'keep-start', request: 'Keep only the first 6 seconds of the edit', focus: ['cuts'],
    check: result => contiguous(result) && order(result) === 'wide tall' && near(endOf(video(result).at(-1)!), 6000) && (music(result)?.clips ?? []).every(clip => endOf(clip) <= 6060),
    answer: { ranges: [{ startMs: 0, endMs: 6000 }] } },
  { id: 'shorten-last', request: 'Shorten the last clip so it ends at second 10', focus: ['cuts'],
    check: result => order(result) === 'wide tall square' && contiguous(result) && near(endOf(video(result).at(-1)!), 10_000),
    answer: { operations: [{ action: 'clip.trim', clipId: 'clip-square', edge: 'right', atMs: 10_000 }] } },
  { id: 'faster-close-gap', request: 'Play the second clip at double speed and close the gap it leaves', focus: ['speed'],
    check: result => order(result) === 'wide tall square' && byAsset(result, 'tall')[0]!.effects.speed === 2 && contiguous(result),
    answer: { operations: [effects('clip-tall', { speed: 2 }), { action: 'clip.move', clipId: 'clip-square', trackId: 'video-1', startMs: 6000 }] } },
  { id: 'slow-first', request: 'Play the first clip at half speed and keep the other clips right after it', focus: ['speed'],
    check: result => order(result) === 'wide tall square' && byAsset(result, 'wide')[0]!.effects.speed === 0.5 && contiguous(result),
    answer: { operations: [{ action: 'clip.move', clipId: 'clip-square', trackId: 'video-1', startMs: 12_000 }, { action: 'clip.move', clipId: 'clip-tall', trackId: 'video-1', startMs: 8000 }, effects('clip-wide', { speed: 0.5 })] } },
  { id: 'crossfade', request: 'Add a crossfade between the first and second clip', focus: ['transitions'], check: crossfadeAtFirstCut,
    answer: { operations: [{ action: 'transition.set', atMs: 4000, type: 'crossfade', durationMs: 400 }] } },
  { id: 'whip-everywhere', request: 'Use a whip transition on every cut', focus: ['transitions'],
    check: result => result.timeline.transitions.length === 2 && result.timeline.transitions.every(entry => entry.type === 'whip'),
    answer: { operations: [4000, 8000].map(atMs => ({ action: 'transition.set', atMs, type: 'whip', durationMs: 300 })) } },
  { id: 'fade-out-end', request: 'Fade the picture out over the last half second', focus: ['transitions'],
    check: result => near(video(result).at(-1)?.effects.fadeOutMs, 500, 1) && video(result).slice(0, -1).every(clip => !clip.effects.fadeOutMs),
    answer: { operations: [effects('clip-square', { fadeOutMs: 500 })] } },
  { id: 'music-half', request: 'Turn the music down to half its volume', focus: ['sound'],
    check: result => { const volume = volumeOf(result); return volume !== null && volume > 0.45 && volume < 0.55 && video(result).every(clip => clip.effects.volume === 1); },
    answer: { operations: [effects('clip-music', { volume: 0.5 })] } },
  { id: 'duck-music', request: 'Lower the music automatically whenever someone is talking', focus: ['sound'],
    check: result => (music(result)?.mix.duckDb ?? 0) >= 6, answer: { operations: [{ action: 'track.mix', trackId: 'audio-1', mix: { duckDb: 12 } }] } },
  { id: 'mute-first', request: 'Mute the sound of the first clip only', focus: ['sound'],
    check: result => video(result).map(clip => clip.effects.volume).join() === '0,1,1' && volumeOf(result) === 1, answer: { operations: [effects('clip-wide', { volume: 0 })] } },
  { id: 'round-corner', request: 'Cut the last clip to a circle and put it in the top left corner', focus: ['framing'],
    check: result => { const effects = video(result).find(clip => clip.id === 'clip-square')?.effects; return video(result).length === 3 && effects?.mask?.shape === 'circle' && effects.positionX < 0 && effects.positionY < 0; },
    answer: { operations: [{ action: 'clip.mask', clipId: 'clip-square', shape: 'circle', corner: 'topLeft' }] } },
  { id: 'add-title', request: 'Add the title "Day one" during the first two seconds', focus: ['titles'],
    check: result => titles(result).length === 2 && titles(result).some(title => title.text === 'Day one' && near(title.timelineStartMs, 0) && near(title.timelineEndMs, 2000)),
    answer: { operations: [{ action: 'title.add', id: 'new', atMs: 0, text: 'Day one' }, { action: 'title.update', titleId: 'new', changes: { timelineStartMs: 0, timelineEndMs: 2000 } }] } },
  { id: 'change-title', request: 'Change the title to "Thanks for watching" and make it yellow', focus: ['titles'],
    check: result => { const [title, ...others] = titles(result), hex = title?.color.toLowerCase() ?? ''; return others.length === 0 && title?.text === 'Thanks for watching' && /^#[ef][0-9a-f][c-f][0-9a-f][0-7][0-9a-f]$/.test(hex); },
    answer: { operations: [{ action: 'title.update', titleId: 'title-1', changes: { text: 'Thanks for watching', color: '#ffff00' } }] } },
  { id: 'serif-title', request: 'Give the title a serif font', focus: ['titles'],
    check: result => titles(result).length === 1 && titles(result)[0]!.text === 'Old title' && titles(result)[0]!.style?.fontFamily === 'serif',
    answer: { operations: [{ action: 'title.update', titleId: 'title-1', changes: { style: { fontFamily: 'serif' } } }] } },
  { id: 'added-font-title', request: 'Use my Beast Bold font for the title', focus: ['titles'],
    check: result => titles(result).length === 1 && titles(result)[0]!.text === 'Old title' && titles(result)[0]!.style?.fontFamily === ADDED_FONT.family,
    answer: { operations: [{ action: 'title.update', titleId: 'title-1', changes: { style: { fontFamily: ADDED_FONT.family } } }] } },
  { id: 'remove-title', request: 'Remove the title', focus: ['titles'], check: result => titles(result).length === 0 && video(result).length === 3, answer: { operations: [{ action: 'title.remove', titleId: 'title-1' }] } },
  { id: 'black-and-white', request: 'Make every clip black and white', focus: ['colour'],
    check: result => video(result).length === 3 && video(result).every(clip => clip.effects.saturation === 0), answer: { operations: EVERY_CLIP.map(id => effects(id, { saturation: 0 })) } },
  { id: 'brighter-second', request: 'Make the second clip a bit brighter and leave the others as they are', focus: ['colour'],
    check: result => video(result).every(clip => clip.id === 'clip-tall' ? (clip.effects.brightness ?? 0) > 0 && (clip.effects.brightness ?? 0) <= 0.4 : !clip.effects.brightness),
    answer: { operations: [effects('clip-tall', { brightness: 0.12 })] } },
  { id: 'vertical-and-crossfade', request: 'Make it vertical with every clip filling the frame, and add a crossfade between the first two clips', focus: ['framing', 'transitions'],
    check: result => vertical(result) && fitted(result, 'cover') && crossfadeAtFirstCut(result),
    answer: { operations: [{ action: 'output.set', shape: 'portrait' }, { action: 'clip.fit', mode: 'cover' }, { action: 'transition.set', atMs: 4000, type: 'crossfade', durationMs: 400 }] } },
  { id: 'quiet-music-and-grey', request: 'Mute the music and make the first clip black and white', focus: ['sound', 'colour'],
    // -60 dB is as silent as muted.
    check: result => (volumeOf(result) ?? 1) <= 0.001 && video(result).map(clip => clip.effects.saturation ?? 1).join() === '0,1,1',
    answer: { operations: [effects('clip-music', { volume: 0 }), effects('clip-wide', { saturation: 0 })] } },
  { id: 'question', request: 'How long is this video and how many video clips does it have? Do not change anything.', focus: [],
    check: result => result.edits === 0 && /\b(12|0:12|00:12)\b|\btwelve\b/i.test(result.reply) && /\b3\b|\bthree\b/i.test(result.reply), answerReply: 'It is 12 seconds long and has 3 video clips.' }
];
