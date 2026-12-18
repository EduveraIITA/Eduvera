import { randomUUID } from 'node:crypto';
import type { DemoApi, DemoContext } from './shared.js';

type Revision = { id: string; revision: number; status?: string; state?: string };
type Register = {
  register: { id: string; revision: number; state: string };
  roster: { person_id: string; status: string | null }[];
  capabilities: { can_submit: boolean; can_finalize: boolean };
  availability_reason?: string | null;
};
type Subject = 'Physics' | 'Chemistry' | 'Mathematics' | 'Botany' | 'Zoology';
type Lesson = { subject: Subject; instructor: string };

const physics = 'Rahul Joshi';
const chemistry = 'Priya Sharma';
const maths = 'Aditya Patil';
const botany = 'Sneha Rao';
const zoology = 'Neha Verma';
const lesson = (subject: Subject, instructor: string): Lesson => ({ subject, instructor });
const jee = [lesson('Physics', physics), lesson('Mathematics', maths), lesson('Chemistry', chemistry)];
const advancedJee = [lesson('Mathematics', 'Ananya Kulkarni'), lesson('Chemistry', chemistry), lesson('Physics', 'Vikram Deshmukh')];
const neet = [lesson('Chemistry', chemistry), lesson('Physics', physics), lesson('Botany', botany), lesson('Zoology', zoology)];
// Three batches share the early evening shift. The NEET sequence is chosen so
// no teacher teaches in two rooms at the same instant. The two other batches
// use separate shifts. Each batch has two lessons on six working days.
const simultaneousNeet = [
  neet[0]!, neet[1]!, neet[2]!, neet[0]!, neet[1]!, neet[3]!,
  neet[0]!, neet[1]!, neet[2]!, neet[3]!, neet[2]!, neet[3]!,
];
const shiftTimes = {
  early: [['16:00', '16:55'], ['17:00', '18:00']],
  late: [['18:15', '19:10'], ['19:15', '20:15']],
  morning: [['10:00', '10:55'], ['11:00', '12:00']],
};
const demoDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function plusDays(day: string, delta: number) {
  return new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
}
const localInstant = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();
const command = () => ({ idempotency_key: randomUUID() });

function subjectId(ctx: DemoContext, name: Subject) {
  const id = ctx.subjects[name];
  if (!id) throw new Error(`Coaching demo has no ${name} subject.`);
  return id;
}
function findStaff(ctx: DemoContext, name: string) {
  const staff = ctx.staff.find(person => person.name === name);
  if (!staff) throw new Error(`Coaching demo has no staff record for ${name}.`);
  return staff;
}
function byBatch(ctx: DemoContext) {
  const patterns = [
    { find: /JEE.*11/i, sequence: jee, times: shiftTimes.early },
    { find: /JEE.*12/i, sequence: advancedJee, times: shiftTimes.early },
    { find: /NEET.*11/i, sequence: simultaneousNeet, times: shiftTimes.early },
    { find: /NEET.*12/i, sequence: neet, times: shiftTimes.late },
    { find: /JEE.*Dropper/i, sequence: jee, times: shiftTimes.morning },
  ];
  return patterns.map(pattern => {
    const batch = ctx.batches.find(item => pattern.find.test(item.name));
    if (!batch || !batch.roomId || batch.learners.length !== 24) throw new Error(`Expected one 24-learner coaching batch for ${pattern.find}.`);
    return { ...pattern, batch };
  });
}

async function configureAttendance(ctx: DemoContext) {
  const path = `/api/v1/operating-rules/${ctx.schoolId}`;
  const { revision, ...existing } = await ctx.actors.owner.json<{ revision: number; [key: string]: unknown }>(path);
  const saved = await ctx.actors.owner.json<{ attendance_academic_mode: string }>(path, 'POST', {
    ...existing, expected_revision: revision, attendance_academic_mode: 'scheduled_session',
    attendance_academic_channels: ['staff_roll_call'], attendance_finalization_mode: 'principal_review',
  });
  if (saved.attendance_academic_mode !== 'scheduled_session') throw new Error('Coaching session attendance policy was not retained.');
}

