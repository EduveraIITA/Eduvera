import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { requireIsolatedTestDatabaseUrl } from '../../test/test-database.js';
import {
  academicYear, campusRole, campusSpecs, demoLogins, institutionName, programmeSpecs, semesterEnd, semesterStart,
  type CampusKey, type DemoApi, type DemoRole, type InstituteCampus, type InstituteContext, type InstituteIntake,
  type InstituteLearner, type InstituteStaff, type ProgrammeKey,
} from './shared.js';

type SpaceSpec = { code: string; name: string; kind: string; parent?: string; capacity?: number; examCapacity?: number };
const slots = (count: number) => Array.from({ length: count }, (_, index) => index);
const pad = (value: number) => String(value).padStart(2, '0');
const spaces: SpaceSpec[] = [
  { code: 'ACADEMIC', name: 'Academic block', kind: 'building' },
  ...['A-G', 'A-1', 'A-2'].map((code, index) => ({ code, name: ['Ground floor', 'First floor', 'Second floor'][index]!, kind: 'floor', parent: 'ACADEMIC' })),
  ...slots(12).map(index => ({ code: `LECT-${pad(index + 1)}`, name: `Lecture room ${pad(index + 1)}`, kind: 'classroom', parent: ['A-G', 'A-1', 'A-2'][Math.floor(index / 4)]!, capacity: 60, examCapacity: 30 })),
  { code: 'LAB-BLOCK', name: 'Engineering and applied sciences block', kind: 'building' },
  { code: 'LAB-G', name: 'Ground floor', kind: 'floor', parent: 'LAB-BLOCK' },
  { code: 'LAB-1', name: 'First floor', kind: 'floor', parent: 'LAB-BLOCK' },
  { code: 'CS-LAB', name: 'Computer science laboratory', kind: 'laboratory', parent: 'LAB-G', capacity: 40, examCapacity: 30 },
  { code: 'ECE-LAB', name: 'Electronics and communications laboratory', kind: 'laboratory', parent: 'LAB-G', capacity: 36, examCapacity: 24 },
  { code: 'MECH-LAB', name: 'Mechanical fabrication workshop', kind: 'workshop', parent: 'LAB-G', capacity: 36 },
  { code: 'ELECTRICAL-LAB', name: 'Electrical machines laboratory', kind: 'laboratory', parent: 'LAB-1', capacity: 36 },
  { code: 'MAKER-LAB', name: 'Robotics and prototyping studio', kind: 'workshop', parent: 'LAB-1', capacity: 36 },
  { code: 'COMPUTING-LAB', name: 'Advanced computing laboratory', kind: 'laboratory', parent: 'LAB-1', capacity: 40, examCapacity: 30 },
  { code: 'LIBRARY-BLOCK', name: 'Knowledge and innovation centre', kind: 'building' },
  { code: 'LIB-G', name: 'Ground floor', kind: 'floor', parent: 'LIBRARY-BLOCK' },
  { code: 'LIBRARY', name: 'Central library', kind: 'library', parent: 'LIB-G', capacity: 90 },
  { code: 'READING-ROOM', name: 'Reading and collaborative study room', kind: 'library', parent: 'LIB-G', capacity: 55 },
  { code: 'SEMINAR', name: 'Research seminar hall', kind: 'seminar_hall', parent: 'LIB-G', capacity: 80, examCapacity: 48 },
  { code: 'ADMIN-BLOCK', name: 'Administration and student services', kind: 'building' },
  { code: 'ADMIN-G', name: 'Ground floor', kind: 'floor', parent: 'ADMIN-BLOCK' },
  { code: 'ADMIN', name: 'Academic administration office', kind: 'office', parent: 'ADMIN-G', capacity: 20 },
  { code: 'RECEPTION', name: 'Reception and visitor services', kind: 'gate', parent: 'ADMIN-G', capacity: 10 },
  { code: 'COUNSELLING', name: 'Student wellbeing and counselling', kind: 'office', parent: 'ADMIN-G', capacity: 6 },
  { code: 'INFIRMARY', name: 'Campus health centre', kind: 'clinic', parent: 'ADMIN-G', capacity: 6 },
  { code: 'HOSTEL-BLOCK', name: 'Student residence', kind: 'hostel', capacity: 48 },
  { code: 'HOSTEL-G', name: 'Ground floor', kind: 'floor', parent: 'HOSTEL-BLOCK' },
  { code: 'HOSTEL-1', name: 'First floor', kind: 'floor', parent: 'HOSTEL-BLOCK' },
  ...slots(12).map(index => ({ code: `HOSTEL-${pad(index + 1)}`, name: `Residential room ${pad(index + 1)}`, kind: 'residential_room', parent: index < 6 ? 'HOSTEL-G' : 'HOSTEL-1', capacity: 4 })),
  { code: 'HOSTEL-OFFICE', name: 'Residence office', kind: 'office', parent: 'HOSTEL-G', capacity: 8 },
  { code: 'AUDITORIUM', name: 'Meridian auditorium', kind: 'auditorium', capacity: 300, examCapacity: 150 },
  { code: 'DINING', name: 'Campus dining commons', kind: 'dining_hall', capacity: 220 },
  { code: 'OUTDOORS', name: 'Campus gardens and grounds', kind: 'outdoor_area' },
  { code: 'SPORTS-FIELD', name: 'Football and athletics field', kind: 'sports_area', parent: 'OUTDOORS', capacity: 140 },
  { code: 'COURT', name: 'Multi-sport courts', kind: 'sports_area', parent: 'OUTDOORS', capacity: 48 },
  { code: 'MAIN-GATE', name: 'Main gate and security', kind: 'gate', parent: 'OUTDOORS' },
  { code: 'PARKING', name: 'Staff and visitor parking', kind: 'parking', parent: 'OUTDOORS', capacity: 78 },
];

