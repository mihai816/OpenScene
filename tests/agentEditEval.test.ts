import { execFile } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { BaseMessage } from '@langchain/core/messages';
import { describe, expect, it } from 'vitest';
import { registerAgentExtensions } from '../src/main/agentExtensions';
import { buildAgentChatGraph } from '../src/main/agentChatGraph';
import { createAgentChatModel } from '../src/main/agentChatModel';
import { AgentChatSessionManager } from '../src/main/agentChatSession';
import { AGENT_CHAT_SPEND_TOOL_NAMES, agentChatMutatingToolNames, createAgentChatTools } from '../src/main/agentChatTools';
import { AssetLibraryStore } from '../src/main/assetLibraryStore';
import { customTitleFonts } from '../src/main/customTitleFonts';
import { createCozyStudioTool } from '../src/features/ai-video/main/cozyStudio';
import { createHyperframesTool } from '../src/features/ai-video/main/hyperframesTool';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';
import { areSavedProjectVersionsRelated, getSavedProjectFamily } from '../src/main/projectEditFamily';
import { ProjectStore } from '../src/main/projectStore';
import { createReelTools } from '../src/features/reels/main/reelAgentTools';
import { createSpeechGenerationTools } from '../src/features/voice/main/speechGenerationTools';
import { createSubtitleExportTool } from '../src/main/subtitleExportTool';
import { CHILD_EDIT_TOOL_NAMES } from '../src/shared/agentApprovalGroups';
import { LOCAL_CHAT_MODEL_IDS } from '../src/shared/agentChat';
import type { AgentFocusChoice } from '../src/shared/agentEditFocus';
import { applyEditorOperations } from '../src/shared/editorOperations';
import { retainTimelineRanges } from '../src/shared/retainTimelineRanges';
import type { MediaAsset, TimelineDocument } from '../src/shared/timelineTypes';
import { ADDED_FONT, AGENT_EDIT_CASES, CLIP_MS, FIXTURE_CLIPS, fixtureTimeline, type EvalCase, type EvalResult } from './eval/agentEditCases';

const at = '2026-12-26T00:00:00.000Z';
const fixtureAssets: readonly MediaAsset[] = [...Object.entries(FIXTURE_CLIPS).map(([id, [width, height]]) => ({ id, width, height, kind: 'video' as const })), { id: 'music', width: undefined, height: undefined, kind: 'audio' as const }]
  .map(({ id, width, height, kind }) => ({ id, displayName: id, projectRelativePath: `assets/${id}/x`, kind, mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav', byteLength: 1,
    metadata: { durationMs: kind === 'video' ? CLIP_MS : 3 * CLIP_MS, ...(width && height ? { width, height } : {}) }, createdAt: at, updatedAt: at }));
const untouched = fixtureTimeline({ wide: 'wide', tall: 'tall', square: 'square', music: 'music' });

describe('the fixed agent test', () => {
  it.each(AGENT_EDIT_CASES.map(entry => [entry.id, entry] as const))('%s: accepts a right answer and rejects an unchanged edit', (_id, entry) => {
    const result = (timeline: TimelineDocument, edits: number, reply = ''): EvalResult => ({ timeline, assets: fixtureAssets, edits, reply });
    expect(entry.check(result(untouched, 0))).toBe(false);
    if (!entry.answer) { expect(entry.check(result(untouched, 0, entry.answerReply))).toBe(true); return; }
    const edited = entry.answer.ranges ? { success: true as const, timeline: retainTimelineRanges(untouched, entry.answer.ranges) } : applyEditorOperations(untouched, entry.answer.operations!, fixtureAssets);
    if (!edited.success) throw new Error(edited.error);
    expect(entry.check(result(edited.timeline, 1))).toBe(true);
  });
});

/**
 * The same requests with a real model, on the agent loop, tools and saved projects the app uses.
 *
 *   OPENSCENE_EVAL_MODEL=qwen3.5:9b npm run eval:agent
 *   OPENSCENE_EVAL_MODEL=claude-code/haiku OPENSCENE_EVAL_PARALLEL=3 npm run eval:agent
 *
 * A name alone is an Ollama model. A `claude-code` or `codex` one uses that CLI, its login and its usage limits.
 * OPENSCENE_EVAL_PARALLEL runs several requests at once; keep it at 1 for a model on this computer.
 * OPENSCENE_EVAL_FOCUS: everything, auto (default) or matching. OPENSCENE_EVAL_ONLY: comma-separated case ids.
 * OPENSCENE_EVAL_ROUNDS repeats. OPENSCENE_EVAL_OUT appends one JSON line per request.
 */
