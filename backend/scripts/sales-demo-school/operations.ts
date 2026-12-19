import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { DemoApi, DemoContext } from './shared.js';

interface Revision { id: string; revision: number }
interface Holding extends Revision { quantity: number; space_id: string; resource_type_id: string; name: string }
interface Loan extends Revision { state: string; outstanding_count: number; parts: { id: string; outstanding_quantity: number }[] }
interface Repair extends Revision { state: string }
interface Visit { visit: Revision & { last_movement: { direction: string; observed_count: number } | null } }
interface Notice extends Revision { recipient_count: number; status: string }
interface Care extends Revision { status: string; owner_user_id?: string }
interface Workspace { areas: {key: string}[]; work: {items: {href: string; direction: string}[]} }
const tz = 'Asia/Kolkata';
const now = Date.now;
const after = (hours: number) => new Date(now() + hours * 3_600_000).toISOString();
const localDate = (days: number) => new Date(now() + days * 86_400_000).toLocaleDateString('en-CA', {timeZone: tz});
const at = (days: number, time: string) => new Date(`${localDate(days)}T${time}:00+05:30`).toISOString();
const schoolDay = (ordinal: number) => {
  let days = 0;
  while (ordinal > 0) {
    days++;
    if (new Date(at(days, '12:00')).getUTCDay() !== 0) ordinal--;
  }
  return days;
};
const priorSchoolDay = () => new Date(at(-1, '12:00')).getUTCDay() === 0 ? -2 : -1;
const command = (revision = 0) => ({ command_id: randomUUID(), expected_revision: revision });

const classroomCodes = ['CLASS-6A','CLASS-6B','CLASS-7A','CLASS-7B','CLASS-8A','CLASS-8B','CLASS-9A','CLASS-9B','CLASS-10A','CLASS-10B'];
const classrooms = (quantity: number) => Object.fromEntries(classroomCodes.map(code => [code, quantity]));
const inventory = [
  { code: 'CHAIR', name: 'Student chairs', category: 'furniture', icon: 'seating', unit: 'chairs', individual: false, placements: { ...classrooms(24), 'LIBRARY': 36, 'COMPUTER-LAB': 28, 'SCIENCE-LAB': 32, 'ART-ROOM': 32 } },
  { code: 'DESK', name: 'Student desks', category: 'furniture', icon: 'furniture', unit: 'desks', individual: false, placements: { ...classrooms(12), 'LIBRARY': 18, 'COMPUTER-LAB': 14, 'SCIENCE-LAB': 8 } },
  { code: 'PC', name: 'Desktop computer', category: 'computer', icon: 'computer', unit: 'computers', individual: true, placements: { 'COMPUTER-LAB': 24, 'ADMIN': 4, 'RECEPTION': 1, 'STAFF': 2, 'LIBRARY': 2 } },
  { code: 'PROJECTOR', name: 'Projector', category: 'display', icon: 'projector', unit: 'projectors', individual: true, placements: { ...classrooms(1), 'MULTIPURPOSE-HALL': 1, 'STORAGE': 1 } },
  { code: 'BOARD', name: 'Whiteboard', category: 'other', icon: 'classroom', unit: 'boards', individual: true, placements: { ...classrooms(1), 'COMPUTER-LAB': 1, 'SCIENCE-LAB': 1 } },
  { code: 'FAN', name: 'Ceiling fan', category: 'other', icon: 'fan', unit: 'fans', individual: true, placements: { ...classrooms(2), 'LIBRARY': 3, 'STAFF': 2 } },
  { code: 'REFERENCE', name: 'Library reference books', category: 'other', icon: 'library', unit: 'books', individual: false, placements: { 'LIBRARY': 650 } },
  { code: 'BOOK', name: 'Circulating library books', category: 'other', icon: 'library', unit: 'books', individual: true, placements: { 'LIBRARY': 10 } },
  { code: 'CCTV', name: 'CCTV camera', category: 'safety', icon: 'security', unit: 'cameras', individual: true, placements: { 'RECEPTION': 1, 'GROUND': 2, 'FIRST': 2, 'SECOND': 2, 'MAIN-GATE': 1 } },
  { code: 'EXT', name: 'Fire extinguisher', category: 'safety', icon: 'fire', unit: 'extinguishers', individual: true, placements: { 'GROUND': 2, 'FIRST': 2, 'SECOND': 2, 'SCIENCE-LAB': 1, 'STORAGE': 1, 'DINING': 1 } },
  { code: 'PRINTER', name: 'Printer', category: 'computer', icon: 'printer', unit: 'printers', individual: true, placements: { 'ADMIN': 2, 'RECEPTION': 1 } },
  { code: 'MICROSCOPE', name: 'Student microscope', category: 'lab_equipment', icon: 'lab', unit: 'microscopes', individual: true, placements: { 'SCIENCE-LAB': 8 } },
  { code: 'SCIENCE-KIT', name: 'Science experiment kits', category: 'lab_equipment', icon: 'lab', unit: 'kits', individual: false, placements: { 'SCIENCE-LAB': 12 } },
  { code: 'SPORTS', name: 'Sports balls', category: 'other', icon: 'sport', unit: 'balls', individual: false, placements: { 'STORAGE': 24 } },
  { code: 'ART', name: 'Art materials kits', category: 'other', icon: 'classroom', unit: 'kits', individual: false, placements: { 'ART-ROOM': 30 } },
  { code: 'FIRST-AID', name: 'First aid kit', category: 'safety', icon: 'medical', unit: 'kits', individual: true, placements: { 'INFIRMARY': 2, 'SPORTS-FIELD': 1, 'SCIENCE-LAB': 1 } },
  { code: 'DINING-TABLE', name: 'Cafeteria dining tables', category: 'furniture', icon: 'dining', unit: 'tables', individual: false, placements: { 'DINING': 20 } },
  { code: 'DINING-CHAIR', name: 'Cafeteria seating', category: 'furniture', icon: 'seating', unit: 'chairs', individual: false, placements: { 'DINING': 120 } },
  { code: 'PA', name: 'Public address speaker', category: 'other', icon: 'audio', unit: 'speakers', individual: true, placements: { 'MULTIPURPOSE-HALL': 2, 'PLAYGROUND': 1 } },
] as const;
const titles = ['The Blue Umbrella', 'The Jungle Book', 'A Brief History of Time', 'The Secret Garden', 'Indian mythology for young readers', 'Math puzzles for curious minds', 'The Story of My Life', 'The Boy Who Harnessed the Wind', 'A Child’s History of India', 'The Wind in the Willows'];

