import type { DynamicStructuredTool } from '@langchain/core/tools';
import type { InstanceResolver } from '@theorvane/type-mcp';
import { createLangChainTools } from '@theorvane/type-mcp/langchain';
import {
  CAPTION_EDIT_DESCRIPTION, captionEditInput, MAP_SOURCE_DESCRIPTION, mapSourceInput, MEASURE_EDIT_DESCRIPTION, measureEditInput, OpenVideoMcpServer,
  EXCLUDED_AUDIO_DESCRIPTION, excludedAudioInput, FOLLOW_SUBJECT_DESCRIPTION, followSubjectInput, FREEZE_FRAME_DESCRIPTION, freezeFrameInput, projectEditInput, READ_TRANSCRIPT_DESCRIPTION, readTranscriptInput, REMOVE_PAUSES_DESCRIPTION, removePausesInput
} from './openVideoMcpServer';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import type { ShortsStartInput } from '../features/shorts/shared/shortsTypes';
import { CUE_CLIP_LIMITS } from '../shared/visualCue';
import { runShortsJobTool } from '../features/shorts/main/shortsAgentTools';
import { createPublishAgentTools, LIST_PUBLISH_ACCOUNTS_TOOL } from '../features/publishing/main/publishAgentTools';
import { toolProgressReporter } from './agentToolProgress';
import {
  GOOGLE_FLOW_IMAGE_TOOL,
  GOOGLE_FLOW_STATUS_TOOL,
  GOOGLE_FLOW_VIDEO_TOOL,
  googleFlowImageInput,
  googleFlowVideoInput
} from '../features/ai-video/main/googleFlowVideo';
import { AGENT_AREAS, OPEN_EDITING_TOOLS, isAgentArea } from '../shared/agentAreas';
import type { AgentEditFocus } from '../shared/agentEditFocus';
import { METADATA_PRIVACY_MODES } from '../shared/metadataPrivacy';
import { PROJECT_BRAND_STYLE_MAX_LENGTH } from '../shared/projectTypes';
import type { AgentChatInteractionMode } from '../shared/agentChat';

/**
 * The tools that read and change nothing.
 *
 * Written as the read-only list rather than as the mutating one, because the
 * graph asks the question in a way that fails open:
 *
 *     const decision = mutatingToolNames.has(call.name) ? toolDecisions[call.id] : 'approve';
 *
 * A name that is missing from a *mutating* list is auto-approved, so forgetting
 * to add a tool means it writes to someone's project without asking — and that
 * is not hypothetical: `splitTimelineClip`, `addTimelineTitle`,
 * `removeTimelineTitle` and `setTimelineTransition` all shipped that way, while
 * the README promised "anything that writes to your project or starts a job
 * pauses for approval first".
 *
 * Inverted, the cost of forgetting is one unnecessary prompt. Six names change
 * rarely; the tools that touch a project change often.
 *
 * (See docs/hybrid-ai-editor-direction.md §2.2/§4.3.)
 */
export const AGENT_CHAT_READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'getProjectTimeline',
  'getProjectEditTree',
  'watchProjectVideo',
  'watchProjectEdit',
  'findProjectBeats',
  'mapProjectSource',
  'measureProjectEdit',
  'getEditingCapabilities',
  'listAgentExtensions',
  'readEditingSkill',
  'planAutoClipEdit',
  'getShortsJob',
  'listShortsJobs',
  'getCanvasWorkflow',
  GOOGLE_FLOW_STATUS_TOOL,
  'getSpeechGenerationOptions',
  LIST_PUBLISH_ACCOUNTS_TOOL,
  // Reads footage with the local model and stores its notes outside the project.
  'planReel',
  'planTemplateReel',
  'findFootageMoments',
  // Changes only what the agent is shown.
  OPEN_EDITING_TOOLS
]);

