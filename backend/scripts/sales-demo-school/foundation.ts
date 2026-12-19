import { randomUUID } from 'node:crypto';
import { demoLogins, schoolAcademicYear as YEAR, schoolSubjectNames, schoolTeacherIndex, schoolTermStart as TERM_START, schoolTermEnd as TERM_END,
  type DemoApi, type DemoBatch, type DemoContext, type DemoLearner, type DemoRole, type DemoStaff } from './shared.js';

const staffRoster = [
  { first: 'Meera', last: 'Iyer', designation: 'Principal and science teacher', department: 'Leadership', teaching: true, login: 'owner' },
  { first: 'Nitin', last: 'Deshmukh', designation: 'Vice principal and mathematics teacher', department: 'Leadership', teaching: true, login: 'admin' },
  { first: 'Aditi', last: 'Kulkarni', designation: 'English department coordinator', department: 'Academics', teaching: true, login: 'teacher' },
  { first: 'Pranav', last: 'Joshi', designation: 'Hindi teacher', department: 'Academics', teaching: true },
  { first: 'Kavya', last: 'Patil', designation: 'Mathematics teacher', department: 'Academics', teaching: true },
  { first: 'Rohan', last: 'Shah', designation: 'Science teacher', department: 'Academics', teaching: true },
  { first: 'Anjali', last: 'Rao', designation: 'Social science teacher', department: 'Academics', teaching: true },
  { first: 'Siddharth', last: 'More', designation: 'Computer science teacher', department: 'Academics', teaching: true },
  { first: 'Neha', last: 'Jadhav', designation: 'Physical education teacher', department: 'Academics', teaching: true },
  { first: 'Ishita', last: 'Kale', designation: 'Art teacher', department: 'Academics', teaching: true },
  { first: 'Aarav', last: 'Bhosale', designation: 'English teacher', department: 'Academics', teaching: true },
  { first: 'Swati', last: 'Singh', designation: 'Hindi teacher', department: 'Academics', teaching: true },
  { first: 'Devendra', last: 'Verma', designation: 'Mathematics teacher', department: 'Academics', teaching: true },
  { first: 'Priyanka', last: 'Gupte', designation: 'Science teacher', department: 'Academics', teaching: true },
  { first: 'Sanjay', last: 'Agrawal', designation: 'Social science teacher', department: 'Academics', teaching: true },
  { first: 'Ananya', last: 'Mishra', designation: 'Librarian', department: 'Academics', teaching: false },
  { first: 'Vikram S', last: 'Chavan', designation: 'Campus operations manager', department: 'Operations', teaching: false, login: 'ops' },
  { first: 'Shalini', last: 'Sen', designation: 'Student counsellor', department: 'Student services', teaching: false, login: 'counsellor' },
  { first: 'Pooja', last: 'Gupta', designation: 'Reception coordinator', department: 'Student services', teaching: false, login: 'reception' },
  { first: 'Mahesh', last: 'Pawar', designation: 'Facilities caretaker', department: 'Operations', teaching: false },
  { first: 'Sunita', last: 'Naik', designation: 'School nurse', department: 'Student services', teaching: false },
  { first: 'Karan', last: 'Shinde', designation: 'Gate security officer', department: 'Operations', teaching: false },
  { first: 'Amit', last: 'Saxena', designation: 'Accounts officer', department: 'Administration', teaching: false },
  { first: 'Ritu', last: 'Mehta', designation: 'School office assistant', department: 'Administration', teaching: false },
] as const;

const classSpecs = [6, 7, 8, 9, 10].flatMap(grade => ['A', 'B'].map(section => ({
  grade: String(grade), section, room: `CLASS-${grade}${section}`, birthYear: 2021 - grade,
})));

const firstNames = ['Aarav','Ishita','Atharva','Anvi','Vivaan','Riya','Vedant','Saanvi','Arjun','Tanvi','Aditya','Diya',
  'Siddharth','Meera','Kabir','Aditi','Neel','Ananya','Dhruv','Avani','Ishaan','Nisha','Pranav','Kavya'];
const lastNames = ['Deshmukh','Kale','Shinde','Joshi','Kulkarni','Patil','Agrawal','Gokhale','Mahajan','Bhosale','Gawande','More',
  'Shah','Mishra','Jadhav','Saxena','Gupte','Singh','Raut','Chaudhari','Rao','Parikh','Thakur','Pandey'];