type StaffIntent = { first: string; last: string; designation: string; department: string; teaching: boolean; programme?: ProgrammeKey; role?: DemoRole };
const staffNames: Record<CampusKey, string[]> = {
  TN: ['Lakshmi Raman','Vikram Srinivasan','Ananya Rajan','Arun Natarajan','Kavitha Shankar','Hari Subramanian','Divya Murugan',
    'Ganesh Venkatesan','Meena Suresh','Karthik Balasubramanian','Priya Mahadevan','Ravi Krishnan','Ramesh Narayanan','Deepa Varadarajan','Prakash Raghavan','Sangeetha Kumar',
    'Sundar Selvam','Malathi Gopal','Sathish Muthu','Nandhini Mohan','Rajesh Kannan','Farida Begum','Joseph Dsouza','Sheela Devi','Uma Chandran'],
  JK: ['Faisal Mir','Sana Bhat','Adil Wani','Nusrat Dar','Zoya Lone','Omar Shah','Zubair Qadri',
    'Insha Hamid','Aamir Rafiq','Saba Jan','Irfan Reshi','Nida Naik','Manzoor Hajam','Yasir Sofi','Ayesha Koul','Tariq Khan',
    'Parvez Malik','Rukhsana Sheikh','Bashir Rather','Aqsa Ahmad','Imran Ganai','Neelam Raina','Asif Bukhari','Saira Amin','Huma Yousuf'],
  UP: ['Anirudh Awasthi','Shreya Srivastava','Prateek Mishra','Shalini Verma','Siddharth Tiwari','Ruchi Saxena','Nikhil Shukla',
    'Aditi Bajpai','Abhinav Gupta','Smita Tripathi','Manish Pandey','Kritika Sinha','Yash Dubey','Preeti Agarwal','Deepak Maurya','Neha Nigam',
    'Rajiv Sengar','Anjali Yadav','Vivek Kushwaha','Isha Singh','Ashish Dixit','Pallavi Chaturvedi','Rohit Jaiswal','Suman Mathur','Anupama Rastogi'],
};
const support = [
  ['Campus operations manager', 'Operations'], ['Residence warden', 'Student services'], ['Facilities technician', 'Operations'],
  ['Reception coordinator', 'Administration'], ['Student counsellor', 'Student services'], ['Accounts officer', 'Finance'],
  ['Security supervisor', 'Operations'], ['Librarian', 'Library'], ['Campus health nurse', 'Student services'],
] as const;

function staffRoster(campus: CampusKey): StaffIntent[] {
  const names = staffNames[campus];
  const make = (index: number, value: Omit<StaffIntent, 'first' | 'last'>) => {
    const [first, last] = names[index]!.split(' ');
    return { first: first!, last: last!, ...value };
  };
  const roster: StaffIntent[] = [make(0, { designation: campus === 'TN' ? 'Dean and registrar' : 'Campus director', department: 'Leadership', teaching: false, role: campusRole(campus, 'admin') })];
  let facultyAccount = 0;
  for (const [programmeIndex, programme] of programmeSpecs.entries()) for (let index = 0; index < 5; index++) {
    const designation = ['Associate professor and programme lead', 'Assistant professor', 'Assistant professor', 'Lecturer', 'Laboratory instructor'][index]!;
    const role = programmeIndex === 0 && index === 0 ? campusRole(campus, 'teacher')
      : index < 3 ? `${campus.toLowerCase()}_faculty${pad(++facultyAccount)}` as DemoRole : undefined;
    roster.push(make(1 + programmeIndex * 5 + index, { designation, department: programme.name, teaching: true, programme: programme.key,
      ...(role ? { role } : {}) }));
  }
  for (const [index, [designation, department]] of support.entries()) {
    const role = index === 0 ? campusRole(campus, 'ops') : campus === 'TN' ? ({ 1: 'warden', 3: 'reception', 4: 'counsellor', 5: 'accounts' } as Record<number, DemoRole>)[index] : undefined;
    roster.push(make(16 + index, { designation, department, teaching: false, ...(role ? { role } : {}) }));
  }
  return roster;
}

