import { z } from 'zod';
const opaqueId = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
export const projectAssetImport = z.object({
  sourceProjectId: opaqueId,
  assetId: opaqueId,
  as: opaqueId
}).strict();
/** One approved batch; all imported aliases resolve in main before operations run. */
export const projectEditInput = z.object({
  projectId: z.string().min(1),
  imports: z.array(projectAssetImport).min(1).max(32).optional(),
  operations: z.array(z.record(z.string(), z.unknown()).describe(
    'Each operation is a flat object with an action string and only its documented fields, for example {"action":"clip.trim","clipId":"existing-clip-id","edge":"right","atMs":12000}. Read getEditingCapabilities for action names, fields and examples.'
  )).min(1).max(64).describe('Supply operations or ranges, never both. Imports require operations.').optional(),
  ranges: z.array(z.object({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() }).strict()).min(1).max(32).optional()
}).strict().refine(input => Boolean(input.operations) !== Boolean(input.ranges) && (!input.imports || Boolean(input.operations)));
export type ProjectAssetImport = z.infer<typeof projectAssetImport>;
