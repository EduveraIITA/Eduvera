import { randomUUID } from 'node:crypto';
import { demoLogins, type DemoApi, type DemoBatch, type DemoContext, type DemoLearner, type DemoRole, type DemoStaff } from './shared.js';

const TERM_START = '2026-06-01';
const TERM_END = '2027-03-31';
const YEAR = '2026-27';
const staffRoster = [
  { first: 'Vikram', last: 'Deshmukh', designation: 'Director and Physics faculty', department: 'Academic', teaching: true, login: 'owner' },
  { first: 'Ananya', last: 'Kulkarni', designation: 'Academic coordinator and Mathematics faculty', department: 'Academic', teaching: true, login: 'admin' },
  { first: 'Rahul', last: 'Joshi', designation: 'Physics faculty', department: 'Academic', teaching: true, login: 'teacher' },
  { first: 'Priya', last: 'Sharma', designation: 'Chemistry faculty', department: 'Academic', teaching: true },
  { first: 'Aditya', last: 'Patil', designation: 'Mathematics faculty', department: 'Academic', teaching: true },
  { first: 'Sneha', last: 'Rao', designation: 'Botany faculty', department: 'Academic', teaching: true },
  { first: 'Neha', last: 'Verma', designation: 'Zoology faculty', department: 'Academic', teaching: true },
  { first: 'Rohan', last: 'Mehta', designation: 'Operations manager', department: 'Operations', teaching: false, login: 'ops' },
  { first: 'Kavita', last: 'Shah', designation: 'Admissions and counselling', department: 'Student services', teaching: false, login: 'counsellor' },
  { first: 'Pooja', last: 'Gupta', designation: 'Reception', department: 'Student services', teaching: false, login: 'reception' },
  { first: 'Sanjay', last: 'Desai', designation: 'Accounts administrator', department: 'Operations', teaching: false },
  { first: 'Mahesh', last: 'Jadhav', designation: 'Facilities assistant', department: 'Operations', teaching: false },
] as const;

