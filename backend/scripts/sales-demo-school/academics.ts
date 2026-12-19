import { randomUUID } from 'node:crypto';
import { schoolSubjectNames, schoolTeacherIndex, schoolTermEnd, type DemoApi, type DemoContext } from './shared.js';

type Subject = typeof schoolSubjectNames[number];
type Revision = { id: string; revision: number; status?: string; state?: string };
type Lesson = { subject: Subject; teacherIndex: number };
type Period = { weekday: number; period_number: number; starts_at: string; ends_at: string; lesson: Lesson };
type Schedule = { batchId: string; versionId: string; periods: Period[] };
type Register = {
  register: { id: string; revision: number; state: string };
  roster: { person_id: string; status: string | null }[];
  capabilities: { can_submit: boolean; can_finalize: boolean };
  availability_reason?: string | null;
};
type AssessmentReceipt = {
  assessmentId: string; batchId: string; subject: Subject; subjectId: string; examiner: 'teacher' | 'admin';
  scheduledAt: string; published: boolean; physical: boolean;
};
type PhysicalSitting = {
  sitting: { id: string; revision: number; state: string };
  invigilators: { id: string; user_id: string; revision: number; status: string }[];
  candidates: { candidate_id: string; student_id: string; attendance_revision: number; attendance_status: string }[];
};

const weeklyLessons: Record<Subject, number> = {
  English: 6, Hindi: 5, Mathematics: 6, Science: 5, 'Social Science': 4,
  'Computer Science': 3, 'Physical Education': 3, Art: 2,
};
const weekdayTimes = [
  ['08:30', '09:15'], ['09:20', '10:05'], ['10:20', '11:05'],
  ['11:10', '11:55'], ['12:35', '13:20'], ['13:25', '14:10'],
] as const;
const saturdayTimes = weekdayTimes.slice(0, 4);
const slots = Array.from({ length: 6 }, (_, day) =>
  (day === 5 ? saturdayTimes : weekdayTimes).map(([starts_at, ends_at], period) =>
    ({ weekday: day + 1, period_number: period + 1, starts_at, ends_at }))).flat();
const weeklyCount = slots.length;
const demoDate = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const plusDays = (day: string, delta: number) => new Date(Date.parse(`${day}T12:00:00Z`) + delta * 86_400_000).toISOString().slice(0, 10);
const localInstant = (day: string, time: string) => new Date(`${day}T${time}:00+05:30`).toISOString();
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
const command = () => ({ idempotency_key: randomUUID() });
const subjectId = (ctx: DemoContext, subject: Subject) => {
  const id = ctx.subjects[subject];
  if (!id) throw new Error(`School fixture has no ${subject} subject.`);
  return id;
};

/** Edge-colour the exact class/teacher weekly lesson graph. Dummy rows fill
 * teacher capacity gaps only in memory; matching one edge per class per slot
 * guarantees no two classes or teachers overlap and all weekly targets hold. */
export function schoolWeeklyPeriods(): Period[][] {
  const teachers = [...new Set(Array.from({ length: 10 }, (_, batch) =>
    schoolSubjectNames.map(subject => schoolTeacherIndex(subject, batch))).flat())].sort((a, b) => a - b);
  const remaining = Array.from({ length: teachers.length }, () => new Map<number, Lesson[]>());
  const loads = new Map(teachers.map(teacher => [teacher, 0]));
  for (let batch = 0; batch < 10; batch++) for (const subject of schoolSubjectNames) {
    const teacherIndex = schoolTeacherIndex(subject, batch);
    const matches = remaining[batch]!.get(teacherIndex) ?? [];
    for (let lesson = 0; lesson < weeklyLessons[subject]; lesson++) matches.push({ subject, teacherIndex });
    remaining[batch]!.set(teacherIndex, matches);
    loads.set(teacherIndex, loads.get(teacherIndex)! + weeklyLessons[subject]);
  }
  if (Object.values(weeklyLessons).reduce((sum, count) => sum + count, 0) !== weeklyCount) throw new Error('School weekly subjects must fill every period.');
  let dummy = 10, used = 0;
  for (const teacherIndex of teachers) {
    const unused = weeklyCount - loads.get(teacherIndex)!;
    if (unused < 0) throw new Error(`Teacher appointment ${teacherIndex} exceeds a full teaching week.`);
    for (let position = 0; position < unused; position++) {
      const teacherSlots = remaining[dummy]?.get(teacherIndex) ?? [];
      if (!remaining[dummy]) throw new Error('Weekly teacher deficit exceeds dummy capacity.');
      // A dummy edge carries no subject for any real class and is never saved.
      teacherSlots.push({ subject: 'Art', teacherIndex });
      remaining[dummy]!.set(teacherIndex, teacherSlots);
      if (++used === weeklyCount) { dummy++; used = 0; }
    }
  }
  if (dummy !== teachers.length || used !== 0) throw new Error('Weekly graph is not regular.');
  const schedule: Period[][] = Array.from({ length: 10 }, () => []);
  for (const [slotIndex, slot] of slots.entries()) {
    const matching = new Map<number, number>();
    function assign(batch: number, visited: Set<number>): boolean {
      const preferred = [...remaining[batch]!.entries()].filter(([, queue]) => queue.length);
      // Vary the deterministic preference across slots and leave maximum
      // outstanding load earlier in the matching search.
      const rotation = (slotIndex + batch * 3) % preferred.length;
      const candidates = [...preferred.slice(rotation), ...preferred.slice(0, rotation)]
        .sort((a, b) => b[1].length - a[1].length);
      for (const [teacherIndex] of candidates) {
        if (visited.has(teacherIndex)) continue;
        visited.add(teacherIndex);
        const existing = matching.get(teacherIndex);
        if (existing === undefined || assign(existing, visited)) {
          matching.set(teacherIndex, batch); return true;
        }
      }
      return false;
    }
    for (let batch = 0; batch < teachers.length; batch++) {
      if (!assign(batch, new Set())) throw new Error(`Cannot assign the full school slot ${slotIndex + 1}.`);
    }
    if (matching.size !== teachers.length) throw new Error('School slot does not use a complete matching.');
    for (const [teacherIndex, batch] of matching) {
      const lesson = remaining[batch]!.get(teacherIndex)!.shift()!;
      if (batch < 10) schedule[batch]!.push({ ...slot, lesson });
    }
  }
  return schedule;
}

