import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import {
  attendanceQueueSchema, initialAttendanceMarksSchema, initialAttendanceRecords,
  participationMarksSchema, participationStatusSchema, participationTransitionSchema,
} from '../attendance/activity-attendance.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';
import { stableHash } from './stable-hash.js';

const staff: Portal[] = ['principal', 'teacher'];
const uuid = z.uuid();
const target = z.strictObject({ id: uuid });
const page = z.number().int().min(1).max(100_000);
const count = z.number().int().nonnegative();
const time = z.iso.datetime({ offset: true });
const state = z.enum(['draft', 'submitted', 'locked']);
const sourceKind = z.enum(['activity', 'daily_class', 'scheduled_session', 'event', 'examination']);
const label = (length: number) => z.string().transform(value => value.replace(/[\p{Cc}]/gu, ' ').trim().slice(0, length));
const queueInput = z.strictObject({
  date: z.iso.date(), page: page.optional(), search: z.string().trim().max(120).optional(),
  view: attendanceQueueSchema.shape.view.removeDefault().optional(), kind: attendanceQueueSchema.shape.kind,
});
const queueRow = z.object({
  id: z.string(), occurrence_id: z.string(), title: label(180), kind: label(60), starts_at: time, ends_at: time,
  time_zone: label(100), place_label: label(180), state, source_kind: sourceKind,
  participant_count: count, recorded_count: count, can_record: z.boolean(), can_review: z.boolean(),
  availability_reason: label(300).nullable(), queue_category: attendanceQueueSchema.shape.view.removeDefault().optional(),
  entry_mode: z.enum(['participation', 'owning_domain', 'legacy']),
});
const finalization = z.object({
  state: z.enum(['automatic_pending', 'review_required']), reason: label(60), scheduled_at: time.nullable(),
});
const registerHeader = z.object({
  id: uuid, title: label(180), kind: label(60), source_kind: sourceKind, revision: count,
  starts_at: time, ends_at: time, time_zone: label(100), place_label: label(180), state,
  submitted_at: time.nullable(), finalized_at: time.nullable(), finalization: finalization.optional(),
});
const personRow = z.object({
  person_id: uuid, name: label(220), status: participationStatusSchema.nullable(), remarks: z.string(),
  requirement: z.enum(['required', 'optional']), revision: count,
});
const register = z.object({
  register: registerHeader, roster: z.array(personRow),
  counts: z.object({ participants: count, recorded: count, unrecorded: count, present: count, absent: count,
    late: count, excused: count, half_day: count }),
  capabilities: z.object({ can_record: z.boolean(), can_submit: z.boolean(), can_finalize: z.boolean(), can_reopen: z.boolean() }),
  allowed_statuses: z.array(participationStatusSchema), availability_reason: label(300).nullable(),
  pending_evidence: z.array(z.unknown()),
});
const detailInput = target.extend({ page: page.optional(), search: z.string().trim().max(120).optional() });
const historyInput = target.extend({ page: page.optional() });
const basisInput = target.extend({ person_ids: z.array(uuid).max(100).optional() });
const historyRow = z.object({
  id: z.string().max(75), action: label(60), person_id: uuid.nullable(), name: label(220).nullable(),
  previous_status: participationStatusSchema.nullable(), status: participationStatusSchema.nullable(),
  actor_name: label(180), reason: z.string().nullable(), remarks: z.string().nullable(), recorded_at: time, register_revision: count,
});

function schoolPath(scope: AgentScope, id?: string, operation?: string) {
  return `/schools/${scope.schoolId}/activities/registers${id ? `/${id}` : ''}${operation ? `/${operation}` : ''}`;
}

function registerHref(input: Partial<z.infer<typeof queueInput>> & { id?: string }) {
  const query = new URLSearchParams({ projection_only: '1' });
  if (input.id) query.set('register_id', input.id);
  if (input.date) query.set('date', input.date);
  if (input.page) query.set('page', String(input.page));
  if (input.search) query.set('search', input.search);
  if (input.view) query.set('attendance_view', input.view);
  if (input.kind) query.set('activity_kind', input.kind);
  return `/areas/attendance/registers?${query.toString()}`;
}

