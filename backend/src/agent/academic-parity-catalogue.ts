import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import { lessonSave, sessionCommand, sessionDate, sessionMaterial, sessionUuid, teachingSessionHref } from '../teaching-sessions/teaching-session.contracts.js';
import { assessmentWorkHref } from '../workspace/canonical-application-links.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability, Portal } from './catalogue.js';

const teachingDomain = 'timetable';
const teachingPath = '/learning/sessions';
const staff: Portal[] = ['principal', 'teacher'];
const instructorsAndStudents: Portal[] = [...staff, 'student'];
const page = z.number().int().min(1).max(10000);
const teachingListInput = z.strictObject({ date: sessionDate, page: page.optional() });
const teachingSource = z.strictObject({ id: sessionUuid, date: sessionDate });
const teachingToolSource = z.strictObject({ record_id: sessionUuid, date: sessionDate });
const maybeInstant = z.iso.datetime().nullable();
const lessonState = z.enum(['empty', 'prepared', 'reported']);
const referenceText = z.string();
const sessionSummary = teachingSource.extend({
  title: referenceText, group_label: referenceText, starts_at: z.iso.datetime(), ends_at: z.iso.datetime(),
  timezone: referenceText, place_label: referenceText, teacher_name: referenceText.nullable(),
  source_kind: z.enum(['academic', 'activity']), state: z.enum(['expected', 'cancelled']), lesson_state: lessonState,
}).strip();
const materialSummary = z.object({
  id: sessionUuid, title: referenceText, kind: z.enum(['link', 'text', 'file']),
  body: z.string().max(20000), shared: z.boolean(), replaces_material_id: sessionUuid.nullable(),
});
const lessonSummary = z.object({
  revision: z.number().int().nonnegative(), state: lessonState,
  topic: z.string().max(180), learner_notes: z.string().max(8000), reported_at: maybeInstant,
});
const exactSession = z.object({
  session: sessionSummary, lesson: lessonSummary, materials: z.array(materialSummary).max(50),
  previous_lesson: z.object({ id: sessionUuid, date: sessionDate, topic: referenceText, learner_notes: referenceText }).nullable(),
});
const exactPreparation = exactSession.extend({
  session: sessionSummary.extend({ source_fingerprint: sessionCommand.shape.source_fingerprint }),
  lesson: lessonSummary.extend({ preparation: z.string().max(8000).optional() }),
  capabilities: z.object({ can_read_preparation: z.boolean(), can_manage: z.boolean() }),
});
type Preparation = z.infer<typeof exactPreparation>;
const teachingList = z.object({
  date: sessionDate, page, page_size: z.literal(10), total: z.number().int().nonnegative(),
  total_pages: page, items: z.array(sessionSummary).max(10),
});
const prepareTool = teachingToolSource.extend({ preparation: lessonSave.shape.preparation.unwrap() });
const reportTool = teachingToolSource.extend({
  topic: lessonSave.shape.topic.unwrap().min(1), learner_notes: lessonSave.shape.learner_notes.unwrap().optional(),
  reason: lessonSave.shape.reason.unwrap().optional(),
});
const materialFields = z.strictObject({
  title: sessionMaterial.shape.title, kind: sessionMaterial.shape.kind, url: sessionMaterial.shape.url.unwrap().optional(),
  body: sessionMaterial.shape.body.unwrap().optional(), shared: sessionMaterial.shape.shared,
  replaces_material_id: sessionMaterial.shape.replaces_material_id.unwrap().optional(),
});
const addMaterialTool = teachingToolSource.extend(materialFields.shape);
const lessonFields = z.strictObject({
  preparation: lessonSave.shape.preparation.unwrap(), topic: lessonSave.shape.topic.unwrap(),
  learner_notes: lessonSave.shape.learner_notes.unwrap(), reason: lessonSave.shape.reason.unwrap(),
  state: lessonSave.shape.state,
});
const reviewLabels = { session_title: referenceText, group_label: referenceText, date: sessionDate };
const reviewLesson = lessonFields.extend(reviewLabels);
const reviewMaterial = materialFields.extend(reviewLabels);
const concurrency = sessionCommand.omit({ command_id: true });
const lessonApproval = teachingSource.extend({ source: concurrency, body: reviewLesson, basis_id: sessionUuid });
const materialApproval = teachingSource.extend({ source: concurrency, body: reviewMaterial, basis_id: sessionUuid });
const workDetail = 'teaching_session_preparation';
const assessmentDates = z.strictObject({ from: sessionDate, to: sessionDate }).refine(
  ({ from,to }) => from <= to && Date.parse(to) - Date.parse(from) <= 92 * 86_400_000,
  'Choose an inclusive window of up to 93 days.',
);
const assessmentDateItem = z.object({
  id: sessionUuid, title: referenceText, date: sessionDate, scheduled_at: z.iso.datetime(),
  duration_minutes: z.number().int().positive().nullable(), venue: referenceText,
  subject_name: referenceText, class_name: referenceText,
  context_kind: z.enum(['class_term','learning_offering']).optional(),
});
const assessmentReadiness = z.object({
  checked_at: z.iso.datetime(), can_schedule: z.boolean(), candidate_count: z.number().int().nonnegative(),
  room_capacity: z.number().int().nonnegative().nullable(), accepted_invigilator_count: z.number().int().nonnegative(),
  required_invigilator_count: z.number().int().nonnegative(), blockers: z.array(z.object({ code: z.string(), source: z.string() })),
});
const teachingSummaryWindow = z.strictObject({ start: sessionDate, end: sessionDate }).refine(
  ({ start,end }) => start <= end && Date.parse(end) - Date.parse(start) <= 369 * 86_400_000,
  'Choose an inclusive timetable window of up to 370 days.',
);
const scheduleCount = z.number().int().nonnegative();
const timetableCounts = z.object({
  periods: scheduleCount, classes: scheduleCount, pending: scheduleCount, accepted: scheduleCount,
  declined: scheduleCount, cancelled: scheduleCount,
});
const timetableSummary = z.object({ start: sessionDate, end: sessionDate,
  days: z.array(timetableCounts.extend({ date: sessionDate })).max(370), totals: timetableCounts });