async function configureAttendance(ctx: DemoContext) {
  const path = `/api/v1/operating-rules/${ctx.schoolId}`;
  const { revision, ...existing } = await ctx.actors.owner.json<{ revision: number; [key: string]: unknown }>(path);
  const saved = await ctx.actors.owner.json<{ attendance_academic_mode: string }>(path, 'POST', {
    ...existing, expected_revision: revision, attendance_academic_mode: 'daily_class',
    attendance_academic_channels: ['staff_roll_call'], attendance_finalization_mode: 'principal_review',
  });
  if (saved.attendance_academic_mode !== 'daily_class') throw new Error('School daily attendance policy was not retained.');
}

async function timetable(ctx: DemoContext, startsOn: string) {
  const owner = ctx.actors.owner, periods = schoolWeeklyPeriods();
  const school = { school_id: ctx.schoolId }, dates = { starts_on: startsOn, ends_on: schoolTermEnd };
  const schedules: Schedule[] = [];
  const retained = await owner.json<{ versions: (Revision & { class_section_id: string; starts_on: string; ends_on: string; periods: unknown[]; baseline: boolean })[] }>(`/api/v1/schedule-planning?term_id=${ctx.termId}`);
  for (const [batchIndex, batch] of ctx.batches.entries()) {
    if (batch.learners.length !== 24) throw new Error(`${batch.name} must have exactly 24 learners.`);
    const week = periods[batchIndex]!;
    const published = retained.versions.filter(version => !version.baseline && version.class_section_id === batch.id && version.state === 'published' && version.starts_on.slice(0,10) === startsOn && version.ends_on.slice(0,10) === schoolTermEnd);
    if (published.length > 1 || published.some(item => item.periods.length !== week.length)) throw new Error(`Ambiguous retained school timetable for ${batch.name}.`);
    if (published.length) { schedules.push({ batchId: batch.id, versionId: published[0]!.id, periods: week }); continue; }
    const draft = await owner.json<Revision>('/api/v1/schedule-planning/drafts', 'POST', {
      ...school, ...command(), ...dates, term_id: ctx.termId, class_section_id: batch.id,
    });
    const base = `/api/v1/schedule-planning/${draft.id}`;
    const saved = await owner.json<Revision & { warnings: string[] }>(`${base}/save`, 'POST', {
      ...school, ...command(), ...dates, expected_revision: draft.revision,
      periods: week.map(({ lesson, ...slot }) => {
        const teacher = ctx.staff[lesson.teacherIndex]!;
        if (!teacher) throw new Error('Missing exact scheduled staff member.');
        // Administrator login accounts are scheduled via their canonical staff
        // person, not a teacher-account alias.
        const teacherUser = lesson.teacherIndex > 1 ? teacher.userId ?? null : null;
        return { ...slot, id: randomUUID(), subject_id: subjectId(ctx, lesson.subject),
          teacher_user_id: teacherUser, teacher_person_id: teacherUser ? null : teacher.personId,
          title: lesson.subject, slot_type: 'class', room: '', space_id: batch.roomId };
      }),
    });
    if (saved.warnings.length) throw new Error(`Unresolved school timetable conflicts for ${batch.name}: ${saved.warnings.join(', ')}`);
    await owner.json(`${base}/publish`, 'POST', { ...school, ...command(), expected_revision: saved.revision });
    schedules.push({ batchId: batch.id, versionId: draft.id, periods: week });
  }
  return schedules;
}

const writingTasks = [
  { title: 'Reading comprehension: identify evidence', instructions: 'Read the passage in the class notebook. Answer questions 1–5 in complete sentences and cite one supporting detail for each answer.', due: -7, submit: true, review: true },
  { title: 'Writing workshop: paragraph draft', instructions: 'Write a paragraph describing a community space. Include a topic sentence, three well-organized details and an ending.', due: -3, submit: true, review: false },
  { title: 'Vocabulary and sentence revision', instructions: 'Revise this week’s spelling words and use five in sentences of your own.', due: -1, submit: false, review: false },
  { title: 'Independent reading journal', instructions: 'Read for twenty minutes. Summarize the reading in five lines and write one question to discuss in class.', due: 3, submit: false, review: false },
] as const;