async function timetable(ctx: DemoContext, startsOn: string, endsOn: string) {
  const owner = ctx.actors.owner;
  const school = { school_id: ctx.schoolId };
  const plans: { batchId: string; versionId: string; periods: number }[] = [];
  const scheduled: { weekday: number; start: string; end: string; room: string; instructor: string }[] = [];
  for (const { batch, sequence, times } of byBatch(ctx)) {
    const periods = Array.from({ length: 12 }, (_, index) => {
      const item = sequence[index % sequence.length]!;
      const person = findStaff(ctx, item.instructor);
      const [starts_at, ends_at] = times[index % 2]!;
      const weekday = Math.floor(index / 2) + 1;
      const current = { weekday, start: starts_at!, end: ends_at!, room: batch.roomId, instructor: item.instructor };
      if (scheduled.some(other => other.weekday === weekday && current.start < other.end && other.start < current.end &&
        (other.room === current.room || other.instructor === current.instructor))) throw new Error(`Demo timetable overlap for ${batch.name}: ${item.instructor}.`);
      scheduled.push(current);
      // The director has an administrator membership. Schedule his canonical
      // campus person, since the teacher-account picker expects a staff account.
      const teacherUser = person.userId && item.instructor !== 'Vikram Deshmukh' ? person.userId : null;
      return { id: randomUUID(), weekday, period_number: index % 2 + 1, starts_at, ends_at,
        subject_id: subjectId(ctx, item.subject), teacher_user_id: teacherUser, teacher_person_id: teacherUser ? null : person.personId,
        title: item.subject, slot_type: 'class', room: '', space_id: batch.roomId };
    });
    const dates = { starts_on: startsOn, ends_on: endsOn };
    const draft = await owner.json<Revision>('/api/v1/schedule-planning/drafts', 'POST', {
      ...school, ...command(), ...dates, term_id: ctx.termId, class_section_id: batch.id,
    });
    const base = `/api/v1/schedule-planning/${draft.id}`;
    const saved = await owner.json<Revision & { warnings: string[] }>(`${base}/save`, 'POST', {
      ...school, ...command(), ...dates, expected_revision: draft.revision, periods,
    });
    if (saved.warnings.length) throw new Error(`Unresolved demo schedule conflicts: ${saved.warnings.join(', ')}`);
    await owner.json(`${base}/publish`, 'POST', { ...school, ...command(), expected_revision: saved.revision });
    plans.push({ batchId: batch.id, versionId: draft.id, periods: periods.length });
  }
  return plans;
}

const assignments = [
  { title: 'Motion and vectors: practice set', instructions: 'Solve the displacement and velocity problems from today’s handout. Show units and explain two vectors.', due: -17, submit: true, review: true },
  { title: 'Newton’s laws: reasoning worksheet', instructions: 'Draw free-body diagrams for three situations. Explain the net force on each object.', due: -5, submit: true, review: false },
  { title: 'Work, energy and power: revision', instructions: 'Solve five work-energy questions and record where you made mistakes.', due: -1, submit: false, review: false },
  { title: 'Thermodynamics: weekly preparation', instructions: 'Review the first law and solve four heat transfer questions before the next lesson.', due: 3, submit: false, review: false },
] as const;