function ordinaryRegister(raw: unknown, id: string) {
  const result = register.parse(raw);
  if (result.register.id !== id) throw new ConflictException('Attendance returned a different register.');
  if (result.register.source_kind === 'event' || result.register.source_kind === 'examination') {
    throw new ForbiddenException('This register is available through its owning event or examination workflow.');
  }
  return result;
}

function boundedPerson(row: z.infer<typeof personRow>) {
  const { person_id: id, ...fields } = row;
  return { id, ...fields };
}

function read(definition: Omit<Capability, 'kind' | 'contract' | 'portals' | 'domain' | 'observationSafety'>): Capability {
  return { ...definition, kind: 'read', domain: 'attendance', portals: staff, observationSafety: 'verified_read',
    contract: observed(definition.title) };
}

const reviewBasisName = 'participation_register_review_basis';
function projectReviewBasis(raw: unknown, input: z.infer<typeof basisInput>) {
  const result = ordinaryRegister(raw, input.id);
  const referenced = new Set(input.person_ids ?? []);
  const records = result.roster.filter(row => referenced.has(row.person_id));
  return {
    register: result.register, counts: result.counts, capabilities: result.capabilities,
    allowed_statuses: result.allowed_statuses, availability_reason: result.availability_reason,
    pending_count: result.pending_evidence.length,
    missing_required: result.roster.filter(row => row.requirement === 'required' && row.status === null).length,
    records: records.map(boundedPerson),
  };
}

const markInput = z.strictObject({
  person_id: uuid, status: participationStatusSchema.nullable(), remarks: z.string().trim().max(500).optional(),
});
const recordsInput = z.array(markInput).min(1).max(100).refine(rows => new Set(rows.map(row => row.person_id)).size === rows.length,
  'Supply each participant only once.');
const transitionReason = participationTransitionSchema.shape.reason;
const markToolFields = z.strictObject({ record_id: uuid, reason: transitionReason, records: recordsInput.optional() });
const reviewRow = markInput.extend({
  remarks: markInput.shape.remarks.unwrap(), previous_status: participationStatusSchema.nullable(),
});
const review = target.extend({ basis_id: uuid, body: participationTransitionSchema.extend({
  register: z.string(), starts_at: time, time_zone: z.string(), previous_state: state,
  records: z.array(reviewRow).max(100).optional(),
}) });

type Action = 'marks' | 'submit' | 'finalize' | 'reopen';
type MarkArgs = { id: string; body: { reason?: string; records?: z.infer<typeof recordsInput> } };

function prepareAction(operation: Action, input: MarkArgs, source: ReturnType<typeof projectReviewBasis>) {
  const { register: current, capabilities, missing_required, records, availability_reason: unavailable } = source;
  const canAct = { marks: capabilities.can_record, submit: capabilities.can_submit, finalize: capabilities.can_finalize, reopen: capabilities.can_reopen };
  if (!canAct[operation]) throw new ForbiddenException(operation === 'marks' || operation === 'submit'
    ? unavailable ?? 'The current appointment, register state or recording window does not allow this action.'
    : 'The current reviewer, state or pending evidence does not allow this action.');
  if (operation === 'submit' && current.state !== 'draft') throw new ConflictException('Only a draft register can be submitted.');
  if (operation === 'reopen' && !input.body.reason) throw new BadRequestException('Provide the actual reason for reopening.');
  if (current.id !== input.id) throw new ConflictException('Attendance returned a different register.');
  let remaining = missing_required;
  const changes = (input.body.records ?? []).flatMap(mark => {
    const previous = records.find(row => row.id === mark.person_id);
    if (!previous) throw new BadRequestException('The selected person is no longer in this attendance register.');
    if (mark.status !== null && !source.allowed_statuses.includes(mark.status)) {
      throw new BadRequestException('This attendance status is outside the register’s allowed status list.');
    }
    const remarks = mark.remarks ?? previous.remarks;
    if (mark.status === previous.status && remarks === previous.remarks) return [];
    if (previous.status !== null && !input.body.reason) throw new BadRequestException('Provide the actual reason for changing saved attendance.');
    if (previous.requirement === 'required') remaining += Number(mark.status === null) - Number(previous.status === null);
    return [{ person_id: mark.person_id, status: mark.status, remarks, previous_status: previous.status }];
  });
  if (operation === 'marks' && changes.length === 0) throw new BadRequestException('These attendance marks have no change to save.');
  if (operation === 'submit' && remaining !== 0) throw new BadRequestException('Record every required participant before submitting. Do not infer missing attendance.');
  const context = { register: current.title, starts_at: current.starts_at, time_zone: current.time_zone,
    previous_state: current.state, expected_revision: current.revision };
  return { id: current.id, body: { ...context, ...(input.body.reason ? { reason: input.body.reason } : {}),
    ...(changes.length ? { records: changes } : {}) } };
}

