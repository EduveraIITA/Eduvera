import { academicYearInput, academicYearLabel } from './academic-year';
import type { AcademicCalendarRecord, Administration, CatalogKind, ClassSection, Subject, Term } from '../../../packages/contracts/src/institution';
import type { NativePendingAction, NativePendingScope } from './native-pending-action';
import type { AcademicPeriodKind } from '../../../packages/contracts/src/academic-calendar';
import { nativeCalendarValidDate } from './native-calendar';

export type AcademicCatalogueKind = CatalogKind;
export type AcademicCatalogueRow = (Term | ClassSection | Subject | AcademicCalendarRecord) & { school_id: string };
export type AcademicCatalogue = Omit<Administration, 'terms' | 'classes' | 'subjects'> & Record<Exclude<AcademicCatalogueKind, 'calendars'>, AcademicCatalogueRow[]>;
export type AcademicCatalogueValues = Record<string, string | number | boolean | null>;
export const academicFieldLabels: Readonly<Record<string, string>> = {
  academic_year: 'Academic year', name: 'Name', starts_on: 'Starts on', ends_on: 'Ends on',
  attendance_threshold: 'Attendance minimum (%)', is_active: 'Active', grade: 'Grade', section: 'Section',
  board: 'Board', room_number: 'Home room', code: 'Subject code', short_name: 'Short name', color: 'Color', icon: 'Icon',
  cohort_kind: 'Group type', shift_starts_at: 'Shift starts', shift_ends_at: 'Shift ends',
};

const coachingFields = ['cohort_kind', 'shift_starts_at', 'shift_ends_at'] as const;
const wallMinute = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function savedWallMinute(value: unknown) {
  if (value === null || value === '') return '';
  if (typeof value !== 'string') return undefined;
  const minute = value.length === 8 && value.endsWith(':00') ? value.slice(0, 5) : value;
  return wallMinute.test(minute) ? minute : undefined;
}

export const academicPeriodKinds: Record<AcademicPeriodKind, string> = {
  teaching: 'Teaching', intake: 'Intake', grading: 'Grading',
};
const isPeriodKind = (value: unknown): value is AcademicPeriodKind => typeof value === 'string' && Object.hasOwn(academicPeriodKinds, value);
export const catalogueCalendarId = (row?: AcademicCatalogueRow) => row && 'calendar_id' in row ? row.calendar_id ?? null : null;

