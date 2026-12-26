import { tool, type DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { parseEditAgentProjectContext } from '../shared/editAgentContext';
import { REEL_LIMITS } from '../shared/reelPlan';
import { toolProgressReporter } from './agentToolProgress';
import type { FootageModel } from './footageIndex';
import type { ReelService } from './reelService';

type Config = { readonly configurable?: Record<string, unknown>; readonly signal?: AbortSignal } | undefined;
export type ReelModelSelection = { readonly modelId: string; readonly ollamaBaseUrl?: string; readonly openAiAuthMode?: unknown };

export const REEL_PLAN_TOOL = 'planReel';
export const REEL_CREATE_TOOL = 'createReel';
export const FOOTAGE_MOMENTS_TOOL = 'findFootageMoments';

function activeProject(config: Config): string | undefined {
  try {
    const context = config?.configurable?.editProjectContext;
    return typeof context === 'string' ? parseEditAgentProjectContext(JSON.parse(context))?.projectId : undefined;
  } catch { return undefined; }
}

const refused = (error: string): string => JSON.stringify({ success: false, error });

/** A finished plan goes straight to its approval card. */
export function reelNextStep(toolName: string, result: string): { name: string; args: { projectId: string; planId: string } } | null {
  if (toolName !== REEL_PLAN_TOOL) return null;
  try {
    const { success, projectId, planId } = JSON.parse(result) as Record<string, unknown>;
    return success === true && typeof projectId === 'string' && typeof planId === 'string' ? { name: REEL_CREATE_TOOL, args: { projectId, planId } } : null;
  } catch { return null; }
}

/** These tools work on what the user has open. A model often names the version it saved a moment earlier, so say which one is open. */
function notOpen(projectId: string, config: Config): string | null {
  const open = activeProject(config);
  if (open === projectId) return null;
  return open ? `That projectId is not the version the user has open. The open one is projectId ${open}. Use it, unless the user asked for a different project; then ask them to open that one.`
    : 'Open the project to use and make the request from its chat.';
}

export function createReelTools(reels: Pick<ReelService, 'plan' | 'create' | 'moments'>, resolveModel: (selection: ReelModelSelection) => FootageModel | string): readonly DynamicStructuredTool[] {
  // Frames of private footage only ever go to a model on this computer.
  const permitted = (projectId: string, config: Config): FootageModel | string => {
    const wrong = notOpen(projectId, config);
    if (wrong) return wrong;
    const { modelId, ollamaBaseUrl, openAiAuthMode } = config?.configurable ?? {};
    return typeof modelId === 'string' ? resolveModel({ modelId, openAiAuthMode, ...(typeof ollamaBaseUrl === 'string' ? { ollamaBaseUrl } : {}) }) : 'Select a model first.';
  };
  const moments = tool(async (args, config: Config) => {
    const model = permitted(args.projectId, config);
    if (typeof model === 'string') return refused(model);
    const report = toolProgressReporter(config);
    return JSON.stringify(await reels.moments(args, model, config?.signal ?? new AbortController().signal, (stage, percent) => report?.({ stage, ...(percent === undefined ? {} : { percent }) })));
  }, {
    name: FOOTAGE_MOMENTS_TOOL,
    description: 'Watch whole recordings from start to end on this computer and list what is seen and said at which time. Read-only. Use it to find when something happens before choosing times to keep. The result is remembered, so asking again is quick.',
    schema: z.object({ projectId: z.string().min(1), videoIds: z.array(z.string().min(1)).min(1).max(4).optional().describe('Imported video asset IDs. Omit for all project videos.') }).strict()
  });
  const plan = tool(async (args, config: Config) => {
    const model = permitted(args.projectId, config);
    if (typeof model === 'string') return refused(model);
    const report = toolProgressReporter(config);
    return JSON.stringify(await reels.plan(args, model, config?.signal ?? new AbortController().signal, (stage, percent) => report?.({ stage, ...(percent === undefined ? {} : { percent }) })));
  }, {
    name: REEL_PLAN_TOOL,
    description: 'Plan a vertical reel with 2 to 4 videos stacked as horizontal panels. Watches each whole recording on this computer, chooses the best moments and centres the action. Saves nothing. Then call createReel with the returned planId. ' +
      'It can also replace just one panel of a reel that is open: set onlyPanel, and zoom above 1 for a closer shot.',
    schema: z.object({
      projectId: z.string().min(1),
      request: z.string().trim().min(1).max(2_000).describe('What the user asked for, in their own words.'),
      durationSeconds: z.number().min(REEL_LIMITS.minDurationMs / 1000).max(REEL_LIMITS.maxDurationMs / 1000).optional().describe('Default 15.'),
      panels: z.number().int().min(2).max(4).optional().describe('Default 3.'),
      videoIds: z.array(z.string().min(1)).min(1).max(4).optional().describe('Imported video asset IDs from top to bottom. Omit to use the project videos in order. With fewer videos than panels they are used again with different moments.'),
      audioPanel: z.number().int().min(0).max(4).optional().describe('The panel to hear, 1 is the top. 0 for no sound. Default 1.'),
      momentsPerPanel: z.number().int().min(1).max(REEL_LIMITS.maxMoments).optional().describe('Omit unless the user asks for more or fewer cuts.'),
      onlyPanel: z.number().int().min(1).max(4).optional().describe('Replace only this panel of the open reel. Its length and every other panel stay the same.'),
      zoom: z.number().min(1).max(4).optional().describe('1 shows as much as fits. 1.5 is a closer shot.')
    }).strict()
  });
  const create = tool(async (args, config: Config) => {
    const wrong = notOpen(args.projectId, config);
    if (wrong) return refused(wrong);
    const report = toolProgressReporter(config);
    return JSON.stringify(await reels.create(args, config?.signal ?? new AbortController().signal, (stage, percent) => report?.({ stage, ...(percent === undefined ? {} : { percent }) })));
  }, {
    name: REEL_CREATE_TOOL,
    description: 'Save the reel from planReel as one new editable version. The original project is unchanged. Requires approval; the user sees the plan on the approval card.',
    schema: z.object({ projectId: z.string().min(1), planId: z.string().min(1) }).strict()
  });
  return [moments, plan, create] as unknown as readonly DynamicStructuredTool[];
}
