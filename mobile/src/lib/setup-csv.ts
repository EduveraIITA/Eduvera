import { campusSpaceKinds, type CampusResourceType, type CampusSpaceKind, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import { parsePeopleDelimited } from '../../../packages/contracts/src/peopleBulkImport';
import { campusPlaceLabel } from './campus-place-label';
import type { NativePendingAction, NativePendingScope } from './native-pending-action';
import { resourceTypeBody } from './resources-policy';

export const setupCsvLimit = 64 * 1024;
export type SetupCsvKind = 'spaces' | 'equipment' | 'resource_types';
export const setupCsvColumns = {
  spaces: ['name', 'code', 'kind', 'parent_code', 'capacity'],
  equipment: ['name', 'resource_type_code', 'place_code', 'quantity', 'asset_tag'],
  resource_types: ['name', 'code', 'category', 'tracking_mode', 'unit_label', 'is_active'],
} as const;
type SpaceRow = { name: string; code: string; kind: CampusSpaceKind; parent_code: string | null; capacity: number | null };
type EquipmentRow = { name: string; resource_type_code: string; place_code: string | null; quantity: number; asset_tag: string | null };
type ResourceTypeRow = Omit<CampusResourceType, 'id' | 'school_id' | 'revision'>;
export type SetupCsvRows = { kind: 'spaces'; rows: SpaceRow[] } | { kind: 'equipment'; rows: EquipmentRow[] } | { kind: 'resource_types'; rows: ResourceTypeRow[] };
export function setupCsvTemplate(kind: SetupCsvKind) {
  return { name: `campus-${kind.replace('_', '-')}-template.csv`, text: setupCsvColumns[kind].join(',') + '\r\n' };
}

export function setupCsvPlaceLabeler(value: SetupCsvRows, data: Pick<InstitutionSetup, 'spaces'>, campusId: string) {
  const places = data.spaces.filter(place => place.campus_id === campusId);
  const ids = new Map(places.map(place => [place.code, place.id]));
  const proposed = value.kind === 'spaces' ? value.rows : [];
  for (const row of proposed) ids.set(row.code, `csv:${row.code}`);
  const combined = [...places, ...proposed.map(row => ({
    id: `csv:${row.code}`, name: row.name, code: row.code, campus_id: campusId,
    parent_space_id: row.parent_code ? ids.get(row.parent_code) ?? null : null,
  }))];
  const byCode = new Map(combined.map(place => [place.code, place]));
  return (code: string) => {
    const place = byCode.get(code);
    return place ? campusPlaceLabel(place, combined) : code;
  };
}

const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

function requiredCode(value: string) {
  const code = value.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) throw new Error('Use valid codes with letters, numbers, underscores or dashes.');
  return code;
}

function wholeNumber(value: string, maximum: number) {
  const result = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(result) || result < 1 || result > maximum) {
    throw new Error(`Enter a whole number between 1 and ${maximum.toLocaleString()}.`);
  }
  return result;
}

export function readSetupCsv(kind: SetupCsvKind, text: string): SetupCsvRows {
  if (new TextEncoder().encode(text).byteLength > setupCsvLimit || text.includes('\0')) throw new Error('Use a UTF-8 CSV of 64 KB or less.');
  const columns: readonly string[] = setupCsvColumns[kind];
  const source = parsePeopleDelimited(text, ',', 'data rows').map(row => row.map(value => String(value).trim()));
  while (source.length && !source[0]?.some(Boolean)) source.shift();
  const header = source.shift()?.map(value => value.toLowerCase()) ?? [];
  if (header.length !== columns.length || columns.some(value => !header.includes(value))) {
    throw new Error(`Use these CSV columns: ${columns.join(', ')}.`);
  }
  const records = source.flatMap((row, index) => {
    if (!row.some(Boolean)) return [];
    if (row.length !== header.length) throw new Error(`Row ${index + 2} has the wrong number of cells.`);
    return [{ line: index + 2, values: Object.fromEntries(header.map((key, position) => [key, row[position]!])) }];
  });
  if (!records.length || records.length > 100) throw new Error('Import between 1 and 100 rows.');
  const reformat = <T,>(row: typeof records[number], format: (values: Record<string, string>) => T) => {
    try {
      if (!row.values.name || row.values.name.length < 2 || row.values.name.length > 160) throw new Error('Enter a name of 2 to 160 characters.');
      return format(row.values);
    } catch (cause) { throw new Error(`Row ${row.line}: ${cause instanceof Error ? cause.message : 'Review this row.'}`); }
  };
  if (kind === 'spaces') return { kind, rows: records.map(row => reformat(row, values => {
    const kind = values.kind!.toLowerCase();
    if (!campusSpaceKinds.includes(kind as CampusSpaceKind)) throw new Error('Choose a supported place type.');
    return { name: values.name!, code: requiredCode(values.code!), kind: kind as CampusSpaceKind,
      parent_code: values.parent_code ? requiredCode(values.parent_code) : null,
      capacity: values.capacity ? wholeNumber(values.capacity, 100000) : null };
  })) };
  if (kind === 'resource_types') return { kind, rows: records.map(row => reformat(row, values => {
    const active = values.is_active!.toLowerCase();
    if (active && active !== 'true' && active !== 'false') throw new Error('Use true or false for is_active.');
    return resourceTypeBody({ name: values.name!, code: values.code!, category: values.category!.toLowerCase() || 'other',
      tracking_mode: values.tracking_mode!.toLowerCase() || 'individual', unit_label: values.unit_label || 'items', is_active: active !== 'false' });
  })) };
  return { kind, rows: records.map(row => reformat(row, values => {
    if (values.asset_tag!.length > 80) throw new Error('Use an asset tag of up to 80 characters.');
    return { name: values.name!, resource_type_code: requiredCode(values.resource_type_code!),
      place_code: values.place_code ? requiredCode(values.place_code) : null,
      quantity: wholeNumber(values.quantity!, 1000000), asset_tag: values.asset_tag || null };
  })) };
}

