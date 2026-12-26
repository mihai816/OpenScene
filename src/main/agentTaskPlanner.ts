import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { AgentChatPlanInput } from '../shared/agentChat';
import { AGENT_TASK_PLAN_PROMPT, AGENT_TASK_PLAN_SCHEMA, describeProjectForPlan, parseAgentTaskPlan, type AgentPlannedTask } from '../shared/agentTaskPlan';
import type { AgentChatModelFactory } from './agentChatGraph';
import { isLocalOllamaEditModel } from './ollamaDiscovery';
import type { ProjectStore } from './projectStore';

const MAX_REQUEST_LENGTH = 32_000;
const bounded = (value: unknown, limit: number): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;

/** Splits a request into one task per editing focus. It has no tools, so it cannot change a project. */
export class AgentTaskPlanner {
  private readonly active = new Map<string, AbortController>();

  constructor(private readonly projects: Pick<ProjectStore, 'open'>, private readonly createModel: AgentChatModelFactory) {}

  cancel(conversationId: string): void { this.active.get(conversationId)?.abort(); }

  async plan(input: AgentChatPlanInput): Promise<readonly AgentPlannedTask[]> {
    if (!input || !bounded(input.conversationId, 256) || !bounded(input.projectId, 256) || !bounded(input.modelId, 512)) throw new Error('Open a project before planning steps.');
    if (!bounded(input.text, MAX_REQUEST_LENGTH)) throw new Error('Write a request of up to 32,000 characters.');
    if (this.active.has(input.conversationId)) throw new Error('A plan is already being made.');
    const controller = new AbortController(), { signal } = controller;
    this.active.set(input.conversationId, controller);
    try {
      const project = await this.projects.open(input.projectId);
      if (!project) throw new Error('Project not found.');
      const model = this.createModel({ modelId: input.modelId, openAiAuthMode: input.openAiAuthMode, reasoningEffort: input.reasoningEffort, ollamaBaseUrl: input.ollamaBaseUrl });
      const messages = [new SystemMessage(AGENT_TASK_PLAN_PROMPT), new HumanMessage(`${describeProjectForPlan(project.timeline, project.assets)}\n\nRequest: ${input.text}`)];
      const local = isLocalOllamaEditModel(input.modelId, input.ollamaBaseUrl, input.openAiAuthMode);
      for (let attempt = 0; attempt < 2; attempt++) {
        signal.throwIfAborted();
        const reply = await model.invoke(messages, { signal, ...(local ? { localOllamaJsonSchema: AGENT_TASK_PLAN_SCHEMA } : {}) });
        signal.throwIfAborted();
        const tasks = parseAgentTaskPlan(reply.text);
        if (tasks?.length === 0) throw new Error('No editing steps were found in that request. Describe the changes you want, or set Focus to Everything.');
        if (tasks) return tasks;
      }
      throw new Error('The model did not return a usable plan. Try again, or set Focus to Everything.');
    } finally { this.active.delete(input.conversationId); }
  }
}
