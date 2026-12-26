import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { ProjectStore } from '../src/main/projectStore';
import type { TranscriptionService } from '../src/main/transcriptionService';
import { attachWhisperWords } from '../src/main/whisperCppAdapter';
import { activeCaptionWord, captionLineRuns, captionPose, captionWords, CAPTION_ANIMATION_MS, estimateCaptionWords, restyleCaptions } from '../src/shared/captionWords';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { compileFfmpegTimeline } from '../src/shared/ffmpegTimelineCompiler';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import { parseTimelineDocument } from '../src/shared/timelineDocumentValidators';
import { updateTitle } from '../src/shared/timelineTitleLogic';
import { DEFAULT_CLIP_EFFECTS, TIMELINE_SCHEMA_VERSION, type CaptionWord, type PersistedTimelineClip, type TimelineDocument, type TimelineTitle } from '../src/shared/timelineTypes';
import { applyTranscriptionCues, type TranscriptionDraft } from '../src/shared/transcription';

const words: readonly CaptionWord[] = ['Stop', 'right', 'there,', 'you', 'need', 'this.'].map((text, index) => ({ text, startMs: index * 500, endMs: index * 500 + 400 }));
const caption = (over: Partial<TimelineTitle> = {}): TimelineTitle => ({ id: 'transcript-caption-a-1', text: 'Stop right there, you need this.', timelineStartMs: 1000, timelineEndMs: 4000,
  sizePx: 64, color: '#ffffff', positionX: 0, positionY: 0, words, ...over });
const clip = (id: string, timelineStartMs: number, sourceStartMs: number, sourceEndMs: number, effects = {}): PersistedTimelineClip =>
  ({ id, assetId: 'voice', timelineStartMs, sourceStartMs, sourceEndMs, sourceDurationMs: 10_000, effects: { ...DEFAULT_CLIP_EFFECTS, ...effects }, keyframes: [] });
const doc = (titles: TimelineTitle[], clips = [clip('c', 0, 0, 6000)]): TimelineDocument =>
  ({ schemaVersion: TIMELINE_SCHEMA_VERSION, tracks: [{ id: 'v', name: 'V', kind: 'video', clips }], transitions: [], titles });

