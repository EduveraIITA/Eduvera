import { z } from 'zod';

const identifier = z.string().uuid();
const latitude = z.number().finite().min(-85).max(85);
const longitude = z.number().finite().min(-180).max(180);
export const sceneMapAreaSchema = z.object({
  kind: z.literal('map_area'),
  idempotency_key: identifier,
  label: z.string().trim().min(1).max(160),
  research: z.object({ name: z.string().trim().min(3).max(120).regex(/^[^<>\p{Cc}\p{Cf}]+$/u), planUrl: z.string().max(500).optional() }).strict().optional(),
  boundary: z.array(z.object({ latitude, longitude }).strict()).min(3).max(48),
}).strict();
export type SceneMapBoundary = z.infer<typeof sceneMapAreaSchema>['boundary'];
export const sceneLocationSchema = z.object({
  id: z.string().regex(/^(node|way|relation)\/[0-9]+$/),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(500), latitude, longitude,
  bounds: z.object({ south: latitude, west: longitude, north: latitude, east: longitude }).strict().optional(),
  source: z.literal('OpenStreetMap'),
}).strict();
export type SceneLocation = z.infer<typeof sceneLocationSchema>;
export const sceneLookupSchema = z.object({
  idempotency_key: identifier, query: z.string().trim().min(4).max(120),
}).strict();
export const floorPlanTargetSchema = z.object({
  building_id: identifier, expected_building_revision: z.number().int().positive(),
  floor_id: identifier.optional(), expected_floor_revision: z.number().int().positive().optional(),
}).strict().superRefine((target, context) => {
  if (Boolean(target.floor_id) !== Boolean(target.expected_floor_revision))
    context.addIssue({ code: 'custom', path: ['floor_id'], message: 'Choose the exact current floor and its revision, or review a new floor.' });
});
export type FloorPlanTarget = z.infer<typeof floorPlanTargetSchema>;
export const floorPlanDiscoverySchema = z.object({
  idempotency_key: identifier,
  target: floorPlanTargetSchema,
  official_website: z.string().trim().min(1).max(240).optional(),
}).strict();
export const floorPlanDownloadSchema = floorPlanDiscoverySchema.extend({
  source_id: z.string().min(1).max(100).regex(/^[a-z0-9-]+$/u),
  rights_confirmed: z.literal(true),
});
export const indoorGuidanceSchema = z.object({
  idempotency_key: identifier,
  target: floorPlanTargetSchema,
  progress: z.object({
    rooms: z.number().int().min(0).max(40),
    unplaced_rooms: z.number().int().min(0).max(40),
    unplaced_items: z.number().int().min(0).max(1280),
    uncertain_counts: z.number().int().min(0).max(1280),
  }).strict().refine(progress => progress.unplaced_rooms <= progress.rooms),
}).strict();
export const sceneImportSchema = z.discriminatedUnion('kind', [
  sceneMapAreaSchema,
  z.object({ kind: z.literal('image'), idempotency_key: identifier, image_asset_id: identifier,
    label: z.string().trim().min(1).max(160), source_kind: z.enum(['aerial_image', 'site_plan']),
    instructions: z.string().trim().max(1000).default(''),
    purpose: z.literal('floor_plan').optional(), target: floorPlanTargetSchema.optional(),
  }).strict().superRefine((image, context) => {
    if (image.purpose === 'floor_plan' && (image.source_kind !== 'site_plan' || !image.target))
      context.addIssue({ code: 'custom', path: ['target'], message: 'Choose a mapped building and a floor-plan image for indoor tracing.' });
    if (image.purpose !== 'floor_plan' && image.target)
      context.addIssue({ code: 'custom', path: ['target'], message: 'A building target belongs only to a floor-plan import.' });
  }),
  z.object({ kind: z.literal('location'), idempotency_key: identifier, location: sceneLocationSchema,
    radius_metres: z.number().int().min(100).max(1200).default(400) }).strict(),
  z.object({ kind: z.literal('markup'), idempotency_key: identifier, text: z.string().min(1).max(48_000), label: z.string().trim().min(1).max(160) }).strict(),
  z.object({ kind: z.literal('geojson'), idempotency_key: identifier,
    text: z.string().max(2 * 1024 * 1024), label: z.string().trim().min(1).max(160),
    attribution: z.string().trim().min(1).max(500), rights_confirmed: z.literal(true) }).strict(),
]);
export type SceneImportInput = z.infer<typeof sceneImportSchema>;
