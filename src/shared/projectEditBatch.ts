import { z } from 'zod';
const opaqueId = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
export const projectAssetImport = z.object({
  sourceProjectId: opaqueId,
  assetId: opaqueId,
  as: opaqueId
}).strict();
const keptRange = z.object({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() }).strict();
/** A fixed length around something that was seen. The editor does the arithmetic, which small models get wrong at the end of a video. */
const keptMoment = z.object({ aroundMs: z.number().int().nonnegative(), lengthMs: z.number().int().positive() }).strict()
  .describe('Keep lengthMs around the moment aroundMs. The editor works out exact times inside the timeline.');
/** One approved batch; all imported aliases resolve in main before operations run. */
export const projectEditInput = z.object({
  projectId: z.string().min(1),
  imports: z.array(projectAssetImport).min(1).max(32).optional(),
  operations: z.array(z.record(z.string(), z.unknown()).describe(
    'Each operation is a flat object with an action string and only its documented fields, for example {"action":"clip.trim","clipId":"existing-clip-id","edge":"right","atMs":12000}. Read getEditingCapabilities for action names, fields and examples.'
  )).min(1).max(64).describe('Supply operations or ranges, never both. Imports require operations.').optional(),
  ranges: z.array(z.union([keptRange, keptMoment])).min(1).max(32).optional(),
  exact: z.boolean().optional().describe('New cuts move up to a second to the nearest pause in speech, scene change or beat. true keeps every time as given: only when the user named the exact times.')
}).strict().refine(input => Boolean(input.operations) !== Boolean(input.ranges) && (!input.imports || Boolean(input.operations)));
export type ProjectAssetImport = z.infer<typeof projectAssetImport>;
export type ProjectEditRange = z.infer<typeof keptRange> | z.infer<typeof keptMoment>;

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu;
/** Small models sometimes drop or swap characters when they copy a long ID. Only a damaged copy of the open project's ID is repaired; a well-formed ID is never changed. */
export function repairProjectId(given: unknown, activeProjectId: string | undefined): string | null {
  return typeof given === 'string' && activeProjectId !== undefined && UUID.test(activeProjectId) && !UUID.test(given)
    && given.slice(0, 8).toLowerCase() === activeProjectId.slice(0, 8).toLowerCase() ? activeProjectId : null;
}

/** Exact times for every range. A moment sits in the middle, or as near to it as the timeline allows. */
export function resolveEditRanges(ranges: readonly ProjectEditRange[], timelineDurationMs: number): z.infer<typeof keptRange>[] {
  const end = Math.floor(timelineDurationMs);
  return ranges.map(range => {
    if (!('aroundMs' in range)) return range;
    if (range.aroundMs >= end) throw new Error(`The moment ${range.aroundMs} ms is after the end of the timeline, which is ${end} ms long.`);
    if (range.lengthMs > end) throw new Error(`The timeline is only ${end} ms long, so ${range.lengthMs} ms cannot be kept.`);
    const startMs = Math.max(0, Math.min(Math.round(range.aroundMs - range.lengthMs / 2), end - range.lengthMs));
    return { startMs, endMs: startMs + range.lengthMs };
  });
}
