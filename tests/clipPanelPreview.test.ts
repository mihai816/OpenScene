import { describe, expect, it } from 'vitest';
import { panelPictureStyle, panelRowStyle } from '../src/renderer/src/editor/clipEffectControls';
import { buildProgramMonitorPreview } from '../src/renderer/src/editor/programMonitorPreview';
import { clipPanelRect, type ClipPanel } from '../src/shared/clipPanel';
import { DEFAULT_CLIP_EFFECTS, type ClipEffects, type MediaAsset, type TimelineDocument } from '../src/shared/timelineTypes';

const at = '2026-12-26T00:00:00.000Z';
const assets: MediaAsset[] = ['a', 'b', 'c'].map(id => ({ id, displayName: id, projectRelativePath: `assets/${id}/x.mp4`, kind: 'video', mimeType: 'video/mp4', byteLength: 1, metadata: { durationMs: 2000 }, createdAt: at, updatedAt: at }));
const timeline = (effects: readonly Partial<ClipEffects>[]): TimelineDocument => ({
  schemaVersion: 3, transitions: [], tracks: effects.map((value, index) => ({
    id: `track-${index}`, name: `V${index}`, kind: 'video' as const, clips: [{
      id: `clip-${index}`, assetId: assets[index]!.id, timelineStartMs: 0, sourceStartMs: index * 100, sourceEndMs: 1000 + index * 100,
      sourceDurationMs: 2000, effects: { ...DEFAULT_CLIP_EFFECTS, ...value }, keyframes: []
    }]
  }))
});
const panel = (row: number, more: Partial<ClipPanel> = {}): ClipPanel => ({ row, rows: 3, focusX: 0.5, focusY: 0.5, zoom: 1, ...more });

describe('stacked preview', () => {
  it('shows every row at its own source time and lists the clip under an ordinary picture too', () => {
    const rows = buildProgramMonitorPreview({ assets, playheadMs: 500, timeline: timeline([{ panel: panel(1) }, { panel: panel(2), volume: 0 }, { panel: panel(3), volume: 0 }]) });
    expect([rows.primaryVisualLayer!, ...rows.otherVisualLayers].map(layer => [layer.clip.id, layer.sourceTimeMs, layer.effects.panel?.row, layer.effects.volume]))
      .toEqual([['clip-0', 500, 1, 1], ['clip-1', 600, 2, 0], ['clip-2', 700, 3, 0]]);
    expect(buildProgramMonitorPreview({ assets, playheadMs: 500, timeline: timeline([{}, {}]) }).otherVisualLayers.map(layer => layer.clip.id)).toEqual(['clip-1']);
  });

  it('ignores camera moves in a row, as the export does', () => {
    const { primaryVisualLayer } = buildProgramMonitorPreview({ assets, playheadMs: 100, frameWidth: 300, frameHeight: 600, timeline: timeline([{ panel: panel(1), motionPreset: 'kenBurnsIn', motionIn: 'pop', motionInMs: 500 }]) });
    expect(primaryVisualLayer?.effects).toMatchObject({ scale: 1, positionX: 0, positionY: 0, opacity: 1 });
  });

  it('crops the same part of the picture as FFmpeg', () => {
    const frame = { width: 1080, height: 1920 };
    for (const source of [{ width: 1920, height: 1080 }, { width: 1080, height: 1920 }, { width: 1000, height: 1000 }]) {
      for (const value of [panel(2), panel(2, { focusX: 0.2, zoom: 1.5 }), panel(3, { focusY: 0.9, zoom: 3 })]) {
        const row = clipPanelRect(value, frame);
        const style = panelPictureStyle(value), percent = (text: unknown) => Number.parseFloat(String(text).replace('calc(', '')) / 100;
        const place = panelRowStyle(value, frame);
        expect(percent(place.top) * frame.height).toBeCloseTo(row.y, 5);
        expect(percent(place.height) * frame.height).toBeCloseTo(row.height, 5);
        const box = { width: row.width * percent(style.width), height: row.height * percent(style.height) };
        const cover = Math.max(box.width / source.width, box.height / source.height);
        const [fx, fy] = String(style.objectPosition).split(' ').map(percent) as [number, number];
        // Where the picture's corner lands inside the row, in CSS and in FFmpeg's crop.
        const cssX = row.width * percent(style.left) + (box.width - source.width * cover) * fx;
        const cssY = row.height * percent(style.top) + (box.height - source.height * cover) * fy;
        expect(cssX).toBeCloseTo(-(source.width * cover - row.width) * value.focusX, 5);
        expect(cssY).toBeCloseTo(-(source.height * cover - row.height) * value.focusY, 5);
      }
    }
  });
});
