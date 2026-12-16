/** Stable, portable identifiers for app-owned resource and facility icons. */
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

export type ResourceIconCode = typeof resourceIconCodes[number];

export function isResourceIconCode(value: unknown): value is ResourceIconCode {
  return typeof value === 'string' && (resourceIconCodes as readonly string[]).includes(value);
}