/** All operational examples are written with the same ordinary commands used by
 * the app. No provider credentials, notifications to real contacts or direct
 * domain writes are involved. Run only after the connected demo foundation. */
export async function seedOperations(ctx: DemoContext) {
  const { owner, teacher, student, parent, reception, ops, counsellor, admin } = ctx.actors;
  const base = `/api/v1/schools/${ctx.schoolId}`;
  const setup = `${base}/institution-setup`;
  const resources = `${base}/resources`;
  const repairs = `${base}/facilities`;
  const visits = `/api/v1/gate/schools/${ctx.schoolId}/visit-arrangements/`;
  const care = `${base}/restricted-care`;
  const governance = `${base}/governance`;
  const learner = ctx.batches[0]!.learners[0]!;
  const secondLearner = ctx.batches[1]!.learners[0]!;
  function place(code: string) { const id = ctx.places[code]; assert.ok(id, `Missing demo place ${code}`); return id; }
  const staffByName = (name: string) => { const member = ctx.staff.find(row => row.name === name); assert.ok(member, `Missing connected staff ${name}`); return member; };
  const opsMember = staffByName('Vikram S Chavan');
  const counsellorMember = staffByName('Shalini Sen');
  const director = staffByName('Meera Iyer');
  const teacherMember = staffByName('Aditi Kulkarni');
  assert.ok(counsellorMember.userId && director.userId && teacherMember.userId);
  const readUserId = async (actor: DemoApi): Promise<string> => (await actor.json<{user: {id: string}}>('/api/v1/auth/me/')).user.id;
  const studentUserId = await readUserId(student), parentUserId = await readUserId(parent);
  const limitations: string[] = [];
  // Reuse completed groups if a later domain refuses a command. This checkpoint
  // never changes an institution or claims an unconfirmed command was accepted.
  const stateDir = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
  const checkpointPath = resolve(stateDir, `operations-${ctx.schoolId}.json`);
  type Checkpoint = { state: 'started' } | { state: 'completed'; value: unknown };
  const checkpoint: Record<string, Checkpoint> = await readFile(checkpointPath, 'utf8')
    .then(value => JSON.parse(value)).catch(error => {
      if (error?.code !== 'ENOENT') throw error;
      return {};
    });
  async function persistCheckpoint() {
    const temporary = `${checkpointPath}.tmp`;
    await writeFile(temporary, JSON.stringify(checkpoint, null, 2) + '\n', { mode: 0o600 });
    await rename(temporary, checkpointPath);
  }
  async function stage<T>(name: string, run: () => Promise<T>): Promise<T> {
    const prior = checkpoint[name];
    if (prior?.state === 'completed') return prior.value as T;
    if (prior?.state === 'started') throw new Error(`Reconcile the interrupted ${name} stage for ${ctx.schoolId} using its existing records before retrying.`);
    checkpoint[name] = { state: 'started' };
    await persistCheckpoint();
    const result = await run();
    checkpoint[name] = { state: 'completed', value: result };
    await persistCheckpoint();
    return result;
  }

  const inventoryResult = await stage('inventory', async () => {
    const holdings = new Map<string, Holding[]>();
    const inventoryCounts: Record<string, number> = {};
    for (const item of inventory) {
      const type = await owner.json<Revision>(`${setup}/resource-types/`, 'POST', {
        code: item.code, name: item.name, category: item.category, icon_code: item.icon,
        tracking_mode: item.individual ? 'individual' : 'pooled', unit_label: item.unit,
      });
      const rows: Holding[] = [];
      let sequence = 0;
      for (const [location, quantity] of Object.entries(item.placements)) {
        const records = item.individual ? quantity : 1;
        for (let i = 0; i < records; i++) {
          const serial = ++sequence;
          const idSuffix = String(serial).padStart(3, '0');
          const name = item.code === 'BOOK' ? titles[serial - 1]! : item.individual ? `${item.name} ${idSuffix}` : item.name;
          const holding = await owner.json<Holding>(`${setup}/assets/`, 'POST', {
            campus_id: ctx.campusId, space_id: place(location), resource_type_id: type.id,
            name, quantity: item.individual ? 1 : quantity,
            asset_tag: item.individual ? `NGS-${item.code}-${idSuffix}` : null,
            ...(item.code === 'EXT' ? { next_inspection_on: localDate(45), expires_on: localDate(365) } : {}),
          });
          assert.equal(holding.quantity, item.individual ? 1 : quantity);
          assert.equal(holding.space_id, place(location));
          rows.push(holding);
        }
      }
      holdings.set(item.code, rows);
      inventoryCounts[item.code] = rows.reduce((sum, row) => sum + row.quantity, 0);
    }
    console.log('Operations: connected inventory created', inventoryCounts);
    return { holdings: [...holdings], inventoryCounts };
  });
  const holdings = new Map(inventoryResult.holdings);
  const asset = (code: string, copy = 0) => { const value = holdings.get(code)?.[copy]; assert.ok(value, `Missing exact holding ${code}/${copy}`); return value; };

  const loanIds = await stage('loans', async () => {
    const issue = (holding: Holding, personId: string, dueHours: number, purpose: string) => ops.json<Loan>(`${resources}/loans`, 'POST', {
      ...command(), holding_id: holding.id, borrower_person_id: personId, due_at: after(dueHours),
      expected_item_timezone: tz, custody_confirmed: true, custody_purpose: purpose, components: [],
    });
    let learnerLoan = await issue(asset('BOOK'), learner.personId, 72, 'Library reading assignment for English');
    const studyLoan = await issue(asset('BOOK', 1), secondLearner.personId, 48, 'Independent reading for library period');
    const teacherLoan = await issue(asset('PROJECTOR', 11), teacherMember.personId, 24, 'Portable projector for reading workshop');
    let returnedLoan = await issue(asset('BOOK', 2), learner.personId, 36, 'Library reading practice');
    returnedLoan = await ops.json<Loan>(`${resources}/loans/${returnedLoan.id}/returns`, 'POST', {
      ...command(returnedLoan.revision), observed_at: new Date().toISOString(),
      parts: returnedLoan.parts.map(part => ({ part_id: part.id, quantity: part.outstanding_quantity, condition: 'usable' })),
    });
    assert.equal(returnedLoan.state, 'returned');
    learnerLoan = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}`);
    assert.equal(learnerLoan.outstanding_count, 1);
    learnerLoan = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}/questions`, 'POST', { ...command(learnerLoan.revision),
      kind: 'question', note: 'May I keep this book for one more day to finish the reading assignment?' });
    assert.ok((await ops.json<Workspace>('/api/v1/workspace/')).work.items.some(item => item.href.includes(learnerLoan.id) && item.direction === 'needs_me'), 'Custodian should have the borrower question in Work');
    console.log('Operations: 4 borrowing records, 1 returned, pending student question');
    return [learnerLoan.id, studyLoan.id, teacherLoan.id, returnedLoan.id];
  });

  const repairRecords = await stage('repairs', async () => {
    const settings = await owner.json<{revision: number}>(`${repairs}/settings`);
    await owner.json(`${repairs}/settings`, 'POST', { ...command(settings.revision), handler_person_id: opsMember.personId,
      offline_worker_person_id: staffByName('Mahesh Pawar').personId, verifier_mode: 'reporter', emergency_contact: 'Nirvaan Grove reception duty desk',
      urgent_acceptance_reminder_minutes: 15, urgent_acceptance_escalation_minutes: 60 });
    async function report(actor: DemoApi, problem: string, location: {space_id?: string; holding_id?: string}, urgent = false) {
      return actor.json<Repair>(`${repairs}/repairs`, 'POST', { ...command(), problem, ...location, urgent });
    }
    function repairAction(actor: DemoApi, repair: Repair, action: string, details: Record<string, unknown> = {}) {
      return actor.json<Repair>(`${repairs}/repairs/${repair.id}/actions`, 'POST', { ...command(repair.revision), action, ...details });
    }
    const pendingRepair = await report(teacher, 'Loose handrail at the first-floor landing; facilities inspection requested', {space_id: place('FIRST')}, true);
    let waitingRepair = await report(teacher, 'Classroom 6B projector flickers after 20 minutes', {holding_id: asset('PROJECTOR', 1).id});
    waitingRepair = await repairAction(ops, waitingRepair, 'accept');
    waitingRepair = await repairAction(ops, waitingRepair, 'update', { status: 'waiting', wait_reason: 'parts', note: 'Replacement HDMI cable ordered; delivery expected tomorrow.' });
    let progressRepair = await report(reception, 'Ceiling light near reception flickering', {space_id: place('RECEPTION')});
    progressRepair = await repairAction(ops, progressRepair, 'accept');
    progressRepair = await repairAction(ops, progressRepair, 'update', {status: 'in_progress', note: 'Facilities assistant is checking the light fitting.'});
    let reviewRepair = await report(student, 'Ceiling fan in Classroom 6A makes a rattling noise', {holding_id: asset('FAN').id});
    reviewRepair = await repairAction(ops, reviewRepair, 'accept');
    reviewRepair = await repairAction(ops, reviewRepair, 'complete', {note: 'Fan mount tightened; please confirm the fan runs quietly.'});
    let closedRepair = await report(reception, 'Loose handle on library door', {space_id: place('LIBRARY')});
    closedRepair = await repairAction(ops, closedRepair, 'accept');
    closedRepair = await repairAction(ops, closedRepair, 'complete', {note: 'Handle tightened and tested by the facilities assistant.'});
    closedRepair = await repairAction(reception, closedRepair, 'verify', {note: 'Checked that the door opens and latches correctly.'});
    assert.equal(pendingRepair.state, 'reported'); assert.equal(waitingRepair.state, 'waiting');
    assert.equal(progressRepair.state, 'in_progress'); assert.equal(reviewRepair.state, 'awaiting_verification'); assert.equal(closedRepair.state, 'closed');
    assert.ok((await student.json<Workspace>('/api/v1/workspace/')).work.items.some(item => item.href.includes(reviewRepair.id) && item.direction === 'needs_me'));
    console.log('Operations: 5 repair lifecycles linked to actual rooms or assets');
    return [pendingRepair, waitingRepair, progressRepair, reviewRepair, closedRepair].map(value => ({id:value.id,state:value.state}));
  });

  const calendarIds = await stage('calendar', async () => {
    const dates = [
      { title: 'Classroom project display', category_label: 'School event', starts_on: localDate(schoolDay(3)), ends_on: localDate(schoolDay(3)), description: 'Students present science and art projects in the assembly hall.' },
      { title: 'Parent progress meetings', category_label: 'Parent meetings', starts_on: localDate(schoolDay(5)), ends_on: localDate(schoolDay(5)), description: 'Individual progress appointments with class teachers.' },
      { title: 'Inter-house athletics practice', category_label: 'Sports', starts_on: localDate(schoolDay(7)), ends_on: localDate(schoolDay(7)), description: 'Team captains coordinate practice with the physical education teachers.' },
      { title: 'Library reading challenge ends', category_label: 'Academic milestone', starts_on: localDate(schoolDay(10)), ends_on: localDate(schoolDay(10)), description: 'Return books and submit your independent reading log.' },
    ];
    const calendar = [];
    for (const date of dates) calendar.push(await owner.json<Revision>(`${base}/campus-dates`, 'POST', {
      ...date, academic_term_id: ctx.termId, idempotency_key: randomUUID(),
    }));
    assert.equal(calendar.length, 4);
    return calendar.map(value => value.id);
  });

  const events = await stage('events', async () => {
    const eventRoot = '/api/v1/campus-events';
    const eventIds: string[] = [];
    for (const event of [
      { title: 'Library reading and storytelling workshop', event_type: 'workshop', room: 'LIBRARY', day: schoolDay(2), time: '14:45', end: '15:30', batchIds: [ctx.batches[0]!.id] },
      { title: 'Science and art project showcase', event_type: 'workshop', room: 'MULTIPURPOSE-HALL', day: schoolDay(3), time: '14:45', end: '15:45', batchIds: [ctx.batches[1]!.id, ctx.batches[2]!.id] },
    ]) {
      const starts_at = at(event.day, event.time), ends_at = at(event.day, event.end);
      const draft = await owner.json<Revision>(eventRoot, 'POST', {
        school_id: ctx.schoolId, idempotency_key: randomUUID(), event_type: event.event_type,
        title: event.title, description: 'Faculty-led school enrichment session with a hands-on activity and discussion.',
        space_id: place(event.room), reviewed_time_zone: tz, starts_at, ends_at,
        audience: {mode: 'class_sections', class_section_ids: event.batchIds, student_ids: []},
        participation_requirement: 'optional', requires_rsvp: true, requires_guardian_consent: false, payment_required: false,
        sessions: [{title: event.title, session_type: 'activity', use_event_space: true, reviewed_time_zone: tz,
          starts_at, ends_at, attendance_mode: 'check_in', participant_student_ids: []}],
        checklist: [{label: 'Set out materials and refresh room safety checklist', required: false}],
        staff: [{user_id: teacherMember.userId, role: 'attendance_taker'}],
      });
      await owner.json(`${eventRoot}/${draft.id}/publish`, 'POST', { school_id: ctx.schoolId,
        expected_revision: draft.revision, idempotency_key: randomUUID() });
      eventIds.push(draft.id);
    }
    console.log('Operations: campus calendar and 2 published events');
    return eventIds;
  });

  const visitIds = await stage('visits', async () => {
    const visitOptions = await reception.json<{people: {id: string; revision: number}[]}>(`${visits}options/?q=${encodeURIComponent(counsellorMember.name)}&contact_person_id=${counsellorMember.personId}`);
    const host = visitOptions.people.find(person => person.id === counsellorMember.personId);
    assert.ok(host, 'Visit must use a current host from People');
    async function arrange(guest_name: string, title: string, party_size: number, starts_at: string, ends_at: string) {
      return reception.json<Visit>(visits, 'POST', { ...command(), guest_name, title, party_size,
        starts_at, ends_at, place_id: place('COUNSELLING'), contact_person_id: host!.id, contact_revision: host!.revision,
        destination_clock: {campus_id: ctx.campusId, timezone: tz} });
    }
    const upcomingVisit = await arrange('Nisha and family', 'Grade 6 admissions consultation', 2, at(schoolDay(1),'13:00'), at(schoolDay(1),'13:30'));
    const secondVisit = await arrange('Saurabh Kale', 'Parent progress meeting', 1, at(schoolDay(2),'12:00'), at(schoolDay(2),'12:30'));
    let completedVisit = await arrange('Kedar Books representative', 'Library resource delivery', 1, at(priorSchoolDay(),'11:00'), at(priorSchoolDay(),'11:45'));
    completedVisit = await reception.json<Visit>(`${visits}${completedVisit.visit.id}/movements/`, 'POST', {
      ...command(completedVisit.visit.revision), direction: 'in', observed_count: 1, occurred_at: at(priorSchoolDay(),'11:05') });
    completedVisit = await reception.json<Visit>(`${visits}${completedVisit.visit.id}/movements/`, 'POST', {
      ...command(completedVisit.visit.revision), direction: 'out', observed_count: 1, occurred_at: at(priorSchoolDay(),'11:35') });
    assert.equal(completedVisit.visit.last_movement?.direction, 'out');
    console.log('Operations: planned visits and completed movement evidence');
    return [upcomingVisit.visit.id, secondVisit.visit.id, completedVisit.visit.id];
  });

  const departures = await stage('departures', async () => {
    const departure = `/api/v1/departure/schools/${ctx.schoolId}`;
    const workspace = await owner.json<{ policy: { revision: number } }>(`${departure}/workspace/`);
    await owner.json(`${departure}/policy/`, 'PATCH', {
      expected_revision: workspace.policy.revision, enabled: true,
      enabled_modes: ['guardian_pickup', 'authorized_collector', 'external_transport'], change_cutoff: '13:00',
      location_retention_hours: 24, location_stale_seconds: 90,
    });
    const next = localDate(schoolDay(1)), upcoming = localDate(schoolDay(2));
    const todayIsWorkingDay = new Date(at(0, '12:00')).getUTCDay() !== 0;
    const learners = ctx.batches.flatMap(batch => batch.learners.slice(0, 2));
    const authorities: string[] = [], plans: string[] = [];
    for (const participant of learners) {
      assert.ok(participant.guardianRelationshipId, 'Collection authority requires an exact linked guardian');
      const authority = await owner.json<Revision>(`${departure}/authorities/`, 'POST', {
        student_id: participant.studentId, guardian_relationship_id: participant.guardianRelationshipId,
        valid_from: localDate(-1), valid_until: null, verification_method: 'school_record',
        verification_note: 'Synthetic demonstration guardian link checked against the school record.',
      });
      authorities.push(authority.id);
      for (const service_date of [todayIsWorkingDay ? localDate(0) : next, upcoming]) {
        const plan = await reception.json<Revision & { state: string }>(`${departure}/plans/`, 'POST', {
          student_id: participant.studentId, service_date, mode: 'guardian_pickup', authority_id: authority.id,
          reason: 'Regular collection by the linked guardian from the school gate.',
        });
        assert.equal(plan.state, 'planned');
        plans.push(plan.id);
      }
    }
    const request = await parent.json<Revision & { status: string }>('/api/v1/departure/family/requests/', 'POST', {
      student_id: learner.studentId, service_date: upcoming, mode: 'external_transport',
      external_arrangement: 'Family-arranged cab with the guardian accompanying the learner.',
      reason: 'Guardian requests an alternate transport arrangement for this date.',
    });
    assert.equal(request.status, 'submitted');
    const exact = await reception.json<{requests: {id: string; status: string}[]}>(`${departure}/workspace/`);
    assert.ok(exact.requests.some(item => item.id === request.id && item.status === 'submitted'));
    await parent.json(`/api/v1/departure/family/?student_id=${learner.studentId}&date=${upcoming}&request_id=${request.id}`);
    console.log('Operations: guardian collection plans and one pending family change request');
    return { authorities, plans, pendingRequest: request.id };
  });

  const leaves = await stage('student-leaves', async () => {
    const path = '/api/v1/leave-requests/';
    const pending = await student.json<Revision & {status: string}>(path, 'POST', {
      student_id: learner.studentId, category: 'family', starts_on: localDate(schoolDay(4)), ends_on: localDate(schoolDay(4)),
      reason: 'Family event scheduled during the school day; requesting one day of leave.',
    });
    assert.equal(pending.status, 'pending_guardian');
    const authorized = await parent.json<Revision & {status: string}>(path, 'POST', {
      student_id: learner.studentId, category: 'personal', starts_on: localDate(schoolDay(8)), ends_on: localDate(schoolDay(8)),
      reason: 'Family commitment notified ahead of time; guardian authorizes the requested absence.',
    });
    assert.equal(authorized.status, 'authorized');
    const review = await parent.json<Revision & {status: string}>(path, 'POST', {
      student_id: learner.studentId, category: 'family', starts_on: localDate(schoolDay(12)), ends_on: localDate(schoolDay(12)),
      reason: 'Planned family travel; guardian requests a single school day of leave.',
    });
    const approved = await admin.json<Revision & {status: string}>(`${path}${review.id}/approve/`, 'POST', {note: 'Reviewed the planned date and approved the demonstration leave request.'});
    assert.equal(approved.status, 'school_approved');
    await parent.json(`${path}${pending.id}/`);
    console.log('Operations: leave requests awaiting guardian, school review and approved');
    return [pending, authorized, approved].map(row => ({ id: row.id, status: row.status }));
  });

  const dining = await stage('dining', async () => {
    const path = `${base}/dining`;
    const service = await owner.json<Revision>(`${path}/services`, 'POST', {
      ...command(), name: 'Nirvaan Grove school cafeteria', coordinator_person_id: opsMember.personId,
      space_id: place('DINING'),
    });
    const menus = [
      'Vegetable pulao, dal, cucumber and fruit',
      'Chapati, chana masala, salad and banana',
      'Vegetable khichdi, curd and seasonal fruit',
      'Rice, mixed vegetable curry, dal and salad',
      'Chapati, aloo matar, sprouted moong and fruit',
    ];
    let firstWeekday = schoolDay(1);
    if (new Date(at(firstWeekday, '12:00')).getUTCDay() === 6) firstWeekday = schoolDay(2);
    const plan = await ops.json<Revision>(`${path}/plans`, 'POST', {
      ...command(), service_id: service.id, service_expected_revision: service.revision,
      label: 'Weekday lunch menu', timezone: tz, starts_on: localDate(firstWeekday), ends_on: null,
      days: menus.map((menu_text, index) => ({ weekday: index + 1, menu_text,
        starts_at: '11:30', ends_at: '13:00', end_day_offset: 0, space_id: place('DINING'),
        operator_person_id: opsMember.personId, start_fold: 'reject', end_fold: 'reject' })),
      note: 'Regular vegetarian weekday school cafeteria service.',
    });
    await ops.json(`${path}/plans/${plan.id}/publish`, 'POST', {
      ...command(plan.revision), note: 'Weekday menu and service schedule reviewed.',
    });
    const published = await ops.json<Revision & {state: string; series_id: string}>(`${path}/plans/${plan.id}`);
    assert.equal(published.state, 'published');
    console.log('Operations: recurring school cafeteria lunch menu published');
    return {service: service.id, plan: published.id, series: published.series_id};
  });

  const noticeIds = await stage('notices', async () => {
    const notices = '/api/v1/notices';
    async function publishNotice(title: string, body: string, audience: Record<string, unknown>[], acknowledgement = true) {
      const draft = await owner.json<Notice>(notices, 'POST', { school_id: ctx.schoolId, title, body,
        audiences: audience, response_mode: acknowledgement ? 'acknowledgement' : 'information', response_options: [], priority: 'normal',
        ...(acknowledgement ? {due_at: after(96)} : {}), idempotency_key: randomUUID() });
      const review = await owner.json<{publication:{audience_hash:string}}>(`${notices}/${draft.id}/action-review?operation=publish`);
      const published = await owner.json<Notice>(`${notices}/${draft.id}/publish`, 'POST', { expected_revision: draft.revision,
        expected_audience_hash: review.publication.audience_hash, idempotency_key: randomUUID() });
      assert.equal(published.status, 'published');
      assert.ok(published.recipient_count > 0, 'Publish to real demo recipients');
      return published;
    }
    const learnerNotice = await publishNotice('Reading challenge and project display', 'Bring your reading log, project workbook, and school ID for next week’s activities. Please acknowledge.', [{kind: 'school_learners'}]);
    const priorNotice = await publishNotice('Library orientation complete', 'The reading timetable and book return guide are now available.', [{kind: 'class_learners', class_section_id: ctx.batches[0]!.id}]);
    const familyNotice = await publishNotice('Parent progress meeting registration', 'Nirvaan Grove is opening parent progress consultations. Please acknowledge that you have read this update.', [{kind: 'school_guardians'}]);
    const staffNotice = await publishNotice('Staff safeguarding and attendance reminder', 'Check the attendance register daily, use the approved student collection procedure and report equipment issues through Facilities.', [{kind: 'school_staff'}]);
    const opened = await student.json<{revision: number}>(`${notices}/${priorNotice.id}/open`, 'POST', { scope: 'self', student_id: learner.studentId });
    await student.json(`${notices}/${priorNotice.id}/respond`, 'POST', { scope: 'self', student_id: learner.studentId,
      expected_revision: opened.revision, idempotency_key: randomUUID() });
    const parentNotice = await parent.json<{recipient:{student_id: string}}>(`${notices}/${familyNotice.id}?scope=dependent&student_id=${learner.studentId}`);
    assert.equal(parentNotice.recipient.student_id, learner.studentId);
    assert.ok((await student.json<Workspace>('/api/v1/workspace/')).work.items.some(item => item.href.includes(learnerNotice.id)));
    console.log('Operations: 4 published updates and a completed acknowledgement');
    return [learnerNotice.id, priorNotice.id, familyNotice.id, staffNotice.id];
  });

  const chat = await stage('chat', async () => {
    const limitations: string[] = [];
    function availableRecipient(actor: DemoApi, studentId: string, recipientId: string) {
      return actor.json<{results:{id:string}[]}>(`/api/v1/chat/recipients/?student_id=${studentId}`).then(list => list.results.some(person => person.id === recipientId));
    }
    const chatIds: string[] = [];
    async function conversation(sender: DemoApi, recipient: DemoApi, id: string, title: string, replies: [string,string]) {
      if (!(await availableRecipient(sender, learner.studentId, id))) {
        limitations.push(`Current messaging policy does not permit the proposed conversation: ${title}.`); return;
      }
      const thread = await sender.json<{id:string}>('/api/v1/chat/conversations/', 'POST', {
        school_id: ctx.schoolId, recipient_id: id, student_id: learner.studentId, title,
      });
      const path = `/api/v1/chat/conversations/${thread.id}/messages/`;
      await sender.json(path, 'POST', {body: replies[0], client_id: randomUUID()});
      await recipient.json(path, 'POST', {body: replies[1], client_id: randomUUID()});
      chatIds.push(thread.id);
    }
    await conversation(owner, parent, parentUserId, 'Reading progress and parent meeting', [`${learner.name} has shown good progress in independent reading. Please encourage a short reading session each evening.`, 'Thank you. We will read together this weekend and bring the reading log to the parent meeting.']);
    await conversation(owner, student, studentUserId, 'Reading assignment', ['Your next reading assignment is available. Bring your questions to the library workshop.', 'Thank you, I will bring my reading log.']);
    console.log('Operations: connected academic conversations', chatIds.length);
    return {ids: chatIds, limitations};
  });
  limitations.push(...chat.limitations);

  const concernIds = await stage('care', async () => {
    await owner.json(`${care}/team-assignments/`, 'POST', { user_id: counsellorMember.userId,
      role_kind: 'designated_lead', route_kind: 'primary', valid_from: localDate(-1), valid_until: null });
    await owner.json(`${care}/team-assignments/`, 'POST', { user_id: director.userId,
      role_kind: 'institution_head', route_kind: 'alternate', valid_from: localDate(-1), valid_until: null });
    const concerns: Care[] = [];
    const concernContents = [
      { student_id: learner.studentId, details: 'The learner requested help organising schoolwork and extracurricular commitments. No immediate safety concern. This fictional case is for a scheduled wellbeing check-in.' },
      { student_id: secondLearner.studentId, details: 'A fictional learner has mentioned fatigue during after-school club activities. Offer a private check-in and discuss time management and suitable rest breaks.' },
    ];
    for (const concern of concernContents) {
      const openedCase = await owner.json<Care>(`${care}/cases/`, 'POST', { command_id: randomUUID(),
        student_id: concern.student_id, details: concern.details, intake_route: 'primary', source_kind: 'staff_observation', urgency: 'routine',
        concern_category: 'emotional_wellbeing', safety_state: 'no_immediate_danger', ordinary_handler_involved: false, observed_at: new Date().toISOString() });
      assert.equal(openedCase.owner_user_id, counsellorMember.userId);
      const detail = await counsellor.json(`${care}/cases/${openedCase.id}/`);
      assert.ok(detail);
      assert.equal((await student.request(`${care}/cases/${openedCase.id}/`)).ok, false, 'Protected content cannot be read by the demo student');
      assert.equal((await parent.request(`${care}/cases/${openedCase.id}/`)).ok, false, 'Protected content cannot be read by the demo parent');
      concerns.push(openedCase);
    }
    await counsellor.json(`${care}/cases/${concerns[0]!.id}/actions/`, 'POST', {
      ...command(concerns[0]!.revision), action: 'transition', status: 'active', note: 'Agreed a fictional one-to-one follow-up during this week to review study balance and wellbeing.' });
    console.log('Operations: 2 restricted wellbeing cases; learner and guardian access denied');
    return concerns.map(value => value.id);
  });

  const governanceResult = await stage('governance', async () => {
    const limitations: string[] = [];
    const oldProfile = await owner.json<{profile:{revision:number}}>(`${governance}/workspace/`);
    await owner.json(`${governance}/profile/`, 'PATCH', { expected_revision: oldProfile.profile.revision, institution_kind: 'school',
      country_code: 'IN', state_code: 'MH', district: 'Pune', management_kind: 'private_unaided', delivery_mode: 'in_person',
      education_levels: ['lower_secondary','secondary'], regulator_codes: [], capability_packs: [], recognition_reference: '', affiliation_reference: '',
      residential: false, transport_provided: false, minors_enrolled: true, staff_count_band: '10_49', reviewed_on: null,
      review_note: 'Fictional demo profile. No real regulatory recognition or affiliation is claimed.' });
    const governanceView = await owner.json<{families:{code:string;title:string;applicable:boolean}[];metrics:{applicable:number};authority:{sources:unknown[]}}>(`${governance}/workspace/`);
    if (governanceView.authority.sources.length === 0) {
      await owner.json(`${governance}/authority/draft/`, 'POST', { legal_operator_name: 'Nirvaan Grove School',
        lead_officeholder_name: director.name, lead_is_current_user: true, authority_basis_title: 'Fictional school management declaration',
        authority_reference: 'Demo-only internal organisation declaration' });
    }
    const policies: string[] = [];
    if (governanceView.metrics.applicable === 0) {
      limitations.push('No applicable school policy templates are currently available; only the fictional institution profile is configured.');
    } else {
      const drafts = governanceView.families.filter(family => family.applicable && ['attendance_register','communications_acceptable_use'].includes(family.code));
      for (const family of drafts) {
        const draft = await owner.json<Revision>(`${governance}/policies/${family.code}/draft/`, 'POST', {
          title: family.title, summary: 'Nirvaan Grove school operating procedure', body_markdown: family.code === 'attendance_register' ?
            'Record attendance against the published class and daily register, review exceptions, and keep the correction reason.' :
            'Use the school’s official communication channels, respect personal privacy and report concerns using the protected route.',
          audience_roles: ['admin','staff'], requires_acknowledgement: true, effective_on: localDate(0), review_due_on: localDate(180), source_note: 'Fictional demo procedure' });
        const submitted = await owner.json<Revision>(`${governance}/policy-versions/${draft.id}/submit/`, 'POST', {expected_revision: draft.revision});
        await admin.json(`${governance}/policy-versions/${draft.id}/review/`, 'POST', {expected_revision: submitted.revision,
          decision: 'publish', note: 'Reviewed this fictional school procedure for clarity and staff responsibilities.' });
        policies.push(draft.id);
      }
    }
    return { policies, limitations };
  });
  limitations.push(...governanceResult.limitations);
  const staffLeave = await stage('staff-leave', async () => {
    const staff = `${base}/staff`;
    const policy = await owner.json<Revision>(`${staff}/leave-policies/`, 'POST', {
      academic_year: '2026-27', code: 'DEMO-CASUAL', name: 'Casual leave (school policy)', annual_allowance: 10,
      carry_forward_limit: 0, is_paid: true, is_statutory: false, is_active: true,
    });
    const routingPath = `${staff}/leave-review-routing/`;
    const route = await owner.json<{state: string; reason: string | null; reviewer: {user_id: string} | null; can_configure: boolean; expected: unknown}>(routingPath);
    // An ordinary school foundation proposes governance authority. The fixture
    // must not turn a proposal into verified authority on behalf of a real regulator.
    if (route.state === 'unavailable') {
      return {policy: policy.id, requests: [], limitation: `Staff leave policy is configured; request review is unavailable: ${route.reason}`};
    }
    if (route.state === 'needs_configuration') {
      const reviewer = Object.entries(ctx.actorUserIds).find(([, id]) => id === route.reviewer?.user_id)?.[0] as keyof typeof ctx.actors | undefined;
      if (!reviewer) return {policy: policy.id, requests: [], limitation: 'Staff leave review requires an unavailable reviewer account.'};
      const actor = ctx.actors[reviewer];
      const exact = await actor.json<typeof route>(routingPath);
      if (!exact.can_configure || !exact.expected) return {policy: policy.id, requests: [], limitation: 'The named staff leave approver cannot configure the review route.'};
      await actor.json(routingPath, 'POST', {command_id: randomUUID(), expected: exact.expected, confirmed: true});
    }
    const request = await teacher.json<Revision & {status: string}>(`${staff}/leave-requests/`, 'POST', {
      policy_id: policy.id, starts_on: localDate(schoolDay(6)), ends_on: localDate(schoolDay(6)),
      portion: 'full_day', reason: 'Planned personal appointment.', handover_note: 'Reading assignments and lesson notes will be available for the cover teacher.', command_id: randomUUID(),
    });
    assert.equal(request.status, 'submitted');
    return {policy: policy.id, requests: [request.id], limitation: null};
  });
  if (staffLeave.limitation) limitations.push(staffLeave.limitation);
  return { inventory: inventoryResult.inventoryCounts, holdings: [...holdings.values()].flat().length,
    loans: loanIds, repairs: repairRecords, calendar: calendarIds, events, visits: visitIds,
    departures, leaves, dining, staffLeave, notices: noticeIds, conversations: chat.ids, care: concernIds, policies: governanceResult.policies, limitations };
}