// Fictional names, with regional variation and enough unique combinations for
// all 360 people per site. Exact name matches are reviewed before new people
// are created; no real contact details or randomly fabricated phones are used.
const learnerNames: Record<CampusKey, { first: string[]; last: string[] }> = {
  TN: { first: ['Abhinaya','Adharsh','Akshaya','Amritha','Aravind','Ashwin','Bhavana','Charan','Darshan','Deeksha','Deepika','Dharani','Gautham','Harini','Harish','Hema','Janani','Kavya','Keshav','Lakshman','Madhavi','Manoj','Naveen','Nithya','Pavithra','Rahul','Reshma','Rohini','Sanjay','Sreeram'],
    last: ['Arumugam','Chellappan','Durairaj','Elangovan','Ganesan','Jayakumar','Kandasamy','Muralidharan','Perumal','Ravichandran','Sekar','Thirumalai','Vijayan','Yoganathan'] },
  JK: { first: ['Aaliya','Abrar','Adeel','Afreen','Afsana','Ajaz','Anam','Arsalan','Azeem','Bisman','Burhan','Danish','Dua','Eram','Faris','Firdous','Gazala','Hafsa','Haniya','Inaam','Iqra','Junaid','Lubna','Mahir','Mehvish','Naveed','Numan','Rahil','Ruhi','Shayan'],
    last: ['Andrabi','Ashraf','Banday','Ganie','Hussain','Khanday','Latif','Maqbool','Mattoo','Najar','Pandit','Peer','Rasool','Sherwani'] },
  UP: { first: ['Akanksha','Akash','Aman','Amita','Aniket','Anushka','Arpita','Aryan','Ayush','Charu','Devansh','Disha','Ekta','Garima','Gaurav','Harshita','Jatin','Kanishka','Khushi','Kunal','Mahima','Mayank','Mitali','Mohit','Navya','Pankaj','Raghav','Rashmi','Sakshi','Saurabh'],
    last: ['Asthana','Chandra','Chauhan','Dwivedi','Goswami','Kanaujia','Katiyar','Kumar','Mehrotra','Pathak','Prasad','Rawat','Saxena','Tripathi'] },
};

interface ProfileRecord { id: string; person_id: string; user_id: string | null; revision: number; status: string }
interface OnboardingCheck { id: string; staff_profile_id: string; required: boolean; completed_at: string | null }
interface AccountResponse { user: { id: string }; verification?: { development_token?: string; delivery?: string } }
interface RoleRecord { id: string; revision: number }
interface RosterReceipt { profiles: Array<{ row_number: number; profile_id: string; person_id: string; staff_code: string }> }
interface OrganizationNode { id: string; parent_id: string | null; kind: 'leadership' | 'department' | 'team'; name: string; description: string; tone: 'violet' | 'blue' | 'teal' | 'rose' | 'slate'; head_staff_id: string | null; member_ids: string[] }

function firstAndLast(name: string): [string, string] {
  const separator = name.indexOf(' ');
  return [name.slice(0, separator), name.slice(separator + 1)];
}

/** Route only the three fictional neutral-member recipient challenges to a
 * private local mailbox. Like the retained integration-test mailbox seam,
 * this keeps real challenge issuance, hash binding, expiry and acceptance in
 * the existing domain. It can instrument only a disposable compiled copy. */