async function seedAssignments(ctx: DemoContext, today: string, history: boolean) {
  const teacher = ctx.actors.teacher, student = ctx.actors.student;
  const actorId = findStaff(ctx, physics).userId;
  if (!actorId) throw new Error('The Physics instructor has no signed-in account.');
  const first = ctx.batches.find(batch => /JEE.*11/i.test(batch.name))!;
  const learner = first.learners[0]!;
  const evidence: { id: string; batchId: string; audience: number; submitted: boolean; reviewed: boolean }[] = [];
  for (const batch of ctx.batches) {
    // Different classes share authentic published work; the demo learner can
    // complete and revisit work in their own class using their own credentials.
    const selected = batch.id === first.id && history ? assignments : assignments.slice(-1);
    for (const spec of selected) {
      const assignmentId = randomUUID();
      const path = `/api/v1/learning/assignments/${assignmentId}/`;
      const saved = await teacher.json<Revision>('/api/v1/learning/assignments/', 'POST', {
        command_id: randomUUID(), expected_revision: 0, assignment_id: assignmentId,
        class_section_id: batch.id, term_id: ctx.termId, subject_id: subjectId(ctx, 'Physics'), reviewer_id: actorId,
        title: spec.title, instructions: spec.instructions, due_at: localInstant(plusDays(today, spec.due), '21:00'),
        cutoff_at: null, submission_mode: 'text', max_attempts: null, policy_version: 1, resubmission_mode: 'on_request',
      });
      const preview = await teacher.json<{ publication_preview: { count: number; audience_hash: string } }>(`${path}?authoring=1`);
      if (preview.publication_preview.count !== 24) throw new Error(`Assignment audience for ${batch.name} is not the complete class.`);
      await teacher.json(`${path}publish/`, 'POST', { command_id: randomUUID(), expected_revision: saved.revision,
        audience_hash: preview.publication_preview.audience_hash });
      if (batch.id === first.id && spec.submit) {
        const workPath = `${path}work/${learner.studentId}/`;
        const draft = await student.json<{ revision: number }>(workPath, 'PUT', { command_id: randomUUID(), expected_revision: 0,
          body: spec.review ? 'Displacement is the vector from the initial position to the final position. Velocity is displacement per unit time. In question 2 the final velocity is 12 m/s east.' : 'Free-body diagram 1: weight acts down, the normal reaction acts up and the applied force acts to the right. The net horizontal force is 8 N.' });
        const attemptId = randomUUID();
        await student.json(`${workPath}submit/`, 'POST', { command_id: randomUUID(), expected_revision: draft.revision, attempt_id: attemptId });
        if (spec.review) await teacher.json(`${workPath}review/`, 'POST', { command_id: randomUUID(), expected_revision: 1,
          review_id: randomUUID(), attempt_id: attemptId, decision: 'reviewed', feedback: 'Clear reasoning and correct units. Continue to check the direction of vector answers.' });
        const read = await student.json<{ attempts: { attempt_id?: string; review?: { decision: string } | null }[] }>(workPath);
        if (read.attempts.length !== 1 || (spec.review && read.attempts[0]?.review?.decision !== 'reviewed')) throw new Error('The submitted learning work was not readable by its learner.');
      }
      evidence.push({ id: assignmentId, batchId: batch.id, audience: 24, submitted: batch.id === first.id && spec.submit, reviewed: batch.id === first.id && spec.review });
    }
  }
  return evidence;
}

