import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { promisify } from 'node:util';
import type { BaseMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { registerAgentExtensions } from '../src/main/agentExtensions';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { createAgentChatModel } from '../src/main/agentChatModel';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { AGENT_CHAT_SPEND_TOOL_NAMES, agentChatMutatingToolNames, createAgentChatTools } from '../src/main/agentChatTools';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { readSoundEnergy, VOICE_BAND } from '../src/main/audioAnalysis';
import { claudeFootageModel } from '../src/main/claudeFootageModel';
import { ClipNotesService } from '../src/features/clip-notes/main/clipNotes';
import { customTitleFonts } from '../src/main/customTitleFonts';
import { ExportIpcService } from '../src/main/exportIpcService';
import { ExportJobStore } from '../src/main/exportJobStore';
import { measureExportedFile } from '../src/main/exportMeasurement';
import { discoverFfmpeg } from '../src/main/ffmpegDiscovery';
import { invokeLocalChat } from '../src/main/localCliChat';
import { readFlicker, readMotionFrames, readSharpness } from '../src/main/motionProfile';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from '../src/main/projectEditFamily';
import { ProjectStore } from '../src/main/projectStore';
import { createReelTools, REEL_CREATE_TOOL, reelNextStep } from '../src/features/reels/main/reelAgentTools';
import { TemplateReelService } from '../src/features/reels/main/templateReelService';
import { extractContactSheet, extractVideoFrames } from '../src/main/videoFrameAnalysis';
import { CHILD_EDIT_TOOL_NAMES } from '../src/shared/agentApprovalGroups';
import { LOCAL_CHAT_MODEL_IDS } from '../src/shared/agentChat';
import { trialLabel, trialReviewPage, type TrialReel } from './eval/reelTrialReview';

/**
 * Reels from real footage with a real model, on the agent, tools, saved projects and export the app uses, without its window.
 *
 *   OPENSCENE_TRIAL_FOOTAGE=E:/clips OPENSCENE_TRIAL_OUT=E:/trial OPENSCENE_TRIAL_MODELS=claude-code/sonnet,claude-code/opus \
 *     npx vitest run tests/reelRecipeTrial.test.ts --disable-console-intercept
 *
 * Every brief is asked of every model in a chat of its own. The newest saved version of each chat is exported to
 * OPENSCENE_TRIAL_OUT/reels, and what the agent did is written beside it. OPENSCENE_TRIAL_OUT/review.html shows them side by
 * side with room for notes. The project, the clip notes and what was measured stay in OPENSCENE_TRIAL_OUT/store, so a second
 * run starts where the first one stopped and makes only the reels that are missing.
 *
 * It sends pictures of the footage to the model that is named, as the app does once "Let Claude look at my footage" is on.
 * OPENSCENE_TRIAL_SET: recipe (default), framing, clean, clean2, long, styles, styles2 or sound. OPENSCENE_TRIAL_ONLY: comma-separated brief ids. OPENSCENE_TRIAL_NOTES_MODEL: who describes the clips, default the first model.
 * OPENSCENE_TRIAL_BRIEFS: a JSON file with [{ "id": "...", "text": "..." }] in place of the briefs below.
 */
const env = process.env, footage = env.OPENSCENE_TRIAL_FOOTAGE, out = env.OPENSCENE_TRIAL_OUT;
const models = (env.OPENSCENE_TRIAL_MODELS ?? '').split(',').map(name => name.trim()).filter(Boolean);
const run = promisify(execFile);
const RECIPE = 'Follow the reel recipe.';
type Brief = { readonly id: string; readonly text: string };
/** OPENSCENE_TRIAL_SET chooses one. `recipe` asks for five different feelings. `framing` asks for the whole wide picture in three ways. */
const BRIEF_SETS: Readonly<Record<string, readonly Brief[]>> = {
  recipe: [
    { id: 'open', text: `Make a feel-good reel from my videos. ${RECIPE}` },
    { id: 'together', text: `Make an uplifting reel about two friends who train together and have a good time doing it. ${RECIPE}` },
    { id: 'effort', text: `Make an inspiring reel about finishing a set when it gets heavy. ${RECIPE}` },
    { id: 'game', text: `Make a fun, positive reel that is a friendly game between the two of us. Keep it kind. ${RECIPE}` },
    { id: 'song', text: `Make a feel-good reel of about 20 seconds, cut to one of the songs I imported. ${RECIPE}` }
  ],
  framing: [
    { id: 'soft-open', text: `Make a feel-good reel from my videos. They are filmed wide: keep each one whole across the middle, with a blurred copy of it behind. ${RECIPE}` },
    { id: 'soft-effort', text: `Make an inspiring reel about finishing a set when it gets heavy. Show the whole horizontal picture in the centre over a blurred background. ${RECIPE}` },
    { id: 'stack-together', text: `Make an uplifting reel about two friends who train together and have a good time doing it. Stack three of my horizontal videos below each other. ${RECIPE}` },
    { id: 'stack-day', text: `Make a feel-good reel of our chest day. Use the layout with three horizontal clips stacked. ${RECIPE}` },
    { id: 'plain-day', text: `Make a feel-good reel of our chest day, about 20 seconds. Keep the videos in their original shape, nothing cut off and nothing behind them. ${RECIPE}` }
  ],
  // After the first review: no words on screen, the whole picture, the order it was filmed in, and a song of the user's.
  clean: [
    { id: 'clean-open', text: `Make a feel-good reel from my videos. ${RECIPE}` },
    { id: 'clean-stack-rock', text: `Make a clean reel of our chest day without any text. Stack three clips below each other and cut it to Back In Black. ${RECIPE}` },
    { id: 'clean-stack-manele', text: `Make a clean reel of our chest day without any text. Stack three clips below each other and cut it to Trage de fiare. ${RECIPE}` },
    { id: 'clean-plain-metal', text: `Make a clean, cinematic reel of our chest day without any text. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` },
    { id: 'clean-soft-botea', text: `Make a clean reel of our chest day without any text, the whole picture over a blurred background, cut to the Alex Botea song. ${RECIPE}` }
  ],
  // After the second review: the same requests once the clean cut pairs two sets, follows the song, keeps light moments, brings up a clip's own sound, evens out the light and fades out.
  clean2: [
    { id: 'clean2-open', text: `Make a feel-good reel from my videos. ${RECIPE}` },
    { id: 'clean2-stack-rock', text: `Make a clean reel of our chest day without any text. Stack three clips below each other and cut it to Back In Black. ${RECIPE}` },
    { id: 'clean2-wide-metal', text: `Make a clean, cinematic reel of our chest day without any text. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` },
    { id: 'clean2-soft-rock', text: `Make a clean reel of our chest day without any text, the whole picture over a blurred background, cut to Back In Black. ${RECIPE}` },
    { id: 'clean2-stack-metal', text: `Make a clean reel of our chest day without any text. Stack three clips below each other and cut it to Indestructible. ${RECIPE}` }
  ],
  // Longer than a reel usually is, to see which picture carries 45 to 90 seconds.
  long: [
    { id: 'long-stack-45', text: `Make a clean reel of our chest day without any text, 45 seconds long. Stack three clips below each other and cut it to Back In Black. ${RECIPE}` },
    { id: 'long-soft-45', text: `Make a clean reel of our chest day without any text, 45 seconds long, the whole picture over a blurred background, cut to Indestructible. ${RECIPE}` },
    { id: 'long-wide-60', text: `Make a clean, cinematic video of our chest day without any text, 60 seconds long. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'long-stack-75', text: `Make a clean reel of our chest day without any text, 75 seconds long. Stack three clips below each other and cut it to Indestructible. ${RECIPE}` },
    { id: 'long-wide-90', text: `Make a clean, cinematic video of our chest day without any text, 90 seconds long. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` }
  ],
  // The same clips cut in five ways, each asked for by the name of a filmmaker, to see how far a style changes a reel.
  styles: [
    { id: 'styles-nolan', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Christopher Nolan would cut it. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` },
    { id: 'styles-scorsese', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Martin Scorsese would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles-spielberg', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Steven Spielberg would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles-tarantino', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Quentin Tarantino would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles-kurosawa', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Akira Kurosawa would cut it. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` }
  ],
  // After the first five were rated: the same requests once every cut is on a beat of the song, the export keeps the footage's frame rate, nothing filmed at 25 pictures a second is slowed, and no style brings a dark or a black and white look.
  styles2: [
    { id: 'styles2-nolan', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Christopher Nolan would cut it. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` },
    { id: 'styles2-scorsese', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Martin Scorsese would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles2-spielberg', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Steven Spielberg would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles2-tarantino', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Quentin Tarantino would cut it. Keep the videos in their original shape with nothing behind them and cut it to Back In Black. ${RECIPE}` },
    { id: 'styles2-kurosawa', text: `Make a clean video of our chest day without any text, 45 seconds long, cut the way Akira Kurosawa would cut it. Keep the videos in their original shape with nothing behind them and cut it to Indestructible. ${RECIPE}` }
  ],
  // Two requests that were rated before, now with the clips heard under the song all the way.
  sound: [
    { id: 'sound-stack-rock', text: `Make a clean reel of our chest day without any text. Stack three clips below each other and cut it to Back In Black. Let me hear the clips under the song all the way: lower where nothing happens and louder at the peak moments. ${RECIPE}` },
    { id: 'sound-soft-rock', text: `Make a clean reel of our chest day without any text, the whole picture over a blurred background, cut to Back In Black. Let me hear the clips under the song all the way: lower where nothing happens and louder at the peak moments. ${RECIPE}` }
  ]
};
const BRIEFS = BRIEF_SETS[env.OPENSCENE_TRIAL_SET ?? 'recipe'] ?? [];
const VIDEO = new Set(['.mp4', '.mov', '.m4v']), AUDIO: Readonly<Record<string, string>> = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const RUN_LIMIT_MS = 40 * 60_000;
const chatModelId = (name: string): string => name.startsWith('claude-code') ? `${LOCAL_CHAT_MODEL_IDS['claude-code']}${name.slice('claude-code'.length)}` : name;
const short = (text: string, limit: number): string => text.length > limit ? `${text.slice(0, limit)} … (${text.length - limit} more letters)` : text;

type Reel = TrialReel;
type Step = Reel['steps'][number];

function plain(message: BaseMessage): Step {
  const content = message.content as unknown;
  const text = typeof content === 'string' ? content : Array.isArray(content)
    ? content.map(part => typeof part === 'string' ? part : (part as { type?: string; text?: string }).type === 'text' ? (part as { text: string }).text : '[picture]').join(' ') : '';
  const calls = (message as unknown as { tool_calls?: { name: string; args: unknown }[] }).tool_calls;
  const who = message._getType() === 'tool' ? `tool ${(message as unknown as { name?: string }).name ?? ''}`.trim() : message._getType();
  return { who, text: short(text, who === 'system' ? 600 : 5_000), ...(calls?.length ? { calls: calls.map(({ name, args }) => ({ name, args })) } : {}) };
}

describe.skipIf(!footage || !out || models.length === 0)('reels from real footage, by the recipe', () => {
  it('makes and exports one reel for every brief and model', async () => {
    const ffmpeg = await discoverFfmpeg();
    if (ffmpeg.kind === 'unavailable') throw new Error(ffmpeg.reason);
    const ffmpegPath = ffmpeg.executablePath, ffprobe = join(dirname(ffmpegPath), basename(ffmpegPath).replace('ffmpeg', 'ffprobe'));
    const root = join(out!, 'store'), reelsDirectory = join(out!, 'reels'), statePath = join(out!, 'trial.json');
    await mkdir(reelsDirectory, { recursive: true });
    const projects = new ProjectStore(join(root, 'projects')), assets = new AssetLibraryStore(join(root, 'projects'), projects);
    const openAsset = (projectId: string, assetId: string) => assets.openPlaybackSource(projectId, assetId);

    // The footage is imported once.
    let state: { projectId: string } | null = null;
    try { state = JSON.parse(await readFile(statePath, 'utf8')) as { projectId: string }; } catch { /* first run */ }
    if (!state || await projects.open(state.projectId) === null) {
      const project = await projects.create({ name: basename(footage!) });
      for (const name of (await readdir(footage!)).sort()) {
        const extension = extname(name).toLowerCase(), sourcePath = join(footage!, name), video = VIDEO.has(extension);
        if (!video && !AUDIO[extension]) continue;
        const asset = await assets.import({ projectId: project.id, sourcePath, displayName: basename(name, extname(name)), kind: video ? 'video' : 'audio', mimeType: video ? 'video/mp4' : AUDIO[extension]! });
        if (video) {
          const measured = await measureExportedFile({ ffmpegPath, filePath: sourcePath });
          if (!measured) throw new Error(`${name} could not be measured.`);
          await assets.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx });
        } else {
          const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', sourcePath]);
          await assets.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs: Math.round(Number(stdout.trim()) * 1000) });
        }
        console.log(`imported ${name}`);
      }
      state = { projectId: project.id };
      await writeFile(statePath, JSON.stringify(state));
    }
    const projectId = state.projectId, project = (await projects.open(projectId))!;

    const measure = async (id: string, assetId: string) => {
      const source = await openAsset(id, assetId);
      if (!source) throw new Error('The local source is unavailable.');
      try {
        const measured = await measureExportedFile({ ffmpegPath, filePath: source.filePath });
        if (!measured) throw new Error('The source could not be measured.');
        return { durationMs: measured.durationMs, width: measured.widthPx, height: measured.heightPx, hasSoundTrack: measured.hasSoundTrack };
      } finally { await source.file.close(); }
    };
    const seeing = (modelId: string) => claudeFootageModel(modelId, () => true, invokeLocalChat);

    // What each clip shows, as the app writes it down after an import. Nothing is listened to.
    const clipNotes = new ClipNotesService({
      directory: join(root, 'footage-index'), settingsPath: join(root, 'clip-notes.json'), openProject: id => projects.open(id), openAsset, measure,
      sheet: extractContactSheet, isBusy: async () => false, ffmpegPath: async () => ffmpegPath, resolveModel: async ({ modelId }) => seeing(modelId)
    });
    await clipNotes.load();
    await clipNotes.saveSettings({ enabled: true, modelId: chatModelId(env.OPENSCENE_TRIAL_NOTES_MODEL ?? models[0]!) });
    clipNotes.add(projectId, project.assets);
    for (let waited = 0; ; waited += 5_000) {
      const status = await clipNotes.status(projectId);
      if (status.queued === 0) { console.log(`clip notes: ${status.described} described`); break; }
      if (status.state === 'stopped' || status.state === 'off' || waited > 40 * 60_000) throw new Error(`Clip notes stopped: ${status.state} ${status.message ?? ''}`);
      await new Promise(resolve => setTimeout(resolve, 5_000));
    }

    const templateReels = new TemplateReelService({
      directory: join(root, 'reel-plans'), cacheDirectory: join(root, 'footage-index'), projects, openAsset, readFrames: readMotionFrames, readFlicker, readSharpness,
      readSound: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal }))?.full ?? null,
      readVoice: async (path, filePath, durationMs, signal, fromMs = 0) => (await readSoundEnergy({ ffmpegPath: path, filePath, startMs: fromMs, endMs: fromMs + Math.min(durationMs, 180_000), signal, band: VOICE_BAND }))?.full ?? null,
      extractFrames: extractVideoFrames, extractSheet: extractContactSheet, ffmpegPath: async () => ffmpegPath
    });
    const exports = new ExportIpcService({ projects, assets, jobs: new ExportJobStore(), exportsRoot: join(root, 'exports'), openPath: async () => '' });
    const server = new OpenVideoMcpServer();
    server.setServices(projects, exports);
    server.setEditAssetOpener(async (id, assetId) => (await openAsset(id, assetId))?.file ?? null);
    server.clipNotes = opened => clipNotes.notesFor(opened);
    const whole = () => 'Watching whole recordings needs a model on this computer.';
    const tools = [...await createAgentChatTools(server), ...registerAgentExtensions({ handle: () => undefined } as never, join(root, 'extensions.json')),
      ...createReelTools({} as never, whole, templateReels, selection => seeing(selection.modelId))];
    const createModel = createAgentChatModel(tools);

    const records: Reel[] = [];
    try { records.push(...JSON.parse(await readFile(join(out!, 'reels.json'), 'utf8')) as Reel[]); } catch { /* first run */ }
    const only = env.OPENSCENE_TRIAL_ONLY?.split(',');
    const briefs = env.OPENSCENE_TRIAL_BRIEFS ? JSON.parse(await readFile(env.OPENSCENE_TRIAL_BRIEFS, 'utf8')) as readonly Brief[] : BRIEFS;
    const queue = briefs.filter(brief => !only || only.includes(brief.id)).flatMap(brief => models.map(model => ({ brief, model })))
      .filter(({ brief, model }) => !records.some(done => done.brief === brief.id && done.model === model && done.file));

    for (const { brief, model } of queue) {
      const label = trialLabel({ brief: brief.id, model }), conversationId = `${label}-${Date.now()}`, started = Date.now();
      const signal = AbortSignal.timeout(RUN_LIMIT_MS), plans: unknown[] = [];
      let modelCalls = 0, last: BaseMessage[] = [];
      const session = new AgentChatSessionManager(buildAgentChatGraph({
        tools, mutatingToolNames: agentChatMutatingToolNames(tools), spendToolNames: AGENT_CHAT_SPEND_TOOL_NAMES, customTitleFonts: () => customTitleFonts.list(), subjectTracking: () => 'off',
        canEditRelatedProject: (activeId, targetId) => areSavedProjectVersionsRelated(projects, activeId, targetId),
        resolveProjectFamily: id => getSavedProjectFamily(projects, id), projectEditCheck: server, nextStep: reelNextStep,
        describeApproval: async (toolName, args) => toolName === REEL_CREATE_TOOL ? await templateReels.describe(args.projectId, args.planId) ?? null : toolName === 'createProjectEdit' ? server.describeKeptRanges(args) : null,
        createModel: config => {
          const handle = createModel(config);
          return { invoke: async (messages: BaseMessage[], options) => {
            const reply = await handle.invoke(messages, { ...options, signal: options?.signal ? AbortSignal.any([options.signal, signal]) : signal });
            modelCalls++;
            last = [...messages, reply as BaseMessage];
            console.log(`${label} call ${modelCalls}: ${((reply as unknown as { tool_calls?: { name: string }[] }).tool_calls ?? []).map(call => call.name).join(', ') || 'answer'}`);
            return reply;
          } };
        }
      } as Parameters<typeof buildAgentChatGraph>[0]), server);
      let error: string | undefined, reply = '', areas = '';
      try {
        let turn = await session.sendMessage({ conversationId, text: brief.text, modelId: chatModelId(model), editFocus: 'auto',
          activeProject: { projectId, name: project.name, assetCount: project.assets.length, trackCount: project.timeline.tracks.length } });
        for (let answers = 0; turn.pendingApproval && answers < 12; answers++) {
          const { toolName, toolCallId } = turn.pendingApproval, yes = toolName === REEL_CREATE_TOOL || CHILD_EDIT_TOOL_NAMES.has(toolName);
          if (toolName === REEL_CREATE_TOOL) plans.push(await templateReels.describe((turn.pendingApproval.args as { projectId: string }).projectId, (turn.pendingApproval.args as { planId: string }).planId).catch(() => null));
          console.log(`${label} ${yes ? 'approved' : 'denied'} ${toolName}`);
          turn = await session.respondToApproval({ conversationId, toolCallId, decision: yes ? 'approve' : 'deny' });
        }
        error = turn.error ?? undefined;
        reply = turn.messages.at(-1)?.text ?? '';
        areas = turn.focusAreas?.join('+') ?? '';
      } catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }

      // The newest version this chat saved is the reel.
      const family = await getSavedProjectFamily(projects, projectId);
      const saved = (await Promise.all((family?.edits ?? []).map(edit => projects.open(edit.projectId)))).filter(value => value !== null)
        .filter(version => version.id !== projectId && Date.parse(version.updatedAt) >= started).sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt));
      const newest = saved.at(-1);
      let file: string | undefined, seconds: number | undefined;
      if (newest) {
        try {
          const job = await exports.startExportJob({ projectId: newest.id });
          if (!job.ok) throw new Error(job.error.message);
          while (!exports.isSettled(job.value.id)) await new Promise(resolve => setTimeout(resolve, 1_000));
          const done = await exports.getExportJob({ jobId: job.value.id });
          if (!done.ok || done.value.state.kind !== 'completed') throw new Error(`The export did not finish: ${JSON.stringify(done.ok ? done.value.state : done.error).slice(0, 300)}`);
          file = `${label}.mp4`;
          await copyFile(join(root, 'exports', done.value.state.fileName), join(reelsDirectory, file));
          seconds = Math.round(((await measureExportedFile({ ffmpegPath, filePath: join(reelsDirectory, file) }))?.durationMs ?? 0) / 100) / 10;
        } catch (failure) { error = `${error ? `${error} ` : ''}${failure instanceof Error ? failure.message : String(failure)}`; file = undefined; }
      }
      const record: Reel = { brief: brief.id, model, asked: brief.text, ...(file ? { file } : {}), ...(newest ? { name: newest.name } : {}), ...(seconds ? { seconds } : {}),
        versions: saved.length, modelCalls, minutes: Math.round((Date.now() - started) / 6_000) / 10, areas, ...(error ? { error } : {}), plans, reply, steps: last.map(plain) };
      records.splice(0, records.length, ...records.filter(done => !(done.brief === brief.id && done.model === model)), record);
      await writeFile(join(out!, 'reels.json'), JSON.stringify(records, null, 2));
      await writeFile(join(reelsDirectory, `${label}.md`), [`# ${label}`, '', `Asked: ${brief.text}`, '', `Model: ${model}. ${modelCalls} model calls, ${record.minutes} minutes, ${saved.length} saved version(s).${error ? ` Error: ${error}` : ''}`, '',
        '## What the agent said at the end', '', reply, '', '## Plans it was shown for approval', '', '```json', JSON.stringify(plans, null, 2), '```', '', '## Step by step', '',
        ...record.steps.map(step => `**${step.who}**${step.calls ? ` calls ${step.calls.map(call => `\`${call.name}\` ${JSON.stringify(call.args)}`).join('; ')}` : ''}\n\n${step.text}\n`)].join('\n'));
      console.log(`${label}: ${file ?? 'no reel'}${error ? ` | ${error}` : ''}`);
    }
    // Every reel made so far is on the page. The newest set of requests comes first: those are the reels still to be judged.
    const known = [...Object.values(BRIEF_SETS).reverse().flat(), ...briefs].map(brief => brief.id), place = (id: string) => known.includes(id) ? known.indexOf(id) : known.length;
    const order = (reel: Reel) => place(reel.brief) * 100 + Math.max(0, models.indexOf(reel.model));
    await writeFile(join(out!, 'review.html'), trialReviewPage([...records].sort((a, b) => order(a) - order(b)), `Reels from ${basename(footage!)}, by the recipe`));
    await clipNotes.shutdown();
    await exports.shutdown();
    // What was made is the result. A reel that was not made is a finding, not a broken test.
    expect(records.length).toBeGreaterThan(0);
  }, 12 * 60 * 60_000);
});