async function seedAssignments(ctx: DemoContext, today: string) {
  const teacher = ctx.actors.teacher, student = ctx.actors.student;
  const actorId = ctx.actorUserIds.teacher;
  const receipts: { id: string; batchId: string; audience: number; submitted: boolean; reviewed: boolean }[] = [];
  for (const [index, batch] of ctx.batches.entries()) {
    const tasks = index === 0 ? writingTasks : [writingTasks[0], writingTasks[3]];
    const retained = await teacher.json<{ items: (Revision & {title: string; subject_id: string; reviewer_id: string; state: string})[]; has_more: boolean }>(`/api/v1/learning/assignments/?class_section_id=${batch.id}`);
    if (retained.has_more) throw new Error('Unexpected extra school assignments during seed.');
    for (const spec of tasks) {
      const existing = retained.items.filter(item => item.title === spec.title);
      if (existing.length > 1 || existing.some(item => item.subject_id !== subjectId(ctx, 'English') || item.reviewer_id !== actorId || item.state !== 'published')) throw new Error(`Ambiguous retained assignment for ${batch.name}.`);
      if (existing.length) {
        if (index === 0 && spec.submit) {
          const retainedWork = await student.json<{ attempts: {review?: {decision: string} | null}[] }>(`/api/v1/learning/assignments/${existing[0]!.id}/work/${batch.learners[0]!.studentId}/`);
          if (retainedWork.attempts.length !== 1 || (spec.review && retainedWork.attempts[0]?.review?.decision !== 'reviewed')) throw new Error('Incomplete retained school assignment attempt.');
        }
        receipts.push({ id: existing[0]!.id, batchId: batch.id, audience: batch.learners.length, submitted: index === 0 && spec.submit, reviewed: index === 0 && spec.review });
        continue;
      }
      const assignmentId = randomUUID(), path = `/api/v1/learning/assignments/${assignmentId}/`;
      const saved = await teacher.json<Revision>('/api/v1/learning/assignments/', 'POST', {
        command_id: randomUUID(), expected_revision: 0, assignment_id: assignmentId,
        class_section_id: batch.id, term_id: ctx.termId, subject_id: subjectId(ctx, 'English'), reviewer_id: actorId,
        title: spec.title, instructions: spec.instructions, due_at: localInstant(plusDays(today, spec.due), '19:00'),
        cutoff_at: null, submission_mode: 'text', max_attempts: null, policy_version: 1, resubmission_mode: 'on_request',
      });
      const preview = await teacher.json<{ publication_preview: { count: number; audience_hash: string } }>(`${path}?authoring=1`);
      if (preview.publication_preview.count !== batch.learners.length) throw new Error(`Incomplete assignment audience in ${batch.name}.`);
      await teacher.json(`${path}publish/`, 'POST', { command_id: randomUUID(), expected_revision: saved.revision,
        audience_hash: preview.publication_preview.audience_hash });
      if (index === 0 && spec.submit) {
        const workPath = `${path}work/${batch.learners[0]!.studentId}/`;
        const draft = await student.json<{ revision: number }>(workPath, 'PUT', {
          command_id: randomUUID(), expected_revision: 0,
          body: spec.review ? 'The narrator visits the library to find information. The description of a crowded reading table supports this answer.' :
            'Our school garden is a peaceful place. It has rows of flowering plants, benches beside the path, and birds in the trees. Students look after it together.',
        });
        const attemptId = randomUUID();
        await student.json(`${workPath}submit/`, 'POST', { command_id: randomUUID(), expected_revision: draft.revision, attempt_id: attemptId });
        if (spec.review) await teacher.json(`${workPath}review/`, 'POST', { command_id: randomUUID(), expected_revision: 1,
          review_id: randomUUID(), attempt_id: attemptId, decision: 'reviewed',
          feedback: 'Good use of the passage to support an answer. Include a second quotation when comparing characters.',
        });
      }
      receipts.push({ id: assignmentId, batchId: batch.id, audience: batch.learners.length,
        submitted: index === 0 && spec.submit, reviewed: index === 0 && spec.review });
    }
  }
  return receipts;
}

async function gradingPolicy(ctx: DemoContext) {
  const path = `/api/v1/schools/${ctx.schoolId}/academic-reports/policies/`, owner = ctx.actors.owner;
  const bands = [
    { code: 'E', label: 'Needs support', minimum_percentage: 0, maximum_percentage: 39.99 },
    { code: 'D', label: 'Developing', minimum_percentage: 40, maximum_percentage: 54.99 },
    { code: 'C', label: 'Satisfactory', minimum_percentage: 55, maximum_percentage: 69.99 },
    { code: 'B', label: 'Good', minimum_percentage: 70, maximum_percentage: 84.99 },
    { code: 'A', label: 'Excellent', minimum_percentage: 85, maximum_percentage: 100 },
  ];
  const retained = await owner.json<{ policies: (Revision & {code: string})[] }>(path);
  const existing = retained.policies.filter(item => item.code === 'NGS-2026');
  if (existing.length > 1) throw new Error('Ambiguous retained school grading policy.');
  if (existing[0]?.status === 'active') return existing[0].id;
  const saved = existing[0] ?? await owner.json<Revision>(path, 'POST', {
    name: 'School percentage and achievement bands', code: 'NGS-2026', ...command(),
    configuration: { schema_version: 1, result_format: 'percentage', decimal_places: 2, aggregation: 'equal',
      absence_treatment: 'incomplete', exemption_treatment: 'exclude',
      bands: bands.map(band => ({ ...band, passed: band.minimum_percentage >= 40, grade_points: null })) },
  });
  const active = await owner.json<Revision>(`${path}${saved.id}/activate/`, 'POST', { ...command(), expected_revision: saved.revision,
    note: 'Reviewed institutional achievement bands for the demonstration academic year.' });
  if (active.status !== 'active') throw new Error('School grading policy was not activated.');
  return active.id;
}

function assessmentAction(api: DemoApi, root: string, row: Revision, action: string, note?: string) {
  return api.json<Revision>(`${root}/${row.id}/actions/${action}/`, 'POST', {
    ...command(), expected_revision: row.revision, ...(note ? { note } : {}),
  });
}