function sessionListHref(date: string) {
  return `/areas/timetable/session?${new URLSearchParams({ date }).toString()}`;
}

function sessionSourceRequest(input: z.infer<typeof teachingSource>) {
  return { method: 'GET' as const, path: `${teachingPath}/${input.id}`, query: { date: input.date, projection_only: '1' } };
}

function assertExactSession(input: Record<string, unknown>, output: z.infer<typeof sessionSummary>) {
  if (input.id !== output.id || input.date !== output.date) throw new ConflictException('The teaching API returned a different dated session.');
}

function sharedSessionSummary(summary: z.infer<typeof sessionSummary>) {
  return { ...summary, lesson_state: summary.lesson_state === 'reported' ? 'reported' as const : 'empty' as const };
}

function instructorSource(raw: unknown, id: string, date: string): Preparation {
  const source = exactPreparation.parse(raw);
  assertExactSession({ id, date }, source.session);
  if (!source.capabilities.can_read_preparation || source.lesson.preparation === undefined) {
    throw new ForbiddenException('Your current teaching responsibility does not permit opening private preparation for this session.');
  }
  return source;
}

function reviewContext(args: z.infer<typeof teachingSource>, raw: unknown) {
  const prepared = instructorSource(raw, args.id, args.date);
  if (!prepared.capabilities.can_manage || prepared.session.state !== 'expected') {
    throw new ForbiddenException('The owning timetable must assign this active session to you before the lesson can change.');
  }
  const { lesson, session } = prepared;
  return { prepared, source: { expected_revision: lesson.revision, source_fingerprint: session.source_fingerprint },
    display: { date: session.date, session_title: session.title, group_label: session.group_label } };
}

const lessonRequest: NonNullable<Capability['request']> = (input, _scope, actionId) => {
  const { id, date, source, body } = lessonApproval.parse(input);
  return { method: 'PUT', path: `${teachingPath}/${id}/lesson`, query: { date },
    body: lessonSave.parse({ ...lessonFields.strip().parse(body), ...source, command_id: actionId }) };
};