export async function prepareRecipientMailbox(compiledRoot: string, stateDir: string, databaseUrl: string) {
  const database = new URL(requireIsolatedTestDatabaseUrl(databaseUrl));
  assert.match(database.pathname, /^\/thatcampus_sales_demo_test_\d+$/u);
  const compiled = await realpath(compiledRoot), temporaryRoot = await realpath(tmpdir());
  assert.ok(compiled.startsWith(`${temporaryRoot}/`) && basename(compiled) === 'dist'
    && /^thatcampus-visit-onboarding-build-[A-Za-z0-9]+$/u.test(basename(dirname(compiled))), 'Refuse to instrument a non-disposable build');
  const mailboxRoot = await realpath(stateDir);
  const addresses = [demoLogins.student, demoLogins.jk_student, demoLogins.up_student];
  const mailboxPath = (email: string) => resolve(mailboxRoot, `recipient-proof-${email.split('@')[0]}.private`);
  for (const address of addresses) await rm(mailboxPath(address), { force: true });

  const operationPath = resolve(compiled, 'operations/operations.service.js');
  const transportPath = resolve(compiled, 'common/email-transport.js');
  const operation = await readFile(operationPath, 'utf8');
  const transport = await readFile(transportPath, 'utf8');
  // The same predicate protects the disposable service's admission to the
  // mailbox and its transport. No alternate proof or credential is accepted.
  const guard = `function meridianFixtureMailboxEnabled(email) {
    const url = new URL(process.env.DATABASE_URL ?? 'postgresql://invalid.invalid/refuse');
    return process.env.NODE_ENV === 'test' && process.env.DEPLOYMENT_ENVIRONMENT === 'test'
      && process.env.DEMO_MODE === 'true' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)
      && /^\\/thatcampus_sales_demo_test_\\d+$/.test(url.pathname)
      && !!process.env.SALES_DEMO_CLOCK_FILE && meridianMailboxRealpath(meridianMailboxDir(process.env.SALES_DEMO_CLOCK_FILE)) === ${JSON.stringify(mailboxRoot)}
      && ${JSON.stringify(addresses)}.includes(email);
  }`;
  const emailCheck = 'if (!config().INVITATION_EMAIL_ENABLED)\n                return { response: { campus, ...sourceContext, verification_required: true, delivery: \'unavailable\' } };';
  const emailReplacement = emailCheck.replace('if (!config().INVITATION_EMAIL_ENABLED)', 'if (!config().INVITATION_EMAIL_ENABLED && !meridianFixtureMailboxEnabled(data.email))');
  const transportFunction = 'export async function sendTransactionalEmail(input) {';
  const transportReplacement = `${transportFunction}
    if (meridianFixtureMailboxEnabled(input.to) && input.subject === 'Confirm your campus invitation') {
      const proof = /Your confirmation code is:\\s*(\\d{6})(?:\\s|$)/.exec(input.text)?.[1];
      if (!proof) throw new Error('The ordinary recipient email had no confirmation code.');
      const file = meridianMailboxResolve(${JSON.stringify(mailboxRoot)}, 'recipient-proof-' + input.to.split('@')[0] + '.private');
      meridianMailboxWrite(file, proof, { mode: 0o600, flag: 'wx' });
      return;
    }
    throw new Error('External email delivery is disabled for the isolated Meridian fixture.');`;
  if (operation.includes('meridianFixtureMailboxEnabled') || transport.includes('meridianFixtureMailboxEnabled')) {
    assert.ok(operation.includes(guard) && transport.includes(guard) && operation.includes(emailReplacement)
      && transport.includes(transportReplacement), 'The disposable mailbox guard or recipient scope changed');
  } else {
    assert.equal(operation.split(emailCheck).length, 2, 'Independent recipient verification seam changed');
    assert.equal(transport.split(transportFunction).length, 2, 'Transactional email transport seam changed');
    await writeFile(operationPath, `import { dirname as meridianMailboxDir } from 'node:path';\nimport { realpathSync as meridianMailboxRealpath } from 'node:fs';\n${guard}\n${operation.replace(emailCheck, emailReplacement)}`);
    await writeFile(transportPath, `import { dirname as meridianMailboxDir, resolve as meridianMailboxResolve } from 'node:path';\nimport { realpathSync as meridianMailboxRealpath, writeFileSync as meridianMailboxWrite } from 'node:fs';\n${guard}\n${transport.replace(transportFunction, transportReplacement)}`);
  }
  return async (email: string, invitationId: string) => {
    assert.ok(addresses.some(address => address === email) && /^[a-f0-9-]{36}$/u.test(invitationId), 'Invalid fictional recipient or invitation identity');
    const file = mailboxPath(email);
    const proof = (await readFile(file, 'utf8')).trim();
    await rm(file);
    assert.match(proof, /^\d{6}$/u);
    return proof;
  };
}

/** Every fictional record uses its ordinary owning HTTP API in the dedicated
 * isolated fixture. The caller controls the verified sandbox and fixture clock. */
