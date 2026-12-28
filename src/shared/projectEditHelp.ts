import type { z } from 'zod';
import type { ProjectEditRange } from './projectEditBatch';
import { EDITOR_OPERATION_EXAMPLES, EDITOR_OPERATION_FIELDS, EDITOR_OPERATION_NAMES, type EditorOperationIssue } from './editorOperations';
import { clipTimelineEndMs } from './timelineClipGeometry';
import { timelineDurationMs } from './timelineLogic';
import type { TimelineDocument } from './timelineTypes';
import { trackIsHidden } from './trackVisibility';

type OperationName = keyof typeof EDITOR_OPERATION_FIELDS;

/** A rejected edit, described so the model that wrote it can correct it. Nothing was saved. */
export interface ProjectEditRejection {
  readonly success: false;
  readonly error: string;
  readonly validation: { readonly phase: 'pre-write'; readonly issue?: EditorOperationIssue };
  readonly help: {
    readonly fix: string;
    readonly example: Readonly<Record<string, unknown>>;
    /** Current IDs and times, so a wrong ID can be corrected without another lookup. */
    readonly timeline?: ReturnType<typeof timelineOutline>;
  };
}

const OUTLINE_LIMIT = 40;

function timelineOutline(timeline: TimelineDocument) {
  let room = OUTLINE_LIMIT;
  const titles = timeline.titles ?? [];
  return {
    durationMs: timelineDurationMs(timeline),
    tracks: timeline.tracks.map(track => {
      const clips = track.clips.slice(0, room);
      room -= clips.length;
      return { trackId: track.id, kind: track.kind, ...(trackIsHidden(track) ? { hidden: true } : {}),
        clips: clips.map(clip => ({ clipId: clip.id, assetId: clip.assetId, startMs: clip.timelineStartMs, endMs: clipTimelineEndMs(clip) })),
        ...(clips.length < track.clips.length ? { clipsNotListed: track.clips.length - clips.length } : {}) };
    }),
    ...(timeline.titlesHidden ? { titlesHidden: true } : {}),
    titles: titles.slice(0, OUTLINE_LIMIT).map(title => ({ titleId: title.id, text: title.text.slice(0, 40), startMs: title.timelineStartMs, endMs: title.timelineEndMs })),
    ...(titles.length > OUTLINE_LIMIT ? { titlesNotListed: titles.length - OUTLINE_LIMIT } : {})
  };
}

function operationName(operation: Readonly<Record<string, unknown>> | undefined): OperationName | undefined {
  const action = operation?.action;
  return typeof action === 'string' && Object.hasOwn(EDITOR_OPERATION_FIELDS, action) ? action as OperationName : undefined;
}

function operationExample(name: OperationName | undefined): Readonly<Record<string, unknown>> {
  if (!name) return EDITOR_OPERATION_EXAMPLES['clip.trim']!;
  return EDITOR_OPERATION_EXAMPLES[name]
    ?? { action: name, ...Object.fromEntries(EDITOR_OPERATION_FIELDS[name].map(field => [field, `<${field}>`])) };
}

/** Example fields the operation left out. Models often forget the new ID, and "use a unique id" alone does not say it is missing. */
function missingFields(operation: Readonly<Record<string, unknown>> | undefined): string {
  const name = operationName(operation);
  const missing = name && EDITOR_OPERATION_EXAMPLES[name] ? Object.keys(EDITOR_OPERATION_EXAMPLES[name]).filter(key => operation![key] === undefined) : [];
  return missing.length ? ` This operation has no ${missing.join(' or ')}; the example shows ${missing.length > 1 ? 'them' : 'it'}.` : '';
}