function registerEffect(definition: {
  operation: Action; name: string; title: string; summary: string; confirmation: string; description: string; toolSchema: z.ZodObject;
}): Capability {
  const { operation, name, title, summary, confirmation, description, toolSchema } = definition;
  return {
    name, title, description, domain: 'attendance', kind: 'write', portals: staff, schema: review, toolSchema,
    permission: operation === 'marks' || operation === 'submit' ? 'attendance.record' : 'attendance.review',
    parseArguments(value) {
      const { record_id: id, ...body } = toolSchema.parse(value);
      return { id, body };
    },
    recordArguments(input) {
      const action = input as MarkArgs;
      return { id: action.id, people: action.body.records?.map(row => row.person_id) };
    },
    prepare: {
      read: reviewBasisName,
      input: (input: MarkArgs) => ({ id: input.id, person_ids: input.body.records?.map(row => row.person_id) }),
      bind: (input: MarkArgs, source: ReturnType<typeof projectReviewBasis>) => prepareAction(operation, input, source),
    },
    request(input, scope) {
      const { id, body: { expected_revision, reason, records } } = review.parse(input);
      const base = { expected_revision, ...(reason ? { reason } : {}) };
      const body = records ? participationMarksSchema.parse({ ...base,
        records: records.map(({ person_id, status, remarks }) => ({ person_id, status, remarks })) })
        : participationTransitionSchema.parse(base);
      return { method: operation === 'marks' ? 'PUT' : 'POST', path: schoolPath(scope, id, operation), body };
    },
    receiptProjection(raw, input) {
      const { id, body } = review.parse(input);
      const { register: result, roster, counts } = ordinaryRegister(raw, id);
      const expectedState: z.infer<typeof state> = operation === 'finalize' ? 'locked'
        : operation === 'marks' ? body.previous_state : 'submitted';
      if (result.revision !== body.expected_revision + 1 || result.state !== expectedState
        || body.records?.some(record => !roster.some(row => row.person_id === record.person_id
          && row.status === record.status && row.remarks === record.remarks))) {
        throw new ConflictException('The owning Attendance response did not confirm this exact register change.');
      }
      return { id: result.id, revision: result.revision, state: result.state, submitted_at: result.submitted_at,
        finalized_at: result.finalized_at, participants: counts.participants, recorded: counts.recorded };
    },
    contract: reviewed(summary, confirmation),
    screen: input => registerHref(target.parse({ id: input.id })),
  };
}

const initialRosterInput = target.extend({ page: page.optional(), search: z.string().trim().max(120).optional() });
const initialSelectedInput = target.extend({ person_ids: z.array(uuid).min(1).max(100) });
const initialMarkTool = z.strictObject({ occurrence_id: uuid, records: initialAttendanceRecords });
const initialRecord = initialAttendanceRecords.element.extend({ name: label(220) });
const initialSource = z.object({
  occurrence_id: uuid, title: label(180), starts_at: time, time_zone: label(100), date: z.iso.date(),
  existing_register_id: uuid.nullable(), source_fingerprint: initialAttendanceMarksSchema.shape.source_fingerprint,
  participants: count, matches: count, page,
  people: z.array(z.object({ id: uuid, name: label(220), requirement: z.enum(['required', 'optional']) })).max(100),
});
const initialMarkReview = target.extend({
  basis_id: uuid,
  source_fingerprint: initialSource.shape.source_fingerprint,
  body: z.strictObject({ activity: z.string(), starts_at: time, time_zone: z.string(), date: z.iso.date(),
    records: z.array(initialRecord).min(1).max(100) }),
});
const initialBasisName = 'initial_activity_attendance_basis';
const initialMarksPath = (scope: AgentScope, id: string) => schoolPath(scope, 'for-occurrence', `${id}/first-marks`);

