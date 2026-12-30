import { mkdir, mkdtemp, open, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AIMessage } from '@langchain/core/messages';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import type { FootageModel } from '../src/main/footageIndex';
import { ProjectLocationRegistry } from '../src/main/projectLocations';
import { ProjectStore } from '../src/main/projectStore';
import { lengthNote, numbered, parseGlance, TemplateReelService, thought } from '../src/features/reels/main/templateReelService';
import type { Storyboard } from '../src/features/reels/shared/reelTemplates';
import { timelineDurationMs } from '../src/shared/timelineLogic';
import type { LocalProjectSnapshot } from '../src/shared/timelineTypes';

let root: string, projects: ProjectStore, library: AssetLibraryStore, project: LocalProjectSnapshot, saved: string[];
const live = () => new AbortController().signal;
const ok = <T extends { readonly success: boolean }>(value: T): Extract<T, { success: true }> => { if (!value.success) throw new Error(JSON.stringify(value)); return value as Extract<T, { success: true }>; };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'openscene-template-'));
  projects = new ProjectStore(join(root, 'projects'));
  library = new AssetLibraryStore(join(root, 'projects'), projects);
  project = await projects.create({ name: 'Footage' });
  saved = [];
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function importVideos(count: number, durationMs = 12_000): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const path = join(root, `video-${index}.mp4`), file = await open(path, 'w');
    await file.write(Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x32, index])); await file.close();
    const asset = await library.import({ projectId: project.id, sourcePath: path, displayName: `video-${index}.mp4`, kind: 'video', mimeType: 'video/mp4' });
    await library.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs, width: 1920, height: 1080 });
    ids.push(asset.id);
  }
  project = (await projects.open(project.id))!;
  return ids;
}
/** A bright block that goes up and down once every two seconds. */
function lifting(seconds = 12): Uint8Array {
  const size = 48, count = seconds * 12, out = new Uint8Array(size * size * count).fill(60);
  for (let frame = 0; frame < count; frame += 1) {
    const top = Math.round(14 + 12 * Math.sin(frame / 24 * Math.PI * 2));
    for (let y = top; y < top + 10; y += 1) for (let x = 16; x < 32; x += 1) out[frame * size * size + y * size + x] = 220;
  }
  return out;
}
let looks = 0, reads = 0;
function service(more: Partial<ConstructorParameters<typeof TemplateReelService>[0]> = {}): TemplateReelService {
  looks = 0; reads = 0;
  return new TemplateReelService({ directory: join(root, 'plans'), cacheDirectory: join(root, 'cache'), projects, openAsset: (projectId, assetId) => library.openPlaybackSource(projectId, assetId),
    ffmpegPath: async () => 'ffmpeg', readFrames: async () => { reads += 1; return lifting(); }, readFlicker: async () => 0, readSound: async () => null, readSharpness: async () => ({ fromMs: 0, values: [1, 1] }), extractFrames: async input => input.timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'AA==' })),
    extractSheet: async input => { looks += 1; return { jpegBase64: 'AA==', timesMs: input.timestampsMs }; },
    onChildSaved: id => { saved.push(id); }, ...more });
}
/** Answers by what the request asks for. */
function seeing(count: number): FootageModel {
  return { identity: 'seer', handle: { invoke: async (_messages: unknown, options: { localOllamaJsonSchema: { required: string[]; properties?: { pictures?: { maxItems: number } } } }) => {
    const wants = options.localOllamaJsonSchema.required, places = options.localOllamaJsonSchema.properties?.pictures?.maxItems ?? 0, words = { hooks: ['Dare you: Look at this', 'Who is this', 'Not again'], labels: Array.from({ length: count }, (_, index) => `Stop ${index + 1}`), caption: 'Tell us', hashtags: ['#trip', '#fun', '#day'] };
    return new AIMessage(JSON.stringify(places ? { pictures: Array.from({ length: places }, (_, index) => ({ picture: index + 1, left: 10, right: 80 })) } : wants.includes('picture') ? { picture: 2 } : !wants.includes('clips') ? words
      : { clips: Array.from({ length: count }, (_, index) => ({ clip: index + 1, best: 2, also: 4, seen: 'Someone waves', interest: 8 })) }));
  } } } as unknown as FootageModel;
}

