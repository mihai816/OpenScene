import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vitest';

import { NEUTRAL_COLOUR, clipColour, isGraded } from '../src/shared/clipColour';
import { gradeCssFilter } from '../src/renderer/src/editor/clipEffectControls';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { createInitialTimeline } from '../src/shared/timelineLogic';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { DEFAULT_CLIP_EFFECTS, type ClipEffects, type TimelineDocument } from '../src/shared/timelineTypes';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';

const execFileAsync = promisify(execFile);

/**
 * Colour on a clip.
 *
 * The neutral case carries as much weight as the graded one: it has to render
 * identically on every renderer, because that is what lets iOS not have the
 * feature yet without changing anybody's export.
 */

function timelineWith(effects: Partial<ClipEffects>): TimelineDocument {
  const base = createInitialTimeline();
  return {
    ...base,
    tracks: base.tracks.map((track) =>
      track.kind !== 'video'
        ? track
        : {
            ...track,
            clips: [
              {
                id: 'clip-a',
                assetId: 'asset-a',
                timelineStartMs: 0,
                sourceStartMs: 0,
                sourceEndMs: 1_000,
                sourceDurationMs: 1_000,
                effects: { ...DEFAULT_CLIP_EFFECTS, ...effects },
                keyframes: []
              }
            ]
          }
    )
  } as TimelineDocument;
}

const graphOf = (timeline: TimelineDocument): string => {
  const { args } = compileFfmpegTimeline({
    timeline,
    assetPaths: new Map([['asset-a', '/tmp/a.mp4']]),
    outputPath: '/tmp/out.mp4',
    width: 64,
    height: 48,
    frameRate: 24
  });
  return args[args.indexOf('-filter_complex') + 1] ?? '';
};

describe('what colour a clip has', () => {
  it('reads an ungraded clip as neutral', () => {
    expect(clipColour(DEFAULT_CLIP_EFFECTS)).toEqual(NEUTRAL_COLOUR);
    expect(isGraded(DEFAULT_CLIP_EFFECTS)).toBe(false);
    expect(isGraded(undefined)).toBe(false);
  });

  it('notices any one of the three moving', () => {
    expect(isGraded({ ...DEFAULT_CLIP_EFFECTS, brightness: 0.2 })).toBe(true);
    expect(isGraded({ ...DEFAULT_CLIP_EFFECTS, contrast: 1.4 })).toBe(true);
    expect(isGraded({ ...DEFAULT_CLIP_EFFECTS, saturation: 0 })).toBe(true);
  });

  it('falls back to neutral for a value the validators would have refused', () => {
    // Reaching one here means something bypassed them, and neutral is the
    // answer that cannot make a picture worse.
    expect(clipColour({ ...DEFAULT_CLIP_EFFECTS, contrast: 99 }).contrast).toBe(NEUTRAL_COLOUR.contrast);
  });
});

describe('what is stored', () => {
  it('leaves the keys off a clip nobody graded, so old projects round-trip', () => {
    const document = JSON.parse(JSON.stringify(timelineWith({}))) as unknown;
    expect(JSON.stringify(parseTimelineDocument(document))).not.toContain('brightness');
  });

  it('accepts a grade it can render and refuses one it cannot', () => {
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(timelineWith({ saturation: 0 }))))).not.toBeNull();
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(timelineWith({ saturation: 9 }))))).toBeNull();
    expect(parseTimelineDocument(JSON.parse(JSON.stringify(timelineWith({ brightness: -4 }))))).toBeNull();
  });
});

describe('the exported graph', () => {
  it('grades before it fades', () => {
    // A clip at half opacity and raised brightness is a brightened clip that is
    // then faded, not a faded clip that is then brightened.
    const graph = graphOf(timelineWith({ brightness: 0.2, opacity: 0.5 }));
    expect(graph).toMatch(/eq=brightness=0\.2[^,]*,colorchannelmixer=aa=0\.5/);
  });

  it('says nothing at all about a clip nobody graded', () => {
    // An `eq` that changes nothing still costs a pass over every frame.
    expect(graphOf(timelineWith({}))).not.toMatch(/eq=|hue=/);
    // Nor does colour alone pay for a brightness pass.
    expect(graphOf(timelineWith({ saturation: 0 }))).toMatch(/hue=h=0:s=0/);
    expect(graphOf(timelineWith({ saturation: 0 }))).not.toContain('eq=');
  });
});