export function equipmentCsvText(rows: readonly EquipmentRow[]) {
  const lines = rows.map(row => setupCsvColumns.equipment.map(key => {
    const value = String(row[key] ?? '');
    return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  }).join(','));
  return setupCsvTemplate('equipment').text + lines.join('\r\n');
}

export function equipmentCsvTagConflicts(rows: readonly EquipmentRow[], holdings: InstitutionSetup['holdings'], skipped: ReadonlySet<number> = new Set()) {
  const existing = new Map(holdings.flatMap(item => item.asset_tag ? [[item.asset_tag, item] as const] : []));
  const seen = new Map<string, number>();
  const conflicts = new Map<number, { tag: string; existingName?: string; earlierIndex?: number }>();
  for (const [index, row] of rows.entries()) {
    const tag = row.asset_tag;
    if (!tag || skipped.has(index)) continue;
    const item = existing.get(tag);
    const earlierIndex = seen.get(tag);
    if (item) conflicts.set(index, { tag, existingName: item.name });
    else if (earlierIndex !== undefined) conflicts.set(index, { tag, earlierIndex });
    else seen.set(tag, index);
  }
  return conflicts;
}

export function reviewSetupCsv(value: SetupCsvRows, data: InstitutionSetup, campusId?: string) {
  if (value.kind === 'resource_types') {
    const codes = new Set(data.resource_types.map(type => type.code));
    for (const row of value.rows) {
      if (codes.has(row.code)) throw new Error(`Resource type code ${row.code} is already in use.`);
      codes.add(row.code);
    }
    return;
  }
  if (!data.campuses.some(campus => campus.id === campusId && campus.status === 'active')) throw new Error('Choose a current active campus.');
  const spaces = new Map(data.spaces.filter(space => space.campus_id === campusId).map(space => [space.code, space]));
  if (value.kind === 'spaces') {
    const incoming = new Map(value.rows.map(row => [row.code, row]));
    if (incoming.size !== value.rows.length || value.rows.some(row => spaces.has(row.code))) throw new Error('Each new place needs its own unused code on this campus.');
    for (const row of value.rows) {
      let parent = row.parent_code;
      const seen = new Set([row.code]);
      while (parent) {
        if (seen.has(parent)) throw new Error(`Parent places form a loop at ${parent}.`);
        seen.add(parent);
        const proposed = incoming.get(parent);
        if (proposed) parent = proposed.parent_code;
        else {
          if (spaces.get(parent)?.status !== 'active') throw new Error(`Parent code ${parent} is unavailable on this campus.`);
          break;
        }
      }
    }
    return;
  }
  const types = new Map(data.resource_types.filter(type => type.is_active).map(type => [type.code, type]));
  for (const row of value.rows) {
    const type = types.get(row.resource_type_code);
    if (!type) throw new Error(`Resource type ${row.resource_type_code} is unavailable.`);
    if (row.place_code && spaces.get(row.place_code)?.status !== 'active') throw new Error(`Place code ${row.place_code} is unavailable on this campus.`);
    if (type.tracking_mode === 'individual' ? row.quantity !== 1 || !row.asset_tag : !!row.asset_tag) {
      throw new Error(`${row.name}: individual items need quantity 1 and an asset tag. Pooled items have no asset tag.`);
    }
  }
  const conflict = equipmentCsvTagConflicts(value.rows, data.holdings).values().next().value;
  if (conflict) throw new Error(`Asset tag ${conflict.tag} already exists.`);
}

const setupRoot = (school: string) => `/api/v1/schools/${encodeURIComponent(school)}/institution-setup/`;
export const setupCsvPath = (school: string) => setupRoot(school) + 'imports/';
export const setupCsvReceiptPath = (action: NativePendingAction) => setupCsvPath(action.scope.schoolId) + action.clientId + '/';

