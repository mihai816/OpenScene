import { describe, expect, it } from 'vitest';
import { buildProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { finishedSoundTimeline } from '../src/shared/finishedSound';
import { outputFrameFor } from '../src/shared/outputFrame';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { addSubtitleFileToTimeline } from '../src/shared/subtitleWorkflow';
import { resolveVisibleClip } from '../src/shared/timelinePlayback';
import { addTitle } from '../src/shared/timelineTitleLogic';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, DEFAULT_TITLE, type MediaAsset, type TimelineDocument } from '../src/shared/timelineTypes';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { setTitlesHidden, setTrackHidden, shownTimeline } from '../src/shared/trackVisibility';
import { buildCompositionPlan } from '../src/shared/videoCompositionPlan';

const clip = (id: string, startMs = 0) => ({ id, assetId: id, timelineStartMs: startMs, sourceStartMs: 0, sourceEndMs: 2000, sourceDurationMs: 2000, effects: { ...DEFAULT_CLIP_EFFECTS },
  // An animated opacity must not bring a hidden picture back.
  keyframes: id === 'a' ? [{ property: 'opacity' as const, timelineTimeMs: 0, value: 1, interpolation: 'linear' as const }] : [] });
const IDS = ['a', 'a2', 'b', 'm'];
const edit: TimelineDocument = { schemaVersion: 3, titles: [{ ...DEFAULT_TITLE, id: 't', text: 'Hello', timelineStartMs: 0, timelineEndMs: 1500 }],
  transitions: [{ type: 'dipToBlack', fromClipId: 'a', toClipId: 'a2', durationMs: 400 }],
  tracks: [
    { id: 'top', name: 'Top', kind: 'video', clips: [clip('a'), clip('a2', 2000)] }, { id: 'base', name: 'Base', kind: 'video', clips: [clip('b')] },
    { id: 'music', name: 'M', kind: 'audio', clips: [clip('m')], mix: { ...DEFAULT_AUDIO_TRACK_MIX } }
  ] };
const assets = IDS.map((id): MediaAsset => ({ id, displayName: id, projectRelativePath: `assets/${id}/x`, kind: id === 'm' ? 'audio' : 'video', mimeType: 'video/mp4', byteLength: 1,
  metadata: { durationMs: 2000, width: id === 'b' ? 1920 : 1080, height: id === 'b' ? 1080 : 1920 }, createdAt: '2026-12-29T00:00:00.000Z', updatedAt: '2026-12-29T00:00:00.000Z' }));
const hideTop = setTrackHidden(edit, 'top', true)!, hideText = setTitlesHidden(edit, true)!;
const exported = (timeline: TimelineDocument) => {
  const { args, durationMs } = compileFfmpegTimeline({ timeline, assetPaths: new Map(IDS.map((id) => [id, `C:/${id}.mp4`])), audibleAssetIds: new Set(IDS), titleFontPath: 'C:/font.ttf', outputPath: 'C:/out.mp4', width: 1080, height: 1920, frameRate: 30 });
  const inputs = args.flatMap((arg, index) => args[index - 1] === '-i' ? [arg.slice(3, -4)] : []), graph = args[args.indexOf('-filter_complex') + 1]!;
  const used = (stream: 'v' | 'a') => [...graph.matchAll(new RegExp(`\\[(\\d+):${stream}:0\\]`, 'gu'))].map((match) => inputs[Number(match[1])]).sort();
  return { pictures: used('v'), sounds: used('a'), words: graph.includes('drawtext'), dips: graph.includes('dip-source'), durationMs };
};
const preview = (timeline: TimelineDocument, playheadMs = 100) => buildProgramMonitorPreview({ timeline, assets, playheadMs });

