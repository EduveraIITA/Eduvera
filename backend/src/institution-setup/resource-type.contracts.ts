import { z } from 'zod';
// The backend build is self-contained. Contract tests check this list against the mobile wire catalogue.
export const resourceIconCodes = [
  'equipment',
  'computer',
  'display',
  'tablet',
  'projector',
  'printer',
  'camera',
  'video',
  'network',
  'power',
  'lighting',
  'fan',
  'lab',
  'medical',
  'clinical',
  'fire',
  'security',
  'access',
  'door',
  'furniture',
  'seating',
  'beds',
  'dining',
  'refrigeration',
  'laundry',
  'water',
  'washroom',
  'cleaning',
  'tools',
  'music',
  'microphone',
  'audio',
  'library',
  'classroom',
  'sport',
  'fitness',
  'transport',
  'cycle',
  'grounds',
  'building',
] as const;

const resourceTypeFields = {
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/),
  name: z.string().trim().min(2).max(120).refine(value => !value.includes('\0')),
  category: z.enum(['computer', 'display', 'tablet', 'lab_equipment', 'furniture', 'vehicle', 'network', 'safety', 'other']),
  tracking_mode: z.enum(['pooled', 'individual']),
  unit_label: z.string().trim().min(1).max(32).refine(value => !value.includes('\0')),
  is_active: z.boolean().default(true),
};

export const resourceTypeCreate = z.strictObject({ ...resourceTypeFields, icon_code: z.enum(resourceIconCodes).nullable().optional() });
export const resourceTypeUpdate = resourceTypeCreate.extend({ expected_revision: z.number().int().positive() });
export type ResourceTypeCreate = z.infer<typeof resourceTypeCreate>;
