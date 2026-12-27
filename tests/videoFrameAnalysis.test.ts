import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

import {
  formatFrameTimestamp,
  planFrameTimestamps,
  tileFrames,
  WATCH_FRAME_DEFAULT_MAX,
  WATCH_FRAME_HARD_CAP
} from '../src/main/videoFrameAnalysis';

const available = (() => { try { execFileSync(process.env.FFMPEG_PATH ?? 'ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

describe('video frame analysis planning', () => {
  it('budgets full-video sampling by duration and centers timestamps in the range', () => {
    const shortClip = planFrameTimestamps({ durationMs: 10_000 });
    expect(shortClip).toHaveLength(8);
    expect(shortClip[0]).toBe(Math.round(10_000 / 16));
    expect(shortClip[7]).toBeLessThan(10_000);

    expect(planFrameTimestamps({ durationMs: 45_000 })).toHaveLength(10);
    expect(planFrameTimestamps({ durationMs: 120_000 })).toHaveLength(12);
    // The hour-long budget is 14, but the default per-call cap keeps it at 12
    // unless maxFrames raises it (covered below).
    expect(planFrameTimestamps({ durationMs: 3_600_000 })).toHaveLength(12);
  });

  it('samples focused ranges denser but never above 2 fps', () => {
    const focused = planFrameTimestamps({ durationMs: 60_000, startMs: 10_000, endMs: 20_000 });
    expect(focused).toHaveLength(10);
    expect(focused[0]).toBeGreaterThanOrEqual(10_000);
    expect(focused[focused.length - 1]).toBeLessThanOrEqual(20_000);

    // A 2-second window allows at most 4 frames at the 2 fps rate cap.
    expect(planFrameTimestamps({ durationMs: 60_000, startMs: 0, endMs: 2_000 })).toHaveLength(4);
  });

  it('honors maxFrames within the hard cap and default', () => {
    expect(planFrameTimestamps({ durationMs: 120_000, maxFrames: 5 })).toHaveLength(5);
    expect(planFrameTimestamps({ durationMs: 3_600_000, maxFrames: 100 })).toHaveLength(14);
    expect(WATCH_FRAME_DEFAULT_MAX).toBeLessThanOrEqual(WATCH_FRAME_HARD_CAP);
  });

  it('returns nothing for unusable input', () => {
    expect(planFrameTimestamps({ durationMs: 0 })).toEqual([]);
    expect(planFrameTimestamps({ durationMs: Number.NaN })).toEqual([]);
    expect(planFrameTimestamps({ durationMs: 10_000, startMs: 8_000, endMs: 8_000 })).toEqual([]);
    expect(planFrameTimestamps({ durationMs: 10_000, startMs: 20_000 })).toEqual([]);
  });

  it('formats frame timestamps as m:ss', () => {
    expect(formatFrameTimestamp(500)).toBe('0:00');
    expect(formatFrameTimestamp(65_000)).toBe('1:05');
    expect(formatFrameTimestamp(600_000)).toBe('10:00');
  });

  it.skipIf(!available)('puts frames on one sheet in rows, each with a number in its corner', async () => {
    const ffmpegPath = process.env.FFMPEG_PATH ?? 'ffmpeg';
    const picture = (colour: string) => execFileSync(ffmpegPath, ['-v', 'error', '-f', 'lavfi', '-i', `color=${colour}:s=160x200`, '-frames:v', '1', '-f', 'mjpeg', '-']).toString('base64');
    const frames = ['blue', 'blue', 'blue'].map((colour, index) => ({ timeMs: index * 500, jpegBase64: picture(colour) }));
    const sheet = await tileFrames({ ffmpegPath, frames, columns: 2 }), plain = await tileFrames({ ffmpegPath, frames, columns: 2, numbers: false });
    expect(sheet?.timesMs).toEqual([0, 500, 1000]);
    const yellow = (jpegBase64: string, x: number, y: number) => {
      const rgb = execFileSync(ffmpegPath, ['-v', 'error', '-f', 'mjpeg', '-i', '-', '-vf', `crop=50:60:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: Buffer.from(jpegBase64, 'base64') });
      let count = 0;
      for (let at = 0; at < rgb.length; at += 3) if (rgb[at]! > 170 && rgb[at + 1]! > 170 && rgb[at + 2]! < 110) count += 1;
      return count;
    };
    for (const [x, y] of [[0, 0], [160, 0], [0, 200]] as const) {
      expect(yellow(sheet!.jpegBase64, x, y)).toBeGreaterThan(50);
      expect(yellow(plain!.jpegBase64, x, y)).toBe(0);
    }
    expect(await tileFrames({ ffmpegPath, frames: [], columns: 2 })).toBeNull();
  });
});
