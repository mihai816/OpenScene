import type { ApiResponse } from '../../../shared/models';

/** What a video shows, written in the background after it was added, from a few of its pictures. */
export const CLIP_NOTE_KINDS = ['action', 'pause', 'talking', 'other'] as const;
export type ClipNoteKind = typeof CLIP_NOTE_KINDS[number];
export type ClipNote = {
  readonly assetId: string;
  /** The exercise, place or thing in a few words. */
  readonly what: string;
  readonly kind: ClipNoteKind;
  readonly summary: string;
  readonly people: string;
  /** In the time of the file. */
  readonly moments: readonly { readonly atMs: number; readonly seen: string }[];
  readonly bestAtMs: number;
  readonly model: string;
  /** The user wrote what it shows, so no model may change it. */
  readonly corrected?: boolean;
};

export type ClipNotesSettings = {
  readonly enabled: boolean;
  /** Claude through Claude Code, or a local Ollama model that can see. */
  readonly modelId: string;
  readonly ollamaBaseUrl?: string;
  /**
   * Also use what is said. Off until the user turns it on: allowing pictures did not allow words, and a note
   * made with them can repeat them to whichever model the user chats with.
   */
  readonly speech?: true;
};
/** On real footage the smallest Claude model named far fewer activities correctly than this one. */
export const DEFAULT_CLIP_NOTES_SETTINGS: ClipNotesSettings = { enabled: true, modelId: 'local-cli:claude-code/sonnet' };
/** Longest text of `what` and `summary`. */
export const CLIP_NOTE_LENGTHS = { what: 60, summary: 220 } as const;

export const CLIP_NOTES_STATES = ['idle', 'working', 'busy', 'paused', 'stopped', 'off'] as const;
/** `busy` waits for the computer, `stopped` needs the user. */
export type ClipNotesState = typeof CLIP_NOTES_STATES[number];
export type ClipNotesStatus = {
  readonly state: ClipNotesState;
  /** Why it stopped. */
  readonly message?: string;
  /** Videos of this project: described, waiting for a turn, and neither. */
  readonly described: number;
  readonly queued: number;
  readonly missing: number;
  readonly current?: string;
  readonly notes: Readonly<Record<string, ClipNote>>;
  /** Videos that were looked at without a usable answer. */
  readonly failed: readonly string[];
};
export const CLIP_NOTES_ACTIONS = ['describe', 'again', 'pause', 'resume', 'now'] as const;
/** `describe` queues every video without a note, `again` also those with one that the user did not correct, `now` stops waiting for a quiet computer. */
export type ClipNotesAction = typeof CLIP_NOTES_ACTIONS[number];

export const CLIP_NOTES_CHANNELS = { settings: 'clip-notes:settings', saveSettings: 'clip-notes:save-settings', status: 'clip-notes:status', act: 'clip-notes:act', correct: 'clip-notes:correct' } as const;
export interface ClipNotesApi {
  getClipNotesSettings(): Promise<ApiResponse<ClipNotesSettings>>;
  saveClipNotesSettings(settings: ClipNotesSettings): Promise<ApiResponse<ClipNotesSettings>>;
  clipNotesStatus(projectId: string): Promise<ApiResponse<ClipNotesStatus>>;
  /** `assetId` limits `again` to one video. */
  clipNotesAct(projectId: string, action: ClipNotesAction, assetId?: string): Promise<ApiResponse<ClipNotesStatus>>;
  /** Replaces what a video shows with the user's own words. */
  clipNotesCorrect(projectId: string, assetId: string, what: string): Promise<ApiResponse<ClipNotesStatus>>;
}