describe('hidden tracks and text', () => {
  it('changes nothing until something is hidden', () => {
    expect(shownTimeline(edit)).toBe(edit);
    expect(exported(edit)).toMatchObject({ pictures: ['a', 'a2', 'b'], sounds: IDS, words: true, dips: true });
  });

  it('leaves the picture of a hidden track out of the export and keeps its sound and length', () => {
    expect(exported(hideTop)).toEqual({ ...exported(edit), pictures: ['b'], dips: false });
  });

  it('shows what is under a hidden track in the preview, and still plays its sound', () => {
    const shown = preview(hideTop);
    expect(shown.primaryVisualLayer?.clip.id).toBe('b');
    expect(shown.otherVisualLayers.map((layer) => [layer.clip.id, layer.effects.opacity, layer.effects.volume])).toEqual([['a', 0, 1]]);
    expect(resolveVisibleClip(hideTop, 100)?.clip.id).toBe('b');
  });

  it('previews black, without the dip, where only a hidden track has a clip', () => {
    expect(preview(edit, 2000).blackOpacity).toBeGreaterThan(0);
    expect(preview(hideTop, 2000)).toMatchObject({ blackOpacity: 0, primaryVisualLayer: { clip: { id: 'a2' }, effects: { opacity: 0 } } });
  });

  it('leaves hidden text out of the export and the shared plan, and needs no font for it', () => {
    expect(exported(hideText)).toEqual({ ...exported(edit), words: false });
    expect(() => compileFfmpegTimeline({ timeline: hideText, assetPaths: new Map(IDS.map((id) => [id, `C:/${id}.mp4`])), outputPath: 'C:/out.mp4', width: 1080, height: 1920, frameRate: 30 })).not.toThrow();
    const plan = buildCompositionPlan({ timeline: setTitlesHidden(hideTop, true)!, width: 1080, height: 1920, frameRate: 30 });
    expect(plan).toMatchObject({ titles: [], dips: [], videoSegments: [{}] });
  });

  it('comes back exactly as it was', () => {
    expect(setTrackHidden(hideTop, 'top', false)).toEqual(edit);
    expect(setTitlesHidden(hideText, false)).toEqual(edit);
  });

  it('does not change the frame of the video or its prepared sound', () => {
    expect(outputFrameFor({ timeline: hideTop, assets })).toEqual(outputFrameFor({ timeline: edit, assets }));
    expect(finishedSoundTimeline(setTitlesHidden(hideTop, true)!)).toEqual(finishedSoundTimeline(edit));
  });

  it('refuses an audio track, and text that is not there', () => {
    expect(setTrackHidden(edit, 'music', true)).toBeNull();
    expect(setTitlesHidden({ ...edit, titles: [] }, true)).toBeNull();
  });

  it('is kept when saved and when the edit is cut', () => {
    const both = setTitlesHidden(hideTop, true)!;
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(both)))).toEqual(both);
    expect(parseTimelineDocument({ ...edit, titlesHidden: 'yes' })).toBeNull();
    expect(parseTimelineDocument({ ...edit, tracks: [{ ...edit.tracks[0], hidden: 'yes' }] })).toBeNull();
    expect(retainTimelineRanges(both, [{ startMs: 0, endMs: 1000 }])).toMatchObject({ titlesHidden: true, tracks: [{ hidden: true }, {}, {}] });
  });

  it('shows the text again when words are added, so adding them is never invisible', () => {
    expect(addTitle(hideText, { id: 'new', atMs: 0 })).not.toHaveProperty('titlesHidden');
    expect(addSubtitleFileToTimeline(hideText, 'file', [{ startMs: 0, endMs: 900, text: 'Hi' }] as never)).not.toHaveProperty('titlesHidden');
  });

  it('is available to the agent', () => {
    expect(applyEditorOperations(edit, [{ action: 'track.visibility', trackId: 'top', hidden: true }, { action: 'title.visibility', hidden: true }], []))
      .toMatchObject({ success: true, timeline: { titlesHidden: true, tracks: [{ hidden: true }, {}, {}] } });
    for (const operation of [{ action: 'track.visibility', trackId: 'music', hidden: true }, { action: 'track.visibility', trackId: 'top' }, { action: 'title.visibility' }])
      expect(applyEditorOperations(edit, [operation], [])).toMatchObject({ success: false });
  });
});