describe('a reel from a template', () => {
  it('ends a name that asks something with a question mark', () => {
    expect(['Why Did I Come', 'Who Added Weight', 'Are We Done', 'Did You See That', 'Is It Over?'].map(thought)).toEqual(['Why Did I Come?', 'Who Added Weight?', 'Are We Done?', 'Did You See That?', 'Is It Over?']);
    expect(['What A Set', 'Did It', 'Send Help', ''].map(thought)).toEqual(['What A Set', 'Did It', 'Send Help', '']);
  });
  it('works on the stretches that stay, reads only those, and puts the shots back at their place in the file', async () => {
    const ids = await importVideos(3, 40_000), leftOut = [{ startMs: 0, endMs: 10_000 }, { startMs: 22_000, endMs: 23_000 }, { startMs: 35_000, endMs: 40_000 }], stays = (from: number, to: number) => (from >= 10_000 && to <= 22_000) || (from >= 23_000 && to <= 35_000);
    await projects.saveLeftOut(project.id, new Map(ids.map(id => [id, leftOut])));
    const pictures: number[] = [], parts: unknown[] = [];
    const reels = service({ readFrames: async (_ffmpeg, _file, _signal, part) => { parts.push(part); return lifting(); }, extractFrames: async input => { pictures.push(...input.timestampsMs); return input.timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'AA==' })); },
      extractSheet: async input => { pictures.push(...input.timestampsMs); return { jpegBase64: 'AA==', timesMs: input.timestampsMs }; }, readSharpness: async (_ffmpeg, _file, timeMs) => { pictures.push(timeMs); return { fromMs: Math.max(0, timeMs - 500), values: [1, 1] }; } });
    for (const [templateId, model] of [['who-did-it-best', null], ['day-in-seconds', seeing(6)]] as const) {
      const plan = ok(await reels.plan({ projectId: project.id, templateId, assetIds: ids }, model, live())), { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard };
      expect(story.shots.length).toBeGreaterThan(2);
      expect(story.shots.filter(shot => !ids.includes(shot.assetId) || !stays(shot.sourceStartMs, shot.sourceEndMs))).toEqual([]);
      const made = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live()));
      const child = (await projects.open(made.projectId))!;
      expect(child.timeline.tracks.filter(track => track.kind === 'video').flatMap(track => track.clips).filter(clip => ids.includes(clip.assetId) && !stays(clip.sourceStartMs, clip.sourceEndMs))).toEqual([]);
    }
    expect(pictures.filter(timeMs => !stays(timeMs, timeMs))).toEqual([]);
    expect(parts).toContainEqual({ fromMs: 23_000, durationMs: 12_000 });
    await projects.saveLeftOut(project.id, new Map(ids.map(id => [id, [{ startMs: 1_000, endMs: 40_000 }]])));
    expect(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best' }, null, live())).toMatchObject({ success: false, error: expect.stringContaining('Remove people') });
  });
  it('asks only about the clip whose set is counted, so no words name someone else\'s weight', async () => {
    await importVideos(3);
    let asked = 0;
    const reels = service({ extractFrames: async input => { asked += 1; return input.timestampsMs.map(timeMs => ({ timeMs, jpegBase64: 'AA==' })); } });
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'count-the-reps' }, seeing(1), live()));
    const { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard };
    expect(asked).toBe(1);
    expect(new Set(story.shots.map(shot => shot.assetId)).size).toBe(1);
    expect(story.warnings.join(' ')).toMatch(/shows one set\. The clearest one is in video-\d\.mp4/u);
  });
  it('leaves out a clip\'s own sound when it is only a steady wall under the beat', async () => {
    const ids = await importVideos(3), steady = Array.from({ length: 1_000 }, (_, index) => 0.02 + 0.005 * Math.sin(index)), laugh = steady.map((value, index) => index % 250 < 40 ? value * 60 : value);
    const heard = async (energy: readonly number[], sound?: 'none'): Promise<{ readonly loudest: number; readonly told: boolean }> => {
      const made = service({ cacheDirectory: join(root, `cache-${energy === laugh}-${sound}`), readSound: async () => energy }), plan = ok(await made.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids, ...(sound ? { sound } : {}) }, null, live()));
      const { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard };
      return { loudest: Math.max(...story.shots.map(shot => shot.heard)), told: story.warnings.some(text => text.includes('steady noise')) };
    };
    expect(await heard(steady)).toEqual({ loudest: 0, told: true });
    expect(await heard(laugh)).toMatchObject({ told: false });
    expect((await heard(laugh)).loudest).toBeGreaterThan(0);
    // Without music the clips are all there is to hear.
    expect((await heard(steady, 'none')).loudest).toBeGreaterThan(0);
  });
  it('asks for the face that says most, finds where it is and names people by what they think', async () => {
    const ids = await importVideos(3), asked: string[] = [], fractions: number[] = [], measured: unknown[] = [];
    const model = { identity: 'faces', handle: { invoke: async (messages: readonly { readonly content: unknown }[], options: { localOllamaJsonSchema: { required: string[] } }) => {
      const wants = options.localOllamaJsonSchema.required, system = String(messages[0]!.content);
      asked.push(wants[0]!);
      if (wants.includes('sheets')) {
        expect(system).toContain('whole head');
        return new AIMessage(JSON.stringify({ question: 'Which curl face are you?', sheets: ids.map((_, index) => ({ sheet: index + 1, picture: 3, face: 'laughing', lively: 5 + index, next: 0, nextName: '', tag: 'the one who always adds one more', name: `Thought ${index + 1}` })) }));
      }
      if (wants.includes('heads')) return new AIMessage(JSON.stringify({ heads: ids.map((_, index) => ({ picture: index + 1, left: 40, right: 60, top: 10, bottom: 40 })) }));
      return new AIMessage(JSON.stringify({ clips: ids.map((_, index) => ({ clip: index + 1, person: String.fromCharCode(65 + index), activity: 'curl', peak: 'B', clear: 8, style: 'First Look' })), hooks: ['Who is this'], labels: [], caption: 'Tell us', hashtags: ['#gym'] }));
    } } } as unknown as FootageModel;
    const reels = service({ readSharpness: async (_ffmpeg, _file, timeMs, _signal, point) => { measured.push(point); return { fromMs: Math.max(0, timeMs - 2_500), values: [1, 1, 1] }; } });
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'which-one-are-you' }, model, live(), (_stage, percent) => { if (percent !== undefined) fractions.push(percent); }));
    const { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard }, words = story.texts.map(text => text.text.replace(/\n/gu, ' '));
    expect(asked).toEqual(['clips', 'sheets', 'heads']);
    // Focus is measured where the head is, not on the wall behind it.
    expect(measured).toEqual(ids.map(() => ({ x: 0.5, y: 0.25 })));
    expect(words).toContain('WHICH CURL FACE ARE YOU?');
    for (const name of ['THOUGHT 1', 'THOUGHT 2', 'THOUGHT 3']) expect(words).toContain(name);
    expect(words.join(' ')).not.toContain('FIRST LOOK');
    expect([...fractions].sort((left, right) => left - right)).toEqual(fractions);
  });
  it('asks in the post text for the numbers that are really in the reel', () => {
    const texts = ['1', '2', '3', '4'].map(text => ({ role: 'number', text })) as unknown as Storyboard['texts'];
    expect(numbered('Comment 1 to 5 and tag a friend.', { texts })).toBe('Comment 1 to 4 and tag a friend.');
    expect(numbered('Your number, 1–6?', { texts })).toBe('Your number, 1–4?');
    expect(numbered('Beat 15 with 20 kg.', { texts })).toBe('Beat 15 with 20 kg.');
    expect(numbered('Comment 1 to 5.', { texts: [] })).toBe('Comment 1 to 5.');
  });
  it('never shows a name about somebody\'s body', async () => {
    const ids = await importVideos(3), model = { identity: 'rude', handle: { invoke: async (_messages: unknown, options: { localOllamaJsonSchema: { required: string[] } }) => {
      const wants = options.localOllamaJsonSchema.required;
      if (wants.includes('sheets')) return new AIMessage(JSON.stringify({ question: 'Which face are you?', sheets: ids.map((_, index) => ({ sheet: index + 1, picture: 3, face: 'smiling', lively: 5, next: 0, nextName: '', tag: 'looks skinny', name: index ? `Thought ${index}` : 'Smiling Underweight' })) }));
      if (wants.includes('heads')) return new AIMessage(JSON.stringify({ heads: ids.map((_, index) => ({ picture: index + 1, left: 40, right: 60, top: 10, bottom: 40 })) }));
      return new AIMessage(JSON.stringify({ clips: ids.map((_, index) => ({ clip: index + 1, person: String.fromCharCode(65 + index), activity: 'row', peak: 'B', clear: 8, style: 'Calm' })), hooks: ['Look at this fat lift', 'Who is this'], labels: [], caption: 'So ugly', hashtags: ['#gym'] }));
    } } } as unknown as FootageModel;
    const plan = ok(await service().plan({ projectId: project.id, templateId: 'which-one-are-you' }, model, live())), file = await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8');
    expect(file).toContain('THOUGHT 1');
    expect(file).not.toMatch(/underweight|skinny|fat lift|ugly/iu);
  });
  it('plans without saving, then saves one version named after the template', async () => {
    const ids = await importVideos(3), reels = service();
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids }, null, live()));
    expect((await projects.list()).filter(item => item.editVersion)).toHaveLength(0);
    const made = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live()));
    const again = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live()));
    const versions = (await projects.list()).filter(item => item.editVersion);
    expect(versions.map(item => item.name)).toEqual(['Who did it best?']);
    expect(JSON.stringify(again)).toContain(versions[0]!.id);
    expect(JSON.stringify(made)).toContain(versions[0]!.id);
    const child = (await projects.open(versions[0]!.id))!;
    expect(timelineDurationMs(child.timeline)).toBeGreaterThan(5_000);
    expect(timelineDurationMs((await projects.open(project.id))!.timeline)).toBe(timelineDurationMs(project.timeline));
    const second = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids, hook: 'Vote now' }, null, live()));
    ok(await reels.create({ projectId: project.id, planId: second.planId }, live()));
    expect((await projects.list()).filter(item => item.editVersion).map(item => item.name).sort()).toEqual(['Who did it best?', 'Who did it best? 2']);
    // Movement is measured once per clip, however often the reel is made.
    expect(reads).toBe(3);
  });

  it('chooses moments with one look and does not look again for other words', async () => {
    await importVideos(5);
    const reels = service(), input = { projectId: project.id, templateId: 'day-in-seconds' };
    const first = ok(await reels.plan(input, seeing(5), live())), used = looks;
    expect(used).toBe(5);
    expect(first.otherHooks).toEqual(['Look at this', 'Who is this?', 'Not again']);
    expect(ok(await reels.plan({ ...input, hook: 'Our day' }, seeing(5), live())).summary).toContain('Our day');
    expect(looks).toBe(used);
  });

  it('does not keep what a failed answer left out, so the next try asks again', async () => {
    await importVideos(4);
    let broken = true, wrote = 0;
    const good = seeing(4), model = { identity: 'seer', handle: { invoke: async (messages: unknown, options: { localOllamaJsonSchema: { required: string[] } }) => {
      if (options.localOllamaJsonSchema.required.includes('hooks')) { wrote += 1; if (broken) return new AIMessage('{"hooks": ["Look at'); }
      return (good.handle.invoke as unknown as (...request: unknown[]) => Promise<AIMessage>)(messages, options);
    } } } as unknown as FootageModel;
    const reels = service(), make = async () => ok(await reels.plan({ projectId: project.id, templateId: 'day-in-seconds' }, model, live()));
    expect('otherHooks' in await make()).toBe(false);
    broken = false;
    expect('otherHooks' in await make()).toBe(true);
    await make();
    expect(wrote).toBe(2);
  });
  it('keeps wide videos whole when the picture is asked for that way, and says so on the plan', async () => {
    await importVideos(5);
    const reels = service(), whole = ok(await reels.plan({ projectId: project.id, templateId: 'day-in-seconds', framing: 'soft' }, seeing(5), live()));
    const storyOf = async (planId: string) => (JSON.parse(await readFile(join(root, 'plans', `template-${planId}.json`), 'utf8')) as { readonly story: Storyboard }).story;
    const kept = await storyOf(whole.planId), pictures = kept.shots.filter(shot => shot.place.kind === 'tile');
    // Without the choice every shot of this format fills the screen.
    expect(pictures.length).toBeGreaterThan(2);
    expect(kept.shots.filter(shot => shot.place.kind === 'backdrop')).toHaveLength(pictures.length);
    expect(kept.shots).toHaveLength(pictures.length * 2);
    expect(whole.summary).toContain('Note: Wide videos stay whole across the middle, over a soft copy of themselves.');
    // The saved reel has a picture track and a track for the soft copy.
    const saved = ok(await reels.create({ projectId: project.id, planId: whole.planId }, live()));
    expect((await projects.open(saved.projectId))!.timeline.tracks.filter(track => track.kind === 'video')).toHaveLength(2);
  });
  it('makes a clean cut without words, whole, and without a built-in beat when no song was chosen', async () => {
    await importVideos(5);
    // The clips are named back to front. The day is still told in the order of the project.
    const reels = service(), plan = ok(await reels.plan({ projectId: project.id, templateId: 'clean-cut', hook: 'NOT SHOWN', ending: 'NOR THIS', assetIds: project.assets.map(asset => asset.id).reverse() }, seeing(5), live()));
    const { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard };
    expect(story.texts).toEqual([]);
    const shown = [...new Set(story.shots.filter(shot => shot.place.kind === 'tile').sort((left, right) => left.startMs - right.startMs).slice(1).map(shot => shot.assetId))], places = shown.map(id => project.assets.findIndex(asset => asset.id === id));
    expect(places).toEqual([...places].sort((left, right) => left - right));
    expect(places.at(-1)).toBe(4);
    // The format keeps wide videos whole by itself, and nobody is offered opening words.
    expect(story.shots.some(shot => shot.place.kind === 'tile')).toBe(true);
    expect(story.shots.every(shot => shot.place.kind !== 'full')).toBe(true);
    expect(plan.otherHooks ?? []).toEqual([]);
    expect(plan.summary).toContain('"Clean cut" has no beat of its own.');
    const saved = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live())), made = (await projects.open(saved.projectId))!;
    expect(made.timeline.titles ?? []).toEqual([]);
    expect(made.timeline.tracks.filter(track => track.kind === 'audio').flatMap(track => track.clips)).toEqual([]);
  });
  it('asks for the light moments of a clean cut, and brings up a voice that stands out of a clip', async () => {
    await importVideos(4);
    let asked = '', voices = 0;
    // A wall of noise with one shout, three seconds in.
    const voice = Array.from({ length: 4_000 }, (_, index) => index >= 300 && index < 320 ? 1e-2 : 1e-4 * (1 + index % 2));
    const reels = service({ readVoice: async () => { voices += 1; return voice; }, readSound: async () => voice.map(() => 1e-4) });
    const model = seeing(4), invoke = model.handle.invoke.bind(model.handle);
    model.handle.invoke = (async (messages, options) => { const first = String(messages[0]!.content); if (first.includes('moments worth watching')) asked = first; return invoke(messages, options); }) satisfies typeof invoke;
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'clean-cut' }, model, live()));
    expect(asked).toContain('light is the picture in which someone laughs');
    expect(voices).toBe(4);
    const { story } = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard };
    expect(story.fadeMs).toBeGreaterThan(0);
    // Measured once: the second plan reads it from what was kept.
    ok(await reels.plan({ projectId: project.id, templateId: 'clean-cut', seconds: 15 }, model, live()));
    expect(voices).toBe(4);
  });
  it('leaves out a video that cannot be read or is too short, and names it', async () => {
    await importVideos(5);
    await library.updateMetadata({ projectId: project.id, assetId: project.assets[3]!.id, durationMs: 400, width: 1920, height: 1080 });
    const bad = (await library.openPlaybackSource(project.id, project.assets[1]!.id))!; await bad.file.close();
    const reels = service({ extractSheet: async input => { if (input.filePath === bad.filePath) throw new Error('moov atom not found'); return { jpegBase64: 'AA==', timesMs: input.timestampsMs }; } });
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'day-in-seconds' }, seeing(3), live()));
    expect(plan.summary).toMatch(/too short: video-3\.mp4/u);
    expect(plan.summary).toMatch(/could be read: video-1\.mp4/u);
    expect(plan.summary).toMatch(/Clips: (?:video-[024]\.mp4(?:, )?){3}\./u);
    const none = service({ extractSheet: async () => { throw new Error('broken'); } });
    expect(await none.plan({ projectId: project.id, templateId: 'day-in-seconds', assetIds: [project.assets[1]!.id] }, seeing(1), live())).toMatchObject({ success: false, error: expect.stringMatching(/could be read/u) });
    expect(await none.plan({ projectId: project.id, templateId: 'day-in-seconds', assetIds: [project.assets[3]!.id] }, seeing(1), live())).toMatchObject({ success: false, error: expect.stringMatching(/too short/u) });
  });
  it('still saves a reel when the timeline was edited while it was being made', async () => {
    const ids = await importVideos(3), reels = service(), plan = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids }, null, live()));
    const now = (await projects.open(project.id))!;
    expect(now.timeline.tracks.length).toBeGreaterThan(0);
    await projects.saveTimeline(project.id, { ...now.timeline, tracks: now.timeline.tracks.map(track => ({ ...track, name: 'Mine' })) });
    expect(ok(await reels.create({ projectId: project.id, planId: plan.planId }, live())).name).toBe('Who did it best?');
  });
  describe('a first draft', () => {
    const drafting = (count: number, choice: object, requests: string[] = []): FootageModel => {
      const base = seeing(Math.min(count, 14));
      return { identity: 'drafter', handle: { invoke: async (messages: readonly { readonly content: unknown }[], options: { localOllamaJsonSchema: { required: string[]; properties: { clips?: { maxItems?: number; items?: { required?: string[] } } } } }) => {
        const { required, properties } = options.localOllamaJsonSchema, items = properties.clips?.items?.required ?? [];
        if (items.includes('exercise')) { requests.push('notes'); return new AIMessage(JSON.stringify({ clips: Array.from({ length: properties.clips!.maxItems! }, (_, index) => ({ clip: index + 1, seen: `Scene ${index + 1}`, people: 1, faces: true, exercise: false, interest: 5 })) })); }
        if (required.includes('template')) { requests.push(String(messages[1]!.content)); return new AIMessage(JSON.stringify(choice)); }
        requests.push('looks');
        return new AIMessage(JSON.stringify(required.includes('clips') ? { clips: Array.from({ length: properties.clips!.maxItems! }, (_, index) => ({ clip: index + 1, best: 2, also: 4, seen: 'Someone waves', thing: `Thing ${index}`, interest: 8 })) } : JSON.parse(String((await (base.handle.invoke as unknown as (...request: unknown[]) => Promise<AIMessage>)(messages, options)).content))));
      } } } as unknown as FootageModel;
    };
    const shotsOf = async (planId: string) => (JSON.parse(await readFile(join(root, 'plans', `template-${planId}.json`), 'utf8')) as { readonly story: Storyboard }).story;

    it('looks at every video, follows the wish and uses the chosen clips in the chosen order', async () => {
      const ids = await importVideos(12), requests: string[] = [], reels = service();
      const model = drafting(12, { template: 'day-in-seconds', second: 'pick-one', clips: [12, 3, 3, 7, 5], why: 'It is a mix of moments.', sound: 'tension', unmet: 'There is no voice-over.' }, requests);
      const plan = ok(await reels.plan({ projectId: project.id, templateId: 'auto', wish: 'End with the swim' }, model, live()));
      expect(requests.filter(item => item === 'notes')).toHaveLength(2);
      expect(requests.find(item => item.includes('The wish: End with the swim'))).toContain('12. Scene 2');
      const story = await shotsOf(plan.planId), used = new Set(story.shots.map(shot => shot.assetId));
      expect([...used].every(id => [11, 2, 6, 4].map(index => ids[index]).includes(id))).toBe(true);
      expect(story).toMatchObject({ template: 'day-in-seconds', sound: 'tension' });
      expect(plan.summary).toContain('Why this one: It is a mix of moments.');
      expect(plan.summary).toContain('Not in this draft: There is no voice-over.');
      // Other opening words are the same draft, and nothing is looked at again.
      requests.length = 0;
      const again = ok(await reels.plan({ projectId: project.id, templateId: 'auto', wish: 'End with the swim', hook: 'Best day ever' }, model, live()));
      expect(requests).toEqual([]);
      expect((await shotsOf(again.planId)).texts.some(text => text.text.replace(/\n/gu, ' ').toUpperCase() === 'BEST DAY EVER')).toBe(true);
    });
    it('makes something else when its first idea does not fit the footage', async () => {
      await importVideos(5);
      const reels = service({ readFrames: async () => new Uint8Array(48 * 48 * 120).fill(60) });
      const plan = ok(await reels.plan({ projectId: project.id, templateId: 'auto' }, drafting(5, { template: 'who-did-it-best', second: 'rep-relay', clips: [1, 2, 3, 4], why: 'A contest.', sound: 'phonk', unmet: '' }), live()));
      expect((await shotsOf(plan.planId)).template).toBe('day-in-seconds');
      expect(plan.summary).not.toContain('A contest.');
    });
    it('tries its second idea for the second version, and keeps what the user chose', async () => {
      const ids = await importVideos(8), reels = service();
      const model = drafting(8, { template: 'day-in-seconds', second: 'pick-one', clips: [1, 2, 3, 4, 5, 6], why: 'A mix.', sound: 'sunny', unmet: '' });
      const job = await finished(reels, { projectId: project.id, templateId: 'auto', versions: 3, assetIds: ids.slice(0, 6), ending: 'My ending', look: 'vivid' }, model);
      expect(job).toMatchObject({ state: 'done', making: { version: 3, of: 3 } });
      const stories = await storiesOf(job.results);
      expect(stories.map(story => story.template)).toEqual(['day-in-seconds', 'pick-one', 'day-in-seconds']);
      expect(stories.every(story => story.look === 'vivid' && story.texts.some(text => text.text === 'My ending'))).toBe(true);
      expect(stories.flatMap(story => story.shots).every(shot => ids.slice(0, 6).includes(shot.assetId))).toBe(true);
      expect(stories[2]!.sound).not.toBe(stories[0]!.sound);
      expect(job.results.map(item => item.summary.includes('A mix.'))).toEqual([true, false, true]);
    });
    it('is as long as asked, and tries another idea when the first cannot fill it', async () => {
      await importVideos(8, 40_000);
      const requests: string[] = [], base = drafting(8, { template: 'count-the-reps', second: 'day-in-seconds', clips: [1, 2, 3, 4, 5, 6, 7, 8], why: 'One set.', sound: 'sunny', unmet: '' }, requests);
      // Asked for more moments of each clip, it names some.
      const model = { ...base, handle: { invoke: async (...request: Parameters<typeof base.handle.invoke>) => {
        const response = await base.handle.invoke(...request), value = JSON.parse(String(response.content)), { items } = (request[1] as unknown as { localOllamaJsonSchema: { properties: { clips?: { items?: { required?: string[] } } } } }).localOllamaJsonSchema.properties.clips ?? {};
        return items?.required?.includes('more') ? new AIMessage(JSON.stringify({ clips: value.clips.map((clip: object) => ({ ...clip, more: [6, 8, 10] })) })) : response;
      } } } as unknown as FootageModel;
      const plan = ok(await service().plan({ projectId: project.id, templateId: 'auto', seconds: 45 }, model, live())), story = await shotsOf(plan.planId);
      expect(story.template).toBe('day-in-seconds');
      expect(Math.abs(story.durationMs - 45_000)).toBeLessThan(4_500);
      expect(plan.summary).not.toContain('You asked for');
      const short = ok(await service().plan({ projectId: project.id, templateId: 'auto' }, model, live()));
      expect((await shotsOf(short.planId)).durationMs).toBeLessThan(20_000);
    }, 30_000);
    it('still makes a draft when the decision cannot be read, and says what it needs without a model', async () => {
      await importVideos(4);
      const plan = ok(await service().plan({ projectId: project.id, templateId: 'auto' }, drafting(4, { template: 'nonsense' }), live()));
      expect((await shotsOf(plan.planId)).template).toBe('day-in-seconds');
      expect(await service().plan({ projectId: project.id, templateId: 'auto' }, null, live())).toMatchObject({ success: false, error: expect.stringContaining('needs a model that can see your videos') });
      expect(await service().plan({ projectId: project.id, templateId: 'auto' }, 'Allow Claude first.', live())).toMatchObject({ success: false, error: 'Allow Claude first.' });
    });
    it('makes a feel-good reel in a warm voice: no bait to open, no order to comment, no hard beat', async () => {
      await importVideos(6);
      const asked: { system: string; said: string }[] = [], base = drafting(6, { template: 'pick-one', second: 'day-in-seconds', clips: [1, 2, 3, 4, 5, 6], why: 'Six things to choose from.', sound: 'phonk', unmet: '' });
      // The model writes a bait line first, as models like to do.
      const model = { identity: 'warm', handle: { invoke: async (messages: readonly { readonly content: unknown }[], options: { localOllamaJsonSchema: { required: string[] } }) => {
        asked.push({ system: String(messages[0]!.content), said: String(messages[1]!.content) });
        const answer = await (base.handle.invoke as unknown as (...request: unknown[]) => Promise<AIMessage>)(messages, options);
        return options.localOllamaJsonSchema.required.includes('hooks') ? new AIMessage(JSON.stringify({ ...JSON.parse(String(answer.content)), hooks: ['Nobody was ready for this', 'Six ways to spend a Sunday', 'Pick your Sunday'], caption: 'Tell us' })) : answer;
      } } } as unknown as FootageModel;
      const textsOf = (story: Storyboard): readonly string[] => story.texts.map(text => text.text.replace(/\n/gu, ' ').toUpperCase());

      const reels = service(), plan = ok(await reels.plan({ projectId: project.id, templateId: 'feel-good', wish: 'End with the swim' }, model, live())), story = await shotsOf(plan.planId);
      expect(story.template).toBe('pick-one');
      // The format is chosen and the words are written for what the user asked, in that voice.
      expect(asked.find(item => item.said.includes('The wish: '))!.said).toContain('The wish: End with the swim. Make it an uplifting, feel-good video');
      const writing = asked.find(item => item.system.includes('hooks: three openings'))!;
      expect(writing.said).toContain('End with the swim. Make it an uplifting');
      expect(writing.system).toContain('never tells anyone to comment, like or follow');
      expect(writing.system).not.toContain('invites comments');
      expect(textsOf(story)).toContain('SIX WAYS TO SPEND A SUNDAY');
      expect(textsOf(story).some(text => text.includes('NOBODY'))).toBe(false);
      expect(plan.otherHooks).toEqual(['Six ways to spend a Sunday', 'Pick your Sunday']);
      expect(textsOf(story)).toContain('SEND TO A FRIEND');
      expect(textsOf(story).some(text => text.includes('COMMENT'))).toBe(false);
      expect(story.sound).toBe('sunny');

      // What the user fills in is used as it is.
      const own = await shotsOf(ok(await reels.plan({ projectId: project.id, templateId: 'feel-good', wish: 'End with the swim', hook: 'Nobody was ready', ending: 'Comment below', sound: 'phonk' }, model, live())).planId);
      expect(textsOf(own)).toEqual(expect.arrayContaining(['NOBODY WAS READY', 'COMMENT BELOW']));
      expect(own.sound).toBe('phonk');

      // A first draft from the same footage is as it was.
      const draft = await shotsOf(ok(await service().plan({ projectId: project.id, templateId: 'auto', wish: 'End with the swim' }, model, live())).planId);
      expect(textsOf(draft)).toContain('COMMENT YOUR NUMBER');
      expect(draft.sound).toBe('phonk');
      expect(asked.filter(item => item.system.includes('hooks: three openings')).at(-1)!.system).toContain('invites comments');
    });
    it('makes a second feel-good version with the other light beat, never the hard one', async () => {
      await importVideos(6);
      const model = drafting(6, { template: 'day-in-seconds', second: 'day-in-seconds', clips: [1, 2, 3, 4, 5, 6], why: 'A day.', sound: 'phonk', unmet: '' });
      const job = await finished(service(), { projectId: project.id, templateId: 'feel-good', versions: 2 }, model);
      expect(job.state).toBe('done');
      expect((await storiesOf(job.results)).map(story => story.sound)).toEqual(['sunny', 'tension']);
    });
  });
  const finished = async (reels: TemplateReelService, input: Parameters<TemplateReelService['start']>[0], model: FootageModel | null) => {
    const { id } = reels.start(input, model);
    for (;;) { const job = reels.get(id)!; if (job.state !== 'running') return job; await new Promise(resolve => setTimeout(resolve, 10)); }
  };
  const storiesOf = async (results: readonly { readonly projectId: string }[]): Promise<readonly Storyboard[]> => Promise.all(results.map(async ({ projectId }) => {
    const { reelPlanId } = (await projects.open(projectId))!.editVersion!;
    return (JSON.parse(await readFile(join(root, 'plans', `template-${reelPlanId}.json`), 'utf8')) as { readonly story: Storyboard }).story;
  }));
  it('makes versions that differ only in what was left open, and looks at the clips once', async () => {
    const assetIds = await importVideos(3), reels = service(), input = { projectId: project.id, templateId: 'who-did-it-best', assetIds };
    const open = await finished(reels, { ...input, versions: 3 }, null), stories = await storiesOf(open.results);
    expect(open.results).toHaveLength(3);
    expect(open.note).toBeUndefined();
    expect(reads).toBe(3);
    expect(new Set(open.results.map(item => item.opening)).size).toBe(3);
    expect(new Set(stories.map(story => story.shots[0]!.assetId)).size).toBe(3);
    expect(new Set(stories.map(story => story.sound)).size).toBe(3);
    // The first one is what a single press makes.
    const [single] = await storiesOf((await finished(service(), input, null)).results);
    expect(single).toEqual(stories[0]);
    const fixed = await storiesOf((await finished(reels, { ...input, versions: 3, hook: 'Mine', sound: 'tension', look: 'vivid' }, null)).results);
    expect(fixed).toHaveLength(3);
    expect(fixed.every(story => story.sound === 'tension' && story.look === 'vivid' && story.texts.find(text => text.role === 'hook')!.text === 'Mine')).toBe(true);
  });
  it('says so when the settings leave nothing to vary, and keeps finished versions when it is stopped', async () => {
    const [clip] = await importVideos(1);
    const same = await finished(service(), { projectId: project.id, templateId: 'count-the-reps', assetIds: [clip!], hook: 'Mine', sound: 'phonk', versions: 3 }, null);
    expect(same).toMatchObject({ state: 'done', results: [{ opening: 'Mine' }], note: expect.stringContaining('leave too little open') });
    const reels = service({ onChildSaved: () => { setTimeout(() => { reels.cancel(id); }, 0); } }), { id } = reels.start({ projectId: project.id, templateId: 'count-the-reps', assetIds: [clip!], versions: 4 }, null);
    await expect.poll(() => reels.get(id)!.state, { timeout: 15_000 }).toBe('cancelled');
    expect(reels.get(id)!.results.length).toBeGreaterThan(0);
    expect(reels.get(id)!.results.length).toBeLessThan(4);
  });
  it('cuts to the tempo of an Instagram song and leaves the music to Instagram', async () => {
    const assetIds = await importVideos(3), asked: string[] = [], reels = service({ songTempo: async id => { asked.push(id); return { bpm: 100, firstBeatMs: 150 }; } });
    const plan = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds, instagramSongId: '42' }, null, live()));
    const saved = JSON.parse(await readFile(join(root, 'plans', `template-${plan.planId}.json`), 'utf8')) as { readonly story: Storyboard; readonly music: { readonly kind: string } };
    expect(asked).toEqual(['42']);
    expect(saved.music.kind).toBe('none');
    expect(saved.story.bpm).toBe(100);
    // Every cut falls on a beat of the song, which begins 150 ms in.
    for (const { startMs } of saved.story.shots) if (startMs > 0) expect(Math.min((startMs - 150) % 600, 600 - (startMs - 150) % 600) % 150).toBeLessThan(151);
    expect(new Set(saved.story.shots.map(shot => shot.startMs).filter(ms => ms > 0).map(ms => (ms - 150) % 600)).has(0)).toBe(true);
    const made = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live())), child = (await projects.open(made.projectId))!;
    expect(child.assets.some(asset => asset.kind === 'audio')).toBe(false);
    // A song that cannot be measured is no reason to stop.
    const unknown = service({ songTempo: async () => { throw new Error('offline'); } });
    expect(ok(await unknown.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds, instagramSongId: '42' }, null, live())).summary).toContain('could not be measured');
  });
  it('says at once that faces need a model, before measuring anything', async () => {
    const assetIds = await importVideos(3), reels = service();
    expect(await reels.plan({ projectId: project.id, templateId: 'which-one-are-you', assetIds }, null, live())).toMatchObject({ success: false, error: expect.stringContaining('needs a model that can see') });
    expect(await reels.plan({ projectId: project.id, templateId: 'which-one-are-you', assetIds }, 'Allow Claude first.', live())).toMatchObject({ success: false, error: 'Allow Claude first.' });
    expect(reads).toBe(0);
  });
  it('stops a reel that waits for another one at once', async () => {
    const assetIds = await importVideos(3);
    let release = (): void => undefined;
    const held = new Promise<void>(resolve => { release = resolve; }), reels = service({ readFrames: async () => { await held; return lifting(); } }), stop = new AbortController();
    const first = reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds }, null, live()), second = reels.plan({ projectId: project.id, templateId: 'rep-relay', assetIds }, null, stop.signal);
    stop.abort(new Error('Cancelled.'));
    await expect(second).rejects.toThrow('Cancelled.');
    release();
    ok(await first);
  });
  it('forgets notes and plans about projects that were deleted', async () => {
    const assetIds = await importVideos(3);
    const gone = '11111111-1111-4111-8111-111111111111', plan = (id: string) => join(root, 'plans', `template-${id}.json`);
    for (const id of [gone, project.id]) await mkdir(join(root, 'cache', id), { recursive: true });
    await mkdir(join(root, 'plans'), { recursive: true });
    await writeFile(plan(gone), JSON.stringify({ projectId: gone })); await writeFile(plan(project.id), JSON.stringify({ projectId: project.id }));
    ok(await service().plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds }, null, live()));
    expect(await readdir(join(root, 'cache'))).toEqual([project.id]);
    expect(await readdir(join(root, 'plans'))).toContain(`template-${project.id}.json`);
    expect(await readdir(join(root, 'plans'))).not.toContain(`template-${gone}.json`);
  });
  it('says what is missing instead of guessing', async () => {
    const reels = service();
    expect(await reels.plan({ projectId: project.id, templateId: 'rep-relay' }, null, live())).toMatchObject({ success: false, error: 'Import at least one video first.' });
    await importVideos(4);
    expect(await reels.plan({ projectId: project.id, templateId: 'day-in-seconds' }, null, live())).toMatchObject({ success: false, error: expect.stringContaining('needs a model that can see') });
    expect(await reels.plan({ projectId: project.id, templateId: 'nope' }, null, live())).toMatchObject({ success: false, error: expect.stringContaining('who-did-it-best') });
    expect(await reels.create({ projectId: project.id, planId: '../../etc' }, live())).toMatchObject({ success: false });
  });

  it('stops when cancelled and leaves no plan and no version', async () => {
    await importVideos(3);
    const abort = new AbortController(), reels = service({ readFrames: async () => { abort.abort(); return lifting(); } });
    await expect(reels.plan({ projectId: project.id, templateId: 'who-did-it-best' }, null, abort.signal)).rejects.toThrow();
    expect(await readdir(join(root, 'plans')).catch(() => [])).toEqual([]);
    expect((await projects.list()).filter(item => item.editVersion)).toHaveLength(0);
  });

  it('copies footage from a folder of the user, where other programs can change it', async () => {
    const parentDirectory = join(root, 'mine'); await mkdir(parentDirectory);
    projects = new ProjectStore(join(root, 'projects'), new ProjectLocationRegistry(join(root, 'locations.json')));
    library = new AssetLibraryStore(join(root, 'projects'), projects);
    project = await projects.createInFolder({ name: 'Own folder', parentDirectory });
    const ids = await importVideos(3), reels = service(), plan = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids }, null, live()));
    const made = ok(await reels.create({ projectId: project.id, planId: plan.planId }, live())), path = async (projectId: string): Promise<string> => { const opened = (await library.openPlaybackSource(projectId, ids[0]!))!; await opened.file.close(); return opened.filePath; };
    const [original, copy] = [await path(project.id), await path(made.projectId)], before = await readFile(copy);
    await writeFile(original, 'changed by another program');
    expect(await readFile(copy)).toEqual(before);
  });
  it('shares the footage with the original instead of copying it, and survives deleting either', async () => {
    const ids = await importVideos(3), id = ids[0]!, reels = service(), plan = ok(await reels.plan({ projectId: project.id, templateId: 'who-did-it-best', assetIds: ids }, null, live()));
    ok(await reels.create({ projectId: project.id, planId: plan.planId }, live()));
    const child = (await projects.list()).find(item => item.editVersion)!, path = async (projectId: string): Promise<string> => { const opened = (await library.openPlaybackSource(projectId, id))!; await opened.file.close(); return opened.filePath; };
    const [original, shared] = [await path(project.id), await path(child.id)];
    expect(original).not.toBe(shared);
    expect((await stat(shared, { bigint: true })).ino).toBe((await stat(original, { bigint: true })).ino);
    await rm(shared);
    expect((await readFile(original)).byteLength).toBeGreaterThan(0);
  });
});

it('says why a reel is not as long as asked', () => {
  expect(lengthNote(undefined, 6_000)).toEqual([]);
  expect(lengthNote(30, 28_000)).toEqual([]);
  expect(lengthNote(60, 41_000)[0]).toContain('You asked for 60 seconds. Without repeating anything, these clips are enough for 41');
  expect(lengthNote(10, 18_000)[0]).toContain('needs 18');
});
it('takes more moments of a clip once each and only from pictures that exist', () => {
  const found = parseGlance(JSON.stringify({ clips: [{ clip: 1, best: 2, also: 3, more: [1, 2, 4, 4, 9, 'x'], seen: 'A lift', interest: 7 }] }), [{ assetId: 'a', timesMs: [100, 200, 300, 400] }])!;
  expect(found.get('a')!.map(look => [look.timeMs, look.interest])).toEqual([[200, 7], [300, 5], [100, 4.5], [400, 4.5]]);
});
