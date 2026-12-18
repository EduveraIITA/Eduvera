import type { NativePendingAction, NativePendingScope } from './native-pending-action';
import { academicYearInput, academicYearLabel } from './academic-year';
import { academicCatalogueRead, academicCatalogueUuid } from './people-academic-catalogue';

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function classMatrixValues(year: string, grades: string[], sections: string[], board: string, campusId?: string, calendarId?: string) {
  const axis = (labels: string[], name: string) => {
    const values = labels.map(label => label.trim());
    if (!values.length || values.some(value => !value || value.length > 16) || new Set(values).size !== values.length) {
      throw new Error(`List each ${name} once, using up to 16 characters per entry.`);
    }
    return values;
  };
  const gradeLabels = axis(grades, 'grade'), sectionLabels = axis(sections, 'section');
  if (gradeLabels.length * sectionLabels.length > 100) throw new Error('Create up to 100 classes in a batch.');
  if (board.trim().length > 100 || campusId && !academicCatalogueUuid(campusId)) throw new Error('Review the board and campus.');
  if (calendarId && !academicCatalogueUuid(calendarId)) throw new Error('Choose a current academic calendar.');
  return { academic_year: academicYearInput(year), grades: gradeLabels, sections: sectionLabels,
    board: board.trim(), ...(campusId ? { campus_id: campusId } : {}), ...(calendarId ? { calendar_id: calendarId } : {}) };
}
export type ClassMatrixValues = ReturnType<typeof classMatrixValues>;

export function classMatrixEndpoint(school: string) { return `/api/v1/schools/${encodeURIComponent(school)}/catalog/class_matrix/`; }
const confirmationPath = (school: string, batch: string, key: string) => `${classMatrixEndpoint(school)}${batch}/commands/${key}/`;

function normalizedValues(raw: Record<string, unknown> | null) {
  if (!raw || typeof raw.academic_year !== 'string' || typeof raw.board !== 'string' ||
      !Array.isArray(raw.grades) || !Array.isArray(raw.sections) ||
      raw.grades.some(value => typeof value !== 'string') || raw.sections.some(value => typeof value !== 'string') ||
      raw.campus_id !== undefined && !academicCatalogueUuid(raw.campus_id) ||
      raw.calendar_id !== undefined && !academicCatalogueUuid(raw.calendar_id)) throw new Error('The retained class matrix is invalid.');
  return classMatrixValues(raw.academic_year, raw.grades, raw.sections, raw.board, raw.campus_id, raw.calendar_id);
}

function readIntent(action: NativePendingAction) {
  const body = action.payload.kind === 'json' ? object(JSON.parse(action.payload.body)) : null;
  const values = normalizedValues(body);
  if (!body || !academicCatalogueUuid(body.catalog_id) || body.command_id !== action.clientId ||
      Object.keys(body).length !== Object.keys(values).length + 2) throw new Error('The exact class matrix request is unavailable.');
  return { batch: body.catalog_id, values };
}

export function classMatrixActionAllowed(action: NativePendingAction, scope: NativePendingScope) {
  try {
    if (action.domain !== 'people' || action.endpoint !== classMatrixEndpoint(scope.schoolId) || action.method !== 'POST' ||
        action.replayPolicy !== 'same_request' || action.source?.kind !== 'academic_catalog_class_matrix' || action.source.revision !== 0) return false;
    const { batch } = readIntent(action);
    return action.source.sourceId === batch && action.refreshPath === (action.phase === 'accepted'
      ? confirmationPath(scope.schoolId, batch, action.clientId) : academicCatalogueRead(scope.schoolId));
  } catch { return false; }
}