async function seedMockTests(ctx: DemoContext, day: string, history: boolean, gradingPolicyId: string) {
  const owner = ctx.actors.owner, actor = findStaff(ctx, physics).userId, moderator = findStaff(ctx, 'Vikram Deshmukh').userId;
  if (!actor || !moderator) throw new Error('Demo assessment needs separate signed-in examiner and moderator.');
  const root = `/api/v1/schools/${ctx.schoolId}/assessments`;
  const workspace = await owner.json<{ cycles: (Revision & { code: string; term_id: string })[]; assessments: (Revision & { cycle_id: string; class_section_id: string; title: string; subject_id: string; examiner_user_id: string; moderator_user_id: string })[] }>(`${root}/workspace/`);
  const retainedCycles = workspace.cycles.filter(item => item.term_id === ctx.termId && item.code === 'DEC-MOCK');
  if (retainedCycles.length > 1) throw new Error('Ambiguous coaching mock-test cycle.');
  const cycle = retainedCycles[0] ?? await owner.json<Revision>(`${root}/cycles/`, 'POST', { term_id: ctx.termId,
    name: 'December mock-test series', code: 'DEC-MOCK', starts_on: '2026-11-20', ends_on: '2027-03-31', result_label: 'Mock test progress', ...command() });
  const result: { batchId: string; assessmentId: string; subjectId: string; published: boolean }[] = [];
  const action = (api: DemoApi, row: Revision, next: string, note?: string) => api.json<Revision>(`${root}/${row.id}/actions/${next}/`, 'POST', {
    expected_revision: row.revision, ...command(), ...(note ? { note } : {}),
  });
  for (const [index, batch] of ctx.batches.entries()) {
    const subject = subjectId(ctx, 'Physics');
    for (const upcoming of history ? [false, true] : [true]) {
      const title = upcoming ? 'Physics mock test — next series' : 'Physics mock test — mechanics';
      const retained = workspace.assessments.filter(item => item.cycle_id === cycle.id && item.class_section_id === batch.id && item.title === title);
      if (retained.length > 1 || retained.some(item => item.subject_id !== subject || item.examiner_user_id !== actor || item.moderator_user_id !== moderator)) throw new Error(`Ambiguous or changed retained assessment for ${batch.name}.`);
      let row = retained[0] ?? await owner.json<Revision>(`${root}/`, 'POST', {
        cycle_id: cycle.id, class_section_id: batch.id, subject_id: subject, title,
        assessment_kind: 'quiz', maximum_marks: 100, scheduled_at: localInstant(plusDays(day, upcoming ? 3 + index : -10), '15:00'), duration_minutes: 60,
        examiner_user_id: actor, moderator_user_id: moderator, grading_policy_id: gradingPolicyId, evidence_requirement: 'none', venue: 'Aaroh Learning Centre',
        instructions: 'Closed-book practice, 25 objective questions of four marks each.',
      });
      if (row.status === 'draft') row = await action(owner, row, 'schedule');
      if (!upcoming) {
        if (row.status === 'scheduled') row = await action(owner, row, 'open-marking');
        if (row.status === 'marking') {
          const endpoint = `${root}/${row.id}/`;
          const detail = await ctx.actors.teacher.json<{ results: { id: string; revision: number; outcome: string }[] }>(endpoint);
          if (detail.results.length !== batch.learners.length) throw new Error(`Mock test roster for ${batch.name} does not match enrolled students.`);
          const unmarked = detail.results.map((entry, studentIndex) => ({ entry, studentIndex })).filter(({ entry }) => entry.outcome === 'unrecorded');
          if (unmarked.length) row = await ctx.actors.teacher.json<Revision>(`${endpoint}results/`, 'POST', {
            expected_assessment_revision: row.revision,
            results: unmarked.map(({ entry, studentIndex }) => ({ result_id: entry.id, expected_revision: entry.revision,
              outcome: 'scored', marks: 4 * (9 + ((studentIndex * 13 + index * 7 + 29) % 17)), reason: 'Marked against the mechanics answer key' })),
          });
          row = await action(ctx.actors.teacher, row, 'submit');
        }
        if (row.status === 'submitted') row = await action(owner, row, 'approve', 'Independently checked marks against the answer key and roster.');
        if (row.status === 'moderated') row = await action(owner, row, 'publish', 'Release reviewed mock-test results to learners and guardians.');
        if (row.status !== 'published') throw new Error(`The mock test for ${batch.name} was not published.`);
      } else if (row.status !== 'scheduled') throw new Error(`Unexpected upcoming mock test state for ${batch.name}: ${row.status}.`);
      result.push({ batchId: batch.id, subjectId: subject, assessmentId: row.id, published: !upcoming });
    }
  }
  return result;
}

