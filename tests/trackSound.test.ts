import { describe, expect, it } from 'vitest';
import { buildProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { heardTimeline, setTrackSound, trackIsHeard } from '../src/shared/trackSound';
import { parseTimelineDocument } from '../src/shared/timelineValidators';
import { DEFAULT_AUDIO_TRACK_MIX, DEFAULT_CLIP_EFFECTS, type MediaAsset, type TimelineDocument } from '../src/shared/timelineTypes';

const clip = (id: string) => ({ id, assetId: id, timelineStartMs: 0, sourceStartMs: 0, sourceEndMs: 2000, sourceDurationMs: 2000, effects: { ...DEFAULT_CLIP_EFFECTS },
  keyframes: id === 'a' ? [{ property: 'volume' as const, timelineTimeMs: 0, value: 1, interpolation: 'linear' as const }] : [] });
const edit: TimelineDocument = { schemaVersion: 3, transitions: [], tracks: [
  { id: 'va', name: 'A', kind: 'video', clips: [clip('a')] }, { id: 'vb', name: 'B', kind: 'video', clips: [clip('b')] },
  { id: 'music', name: 'M', kind: 'audio', clips: [clip('m')], mix: { ...DEFAULT_AUDIO_TRACK_MIX } }
] };
const sound = (timeline: TimelineDocument, id: string, change: { muted?: boolean; solo?: boolean }): TimelineDocument => setTrackSound(timeline, id, change)!;
const heard = (timeline: TimelineDocument) => timeline.tracks.filter((track) => trackIsHeard(timeline, track)).map((track) => track.id);
/** The sources whose sound reaches the exported file. */
const exported = (timeline: TimelineDocument) => {
  const { args } = compileFfmpegTimeline({ timeline, assetPaths: new Map(['a', 'b', 'm'].map((id) => [id, `C:/${id}.mp4`])), audibleAssetIds: new Set(['a', 'b', 'm']), outputPath: 'C:/out.mp4', width: 1080, height: 1920, frameRate: 30 });
  const inputs = args.flatMap((arg, index) => args[index - 1] === '-i' ? [arg] : []), graph = args[args.indexOf('-filter_complex') + 1]!;
  return graph.split(';').flatMap((part) => { const source = /^\[(\d+):a:0\]/.exec(part); return source && !part.includes('volume=0,') ? [inputs[Number(source[1])]!.slice(3, 4)] : []; });
};
const preview = (timeline: TimelineDocument) => {
  const assets = ['a', 'b', 'm'].map((id): MediaAsset => ({ id, displayName: id, projectRelativePath: `assets/${id}/x`, kind: id === 'm' ? 'audio' : 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 2000 }, createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z' }));
  const shown = buildProgramMonitorPreview({ timeline, assets, playheadMs: 100 });
  return [shown.primaryVisualLayer?.effects.volume, ...shown.otherVisualLayers.map((layer) => layer.effects.volume), ...shown.audioLayers.map((layer) => layer.mediaVolume)];
};

describe('track mute and solo', () => {
  it('changes nothing until one is used', () => {
    expect(heardTimeline(edit)).toBe(edit);
    expect(exported(edit).sort()).toEqual(['a', 'b', 'm']);
    expect(preview(edit)).toEqual([1, 1, 1]);
  });

  it('mutes a video track in the preview and the export, volume keyframes included, and keeps its picture', () => {
    const muted = sound(edit, 'va', { muted: true });
    expect(preview(muted)).toEqual([0, 1, 1]);
    expect(exported(muted).sort()).toEqual(['b', 'm']);
    expect(heardTimeline(muted).tracks[0]!.clips).toHaveLength(1);
    expect(sound(muted, 'va', { muted: false })).toEqual(edit);
  });

  it('mutes an audio track', () => {
    const muted = sound(edit, 'music', { muted: true });
    expect(preview(muted)).toEqual([1, 1, 0]);
    expect(exported(muted).sort()).toEqual(['a', 'b']);
  });

  it('hears only solo tracks, and mute wins over solo', () => {
    const solo = sound(edit, 'vb', { solo: true });
    expect(preview(solo)).toEqual([0, 1, 0]);
    expect(exported(solo)).toEqual(['b']);
    expect(heard(sound(solo, 'music', { solo: true }))).toEqual(['vb', 'music']);
    expect(heard(sound(solo, 'vb', { muted: true }))).toEqual([]);
    expect(sound(solo, 'vb', { solo: false })).toEqual(edit);
  });

  it('is kept when the project is saved and refused when it is not a yes or no', () => {
    const saved = sound(sound(edit, 'va', { muted: true }), 'music', { solo: true });
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    expect(parseTimelineDocument({ ...edit, tracks: [{ ...edit.tracks[0], solo: 'yes' }] })).toBeNull();
  });

  it('is available to the agent', () => {
    const done = applyEditorOperations(edit, [{ action: 'track.sound', trackId: 'va', muted: true }], []);
    expect(done).toMatchObject({ success: true, timeline: { tracks: [{ id: 'va', muted: true }, {}, {}] } });
    expect(applyEditorOperations(edit, [{ action: 'track.sound', trackId: 'va' }], [])).toMatchObject({ success: false });
  });
});