function fixFor(error: string, issue: EditorOperationIssue | undefined, operation: Readonly<Record<string, unknown>> | undefined): string {
  const name = operationName(operation);
  switch (issue?.code) {
    case 'missing_action':
      return `Every operation needs an "action" string that names the edit, with its other fields beside it at the same level. Actions: ${EDITOR_OPERATION_NAMES.join(', ')}.`;
    case 'unknown_action':
      return `${JSON.stringify(operation?.action).slice(0, 80)} is not an action. Actions: ${EDITOR_OPERATION_NAMES.join(', ')}.`;
    case 'unsupported_fields': {
      const extra = Object.keys(operation ?? {}).filter(key => !issue.allowed?.includes(key)).slice(0, 12);
      return `Remove ${extra.join(', ')} from this operation. "${name}" accepts only: ${issue.allowed?.join(', ')}.`;
    }
    case 'invalid_field':
      return `Correct ${issue.path}.${issue.allowed ? ` Allowed values: ${issue.allowed.join(', ')}.` : ''}${issue.expected ? ` Expected: ${issue.expected}.` : ''}${missingFields(operation)}`;
    default:
      return `${error}${missingFields(operation)} Use IDs and times from the timeline below. Times are milliseconds on the timeline.`;
  }
}

type Range = { readonly startMs: number; readonly endMs: number };

/** Name the range that does not fit, and offer one of the same length that does. */
function fixForRanges(error: string, ranges: readonly ProjectEditRange[], durationMs: number): { readonly fix: string; readonly example: { readonly ranges: readonly ProjectEditRange[] } } {
  const moment = ranges.find(range => 'aroundMs' in range && (range.aroundMs >= durationMs || range.lengthMs > durationMs));
  if (moment && 'aroundMs' in moment) return {
    fix: `${error} The timeline is ${durationMs} ms long. Use a moment before its end and a length no longer than it.`,
    example: { ranges: [{ aroundMs: Math.min(moment.aroundMs, Math.max(0, durationMs - 1)), lengthMs: Math.min(moment.lengthMs, durationMs) }] }
  };
  const late = ranges.find((range): range is Range => 'endMs' in range && range.endMs > durationMs);
  if (!late) return { fix: `${error} List ranges from earliest to latest, each starting at or after the end of the one before.`, example: { ranges: [{ startMs: 5000, endMs: 20000 }] } };
  const lengthMs = Math.min(late.endMs - late.startMs, durationMs);
  const fitting = { startMs: durationMs - lengthMs, endMs: durationMs };
  return {
    fix: `The range ${late.startMs} to ${late.endMs} ends after the timeline, which is only ${durationMs} ms long. ` +
      `The latest range of that length that fits is ${fitting.startMs} to ${fitting.endMs}.`,
    example: { ranges: [fitting] }
  };
}

export function rejectedProjectEdit(input: {
  readonly error: string;
  readonly timeline: TimelineDocument;
  readonly operations?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly ranges?: readonly ProjectEditRange[] | undefined;
  readonly operationIndex?: number | undefined;
  readonly issue?: EditorOperationIssue | undefined;
}): ProjectEditRejection {
  const { error, issue, operations } = input;
  const operation = input.operationIndex === undefined ? undefined : operations?.[input.operationIndex - 1];
  return {
    success: false, error,
    validation: { phase: 'pre-write', ...(issue ? { issue } : {}) },
    help: {
      ...(input.ranges ? fixForRanges(error, input.ranges, timelineDurationMs(input.timeline))
        : { fix: fixFor(error, issue, operation) + (operations && operations.length > 1
            ? ` None of the ${operations.length} operations were saved. Send all of them again together, with this one corrected.` : ''), example: operationExample(operationName(operation)) }),
      timeline: timelineOutline(input.timeline)
    }
  };
}

/** The arguments never matched the tool's shape, so no operation could be read. */
export function malformedProjectEdit(projectId: string, issues: readonly z.core.$ZodIssue[]): ProjectEditRejection {
  const details = issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ');
  return {
    success: false, error: `The edit has the wrong shape. ${details}`,
    validation: { phase: 'pre-write' },
    help: {
      fix: 'Send projectId with either "operations" (a JSON array of 1 to 64 objects, each with an "action") or "ranges" (a JSON array of whole-millisecond timeline ranges to keep, such as [{"startMs":5000,"endMs":20000}]). Never send both, and send arrays rather than text.',
      example: { projectId, operations: [EDITOR_OPERATION_EXAMPLES['clip.trim']] }
    }
  };
}