export async function seedFoundation(newApi: () => DemoApi, password: string,
  readRecipientProof: (email: string, invitationId: string) => Promise<string>): Promise<InstituteContext> {
  const owner = newApi();
  await owner.json('/api/v1/auth/csrf/');
  const registration = await owner.json<AccountResponse>('/api/v1/auth/register/', 'POST', { email: demoLogins.owner, password });
  if (registration.verification?.development_token) {
    await owner.json('/api/v1/auth/email-verification/confirm/', 'POST', { token: registration.verification.development_token });
  } else if (registration.verification?.delivery !== 'not_required') {
    throw new Error('Demo founder requires verified synthetic account with external mail disabled.');
  }
  const onboarding = await owner.json<{ active_school_id: string; first_setup: { revision: number } }>('/api/v1/onboarding/workspace/', 'POST', { goals: ['whole_campus'] });
  const schoolId = onboarding.active_school_id;
  assert.ok(schoolId, 'Founder workspace not created');
  const base = `/api/v1/schools/${schoolId}`;
  const topology = `${base}/institution-setup`;
  const staffBase = `${base}/staff`;
  const peopleBase = `${base}/people`;
  const actors = { owner } as Record<DemoRole, DemoApi>;
  const actorUserIds = { owner: registration.user.id } as Record<DemoRole, string>;
  const personal = await owner.json<{ first_name: string; last_name: string; revision: number }>('/api/v1/auth/profile/details/');
  await owner.json('/api/v1/auth/profile/details/', 'PATCH', {
    expected_revision: personal.revision, client_request_id: randomUUID(), expected_first_name: personal.first_name, expected_last_name: personal.last_name,
    name: 'Arvind Ramanathan', contact_phone: '', education_background: 'Ph.D. Engineering; institute leadership, academic quality and campus administration',
  });

  const campuses: InstituteCampus[] = [];
  const intakeWindows = new Map<CampusKey, Map<number, { id: string; revision: number }>>();
  for (const spec of campusSpecs) {
    const calendar = await owner.json<{ id: string }>(`${base}/catalog/calendars/`, 'POST', {
      name: `${spec.city} academic calendar`, command_id: randomUUID(), catalog_id: randomUUID(),
    });
    const site = await owner.json<{ id: string }>(`${topology}/campuses/`, 'POST', {
      name: spec.name, code: spec.code, campus_type: spec.primary ? 'main' : 'branch', is_primary: spec.primary,
      parent_campus_id: spec.primary ? null : campuses[0]!.id, city: spec.city, state: spec.state, country_code: 'IN',
      format_locale: 'en-IN', timezone: 'Asia/Kolkata', default_calendar_id: calendar.id,
      address_line: `Fictional Meridian engineering campus, ${spec.city}`,
    });
    if (spec.primary) await owner.json('/api/v1/onboarding/workspace-profile/', 'PATCH', {
      request_id: randomUUID(), workspace_id: schoolId, expected_revision: onboarding.first_setup.revision, action: 'complete',
      profile: { display_name: institutionName, country_code: 'IN', subdivision_code: spec.subdivision, locale: 'en-IN',
        delivery: 'physical', calendar_week_start: 1, campus_id: site.id, confirmed_timezone: 'Asia/Kolkata',
        education_modes: ['higher_education'], education_levels: ['undergraduate'],
        terminology: { learning_group: 'Cohort', programme: 'Programme', subject: 'Course', teaching_group: 'Section', academic_period: 'Semester', home_room: 'Teaching room' },
      },
    });
    const term = await owner.json<{ id: string }>(`${base}/catalog/terms/`, 'POST', {
      name: 'Odd semester 2026–27', academic_year: academicYear, starts_on: semesterStart, ends_on: semesterEnd,
      calendar_id: calendar.id, period_kind: 'teaching', is_active: true, attendance_threshold: 75, command_id: randomUUID(), catalog_id: randomUUID(),
    });
    await owner.json(`${base}/catalog/terms/`, 'POST', {
      name: 'Even semester 2026–27', academic_year: academicYear, starts_on: '2027-01-18', ends_on: '2027-05-29',
      calendar_id: calendar.id, period_kind: 'teaching', is_active: true, attendance_threshold: 75, command_id: randomUUID(), catalog_id: randomUUID(),
    });
    const windows = new Map<number, { id: string; revision: number }>();
    for (let year = 2023; year <= 2026; year++) {
      const academicYearLabel = `${year}-${pad((year + 1) % 100)}`;
      const period = await owner.json<{ id: string; revision: number }>(`${base}/catalog/terms/`, 'POST', {
        name: `${year} undergraduate intake`, academic_year: academicYearLabel, starts_on: `${year}-06-01`, ends_on: `${year}-07-19`,
        calendar_id: calendar.id, period_kind: 'intake', is_active: true, attendance_threshold: 75, command_id: randomUUID(), catalog_id: randomUUID(),
      });
      assert.ok(period.revision > 0, 'Intake source must expose a current reviewed revision');
      windows.set(year, period);
    }
    intakeWindows.set(spec.key, windows);
    const places: Record<string, string> = {};
    for (const place of spaces) {
      const parent = place.parent ? places[place.parent] : null;
      if (place.parent) assert.ok(parent, `Parent ${place.parent} missing for ${place.code}`);
      const row = await owner.json<{ id: string }>(`${topology}/spaces/`, 'POST', {
        campus_id: site.id, code: place.code, name: place.name, kind: place.kind, parent_space_id: parent,
        capacity: place.capacity ?? null, ...(place.examCapacity ? { exam_capacity: place.examCapacity } : {}),
        is_bookable: ['classroom', 'laboratory', 'office', 'library', 'workshop', 'seminar_hall', 'auditorium', 'sports_area'].includes(place.kind),
        is_accessible: true,
      });
      places[place.code] = row.id;
    }
    campuses.push({ key: spec.key, name: spec.name, id: site.id, calendarId: calendar.id, termId: term.id, places, staff: [], intakes: [] });
    console.log(`Institute foundation: ${spec.city} has ${Object.keys(places).length} canonical spaces and its own calendar`);
  }

  const staffWorkspace = () => owner.json<{ profiles: ProfileRecord[]; onboarding_items: OnboardingCheck[] }>(`${staffBase}/workspace/`);
  const founder = (await staffWorkspace()).profiles.find(profile => profile.user_id === registration.user.id);
  assert.ok(founder, 'Founder account must retain its canonical work profile');
  await owner.json(`${topology}/staff/${founder.id}/campus/`, 'POST', {
    campus_id: campuses[0]!.id, effective_from: semesterStart, expected_current_revision: null,
  });
  campuses[0]!.staff.push({ name: 'Arvind Ramanathan', staffId: founder.id, personId: founder.person_id, userId: registration.user.id,
    designation: 'Institute director', department: 'Leadership', teaching: false, role: 'owner' });

  for (const campus of campuses) {
    const roster = staffRoster(campus.key);
    const imported = await owner.json<RosterReceipt>(`${staffBase}/profiles/intake-batches/`, 'POST', {
      idempotency_key: randomUUID(), campus_placement: { campus_id: campus.id, effective_from: semesterStart },
      rows: roster.map((item, index) => ({ row_number: index + 2, profile: {
        staff_code: `MIET-${campus.key}-${pad(index + 1)}`, new_person: { first_name: item.first, last_name: item.last },
        staff_kind: item.teaching ? 'teaching' : 'non_teaching', designation: item.designation, department: item.department,
        employment_type: 'full_time', joined_on: semesterStart,
      } })),
    });
    assert.equal(imported.profiles.length, roster.length, 'Every reviewed staff row must create exactly one profile');
    for (const [index, item] of roster.entries()) {
      const row = imported.profiles.find(value => value.row_number === index + 2);
      assert.ok(row, `Staff intake receipt missing row ${index + 2}`);
      campus.staff.push({ name: `${item.first} ${item.last}`, staffId: row.profile_id, personId: row.person_id,
        designation: item.designation, department: item.department, teaching: item.teaching,
        ...(item.programme ? { programme: item.programme } : {}), ...(item.role ? { role: item.role } : {}) });
    }
  }

  const intakeStaff = await staffWorkspace();
  for (const campus of campuses) for (const member of campus.staff.filter(item => item.role !== 'owner')) {
    const profile = intakeStaff.profiles.find(item => item.id === member.staffId);
    const checks = intakeStaff.onboarding_items.filter(item => item.staff_profile_id === member.staffId && item.required && !item.completed_at);
    assert.ok(profile && checks.length === 4, `Staff profile ${member.name} does not expose its four required review checks`);
    const active = await owner.json<ProfileRecord>(`${staffBase}/profiles/${member.staffId}/onboarding/`, 'PATCH', {
      expected_revision: profile.revision, items: checks.map(item => ({ item_id: item.id, completed: true, note: 'Reviewed fictional employment fixture' })),
    });
    assert.equal(active.status, 'active', `Staff profile ${member.name} did not activate`);
  }

  async function invite(role: DemoRole, membership: 'staff' | 'member' | 'admin', name: string, target: Record<string, string>) {
    const email = demoLogins[role];
    const invitation = await owner.json<{ id: string; token?: string; delivery: string }>(`${base}/invitations/`, 'POST', {
      email, role: membership, ...target, ...(membership === 'member' ? { idempotency_key: randomUUID() } : {}),
    });
    assert.ok(invitation.delivery === 'manual' && invitation.token, `Manual synthetic invitation required for ${role}`);
    const api = newApi();
    await api.json('/api/v1/auth/csrf/');
    const [first, last] = firstAndLast(name);
    let recipientProof: string | undefined;
    if (membership === 'member') {
      const issued = await api.json<{ verification_required: boolean; delivery: string }>('/api/v1/invitations/recipient-proof/', 'POST', { token: invitation.token, email });
      assert.ok(issued.verification_required && issued.delivery === 'email_accepted', `Independent isolated recipient mailbox proof was not delivered for ${role}`);
      recipientProof = await readRecipientProof(email, invitation.id);
      assert.match(recipientProof, /^\d{6}$/u);
    }
    const accepted = await api.json<{ accepted: boolean; school_id: string; accepted_user_id: string }>('/api/v1/invitations/accept/', 'POST', {
      token: invitation.token, email, password, first_name: first, last_name: last, ...(recipientProof ? { recipient_proof: recipientProof } : {}),
    });
    assert.ok(accepted.accepted && accepted.school_id === schoolId, `Incorrect campus membership for ${role}`);
    const account = await api.json<AccountResponse>('/api/v1/auth/login/', 'POST', { identifier: email, password });
    await api.json('/api/v1/auth/active-school/', 'POST', { school_id: schoolId });
    if (actorUserIds[role]) assert.equal(actorUserIds[role], account.user.id, `Invitation changed ${role}'s identity`);
    actors[role] = api;
    actorUserIds[role] = account.user.id;
    return account.user.id;
  }

  for (const campus of campuses) for (const member of campus.staff) {
    if (member.role && member.role !== 'owner') member.userId = await invite(member.role, 'staff', member.name, { person_id: member.personId });
  }
  const dean = campuses[0]!.staff.find(item => item.role === 'admin')!;
  await invite('admin', 'admin', dean.name, {});

  const assignments = [
    { key: 'coordinator', name: 'Institute academic registrar', context: 'institution', permissions: ['sis.manage', 'members.invite', 'calendar.manage', 'attendance.view', 'attendance.record', 'attendance.review', 'messages.view', 'messages.send', 'groups.create', 'learning.sessions.manage'] },
    { key: 'branch', name: 'Campus academic director', context: 'campus', permissions: ['schedule.scope.view', 'schedule.campus.terms.manage', 'schedule.campus.qr.manage', 'insights.campus.view', 'events.campus.attendance_window.manage', 'schedule.campus.daily_deadline.manage', 'events.campus.observation_window.manage'] },
    { key: 'faculty', name: 'Faculty campus timetable', context: 'campus', permissions: ['schedule.scope.view'] },
    { key: 'course-recorder', name: 'Appointed course attendance recorder', context: 'institution', permissions: ['attendance.view', 'attendance.record'] },
    { key: 'course-reviewer', name: 'Academic attendance reviewer', context: 'institution', permissions: ['attendance.view', 'attendance.review'] },
    { key: 'operations', name: 'Facilities and equipment operations', context: 'institution', permissions: ['facilities.manage', 'resources.manage', 'accommodation.manage', 'dining.manage', 'gate.manage', 'messages.view', 'messages.send'] },
    { key: 'warden', name: 'Student residence operations', context: 'institution', permissions: ['accommodation.manage', 'resources.manage', 'messages.view', 'messages.send'] },
    { key: 'maintenance', name: 'Facilities maintenance', context: 'institution', permissions: ['facilities.manage', 'messages.view'] },
    { key: 'reception', name: 'Visitor and gate coordination', context: 'institution', permissions: ['gate.manage', 'messages.view', 'messages.send'] },
    { key: 'care', name: 'Student support and wellbeing', context: 'institution', permissions: ['sis.manage', 'messages.view', 'messages.send'] },
    { key: 'accounts', name: 'Student accounts and finance', context: 'institution', permissions: ['fees.manage', 'messages.view', 'messages.send'] },
    { key: 'library', name: 'Library custody', context: 'institution', permissions: ['resources.manage', 'messages.view'] },
    { key: 'health', name: 'Campus health room coordination', context: 'institution', permissions: ['messages.view', 'messages.send'] },
  ] as const;
  const roleRecords = new Map<string, { role: RoleRecord; context: 'institution' | 'campus' }>();
  for (const definition of assignments) {
    const role = await owner.json<RoleRecord>(`${staffBase}/access-roles/`, 'POST', { name: definition.name, context_kind: definition.context, permissions: definition.permissions });
    roleRecords.set(definition.key, { role, context: definition.context });
  }
  async function assign(campus: InstituteCampus, person: InstituteStaff, key: string) {
    const { role, context } = roleRecords.get(key)!;
    await owner.json(`${staffBase}/role-assignments/`, 'POST', { role_id: role.id, expected_role_revision: role.revision,
      staff_profile_id: person.staffId, scope_kind: context, scope_id: context === 'campus' ? campus.id : null, starts_on: semesterStart });
  }
  for (const campus of campuses) for (const member of campus.staff) {
    if (member.role === 'owner') continue;
    if (member.role === campusRole(campus.key, 'admin')) {
      await assign(campus, member, campus.key === 'TN' ? 'coordinator' : 'branch');
      if (campus.key !== 'TN') await assign(campus, member, 'course-reviewer');
    } else if (member.teaching) {
      await assign(campus, member, 'faculty');
      if (member.userId) await assign(campus, member, 'course-recorder');
    }
    else {
      const roleKey: Record<string, string> = { 'Campus operations manager': 'operations', 'Residence warden': 'warden', 'Facilities technician': 'maintenance',
        'Reception coordinator': 'reception', 'Student counsellor': 'care', 'Accounts officer': 'accounts', 'Security supervisor': 'reception',
        'Librarian': 'library', 'Campus health nurse': 'health' };
      assert.ok(roleKey[member.designation], `Missing role definition for ${member.designation}`);
      await assign(campus, member, roleKey[member.designation]!);
    }
  }

  // The same reviewed organization tree can describe shared academic ownership
  // across branches and campus-specific operational leadership.
  const chart = `${base}/organization`;
  const before = await owner.json<{ revision: number; nodes: OrganizationNode[] }>(chart);
  assert.equal(before.nodes.length, 0, 'Unexpected pre-existing organization in new fixture');
  const rootId = randomUUID();
  const nodes: OrganizationNode[] = [{ id: rootId, parent_id: null, kind: 'leadership', name: 'Institute director',
    description: 'Institution-wide governance and academic standards', tone: 'violet', head_staff_id: founder.id, member_ids: [] }];
  const departmentIds = {} as Record<ProgrammeKey, string>;
  for (const programme of programmeSpecs) {
    const departmentId = randomUUID();
    departmentIds[programme.key] = departmentId;
    const faculty = campuses.flatMap(campus => campus.staff.filter(member => member.programme === programme.key));
    nodes.push({ id: departmentId, parent_id: rootId, kind: 'department', name: programme.name,
      description: 'Academic ownership across the three Meridian campus sites', tone: 'blue', head_staff_id: faculty[0]!.staffId,
      member_ids: faculty.slice(1).map(member => member.staffId) });
  }
  for (const campus of campuses) {
    const director = campus.staff.find(member => member.role === campusRole(campus.key, 'admin'))!;
    const siteId = randomUUID();
    nodes.push({ id: siteId, parent_id: rootId, kind: 'leadership', name: `${campus.name} leadership`, description: 'Campus operations and student services',
      tone: 'teal', head_staff_id: director.staffId, member_ids: [] });
    for (const department of ['Operations', 'Student services', 'Administration', 'Finance', 'Library']) {
      const staff = campus.staff.filter(member => member.department === department);
      nodes.push({ id: randomUUID(), parent_id: siteId, kind: 'department', name: department, description: `${campus.name} ${department.toLowerCase()}`,
        tone: department === 'Student services' ? 'rose' : 'slate', head_staff_id: staff[0]!.staffId, member_ids: staff.slice(1).map(member => member.staffId) });
    }
  }
  await owner.json(chart, 'PUT', { expected_revision: before.revision, request_id: randomUUID(), nodes });
  const chartReadback = await owner.json<{ nodes: OrganizationNode[] }>(chart);
  assert.equal(chartReadback.nodes.length, nodes.length, 'Organization must retain every reviewed node');

  const programmeIds = {} as Record<ProgrammeKey, string>;
  for (const programme of programmeSpecs) {
    const id = randomUUID();
    await owner.json(`/api/v1/learning/offerings/programmes/${id}/`, 'PUT', { request_id: randomUUID(), expected_revision: 0,
      code: `BTECH-${programme.key}`, name: programme.name, award: programme.award, department_id: departmentIds[programme.key],
      terminology: { subject: 'Course', academic_period: 'Semester', teaching_group: 'Section' }, format_locale: 'en-IN', default_calendar_id: null });
    programmeIds[programme.key] = id;
  }

  for (const [siteIndex, campus] of campuses.entries()) {
    const siteNames = learnerNames[campus.key];
    const windows = intakeWindows.get(campus.key)!;
    for (const [programmeIndex, programme] of programmeSpecs.entries()) for (let stage = 1; stage <= 4; stage++) {
      const intakeYear = 2027 - stage;
      const offset = programmeIndex * 4 + stage - 1;
      const names = slots(30).map(index => {
        const first = siteNames.first[(index + offset * 7) % siteNames.first.length]!;
        const last = siteNames.last[offset]!;
        return { first, last, name: `${first} ${last}`, rowId: `${campus.key}-${programme.key}-${stage}-${pad(index + 1)}` };
      });
      const reviewed = await owner.json<{ results: Array<{ row_id: string; total: number }> }>(`${peopleBase}/participants/name-check`, 'POST', {
        names: names.map(item => ({ row_id: item.rowId, name: item.name })),
      });
      assert.equal(reviewed.results.length, names.length, 'Name review must cover the full cohort');
      assert.ok(reviewed.results.every(item => item.total === 0), 'Fictional names collided with existing People records');
      const learners: InstituteLearner[] = [];
      for (const [index, person] of names.entries()) {
        const accountRole = programmeIndex === 0 && stage === 1 && index === 0 ? campusRole(campus.key, 'student') : undefined;
        const row = await owner.json<{ id: string }>(`${peopleBase}/participants`, 'POST', { first_name: person.first, last_name: person.last,
          affiliation: 'learner', idempotency_key: randomUUID(), ...(accountRole ? { contact_email: demoLogins[accountRole] } : {}) });
        const learner: InstituteLearner = { personId: row.id, name: person.name };
        if (accountRole) learner.userId = await invite(accountRole, 'member', learner.name, { person_id: learner.personId });
        learners.push(learner);
      }
      const window = windows.get(intakeYear)!;
      const intakeName = `${programme.key} · ${intakeYear} intake · ${campusSpecs[siteIndex]!.city}`;
      const group = await owner.json<{ id: string; revision: number }>(`${peopleBase}/participation-groups`, 'POST', { name: intakeName,
        programme_intake: { programme_id: programmeIds[programme.key], intake_label: `${intakeYear} · ${campusSpecs[siteIndex]!.city}`,
          starting_stage: 'Year 1', campus_id: campus.id, intake_period_id: window.id, intake_period_revision: window.revision }, idempotency_key: randomUUID() });
      await owner.json(`${peopleBase}/participation-groups/${group.id}/members`, 'PATCH', {
        person_ids: learners.map(learner => learner.personId), effective_on: semesterStart, expected_revision: group.revision, idempotency_key: randomUUID(),
      });
      const readback = await owner.json<{ member_count: number; programme_intake: { programme_id: string; campus_id: string } }>(`${peopleBase}/participation-groups/${group.id}`);
      assert.equal(readback.member_count, learners.length, `Exact ${intakeName} roster was not retained`);
      assert.equal(readback.programme_intake.programme_id, programmeIds[programme.key]);
      assert.equal(readback.programme_intake.campus_id, campus.id);
      const intake: InstituteIntake = { programme: programme.key, stage, intakeYear, name: intakeName, learners, id: group.id, intakeWindowId: window.id };
      campus.intakes.push(intake);
      console.log(`Institute roster: ${intakeName}, ${learners.length} linked learners`);
    }
  }

  assert.equal(Object.keys(actors).length, Object.keys(demoLogins).length);
  assert.equal(new Set(Object.values(actorUserIds)).size, Object.keys(demoLogins).length, 'Login accounts must retain distinct human actors');
  assert.equal(campuses.reduce((total, campus) => total + campus.intakes.reduce((count, intake) => count + intake.learners.length, 0), 0), 1080);
  return { schoolId, campuses, programmeIds, actors, actorUserIds };
}
