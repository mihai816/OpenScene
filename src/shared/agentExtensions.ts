export const EXTERNAL_MCP_TOOL_NAMES: ReadonlySet<string> = new Set(['listMcpServerTools', 'callMcpServerTool']);

export const SKILL_NAME_MAX_LENGTH = 100;
export const SKILL_INSTRUCTIONS_MAX_LENGTH = 65536;

export type AgentExtensionSummary =
  | { readonly id: string; readonly kind: 'skill'; readonly name: string; readonly builtIn?: true; readonly description?: string;
      /** Present only on the skill a `read-skill` request asked for. */
      readonly instructions?: string }
  | { readonly id: string; readonly kind: 'mcp'; readonly name: string; readonly url: string };

export type AgentExtensionAction =
  | { readonly kind: 'list' }
  | { readonly kind: 'import-skill' }
  | { readonly kind: 'read-skill'; readonly id: string }
  /** Without an id, creates a skill; with one, replaces it. */
  | { readonly kind: 'save-skill'; readonly id?: string; readonly name: string; readonly instructions: string }
  | { readonly kind: 'add-mcp'; readonly name: string; readonly url: string }
  | { readonly kind: 'remove'; readonly id: string };