export function toolsForAgentInteractionMode<T extends { readonly name: string }>(
  tools: readonly T[], mode: AgentChatInteractionMode
): readonly T[] {
  return mode === 'proposal-only' ? tools.filter(tool => isAgentProposalTool(tool.name)) : tools;
}

export function isAgentProposalTool(name: string): boolean {
  // These read-only tools query external provider account data.
  return AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(name) && name !== GOOGLE_FLOW_STATUS_TOOL && name !== 'getSpeechGenerationOptions' && name !== LIST_PUBLISH_ACCOUNTS_TOOL && name !== OPEN_EDITING_TOOLS;
}

/**
 * Everything the agent can call that is not on that list.
 *
 * Derived from the tools themselves rather than kept as a second list, so the
 * two cannot drift — which is the failure this replaces.
 */
export function agentChatMutatingToolNames(tools: readonly { readonly name: string }[]): ReadonlySet<string> {
  return new Set(tools.map((tool) => tool.name).filter((name) => !AGENT_CHAT_READ_ONLY_TOOL_NAMES.has(name)));
}

/** Approval to send words to a model holds for one chat with that model and that endpoint, not for the next one. */
function transcriptReader(config: { readonly configurable?: Record<string, unknown> } | undefined): string | undefined {
  const { thread_id, modelId, openAiAuthMode, ollamaBaseUrl } = config?.configurable ?? {};
  return typeof thread_id === 'string' && typeof modelId === 'string' ? JSON.stringify([thread_id, modelId, openAiAuthMode ?? null, ollamaBaseUrl ?? null]) : undefined;
}