const batchSpecs = [
  { grade: 'JEE', section: 'Class 11', room: 'CLASS-101', start: '16:00', end: '18:00', birthYear: 2010 },
  { grade: 'JEE', section: 'Class 12', room: 'CLASS-102', start: '16:00', end: '18:00', birthYear: 2009 },
  { grade: 'NEET', section: 'Class 11', room: 'CLASS-201', start: '16:00', end: '18:00', birthYear: 2010 },
  { grade: 'NEET', section: 'Class 12', room: 'CLASS-101', start: '18:15', end: '20:15', birthYear: 2009 },
  { grade: 'JEE', section: 'Dropper', room: 'CLASS-102', start: '10:00', end: '12:00', birthYear: 2007 },
] as const;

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
    name: 'Vikram Deshmukh', contact_phone: '', education_background: 'M.Sc. Physics; entrance exam preparation and academic leadership',
  });
  const campus = await owner.json<{ id: string }>(`${topology}/campuses/`, 'POST', {
    name: 'Aaroh Learning Centre · Nagpur', code: 'AAROH-NGP', campus_type: 'main', is_primary: true,
    city: 'Nagpur', state: 'Maharashtra', country_code: 'IN', format_locale: 'en-IN', timezone: 'Asia/Kolkata',
    address_line: 'Fictional campus, Dharampeth',
  });
  const campusId = campus.id;
  await owner.json('/api/v1/onboarding/workspace-profile/', 'PATCH', {
    request_id: randomUUID(), workspace_id: schoolId, expected_revision: onboarding.first_setup.revision, action: 'complete',
    profile: { display_name: 'Aaroh Learning Centre', country_code: 'IN', subdivision_code: 'IN-MH', locale: 'en-IN',
      delivery: 'physical', calendar_week_start: 1, campus_id: campusId, confirmed_timezone: 'Asia/Kolkata',
      education_modes: ['tutoring'], education_levels: ['upper_secondary','post_secondary'],
      terminology: { learning_group: 'Batch', programme: 'Course', subject: 'Subject', teaching_group: 'Batch', academic_period: 'Term', home_room: 'Classroom' },
    },
  });
  const places: Record<string, string> = {};
  const addPlace = async (code: string, name: string, kind: string, parent?: string, capacity?: number, examCapacity?: number) => {
    const row = await owner.json<{ id: string }>(`${topology}/spaces/`, 'POST', {
      campus_id: campusId, code, name, kind, parent_space_id: parent ? places[parent] : null,
      capacity: capacity ?? null, ...(examCapacity ? { exam_capacity: examCapacity } : {}),
      is_bookable: ['classroom','laboratory','library','office'].includes(kind), is_accessible: parent !== 'FIRST',
    });
    places[code] = row.id;
  };
  await addPlace('BUILDING', 'Aaroh Centre', 'building');
  await addPlace('GROUND', 'Ground floor', 'floor', 'BUILDING');
  await addPlace('FIRST', 'First floor', 'floor', 'BUILDING');
  await addPlace('RECEPTION', 'Reception and entrance', 'gate', 'GROUND');
  await addPlace('COUNSELLING', 'Admissions and counselling room', 'office', 'GROUND', 5);
  await addPlace('CLASS-101', 'Classroom 101', 'classroom', 'GROUND', 32, 24);
  await addPlace('CLASS-102', 'Classroom 102', 'classroom', 'GROUND', 32, 24);
  await addPlace('ADMIN', 'Administration office', 'office', 'GROUND', 6);
  await addPlace('WC-G', 'Ground-floor washrooms', 'other', 'GROUND');
  await addPlace('CLASS-201', 'Classroom 201', 'classroom', 'FIRST', 32, 24);
  await addPlace('COMPUTER-TEST', 'Computer-based test room', 'laboratory', 'FIRST', 24, 24);
  await addPlace('SELF-STUDY', 'Library and self-study room', 'library', 'FIRST', 16);
  await addPlace('STAFF', 'Staff room', 'staff_room', 'FIRST', 8);
  await addPlace('STORAGE', 'Equipment storage', 'other', 'FIRST');
  await addPlace('PANTRY', 'Staff pantry', 'other', 'FIRST');
  await addPlace('WC-1', 'First-floor washrooms', 'other', 'FIRST');

  const term = await owner.json<{ id: string }>(`${base}/catalog/terms/`, 'POST', {
    name: '2026–27 Coaching session', academic_year: YEAR, starts_on: TERM_START, ends_on: TERM_END,
    is_active: true, attendance_threshold: 85, command_id: randomUUID(), catalog_id: randomUUID(),
  });
  const termId = term.id;
  const subjects: Record<string, string> = {};
  for (const [code,name,color,icon] of [
    ['PHY','Physics','#3563A8','flask-conical'], ['CHE','Chemistry','#287C79','flask-conical'], ['MAT','Mathematics','#795AB0','calculator'],
    ['BOT','Botany','#39855F','book-open'], ['ZOO','Zoology','#B16536','book-open'],
  ] as const) {
    const result = await owner.json<{ id: string }>(`${base}/catalog/subjects/`, 'POST', {
      code, name, short_name: code, color, icon, command_id: randomUUID(), catalog_id: randomUUID(),
    });
    subjects[name] = result.id;
  }
  const batches: DemoBatch[] = [];
  for (const batch of batchSpecs) {
    const roomId = places[batch.room]!;
    const row = await owner.json<{ id: string }>(`${base}/catalog/classes/`, 'POST', {
      academic_year: YEAR, grade: batch.grade, section: batch.section, cohort_kind: 'coaching_batch',
      shift_starts_at: batch.start, shift_ends_at: batch.end, planning_term_id: termId,
      campus_id: campusId, home_space_id: roomId, catalog_id: randomUUID(), command_id: randomUUID(),
    });
    batches.push({ id: row.id, name: `${batch.grade} ${batch.section}`, roomId, learners: [] });
  }

  // The founder already owns one generated canonical work profile. Reuse it,
  // place it at the centre, and give teaching responsibilities in its exact scope.
  const staffWorkspace = () => owner.json<{ profiles: ProfileRecord[]; onboarding_items: OnboardingCheck[]; access_roles: RoleRecord[] }>(`${staffBase}/workspace/`);
  const founderProfile = (await staffWorkspace()).profiles.find(profile => profile.user_id === registration.user.id);
  if (!founderProfile) throw new Error('Founder has no canonical work profile');
  await owner.json(`${topology}/staff/${founderProfile.id}/campus/`, 'POST', {
    campus_id: campusId, effective_from: TERM_START, expected_current_revision: null,
  });
  const staff: DemoStaff[] = [{ name: 'Vikram Deshmukh', staffId: founderProfile.id,
    personId: founderProfile.person_id, userId: registration.user.id, designation: staffRoster[0].designation }];
  for (const [index, member] of staffRoster.entries()) {
    if (index === 0) continue;
    const saved = await owner.json<{ profile: ProfileRecord; person_id: string }>(`${staffBase}/profiles/`, 'POST', {
      idempotency_key: randomUUID(), campus_placement: { campus_id: campusId, effective_from: TERM_START },
      staff_code: `AAROH-${String(index + 1).padStart(3, '0')}`, new_person: { first_name: member.first, last_name: member.last },
      staff_kind: member.teaching ? 'teaching' : 'non_teaching', designation: member.designation, department: member.department,
      employment_type: index === 11 ? 'part_time' : 'full_time', joined_on: TERM_START,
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
  await invite('admin', 'admin', ['Ananya', 'Kulkarni'], {});
  const createRole = async (name: string, context_kind: 'class'|'institution'|'campus', permissions: string[]) =>
    owner.json<RoleRecord>(`${staffBase}/access-roles/`, 'POST', { name, context_kind, permissions });
  const coordinator = await createRole('Coaching centre administrator', 'institution', [
    'sis.manage','members.invite','calendar.manage','attendance.view','attendance.record','attendance.review','messages.view','messages.send','groups.create','resources.manage','facilities.manage','gate.manage','fees.manage','learning.sessions.manage',
  ]);
  const reception = await createRole('Front-desk coordinator', 'institution', ['gate.manage','messages.view','messages.send']);
  const operations = await createRole('Centre operations lead', 'institution', ['facilities.manage','resources.manage','messages.view','messages.send']);
  const admissions = await createRole('Admissions and student support', 'institution', ['sis.manage','messages.view','messages.send']);
  const faculty = await createRole('Batch faculty', 'class', [
    'attendance.view','attendance.record','timetable.view','messages.view','messages.send','followups.manage','reports.comment','learning.work.publish','learning.assignments.manage','learning.sessions.manage',
  ]);
  const assign = async (member: DemoStaff, role: RoleRecord, scopeId?: string) => {
    await owner.json(`${staffBase}/role-assignments/`, 'POST', { role_id: role.id, expected_role_revision: role.revision,
      staff_profile_id: member.staffId, scope_id: scopeId ?? null, starts_on: TERM_START });
  };
  await assign(staff[1]!, coordinator);
  await assign(staff[9]!, reception);
  await assign(staff[7]!, operations);
  await assign(staff[8]!, admissions);
  for (const batch of batches) {
    for (const index of [0,1,2,3, ...(batch.name.startsWith('JEE') ? [4] : [5,6])]) await assign(staff[index]!, faculty, batch.id);
  }

  // Use a deterministic roster of distinct fictional people. All school-age
  // learners plus four younger dropper learners have one primary guardian.
  // Deliberately omit telephone numbers rather than invent real-looking contacts.
  let enrolled = 0;
  for (const [batchIndex, batch] of batches.entries()) {
    const spec = batchSpecs[batchIndex]!;
    for (let index = 0; index < 24; index++) {
      const first = firstNames[index]!, last = lastNames[(index + batchIndex * 5) % lastNames.length]!;
      const dobYear = batchIndex === 4 && index < 4 ? 2009 : spec.birthYear;
      const intake = await owner.json<{ id: string }>('/api/v1/people/enrollment-reviews', 'POST', {
        school_id: schoolId, class_section_id: batch.id, term_id: termId, first_name: first, last_name: last,
        admission_number: `AAROH-26-${String(++enrolled).padStart(3,'0')}`, roll_number: index + 1, enrolled_on: TERM_START,
        date_of_birth: `${dobYear}-${String(index % 12 + 1).padStart(2,'0')}-${String(index % 25 + 1).padStart(2,'0')}`,
      });
      const saved = await owner.json<{ student_id: string; person_id: string }>(`/api/v1/people/enrollment-reviews/${intake.id}/commit`, 'POST', {});
      const learner: DemoLearner = { studentId: saved.student_id, personId: saved.person_id, name: `${first} ${last}` };
      if (batchIndex < 4 || index < 4) {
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
  return { schoolId, campusId, termId, batches, staff, places, subjects, actors, actorUserIds };
}

/** Add the reporting structure through the existing reviewed Organization editor. */
export async function seedOrganization(ctx: DemoContext) {
  const path = `/api/v1/schools/${ctx.schoolId}/organization`;
  const owner = ctx.actors.owner;
  const existing = await owner.json<{ revision: number; nodes: { name: string }[] }>(path);
  const organizationNames = ['Director', 'Academics', 'Operations', 'Student services', 'Finance and administration'];
  if (existing.nodes.length) {
    if (organizationNames.every(name => existing.nodes.some(node => node.name === name))) {
      return { revision: existing.revision, nodes: existing.nodes.length };
    }
    throw new Error('Existing organization must be reviewed before populating the demo.');
  }
  const staffId = (name: string) => {
    const profile = ctx.staff.find(person => person.name === name);
    if (!profile) throw new Error(`Missing organization staff record ${name}`);
    return profile.staffId;
  };
  const rootId = randomUUID();
  const department = (name: string, description: string, tone: string, head: string, members: string[]) => ({
    id: randomUUID(), parent_id: rootId, kind: 'department', name, description, tone, head_staff_id: staffId(head), member_ids: members.map(staffId),
  });
  const nodes = [
    { id: rootId, parent_id: null, kind: 'leadership', name: 'Director', description: 'Institution direction, academic quality and operational accountability', tone: 'violet', head_staff_id: staffId('Vikram Deshmukh'), member_ids: [] },
    department('Academics','JEE and NEET instruction, assessments and learning support','blue','Ananya Kulkarni', ['Rahul Joshi','Priya Sharma','Aditya Patil','Sneha Rao','Neha Verma']),
    department('Operations','Facilities, equipment and upkeep','teal','Rohan Mehta', ['Mahesh Jadhav']),
    department('Student services','Admissions, reception and student wellbeing','rose','Kavita Shah', ['Pooja Gupta']),
    department('Finance and administration','Fee administration and office record keeping','slate','Sanjay Desai', []),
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