describe('caption words', () => {
  it('saves word times only while they spell the caption', () => {
    expect(parseTimelineDocument(doc([caption()]))?.titles?.[0]?.words).toEqual(words);
    expect(parseTimelineDocument(doc([caption({ text: 'Something else' })]))).toBeNull();
    expect(parseTimelineDocument(doc([caption({ words: [...words].reverse() })]))).toBeNull();
    const { words: _words, ...untimed } = caption();
    expect(parseTimelineDocument(doc([untimed]))?.titles?.[0]).not.toHaveProperty('words');
  });

  it('keeps times when a word is corrected and drops them when the wording changes', () => {
    expect(updateTitle(doc([caption()]), caption().id, { text: 'Stop right here, you need this.' })?.titles?.[0]?.words?.[2]).toEqual({ ...words[2], text: 'here,' });
    expect(updateTitle(doc([caption()]), caption().id, { text: 'Stop' })?.titles?.[0]).not.toHaveProperty('words');
  });

  it('breaks at pauses, never overlaps, and keeps each word on its original moment', () => {
    const titles = restyleCaptions(doc([caption()]), { maxWords: 4, highlightColor: '#ffe14a', animation: 'pop' }).titles!;
    expect(titles.map(title => title.text)).toEqual(['Stop right there,', 'you need this.']);
    expect(titles[0]!.timelineEndMs).toBeLessThanOrEqual(titles[1]!.timelineStartMs);
    const spoken = titles.flatMap(title => title.words!.map(word => title.timelineStartMs + word.startMs));
    expect(spoken).toEqual(words.map(word => 1000 + word.startMs));
    expect(parseTimelineDocument(doc([...titles]))).not.toBeNull();
    expect(new Set(titles.map(title => title.id)).size).toBe(titles.length);
  });

  it('regroups captions that were already split, in both directions', () => {
    const split = (timeline: TimelineDocument, maxWords: number) => restyleCaptions(timeline, { maxWords });
    const texts = (timeline: TimelineDocument) => timeline.titles!.map(title => title.text);
    const threes = split(doc([caption()]), 3);
    expect(texts(split(split(threes, 1), 3))).toEqual(texts(threes));
    const twos = split(threes, 2);
    expect(texts(twos)).toEqual(['Stop right', 'there, you', 'need this.']);
    expect(split(twos, 2)).toEqual(twos);
    expect(twos.titles!.flatMap(title => title.words!.map(word => title.timelineStartMs + word.startMs))).toEqual(words.map(word => 1000 + word.startMs));
    // Two different lines stay two captions, as does a piece somebody restyled.
    const later = caption({ id: 'transcript-caption-a-2', timelineStartMs: 4000, timelineEndMs: 7000 });
    expect(texts(split(split(doc([caption(), later]), 1), 12))).toHaveLength(2 * texts(split(doc([caption()]), 12)).length);
    const touched = { ...twos, titles: twos.titles!.map((title, index) => index === 1 ? { ...title, color: '#ff0000' } : title) };
    expect(texts(split(touched, 12))).toEqual(texts(twos).flatMap(text => text === 'there, you' ? ['there, you'] : [text]));
  });

  it('restyles through the agent operation without touching manual titles', () => {
    const manual: TimelineTitle = { id: 'intro', text: 'My show', timelineStartMs: 0, timelineEndMs: 900, sizePx: 80, color: '#ffffff', positionX: 0, positionY: 0 };
    const result = applyEditorOperations(doc([manual, caption()]), [{ action: 'captions.restyle', maxWords: 2, uppercase: true, highlightColor: '#00ff00' }]);
    if (!result.success) throw new Error(result.error);
    expect(result.timeline.titles![0]).toEqual(manual);
    expect(result.timeline.titles!.slice(1).map(title => title.text)).toEqual(['STOP RIGHT', 'THERE, YOU', 'NEED THIS.']);
    for (const bad of [{ maxWords: 0 }, { highlightColor: 'red' }, { animation: 'spin' }, { titleIds: ['nope'] }]) {
      expect(applyEditorOperations(doc([caption()]), [{ action: 'captions.restyle', ...bad }]).success).toBe(false);
    }
  });

  it('follows a caption through a cut', () => {
    const [kept] = retainTimelineRanges(doc([caption()]), [{ startMs: 2000, endMs: 4000 }]).titles!;
    expect(kept!.timelineStartMs).toBe(0);
    expect(kept!.words!.slice(2).map(word => word.startMs)).toEqual([0, 500, 1000, 1500]);
  });

  it('estimates untimed words across the caption and finds the one being said', () => {
    const estimated = estimateCaptionWords('a considerably longer', 3000);
    expect(estimated[0]!.startMs).toBe(0);
    expect(estimated.at(-1)!.endMs).toBe(3000);
    expect(activeCaptionWord(words, 1200)).toBe(2);
    expect(activeCaptionWord([{ text: 'late', startMs: 100, endMs: 200 }], 0)).toBe(-1);
    expect(captionWords(caption())).toBe(words);
  });

  it('assigns wrapped line parts to words, even one broken across lines', () => {
    expect(captionLineRuns(['go super', 'long'], [{ text: 'go', startMs: 0, endMs: 1 }, { text: 'superlong', startMs: 1, endMs: 2 }]))
      .toEqual([[{ text: 'go', word: 0, start: 0 }, { text: 'super', word: 1, start: 3 }], [{ text: 'long', word: 1, start: 0 }]]);
  });

  it('settles every animation at rest', () => {
    for (const animation of ['none', 'pop', 'fade', 'slideUp'] as const) {
      const rest = captionPose(animation, CAPTION_ANIMATION_MS);
      expect(rest.scale).toBeCloseTo(1); expect(rest.opacity).toBeCloseTo(1); expect(rest.offsetY).toBeCloseTo(0);
    }
  });

  it('leaves plain titles on the original single draw', () => {
    const { words: _words, ...plain } = caption({ text: 'Plain' });
    const { args } = compileFfmpegTimeline({ timeline: doc([plain]), assetPaths: new Map([['voice', 'a.mp4']]), titleFontPath: 'font.ttf', outputPath: 'out.mp4', width: 1080, height: 1920, frameRate: 30 });
    expect(args.join(' ').match(/drawtext=/g)).toHaveLength(1);
    expect(args.join(' ')).not.toContain('max_glyph_a');
  });
});