const bands = [
  { code: 'D', label: 'Needs support', minimum_percentage: 0, maximum_percentage: 39.99 },
  { code: 'C', label: 'Developing', minimum_percentage: 40, maximum_percentage: 59.99 },
  { code: 'B', label: 'On track', minimum_percentage: 60, maximum_percentage: 79.99 },
  { code: 'A', label: 'Strong', minimum_percentage: 80, maximum_percentage: 100 },
];
async function seedGradingPolicy(ctx: DemoContext) {
  const path = `/api/v1/schools/${ctx.schoolId}/academic-reports/policies/`;
  const current = await ctx.actors.owner.json<{ policies: (Revision & { code: string })[] }>(path);
  const retained = current.policies.filter(policy => policy.code === 'AAROH-MOCK');
  if (retained.length > 1) throw new Error('Ambiguous retained coaching grading policy.');
  if (retained[0]?.status === 'active') return retained[0].id;
  const saved = retained[0] ?? await ctx.actors.owner.json<Revision>(path, 'POST', {
    name: 'Coaching mock-test percentage', code: 'AAROH-MOCK', ...command(),
    configuration: { schema_version: 1, result_format: 'percentage', decimal_places: 2,
      aggregation: 'equal', absence_treatment: 'incomplete', exemption_treatment: 'exclude',
      bands: bands.map(band => ({ ...band, passed: band.minimum_percentage >= 40, grade_points: null })) },
  });
  const active = await ctx.actors.owner.json<Revision>(`${path}${saved.id}/activate/`, 'POST', {
    expected_revision: saved.revision, note: 'Approved coaching progress and support thresholds.', ...command(),
  });
  if (active.status !== 'active') throw new Error('Demo grading policy did not activate.');
  return active.id;
}
async function seedReports(ctx: DemoContext, mockTests: Awaited<ReturnType<typeof seedMockTests>>, gradingPolicyId: string) {
  const owner = ctx.actors.owner;
  const root = `/api/v1/schools/${ctx.schoolId}/academic-reports`;
  const receipts: { batchId: string; reportId: string; learners: number }[] = [];
  const workspace = await owner.json<{ schemes: (Revision & { code: string; class_section_id: string; grading_policy_id: string })[]; batches: (Revision & { scheme_id: string })[] }>(`${root}/workspace/`);
  for (const [index, mock] of mockTests.filter(test => test.published).entries()) {
    const batch = ctx.batches.find(item => item.id === mock.batchId)!;
    const code = `DEC-PHYS-${index + 1}`;
    const retained = workspace.schemes.filter(item => item.code === code && item.class_section_id === batch.id);
    if (retained.length > 1 || retained.some(item => item.grading_policy_id !== gradingPolicyId)) throw new Error(`Ambiguous retained progress report scheme for ${batch.name}.`);
    let scheme = retained[0] ?? await owner.json<Revision>(`${root}/schemes/`, 'POST', { term_id: ctx.termId, class_section_id: batch.id,
      name: 'December Physics progress report', code, absence_treatment: 'incomplete', review_mode: 'owner_review', grading_policy_id: gradingPolicyId, ...command() });
    const path = `${root}/schemes/${scheme.id}/`;
    if (scheme.status === 'draft') {
      const detail = await owner.json<{ subjects: { subject_id: string }[] }>(path);
      if (!detail.subjects.some(item => item.subject_id === mock.subjectId)) scheme = await owner.json<Revision>(`${path}subjects/`, 'PUT', { expected_revision: scheme.revision,
        subject_id: mock.subjectId, pass_percentage: 40, components: [{ code: 'MOCK', name: 'Mechanics mock test', weight_percentage: 100, assessment_ids: [mock.assessmentId] }], ...command() });
      scheme = await owner.json<Revision>(`${path}activate/`, 'POST', { expected_revision: scheme.revision, note: 'Reviewed scoring bands and published mock-test source.', ...command() });
    }
    if (scheme.status !== 'active') throw new Error(`Unexpected report scheme status for ${batch.name}: ${scheme.status}.`);
    const batches = workspace.batches.filter(item => item.scheme_id === scheme.id);
    if (batches.length > 1) throw new Error(`Ambiguous retained progress report release for ${batch.name}.`);
    const release = batches[0] ?? await owner.json<Revision>(`${path}generate/`, 'POST', { expected_revision: scheme.revision, correction_reason: '', ...command() });
    const releasePath = `${root}/batches/${release.id}/`;
    const detail = await owner.json<{ batch: Revision; students: { student_id: string; comment_revision: number }[] }>(releasePath);
    if (detail.students.length !== 24) throw new Error(`Progress report for ${batch.name} has incorrect enrollment count.`);
    let state = detail.batch;
    if (state.status === 'draft') state = await owner.json<Revision>(`${releasePath}actions/review/`, 'POST', { expected_revision: state.revision,
      note: 'Reviewed every learner result against the published mock test.', ...command() });
    if (state.status === 'reviewed') state = await owner.json<Revision>(`${releasePath}actions/publish/`, 'POST', { expected_revision: state.revision, note: 'Release coaching progress reports to learners.', ...command() });
    if (state.status !== 'published') throw new Error(`Unexpected progress report release state for ${batch.name}: ${state.status}.`);
    receipts.push({ batchId: batch.id, reportId: release.id, learners: detail.students.length });
  }
  return receipts;
}