function nextSubjectSlot(schedule: Schedule, from: string, subject: Subject) {
  for (let day = from; day <= plusDays(from, 7); day = plusDays(day, 1)) {
    const period = schedule.periods.find(slot => slot.weekday === weekday(day) && slot.lesson.subject === subject);
    if (period) return localInstant(day, period.starts_at);
  }
  throw new Error(`No ${subject} period found for ${schedule.batchId}.`);
}

async function configureInvigilation(ctx: DemoContext) {
  const path = `/api/v1/schools/${ctx.schoolId}/assessments/invigilation-invitations/`;
  type Policy = { policy: { revision: number; enabled: boolean; recipient_person_ids: string[] }; eligible_recipients: { person_id: string; user_id: string }[]; readiness: {can_create_invitations: boolean} };
  const current = await ctx.actors.owner.json<Policy>(path);
  const selected = [ctx.actorUserIds.teacher, ctx.actorUserIds.admin].map(id => current.eligible_recipients.find(item => item.user_id === id)?.person_id);
  if (selected.some(item => !item)) throw new Error('School examination invigilators lack active eligible staff identities.');
  if (current.policy.enabled) {
    if (!current.readiness.can_create_invitations || selected.some(item => !current.policy.recipient_person_ids.includes(item!))) throw new Error('Retained school invitation policy does not cover the selected invigilators.');
    return;
  }
  const approved = await ctx.actors.owner.json<Policy>(path, 'POST', { ...command(), expected_revision: current.policy.revision,
    enabled: true, recipient_person_ids: selected, response_due_minutes: 1440, expires_after_minutes: 2880,
    approval_note: 'Approved named examination invigilators for the school December assessment cycle.' });
  if (!approved.policy.enabled || !approved.readiness.can_create_invitations) throw new Error('School examination invitation policy did not activate.');
}

async function planAssessments(ctx: DemoContext, schedules: Schedule[], policyId: string, today: string) {
  const owner = ctx.actors.owner, root = `/api/v1/schools/${ctx.schoolId}/assessments`;
  const retained = await owner.json<{ cycles: (Revision & {code: string; term_id: string})[]; assessments: (Revision & { class_section_id: string; title: string; cycle_id: string; scheduled_at: string })[] }>(`${root}/workspace/`);
  const cycles = retained.cycles.filter(item => item.code === 'NGS-DEC' && item.term_id === ctx.termId);
  if (cycles.length > 1) throw new Error('Ambiguous school assessment cycle.');
  const cycle = cycles[0] ?? await owner.json<Revision>(`${root}/cycles/`, 'POST', {
    ...command(), term_id: ctx.termId, name: 'December learning review', code: 'NGS-DEC', starts_on: '2026-12-07',
    ends_on: '2027-01-31', result_label: 'December progress',
  });
  const receipts: AssessmentReceipt[] = [];
  const exams: { assessmentId: string; batchId: string; date: string; startsAt: string; endsAt: string; invigilator: 'teacher'|'admin'; revision: number }[] = [];
  for (const [index, batch] of ctx.batches.entries()) {
    const schedule = schedules[index]!;
    const invigilator = index % 2 === 0 ? 'teacher' : 'admin';
    const date = plusDays(today, -11 + Math.floor(index / 2));
    const examStart = weekday(date) === 6 ? '12:15' : '14:25';
    const examEnd = weekday(date) === 6 ? '13:15' : '15:25';
    const startsAt = localInstant(date, examStart);
    const rootInput = { cycle_id: cycle.id, class_section_id: batch.id, grading_policy_id: policyId, evidence_requirement: 'none' };
    const priorExams = retained.assessments.filter(item => item.cycle_id === cycle.id && item.class_section_id === batch.id && item.title === 'December English written examination');
    if (priorExams.length > 1 || priorExams.some(item => item.scheduled_at !== startsAt)) throw new Error('Ambiguous retained school exam.');
    let english: Revision = priorExams[0] ?? await owner.json<Revision>(`${root}/`, 'POST', {
      ...rootInput, subject_id: subjectId(ctx, 'English'), assessment_kind: 'exam',
      title: 'December English written examination', maximum_marks: 80, scheduled_at: startsAt,
      duration_minutes: 60, examiner_user_id: ctx.actorUserIds.teacher, moderator_user_id: ctx.actorUserIds.owner,
      space_id: batch.roomId, invigilator_user_ids: [ctx.actorUserIds[invigilator]], reviewed_time_zone: 'Asia/Kolkata',
      venue: '', instructions: 'Reading comprehension, vocabulary and written expression. Answer all sections of the paper.',
    });
    const assigned = await owner.json<PhysicalSitting>(`${root}/${english.id}/sitting/`);
    const offer = assigned.invigilators.find(item => item.user_id === ctx.actorUserIds[invigilator]);
    if (!offer) throw new Error(`Missing accepted-duty offer for ${batch.name}.`);
    if (offer.status === 'offered') await ctx.actors[invigilator].json(`${root}/${english.id}/sitting/invigilators/${offer.id}/response/`, 'POST', {
      command_id: randomUUID(), expected_revision: offer.revision, decision: 'accepted',
      note: 'I will invigilate the scheduled examination and record the actual candidate attendance.',
    });
    if (english.status === 'draft') english = await assessmentAction(owner, root, english, 'schedule');
    if (english.status !== 'scheduled') throw new Error(`English examination was not scheduled for ${batch.name}.`);
    exams.push({ assessmentId: english.id, batchId: batch.id, date, startsAt, endsAt: localInstant(date, examEnd), invigilator, revision: english.revision });

    // Class tests use an actual period for Mathematics. Both past and new
    // assessment schedules are accepted before the fixture clock reaches them.
    for (const upcoming of [false, true]) {
      const at = nextSubjectSlot(schedule, plusDays(today, upcoming ? 2 : -5), 'Mathematics');
      const title = upcoming ? 'Mathematics class test — revision' : 'December Mathematics class test';
      const prior = retained.assessments.filter(item => item.cycle_id === cycle.id && item.class_section_id === batch.id && item.title === title);
      if (prior.length > 1 || prior.some(item => item.scheduled_at !== at)) throw new Error('Ambiguous retained school class test.');
      let maths: Revision = prior[0] ?? await owner.json<Revision>(`${root}/`, 'POST', {
        ...rootInput, subject_id: subjectId(ctx, 'Mathematics'), assessment_kind: 'class_test',
        title,
        maximum_marks: 40, scheduled_at: at, duration_minutes: 35, examiner_user_id: ctx.actorUserIds.admin,
        moderator_user_id: ctx.actorUserIds.owner, venue: '',
        instructions: 'Show your calculations and explain your reasoning in the answer space provided.',
      });
      if (maths.status === 'draft') maths = await assessmentAction(owner, root, maths, 'schedule');
      if (maths.status !== 'scheduled') throw new Error('School class test did not schedule.');
      receipts.push({ assessmentId: maths.id, batchId: batch.id, subject: 'Mathematics', subjectId: subjectId(ctx, 'Mathematics'),
        examiner: 'admin', scheduledAt: at, published: !upcoming, physical: false });
    }
    receipts.push({ assessmentId: english.id, batchId: batch.id, subject: 'English', subjectId: subjectId(ctx, 'English'),
      examiner: 'teacher', scheduledAt: startsAt, published: true, physical: true });
  }
  return { receipts, exams, cycleId: cycle.id };
}

