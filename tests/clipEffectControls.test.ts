import { describe, expect, it } from 'vitest';

import {
  effectCssFilter,
  effectCssTransform,
  effectDbToVolume,
  effectPercentToOpacity,
  effectPercentToScale,
  effectUnitToPercent,
  effectVolumeToDb
} from '../src/renderer/src/editor/clipEffectControls';
import { DEFAULT_CLIP_EFFECTS } from '../src/shared/timelineTypes';

describe('clip effect control conversions', () => {
  it('maps persisted unit effects to inspector percentages', () => {
    expect(effectUnitToPercent(0.73)).toBe(73);
    expect(effectPercentToOpacity(45)).toBe(0.45);
    expect(effectPercentToOpacity(120)).toBe(1);
    expect(effectPercentToScale(125)).toBe(1.25);
    expect(effectPercentToScale(250)).toBe(2.5);
    expect(effectPercentToScale(900)).toBe(8);
  });

  it('maps unity media volume to zero decibels and back', () => {
    expect(DEFAULT_CLIP_EFFECTS.volume).toBe(1);
    expect(effectVolumeToDb(1)).toBe(0);
    expect(effectDbToVolume(0)).toBe(1);
    expect(effectDbToVolume(-100)).toBe(0);
    expect(effectDbToVolume(99)).toBe(1);
  });

  it('builds the program monitor video transform from persisted effects', () => {
    expect(effectCssTransform({
      ...DEFAULT_CLIP_EFFECTS,
      positionX: 12,
      positionY: -8,
      rotation: 45,
      scale: 1.5
    })).toBe('translate(12px, -8px) scale(1.5) rotate(45deg)');
  });
});

describe('blur in the preview', () => {
  const output = { width: 1080, height: 1920 }, blurred = (more: object = {}, paneWidth = 360): number => {
    const effects = { ...DEFAULT_CLIP_EFFECTS, blur: 64, scale: 1920 / 1080, ...more }, geometry = { source: { width: 1920, height: 1080 }, output, paneWidth };
    const local = Number(/^blur\((.+)px\)$/u.exec(effectCssFilter(effects, geometry)!)![1]), scale = 'panel' in more ? 1 : Number(/scale\(([\d.]+)\)/u.exec(effectCssTransform(effects, geometry))![1]);
    // What reaches the screen, back in output pixels.
    return local * scale * output.width / (paneWidth || output.width);
  };
  it('is as strong as in the export, at any size of the window and of the clip', () => {
    expect(blurred()).toBeCloseTo(64, 1);
    expect(blurred({}, 200)).toBeCloseTo(64, 1);
    expect(blurred({ scale: 3 })).toBeCloseTo(64, 1);
    expect(blurred({ panel: { row: 1, rows: 2, focusX: 0.5, focusY: 0.5, zoom: 1 } })).toBeCloseTo(64, 1);
  });
  it('still works before the window is measured', () => {
    expect(effectCssFilter({ ...DEFAULT_CLIP_EFFECTS, blur: 12 })).toBe('blur(12px)');
  });
});