const env = process.env, model = env.OPENSCENE_EVAL_MODEL;
const runtime = (['claude-code', 'codex'] as const).find(name => model === name || model?.startsWith(`${name}/`));
const modelId = runtime ? `${LOCAL_CHAT_MODEL_IDS[runtime]}${model!.slice(runtime.length)}` : `local_ollama/${model}`;
const only = env.OPENSCENE_EVAL_ONLY?.split(',');
const LIMIT_MS = 240_000;

describe.skipIf(!model)(`agent edits with ${model}`, () => {
  it('scores every request', async () => {
    const run = promisify(execFile), ffmpeg = env.FFMPEG_PATH ?? 'ffmpeg';
    const directory = await mkdtemp(join(tmpdir(), 'openscene-agent-eval-'));
    const lines: string[] = [];
    let passed = 0, total = 0;
    try {
      const media = (name: string) => join(directory, name === 'music' ? 'music.wav' : `${name}.mp4`);
      const colours = { wide: 'steelblue', tall: 'darkorange', square: 'seagreen' };
      await Promise.all([
        ...Object.entries(FIXTURE_CLIPS).map(([name, [width, height]]) => run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `color=${colours[name as keyof typeof colours]}:s=${width}x${height}:r=24:d=${CLIP_MS / 1000}`,
          '-f', 'lavfi', '-i', `sine=frequency=440:duration=${CLIP_MS / 1000}`, '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', media(name)])),
        run(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=220:duration=${3 * CLIP_MS / 1000}`, media('music')])
      ]);
      const fonts = join(directory, 'title-fonts');
      await mkdir(fonts);
      await writeFile(join(fonts, 'fonts.json'), JSON.stringify({ fonts: [{ ...ADDED_FONT, file: `${ADDED_FONT.family}.ttf` }] }));
      await customTitleFonts.load(fonts);
      const queue = Array.from({ length: Number(env.OPENSCENE_EVAL_ROUNDS ?? 1) }, (_, round) => AGENT_EDIT_CASES.filter(candidate => !only || only.includes(candidate.id)).map(entry => ({ entry, round }))).flat();
      await Promise.all(Array.from({ length: Number(env.OPENSCENE_EVAL_PARALLEL ?? 1) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { entry, round } = next;
          const outcome = await askModel(entry, directory, media);
          total++;
          if (outcome.passed) passed++;
          lines.push(`${outcome.passed ? 'pass' : 'FAIL'} ${entry.id.padEnd(24)} ${outcome.calls} calls, largest ${outcome.largestInput} tokens, ${(outcome.ms / 1000).toFixed(1)}s ${outcome.areas}${outcome.passed ? '' : ` | ${outcome.detail}`}`);
          if (env.OPENSCENE_EVAL_OUT) await appendFile(env.OPENSCENE_EVAL_OUT, `${JSON.stringify({ model, focus: env.OPENSCENE_EVAL_FOCUS ?? 'auto', round, id: entry.id, ...outcome })}\n`);
        }
      }));
    } finally {
      await rm(directory, { recursive: true, force: true });
      console.log([`${model}, focus ${env.OPENSCENE_EVAL_FOCUS ?? 'auto'}: ${passed} of ${total}`, ...lines].join('\n'));
    }
    // The score is the result. A low one is a finding, not a broken test.
    expect(total).toBeGreaterThan(0);
  }, 3 * 60 * 60_000);
});

async function askModel(entry: EvalCase, directory: string, media: (name: string) => string) {
  const root = await mkdtemp(join(directory, 'case-'));
  const projects = new ProjectStore(root), assets = new AssetLibraryStore(root, projects);
  const project = await projects.create({ name: 'Holiday' });
  const ids: Record<string, string> = {};
  for (const name of ['wide', 'tall', 'square', 'music']) {
    const asset = await assets.import({ projectId: project.id, sourcePath: media(name), displayName: name, kind: name === 'music' ? 'audio' : 'video', mimeType: name === 'music' ? 'audio/wav' : 'video/mp4' });
    const size = FIXTURE_CLIPS[name as keyof typeof FIXTURE_CLIPS] as readonly [number, number] | undefined;
    await assets.updateMetadata({ projectId: project.id, assetId: asset.id, durationMs: size ? CLIP_MS : 3 * CLIP_MS, ...(size ? { width: size[0], height: size[1] } : {}) });
    ids[name] = asset.id;
  }
  await projects.saveTimeline(project.id, fixtureTimeline(ids as Parameters<typeof fixtureTimeline>[0]));
  const server = new OpenVideoMcpServer();
  server.setServices(projects);
  server.setEditAssetOpener(async (projectId, assetId) => (await assets.openPlaybackSource(projectId, assetId))?.file ?? null);
  // Everything the app offers, so the test sees the same crowd of tools. Services behind the others are absent and none is approved.
  const absent = {} as never;
  const tools = [...await createAgentChatTools(server), ...registerAgentExtensions({ handle: () => undefined } as never, join(root, 'extensions.json')),
    ...createSpeechGenerationTools(absent, projects), createSubtitleExportTool(absent, absent, absent), createHyperframesTool(absent, projects),
    createCozyStudioTool(join(root, 'studio')), ...createReelTools(absent, () => 'Watching whole recordings is not available in this test.')];
  let calls = 0, largestInput = 0;
  const sent: unknown[] = [];
  const createModel = createAgentChatModel(tools);
  const signal = AbortSignal.timeout(LIMIT_MS);
  const session = new AgentChatSessionManager(buildAgentChatGraph({
    tools, mutatingToolNames: agentChatMutatingToolNames(tools), spendToolNames: AGENT_CHAT_SPEND_TOOL_NAMES,
    canEditRelatedProject: (activeId, targetId) => areSavedProjectVersionsRelated(projects, activeId, targetId),
    resolveProjectFamily: id => getSavedProjectFamily(projects, id), projectEditCheck: server, customTitleFonts: () => customTitleFonts.list(),
    createModel: config => {
      const handle = createModel(config);
      return { invoke: async (messages: BaseMessage[], options) => {
        const reply = await handle.invoke(messages, { ...options, signal: options?.signal ? AbortSignal.any([options.signal, signal]) : signal });
        calls++;
        sent.push(...('tool_calls' in reply ? reply.tool_calls as { name: string; args: unknown }[] : []).filter(call => CHILD_EDIT_TOOL_NAMES.has(call.name)).map(call => call.args));
        largestInput = Math.max(largestInput, (reply as unknown as { readonly usage_metadata?: { readonly input_tokens?: number } }).usage_metadata?.input_tokens ?? 0);
        return reply;
      } };
    }
  }), server);
  const mode = env.OPENSCENE_EVAL_FOCUS ?? 'auto';
  // One menu choice covers one aspect; a request over several, or a question, leaves it at Everything.
  const editFocus: AgentFocusChoice = mode === 'matching' ? (entry.focus.length === 1 ? entry.focus[0]! : 'everything') : mode as AgentFocusChoice;
  const started = Date.now();
  let turn = await session.sendMessage({ conversationId: 'eval', text: entry.request, modelId, editFocus,
    ...(env.OPENSCENE_EVAL_OLLAMA_URL ? { ollamaBaseUrl: env.OPENSCENE_EVAL_OLLAMA_URL } : {}),
    activeProject: { projectId: project.id, name: project.name, assetCount: 4, trackCount: 2 } });
  for (let answers = 0; turn.pendingApproval && answers < 12; answers++) {
    turn = await session.respondToApproval({ conversationId: 'eval', toolCallId: turn.pendingApproval.toolCallId, decision: CHILD_EDIT_TOOL_NAMES.has(turn.pendingApproval.toolName) ? 'approve' : 'deny' });
  }
  const ms = Date.now() - started;
  const family = await getSavedProjectFamily(projects, project.id);
  const saved = (await Promise.all((family?.edits ?? []).map(edit => projects.open(edit.projectId)))).filter(value => value !== null);
  const latest = saved.reduce((best, next) => (next.editVersion?.number ?? 0) > (best.editVersion?.number ?? 0) ? next : best);
  const reply = turn.messages.at(-1)?.text ?? '';
  const passed = entry.check({ timeline: latest.timeline, assets: latest.assets, reply, edits: saved.length - 1 });
  await rm(root, { recursive: true, force: true });
  return { passed, calls, largestInput, ms, areas: turn.focusAreas?.join('+') ?? '', edits: saved.length - 1,
    // What was asked of the editor, so a failure can be judged afterwards.
    sent: JSON.stringify(sent).slice(0, 1500),
    detail: `${turn.error ?? ''} ${reply}`.replace(/\s+/g, ' ').trim().slice(0, 160) };
}