async function attendanceHistory(ctx: DemoContext, first: string, today: string) {
  if (!ctx.advanceClock) return { days: 0, registers: 0, marks: 0, present: 0, late: 0, absent: 0, excused: 0, awaitingReview: 0 };
  const owner = ctx.actors.owner;
  const root = `/api/v1/schools/${ctx.schoolId}/activities/registers`;
  const stats = { days: 0, registers: 0, marks: 0, present: 0, late: 0, absent: 0, excused: 0, awaitingReview: 0 };
  // Each date advances the isolated server's fixture-only execution clock.
  // Attendance is then recorded against the actual owner-published occurrence
  // and exact current roster; no database writes to attendance tables are used.
  for (let day = first; day < today; day = plusDays(day, 1)) {
    if (new Date(`${day}T12:00:00Z`).getUTCDay() === 0) continue;
    await ctx.advanceClock(localInstant(day, '21:15'));
    const queue = await owner.json<{ registers: { id: string; source_kind: string; can_record: boolean; participant_count: number; title: string; state: string }[] }>(`${root}?date=${day}&page_size=50`);
    const rows = queue.registers.filter(row => row.source_kind === 'scheduled_session');
    if (!rows.length) continue; // Explicit configured closure dates can have no sessions.
    if (rows.some(row => row.participant_count !== 24 || row.id.startsWith('legacy:'))) throw new Error(`Academic participation bridge did not materialize the expected rosters for ${day}.`);
    for (const [registerIndex, row] of rows.entries()) {
      const detail = await owner.json<Register>(`${root}/${row.id}`);
      if (!detail.capabilities.can_submit || detail.roster.length !== 24) throw new Error(`Cannot submit actual roster for ${day}: ${row.title} (${detail.availability_reason ?? 'roster mismatch'}).`);
      const records = detail.roster.map((person, studentIndex) => {
        const value = (studentIndex * 17 + registerIndex * 19 + stats.days * 23) % 100;
        const status = value < 88 ? 'present' : value < 93 ? 'late' : value < 98 ? 'absent' : 'excused';
        stats[status]++;
        return { person_id: person.person_id, status, remarks: status === 'excused' ? 'Guardian informed the centre.' : status === 'late' ? 'Joined during the opening recap.' : '' };
      });
      const submitted = await owner.json<Register>(`${root}/${row.id}/submit`, 'POST', { expected_revision: detail.register.revision, records });
      if (submitted.register.state !== 'submitted' && submitted.register.state !== 'locked') throw new Error(`Attendance did not submit for ${row.title}.`);
      const leaveForReview = day === plusDays(today, -1) && registerIndex === rows.length - 1;
      if (submitted.register.state === 'submitted' && !leaveForReview) {
        const finalized = await owner.json<Register>(`${root}/${row.id}/finalize`, 'POST', { expected_revision: submitted.register.revision });
        if (finalized.register.state !== 'locked') throw new Error(`Attendance did not finalize for ${row.title}.`);
      } else if (submitted.register.state === 'submitted') stats.awaitingReview++;
      stats.registers++;
      stats.marks += records.length;
    }
    stats.days++;
    console.log(`[academics] attendance recorded for ${day}: ${rows.length} registers, ${stats.marks} cumulative marks.`);
  }
  if (!stats.registers) throw new Error('No historical attendance was materialized.');
  return stats;
}