describe('measured word times', () => {
  const token = (text: string, from: number, to: number) => ({ text, offsets: { from, to } });
  const cue = { id: 'c1', text: "I'm pan-frying it.", startMs: 0, endMs: 2000 };
  it('joins whisper.cpp tokens into words', () => {
    const json = JSON.stringify({ transcription: [{ text: ` ${cue.text}`, tokens: [token('[_BEG_]', 0, 0), token(' I', 100, 200), token("'m", 200, 300), token(' pan', 400, 600), token('-', 600, 610), token('frying', 610, 900), token(' it', 1000, 1200), token('.', 1200, 1300), token('[_TT_100]', 2000, 2000)] }] });
    expect(attachWhisperWords([cue], json)[0]!.words).toEqual([{ text: "I'm", startMs: 100, endMs: 300 }, { text: 'pan-frying', startMs: 400, endMs: 900 }, { text: 'it.', startMs: 1000, endMs: 1300 }]);
  });
  it('keeps the cue without times when the output does not match or cannot be read', () => {
    expect(attachWhisperWords([cue], JSON.stringify({ transcription: [{ tokens: [token(' other', 0, 1)] }] }))).toEqual([cue]);
    expect(attachWhisperWords([cue], 'not json')).toEqual([cue]);
    expect(attachWhisperWords([cue], '{}')).toEqual([cue]);
  });
  it('captions only what each clip still says, at the clip speed', () => {
    const draft: TranscriptionDraft = { id: 'd', sourceAssetId: 'voice', engine: 'whisper.cpp', modelName: 'm', language: 'auto', createdAt: '', status: 'approved',
      cues: [{ id: 'c', text: caption().text, startMs: 0, endMs: 3000, words }] };
    const titles = applyTranscriptionCues(doc([], [clip('fast', 0, 0, 1450, { speed: 2 }), clip('later', 725, 1450, 3000)]), draft).titles!;
    expect(titles.map(title => title.text)).toEqual(['Stop right there,', 'you need this.']);
    expect(titles[0]!.words!.map(word => word.startMs)).toEqual([0, 250, 500]);
  });
});

describe('captionProjectEdit', () => {
  it('saves a captioned child and leaves the original alone', async () => {
    const root = await mkdtemp(join(tmpdir(), 'caption-edit-'));
    try {
      const store = new ProjectStore(root);
      const project = await store.create({ name: 'Talk' });
      const assets = new AssetLibraryStore(root, store);
      const sourcePath = join(root, 'voice-source.mp4');
      await writeFile(sourcePath, 'fixture');
      const voice = await assets.import({ projectId: project.id, sourcePath, displayName: 'voice.mp4', kind: 'video', mimeType: 'video/mp4' });
      await assets.updateMetadata({ projectId: project.id, assetId: voice.id, durationMs: 10_000, width: 1080, height: 1920 });
      await store.saveTimeline(project.id, doc([], [{ ...clip('c', 0, 1000, 6000), assetId: voice.id }]));
      const transcribeWords = vi.fn(async () => ({ success: true as const, modelName: 'small', cues: [{ id: 'c1', text: caption().text, startMs: 1000, endMs: 4000, words: words.map(word => ({ ...word, startMs: word.startMs + 1000, endMs: word.endMs + 1000 })) }] }));
      const server = new OpenVideoMcpServer();
      server.setServices(store);
      server.setTranscriptionService({ transcribeWords } as unknown as TranscriptionService);
      server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
      const result = await server.captionProjectEdit({ projectId: project.id });
      expect(result).toMatchObject({ success: true, parentProjectId: project.id, captionCount: 2, measuredWordTimes: true });
      expect(transcribeWords).toHaveBeenCalledWith(expect.objectContaining({ assetId: voice.id, startMs: 1000, endMs: 6000 }));
      const child = await store.open((result as { projectId: string }).projectId);
      expect(child!.timeline.titles![0]).toMatchObject({ text: 'Stop right there,', sizePx: 81, style: { highlightColor: '#ffe14a', animation: 'pop' } });
      expect((await store.open(project.id))!.timeline.titles ?? []).toEqual([]);
      expect(await server.captionProjectEdit({ projectId: project.id, assetIds: ['other'] })).toMatchObject({ success: false });
    } finally { await rm(root, { recursive: true, force: true }); }
  }, 30_000);
});
