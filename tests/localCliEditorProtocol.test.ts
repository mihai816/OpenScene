import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { VISUAL_EVIDENCE_METADATA_KEY } from '../src/main/agentChatMessageMetadata';
import { buildCliEditorRequest, parseCliEditorResponse } from '../src/main/localCliEditorProtocol';
import { createAgentChatTools, toolsForAgentInteractionMode } from '../src/main/agentChatTools';
import { OpenVideoMcpServer } from '../src/main/openVideoMcpServer';

const tools = [tool(async () => 'timeline', { name: 'getProjectTimeline', description: 'Read saved project.', schema: z.object({ projectId: z.string().min(1) }).strict() })];
describe('CLI project editor protocol', () => {
  it('filters proposal-only tools in the CLI catalog and rejects a returned hidden action', async () => {
    const catalog = await createAgentChatTools(new OpenVideoMcpServer());
    const allowed = toolsForAgentInteractionMode(catalog, 'proposal-only');
    const request = buildCliEditorRequest([new HumanMessage('Show a proposal')], allowed);
    expect(request.text).toContain('getProjectTimeline');
    expect(allowed.map(tool => tool.name)).not.toContain('createProjectEdit');
    expect(allowed.map(tool => tool.name)).not.toContain('exportProjectVideo');
    expect(allowed.map(tool => tool.name)).not.toContain('startShortsSelection');
    expect(allowed.map(tool => tool.name)).not.toContain('getGoogleFlowStatus');
    expect(() => parseCliEditorResponse(JSON.stringify({
      type: 'tool_calls', calls: [{ name: 'createProjectEdit', args: {} }]
    }), allowed)).toThrow('unregistered');
  });

  it('serializes the real registered editing catalog within the request budget without running tools', async () => {
    const catalog = await createAgentChatTools(new OpenVideoMcpServer());
    const request = buildCliEditorRequest([new HumanMessage('Inspect the current video')], catalog);
    expect(request.text).toContain('watchProjectVideo');
    expect(request.text).toContain('transcribeProjectVideoRange');
    expect(request.text.length).toBeLessThan(384 * 1024);
  });
  it('preserves scoped system instructions, tool call correlation and real tool evidence', () => {
    const request = buildCliEditorRequest([
      new SystemMessage('Active projectId=project-1. Require approval before editing.'),
      new HumanMessage('Analyze my video'),
      new AIMessage({ content: '', tool_calls: [{ id: 'old-call', name: 'getProjectTimeline', args: { projectId: 'project-1' } }] }),
      new ToolMessage({ content: '{"durationMs":9000,"transcript":"real words"}', tool_call_id: 'old-call', name: 'getProjectTimeline' })
    ], tools);
    expect(request.text).toContain('projectId=project-1');
    expect(request.text).toContain('Require approval');
    expect(request.text).toContain('real words');
    expect(request.text).toContain('old-call');
    expect(request.text).toContain('projectId');
    expect(request.text).not.toContain('cannot inspect files, invoke editor tools');
  });
  it('keeps actual frame attachments out of the text and associates each with its timestamp', () => {
    const request = buildCliEditorRequest([new HumanMessage({ content: [
      { type: 'text', text: 'Source timestamp: 1234 ms' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } }
    ] })], tools);
    expect(request.images).toEqual([{ mediaType: 'image/jpeg', data: 'aGVsbG8=' }]);
    expect(request.text).toContain('1234 ms');
    expect(request.text).toContain('Attached image 1');
    expect(request.text).not.toContain('aGVsbG8=');
    expect(() => buildCliEditorRequest([new HumanMessage({ content: [{ type: 'image_url', image_url: 'https://untrusted/image' }] })], tools)).toThrow('inline');
  });
  it('validates registered tool names and arguments before producing fresh graph call IDs', () => {
    const json = JSON.stringify({ type: 'tool_calls', calls: [{ name: 'getProjectTimeline', args: { projectId: 'project-1' } }] });
    const first = parseCliEditorResponse(json, tools);
    expect(first.tool_calls).toMatchObject([{ name: 'getProjectTimeline', args: { projectId: 'project-1' } }]);
    expect(parseCliEditorResponse(json, tools).tool_calls?.[0]?.id).not.toBe(first.tool_calls?.[0]?.id);
    expect(() => parseCliEditorResponse(json.replace('getProjectTimeline', 'shell'), tools)).toThrow('registered');
    expect(() => parseCliEditorResponse(json.replace('"project-1"', '42'), tools)).toThrow('arguments');
    expect(() => parseCliEditorResponse('{"type":"tool_calls","calls":[]}', tools)).toThrow();
    expect(() => parseCliEditorResponse(JSON.stringify({ type: 'tool_calls', calls: [
      { name: 'getProjectTimeline', args: { projectId: 'project-1' } }, { name: 'shell', args: {} }
    ] }), tools)).toThrow('registered');
    expect(() => parseCliEditorResponse('```json\n{"type":"tool_calls"}\n```', tools)).toThrow();
  });
  it('fails visibly on excessive evidence instead of dropping scope or silently truncating images', () => {
    expect(() => buildCliEditorRequest([new HumanMessage('x'.repeat(400 * 1024))], tools)).toThrow('context transfer');
    expect(() => buildCliEditorRequest([new HumanMessage({ content: Array.from({ length: 65 }, () => ({
      type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' }
    })) })], tools)).toThrow('Too much visual evidence');
  });
  const look = (name: string, frames: number, bytes = 5) => new HumanMessage({
    additional_kwargs: { [VISUAL_EVIDENCE_METADATA_KEY]: true },
    content: Array.from({ length: frames }, (_, index) => [
      { type: 'text' as const, text: `${name} ${index} ms` },
      { type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${Buffer.alloc(bytes, name).toString('base64')}` } }
    ]).flat()
  });
  it('keeps a long chat going by sending the newest looks and saying which older ones are gone', () => {
    const chat = [new HumanMessage('Fix my reel'), ...['a', 'b', 'c', 'd', 'e'].map(name => look(name, 16))];
    const request = buildCliEditorRequest(chat, tools);
    const sent = request.images.map(image => Buffer.from(image.data, 'base64').toString()[0]).join('');
    expect(sent).toBe('b'.repeat(16) + 'c'.repeat(16) + 'd'.repeat(16) + 'e'.repeat(16));
    expect(request.text.match(/Image not attached/gu)).toHaveLength(16);
    expect(request.text).toMatch(/a 15 ms\\n\[Image not attached/u);
    expect(request.text).toMatch(/b 0 ms\\n\[Attached image 1;/u);
    expect(request.text).toContain('Fix my reel');
    expect(buildCliEditorRequest(chat.slice(0, 5), tools).text).not.toContain('Image not attached');
  });
  it('checks 25 clips in two rounds, as one real chat did, and asks for notes on each clip before its images go', () => {
    const round = (name: string, clips: number) => Array.from({ length: clips }, () => look(name, 4));
    const first = buildCliEditorRequest([new HumanMessage('Include every exercise'), ...round('a', 13)], tools);
    expect(first.images).toHaveLength(52);
    expect(first.text).toContain('Only the newest 64 images fit');
    expect(first.text).toContain('what each clip you just saw shows');
    const second = buildCliEditorRequest([new HumanMessage('Include every exercise'), ...round('a', 13), new AIMessage('002-seg01: bench press, 0:04 to 0:20'), ...round('b', 12)], tools);
    expect(second.images).toHaveLength(64);
    expect(second.images.filter(image => Buffer.from(image.data, 'base64').toString().startsWith('b'))).toHaveLength(48);
    expect(second.text).toContain('002-seg01: bench press, 0:04 to 0:20');
  });
  it('makes room by size too, never skips a middle look, and still fails when the newest look alone is too much', () => {
    const megabyte = 1024 * 1024;
    const request = buildCliEditorRequest([look('a', 1), look('b', 10, 2 * megabyte), look('c', 10, megabyte)], tools);
    expect(request.images).toHaveLength(10);
    expect(request.text.match(/Image not attached/gu)).toHaveLength(11);
    expect(() => buildCliEditorRequest([look('a', 1), look('b', 65)], tools)).toThrow('Too much visual evidence');
  });
  it('retains final-answer text and leaves plain JSON utility output unchanged when no tools are bound', () => {
    expect(parseCliEditorResponse('{"type":"message","text":"Checked 9 seconds."}', tools).content).toBe('Checked 9 seconds.');
    expect(parseCliEditorResponse('Checked 9 seconds.', tools).content).toBe('Checked 9 seconds.');
    // Shapes Claude Haiku really sent. Each used to end the turn as text.
    const wrapped = '{"type":"tool_calls","text":"Reading the timeline.","calls":[{"name":"getProjectTimeline","args":{"projectId":"project-1"}}]}';
    for (const reply of [`<invoke_tool>\n${wrapped}\n</invoke_tool>`, `<invoke_json>\n${wrapped}`, `I'll check the clip first.\n\n\`\`\`json\n${wrapped}\n\`\`\``]) {
      expect(parseCliEditorResponse(reply, tools).tool_calls).toMatchObject([{ name: 'getProjectTimeline', args: { projectId: 'project-1' } }]);
    }
    for (const answer of [`The subtitle says ${wrapped} and I left it alone.`, 'Broken: {"type":"tool_calls","calls":[', `Two: ${wrapped} ${wrapped}`]) {
      expect(parseCliEditorResponse(answer, tools)).toMatchObject({ content: answer, tool_calls: [] });
    }
    expect(parseCliEditorResponse('{"candidates":[]}', []).content).toBe('{"candidates":[]}');
  });
});
