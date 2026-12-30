import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { readSoundEnergy, VOICE_BAND } from '../src/main/audioAnalysis';
import { claudeFootageModel } from '../src/main/claudeFootageModel';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import type { FootageModel } from '../src/main/footageIndex';
import { invokeLocalChat } from '../src/main/localCliChat';
import { readFlicker, readMotionFrames, readSharpness } from '../src/main/motionProfile';
import { ProjectStore } from '../src/main/projectStore';
import { createReelArranger, describeMoments, type ArrangeInput } from '../src/features/reels/main/reelArranger';
import { TemplateReelService } from '../src/features/reels/main/templateReelService';
import { extractContactSheet, extractVideoFrames } from '../src/main/videoFrameAnalysis';
import { resolveWhisperCppRuntime, transcribeOpenedAsset } from '../src/main/whisperCppAdapter';
import { CLAUDE_CODE_CHAT_MODEL_ID } from '../src/shared/agentChat';
import type { Storyboard } from '../src/features/reels/shared/reelTemplates';

/**
 * Does an order that fits the song beat the order in which the day was filmed? Clean cut as the app makes it, with real
 * footage and a real model, without the app window. See docs/planning/2026-12-29-song-match-plan.md.
 *
 *   OPENSCENE_MATCH_OUT=E:/trial OPENSCENE_MATCH_SONGS=E:/trial/songs.json npx vitest run tests/songMatchTrial.test.ts
 *
 * OPENSCENE_MATCH_OUT/store holds a project with footage and songs, and OPENSCENE_MATCH_OUT/trial.json its id. The songs
 * file is a list of { id, word (in the song's name) }. OPENSCENE_MATCH_WHISPER: the folder with .local-runtimes in it, to
 * hear the words of a song as the app does. OPENSCENE_MATCH_WAYS: filmed, arranged or both, default both. Nothing is
 * exported unless OPENSCENE_MATCH_EXPORT is set. OPENSCENE_MATCH_MODEL: who looks and arranges, default
 * local-cli:claude-code/sonnet. OPENSCENE_MATCH_STEADY names models, separated by commas: each describes the same moments three
 * times and nothing else is done, to see whether the answers hold still.
 */
const env = process.env, out = env.OPENSCENE_MATCH_OUT, SECONDS = 30;
type Song = { readonly id: string; readonly word: string };
type Arrange = NonNullable<ConstructorParameters<typeof TemplateReelService>[0]['arrange']>;