const prepareRead = {
  read: workDetail,
  input: (args: z.infer<typeof teachingSource>) => ({ id: args.id, date: args.date }),
};
const sessionScreen = (input: z.infer<typeof teachingSource>) => teachingSessionHref(input.id, input.date);
const lessonTarget = (input: Record<string, unknown>) => ({ id: input.id });

export const academicParityCapabilities: readonly Capability[] = [
  {
    name: 'teaching_timetable_summary', title: 'My teaching month or year', domain: teachingDomain,
    portals: staff, permission: 'timetable.view', kind: 'read', schema: teachingSummaryWindow, observationSafety: 'verified_read',
    description: 'Summarize your published teaching periods, classes, coverage responses and cancellations over a date range. Use this for teaching workload across a month or year, and the daily timetable for individual period details. It does not verify teaching or attendance.',
    contract: observed('Reads the signed-in instructor’s published academic schedule and coverage counts.'),
    request: (input, scope) => ({ method: 'GET', path: '/day-plans/teacher/summary',
      query: { school_id: scope.schoolId, ...teachingSummaryWindow.parse(input) } }),
    sourceProjection(raw, input) {
      const { start,end } = teachingSummaryWindow.parse(input);
      const projection = timetableSummary.parse(raw);
      if (projection.start !== start || projection.end !== end || projection.days.some(day => day.date < start || day.date > end)) {
        throw new ConflictException('The timetable API returned an unexpected summary window.');
      }
      return projection;
    },
    modelProjection(value: z.infer<typeof timetableSummary>) {
      if (value.days.length <= 31) return value;
      const months = new Map<string,z.infer<typeof timetableCounts>>();
      for (const day of value.days) {
        const month = day.date.slice(0,7);
        const totals = months.get(month) ?? { periods: 0, classes: 0, pending: 0, accepted: 0, declined: 0, cancelled: 0 };
        for (const kind of ['periods','classes','pending','accepted','declined','cancelled'] as const) totals[kind] += day[kind];
        months.set(month,totals);
      }
      return { start: value.start, end: value.end, totals: value.totals, months: [...months].map(([month,counts]) => ({ month,...counts })) };
    },
    screen(input) {
      const { start,end } = teachingSummaryWindow.parse(input);
      const view = start.slice(0,7) === end.slice(0,7) ? 'month' : 'year';
      return `/areas/timetable/schedule?${new URLSearchParams({ source: 'academic', date: start, view }).toString()}`;
    },
  },
  {
    name: 'scheduled_assessment_dates', title: 'Scheduled assessments and exam dates', domain: 'assessments',
    portals: ['principal','teacher','parent','student'], kind: 'read', schema: assessmentDates, observationSafety: 'verified_read',
    description: 'Find visible scheduled assessment dates by campus-local date range, including school classes, course offerings, eligible learner dates and assigned invigilation. This shows dates, times and locations, without private marks and drafts.',
    contract: observed('Reads currently authorized scheduled assessment dates from Calendar.'),
    request(input, scope) {
      const { from,to } = assessmentDates.parse(input);
      return { method: 'GET', path: `/schools/${scope.schoolId}/assessments/calendar`, query: { from,to,academic_context: 'offering_v1',
        ...(scope.portal==='parent'||scope.portal==='student'?{student_id:sessionUuid.parse(scope.studentId)}:{}) } };
    },
    sourceProjection(raw, input) {
      const range = assessmentDates.parse(input);
      const { items } = z.object({ items: z.array(assessmentDateItem) }).parse(raw);
      if (items.some(item => item.date < range.from || item.date > range.to)) {
        throw new ConflictException('The assessment API returned dates outside the requested window.');
      }
      return { ...range, items: items.slice(0,40), total: items.length, partial: items.length > 40 };
    },
    screen: (input, scope) => `/areas/calendar?${new URLSearchParams({date: assessmentDates.parse(input).from,
      ...(scope.portal==='parent'||scope.portal==='student'?{scope:scope.portal==='parent'?'dependent':'self',student_id:sessionUuid.parse(scope.studentId)}:{})}).toString()}`,
  },
  {
    name: 'exam_schedule_readiness', title: 'Read examination scheduling readiness', domain: 'assessments',
    portals: staff, kind: 'read', schema: z.strictObject({ id: sessionUuid }), observationSafety: 'verified_read',
    description: 'Check planning readiness of an exact physical assessment from an authorized assessment read. Reports roster counts, room capacity, accepted invigilator counts and blocker codes. Readiness is planning evidence, never proof of attendance or that an exam happened.',
    contract: observed('Reads the current conditions that can block scheduling this assessment.'),
    request: (input, scope) => ({ method: 'GET', path: `/schools/${scope.schoolId}/assessments/${sessionUuid.parse(input.id)}/sitting/readiness` }),
    sourceProjection: raw => assessmentReadiness.parse(raw),
    screen: (input, scope) => assessmentWorkHref(scope.accountRole==='admin'||scope.permissions.includes('assessments.moderate')?'manage':'assigned',sessionUuid.parse(input.id)),
  },
  {
    name: 'scheduled_teaching_sessions', title: 'Teaching sessions on a date', domain: teachingDomain, portals: instructorsAndStudents,
    description: 'Find your exact dated lesson or teaching session by subject, group and time. Includes authorized classes, courses and scheduled activities. Use the session ID from here for details or changes.',
    kind: 'read', schema: teachingListInput, observationSafety: 'verified_read',
    contract: observed('Reads available teaching sessions without opening an attendance register.'),
    request: input => ({ method: 'GET', path: teachingPath, query: { ...teachingListInput.parse(input), projection_only: '1' } }),
    sourceProjection(raw, input) {
      const projection = teachingList.parse(raw);
      if (projection.date !== input.date || projection.page !== (input.page ?? 1) || projection.items.some(item => item.date !== input.date)) {
        throw new ConflictException('The teaching API returned a different date or page.');
      }
      return { ...projection, items: projection.items.map(sharedSessionSummary) };
    },
    screen: (input: z.infer<typeof teachingListInput>) => sessionListHref(input.date),
  },
  {
    name: 'teaching_session_details', title: 'Shared teaching session details', domain: teachingDomain, portals: instructorsAndStudents,
    description: 'Read the exact session’s timetable context, reported topic and learner notes, shared resource titles or text, and previous reported lesson. An expected session or a reported topic does not prove attendance.',
    kind: 'read', schema: teachingSource, observationSafety: 'verified_read',
    contract: observed('Reads the selected session’s shared information without initializing a lesson or register.'),
    request: sessionSourceRequest,
    sourceProjection(raw, input) {
      const projection = exactSession.parse(raw);
      assertExactSession(input,projection.session);
      const reported = projection.lesson.state === 'reported';
      return { ...projection, session: sharedSessionSummary(projection.session), lesson: reported
        ? { state: 'reported', topic: projection.lesson.topic, learner_notes: projection.lesson.learner_notes, reported_at: projection.lesson.reported_at }
        : { state: 'empty', topic: '', learner_notes: '', reported_at: null },
      materials: projection.materials.filter(item => item.shared) };
    },
    screen: sessionScreen,
  },
  {
    name: workDetail, title: 'Private teaching preparation', domain: teachingDomain, portals: staff,
    description: 'Read your current staff preparation, learner notes and saved resources for an exact session from the teaching schedule. This source is only available while the owning Teaching Session permits private preparation access.',
    kind: 'read', schema: teachingSource, observationSafety: 'verified_read',
    contract: observed('Reads private lesson preparation only under current teaching responsibility.'),
    request: sessionSourceRequest,
    sourceProjection: (raw, input) => {
      const source = teachingSource.parse(input);
      return instructorSource(raw, source.id, source.date);
    },
    modelProjection(value: Preparation) {
      return { ...value, session: sessionSummary.parse(value.session) };
    },
    screen: sessionScreen,
  },
  {
    name: 'save_teaching_preparation', title: 'Save private lesson preparation', domain: teachingDomain, portals: staff,
    description: 'Prepare the requested replacement for the private preparation notes of an authorized lesson. Keeps existing title and learner notes, and never reports teaching or attendance.',
    kind: 'write', schema: lessonApproval, toolSchema: prepareTool, recordArguments: lessonTarget,
    contract: reviewed('Saves the exact reviewed private preparation text for the selected dated lesson.', 'Save lesson preparation'),
    parseArguments(value) {
      const { record_id, date, preparation } = prepareTool.parse(value);
      return { id: record_id, date, preparation };
    },
    prepare: {
      ...prepareRead,
      bind(args: z.infer<typeof teachingSource> & { preparation: string }, raw) {
        const { prepared: { lesson }, source, display } = reviewContext(args, raw);
        if (lesson.state === 'reported') throw new ConflictException('The lesson has already been reported. Use the exact coverage correction with a reason.');
        if (args.preparation === lesson.preparation) throw new BadRequestException('Supply the new preparation text.');
        return { id: args.id, date: args.date, source, body: {
          ...display, preparation: args.preparation, topic: lesson.topic, learner_notes: lesson.learner_notes, state: 'prepared', reason: '',
        } };
      },
    },
    request: lessonRequest,
    screen: sessionScreen,
  },
  {
    name: 'report_teaching_coverage', title: 'Report what was taught', domain: teachingDomain, portals: staff,
    description: 'Prepare the instructor’s explicitly supplied topic and optional learner notes for the exact dated session. If correcting an existing report, require the reason given by the instructor. Never infer actual teaching from the timetable or infer attendance.',
    kind: 'write', schema: lessonApproval, toolSchema: reportTool, recordArguments: lessonTarget,
    contract: reviewed('Records the instructor’s reviewed report of what was taught. It does not record attendance.', 'Report lesson coverage'),
    parseArguments(value) {
      const { record_id, date, ...fields } = reportTool.parse(value);
      return { id: record_id, date, ...fields };
    },
    prepare: {
      ...prepareRead,
      bind(args: z.infer<typeof teachingSource> & { topic: string; learner_notes?: string; reason?: string }, raw) {
        const { prepared: { lesson, session }, source, display } = reviewContext(args, raw);
        if (executionNow().getTime() < Date.parse(session.starts_at)) throw new BadRequestException('Report what was taught after the session starts.');
        if (lesson.state === 'reported' && (args.reason?.length ?? 0) < 3) {
          throw new BadRequestException('Provide the instructor’s reason for correcting the existing lesson report.');
        }
        return { id: args.id, date: args.date, source, body: {
          ...display, preparation: lesson.preparation, topic: args.topic,
          learner_notes: args.learner_notes ?? lesson.learner_notes, state: 'reported', reason: args.reason ?? '',
        } };
      },
    },
    request: lessonRequest,
    screen: sessionScreen,
  },
  {
    name: 'add_teaching_resource', title: 'Add a lesson link or text resource', domain: teachingDomain, portals: staff,
    description: 'Prepare an explicit link or text resource on the exact teaching session. Ask whether it should be shared with current participants or kept for staff. To create a replacement resource version, identify an existing resource from the same session. Binary files need the owning app.',
    kind: 'write', schema: materialApproval, toolSchema: addMaterialTool,
    recordArguments: input => ({ id: input.id, resource: (input.body as { replaces_material_id?: string }).replaces_material_id }),
    contract: reviewed('Adds the reviewed immutable resource version with the exact audience the instructor selects.', 'Save lesson resource'),
    parseArguments(value) {
      const { record_id, date, ...body } = addMaterialTool.parse(value);
      return { id: record_id, date, body };
    },
    prepare: {
      ...prepareRead,
      bind(args: z.infer<typeof teachingSource> & { body: z.infer<typeof materialFields> }, raw) {
        const { prepared, source, display } = reviewContext(args, raw);
        if (args.body.replaces_material_id && !prepared.materials.some(material => material.id === args.body.replaces_material_id)) {
          throw new BadRequestException('Choose an existing resource from this exact teaching session.');
        }
        return { id: args.id, date: args.date, source, body: { ...args.body, ...display } };
      },
    },
    request(input, _scope, actionId) {
      const { id, date, source, body } = materialApproval.parse(input);
      return { method: 'POST', path: `${teachingPath}/${id}/materials`, query: { date },
        body: sessionMaterial.parse({ ...materialFields.strip().parse(body), ...source, command_id: actionId, material_id: actionId }) };
    },
    screen: sessionScreen,
  },
];