async function attendanceHistory(ctx: DemoContext, first: string, today: string, exams: Awaited<ReturnType<typeof planAssessments>>['exams']) {
  if (!ctx.advanceClock) throw new Error('School attendance history requires the isolated fixture clock.');
  const owner = ctx.actors.owner, root = `/api/v1/schools/${ctx.schoolId}/activities/registers`;
  const examRoot = `/api/v1/schools/${ctx.schoolId}/assessments`;
  const stats = { days: 0, registers: 0, marks: 0, present: 0, late: 0, absent: 0, excused: 0,
    awaitingReview: 0, completedExaminations: 0, examinationCandidates: 0 };
  for (let day = first; day < today; day = plusDays(day, 1)) {
    if (weekday(day) === 7) continue;
    await ctx.advanceClock(localInstant(day, weekday(day) === 6 ? '12:00' : '14:15'));
    const queue = await owner.json<{ registers: { id: string; source_kind: string; participant_count: number; title: string; state: string }[] }>(`${root}?date=${day}&page_size=50`);
    const rows = queue.registers.filter(row => row.source_kind === 'daily_class');
    if (rows.length !== ctx.batches.length || rows.some(row => row.participant_count !== 24 || row.id.startsWith('legacy:'))) {
      throw new Error(`Expected 10 native school daily registers on ${day}; received ${rows.length}.`);
    }
    for (const [registerIndex, row] of rows.entries()) {
      const detail = await owner.json<Register>(`${root}/${row.id}`);
      if (!detail.capabilities.can_submit || detail.roster.length !== 24) throw new Error(`Cannot submit school register ${row.title} on ${day} (${detail.availability_reason ?? 'roster mismatch'}).`);
      const records = detail.roster.map((person, studentIndex) => {
        const sample = (studentIndex * 17 + registerIndex * 13 + stats.days * 31) % 100;
        const status = sample < 92 ? 'present' : sample < 95 ? 'late' : sample < 99 ? 'absent' : 'excused';
        stats[status]++;
        return { person_id: person.person_id, status, remarks: status === 'excused' ? 'Guardian informed the school.' : status === 'late' ? 'Arrived after morning assembly.' : '' };
      });
      const submitted = await owner.json<Register>(`${root}/${row.id}/submit`, 'POST', { expected_revision: detail.register.revision, records });
      if (!['submitted', 'locked'].includes(submitted.register.state)) throw new Error(`School register did not submit: ${row.title}.`);
      const pending = day === plusDays(today, -1) && registerIndex === rows.length - 1;
      if (submitted.register.state === 'submitted' && !pending) {
        const final = await owner.json<Register>(`${root}/${row.id}/finalize`, 'POST', { expected_revision: submitted.register.revision });
        if (final.register.state !== 'locked') throw new Error(`School register did not finalize: ${row.title}.`);
      } else if (submitted.register.state === 'submitted') stats.awaitingReview++;
      stats.registers++; stats.marks += records.length;
    }
    stats.days++;

    // One sitting per classroom; two distinct, explicitly accepting
    // invigilators can run their exams concurrently after the lesson day.
    const scheduledExams = exams.filter(item => item.date === day);
    const ongoing: { exam: typeof exams[number]; revision: number }[] = [];
    for (const exam of scheduledExams) {
      await ctx.advanceClock(exam.startsAt);
      const invigilator = ctx.actors[exam.invigilator], path = `${examRoot}/${exam.assessmentId}/sitting/`;
      const before = await invigilator.json<PhysicalSitting>(path);
      if (before.candidates.length !== 24) throw new Error(`English examination roster on ${day} must have 24 candidates.`);
      const started = await invigilator.json<PhysicalSitting>(`${path}actions/start/`, 'POST', { expected_revision: before.sitting.revision });
      const attendance = await invigilator.json<{ sitting_revision: number }>(`${path}attendance/`, 'POST', {
        expected_revision: started.sitting.revision, records: before.candidates.map((candidate, index) => ({
          student_id: candidate.student_id, expected_revision: candidate.attendance_revision,
          status: index === 23 && exam.invigilator === 'admin' ? 'late' : 'present',
          note: 'Candidate identity confirmed at the written examination.',
        })),
      });
      ongoing.push({ exam, revision: attendance.sitting_revision });
      stats.examinationCandidates += before.candidates.length;
    }
    for (const { exam, revision } of ongoing) {
      await ctx.advanceClock(exam.endsAt);
      const result = await ctx.actors[exam.invigilator].json<PhysicalSitting>(`${examRoot}/${exam.assessmentId}/sitting/actions/complete/`, 'POST', { expected_revision: revision });
      if (result.sitting.state !== 'completed') throw new Error('Physical examination did not complete.');
      stats.completedExaminations++;
    }
    console.log(`[school academics] ${day}: ${rows.length} daily registers, ${stats.marks} cumulative attendance marks, ${stats.completedExaminations} complete exams.`);
  }
  if (stats.completedExaminations !== exams.length) throw new Error('Not all historical physical exam sittings were completed.');
  return stats;
}