const guardianFirstNames = ['Meera','Amit','Sujata','Sandeep','Sunita','Vivek','Vaishali','Sachin','Madhuri','Nitin','Manisha','Rajesh',
  'Swati','Prakash','Rekha','Milind','Alka','Dinesh','Shilpa','Vijay','Kiran','Sanjay','Neeta','Ashok'];

interface ProfileRecord { id: string; person_id: string; user_id: string | null; revision: number; status: string; }
interface OnboardingCheck { id: string; staff_profile_id: string; required: boolean; completed_at: string | null; }
interface AccountResponse { user: { id: string; active_school_id?: string }; verification?: { development_token?: string; delivery?: string }; }
interface RoleRecord { id: string; revision: number; code?: string; name: string; }

/** Provision from the regular signup, invitation and domain write boundaries.
 * The caller owns the isolated origin and the transient, disabled-mail seed process.
 * No synthetic business records are inserted directly into domain tables. */
export async function seedFoundation(newApi: () => DemoApi, password: string): Promise<DemoContext> {
  const owner = newApi();
  await owner.json('/api/v1/auth/csrf/');
  const registration = await owner.json<AccountResponse>('/api/v1/auth/register/', 'POST', { email: demoLogins.owner, password });
  if (registration.verification?.development_token) {
    await owner.json('/api/v1/auth/email-verification/confirm/', 'POST', { token: registration.verification.development_token });
  } else if (registration.verification?.delivery !== 'not_required') {
    throw new Error('Demo owner must use the isolated account-verification development mailbox.');
  }
  const onboarding = await owner.json<{ active_school_id: string; first_setup: { revision: number } }>('/api/v1/onboarding/workspace/', 'POST', { goals: ['whole_campus'] });
  const schoolId = onboarding.active_school_id;
  if (!schoolId) throw new Error('Founder workspace not created');
  const base = `/api/v1/schools/${schoolId}`;
  const topology = `${base}/institution-setup`;
  const staffBase = `${base}/staff`;
  const actors = { owner } as Record<DemoRole, DemoApi>;
  const actorUserIds = { owner: registration.user.id } as Record<DemoRole, string>;

  const personal = await owner.json<{ first_name: string; last_name: string; revision: number }>('/api/v1/auth/profile/details/');
  await owner.json('/api/v1/auth/profile/details/', 'PATCH', {
    expected_revision: personal.revision, client_request_id: randomUUID(),
    expected_first_name: personal.first_name, expected_last_name: personal.last_name,
    name: 'Meera Iyer', contact_phone: '', education_background: 'M.Sc. Physics, B.Ed.; school leadership and science education',
  });
  const campus = await owner.json<{ id: string }>(`${topology}/campuses/`, 'POST', {
    name: 'Nirvaan Grove School · Pune', code: 'NIRVAAN-PUN', campus_type: 'main', is_primary: true,
    city: 'Pune', state: 'Maharashtra', country_code: 'IN', format_locale: 'en-IN', timezone: 'Asia/Kolkata',
    address_line: 'Fictional day-school campus, Pune',
  });
  const campusId = campus.id;
  await owner.json('/api/v1/onboarding/workspace-profile/', 'PATCH', {
    request_id: randomUUID(), workspace_id: schoolId, expected_revision: onboarding.first_setup.revision, action: 'complete',
    profile: { display_name: 'Nirvaan Grove School', country_code: 'IN', subdivision_code: 'IN-MH', locale: 'en-IN',
      delivery: 'physical', calendar_week_start: 1, campus_id: campusId, confirmed_timezone: 'Asia/Kolkata',
      education_modes: ['school'], education_levels: ['lower_secondary','upper_secondary'],
      terminology: { learning_group: 'Class', programme: 'Programme', subject: 'Subject', teaching_group: 'Class', academic_period: 'Term', home_room: 'Classroom' },
    },
  });
  const places: Record<string, string> = {};
  const addPlace = async (code: string, name: string, kind: string, parent?: string, capacity?: number, examCapacity?: number) => {
    const row = await owner.json<{ id: string }>(`${topology}/spaces/`, 'POST', {
      campus_id: campusId, code, name, kind, parent_space_id: parent ? places[parent] : null,
      capacity: capacity ?? null, ...(examCapacity ? { exam_capacity: examCapacity } : {}),
      is_bookable: ['classroom','laboratory','library','office','auditorium','workshop','sports_area'].includes(kind), is_accessible: true,
    });
    places[code] = row.id;
  };
  await addPlace('BUILDING', 'Academic Block', 'building');
  await addPlace('GROUND', 'Ground floor', 'floor', 'BUILDING');
  await addPlace('FIRST', 'First floor', 'floor', 'BUILDING');
  await addPlace('SECOND', 'Second floor', 'floor', 'BUILDING');
  for (const [index, spec] of classSpecs.entries()) {
    const floor = index < 4 ? 'GROUND' : index < 8 ? 'FIRST' : 'SECOND';
    await addPlace(spec.room, `Classroom ${spec.grade}${spec.section}`, 'classroom', floor, 32, 24);
  }
  await addPlace('LIBRARY', 'Library and reading room', 'library', 'GROUND', 36);
  await addPlace('COMPUTER-LAB', 'Computer science laboratory', 'laboratory', 'FIRST', 28, 24);
  await addPlace('SCIENCE-LAB', 'Integrated science laboratory', 'laboratory', 'SECOND', 32, 24);
  await addPlace('ART-ROOM', 'Art and design studio', 'workshop', 'SECOND', 32);
  await addPlace('STAFF', 'Faculty workroom', 'staff_room', 'FIRST', 20);
  await addPlace('STORAGE', 'Equipment store', 'other', 'GROUND');
  await addPlace('WC-G', 'Ground-floor washrooms', 'other', 'GROUND');
  await addPlace('WC-1', 'First-floor washrooms', 'other', 'FIRST');
  await addPlace('WC-2', 'Second-floor washrooms', 'other', 'SECOND');
  await addPlace('ADMIN-BLOCK', 'Administration and student services', 'building');
  await addPlace('ADMIN-FLOOR', 'Administration floor', 'floor', 'ADMIN-BLOCK');
  await addPlace('RECEPTION', 'Reception and visitor desk', 'gate', 'ADMIN-FLOOR');
  await addPlace('ADMIN', 'School office', 'office', 'ADMIN-FLOOR', 10);
  await addPlace('COUNSELLING', 'Student counselling room', 'office', 'ADMIN-FLOOR', 6);
  await addPlace('INFIRMARY', 'Health and first aid room', 'clinic', 'ADMIN-FLOOR', 6);
  await addPlace('STAFF-PANTRY', 'Staff pantry', 'other', 'ADMIN-FLOOR', 8);
  await addPlace('MULTIPURPOSE-HALL', 'Assembly and multipurpose hall', 'auditorium', undefined, 300, 100);
  await addPlace('DINING', 'Dining hall', 'dining_hall', undefined, 120);
  await addPlace('OUTDOORS', 'School grounds', 'outdoor_area');
  await addPlace('PLAYGROUND', 'Primary games court', 'sports_area', 'OUTDOORS', 80);
  await addPlace('SPORTS-FIELD', 'Football and athletics field', 'sports_area', 'OUTDOORS', 120);
  await addPlace('MAIN-GATE', 'Main gate', 'gate', 'OUTDOORS');

  const calendar = await owner.json<{ id: string }>(`${base}/catalog/calendars/`, 'POST', {
    name: 'School academic calendar', command_id: randomUUID(), catalog_id: randomUUID(),
  });
  const calendarId = calendar.id;
  const term = await owner.json<{ id: string }>(`${base}/catalog/terms/`, 'POST', {
    name: '2026–27 School year', academic_year: YEAR, starts_on: TERM_START, ends_on: TERM_END,
    calendar_id: calendarId, period_kind: 'teaching', is_active: true, attendance_threshold: 85, command_id: randomUUID(), catalog_id: randomUUID(),
  });
  const termId = term.id;
  const subjects: Record<string, string> = {};
  for (const [code, name, color, icon] of [
    ['ENG','English','#3563A8','book-open'], ['HIN','Hindi','#795AB0','languages'],
    ['MAT','Mathematics','#287C79','calculator'], ['SCI','Science','#39855F','flask-conical'],
    ['SOC','Social Science','#B16536','globe-2'], ['COM','Computer Science','#397DA3','laptop'],
    ['PE','Physical Education','#337D61','dumbbell'], ['ART','Art','#AD5D84','palette'],
  ] as const) {
    const result = await owner.json<{ id: string }>(`${base}/catalog/subjects/`, 'POST', {
      code, name, short_name: code, color, icon, command_id: randomUUID(), catalog_id: randomUUID(),
    });
    subjects[name] = result.id;
  }
  const batches: DemoBatch[] = [];
  for (const spec of classSpecs) {
    const roomId = places[spec.room]!;
    const row = await owner.json<{ id: string }>(`${base}/catalog/classes/`, 'POST', {
      academic_year: YEAR, grade: spec.grade, section: spec.section, board: 'CBSE', cohort_kind: 'class',
      shift_starts_at: '', shift_ends_at: '', calendar_id: calendarId, planning_term_id: termId,
      campus_id: campusId, home_space_id: roomId, catalog_id: randomUUID(), command_id: randomUUID(),
    });
    batches.push({ id: row.id, name: `Grade ${spec.grade} ${spec.section}`, roomId, learners: [] });
  }

  // The founder already owns one generated canonical work profile. Reuse it,
  // place it at the school, and give teaching responsibilities in its exact scope.
  const staffWorkspace = () => owner.json<{ profiles: ProfileRecord[]; onboarding_items: OnboardingCheck[]; access_roles: RoleRecord[] }>(`${staffBase}/workspace/`);
  const founderProfile = (await staffWorkspace()).profiles.find(profile => profile.user_id === registration.user.id);
  if (!founderProfile) throw new Error('Founder has no canonical work profile');
  await owner.json(`${topology}/staff/${founderProfile.id}/campus/`, 'POST', {
    campus_id: campusId, effective_from: TERM_START, expected_current_revision: null,
  });
  const staff: DemoStaff[] = [{ name: 'Meera Iyer', staffId: founderProfile.id,
    personId: founderProfile.person_id, userId: registration.user.id, designation: staffRoster[0].designation }];
  for (const [index, member] of staffRoster.entries()) {
    if (index === 0) continue;
    const saved = await owner.json<{ profile: ProfileRecord; person_id: string }>(`${staffBase}/profiles/`, 'POST', {
      idempotency_key: randomUUID(), campus_placement: { campus_id: campusId, effective_from: TERM_START },
      staff_code: `NIRVAAN-${String(index + 1).padStart(3, '0')}`, new_person: { first_name: member.first, last_name: member.last },
      staff_kind: member.teaching ? 'teaching' : 'non_teaching', designation: member.designation, department: member.department,
      employment_type: 'full_time', joined_on: TERM_START,
    });
    staff.push({ name: `${member.first} ${member.last}`, staffId: saved.profile.id, personId: saved.person_id, designation: member.designation });
  }
  const pendingStaff = await staffWorkspace();
  for (const member of staff.slice(1)) {
    const profile = pendingStaff.profiles.find(row => row.id === member.staffId)!;
    const items = pendingStaff.onboarding_items.filter(item => item.staff_profile_id === member.staffId && item.required && !item.completed_at);
    if (!profile || items.length !== 4) throw new Error(`Incomplete work intake for ${member.name}`);
    const active = await owner.json<ProfileRecord>(`${staffBase}/profiles/${member.staffId}/onboarding/`, 'PATCH', {
      expected_revision: profile.revision, items: items.map(item => ({ item_id: item.id, completed: true, note: 'Synthetic demonstration staff record reviewed' })),
    });
    if (active.status !== 'active') throw new Error(`Demo staff not active: ${member.name}`);
  }
  async function invite(role: DemoRole, membership: 'staff'|'student'|'guardian'|'admin', name: [string,string], target: Record<string,string>) {
    const email = demoLogins[role];
    const invitation = await owner.json<{ token?: string; delivery: string }>(`${base}/invitations/`, 'POST', { email, role: membership, ...target });
    if (invitation.delivery !== 'manual' || !invitation.token) throw new Error('Demo invitations require disabled external mail and exact manual code');
    const api = newApi();
    await api.json('/api/v1/auth/csrf/');
    const accepted = await api.json<{ accepted: boolean; school_id: string; accepted_user_id: string }>('/api/v1/invitations/accept/', 'POST', {
      token: invitation.token, email, password, first_name: name[0], last_name: name[1],
    });
    if (!accepted.accepted || accepted.school_id !== schoolId) throw new Error(`Wrong membership for ${role}`);
    const account = await api.json<AccountResponse>('/api/v1/auth/login/', 'POST', { identifier: email, password });
    await api.json('/api/v1/auth/active-school/', 'POST', { school_id: schoolId });
    const previouslyLinked = actorUserIds[role];
    if (previouslyLinked && previouslyLinked !== account.user.id) throw new Error(`Invitation changed the existing identity for ${role}`);
    actors[role] = api;
    actorUserIds[role] = account.user.id;
    return account.user.id;
  }
  for (const [index, member] of staffRoster.entries()) {
    if (index === 0 || !('login' in member)) continue;
    staff[index]!.userId = await invite(member.login, 'staff', [member.first, member.last], { person_id: staff[index]!.personId });
  }
  // The same verified staff identity may accept an administrator membership.
  // Reuse the account and canonical staff endpoint; do not create another person.
  await invite('admin', 'admin', ['Nitin', 'Deshmukh'], {});
  const createRole = async (name: string, context_kind: 'class'|'institution'|'campus', permissions: string[]) =>
    owner.json<RoleRecord>(`${staffBase}/access-roles/`, 'POST', { name, context_kind, permissions });
  const coordinator = await createRole('School academic administrator', 'institution', [
    'sis.manage','members.invite','calendar.manage','attendance.view','attendance.record','attendance.review','messages.view','messages.send','groups.create','resources.manage','facilities.manage','gate.manage','fees.manage','learning.sessions.manage','departure.manage',
  ]);
  const reception = await createRole('Visitor and departure coordinator', 'institution', ['gate.manage','departure.manage','messages.view','messages.send']);
  const operations = await createRole('School facilities and equipment lead', 'institution', ['facilities.manage','resources.manage','dining.manage','messages.view','messages.send']);
  const studentSupport = await createRole('Admissions and student support', 'institution', ['sis.manage','messages.view','messages.send']);
  const librarian = await createRole('Library resource coordinator', 'institution', ['resources.manage','messages.view','messages.send']);
  const caretaker = await createRole('Facilities caretaker', 'institution', ['facilities.manage','messages.view','messages.send']);
  const security = await createRole('Gate security', 'institution', ['gate.manage','messages.view','messages.send']);
  const accounts = await createRole('School accounts officer', 'institution', ['fees.manage','messages.view','messages.send']);
  const health = await createRole('Student health room', 'institution', ['messages.view','messages.send']);
  const faculty = await createRole('Class faculty', 'class', [
    'attendance.view','attendance.record','timetable.view','messages.view','messages.send','followups.manage','reports.comment','learning.work.publish','learning.assignments.manage','learning.sessions.manage',
  ]);
  const assign = async (member: DemoStaff, role: RoleRecord, scopeId?: string) => {
    await owner.json(`${staffBase}/role-assignments/`, 'POST', { role_id: role.id, expected_role_revision: role.revision,
      staff_profile_id: member.staffId, scope_id: scopeId ?? null, starts_on: TERM_START });
  };
  await assign(staff[1]!, coordinator);
  await assign(staff[18]!, reception);
  await assign(staff[16]!, operations);
  await assign(staff[17]!, studentSupport);
  await assign(staff[15]!, librarian);
  await assign(staff[19]!, caretaker);
  await assign(staff[20]!, health);
  await assign(staff[21]!, security);
  await assign(staff[22]!, accounts);
  await assign(staff[23]!, studentSupport);
  for (const [batchIndex, batch] of batches.entries()) {
    // The appointed subject teachers have actual class responsibilities.
    // Leadership and English coordination also have reviewed school/class duties.
    const teachingIndexes = new Set([0, 1, 2, ...schoolSubjectNames.map(subject => schoolTeacherIndex(subject, batchIndex))]);
    for (const index of teachingIndexes) await assign(staff[index]!, faculty, batch.id);
  }

  // All 240 fictional school learners have a canonical primary guardian.
  // Omit fabricated phone numbers and use email only for the designated login.
  let enrolled = 0;
  for (const [batchIndex, batch] of batches.entries()) {
    const spec = classSpecs[batchIndex]!;
    for (let index = 0; index < 24; index++) {
      const first = firstNames[index]!, last = lastNames[(index + batchIndex * 5) % lastNames.length]!;
      const dobYear = spec.birthYear;
      const intake = await owner.json<{ id: string }>('/api/v1/people/enrollment-reviews', 'POST', {
        school_id: schoolId, class_section_id: batch.id, term_id: termId, first_name: first, last_name: last,
        admission_number: `NIRVAAN-26-${String(++enrolled).padStart(3,'0')}`, roll_number: index + 1, enrolled_on: TERM_START,
        date_of_birth: `${dobYear}-${String(index % 12 + 1).padStart(2,'0')}-${String(index % 25 + 1).padStart(2,'0')}`,
      });
      const saved = await owner.json<{ student_id: string; person_id: string }>(`/api/v1/people/enrollment-reviews/${intake.id}/commit`, 'POST', {});
      const learner: DemoLearner = { studentId: saved.student_id, personId: saved.person_id, name: `${first} ${last}` };
      {
        const guardianFirst = guardianFirstNames[index]!;
        const guardian = await owner.json<{ id: string }>(`${base}/people/participants`, 'POST', {
          first_name: guardianFirst, last_name: last, idempotency_key: randomUUID(),
          ...(batchIndex === 0 && index === 0 ? { contact_email: demoLogins.parent } : {}),
        });
        const detail = await owner.json<{ revision: number }>(`${base}/people/participants/${guardian.id}`);
        const relation = await owner.json<{ id: string; guardian_id: string; person_id: string }>('/api/v1/people/guardian-links', 'POST', {
          school_id: schoolId, student_id: saved.student_id, person: { id: guardian.id, expected_revision: detail.revision },
          relationship: index % 2 === 0 ? 'mother' : 'father', is_primary: true, idempotency_key: randomUUID(),
        });
        Object.assign(learner, { guardianId: relation.guardian_id, guardianPersonId: relation.person_id, guardianRelationshipId: relation.id });
        if (batchIndex === 0 && index === 0) {
          await invite('student','student',[first,last],{ student_id: saved.student_id });
          await invite('parent','guardian',[guardianFirst,last],{ guardian_id: relation.guardian_id });
          const authorityPath = `/api/v1/people/guardian-relationships/${relation.id}/leave-authority`;
          const authority = await owner.json<{ revision: number; today: string }>(`${authorityPath}?school_id=${schoolId}`);
          await owner.json(authorityPath,'POST',{ school_id:schoolId, expected_revision:authority.revision, enabled:true,
            valid_from:authority.today, valid_until:null, reason:'Reviewed synthetic guardian leave-signing authority', verified:true, idempotency_key:randomUUID() });
        }
      }
      batch.learners.push(learner);
    }
    process.stdout.write(`Demo roster: ${batch.name}, ${batch.learners.length} enrolled learners\n`);
  }
  return { schoolId, campusId, termId, calendarId, batches, staff, places, subjects, actors, actorUserIds };
}