export async function createAgentChatTools(instance: OpenVideoMcpServer): Promise<readonly DynamicStructuredTool[]> {
  const resolver: InstanceResolver<OpenVideoMcpServer> = { resolve: () => instance };
  const tools = await createLangChainTools(OpenVideoMcpServer, { resolver });
  // Provider selection comes from the authorized conversation, never invented tool arguments.
  const selectionTool = (name: string, description: string, outputMode?: ShortsStartInput['outputMode']) => tool(async (args, config) => {
    const selected = config?.configurable as Partial<Pick<ShortsStartInput, 'modelId' | 'openAiAuthMode' | 'ollamaBaseUrl' | 'reasoningEffort'>> | undefined;
    if (!selected?.modelId) return JSON.stringify({ ok: false, error: { code: 'INVALID_INPUT', message: 'Select a model before requesting shorts.' } });
    if (outputMode === 'edit-tabs') {
      const context = config?.configurable?.editProjectContext;
      let currentProjectId: string | undefined;
      try {
        if (typeof context === 'string') currentProjectId = parseEditAgentProjectContext(JSON.parse(context))?.projectId;
      } catch { /* Invalid context cannot authorize an edit. */ }
      if (currentProjectId !== args.projectId) {
        return JSON.stringify({ ok: false, error: { code: 'INVALID_INPUT', message: 'Open the edit to use for AutoClip.' } });
      }
    }
    const response = await runShortsJobTool(instance, () => instance.startShortsSelection({ projectId: args.projectId, assetId: args.assetId ?? 'timeline', modelId: selected.modelId!,
      ...(outputMode === undefined ? {} : { outputMode }),
      ...(outputMode === 'edit-tabs' ? { sourceMode: 'timeline' as const } : {}),
      ...(args.visualCue === undefined ? {} : { visualCue: args.visualCue }),
      ...(args.wholePicture ? { wholePicture: true as const } : {}),
      ...(args.requestedCount === undefined ? {} : { requestedCount: args.requestedCount }),
      ...(args.minDurationMs === undefined ? {} : { minDurationMs: args.minDurationMs }),
      ...(args.maxDurationMs === undefined ? {} : { maxDurationMs: args.maxDurationMs }),
      ...(selected.openAiAuthMode === undefined ? {} : { openAiAuthMode: selected.openAiAuthMode }),
      ...(selected.ollamaBaseUrl === undefined ? {} : { ollamaBaseUrl: selected.ollamaBaseUrl }),
      ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort }) }), config?.signal, toolProgressReporter(config));
    return JSON.stringify(response);
  }, { name, description,
    schema: z.object({ projectId: z.string().min(1), assetId: outputMode === 'edit-tabs' ? z.string().min(1).optional() : z.string().min(1), 
      visualCue: z.string().trim().min(1).max(CUE_CLIP_LIMITS.maxCueLength).optional().describe('What to look for on screen, in the user\'s own words, such as "every deadlift set, skip the rest periods". Clips are then chosen from the picture instead of speech.'),
      wholePicture: z.boolean().optional().describe('true keeps the whole picture with bars. By default a clip chosen by visualCue fills the upright frame around the subject.'),
      requestedCount: z.number().int().min(1).max(CUE_CLIP_LIMITS.maxCount).optional().describe('At most 5 without visualCue.'), minDurationMs: z.number().int().positive().optional(), maxDurationMs: z.number().int().positive().optional() }).strict() });
  const selection = selectionTool('startShortsSelection', 'Select candidates for explicit review only. Requires approval for provider use. Read the durable job before deciding whether to create editable projects.');
  const autoClip = selectionTool('createAutoClipShorts', 'Create shorts from the current edit timeline, including separate audio tracks. One approval covers transcription, selection, editable child tabs, and rendering MP4s to the project folder. Pass visualCue whenever the user says what the clips should show, and always for gym, sport or other footage without speech; it needs a local vision model, or Claude Code once the user has allowed it in Settings, Data & Privacy. Only the user can allow it. With visualCue, omit requestedCount to get every part that fits, up to 12. Report warnings from the result: they name parts that were left out.', 'edit-tabs');
  const materialize = tool(async (args, config) => JSON.stringify(await runShortsJobTool(instance, () => instance.createShortsProjects(args), config?.signal)), {
    name: 'createShortsProjects', description: 'After reviewing evidence and obtaining approval, create separate editable shorts projects with reviewed captions. Waits for completion and returns actual result project IDs. This is not MP4 rendering. Original media is preserved.',
    schema: z.object({ jobId: z.string().min(1), candidateIds: z.array(z.string().min(1)).min(1).max(CUE_CLIP_LIMITS.maxCount) }).strict() });
  const render = tool(async (args, config) => JSON.stringify(await runShortsJobTool(instance, () => instance.exportShortsVideos(args), config?.signal, toolProgressReporter(config))), {
    name: 'exportShortsVideos', description: 'Separately approved FFmpeg rendering of created result projects to actual local MP4 videos. Waits for completion; report completed/failed/cancelled items accurately. Results are in the video list. Do not claim all outputs completed on a partial run.',
    schema: z.object({ jobId: z.string().min(1), resultProjectIds: z.array(z.string().min(1)).min(1).max(CUE_CLIP_LIMITS.maxCount) }).strict() });
  const exportVideo = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    const { projectId, metadataPrivacyMode, excludedAudioTrackIds } = args;
    return JSON.stringify(await instance.exportProjectVideoForChat({
      projectId, ...(metadataPrivacyMode === undefined ? {} : { metadataPrivacyMode }),
      ...(excludedAudioTrackIds === undefined ? {} : { excludedAudioTrackIds })
    }, config?.signal, percent => report?.({ stage: 'rendering', percent })));
  }, {
    name: 'exportProjectVideo',
    description: 'Render the current saved project timeline to a local MP4 and wait for the real export result. ' + EXCLUDED_AUDIO_DESCRIPTION + ' Requires approval.',
    schema: z.object({ projectId: z.string().min(1), metadataPrivacyMode: z.enum(METADATA_PRIVACY_MODES).optional(), excludedAudioTrackIds: excludedAudioInput }).strict()
  });
  const createEdit = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    const rejected = config?.configurable?.onProjectEditPreWriteRejection;
    const result = await instance.createProjectEdit(args, config?.signal, percent => report?.({ stage: 'copying-media', percent }),
      undefined, config?.configurable?.editFocus as AgentEditFocus | undefined);
    if (!result.success && 'validation' in result && result.validation.phase === 'pre-write' && typeof rejected === 'function') rejected();
    return JSON.stringify(result);
  }, { name: 'createProjectEdit',
    description: 'Create an editable child from the active project or an explicitly requested saved related version verified by main. Supply an atomic operations batch or ordered retained timeline ranges. For a fixed length around something seen, use ranges=[{aroundMs,lengthMs}] and do not calculate times. New cuts then move by themselves, up to a second, to the nearest pause in speech, scene change or beat; cutsSettled lists them. Video, separate audio and captions are cut together. Optional imports=[{sourceProjectId,assetId,as}] copies media from related saved versions; clip.add assetId uses the alias. timeline.insertGap inserts synchronized pauses before placing rendered intros/chapter cards. Returns saved child, duration and imported alias IDs. Requires approval.',
    schema: projectEditInput });
  const captionEdit = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.captionProjectEdit(args, config?.signal, percent => report?.({ stage: 'transcribing', percent })));
  }, { name: 'captionProjectEdit', description: CAPTION_EDIT_DESCRIPTION, schema: captionEditInput });
  const removePauses = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.removeProjectPauses(args, config?.signal, percent => report?.({ stage: 'copying-media', percent })));
  }, { name: 'removeProjectPauses', description: REMOVE_PAUSES_DESCRIPTION, schema: removePausesInput });
  const freezeFrame = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.freezeProjectFrame(args, config?.signal, percent => report?.({ stage: 'copying-media', percent })));
  }, { name: 'freezeProjectFrame', description: FREEZE_FRAME_DESCRIPTION, schema: freezeFrameInput });
  const followSubject = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.followProjectSubject(args, config?.signal, percent => report?.({ stage: 'copying-media', percent })));
  }, { name: 'followProjectSubject', description: FOLLOW_SUBJECT_DESCRIPTION, schema: followSubjectInput });
  const plainWatch = tools.find(item => item.name === 'watchProjectVideo')!;
  // Says what is heard only to the chat and model the transcript was approved for.
  const watchVideo = tool(async (args, config) => JSON.stringify(await instance.watchProjectVideo(args as Parameters<OpenVideoMcpServer['watchProjectVideo']>[0], transcriptReader(config))),
    { name: plainWatch.name, description: plainWatch.description, schema: plainWatch.schema }) as DynamicStructuredTool;
  // Wrapped so that stopping the chat also stops the decoding behind these.
  const readTranscript = tool(async (args, config) => {
    const report = toolProgressReporter(config);
    return JSON.stringify(await instance.readProjectTranscript(args, config?.signal, percent => report?.({ stage: 'transcribing', percent }), transcriptReader(config)));
  }, { name: 'readProjectTranscript', description: READ_TRANSCRIPT_DESCRIPTION, schema: readTranscriptInput });
  const mapSource = tool(async (args, config) => JSON.stringify(await instance.mapProjectSource(args, config?.signal)),
    { name: 'mapProjectSource', description: MAP_SOURCE_DESCRIPTION, schema: mapSourceInput });
  const measureEdit = tool(async (args, config) => JSON.stringify(await instance.measureProjectEdit(args, config?.signal)),
    { name: 'measureProjectEdit', description: MEASURE_EDIT_DESCRIPTION, schema: measureEditInput });
  const saveBrandStyle = tool(async (args) => JSON.stringify(await instance.saveProjectBrandStyle(args)), {
    name: 'saveProjectBrandStyle',
    description: 'Save complete brand style guidelines as the active project default. Call only if the user explicitly requests saving or updating the default. Requires approval.',
    schema: z.object({ projectId: z.string().min(1), guidelines: z.string().trim().min(1).max(PROJECT_BRAND_STYLE_MAX_LENGTH) }).strict()
  });
  const flowStatus = tool(async (_args, config) => JSON.stringify(await instance.getGoogleFlowStatus({}, config?.signal)), {
    name: GOOGLE_FLOW_STATUS_TOOL,
    description: 'Check Google Flow CLI installation, Chrome login status, remaining Flow credits, and active video/image models. Read-only and spends 0 credits.',
    schema: z.object({}).strict()
  });
  const flowVideo = tool(async (args, config) => JSON.stringify(await instance.generateGoogleFlowVideo(args, config?.signal)), {
    name: GOOGLE_FLOW_VIDEO_TOOL,
    description: 'Generate a video using Google Flow credits via gflow-cli (veo-lite, veo-lite-lp 0-credit Ultra tier, or omni-1.2) and import it into the active project. Supports text-to-video, start/end frames, reference images, or continueTimeline. Requires approval.',
    schema: googleFlowVideoInput
  });
  const flowImage = tool(async (args, config) => JSON.stringify(await instance.generateGoogleFlowImage(args, config?.signal)), {
    name: GOOGLE_FLOW_IMAGE_TOOL,
    description: 'Generate a reference image in Google Flow using 0 Flow credits (Nano Banana 2.1 / 2 Lite / Pro / 3 daily quota) and import it into the active project. Requires approval.',
    schema: googleFlowImageInput
  });
  // The agent loop reads the areas from the call and shows their tools on the next step.
  const openTools = tool(async ({ areas }) => {
    const opened = areas.filter(isAgentArea), unknown = areas.filter(area => !isAgentArea(area));
    // A made-up name costs nothing. What was understood opens, and the request goes on.
    return JSON.stringify({ success: true, opened, ...(unknown.length ? { notAreas: unknown, areas: AGENT_AREAS } : {}),
      next: opened.length ? 'Their tools and instructions are available now. Continue with the request.' : 'No area has that name. Continue with the tools you have, or open one of the listed areas.' });
  }, {
    name: OPEN_EDITING_TOOLS,
    description: 'Show the tools and instructions of more editing areas for this request. Changes nothing in the project.',
    schema: z.object({ areas: z.array(z.string().max(60)).min(1).max(8).describe(`Any of: ${AGENT_AREAS.join(', ')}`) })
  });
  const replacedTools = new Set([
    GOOGLE_FLOW_STATUS_TOOL, GOOGLE_FLOW_VIDEO_TOOL, GOOGLE_FLOW_IMAGE_TOOL,
    'startShortsSelection', 'createShortsProjects', 'exportShortsVideos', 'exportProjectVideo',
    'watchProjectVideo', 'createProjectEdit', 'captionProjectEdit', 'removeProjectPauses', 'freezeProjectFrame', 'followProjectSubject', 'readProjectTranscript', 'mapProjectSource', 'measureProjectEdit', 'editProject', 'addClipToTimeline', 'connectTimelineClips', 'trimTimelineClip', 'removeTimelineClip',
    'splitTimelineClip', 'updateClipEffects', 'addTimelineTitle', 'removeTimelineTitle', 'setTimelineTransition'
  ]);
  return [...tools.filter(item => !replacedTools.has(item.name)), autoClip, selection, materialize, render, exportVideo, watchVideo, createEdit, captionEdit, removePauses, freezeFrame, followSubject, readTranscript, mapSource, measureEdit, saveBrandStyle, flowStatus, flowVideo, flowImage,
    ...createPublishAgentTools(() => instance.publishing, () => instance.instagramSounds), openTools];
}

const point = z.object({ x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative() }).strict();

/** Provider-billed calls require approval for each invocation. */
export const AGENT_CHAT_SPEND_TOOL_NAMES: ReadonlySet<string> = new Set(['startShortsSelection', 'createAutoClipShorts', 'generateProjectSpeech', GOOGLE_FLOW_VIDEO_TOOL]);