function exactInitialSource(raw: unknown, id: string) {
  const source = initialSource.parse(raw);
  if (source.occurrence_id !== id) throw new ConflictException('Attendance returned a different scheduled activity.');
  return source;
}

function initialRosterScreen(data: unknown) {
  const source = initialSource.pick({ date: true, existing_register_id: true }).safeParse(data);
  return registerHref(source.success ? { date: source.data.date,
    ...(source.data.existing_register_id ? { id: source.data.existing_register_id } : {}) } : {});
}

const initialAttendanceCapabilities = [
  read({
    name: 'read_initial_activity_roster', title: 'Read an exact scheduled activity before its first attendance',
    description: 'Find named participants and the roster size for an assigned roll-call activity without opening a register. Use the exact scheduled occurrence ID from Attendance or Timetable. If a register already exists, use its saved register ID instead.',
    schema: initialRosterInput, permission: 'attendance.record',
    request(input, scope) {
      const { id, page, search } = initialRosterInput.parse(input);
      return { method: 'GET', path: initialMarksPath(scope, id), query: { page, search } };
    },
    sourceProjection(raw, input) {
      const { id, page } = initialRosterInput.parse(input), source = exactInitialSource(raw, id);
      if (source.page !== (page ?? 1) || source.people.length > 20) throw new ConflictException('Attendance returned a different roster page.');
      const { source_fingerprint, ...publicSource } = source;
      void source_fingerprint;
      return publicSource;
    },
    historySourceMatches: (saved, current) => stableHash(saved) === stableHash(current),
    screen: (_input, _scope, data) => initialRosterScreen(data),
  }),
  read({
    name: initialBasisName, title: 'Exact source for the first observed attendance marks',
    description: 'Recheck only the selected eligible people, current recording authority and the published activity before saving its first marks.',
    schema: initialSelectedInput, permission: 'attendance.record', discoveryHidden: true,
    request(input, scope) {
      const { id, person_ids } = initialSelectedInput.parse(input);
      return { method: 'GET', path: initialMarksPath(scope, id), query: { people: [...person_ids].sort().join(',') } };
    },
    sourceProjection(raw, input) {
      const { id, person_ids } = initialSelectedInput.parse(input), source = exactInitialSource(raw, id);
      const selected = new Set(person_ids);
      if (source.people.some(row => !selected.has(row.id))) throw new ConflictException('Attendance returned a different participant selection.');
      return source;
    },
    screen: (_input, _scope, data) => initialRosterScreen(data),
  }),
  {
    name: 'record_initial_activity_marks', title: 'Save first observed attendance for a scheduled activity',
    description: 'Use only when the user explicitly asks to save marks and supplied each observed status. Look up the exact scheduled roll-call activity and the selected people in read_initial_activity_roster. Saves only these individual marks. Others stay unrecorded and the register stays a draft. If a register already exists, use the ordinary saved register action.',
    domain: 'attendance', portals: staff, permission: 'attendance.record', kind: 'write',
    schema: initialMarkReview, toolSchema: initialMarkTool,
    contract: reviewed('Saves the selected observed marks on this exact scheduled activity. Everyone else remains unrecorded and the register stays a draft.', 'Save first attendance marks'),
    parseArguments(value) {
      const { occurrence_id: id, records } = initialMarkTool.parse(value);
      return { id, records };
    },
    recordArguments(input) {
      const { occurrence_id, records } = initialMarkTool.parse({ occurrence_id: input.id, records: input.records });
      return { id: occurrence_id, people: records.map(row => row.person_id) };
    },
    prepare: {
      read: initialBasisName,
      input(input: { id: string; records: z.infer<typeof initialAttendanceRecords> }) {
        return { id: input.id, person_ids: input.records.map(row => row.person_id) };
      },
      bind(input: { id: string; records: z.infer<typeof initialAttendanceRecords> }, raw: unknown) {
        const source = exactInitialSource(raw, input.id);
        if (source.existing_register_id) throw new ConflictException('This register is already open. Use its saved register action.');
        const records = input.records.map(mark => {
          const person = source.people.find(candidate => candidate.id === mark.person_id);
          if (!person) throw new ConflictException('A selected person is no longer in the expected roster.');
          return { ...mark, name: person.name };
        });
        return { id: input.id, source_fingerprint: source.source_fingerprint,
          body: { activity: source.title, starts_at: source.starts_at, time_zone: source.time_zone, date: source.date, records } };
      },
    },
    request(input, scope) {
      const { id, source_fingerprint, body } = initialMarkReview.parse(input);
      return { method: 'POST', path: initialMarksPath(scope, id), body: initialAttendanceMarksSchema.parse({
        source_fingerprint, records: body.records.map(({ person_id, status, remarks }) => ({ person_id, status, remarks })),
      }) };
    },
    receiptProjection(raw, input) {
      const { id, body } = initialMarkReview.parse(input);
      const result = register.extend({ register: registerHeader.extend({ occurrence_id: uuid }) }).parse(raw);
      if (result.register.occurrence_id !== id || result.register.source_kind !== 'activity'
        || result.register.revision !== 1 || result.register.state !== 'draft' || result.counts.recorded !== body.records.length
        || body.records.some(mark => !result.roster.some(row => row.person_id === mark.person_id && row.status === mark.status && row.remarks === mark.remarks))) {
        throw new ConflictException('The Attendance response did not confirm these exact first marks.');
      }
      return { id: result.register.id, occurrence_id: id, revision: result.register.revision,
        state: result.register.state, recorded: result.counts.recorded, unrecorded: result.counts.unrecorded };
    },
    screen(input, _scope, result) {
      const { body } = initialMarkReview.parse(input);
      const id = z.object({ id: uuid }).safeParse(result);
      return registerHref({ date: body.date, ...(id.success ? { id: id.data.id } : {}) });
    },
  },
] satisfies Capability[];

