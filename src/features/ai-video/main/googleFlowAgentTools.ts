import { tool, type DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { GOOGLE_FLOW_IMAGE_TOOL, GOOGLE_FLOW_STATUS_TOOL, GOOGLE_FLOW_VIDEO_TOOL, googleFlowImageInput, googleFlowVideoInput } from './googleFlowVideo';

export interface GoogleFlowToolTarget {
  getGoogleFlowStatus(input: Record<string, never>, signal?: AbortSignal): Promise<unknown>;
  generateGoogleFlowVideo(input: z.input<typeof googleFlowVideoInput>, signal?: AbortSignal): Promise<unknown>;
  generateGoogleFlowImage(input: z.input<typeof googleFlowImageInput>, signal?: AbortSignal): Promise<unknown>;
}

/** Google Flow as the in-app agent sees it, wrapped so that stopping the chat also stops the request. */
export function createGoogleFlowAgentTools(flow: GoogleFlowToolTarget): DynamicStructuredTool[] {
  const flowStatus = tool(async (_args, config) => JSON.stringify(await flow.getGoogleFlowStatus({}, config?.signal)), {
    name: GOOGLE_FLOW_STATUS_TOOL,
    description: 'Check Google Flow CLI installation, Chrome login status, remaining Flow credits, and active video/image models. Read-only and spends 0 credits.',
    schema: z.object({}).strict()
  });
  const flowVideo = tool(async (args, config) => JSON.stringify(await flow.generateGoogleFlowVideo(args, config?.signal)), {
    name: GOOGLE_FLOW_VIDEO_TOOL,
    description: 'Generate a video using Google Flow credits via gflow-cli (veo-lite, veo-lite-lp 0-credit Ultra tier, or omni-1.2) and import it into the active project. Supports text-to-video, start/end frames, reference images, or continueTimeline. Requires approval.',
    schema: googleFlowVideoInput
  });
  const flowImage = tool(async (args, config) => JSON.stringify(await flow.generateGoogleFlowImage(args, config?.signal)), {
    name: GOOGLE_FLOW_IMAGE_TOOL,
    description: 'Generate a reference image in Google Flow using 0 Flow credits (Nano Banana 2.1 / 2 Lite / Pro / 3 daily quota) and import it into the active project. Requires approval.',
    schema: googleFlowImageInput
  });
  return [flowStatus, flowVideo, flowImage] as unknown as DynamicStructuredTool[];
}