function importIntent(action: NativePendingAction) {
  const body = action.payload.kind === 'json' ? object(JSON.parse(action.payload.body)) : null;
  if (!body || body.command_id !== action.clientId || (body.kind !== 'spaces' && body.kind !== 'equipment' && body.kind !== 'resource_types') ||
      !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 100) throw new Error('The exact setup import request is unavailable.');
  const kind = body.kind;
  const campusId = kind === 'resource_types' ? null : body.campus_id;
  if (kind === 'resource_types'
    ? Object.keys(body).length !== 3 || Object.hasOwn(body, 'campus_id') || action.source?.sourceId !== action.scope.schoolId
    : Object.keys(body).length !== 4 || !uuid(campusId) || action.source?.sourceId !== campusId) {
    throw new Error('The exact setup import request is unavailable.');
  }
  // Revalidate the bounded projection before a retained request can dispatch.
  const columns = setupCsvColumns[kind];
  const code = (value: unknown) => typeof value === 'string' && requiredCode(value) === value;
  const optionalCode = (value: unknown) => value === null || code(value);
  const positive = (value: unknown, maximum: number) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= maximum;
  for (const candidate of body.rows) {
    const row = object(candidate);
    if (!row || Object.keys(row).length !== columns.length || !columns.every(key => Object.hasOwn(row, key)) ||
        typeof row.name !== 'string' || row.name.trim() !== row.name || row.name.length < 2 || row.name.length > 160 || row.name.includes('\0')) {
      throw new Error('A retained import row is malformed.');
    }
    const valid = kind === 'resource_types' ? exactResourceTypeRow(row) : kind === 'spaces'
      ? code(row.code) && optionalCode(row.parent_code) && (row.capacity === null || positive(row.capacity, 100000)) &&
        campusSpaceKinds.includes(row.kind as CampusSpaceKind)
      : code(row.resource_type_code) && optionalCode(row.place_code) && positive(row.quantity, 1000000) &&
        (row.asset_tag === null || typeof row.asset_tag === 'string' && row.asset_tag.trim() === row.asset_tag &&
          row.asset_tag.length >= 1 && row.asset_tag.length <= 80 && !row.asset_tag.includes('\0'));
    if (!valid) throw new Error('A retained import row is malformed.');
  }
  return { campusId, kind, rows: body.rows as Record<string, unknown>[] };
}

function exactResourceTypeRow(row: Record<string, unknown>) {
  if (typeof row.code !== 'string' || typeof row.name !== 'string' || typeof row.category !== 'string' ||
      typeof row.tracking_mode !== 'string' || typeof row.unit_label !== 'string' || typeof row.is_active !== 'boolean') return false;
  const normalized = resourceTypeBody({ code: row.code, name: row.name, category: row.category, tracking_mode: row.tracking_mode,
    unit_label: row.unit_label, is_active: row.is_active });
  return Object.entries(normalized).every(([key, value]) => row[key] === value);
}

export function setupCsvActionAllowed(action: NativePendingAction, scope: NativePendingScope) {
  try {
    importIntent(action);
    return action.domain === 'resources' && action.method === 'POST' && action.replayPolicy === 'same_request' &&
      action.endpoint === setupCsvPath(scope.schoolId) && action.source?.kind === 'setup_csv_import' && action.source.revision === 0 &&
      action.fencedSetupWrite === true &&
      action.refreshPath === (action.phase === 'accepted' ? setupCsvReceiptPath(action) : setupRoot(scope.schoolId));
  } catch { return false; }
}

export function setupCsvReceipt(value: unknown, action: NativePendingAction) {
  const { campusId, kind, rows } = importIntent(action), result = object(value);
  if (!result || result.command_id !== action.clientId || result.school_id !== action.scope.schoolId ||
      (kind === 'resource_types' ? Object.hasOwn(result, 'campus_id') : result.campus_id !== campusId) ||
      result.kind !== kind || !Array.isArray(result.rows) || result.rows.length !== rows.length) {
    throw new Error('The exact setup import receipt could not be confirmed.');
  }
  const ids = new Set<string>();
  const newParents = kind === 'spaces' ? new Map(result.rows.map(item => [object(item)?.code, object(item)?.id])) : null;
  for (const [index, expected] of rows.entries()) {
    const row = object(result.rows[index]);
    if (!row || !uuid(row.id) || ids.has(row.id) || Object.entries(expected).some(([key, value]) => row[key] !== value) ||
        (kind === 'resource_types' ? Object.keys(row).length !== setupCsvColumns.resource_types.length + 1
          : kind === 'spaces' ? expected.parent_code === null ? row.parent_space_id !== null : !uuid(row.parent_space_id)
          : !uuid(row.resource_type_id) || (expected.place_code === null ? row.space_id !== null : !uuid(row.space_id)))) {
      throw new Error('The saved setup import contains different rows.');
    }
    if (expected.parent_code && newParents?.has(expected.parent_code) && row.parent_space_id !== newParents.get(expected.parent_code)) {
      throw new Error('The saved import does not match the reviewed parent hierarchy.');
    }
    ids.add(row.id);
  }
  return { count: ids.size, kind, campusId, ids };
}

export function setupCsvAccepted(value: unknown, action: NativePendingAction) {
  const { count, kind, campusId } = setupCsvReceipt(value, action);
  return { count, kind, campusId };
}

export function setupCsvRefreshPath(value: unknown, action: NativePendingAction) {
  setupCsvAccepted(value, action);
  return setupCsvReceiptPath(action);
}