export const attendanceParityCapabilities: readonly Capability[] = [
  read({
    name: 'find_attendance_registers', title: 'Find attendance registers by date', schema: queueInput,
    description: 'Find accessible registers for a campus-local date, optionally by activity name, type or queue state. An uninitialized roll-call activity may return a scheduled occurrence ID for its first observed marks. Academic and event/examination variants use their own workflows.',
    request(input, scope) {
      return { method: 'GET', path: schoolPath(scope), query: { ...queueInput.parse(input), projection_only: '1', page_size: 8 } };
    },
    sourceProjection(raw, input) {
      const result = z.object({ date: z.iso.date(), page, page_size: z.literal(8), total: count, total_pages: page,
        registers: z.array(queueRow).max(8) }).parse(raw);
      if (result.date !== input.date || result.page !== (input.page ?? 1)) throw new ConflictException('Attendance returned a different date or page.');
      return { ...result, registers: result.registers.map(({ id, occurrence_id, entry_mode, ...row }) => ({ ...row,
        id: entry_mode === 'participation' && id !== occurrence_id && uuid.safeParse(id).success ? id : null,
        ...(row.source_kind === 'activity' && id === occurrence_id && row.can_record && uuid.safeParse(occurrence_id).success ? { initial_occurrence_id: occurrence_id } : {}),
        access: entry_mode === 'owning_domain' ? 'owning_event_or_exam' : entry_mode === 'participation' && id !== occurrence_id ? 'saved_register'
          : row.source_kind === 'activity' && row.can_record ? 'initial_marks_available' : 'open_in_attendance',
      })) };
    },
    screen: input => registerHref(queueInput.parse(input)),
  }),
  read({
    name: 'participation_register_detail', title: 'Read a saved Attendance register', schema: detailInput,
    description: 'Read the exact saved register ID from Find attendance registers or recorded activity attendance. Returns state, recording conditions, counts and a page of 20 people. Filter by participant name to resolve exact people, and distinguish unrecorded from absent. Event and examination editors remain with their owning workflows.',
    request: (input, scope) => ({ method: 'GET', path: schoolPath(scope, detailInput.parse(input).id) }),
    sourceProjection(raw, input) {
      const selected = detailInput.parse(input);
      const result = ordinaryRegister(raw, selected.id);
      const search = selected.search?.toLocaleLowerCase() ?? '';
      const matches = result.roster.filter(row => row.name.toLocaleLowerCase().includes(search));
      const currentPage = selected.page ?? 1;
      return { register: result.register, counts: result.counts, capabilities: result.capabilities,
        allowed_statuses: result.allowed_statuses, availability_reason: result.availability_reason,
        pending_count: result.pending_evidence.length, total_matching: matches.length, page: currentPage,
        total_pages: Math.max(1, Math.ceil(matches.length / 20)),
        roster: matches.slice((currentPage - 1) * 20, currentPage * 20).map(boundedPerson) };
    },
    historySourceMatches: (saved, current) => stableHash(saved) === stableHash(current),
    screen: input => registerHref({ id: detailInput.parse(input).id }),
  }),
  read({
    name: 'participation_register_history', title: 'Read a saved Attendance register’s history', schema: historyInput,
    description: 'Read recorded marks, corrections and register transitions for the exact saved Attendance register. Use its ID from an authorized read. A correction or automatic-policy record is distinct from observing an attendee.',
    request(input, scope) {
      const selected = historyInput.parse(input);
      return { method: 'GET', path: schoolPath(scope, selected.id, 'history'), query: { page: selected.page ?? 1, page_size: 20 } };
    },
    sourceProjection(raw, input) {
      const result = z.object({ page, page_size: z.literal(20), total: count, total_pages: page, history: z.array(historyRow).max(20) }).parse(raw);
      if (result.page !== (input.page ?? 1)) throw new ConflictException('Attendance returned a different history page.');
      return result;
    },
    historySourceMatches: (saved, current) => stableHash(saved) === stableHash(current),
    screen: input => registerHref({ id: historyInput.parse(input).id }),
  }),
  read({
    name: reviewBasisName, title: 'Exact attendance recording and review source', schema: basisInput, discoveryHidden: true,
    description: 'Bind a reviewed change to one saved register, its current revision, selected participants and current owning permissions.',
    request: (input, scope) => ({ method: 'GET', path: schoolPath(scope, basisInput.parse(input).id) }),
    sourceProjection: (raw, input) => projectReviewBasis(raw, basisInput.parse(input)),
    screen: input => registerHref({ id: basisInput.parse(input).id }),
  }),
  registerEffect({
    operation: 'marks', name: 'save_participation_marks', title: 'Save or correct exact attendance marks',
    summary: 'Saves only the reviewed participants’ supplied marks and notes. The register state is unchanged.', confirmation: 'Save attendance marks',
    description: 'Prepare only the selected people and attendance statuses that the user explicitly observed and supplied. Use exact participant IDs from the saved register. Preserve notes unless the user changes them. Copy the user’s reason for correcting a saved mark. Never infer attendance from a schedule, other records, or silence.',
    toolSchema: markToolFields.extend({ records: recordsInput }),
  }),
  registerEffect({
    operation: 'submit', name: 'submit_participation_register', title: 'Submit the exact saved Attendance register',
    summary: 'Submits the dated draft register with its existing marks and any explicitly reviewed changes for owning review.', confirmation: 'Submit register',
    description: 'Prepare a saved draft for submission only when the user explicitly asks. It must have every required participant recorded. You may include only explicit user-observed marks, bound to exact participants. Never fill missing marks from assumptions.',
    toolSchema: markToolFields,
  }),
  registerEffect({
    operation: 'finalize', name: 'finalize_participation_register', title: 'Finalize the exact submitted Attendance register',
    summary: 'Finalizes the submitted register and keeps its history. Corrections require a separate authorized reopening.', confirmation: 'Finalize register',
    description: 'Prepare finalization of an exact submitted register for its appointed reviewer. Requires a human confirmation in Chat and does not review pending evidence or update any person’s mark.',
    toolSchema: markToolFields.omit({ records: true }),
  }),
  registerEffect({
    operation: 'reopen', name: 'reopen_participation_register', title: 'Reopen the exact final Attendance register',
    summary: 'Reopens the final register for correction, retains prior decisions, and records the supplied reason.', confirmation: 'Reopen register',
    description: 'Prepare reopening of an exact final register for its appointed reviewer. Copy the user’s actual reason. Reopening does not change any person’s mark or accept evidence.',
    toolSchema: markToolFields.omit({ records: true }).extend({ reason: transitionReason.unwrap() }),
  }),
  ...initialAttendanceCapabilities,
];
