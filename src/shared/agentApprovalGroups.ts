/** Tools whose result is one saved child edit the user can open. */
export const CHILD_EDIT_TOOL_NAMES: ReadonlySet<string> = new Set(['createProjectEdit', 'renderHyperframesTitle', 'captionProjectEdit', 'removeProjectPauses', 'freezeProjectFrame', 'followProjectSubject', 'createReel']);

/** Explicit local capabilities that can share consent within a conversation. */
export type AgentApprovalGroup = 'transcription' | 'timeline-edit';
export const TIMELINE_APPROVAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'addClipToTimeline', 'connectTimelineClips', 'trimTimelineClip', 'removeTimelineClip',
  'splitTimelineClip', 'updateClipEffects', 'addTimelineTitle', 'removeTimelineTitle',
  'setTimelineTransition', 'editProject', 'createProjectEdit', 'createReel'
]);
/**
 * What full access runs without asking: local work on the open project family.
 * An allow list, so a tool added later asks until someone decides otherwise.
 * Paid generation, external MCP servers and tools that download software are left out on purpose.
 */
export const FULL_ACCESS_TOOL_NAMES: ReadonlySet<string> = new Set([
  ...TIMELINE_APPROVAL_TOOL_NAMES, 'captionProjectEdit', 'removeProjectPauses', 'freezeProjectFrame', 'followProjectSubject', 'transcribeProjectVideoRange', 'readProjectTranscript', 'exportSpeechSubtitles', 'saveProjectBrandStyle',
  'createShortsProjects', 'exportShortsVideos', 'exportProjectVideo'
]);
/** These send a transcript to the selected model, so full access covers them only when that model is local. */
export const FULL_ACCESS_LOCAL_MODEL_TOOL_NAMES: ReadonlySet<string> = new Set(['startShortsSelection', 'createAutoClipShorts']);
export function agentApprovalGroup(toolName: string): AgentApprovalGroup | undefined {
  // Both hand the same thing to the chat model: words spoken in this project.
  if (toolName === 'transcribeProjectVideoRange' || toolName === 'readProjectTranscript') return 'transcription';
  return TIMELINE_APPROVAL_TOOL_NAMES.has(toolName) ? 'timeline-edit' : undefined;
}
