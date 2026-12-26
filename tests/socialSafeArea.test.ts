import { describe, expect, it } from 'vitest';
import { applyCaptionPreset, titleOutputPosition } from '../src/shared/captionStyle';
import { socialSafeArea } from '../src/shared/socialSafeArea';
import { DEFAULT_TITLE } from '../src/shared/timelineTypes';

describe('social safe area', () => {
  it('covers vertical frames only, and scales with them', () => {
    expect(socialSafeArea({ width: 1080, height: 1920 })).toEqual({ left: 90, top: 260, right: 960, bottom: 1600 });
    expect(socialSafeArea({ width: 720, height: 1280 })).toEqual({ left: 60, top: 173, right: 640, bottom: 1067 });
    expect(socialSafeArea({ width: 1920, height: 1080 })).toBeNull();
    expect(socialSafeArea({ width: 1080, height: 1350 })).toBeNull();
  });
  it('holds a four-line lower caption, which bottom does not', () => {
    const frame = { width: 1080, height: 1920 }, limit = socialSafeArea(frame)!.bottom;
    const base = applyCaptionPreset({ ...DEFAULT_TITLE, id: 'a', timelineStartMs: 0, timelineEndMs: 1000 }, 'clean');
    const edge = (placement: 'lower' | 'bottom') => frame.height / 2 + titleOutputPosition({ ...base, style: { ...base.style, placement } }, frame).y + 2 * 81 * 1.2;
    expect(edge('lower')).toBeLessThan(limit);
    expect(edge('bottom')).toBeGreaterThan(limit);
  });
});