describe.skipIf(!out || !env.OPENSCENE_MATCH_SONGS)('an order that fits the song', () => {
  it('plans each song as it was filmed, and arranged', async () => {
    const found = await discoverFfmpeg();
    if (found.kind === 'unavailable') throw new Error(found.reason);
    const ffmpegPath = found.executablePath, root = join(out!, 'store'), projectId = (JSON.parse(await readFile(join(out!, 'trial.json'), 'utf8')) as { projectId: string }).projectId;
    const songs = JSON.parse(await readFile(env.OPENSCENE_MATCH_SONGS!, 'utf8')) as readonly Song[], ways = (env.OPENSCENE_MATCH_WAYS ?? 'filmed,arranged').split(',') as ('filmed' | 'arranged')[];
    const projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects), openAsset = (id: string, assetId: string) => assets.openPlaybackSource(id, assetId);
    const modelFor = (id: string): FootageModel => claudeFootageModel(id, () => true, invokeLocalChat) as FootageModel, model = modelFor(env.OPENSCENE_MATCH_MODEL ?? `${CLAUDE_CODE_CHAT_MODEL_ID}/sonnet`), project = (await projects.open(projectId))!;
    const whisper = env.OPENSCENE_MATCH_WHISPER ? await resolveWhisperCppRuntime({ workingDirectory: env.OPENSCENE_MATCH_WHISPER }) : null;
    if (whisper && !whisper.runtime) throw new Error(whisper.status.reason);
    const arrange = createReelArranger(whisper?.runtime ? { wordsAllowed: () => true, words: async (id, song, signal) => {
      const source = (await openAsset(id, song.assetId))!, started = Date.now();
      try {
        const cues = await transcribeOpenedAsset({ source, sourceFileName: song.name, ffmpegPath, runtime: whisper.runtime!, language: 'auto', range: { startMs: 0, endMs: Math.min(song.songMs, 180_000) }, signal, onStage: () => undefined, onProgress: () => undefined });
        console.log(`MATCH heard ${song.name}: ${cues.length} lines in ${Math.round((Date.now() - started) / 1000)} s`);
        return cues.map(cue => ({ atMs: cue.startMs, text: cue.text }));
      } finally { await source.file.close().catch(() => undefined); }
    } } : {});
    const told: Arrange = async input => { const started = Date.now(), made = await arrange(input); console.log(`MATCH order ${input.song.name} in ${Math.round((Date.now() - started) / 1000)} s\n  ${made.notes.join('\n  ')}`); return made; };

    const service = (ordered?: Arrange): TemplateReelService => new TemplateReelService({
      directory: join(root, 'match-plans'), cacheDirectory: join(root, 'footage-index'), projects, openAsset, readFrames: readMotionFrames, readFlicker, readSharpness,
      readSound: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal }))?.full ?? null,
      readVoice: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal, band: VOICE_BAND }))?.full ?? null,
      extractFrames: extractVideoFrames, extractSheet: extractContactSheet, ffmpegPath: async () => ffmpegPath, ...(ordered ? { arrange: ordered } : {})
    });
    if (env.OPENSCENE_MATCH_STEADY) {
      let input: ArrangeInput | undefined;
      const music = project.assets.find(asset => asset.kind === 'audio' && asset.displayName.includes(songs[0]!.word))!, steady: Record<string, unknown> = {};
      const asked: Promise<void>[] = [];
      // Each time a folder of its own, so nothing is taken from what was kept.
      const each: Arrange = async given => {
        input = given;
        for (const by of env.OPENSCENE_MATCH_STEADY!.split(',')) asked.push(Promise.all([1, 2, 3].map(round => describeMoments({ ...given, model: modelFor(by), directory: join(out!, 'steady', `${by.replaceAll('/', '-')}-${round}`) }))).then(rounds => { steady[by] = rounds.map(seen => Object.fromEntries(seen)); }));
        await Promise.all(asked);
        return { arrangement: null, notes: [] };
      };
      await service(each).plan({ projectId, templateId: 'clean-cut', musicAssetId: music.id, framing: 'plain', seconds: SECONDS }, model, AbortSignal.timeout(1_200_000));
      expect(input).toBeDefined();
      await writeFile(join(out!, 'steady.json'), JSON.stringify(steady));
      return;
    }

    const plans: { readonly song: string; readonly way: 'filmed' | 'arranged'; readonly planId: string; readonly seconds: number }[] = [];
    for (const song of songs) for (const way of ways) {
      const music = project.assets.find(asset => asset.kind === 'audio' && asset.displayName.includes(song.word));
      if (!music) throw new Error(`No song with "${song.word}" in its name.`);
      const reels = service(way === 'arranged' ? told : undefined), made = await reels.plan({ projectId, templateId: 'clean-cut', musicAssetId: music.id, framing: 'plain', seconds: SECONDS }, model, AbortSignal.timeout(1_200_000));
      if (!made.success) throw new Error(`${song.id} ${way}: ${made.error}`);
      plans.push({ song: song.id, way, planId: made.planId, seconds: made.durationMs / 1000 });
      const story = (JSON.parse(await readFile(join(root, 'match-plans', `template-${made.planId}.json`), 'utf8')) as { story: Storyboard; music: { startMs?: number } });
      console.log(`MATCH plan ${song.id} ${way}: ${made.durationMs / 1000} s, song from ${(story.music.startMs ?? 0) / 1000}\n${story.story.shots.filter(shot => shot.place.kind !== 'backdrop').map(shot => `  ${(shot.startMs / 1000).toFixed(1).padStart(5)} ${((shot.endMs - shot.startMs) / 1000).toFixed(1)}s clip ${project.assets.filter(asset => asset.kind === 'video').findIndex(asset => asset.id === shot.assetId) + 1} at ${(shot.sourceStartMs / 1000).toFixed(1)} ${shot.reason}`).join('\n')}\n  ${story.story.warnings.join('\n  ')}`);
    }
    await writeFile(join(out!, 'plans.json'), JSON.stringify(plans, null, 1));
    expect(plans).toHaveLength(songs.length * ways.length);
    if (!env.OPENSCENE_MATCH_EXPORT) return;

    const jobs = new ExportIpcService({ projects, assets, jobs: new ExportJobStore(), exportsRoot: join(root, 'exports'), openPath: async () => '' });
    await mkdir(join(out!, 'reels'), { recursive: true });
    for (const plan of plans) {
      const saved = await service().create({ projectId, planId: plan.planId }, AbortSignal.timeout(1_200_000)) as { success: boolean; error?: string; projectId?: string };
      console.log('MATCH saved', plan.song, plan.way, JSON.stringify(saved).slice(0, 300));
      const job = await jobs.startExportJob({ projectId: saved.projectId! });
      if (!job.ok) throw new Error(job.error.message);
      while (!jobs.isSettled(job.value.id)) await new Promise(resolve => setTimeout(resolve, 1_000));
      const done = await jobs.getExportJob({ jobId: job.value.id });
      if (!done.ok || done.value.state.kind !== 'completed') throw new Error(`The export did not finish: ${JSON.stringify(done).slice(0, 300)}`);
      await copyFile(join(root, 'exports', done.value.state.fileName), join(out!, 'reels', `${plan.song}-${plan.way}.mp4`));
      console.log(`MATCH exported ${plan.song} ${plan.way}`);
    }
    await jobs.shutdown();
  }, 3 * 60 * 60_000);
});
