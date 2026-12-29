import { tool, type DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { parseEditAgentProjectContext } from '../../../shared/editAgentContext';
import { CUE_CLIP_LIMITS } from '../../../shared/visualCue';
import type { ApiResponse } from '../../../shared/models';
import type { ShortsJob, ShortsStartInput } from '../shared/shortsTypes';
import { toolProgressReporter, type ReportToolProgress } from '../../../main/agentToolProgress';
import { TRANSCRIPTION_AUDIO_READY_PERCENT } from '../../../main/whisperCppAdapter';

type JobTools = {
  getShortsJob(input: { jobId: string }): Promise<ApiResponse<ShortsJob>>;
  cancelShortsJob(input: { jobId: string }): Promise<ApiResponse<{ accepted: boolean }>>;
};

export async function runShortsJobTool(tools: JobTools, start: () => Promise<ApiResponse<ShortsJob>>, signal?: AbortSignal, report?: ReportToolProgress): Promise<ApiResponse<ShortsJob>> {
  if (signal?.aborted) return { ok: false, error: { code: 'INVALID_INPUT', message: 'The conversation was cancelled before starting this job.' } };
  return settleShortsJob(tools, await start(), signal, 250, report);
}

/** Wait inside the approved tool, avoiding repeated model turns for status polling. */
export async function settleShortsJob(tools: JobTools, initial: ApiResponse<ShortsJob>, signal?: AbortSignal, pollMs = 250, report?: ReportToolProgress): Promise<ApiResponse<ShortsJob>> {
  let result = initial;
  const startedAt = Date.now();
  while (result.ok && !result.value.cleanupComplete && result.value.errorCode !== 'interrupted') {
    const jobId = result.value.id;
    if (signal?.aborted) {
      await tools.cancelShortsJob({ jobId });
      return tools.getShortsJob({ jobId });
    }
    const { renderProgressPercent, footageProgressPercent, transcription, stage } = result.value;
    if (renderProgressPercent !== undefined) report?.({ stage: 'rendering', percent: renderProgressPercent });
    else if (footageProgressPercent !== undefined) report?.({ stage: 'analyzing-footage', percent: footageProgressPercent });
    else if (stage === 'transcribing' && transcription?.status === 'transcribing' && transcription.progressPercent > TRANSCRIPTION_AUDIO_READY_PERCENT) {
      report?.({ stage: 'transcribing', percent: transcription.progressPercent });
    } else report?.({});
    // Very long runs retain a durable UI status; never restart or misreport them.
    if (Date.now() - startedAt >= 15 * 60 * 1000) return result;
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, pollMs);
      signal?.addEventListener('abort', done, { once: true });
    });
    if (signal?.aborted) continue;
    result = await tools.getShortsJob({ jobId });
  }
  return result;
}

export interface ShortsToolTarget extends JobTools {
  startShortsSelection(input: ShortsStartInput): Promise<ApiResponse<ShortsJob>>;
  createShortsProjects(input: { jobId: string; candidateIds: string[] }): Promise<ApiResponse<ShortsJob>>;
  exportShortsVideos(input: { jobId: string; resultProjectIds: string[] }): Promise<ApiResponse<ShortsJob>>;
}

/** The shorts tools as the in-app agent sees them: the model comes from the conversation, and each call waits for its job. */
export function createShortsAgentTools(jobs: ShortsToolTarget): DynamicStructuredTool[] {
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
    const response = await runShortsJobTool(jobs, () => jobs.startShortsSelection({ projectId: args.projectId, assetId: args.assetId ?? 'timeline', modelId: selected.modelId!,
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
  const materialize = tool(async (args, config) => JSON.stringify(await runShortsJobTool(jobs, () => jobs.createShortsProjects(args), config?.signal)), {
    name: 'createShortsProjects', description: 'After reviewing evidence and obtaining approval, create separate editable shorts projects with reviewed captions. Waits for completion and returns actual result project IDs. This is not MP4 rendering. Original media is preserved.',
    schema: z.object({ jobId: z.string().min(1), candidateIds: z.array(z.string().min(1)).min(1).max(CUE_CLIP_LIMITS.maxCount) }).strict() });
  const render = tool(async (args, config) => JSON.stringify(await runShortsJobTool(jobs, () => jobs.exportShortsVideos(args), config?.signal, toolProgressReporter(config))), {
    name: 'exportShortsVideos', description: 'Separately approved FFmpeg rendering of created result projects to actual local MP4 videos. Waits for completion; report completed/failed/cancelled items accurately. Results are in the video list. Do not claim all outputs completed on a partial run.',
    schema: z.object({ jobId: z.string().min(1), resultProjectIds: z.array(z.string().min(1)).min(1).max(CUE_CLIP_LIMITS.maxCount) }).strict() });
  return [autoClip, selection, materialize, render] as unknown as DynamicStructuredTool[];
}
