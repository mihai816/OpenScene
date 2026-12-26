/** Tools whose result is one saved child edit the user can open. */
export const CHILD_EDIT_TOOL_NAMES: ReadonlySet<string> = new Set(['createProjectEdit', 'renderHyperframesTitle', 'captionProjectEdit', 'removeProjectPauses', 'freezeProjectFrame']);

/** Explicit local capabilities that can share consent within a conversation. */
export type AgentApprovalGroup = 'transcription' | 'timeline-edit';
export const TIMELINE_APPROVAL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'addClipToTimeline', 'connectTimelineClips', 'trimTimelineClip', 'removeTimelineClip',
  'splitTimelineClip', 'updateClipEffects', 'addTimelineTitle', 'removeTimelineTitle',
  'setTimelineTransition', 'editProject', 'createProjectEdit'
]);
export function agentApprovalGroup(toolName: string): AgentApprovalGroup | undefined {
  // Both hand the same thing to the chat model: words spoken in this project.
  if (toolName === 'transcribeProjectVideoRange' || toolName === 'readProjectTranscript') return 'transcription';
  return TIMELINE_APPROVAL_TOOL_NAMES.has(toolName) ? 'timeline-edit' : undefined;
}
