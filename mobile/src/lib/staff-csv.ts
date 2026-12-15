import { hasPeopleImportValues, parsePeopleDelimited } from '../../../packages/contracts/src/peopleBulkImport';
import { staffCsvColumns, staffCsvEmployment, staffCsvKinds, staffCsvLimits, type StaffCsvReceipt } from '../../../packages/contracts/src/staff-csv';
import type { NativePendingAction } from './native-pending-action';

export interface StaffCsvRow {
  row_number: number;
  first_name: string;
  last_name: string;
  name: string;
  staff_code: string;
  designation: string;
  staff_kind: typeof staffCsvKinds[number];
  employment_type: typeof staffCsvEmployment[number];
}
export type StaffCsvMatch = { id: string; label: string; revision: number; affiliations: string[] };
export type StaffCsvNameCheck = { row_id: string; name: string; normalized_name: string; matches: StaffCsvMatch[]; total: number; truncated: boolean };
export type StaffCsvReviewRow = { values: StaffCsvRow; check: StaffCsvNameCheck; decision: string; repeated: boolean };

export function readStaffCsv(text: string): StaffCsvRow[] {
  if (new TextEncoder().encode(text).byteLength > staffCsvLimits.bytes) throw new Error('Use a CSV file of 64 KiB or less.');
  const source = parsePeopleDelimited(text, ',', 'staff rows').map((cells, index) => ({ cells, number: index + 1 }))
    .filter(row => hasPeopleImportValues(row.cells));
  const header = source.shift()?.cells.map(cell => String(cell).trim());
  if (header?.length !== staffCsvColumns.length || new Set(header).size !== header.length || staffCsvColumns.some(column => !header.includes(column))) {
    throw new Error('Use the staff CSV template and keep its column names.');
  }
  if (!source.length || source.length > staffCsvLimits.rows) throw new Error(`Include between 1 and ${staffCsvLimits.rows} staff rows.`);
  const codes = new Set<string>();
  return source.map(({ cells, number: row_number }) => {
    const line = (message: string): never => { throw new Error(`Row ${row_number}: ${message}`); };
    if (cells.length !== header.length) line('Use the same columns as the header, with empty cells for optional values.');
    const get = (column: typeof staffCsvColumns[number]) => String(cells[header.indexOf(column)] ?? '').trim();
    const first_name = get('first_name'), last_name = get('last_name'), staff_code = get('staff_code'), designation = get('designation');
    const name = [first_name, last_name].filter(Boolean).join(' ');
    if (!first_name || first_name.length > 100 || last_name.length > 100 || name.length > 150 ||
        designation.length < 2 || designation.length > 120 || /[\p{Cc}\p{Cs}]/u.test(name + designation)) {
      line('Enter a valid name and designation without control characters.');
    }
    const kind = staffCsvKinds.find(value => value === get('staff_kind'));
    const employment = staffCsvEmployment.find(value => value === (get('employment_type') || 'unspecified'));
    if (!kind || !employment) return line('Choose a staff kind and employment type from the template.');
    if (!/^[A-Za-z0-9][A-Za-z0-9/_-]{1,39}$/.test(staff_code)) line('Use a staff code of 2 to 40 letters, numbers, slashes, hyphens or underscores.');
    const normalizedCode = staff_code.toLowerCase();
    if (codes.has(normalizedCode)) line('This staff code is repeated in the file.');
    codes.add(normalizedCode);
    return { row_number, first_name, last_name, name, staff_code, designation, staff_kind: kind, employment_type: employment };
  });
}

export function staffCsvReview(rows: readonly StaffCsvRow[], checks: readonly StaffCsvNameCheck[], occupiedCodes: readonly string[]): StaffCsvReviewRow[] {
  const byRow = new Map(checks.map(check => [check.row_id, check]));
  const counts = new Map<string, number>();
  const occupied = new Set(occupiedCodes.map(code => code.toLowerCase()));
  if (checks.length !== rows.length || byRow.size !== checks.length) throw new Error('The campus name check was incomplete. Review the CSV again.');
  for (const check of checks) counts.set(check.normalized_name, (counts.get(check.normalized_name) ?? 0) + 1);
  return rows.map(values => {
    const check = byRow.get(String(values.row_number));
    if (!check || check.name !== values.name) throw new Error('The campus name check did not match the selected rows.');
    if (occupied.has(values.staff_code.toLowerCase())) throw new Error(`Row ${values.row_number}: This staff code is already in use.`);
    const repeated = (counts.get(check.normalized_name) ?? 0) > 1;
    return { values, check, repeated, decision: repeated || check.total ? '' : 'create' };
  });
}

export function staffCsvCommands(rows: readonly StaffCsvReviewRow[]) {
  const chosenPeople = new Set<string>();
  return rows.flatMap(({ values, check, decision, repeated }) => {
    if (decision === 'skip') return [];
    const { row_number, first_name, last_name, staff_code, designation, staff_kind, employment_type } = values;
    let identity;
    if (decision === 'create' && !(check.total || repeated) || decision === 'distinct' && (check.total || repeated)) {
      identity = { new_person: { first_name, last_name, ...(decision === 'distinct' ? { create_distinct: true } : {}) } };
    } else {
      const match = check.matches.find(item => decision === `person:${item.id}`);
      if (!match) throw new Error(`Choose how to identify the staff member on row ${row_number}.`);
      if (chosenPeople.has(match.id)) throw new Error('Select each existing campus person only once.');
      chosenPeople.add(match.id);
      identity = { person: { id: match.id, expected_revision: match.revision } };
    }
    return [{ row_number, profile: { ...identity, staff_code, designation, staff_kind, employment_type, joined_on: null } }];
  });
}

const uuid = (value: unknown) => typeof value === 'string' && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
export function staffCsvReceipt(value: unknown, action: NativePendingAction): StaffCsvReceipt {
  const receipt = value as StaffCsvReceipt;
  const input = action.payload.kind === 'json' ? JSON.parse(action.payload.body) as {
    campus_placement: { campus_id: string; effective_from: string };
    rows: ReturnType<typeof staffCsvCommands>;
  } : null;
  const profiles = receipt?.profiles;
  if (!input || !Array.isArray(profiles) || profiles.length !== input.rows.length ||
      receipt.school_id !== action.scope.schoolId || receipt.command_id !== action.clientId ||
      receipt.namespace_id !== (action.scope.namespaceId ?? `live:${action.scope.schoolId}`) ||
      receipt.campus_id !== input.campus_placement.campus_id || receipt.effective_from !== input.campus_placement.effective_from ||
      new Set(profiles.map(item => item.profile_id)).size !== profiles.length ||
      new Set(profiles.map(item => item.person_id)).size !== profiles.length ||
      profiles.some((item, index) => {
        const row = input.rows[index]!;
        const person = 'person' in row.profile ? row.profile.person : undefined;
        return !uuid(item.profile_id) || !uuid(item.person_id) || item.row_number !== row.row_number ||
          item.staff_code !== row.profile.staff_code || person && item.person_id !== person.id;
      })) throw new Error('The receipt did not match this exact reviewed staff import.');
  return receipt;
}