/** Today's morning roll call already happened. Keep one classroom to record
 * and one submitted register to review so the teaching and admin workspaces
 * show an ordinary mid-day school workflow. */
export async function seedCurrentAttendance(ctx: DemoContext) {
  if (ctx.advanceClock) await ctx.advanceClock('');
  const today = demoDate(), owner = ctx.actors.owner;
  const root = `/api/v1/schools/${ctx.schoolId}/activities/registers`;
  const queue = await owner.json<{ registers: { id: string; source_kind: string; participant_count: number; title: string; state: string }[] }>(`${root}?date=${today}&page_size=50`);
  const rows = queue.registers.filter(row => row.source_kind === 'daily_class');
  if (rows.length !== ctx.batches.length || rows.some(row => row.participant_count !== 24 || row.id.startsWith('legacy:'))) {
    throw new Error('Today does not have all ten complete school roll-call rosters.');
  }
  const receipts: { batchId: string; registerId: string; state: string; recorded: number }[] = [];
  for (const row of rows) {
    let detail = await owner.json<Register>(`${root}/${row.id}`);
    const batchIndex = ctx.batches.findIndex(batch => detail.roster.length === batch.learners.length && detail.roster.every(person => batch.learners.some(learner => learner.personId === person.person_id)));
    if (batchIndex < 0) throw new Error('Today’s roll call does not connect to an exact school class.');
    const leaveDraft = batchIndex === 3, leaveSubmitted = batchIndex === 9;
    if (leaveDraft) {
      if (detail.register.state !== 'draft') throw new Error('The planned unrecorded register is already being handled.');
    } else {
      if (detail.register.state === 'draft') {
        if (!detail.capabilities.can_submit || detail.roster.some(person => person.status !== 'unrecorded' && person.status !== null)) throw new Error('Today’s register already has active attendance work or is not yet ready.');
        const records = detail.roster.map((person, index) => {
          const value = (index * 17 + batchIndex * 13 + 41) % 100;
          const demoLearner = person.person_id === ctx.batches[0]!.learners[0]!.personId;
          const status = demoLearner || value < 91 ? 'present' : value < 95 ? 'late' : value < 99 ? 'absent' : 'excused';
          return { person_id: person.person_id, status, remarks: status === 'excused' ? 'Guardian informed the school.' : status === 'late' ? 'Arrived after morning assembly.' : '' };
        });
        detail = await owner.json<Register>(`${root}/${row.id}/submit`, 'POST', { expected_revision: detail.register.revision, records });
      }
      if (detail.register.state === 'submitted' && !leaveSubmitted) {
        detail = await owner.json<Register>(`${root}/${row.id}/finalize`, 'POST', { expected_revision: detail.register.revision });
      }
      if (detail.register.state !== (leaveSubmitted ? 'submitted' : 'locked')) throw new Error('Current school register did not reach its planned genuine workflow state.');
    }
    const recorded = detail.roster.filter(person => person.status && person.status !== 'unrecorded').length;
    if (recorded !== (leaveDraft ? 0 : 24)) throw new Error('Today’s roll-call receipt is incomplete.');
    receipts.push({ batchId: ctx.batches[batchIndex]!.id, registerId: row.id, state: detail.register.state, recorded });
    console.log(`[school academics] today ${ctx.batches[batchIndex]!.name}: ${detail.register.state}, ${recorded} marked.`);
  }
  if (new Set(receipts.map(item => item.batchId)).size !== ctx.batches.length) throw new Error('Today’s exact class attendance is incomplete.');
  return { date: today, receipts, marked: receipts.reduce((sum, row) => sum + row.recorded, 0) };
}

