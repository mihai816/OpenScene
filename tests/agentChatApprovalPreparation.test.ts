import { describe, expect, it } from 'vitest';
import { prepareProjectForAgentApproval, prepareProjectForAgentSend, resolveAgentChatInteractionMode } from '../src/shared/agentChat';

describe('actual approval preparation policy', () => {
  it('resolves proposal-only intent before preparing a dirty timeline', async () => {
    const prepare = async () => { throw new Error('Proposal-only must not save the project.'); };
    const mode = resolveAgentChatInteractionMode('project-tools', 'Show me the proposed trim payload only. Do not apply it.');
    expect(mode).toBe('proposal-only');
    expect(resolveAgentChatInteractionMode('proposal-only', 'Trim this to 15 seconds')).toBe('proposal-only');
    expect(resolveAgentChatInteractionMode('project-tools', 'Apply the draft to a new child')).toBe('project-tools');
    expect(await prepareProjectForAgentSend(mode, prepare)).toBe(true);
    expect(await prepareProjectForAgentApproval('createProjectEdit', 'approve', prepare, mode)).toBe(true);
  });

  it.each(['approve', 'always'] as const)('preserves existing ordinary MCP %s preparation', async (decision) => {
    let dirty = true, saveIpcCalls = 0;
    expect(await prepareProjectForAgentApproval('trimTimelineClip', decision, async () => { saveIpcCalls++; dirty = false; return true; })).toBe(true);
    expect(saveIpcCalls).toBe(1);
    expect(dirty).toBe(false);
  });

  it('never saves on denial, including an ordinary MCP tool', async () => {
    expect(await prepareProjectForAgentApproval('editProject', 'deny', async () => { throw new Error('A denied call must not prepare/write.'); })).toBe(true);
  });

  it('keeps ordinary MCP preparation failure as a failed approval precondition', async () => {
    expect(await prepareProjectForAgentApproval('editProject', 'approve', async () => false)).toBe(false);
    await expect(prepareProjectForAgentApproval('editProject', 'approve', async () => { throw new Error('save failed'); })).rejects.toThrow('save failed');
    expect(await prepareProjectForAgentApproval('editProject', 'approve')).toBe(true);
  });
});