export async function seedAcademics(ctx: DemoContext) {
  const today = demoDate();
  const initial = await ctx.actors.owner.json<{ school_date: string }>(`/api/v1/schedule-planning?term_id=${ctx.termId}`);
  const first = ctx.advanceClock ? plusDays(initial.school_date, 2) : plusDays(today, 1);
  if (ctx.advanceClock && first >= today) throw new Error('Historical seed requires an isolated clock before the sales-demo date.');
  await configureAttendance(ctx);
  const schedules = await timetable(ctx, first, '2027-03-31');
  console.log(`[academics] published ${schedules.length} timetables, ${schedules.reduce((total, row) => total + row.periods, 0)} weekly periods.`);
  const learning = await seedAssignments(ctx, today, Boolean(ctx.advanceClock));
  const attendance = await attendanceHistory(ctx, first, today);
  // Assessment appointments have their own wall-clock timestamp. Return to
  // present-day execution before using those newly created staff permissions.
  if (ctx.advanceClock) await ctx.advanceClock('');
  return { schedules, attendance, assignments: learning, ...await seedAcademicResults(ctx, Boolean(ctx.advanceClock)) };
}

/** A separate results tail can resume a committed timetable/attendance seed.
 * Retained assessment and report IDs are re-read through the owning APIs;
 * previously accepted results are never erased or duplicated on retry. */
export async function seedAcademicResults(ctx: DemoContext, history = true) {
  const today = demoDate();
  if (ctx.advanceClock) await ctx.advanceClock('');
  const gradingPolicyId = await seedGradingPolicy(ctx);
  const mockTests = await seedMockTests(ctx, today, history, gradingPolicyId);
  const reports = await seedReports(ctx, mockTests, gradingPolicyId);
  const firstBatch = ctx.batches.find(batch => /JEE.*11/i.test(batch.name))!;
  const learner = firstBatch.learners[0]!;
  const otherLearner = firstBatch.learners[1]!;
  const family = { assessed: 0, reports: 0 };
  if (history) {
    const assessments = `/api/v1/schools/${ctx.schoolId}/assessments`;
    const reportRoot = `/api/v1/schools/${ctx.schoolId}/academic-reports`;
    for (const [path, key] of [[assessments, 'results'], [reportRoot, 'reports']] as const) {
      const own = await ctx.actors.student.json<Record<typeof key, unknown[]>>(`${path}/mine/?person_id=${learner.personId}`);
      const guardian = await ctx.actors.parent.json<Record<typeof key, unknown[]>>(`${path}/family/?student_id=${learner.studentId}`);
      if (!own[key].length || own[key].length !== guardian[key].length) throw new Error(`Published ${key} must be visible to both linked learner and guardian.`);
      const outside = await ctx.actors.parent.request(`${path}/family/?student_id=${otherLearner.studentId}`);
      if (![403, 404].includes(outside.status)) throw new Error(`Guardian must not read another learner's ${key}.`);
      if (key === 'results') family.assessed = own[key].length;
      else family.reports = own[key].length;
    }
  }
  return { assessments: mockTests, gradingPolicyId, reports, family };
}