async function markAndPublish(ctx: DemoContext, assessments: AssessmentReceipt[]) {
  const owner = ctx.actors.owner, root = `/api/v1/schools/${ctx.schoolId}/assessments`;
  for (const [index, receipt] of assessments.entries()) {
    if (!receipt.published) continue;
    const examiner = ctx.actors[receipt.examiner], path = `${root}/${receipt.assessmentId}/`;
    const initial = await owner.json<{ assessment: Revision }>(path);
    let row = initial.assessment;
    if (row.status === 'scheduled') row = await assessmentAction(owner, root, row, 'open-marking', 'The written assessment is completed.');
    if (row.status === 'marking') {
      const detail = await examiner.json<{ results: { id: string; revision: number; outcome: string }[] }>(path);
      if (detail.results.length !== 24) throw new Error(`Expected 24 results for ${receipt.batchId} / ${receipt.subject}.`);
      const max = receipt.physical ? 80 : 40;
      const results = detail.results.map((entry, studentIndex) => {
        const percentage = 45 + ((studentIndex * 11 + index * 7 + 23) % 54);
        return { result_id: entry.id, expected_revision: entry.revision, outcome: 'scored',
          marks: Math.round(max * percentage / 100), feedback: percentage < 60 ? 'Review foundational questions and revisit the marked practice.' : 'Good effort. Check the written explanations for precision.',
          reason: 'Marks entered from the reviewed demonstration answer sheet.' };
      }).filter((_, studentIndex) => detail.results[studentIndex]!.outcome === 'unrecorded');
      if (results.length) row = await examiner.json<Revision>(`${path}results/`, 'POST', { expected_assessment_revision: row.revision, results });
      row = await assessmentAction(examiner, root, row, 'submit', 'The learner marks have been checked against the answer sheet.');
    }
    if (row.status === 'submitted') row = await assessmentAction(owner, root, row, 'approve', 'Independently reviewed the answer key, marks and candidate roster.');
    if (row.status === 'moderated') row = await assessmentAction(owner, root, row, 'publish', 'Publish the reviewed December scores to families.');
    if (row.status !== 'published') throw new Error(`Assessment ${receipt.assessmentId} did not reach published.`);
  }
}

async function reports(ctx: DemoContext, assessments: AssessmentReceipt[], policyId: string) {
  const owner = ctx.actors.owner, root = `/api/v1/schools/${ctx.schoolId}/academic-reports`;
  const results: { batchId: string; reportId: string; learners: number }[] = [];
  const workspace = await owner.json<{ schemes: (Revision & { code: string; class_section_id: string; grading_policy_id: string })[]; batches: (Revision & { scheme_id: string })[] }>(`${root}/workspace/`);
  for (const [index, batch] of ctx.batches.entries()) {
    const sources = assessments.filter(item => item.batchId === batch.id && item.published);
    if (sources.length !== 2) throw new Error(`Expected completed English and Mathematics components for ${batch.name}.`);
    const code = `NGS-DEC-${index+1}`;
    const existing = workspace.schemes.filter(item => item.code === code && item.class_section_id === batch.id);
    if (existing.length > 1 || existing.some(item => item.grading_policy_id !== policyId)) throw new Error('Incomplete or ambiguous existing school report setup.');
    let scheme = existing[0] ?? await owner.json<Revision>(`${root}/schemes/`, 'POST', {
      ...command(), term_id: ctx.termId, class_section_id: batch.id,
      name: 'December learning progress report', code, absence_treatment: 'incomplete',
      review_mode: 'owner_review', grading_policy_id: policyId,
    });
    const schemePath = `${root}/schemes/${scheme.id}/`;
    if (scheme.status === 'draft') {
      const detail = await owner.json<{ subjects: { subject_id: string }[] }>(schemePath);
      for (const source of sources) if (!detail.subjects.some(item => item.subject_id === source.subjectId)) {
        scheme = await owner.json<Revision>(`${schemePath}subjects/`, 'PUT', {
          ...command(), expected_revision: scheme.revision, subject_id: source.subjectId, pass_percentage: 40,
          components: [{ code: 'DEC', name: source.physical ? 'Written examination' : 'Class test',
            weight_percentage: 100, assessment_ids: [source.assessmentId] }],
        });
      }
      scheme = await owner.json<Revision>(`${schemePath}activate/`, 'POST', {
        ...command(), expected_revision: scheme.revision, note: 'The English examination and Mathematics class test have been moderated and published.',
      });
    }
    if (scheme.status !== 'active') throw new Error('School report scheme is not active.');
    const releases = workspace.batches.filter(item => item.scheme_id === scheme.id);
    if (releases.length > 1) throw new Error('Ambiguous existing school report release.');
    const generated = releases[0] ?? await owner.json<Revision>(`${schemePath}generate/`, 'POST', {
      ...command(), expected_revision: scheme.revision, correction_reason: '',
    });
    const releasePath = `${root}/batches/${generated.id}/`;
    const detail = await owner.json<{ batch: Revision; students: { student_id: string }[] }>(releasePath);
    if (detail.students.length !== batch.learners.length) throw new Error(`Report roster does not match ${batch.name}.`);
    let state = detail.batch;
    if (state.status === 'draft') state = await owner.json<Revision>(`${releasePath}actions/review/`, 'POST', { ...command(),
      expected_revision: state.revision, note: 'Reviewed each learner’s scores and the approved achievement bands.',
    });
    if (state.status === 'reviewed') state = await owner.json<Revision>(`${releasePath}actions/publish/`, 'POST', { ...command(),
      expected_revision: state.revision, note: 'Release the reviewed progress report to learners and linked guardians.',
    });
    if (state.status !== 'published') throw new Error(`Progress report did not publish for ${batch.name}.`);
    results.push({ batchId: batch.id, reportId: generated.id, learners: detail.students.length });
  }
  return results;
}