describe('the previewed grade', () => {
  it.each([[0, 1.35], [-0.1, 1.35], [-0.16, 1.1], [0.18, 1.2], [0.08, 0.75], [0.3, 1], [-0.5, 0.4], [0, 0]])('draws brightness %s and contrast %s as the export does', (brightness, contrast) => {
    const css = [...gradeCssFilter({ brightness, contrast, saturation: 1 }).matchAll(/(brightness|contrast)\(([-\d.]+)\)/g)];
    const clip = (value: number): number => Math.min(1, Math.max(0, value));
    for (const input of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const shown = css.reduce((value, [, name, amount]) => clip(name === 'brightness' ? value * Number(amount) : (value - 0.5) * Number(amount) + 0.5), input);
      // FFmpeg's `eq` on a video-level sample, brought back to 0..1.
      const exported = clip((256 * (contrast * ((16 + 219 * input) / 256 - 0.5) + 0.5 + brightness) - 16) / 219);
      expect(shown).toBeCloseTo(exported, 2);
    }
  });

  it('leaves a neutral grade alone', () => {
    expect(gradeCssFilter(NEUTRAL_COLOUR)).toBe('contrast(1) brightness(1) saturate(1)');
  });
});

let directory: string | undefined;
afterEach(async () => {
  if (directory !== undefined) await rm(directory, { recursive: true, force: true });
  directory = undefined;
});

describe('a rendered grade', () => {
  it('leaves black and white without a tint', async () => {
    const discovery = await discoverFfmpeg();
    if (discovery.kind === 'unavailable') throw new Error(discovery.reason);
    directory = await mkdtemp(join(tmpdir(), 'openscene-grey-'));
    const source = join(directory, 'skin.png'), outputPath = join(directory, 'grey.mp4');
    await execFileAsync(discovery.executablePath, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0xb07a5e:s=64x48', '-frames:v', '1', source]);
    await execFileAsync(discovery.executablePath, [...compileFfmpegTimeline({
      timeline: timelineWith({ saturation: 0 }), assetPaths: new Map([['asset-a', source]]), stillAssetIds: new Set(['asset-a']), outputPath, width: 64, height: 48, frameRate: 24
    }).args]);
    const { stdout } = await execFileAsync(discovery.executablePath, ['-loglevel', 'error', '-i', outputPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { encoding: 'buffer' });
    const [red, green, blue] = [stdout[4500]!, stdout[4501]!, stdout[4502]!];
    expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeLessThanOrEqual(1);
  }, 60_000);

  it('actually changes the picture', async () => {
    const discovery = await discoverFfmpeg();
    if (discovery.kind === 'unavailable') throw new Error(discovery.reason);

    directory = await mkdtemp(join(tmpdir(), 'openscene-colour-'));
    const source = join(directory, 'source.mp4');
    // Mid grey, so brightening and desaturating both have somewhere to go.
    await execFileAsync(discovery.executablePath, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=0x808080:s=64x48:r=24:d=1', '-pix_fmt', 'yuv420p', '-y', source
    ]);

    const luminance = async (effects: Partial<ClipEffects>): Promise<number> => {
      const outputPath = join(directory as string, `out-${Math.round(Math.random() * 1e9)}.mp4`);
      const { args } = compileFfmpegTimeline({
        timeline: timelineWith(effects),
        assetPaths: new Map([['asset-a', source]]),
        outputPath,
        width: 64,
        height: 48,
        frameRate: 24
      });
      await execFileAsync(discovery.executablePath, args);
      const { stderr } = await execFileAsync(discovery.executablePath, [
        '-hide_banner', '-v', 'info', '-ss', '0.5', '-i', outputPath, '-frames:v', '1',
        '-vf', 'signalstats,metadata=print', '-f', 'null', '-'
      ]).catch((error: { stderr?: string }) => ({ stdout: '', stderr: error.stderr ?? '' }));
      const match = /lavfi\.signalstats\.YAVG=(\d+(?:\.\d+)?)/.exec(stderr);
      return match === null ? Number.NaN : Number(match[1]);
    };

    const neutral = await luminance({});
    const brightened = await luminance({ brightness: 0.3 });

    expect(neutral).toBeGreaterThan(100);
    expect(neutral).toBeLessThan(160);
    // Brightness is added, so the grey moves up and stays there.
    expect(brightened).toBeGreaterThan(neutral + 30);
  }, 60_000);
});

/**
 * Where the grade goes on each surface, and what each says about itself.
 *
 * Source assertions for the native modules, as everywhere else — except that
 * the FFmpeg path above renders and measures, and the iOS claim is the absence
 * of a feature rather than the presence of one, which is the easier thing to
 * check honestly.
 */
describe('the surfaces', () => {
  const readDesktop = (path: string) => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');

  it('shows it on the desktop, where the monitor can', async () => {
    expect(await readDesktop('renderer/src/editor/ProgramMonitor.tsx')).toContain('effectCssFilter(');
    expect(await readDesktop('renderer/src/editor/clipEffectControls.ts')).toContain('saturate(');
  });
});