export const academicCatalogueKinds: AcademicCatalogueKind[] = ['terms', 'classes', 'subjects', 'calendars'];
export const academicSubjectIcons = ['book-open', 'calculator', 'flask-conical', 'languages', 'palette', 'dumbbell', 'laptop', 'globe-2'] as const;
export const academicCatalogueUuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
export function academicCatalogueRead(schoolId: string) { return `/api/v1/schools/${encodeURIComponent(schoolId)}/administration/`; }
export function academicCatalogueEndpoint(schoolId: string, kind: AcademicCatalogueKind, id?: string) { return `/api/v1/schools/${encodeURIComponent(schoolId)}/catalog/${kind}/${id ? `${id}/` : ''}`; }
export function academicCatalogueName(kind: AcademicCatalogueKind, row: AcademicCatalogueRow | AcademicCatalogueValues) {
  return kind === 'classes'
    ? ['cohort_kind' in row && row.cohort_kind === 'coaching_batch' || !('grade' in row) || !/^\d+$/.test(String(row.grade ?? "").trim()) ? '' : 'Class', 'grade' in row ? row.grade : '', 'section' in row ? row.section : ''].filter(Boolean).join(' ')
    : String('name' in row ? row.name : '');
}
export function academicCatalogueUsage(kind: AcademicCatalogueKind, row?: AcademicCatalogueRow) {
  const fields = kind === 'calendars' ? [] : kind === 'terms' ? [['enrollment_count', 'enrollments'], ['timetable_count', 'periods'], ['register_count', 'registers']] : kind === 'classes' ? [['enrollment_count', 'enrollments'], ['timetable_count', 'periods'], ['assignment_count', 'staff assignments']] : [['timetable_count', 'periods'], ['attendance_count', 'attendance records'], ['diary_count', 'diary items'], ['day_plan_count', 'day plans']];
  const details = fields.map(([key, label]) => ({ label, count: Number((row as unknown as Record<string, unknown> | undefined)?.[key] ?? 0) }));
  return { total: details.reduce((total, item) => total + item.count, 0), details };
}
/** Describe the exact categories returned by the catalogue, not all possible links. */
export function academicCatalogueUsageScope(kind: AcademicCatalogueKind) {
  const names = academicCatalogueUsage(kind).details.map(item => item.label);
  return `Counts include ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. Other linked records may not be included.`;
}
export function academicCatalogueFields(kind: AcademicCatalogueKind, row?: AcademicCatalogueRow): AcademicCatalogueValues {
  if (kind === 'calendars') return { name: (row as AcademicCalendarRecord | undefined)?.name ?? '' };
  if (kind === 'terms') { const term = row as Term | undefined; return { name: term?.name ?? '', academic_year: academicYearLabel(term?.academic_year ?? ''), starts_on: term?.starts_on ?? '', ends_on: term?.ends_on ?? '', attendance_threshold: term?.attendance_threshold ?? '85', is_active: term?.is_active ?? true, ...(term?.calendar_id ? { calendar_id: term.calendar_id, period_kind: term.period_kind ?? 'teaching' } : {}) }; }
  if (kind === 'classes') {
    const cls = row as ClassSection | undefined;
    return { academic_year: academicYearLabel(cls?.academic_year ?? ''), grade: cls?.grade ?? '', section: cls?.section ?? '', board: cls?.board ?? '', room_number: cls?.room_number ?? '',
      ...(cls?.calendar_id ? { calendar_id: cls.calendar_id } : {}),
      ...(cls && Object.hasOwn(cls, 'planning_term_id') ? { planning_term_id: cls.planning_term_id ?? '' } : {}),
      ...(cls?.cohort_kind ? { cohort_kind: cls.cohort_kind, shift_starts_at: savedWallMinute(cls.shift_starts_at) ?? '', shift_ends_at: savedWallMinute(cls.shift_ends_at) ?? '' } : {}),
    };
  }
  const subject = row as Subject | undefined;
  return { code: subject?.code ?? '', name: subject?.name ?? '', short_name: subject?.short_name ?? '', color: subject?.color ?? '#1D4ED8', icon: subject?.icon ?? 'book-open' };
}
export function academicCatalogueInput(kind: AcademicCatalogueKind, values: AcademicCatalogueValues, row?: AcademicCatalogueRow, confirmed = false, reason = '') {
  const isCoaching = kind === 'classes' && values.cohort_kind === 'coaching_batch';
  const text = (key: string, max: number, required = true) => {
    const value = String(values[key] ?? '').trim();
    const label = isCoaching && key === 'grade' ? 'Course' : isCoaching && key === 'section' ? 'Batch' : academicFieldLabels[key] ?? 'field';
    if (value.length > max || required && !value) throw new Error(`Check the ${label.toLowerCase()}.`);
    return value;
  };
  let result: AcademicCatalogueValues;
  if (kind === 'calendars') {
    result = { name: text('name', 120) };
  } else if (kind === 'terms' || kind === 'classes') {
    const academic_year = academicYearInput(String(values.academic_year ?? ''));
    if (row && academic_year !== academicYearLabel((row as Term | ClassSection).academic_year)) throw new Error('Create a new record to change its academic year.');
    if (kind === 'terms') {
      const starts_on = text('starts_on', 10), ends_on = text('ends_on', 10), attendance_threshold = Number(text('attendance_threshold', 10));
      if (!nativeCalendarValidDate(starts_on) || !nativeCalendarValidDate(ends_on) || ends_on < starts_on) throw new Error('Choose a valid term date range.');
      if (!Number.isFinite(attendance_threshold) || attendance_threshold < 0 || attendance_threshold > 100) throw new Error('Attendance minimum must be between 0 and 100.');
      result = { academic_year, name: text('name', 100), starts_on, ends_on, attendance_threshold, is_active: values.is_active === true };
    } else {
      result = { academic_year, grade: text('grade', 16), section: text('section', 16), board: text('board', 100, false), room_number: text('room_number', 32, false) };
      if (values.planning_term_id !== undefined) {
        const termId = values.planning_term_id || null;
        if (termId !== null && !academicCatalogueUuid(termId)) throw new Error('Choose a current term or semester.');
        if ((!row && values.planning_term_id === null) || termId !== ((row as ClassSection | undefined)?.planning_term_id ?? null)) {
          result.planning_term_id = termId;
        }
      }
      if (coachingFields.some(key => key in values)) {
        const { cohort_kind, shift_starts_at, shift_ends_at } = values;
        if (cohort_kind !== 'class' && !isCoaching || typeof shift_starts_at !== 'string' || typeof shift_ends_at !== 'string') {
          throw new Error('Choose a group type and its shift details.');
        }
        if ((shift_starts_at || shift_ends_at) && (!isCoaching || !wallMinute.test(shift_starts_at) || !wallMinute.test(shift_ends_at) || shift_starts_at >= shift_ends_at)) {
          throw new Error('Choose a shift that ends after it starts on the same day.');
        }
        Object.assign(result, { cohort_kind, shift_starts_at, shift_ends_at });
      }
    }
  } else {
    const color = text('color', 7).toUpperCase(), icon = text('icon', 30);
    if (!/^#[0-9A-F]{6}$/.test(color) || !academicSubjectIcons.includes(icon as typeof academicSubjectIcons[number])) throw new Error('Choose a subject icon and six-digit color.');
    result = { code: text('code', 16).toUpperCase(), name: text('name', 100), short_name: text('short_name', 40), color, icon };
  }
  if (values.calendar_id !== undefined) {
    if (kind !== 'terms' && kind !== 'classes' || !academicCatalogueUuid(values.calendar_id)
      || row && catalogueCalendarId(row) !== values.calendar_id) throw new Error('Choose the current academic calendar.');
    result.calendar_id = values.calendar_id;
  } else if (row && catalogueCalendarId(row)) throw new Error('Choose the current academic calendar.');
  if (kind === 'terms' && result.calendar_id) {
    if (!isPeriodKind(values.period_kind) || row && (row as Term).period_kind !== values.period_kind) {
      throw new Error('Choose the current period type.');
    }
    result.period_kind = values.period_kind;
  } else if (values.period_kind !== undefined) throw new Error('Choose a named calendar before selecting a period type.');
  if (values.campus_id !== undefined || values.home_space_id !== undefined) {
    if (kind !== 'classes' || row || !academicCatalogueUuid(values.campus_id) ||
        values.home_space_id !== undefined && !academicCatalogueUuid(values.home_space_id)) {
      throw new Error('Choose the exact campus and optional home room for this new class.');
    }
    result.campus_id = values.campus_id;
    if (values.home_space_id) result.home_space_id = values.home_space_id;
  }
  if (row) {
    const current = academicCatalogueFields(kind, row), changed = Object.entries(result).some(([key, value]) => key === 'attendance_threshold' ? Number(current[key]) !== value : current[key] !== value);
    if (!changed) throw new Error('Change at least one detail before saving.');
    if (!revision(row.revision)) throw new Error('Refresh this record before editing it.');
    const linked = academicCatalogueUsage(kind, row).total, change_reason = reason.trim();
    if (change_reason.length > 240 || linked && (!confirmed || change_reason.length < 8)) throw new Error('Review the linked records, confirm the impact and give a reason of at least eight characters.');
    return { ...result, expected_revision: row.revision, confirmed: linked > 0 && confirmed, change_reason };
  }
  return result;
}
export function academicCatalogueMatches(value: unknown, schoolId: string): value is AcademicCatalogue {
  const data = value as AcademicCatalogue | null;
  if (!data || data.school?.id !== schoolId) return false;
  const rowsMatch = (kind: AcademicCatalogueKind, rows: unknown): rows is AcademicCatalogueRow[] =>
    Array.isArray(rows) && rows.every(row => academicCatalogueUuid(row.id) && row.school_id === schoolId && revision(row.revision)
      && (kind !== 'calendars' || typeof row.name === 'string' && !!row.name.trim())
      && academicCatalogueUsage(kind, row).details.every(item => Number.isSafeInteger(item.count) && item.count >= 0));
  if (!academicCatalogueKinds.every(kind => kind === 'calendars' && data.calendars === undefined || rowsMatch(kind, data[kind]))) return false;
  if (data.named_academics === undefined) return true;
  const named = data.named_academics;
  if (!named || !data.calendars) return false;
  const calendars = new Set(data.calendars.map(calendar => calendar.id));
  return rowsMatch('terms', named.terms) && named.terms.every(term => !!term.calendar_id && calendars.has(term.calendar_id) && isPeriodKind(term.period_kind))
    && rowsMatch('classes', named.classes) && named.classes.every(cls => !!cls.calendar_id && calendars.has(cls.calendar_id));
}
export function academicCatalogueRows(data: AcademicCatalogue, kind: AcademicCatalogueKind, calendarId: string | null): readonly AcademicCatalogueRow[] {
  if (calendarId && (kind === 'terms' || kind === 'classes')) {
    return data.named_academics?.[kind].filter(item => item.calendar_id === calendarId) ?? [];
  }
  return data[kind] ?? [];
}

function mutation(action: NativePendingAction) {
  const root = `/api/v1/schools/${encodeURIComponent(action.scope.schoolId)}/catalog/`, match = /^(terms|classes|subjects|calendars)\/(?:([0-9a-f-]{36})\/)?$/i.exec(action.endpoint.slice(root.length));
  if (!action.endpoint.startsWith(root) || !match || action.payload.kind !== 'json') throw new Error('The retained academic catalogue action is invalid.');
  return { kind: match[1] as AcademicCatalogueKind, id: match[2], body: JSON.parse(action.payload.body) as AcademicCatalogueValues };
}
function fieldsMatch(row: Record<string, unknown>, body: AcademicCatalogueValues, kind: AcademicCatalogueKind) {
  const fields = Object.keys(academicCatalogueFields(kind));
  if ((kind === 'classes' || kind === 'terms') && (row.calendar_id ?? null) !== (body.calendar_id ?? null)) return false;
  if (kind === 'terms' && (row.period_kind ?? 'teaching') !== (body.period_kind ?? 'teaching')) return false;
  if (kind === 'classes' && body.cohort_kind !== undefined) fields.push(...coachingFields);
  if (kind === 'classes' && Object.hasOwn(body, 'planning_term_id')) {
    if (body.planning_term_id !== null && !academicCatalogueUuid(body.planning_term_id)) return false;
    fields.push('planning_term_id');
  }
  return fields.every(key => {
    if (key === 'attendance_threshold') return Number(row[key]) === Number(body[key]);
    if (key === 'academic_year' && typeof row[key] === 'string' && typeof body[key] === 'string') {
      return academicYearLabel(row[key]) === academicYearLabel(body[key]);
    }
    return key === 'shift_starts_at' || key === 'shift_ends_at' ? savedWallMinute(row[key]) === body[key] : row[key] === body[key];
  });
}
function initialPlacementMatches(row: Record<string, unknown>, body: AcademicCatalogueValues, kind: AcademicCatalogueKind) {
  if (row.initial_placement === undefined) return body.campus_id === undefined;
  const placement = object(row.initial_placement);
  return kind === 'classes' && !!placement && academicCatalogueUuid(placement.id) &&
    placement.school_id === row.school_id && placement.class_section_id === row.id &&
    academicCatalogueUuid(placement.campus_id) && placement.is_primary === true && placement.revision === 1 &&
    typeof placement.effective_from === 'string' && nativeCalendarValidDate(placement.effective_from) &&
    (body.campus_id === undefined || placement.campus_id === body.campus_id) &&
    placement.home_space_id === (body.home_space_id ?? null);
}
/** The accepted marker retains the owning receipt identity across a failed follow-up read. */
export function academicCatalogueRefreshPath(value: unknown, action: NativePendingAction) {
  const row = object(value), { kind, id, body } = mutation(action), expected = id ? Number(body.expected_revision) + 1 : 1;
  if (!row || !academicCatalogueUuid(row.id) || row.school_id !== action.scope.schoolId || id && row.id !== id || row.revision !== expected || !fieldsMatch(row, body, kind) || !initialPlacementMatches(row, body, kind)) throw new Error('The catalogue receipt did not match this exact reviewed change.');
  if (action.replayPolicy === 'same_request') {
    if (row.id !== body.catalog_id) throw new Error('The catalogue receipt belongs to another exact record.');
    return academicCatalogueConfirmationPath(action.scope.schoolId, kind, String(body.catalog_id), action.clientId);
  }
  return academicCatalogueRead(action.scope.schoolId) + '?' + new URLSearchParams({ catalog_kind: kind, catalog_id: row.id, catalog_revision: String(expected) });
}
export function acceptedAcademicCatalogue(value: unknown, action: NativePendingAction) {
  if (action.replayPolicy === 'same_request') {
    const receipt = object(value), { kind, id, body } = mutation(action), row = object(receipt?.result);
    const expected = id ? Number(body.expected_revision) + 1 : 1;
    if (!receipt || receipt.handler !== 'academic.catalogue' || receipt.state !== 'accepted' || receipt.school_id !== action.scope.schoolId
      || receipt.kind !== kind || receipt.source_id !== body.catalog_id || receipt.command_id !== action.clientId
      || receipt.expected_revision !== action.source?.revision || !row || row.id !== body.catalog_id || row.school_id !== action.scope.schoolId
      || row.revision !== expected || !fieldsMatch(row, body, kind) || !initialPlacementMatches(row, body, kind)) throw new Error('The exact saved catalogue command could not be confirmed.');
    return { data: null, row: row as unknown as AcademicCatalogueRow, kind };
  }
  if (!academicCatalogueMatches(value, action.scope.schoolId)) throw new Error('The saved catalogue belongs to another campus or is incomplete.');
  const read = new URL(action.refreshPath, 'https://thatcampus.invalid'), { kind, body } = mutation(action), id = read.searchParams.get('catalog_id'), expected = Number(read.searchParams.get('catalog_revision'));
  const row = value[kind]?.find(item => item.id === id);
  if (read.searchParams.get('catalog_kind') !== kind || !row || row.revision !== expected || !fieldsMatch(row as unknown as Record<string, unknown>, body, kind)) throw new Error('The exact saved academic record could not be confirmed. Keep this retained action and refresh again.');
  return { data: value, row, kind };
}
export function nativePeopleAcademicCatalogueAllowed(record: NativePendingAction, scope: NativePendingScope): boolean {
  try {
    if (record.replayPolicy === 'same_request') return identifiedCatalogueAllowed(record, scope);
    if (record.domain !== 'people' || record.replayPolicy !== 'inspect_only' || record.payload.kind !== 'json' || !record.source) return false;
    const { kind, id, body } = mutation(record), root = academicCatalogueRead(scope.schoolId), read = new URL(record.refreshPath, 'https://thatcampus.invalid');
    if (kind === 'calendars' || record.endpoint !== academicCatalogueEndpoint(scope.schoolId, kind, id) || read.pathname !== root || 'school_id' in body || ['command_id', 'idempotency_key', 'client_id'].some(key => key in body) || record.source.kind !== `academic_catalog_${kind}`) return false;
    const fields = Object.keys(academicCatalogueFields(kind)), allowed = [...fields, ...(id ? ['expected_revision', 'confirmed', 'change_reason'] : [])];
    if (Object.keys(body).some(key => !allowed.includes(key)) || !fields.every(key => key in body) || kind === 'terms' && typeof body.attendance_threshold !== 'number') return false;
    const normalized = academicCatalogueInput(kind, body);
    if (!fieldsMatch(body, normalized, kind) || id && (typeof body.confirmed !== 'boolean' || typeof body.change_reason !== 'string' || body.change_reason.length > 240)) return false;
    if (id ? !academicCatalogueUuid(id) || record.method !== 'PATCH' || record.source.sourceId !== id || !revision(record.source.revision) || body.expected_revision !== record.source.revision : record.method !== 'POST' || record.source.sourceId !== scope.schoolId || record.source.revision !== 0 || 'expected_revision' in body) return false;
    if (record.phase !== 'accepted') return !read.search;
    const keys = [...read.searchParams.keys()];
    return keys.length === 3 && new Set(keys).size === 3 && keys.every(key => ['catalog_kind', 'catalog_id', 'catalog_revision'].includes(key)) && read.searchParams.get('catalog_kind') === kind && academicCatalogueUuid(read.searchParams.get('catalog_id')) && (!id || read.searchParams.get('catalog_id') === id) && read.searchParams.get('catalog_revision') === String(id ? record.source.revision + 1 : 1);
  } catch { return false; }
}


export function academicCatalogueConfirmationPath(schoolId: string, kind: AcademicCatalogueKind, id: string, commandId: string) {
  return `${academicCatalogueEndpoint(schoolId, kind, id)}commands/${encodeURIComponent(commandId)}/`;
}
function identifiedCatalogueAllowed(record: NativePendingAction, scope: NativePendingScope): boolean {
  if (record.domain !== 'people' || record.payload.kind !== 'json' || !record.source) return false;
  const { kind, id, body } = mutation(record), fields = Object.keys(academicCatalogueFields(kind));
  const allowed = [...fields, 'command_id', 'catalog_id', ...(kind === 'classes' ? [...coachingFields, 'planning_term_id', 'calendar_id'] : kind === 'terms' ? ['calendar_id', 'period_kind'] : []),
    ...(id ? ['expected_revision', 'confirmed', 'change_reason'] : kind === 'classes' ? ['campus_id', 'home_space_id'] : [])];
  if (record.endpoint !== academicCatalogueEndpoint(scope.schoolId, kind, id) || body.command_id !== record.clientId
    || !academicCatalogueUuid(body.catalog_id) || record.source.kind !== `academic_catalog_${kind}` || record.source.sourceId !== body.catalog_id
    || Object.keys(body).some(key => !allowed.includes(key)) || !fields.every(key => key in body)
    || kind === 'terms' && typeof body.attendance_threshold !== 'number' || !fieldsMatch(body, academicCatalogueInput(kind, body), kind)) return false;
  if (id ? record.method !== 'PATCH' || id !== body.catalog_id || !revision(record.source.revision) || body.expected_revision !== record.source.revision
    || typeof body.confirmed !== 'boolean' || typeof body.change_reason !== 'string' || body.change_reason.length > 240
    : record.method !== 'POST' || record.source.revision !== 0) return false;
  return record.refreshPath === (record.phase === 'accepted'
    ? academicCatalogueConfirmationPath(scope.schoolId, kind, body.catalog_id, record.clientId)
    : academicCatalogueRead(scope.schoolId));
}
/** Only the owning, actor/world-bound command proof can retire an uncertain stale edit. */
export function academicCatalogueCommandObsolete(error: unknown, action: NativePendingAction): boolean {
  try {
    if (action.phase === 'accepted' || action.replayPolicy !== 'same_request' || !identifiedCatalogueAllowed(action, action.scope)) return false;
    const response = object(error), envelope = object(object(response?.details)?.error), fields = object(envelope?.fields);
    const terminal = object(fields?.catalogue_refusal);
    if (terminal) {
      const { kind, body } = mutation(action), request = object(terminal.reviewed_request), reviewed = object(request?.values);
      const values = academicCatalogueInput(kind, body), namespace = action.scope.mode === 'live' ? `live:${action.scope.schoolId}` : action.scope.namespaceId;
      return response?.status === 409 && envelope?.status === 409 && envelope.code === 'catalogue_command_refused'
        && terminal.handler === 'academic.catalogue' && terminal.confirmation === 'terminal_refusal' && terminal.receipt_state === 'completed'
        && ['rejected', 'conflicted'].includes(String(terminal.terminal_state))
        && ['academic_catalogue_duplicate', 'academic_catalogue_rule_refused'].includes(String(terminal.reason_code))
        && terminal.school_id === action.scope.schoolId && terminal.actor_user_id === action.scope.actorId
        && typeof namespace === 'string' && terminal.environment_namespace_id === namespace
        && terminal.kind === kind && terminal.source_id === action.source?.sourceId && terminal.command_id === action.clientId
        && terminal.expected_revision === action.source?.revision && typeof terminal.payload_hash === 'string' && /^[a-f0-9]{64}$/.test(terminal.payload_hash)
        && !!request && Object.keys(request).length === 6 && request.kind === kind && request.id === body.catalog_id
        && request.expected_revision === action.source?.revision && request.confirmed === (body.confirmed ?? false)
        && request.change_reason === (body.change_reason ?? '') && !!reviewed && Object.keys(reviewed).length === Object.keys(values).length
        && fieldsMatch(reviewed, values, kind) && reviewed.campus_id === values.campus_id && reviewed.home_space_id === values.home_space_id;
    }
    const proof = object(fields?.catalogue_obsolete);
    return response?.status === 409 && proof?.handler === 'academic.catalogue' && proof.confirmation === 'permanently_inapplicable'
      && proof.receipt_state === 'absent' && proof.source_id === action.source?.sourceId && proof.command_id === action.clientId
      && typeof proof.expected_revision === 'number' && proof.expected_revision === action.source?.revision && revision(proof.current_revision) && proof.current_revision > proof.expected_revision;
  } catch { return false; }
}
