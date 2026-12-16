import { z } from 'zod';
import { campusSpaceKinds } from './campus-space-kinds.js';
import { resourceTypeCreate } from './resource-type.contracts.js';

const name = z.string().trim().min(2).max(160).refine(value => !value.includes('\0'), 'Names cannot contain null characters.');
const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/);
const space = z.strictObject({
  name, code, kind: z.enum(campusSpaceKinds), parent_code: code.nullable(),
  capacity: z.number().int().min(1).max(100000).nullable(),
});
const equipment = z.strictObject({
  name, resource_type_code: code, place_code: code.nullable(),
  quantity: z.number().int().min(1).max(1000000),
  asset_tag: z.string().trim().min(1).max(80).refine(value => !value.includes('\0')).nullable(),
});
const basis = { command_id: z.uuid(), campus_id: z.uuid() };
export const setupCsvSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...basis, kind: z.literal('spaces'), rows: z.array(space).min(1).max(100) }),
  z.strictObject({ ...basis, kind: z.literal('equipment'), rows: z.array(equipment).min(1).max(100) }),
  z.strictObject({ command_id: basis.command_id, kind: z.literal('resource_types'), rows: z.array(resourceTypeCreate.omit({ icon_code: true })).min(1).max(100) }),
]);
export type SetupCsv = z.infer<typeof setupCsvSchema>;
