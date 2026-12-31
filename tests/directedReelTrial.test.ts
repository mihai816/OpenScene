import { copyFile, mkdir, readFile, readdir, stat, writeFile, rmdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { readSoundEnergy, VOICE_BAND } from '../src/main/audioAnalysis';
import { claudeFootageModel } from '../src/main/claudeFootageModel';
import { renderEditedFrames } from '../src/main/editedFrameRenderer';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { ffprobePathFor, measureExportedFile } from '../src/main/exportMeasurement';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import type { FootageModel } from '../src/main/footageIndex';
import { invokeLocalChat } from '../src/main/localCliChat';
import { readFlicker, readMotionFrames, readSharpness } from '../src/main/motionProfile';
import { ProjectStore } from '../src/main/projectStore';
import { MusicFolder } from '../src/features/music/main/musicFolder';
import { createHearing } from '../src/features/reels/main/clipHearing';
import { loadHearing } from '../src/features/reels/main/clipHearingWorker';
import { TemplateReelService } from '../src/features/reels/main/templateReelService';
import type { ReelApproachId } from '../src/features/reels/shared/reelApproaches';
import { REEL_DIRECTED } from '../src/features/reels/shared/reelTemplateTypes';
import { captureSourceFrame } from '../src/main/freezeFrame';
import { extractCloseLook, extractContactSheet, extractVideoFrames, tileFrames } from '../src/main/videoFrameAnalysis';
import { CLAUDE_CODE_CHAT_MODEL_ID } from '../src/shared/agentChat';

/**
 * Directed reels as the app makes them, with real footage and a real model, without the app window.
 *
 *   OPENSCENE_DIRECT=E:/trial/sets.json npx vitest run tests/directedReelTrial.test.ts
 *
 * The file is { out, model?, reels: [{ id, set, files: [paths or folders], song?, wish?, seconds?, approach?, shape?, versions? }] }.
 * With `musicFolder`, a reel with `anySong` in a project without songs takes one from that folder.
 * Reels with the same `set` share one project, so its clips are imported and watched once. OPENSCENE_DIRECT_ONLY: ids,
 * separated by commas. OPENSCENE_DIRECT_PLAN=1 plans without exporting.
 */
type Wanted = { readonly id: string; readonly set: string; readonly files: readonly string[]; readonly song?: string; readonly anySong?: boolean; readonly wish?: string; readonly seconds?: number; readonly approach?: ReelApproachId; readonly shape?: 'wide' | 'tall'; readonly versions?: number };
const file = process.env.OPENSCENE_DIRECT, only = process.env.OPENSCENE_DIRECT_ONLY?.split(','), VIDEO = /\.(mp4|mov)$/iu, run = promisify(execFile);

describe.skipIf(!file)('directed reels', () => {
  it('makes every reel in the list', async () => {
    const { out, model: modelName = 'opus', musicFolder, reels } = JSON.parse(await readFile(file!, 'utf8')) as { readonly out: string; readonly model?: string; readonly musicFolder?: string; readonly reels: readonly Wanted[] };
    const found = await discoverFfmpeg();
    if (found.kind === 'unavailable') throw new Error(found.reason);
    const ffmpegPath = found.executablePath, root = join(out, 'store'), projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects), openAsset = (id: string, assetId: string) => assets.openPlaybackSource(id, assetId);
    const model = claudeFootageModel(`${CLAUDE_CODE_CHAT_MODEL_ID}/${modelName}`, () => true, async (...request) => { const started = Date.now(); try { return await invokeLocalChat(...request); } catch (error) { console.log(`DIRECT refused: ${(error as Error).message}`); throw error; } finally { console.log(`DIRECT asked for ${Math.round((Date.now() - started) / 1000)} s`); } }) as FootageModel;
    const songs = new MusicFolder({ directory: root, ffmpegPath: async () => ffmpegPath }), net = await loadHearing(join(import.meta.dirname, '../resources/sound-model/yamnet.onnx')), hearing = createHearing(() => ({ hear: net, close: () => undefined }));
    if (musicFolder) { await mkdir(root, { recursive: true }); await songs.choose(musicFolder); await songs.refresh(); }
    const service = new TemplateReelService({
      hearClip: hearing.hear, ...(musicFolder ? { folderSongs: { list: () => songs.list(), fileFor: (id: string, signal: AbortSignal) => songs.fileFor(id, signal) } } : {}),
      directory: join(root, 'plans'), cacheDirectory: join(root, 'footage-index'), projects, openAsset, readFrames: readMotionFrames, readFlicker, readSharpness,
      readSound: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + durationMs, signal }))?.full ?? null,
      readVoice: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + durationMs, signal, band: VOICE_BAND }))?.full ?? null,
      readFrameRate: async (path, filePath) => (await measureExportedFile({ ffmpegPath: path, filePath }))?.frameRate ?? null,
      extractFrames: extractVideoFrames, extractSheet: extractContactSheet, ffmpegPath: async () => ffmpegPath,
      direct: { tile: tileFrames, closeLook: extractCloseLook, still: captureSourceFrame, drawEdit: async (project, timestampsMs, signal) => { const drawn = await renderEditedFrames({ project, projectDirectory: await projects.resolveDirectory(project.id), timestampsMs, signal }); return drawn.success ? drawn.frames : null; } }
    });
    // One file for each set, so several runs can work side by side.
    const setFile = (set: string): string => join(out, 'projects', `${set}.json`), sets: Record<string, string> = {};
    await mkdir(join(out, 'projects'), { recursive: true });
    await mkdir(join(out, 'reels'), { recursive: true });
    const exports = new ExportIpcService({ projects, assets, jobs: new ExportJobStore(), exportsRoot: join(root, 'exports'), openPath: async () => '' });
    const failed: string[] = [];
    for (const wanted of reels.filter(item => !only || only.includes(item.id))) try {
      const add = async (projectId: string, given: string): Promise<string> => {
        const path = resolve(given);
        const kind = VIDEO.test(path) ? 'video' as const : 'audio' as const, asset = await assets.import({ projectId, sourcePath: path, displayName: basename(path), kind, mimeType: kind === 'audio' ? 'audio/mpeg' : /\.mov$/iu.test(path) ? 'video/quicktime' : 'video/mp4' });
        const { stdout } = await run(ffprobePathFor(ffmpegPath), ['-v', 'error', '-show_entries', 'format=duration:stream=width,height:stream_side_data=rotation', '-select_streams', kind === 'video' ? 'v:0' : 'a:0', '-of', 'json', path]);
        const read = JSON.parse(stdout) as { readonly format: { readonly duration: string }; readonly streams: readonly { readonly width?: number; readonly height?: number; readonly side_data_list?: readonly { readonly rotation?: number }[] }[] }, [stream] = read.streams, turned = Math.abs(stream?.side_data_list?.find(item => item.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
        await assets.updateMetadata({ projectId, assetId: asset.id, durationMs: Math.floor(Number(read.format.duration) * 1000), ...(kind === 'video' ? { width: turned ? stream!.height! : stream!.width!, height: turned ? stream!.width! : stream!.height! } : {}) });
        return asset.id;
      };
      const known = await readFile(setFile(wanted.set), 'utf8').then(content => (JSON.parse(content) as { readonly projectId: string }).projectId, () => null);
      if (known) sets[wanted.set] = known;
      else {
        const project = await projects.create({ name: wanted.set } as never);
        for (const path of wanted.files) {
          const paths = (await stat(path)).isDirectory() ? (await readdir(path)).filter(name => VIDEO.test(name)).sort().map(name => join(path, name)) : [path];
          for (const item of paths) await add(project.id, item);
        }
        sets[wanted.set] = project.id;
        await writeFile(setFile(wanted.set), JSON.stringify({ projectId: project.id }));
      }
      const projectId = sets[wanted.set]!, songName = wanted.song?.split(/[\\/]/u).at(-1);
      let project = (await projects.open(projectId))!;
      if (songName && !project.assets.some(asset => asset.displayName === songName)) { await add(projectId, wanted.song!); project = (await projects.open(projectId))!; }
      const started = Date.now(), job = service.start({ projectId, templateId: REEL_DIRECTED, ...(songName ? { musicAssetId: project.assets.find(asset => asset.displayName === songName)!.id } : wanted.anySong ? {} : { sound: 'none' as const }), ...(wanted.wish ? { wish: wanted.wish } : {}), ...(wanted.seconds ? { seconds: wanted.seconds } : {}), ...(wanted.approach ? { approach: wanted.approach } : {}), ...(wanted.shape ? { shape: wanted.shape } : {}), ...(wanted.versions ? { versions: wanted.versions } : {}) }, model);
      for (let now = service.get(job.id)!; ; now = service.get(job.id)!) {
        if (now.state !== 'running') { if (now.state !== 'done') throw new Error(now.error ?? now.state); break; }
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      const { results, tokens } = service.get(job.id)!;
      if (tokens) console.log(`DIRECT tokens ${wanted.id} ${JSON.stringify(tokens)}`);
      for (const [index, result] of results.entries()) {
        const name = `${wanted.id}${index ? `-v${index + 1}` : ''}`, plan = (await projects.open(result.projectId))!.editVersion?.reelPlanId;
        await copyFile(join(root, 'plans', `template-${plan}.json`), join(out, 'reels', `${name}.json`));
        console.log(`DIRECT ${name} in ${Math.round((Date.now() - started) / 1000)} s\n${result.summary}`);
        if (process.env.OPENSCENE_DIRECT_PLAN) continue;
        // An export of large files needs several gigabytes, so runs side by side take turns.
        const turn = join(out, 'exporting');
        while (!await mkdir(turn).then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 1_000));
        const made = await exports.startExportJob({ projectId: result.projectId });
        if (!made.ok) { await rmdir(turn); throw new Error(made.error.message); }
        while (!exports.isSettled(made.value.id)) await new Promise(resolve => setTimeout(resolve, 500));
        const done = await exports.getExportJob({ jobId: made.value.id });
        await rmdir(turn);
        if (!done.ok || done.value.state.kind !== 'completed') throw new Error(`The export did not finish: ${JSON.stringify(done).slice(0, 400)}`);
        await copyFile(join(root, 'exports', done.value.state.fileName), join(out, 'reels', `${name}.mp4`));
        console.log(`DIRECT exported ${name} after ${Math.round((Date.now() - started) / 1000)} s`);
      }
    } catch (error) { failed.push(`${wanted.id}: ${(error as Error).stack ?? String(error)}`); console.log(`DIRECT failed ${failed.at(-1)}`); }
    await exports.shutdown();
    expect(failed).toEqual([]);
  }, 10 * 60 * 60_000);
});
