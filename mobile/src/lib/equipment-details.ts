import { isResourceIconCode, type ResourceIconCode } from '../../../packages/contracts/src/resource-icons';
import type { CampusEquipmentDetails, CampusResourceHolding, CampusResourceType, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { browserCalendarDay } from './browser-temporal';
import { campusPlaceLabel } from './campus-place-label';
import { resourceQuantityLabel, resourceTagLabel, workspaceDateLabel } from './workspace-labels';

const categoryIcons = {
  computer: 'computer', display: 'display', tablet: 'tablet', lab_equipment: 'lab',
  furniture: 'furniture', vehicle: 'transport', network: 'network', safety: 'medical',
} as const satisfies Record<Exclude<CampusResourceType['category'], 'other'>, ResourceIconCode>;

const specificIcons: ReadonlyArray<readonly [ResourceIconCode, RegExp]> = [
  ['projector', /\bprojector\b/i],
  ['printer', /\bprinter\b/i],
  ['microphone', /\bmicrophone\b/i],
  ['fire', /\bfire extinguisher\b/i],
  ['refrigeration', /\b(fridge|refrigerator|freezer)\b/i],
  ['lighting', /\b(lighting|light bulbs?|lamps?)\b/i],
  ['fan', /\b(fans?|ventilation)\b/i],
  ['water', /\b(plumbing|water|leak|pipes?)\b/i],
  ['washroom', /\b(toilet|washroom)\b/i],
];

const fallbackIcons: ReadonlyArray<readonly [ResourceIconCode, RegExp]> = [
  ['music', /\b(piano|guitar|drum|music stand)\b/i],
  ['audio', /\b(speaker|mixer|amplifier)\b/i],
  ['computer', /\b(computer|laptop|desktop|pc|workstation)\b/i],
  ['display', /\b(monitor|display|screen)\b/i],
  ['tablet', /\b(tablet|ipad)\b/i],
  ['lab', /\b(microscope|centrifuge|analytical balance|lab equipment)\b/i],
  ['furniture', /\b(chair|table|desk|easel|shelf|cabinet)\b/i],
  ['transport', /\b(bus|van|vehicle)\b/i],
  ['network', /\b(router|ethernet|network switch|access point)\b/i],
  ['medical', /\b(first aid|defibrillator|aed)\b/i],
  ['grounds', /\b(garden|grounds|lawn|plants?)\b/i],
  ['door', /\b(door|gate)\b/i],
];

export function equipmentIcon(category: CampusResourceType['category'] | undefined, typeName: string, override?: ResourceIconCode | null, fallback: ResourceIconCode = 'equipment') {
  if (isResourceIconCode(override)) return `resource-${override}` as const;
  const specific = specificIcons.find(([, pattern]) => pattern.test(typeName))?.[0];
  const fromCategory = category && category !== 'other' ? categoryIcons[category] : undefined;
  const fromName = fallbackIcons.find(([, pattern]) => pattern.test(typeName))?.[0];
  return `resource-${specific ?? fromCategory ?? fromName ?? fallback}` as const;
}

export const resourceIconLabels = {
  equipment: 'Equipment',
  computer: 'Computer',
  display: 'Display',
  tablet: 'Tablet',
  projector: 'Projector',
  printer: 'Printer',
  camera: 'Camera',
  video: 'Video equipment',
  network: 'Network',
  power: 'Electrical',
  lighting: 'Lighting',
  fan: 'Ventilation',
  lab: 'Lab equipment',
  medical: 'First aid',
  clinical: 'Clinical equipment',
  fire: 'Fire safety',
  security: 'Security',
  access: 'Keys and access',
  door: 'Door',
  furniture: 'Furniture',
  seating: 'Seating',
  beds: 'Beds',
  dining: 'Kitchen and dining',
  refrigeration: 'Refrigeration',
  laundry: 'Laundry',
  water: 'Water and plumbing',
  washroom: 'Washroom',
  cleaning: 'Cleaning',
  tools: 'Tools',
  music: 'Musical instruments',
  microphone: 'Microphone',
  audio: 'Audio equipment',
  library: 'Library',
  classroom: 'Classroom',
  sport: 'Sports',
  fitness: 'Fitness',
  transport: 'Vehicle',
  cycle: 'Bicycle',
  grounds: 'Grounds and garden',
  building: 'Building',
} satisfies Record<ResourceIconCode, string>;

export const equipmentTextFields = [
  ['serial_number', 'Serial number'],
  ['manufacturer', 'Manufacturer'],
  ['model_name', 'Model'],
] as const;
export const equipmentDateFields = [
  ['next_inspection_on', 'Next inspection'],
  ['expires_on', 'Expiry date'],
  ['warranty_ends_on', 'Warranty ends'],
  ['maintenance_contract_ends_on', 'Maintenance contract ends'],
] as const;
const fields = [...equipmentTextFields, ...equipmentDateFields];

export function equipmentDetailsBody(
  previous: CampusEquipmentDetails,
  draft: CampusEquipmentDetails,
  tracking: CampusResourceType['tracking_mode'],
) {
  const body: CampusEquipmentDetails = {};
  for (const [key] of equipmentTextFields) {
    const value = draft[key]?.trim() || null;
    if (value && (value.length > 120 || value.includes(String.fromCharCode(0)))) {
      throw new Error('Use up to 120 characters for each equipment detail.');
    }
    if (key === 'serial_number' && value && tracking === 'pooled') {
      throw new Error('Clear the individual serial number before using pooled tracking.');
    }
    if (value !== (previous[key] ?? null)) body[key] = value;
  }
  for (const [key, label] of equipmentDateFields) {
    const value = draft[key] || null;
    if (value && (!browserCalendarDay(value) || value.startsWith('0000-'))) throw new Error('Choose a valid date for ' + label.toLowerCase() + '.');
    if (value !== (previous[key] ?? null)) body[key] = value;
  }
  return body;
}

export function confirmsEquipmentDetails(result: Record<string, unknown>, request: Record<string, unknown>) {
  return fields.every(([key]) => !(key in request) || result[key] === request[key]);
}

export function equipmentMaintenanceSummary(item: CampusEquipmentDetails, locale?: string | null) {
  return [
    item.next_inspection_on ? 'Inspection ' + workspaceDateLabel(item.next_inspection_on, { locale }) : '',
    item.expires_on ? 'Expires ' + workspaceDateLabel(item.expires_on, { locale }) : '',
  ].filter(Boolean).join(' · ');
}

export function equipmentCatalogueRows(
  catalogue: { spaces: readonly InstitutionSetup['spaces'][number][]; campuses: readonly { id: string; name: string; format_locale?: string | null }[]; school?: { operating_locale?: string | null }; resource_types?: readonly CampusResourceType[] },
  holdings: readonly CampusResourceHolding[],
  search: string,
) {
  const codes = new Map(catalogue.resource_types?.map(type => [type.id, type.code]));
  const places = new Map(catalogue.spaces.map(place => [place.id, place]));
  const campuses = new Map(catalogue.campuses.map(campus => [campus.id, campus]));
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return holdings.flatMap(item => {
    const place = item.space_id ? places.get(item.space_id) : undefined;
    const campus = campuses.get(item.campus_id);
    const location = place?.campus_id === item.campus_id
      ? campusPlaceLabel(place, catalogue.spaces, catalogue.campuses)
      : [campus?.name, item.space_id ? 'Room unavailable' : 'Campus inventory'].filter(Boolean).join(' › ');
    const tag = resourceTagLabel(item.asset_tag);
    const searchable = [item.name, item.resource_type_name, codes.get(item.resource_type_id), tag, item.serial_number, item.manufacturer, item.model_name, location].join(' ').toLowerCase();
    if (!terms.every(term => searchable.includes(term))) return [];
    const maintenance = equipmentMaintenanceSummary(item, campus?.format_locale ?? catalogue.school?.operating_locale);
    const details = [resourceQuantityLabel(item.quantity, item.unit_label), item.resource_type_name, tag, maintenance];
    const shortLocation = place?.campus_id === item.campus_id ? place.name : item.space_id ? 'Room unavailable' : 'Campus inventory';
    return [{ item, location, shortLocation, maintenance, campusName: campus?.name, detail: [details.filter(Boolean).join(' · '), location].join('\n') }];
  });
}

/** The catalogue is institution-wide. Only equipment records are scoped to a campus. */
export function resourceTypeRows(types: readonly CampusResourceType[], query: string, importedIds?: ReadonlySet<string>) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return types.filter(type => {
    if (importedIds && !importedIds.has(type.id)) return false;
    const text = [type.name, type.code, type.category.replaceAll('_', ' '), type.tracking_mode, type.unit_label].join(' ').toLowerCase();
    return terms.every(term => text.includes(term));
  });
}