async function verifyFamily(ctx: DemoContext) {
  const first = ctx.batches[0]!, learner = first.learners[0]!, other = first.learners[1]!;
  const root = `/api/v1/schools/${ctx.schoolId}`;
  const counts = { results: 0, reports: 0 };
  for (const [base, key] of [[`${root}/assessments`, 'results'], [`${root}/academic-reports`, 'reports']] as const) {
    const student = await ctx.actors.student.json<Record<typeof key, unknown[]>>(`${base}/mine/?person_id=${learner.personId}`);
    const parent = await ctx.actors.parent.json<Record<typeof key, unknown[]>>(`${base}/family/?student_id=${learner.studentId}`);
    if (!student[key].length || student[key].length !== parent[key].length) throw new Error(`The school ${key} do not match between the learner and guardian.`);
    const outside = await ctx.actors.parent.request(`${base}/family/?student_id=${other.studentId}`);
    if (![403, 404].includes(outside.status)) throw new Error(`Guardian unexpectedly read another learner’s ${key}.`);
    counts[key] = student[key].length;
  }
  return counts;
}

export async function seedAcademics(ctx: DemoContext) {
  if (!ctx.advanceClock || ctx.batches.length !== 10) throw new Error('School academics needs the isolated clock and ten school classes.');
  const today = demoDate(), first = plusDays(today, -12);
  const initial = await ctx.actors.owner.json<{ school_date: string }>(`/api/v1/schedule-planning?term_id=${ctx.termId}`);
  if (initial.school_date >= first || today !== '2026-12-19') throw new Error('School demonstration history needs its December 2026 isolated fixture clock.');
  await configureAttendance(ctx);
  const schedules = await timetable(ctx, first);
  console.log(`[school academics] published ${schedules.length} timetables, ${schedules.reduce((sum, schedule) => sum + schedule.periods.length, 0)} weekly periods.`);
  const assignments = await seedAssignments(ctx, today);
  const gradingPolicyId = await gradingPolicy(ctx);
  await configureInvigilation(ctx);
  const assessmentPlan = await planAssessments(ctx, schedules, gradingPolicyId, today);
  console.log(`[school academics] scheduled ${assessmentPlan.receipts.length} assessments including ${assessmentPlan.exams.length} actual physical examinations.`);
  const attendance = await attendanceHistory(ctx, first, today, assessmentPlan.exams);
  await ctx.advanceClock('');
  await markAndPublish(ctx, assessmentPlan.receipts);
  const reportCards = await reports(ctx, assessmentPlan.receipts, gradingPolicyId);
  const family = await verifyFamily(ctx);
  return { schedules, assignments, gradingPolicyId, cycleId: assessmentPlan.cycleId, attendance,
    assessments: assessmentPlan.receipts, reports: reportCards, family };
}

/** Resume only a fully scheduled and completed historical examination plan. No
 * missing class or exam is synthesized in a partially accepted results retry. */
export async function seedAcademicResults(ctx: DemoContext) {
  if (ctx.advanceClock) await ctx.advanceClock('');
  const owner = ctx.actors.owner, assessmentRoot = `/api/v1/schools/${ctx.schoolId}/assessments`;
  const policy = await owner.json<{ policies: (Revision & { code: string })[] }>(`/api/v1/schools/${ctx.schoolId}/academic-reports/policies/`);
  const matching = policy.policies.filter(item => item.code === 'NGS-2026' && item.status === 'active');
  if (matching.length !== 1) throw new Error('Expected one active school grading policy.');
  const workspace = await owner.json<{ cycles: (Revision & { code: string; term_id: string })[]; assessments: (Revision & {
    cycle_id: string; class_section_id: string; title: string; subject_id: string; scheduled_at: string;
    examiner_user_id: string; moderator_user_id: string;
  })[] }>(`${assessmentRoot}/workspace/`);
  const cycles = workspace.cycles.filter(item => item.code === 'NGS-DEC' && item.term_id === ctx.termId);
  if (cycles.length !== 1) throw new Error('Expected one December school assessment cycle.');
  const assessments: AssessmentReceipt[] = [];
  for (const batch of ctx.batches) for (const spec of [
    { title: 'December English written examination', subject: 'English', examiner: 'teacher', published: true, physical: true },
    { title: 'December Mathematics class test', subject: 'Mathematics', examiner: 'admin', published: true, physical: false },
    { title: 'Mathematics class test — revision', subject: 'Mathematics', examiner: 'admin', published: false, physical: false },
  ] as const) {
    const candidates = workspace.assessments.filter(item => item.cycle_id === cycles[0]!.id && item.class_section_id === batch.id && item.title === spec.title);
    if (candidates.length !== 1) throw new Error(`Incomplete retained school assessment plan for ${batch.name}.`);
    const candidate = candidates[0]!;
    if (candidate.subject_id !== subjectId(ctx, spec.subject) || candidate.examiner_user_id !== ctx.actorUserIds[spec.examiner] ||
      candidate.moderator_user_id !== ctx.actorUserIds.owner) throw new Error('Retained school assessment authority has changed.');
    if (spec.physical) {
      const sitting = await owner.json<PhysicalSitting>(`${assessmentRoot}/${candidate.id}/sitting/`);
      if (sitting.sitting.state !== 'completed') throw new Error('A physical school examination remains incomplete.');
    }
    assessments.push({ assessmentId: candidate.id, batchId: batch.id, subjectId: candidate.subject_id,
      subject: spec.subject, examiner: spec.examiner, scheduledAt: candidate.scheduled_at,
      published: spec.published, physical: spec.physical });
  }
  await markAndPublish(ctx, assessments);
  const reportCards = await reports(ctx, assessments, matching[0]!.id);
  return { assessments, reports: reportCards, family: await verifyFamily(ctx) };
}