function valuesMatch(raw: unknown, expected: ClassMatrixValues) {
  const row = object(raw);
  if (!row || Object.keys(row).length !== Object.keys(expected).length) return false;
  const actual = normalizedValues(row);
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function matrixResult(value: unknown, action: NativePendingAction) {
  const { batch, values } = readIntent(action);
  const result = object(value), classes = result?.classes;
  const expected = new Set(values.grades.flatMap(grade => values.sections.map(section => JSON.stringify([grade, section]))));
  if (!result || result.id !== batch || result.school_id !== action.scope.schoolId || result.revision !== 1 ||
      !valuesMatch(result.reviewed, values) || !Array.isArray(classes) || classes.length !== expected.size) {
    throw new Error('The saved class matrix could not be confirmed.');
  }
  const ids = new Set<string>(), campuses = new Set<unknown>();
  for (const item of classes) {
    const row = object(item);
    if (!row || !academicCatalogueUuid(row.id) || ids.has(row.id) || !expected.delete(JSON.stringify([row.grade, row.section])) ||
        row.campus_id !== null && !academicCatalogueUuid(row.campus_id) || values.campus_id && row.campus_id !== values.campus_id ||
        (row.calendar_id ?? null) !== (values.calendar_id ?? null)) {
      throw new Error('The saved class matrix contains a different class, calendar or campus.');
    }
    ids.add(row.id);
    campuses.add(row.campus_id);
  }
  if (campuses.size > 1) throw new Error('The saved classes do not share the same campus placement.');
  return { count: classes.length, placed: !campuses.has(null) };
}

export function classMatrixRefreshPath(value: unknown, action: NativePendingAction) {
  matrixResult(value, action);
  return confirmationPath(action.scope.schoolId, readIntent(action).batch, action.clientId);
}

export function acceptedClassMatrix(value: unknown, action: NativePendingAction) {
  const receipt = object(value), { batch } = readIntent(action);
  if (!receipt || receipt.handler !== 'academic.catalogue' || receipt.state !== 'accepted' || receipt.kind !== 'class_matrix' ||
      receipt.school_id !== action.scope.schoolId || receipt.source_id !== batch || receipt.command_id !== action.clientId ||
      receipt.expected_revision !== 0) throw new Error('The exact class matrix receipt could not be verified.');
  return matrixResult(receipt.result, action);
}

export function classMatrixTerminalRefusal(error: unknown, action: NativePendingAction) {
  if (!classMatrixActionAllowed(action, action.scope) || action.phase === 'accepted') return false;
  try {
    const response = object(error), envelope = object(object(response?.details)?.error), reason = object(object(envelope?.fields)?.catalogue_refusal);
    const request = object(reason?.reviewed_request), { batch, values } = readIntent(action);
    const namespace = action.scope.mode === 'live' ? `live:${action.scope.schoolId}` : action.scope.namespaceId;
    return response?.status === 409 && envelope?.status === 409 && envelope.code === 'catalogue_command_refused' &&
      reason?.handler === 'academic.catalogue' && reason.confirmation === 'terminal_refusal' && reason.receipt_state === 'completed' &&
      (reason.terminal_state === 'conflicted' || reason.terminal_state === 'rejected') &&
      (reason.reason_code === 'academic_catalogue_duplicate' || reason.reason_code === 'academic_catalogue_rule_refused') &&
      typeof reason.payload_hash === 'string' && /^[a-f0-9]{64}$/.test(reason.payload_hash) &&
      reason.kind === 'class_matrix' && reason.expected_revision === 0 && reason.school_id === action.scope.schoolId &&
      reason.actor_user_id === action.scope.actorId && reason.environment_namespace_id === namespace &&
      reason.command_id === action.clientId && reason.source_id === batch && request?.kind === 'class_matrix' &&
      request.id === batch && request.expected_revision === 0 && request.confirmed === false && request.change_reason === '' &&
      valuesMatch(request.values, values);
  } catch { return false; }
}

export function classMatrixDuplicates<T extends { academic_year: string; grade: string; section: string; calendar_id?: string | null }>(values: ClassMatrixValues, current: readonly T[]) {
  const grades = new Set(values.grades), sections = new Set(values.sections);
  return current.filter(row => (row.calendar_id ?? null) === (values.calendar_id ?? null) && academicYearLabel(row.academic_year) === values.academic_year && grades.has(row.grade) && sections.has(row.section));
}