/** Add the reporting structure through the existing reviewed Organization editor. */
export async function seedOrganization(ctx: DemoContext) {
  const path = `/api/v1/schools/${ctx.schoolId}/organization`;
  const owner = ctx.actors.owner;
  const existing = await owner.json<{ revision: number; nodes: { name: string }[] }>(path);
  const organizationNames = ['Principal', 'Academics', 'Operations', 'Student services', 'Finance and administration'];
  if (existing.nodes.length) {
    if (organizationNames.every(name => existing.nodes.some(node => node.name === name))) {
      return { revision: existing.revision, nodes: existing.nodes.length };
    }
    throw new Error('Existing organization must be reviewed before populating the demo.');
  }
  const staffId = (index: number) => {
    const profile = ctx.staff[index];
    if (!profile) throw new Error(`Missing organization staff profile ${index}`);
    return profile.staffId;
  };
  const rootId = randomUUID();
  const department = (name: string, description: string, tone: string, head: number, members: number[]) => ({
    id: randomUUID(), parent_id: rootId, kind: 'department', name, description, tone, head_staff_id: staffId(head), member_ids: members.map(staffId),
  });
  const nodes = [
    { id: rootId, parent_id: null, kind: 'leadership', name: 'Principal', description: 'School leadership and governance', tone: 'violet', head_staff_id: staffId(0), member_ids: [] },
    department('Academics','Class teaching, curriculum and assessments','blue',1,[2,3,4,5,6,7,8,9,10,11,12,13,14,15]),
    department('Operations','Facilities, equipment and campus security','teal',16,[19,21]),
    department('Student services','Counselling, reception and school health','rose',17,[18,20]),
    department('Finance and administration','Accounts and school office','slate',22,[23]),
  ];
  const receipt = await owner.json<{ revision: number; nodes: typeof nodes }>(path, 'PUT', {
    expected_revision: existing.revision, request_id: randomUUID(), nodes,
  });
  const readback = await owner.json<{ revision: number; nodes: typeof nodes }>(path);
  if (readback.revision !== receipt.revision || readback.nodes.length !== nodes.length || !organizationNames.every(name => readback.nodes.some(node => node.name === name))) {
    throw new Error('Organization readback did not confirm the reviewed reporting structure');
  }
  return { revision: readback.revision, nodes: readback.nodes.length };
}
