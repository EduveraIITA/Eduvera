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
const command = (revision = 0) => ({ command_id: randomUUID(), expected_revision: revision });

const inventory = [
  { code: 'CHAIR', name: 'Student chairs', category: 'furniture', icon: 'seating', unit: 'chairs', individual: false, placements: { 'CLASS-101': 24, 'CLASS-102': 24, 'CLASS-201': 24, 'COMPUTER-TEST': 24, 'SELF-STUDY': 14 } },
  { code: 'DESK', name: 'Student desks', category: 'furniture', icon: 'furniture', unit: 'desks', individual: false, placements: { 'CLASS-101': 12, 'CLASS-102': 12, 'CLASS-201': 12, 'COMPUTER-TEST': 12, 'SELF-STUDY': 7 } },
  { code: 'PC', name: 'Desktop computer', category: 'computer', icon: 'computer', unit: 'computers', individual: true, placements: { 'COMPUTER-TEST': 24, 'ADMIN': 2, 'RECEPTION': 1, 'STAFF': 1 } },
  { code: 'PROJECTOR', name: 'Projector', category: 'display', icon: 'projector', unit: 'projectors', individual: true, placements: { 'CLASS-101': 1, 'CLASS-102': 1, 'CLASS-201': 1, 'STORAGE': 1 } },
  { code: 'BOARD', name: 'Whiteboard', category: 'other', icon: 'classroom', unit: 'boards', individual: true, placements: { 'CLASS-101': 1, 'CLASS-102': 1, 'CLASS-201': 1, 'COMPUTER-TEST': 1, 'STAFF': 1 } },
  { code: 'AC', name: 'Air conditioner', category: 'other', icon: 'fan', unit: 'units', individual: true, placements: { 'CLASS-101': 2, 'CLASS-102': 2, 'CLASS-201': 2, 'COMPUTER-TEST': 2, 'SELF-STUDY': 1, 'COUNSELLING': 1 } },
  { code: 'REFERENCE', name: 'Library reference books', category: 'other', icon: 'library', unit: 'books', individual: false, placements: { 'SELF-STUDY': 240 } },
  { code: 'BOOK', name: 'Circulating study guides', category: 'other', icon: 'library', unit: 'books', individual: true, placements: { 'SELF-STUDY': 10 } },
  { code: 'CCTV', name: 'CCTV camera', category: 'safety', icon: 'security', unit: 'cameras', individual: true, placements: { 'RECEPTION': 2, 'GROUND': 2, 'FIRST': 2, 'COMPUTER-TEST': 1, 'SELF-STUDY': 1 } },
  { code: 'EXT', name: 'Fire extinguisher', category: 'safety', icon: 'fire', unit: 'extinguishers', individual: true, placements: { 'GROUND': 2, 'FIRST': 2, 'COMPUTER-TEST': 1, 'STORAGE': 1 } },
  { code: 'PRINTER', name: 'Printer', category: 'computer', icon: 'printer', unit: 'printers', individual: true, placements: { 'ADMIN': 1, 'RECEPTION': 1 } },
] as const;
const titles = ['JEE Physics practice', 'JEE Mathematics problems', 'Organic Chemistry review', 'NEET Botany revision', 'NEET Zoology diagrams', 'JEE Advanced mechanics', 'Electrostatics workbook', 'Coordinate geometry', 'Inorganic Chemistry review', 'NEET mock papers'];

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
  const opsMember = staffByName('Rohan Mehta');
  const counsellorMember = staffByName('Kavita Shah');
  const director = staffByName('Vikram Deshmukh');
  const teacherMember = staffByName('Rahul Joshi');
  assert.ok(counsellorMember.userId && director.userId && teacherMember.userId);
  const readUserId = async (actor: DemoApi): Promise<string> => (await actor.json<{user: {id: string}}>('/api/v1/auth/me/')).user.id;
  const studentUserId = await readUserId(student), parentUserId = await readUserId(parent);
  const limitations: string[] = [];
  // Reuse completed groups if a later domain refuses a command. This checkpoint
  // never changes an institution or claims an unconfirmed command was accepted.
  const stateDir = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-coaching');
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
            asset_tag: item.individual ? `AAR-${item.code}-${idSuffix}` : null,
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
    const catalogue = await owner.json<{holdings: Holding[]}>(`${setup}/`);
    assert.ok(catalogue.holdings.some(item => item.id === holdings.get('PROJECTOR')?.[0]?.id), 'Canonical inventory must contain exact projector');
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
    let learnerLoan = await issue(asset('BOOK'), learner.personId, 72, 'Practice workbook for this week');
    const studyLoan = await issue(asset('BOOK', 1), secondLearner.personId, 48, 'Study guide before mock test');
    const teacherLoan = await issue(asset('PROJECTOR', 3), teacherMember.personId, 24, 'Portable projector for revision clinic');
    let returnedLoan = await issue(asset('BOOK', 2), learner.personId, 36, 'Organic chemistry revision guide');
    returnedLoan = await ops.json<Loan>(`${resources}/loans/${returnedLoan.id}/returns`, 'POST', {
      ...command(returnedLoan.revision), observed_at: new Date().toISOString(),
      parts: returnedLoan.parts.map(part => ({ part_id: part.id, quantity: part.outstanding_quantity, condition: 'usable' })),
    });
    assert.equal(returnedLoan.state, 'returned');
    learnerLoan = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}`);
    assert.equal(learnerLoan.outstanding_count, 1);
    learnerLoan = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}/questions`, 'POST', { ...command(learnerLoan.revision),
      kind: 'question', note: 'May I keep this Physics workbook until the weekend revision session?' });
    assert.ok((await ops.json<Workspace>('/api/v1/workspace/')).work.items.some(item => item.href.includes(learnerLoan.id) && item.direction === 'needs_me'), 'Custodian should have the borrower question in Work');
    console.log('Operations: 4 borrowing records, 1 returned, pending student question');
    return [learnerLoan.id, studyLoan.id, teacherLoan.id, returnedLoan.id];
  });

  const repairRecords = await stage('repairs', async () => {
    const settings = await owner.json<{revision: number}>(`${repairs}/settings`);
    await owner.json(`${repairs}/settings`, 'POST', { ...command(settings.revision), handler_person_id: opsMember.personId,
      offline_worker_person_id: staffByName('Mahesh Jadhav').personId, verifier_mode: 'reporter', emergency_contact: 'Aaroh reception duty desk',
      urgent_acceptance_reminder_minutes: 15, urgent_acceptance_escalation_minutes: 60 });
    async function report(actor: DemoApi, problem: string, location: {space_id?: string; holding_id?: string}, urgent = false) {
      return actor.json<Repair>(`${repairs}/repairs`, 'POST', { ...command(), problem, ...location, urgent });
    }
    function repairAction(actor: DemoApi, repair: Repair, action: string, details: Record<string, unknown> = {}) {
      return actor.json<Repair>(`${repairs}/repairs/${repair.id}/actions`, 'POST', { ...command(repair.revision), action, ...details });
    }
    const pendingRepair = await report(teacher, 'Whiteboard marker tray loose in Classroom 101', {holding_id: asset('BOARD').id});
    let waitingRepair = await report(teacher, 'Classroom 102 projector flickers after 20 minutes', {holding_id: asset('PROJECTOR', 1).id});
    waitingRepair = await repairAction(ops, waitingRepair, 'accept');
    waitingRepair = await repairAction(ops, waitingRepair, 'update', { status: 'waiting', wait_reason: 'parts', note: 'Replacement HDMI cable ordered; delivery expected tomorrow.' });
    let progressRepair = await report(reception, 'Ceiling light near reception flickering', {space_id: place('RECEPTION')});
    progressRepair = await repairAction(ops, progressRepair, 'accept');
    progressRepair = await repairAction(ops, progressRepair, 'update', {status: 'in_progress', note: 'Facilities assistant is checking the light fitting.'});
    let reviewRepair = await report(student, 'Air conditioner in Classroom 201 is not cooling', {holding_id: asset('AC', 4).id});
    reviewRepair = await repairAction(ops, reviewRepair, 'accept');
    reviewRepair = await repairAction(ops, reviewRepair, 'complete', {note: 'Filters cleaned; please confirm the room is now cooling.'});
    let closedRepair = await report(reception, 'Loose handle on staff-room door', {space_id: place('STAFF')});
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
      { title: 'December mock test window', category_label: 'Mock tests', starts_on: localDate(3), ends_on: localDate(5), description: 'Bring your own writing stationery and arrive 15 minutes early.' },
      { title: 'Parent progress meetings', category_label: 'Parent meetings', starts_on: localDate(7), ends_on: localDate(7), description: 'Individual progress appointments at the admissions and counselling room.' },
      { title: 'Campus study break', category_label: 'Holiday', starts_on: localDate(9), ends_on: localDate(9), description: 'No planned group activities; check the published timetable for your batch.' },
      { title: 'January revision clinic', category_label: 'Academic milestone', starts_on: localDate(15), ends_on: localDate(15), description: 'Bring marked mock papers and questions for the faculty-led clinic.' },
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
      { title: 'JEE problem solving clinic', event_type: 'workshop', room: 'CLASS-101', day: 2, time: '10:00', end: '11:30', batchIds: [ctx.batches[0]!.id] },
      { title: 'Mock test strategy and stress management', event_type: 'workshop', room: 'CLASS-102', day: 8, time: '13:30', end: '14:30', batchIds: [ctx.batches[1]!.id] },
    ]) {
      const starts_at = at(event.day, event.time), ends_at = at(event.day, event.end);
      const draft = await owner.json<Revision>(eventRoot, 'POST', {
        school_id: ctx.schoolId, idempotency_key: randomUUID(), event_type: event.event_type,
        title: event.title, description: 'Aaroh faculty-led academic enrichment session with practical tips and questions.',
        space_id: place(event.room), reviewed_time_zone: tz, starts_at, ends_at,
        audience: {mode: 'class_sections', class_section_ids: event.batchIds, student_ids: []},
        participation_requirement: 'optional', requires_rsvp: true, requires_guardian_consent: false, payment_required: false,
        sessions: [{title: event.title, session_type: 'activity', use_event_space: true, reviewed_time_zone: tz,
          starts_at, ends_at, attendance_mode: 'check_in', participant_student_ids: []}],
        checklist: [{label: 'Set out practice material', required: false}],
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
    const upcomingVisit = await arrange('Nisha and family', 'Admissions consultation — NEET Foundation', 2, at(1,'13:00'), at(1,'13:30'));
    const secondVisit = await arrange('Saurabh Kale', 'Parent progress meeting', 1, at(2,'12:00'), at(2,'12:30'));
    let completedVisit = await arrange('Kedar Books representative', 'Practice materials delivery', 1, after(-3), after(-1));
    completedVisit = await reception.json<Visit>(`${visits}${completedVisit.visit.id}/movements/`, 'POST', {
      ...command(completedVisit.visit.revision), direction: 'in', observed_count: 1, occurred_at: after(-2.75) });
    completedVisit = await reception.json<Visit>(`${visits}${completedVisit.visit.id}/movements/`, 'POST', {
      ...command(completedVisit.visit.revision), direction: 'out', observed_count: 1, occurred_at: after(-2.5) });
    assert.equal(completedVisit.visit.last_movement?.direction, 'out');
    console.log('Operations: planned visits and completed movement evidence');
    return [upcomingVisit.visit.id, secondVisit.visit.id, completedVisit.visit.id];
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
    const learnerNotice = await publishNotice('Bring your mock-test materials', 'Review your Physics notes and bring a blue/black pen, pencils and your centre ID. Please acknowledge.', [{kind: 'school_learners'}]);
    const priorNotice = await publishNotice('Welcome to the revision cycle', 'Weekly practice sessions and the library guide are now available.', [{kind: 'class_learners', class_section_id: ctx.batches[0]!.id}]);
    const familyNotice = await publishNotice('Progress meeting booking', 'Aaroh is opening parent progress consultations. Please acknowledge that you have read this update.', [{kind: 'school_guardians'}]);
    const staffNotice = await publishNotice('Faculty planning and resource safety', 'Update the teaching register after each session and report equipment issues through Facilities.', [{kind: 'school_staff'}]);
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
    await conversation(owner, parent, parentUserId, 'Mock test preparation', ['Aarav has shown good progress in Physics. Please encourage regular short practice before the upcoming mock test.', 'Thank you. We will use the study guide and review the practice questions this weekend.']);
    await conversation(owner, student, studentUserId, 'Study plan', ['Your revised practice plan is available. Bring your questions to the next revision clinic.', 'Thank you, I will bring the worksheets and note the questions I found difficult.']);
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
      { student_id: learner.studentId, details: 'The learner requested help organising a revision routine before mock examinations. No immediate safety concern. This fictional case is for a scheduled wellbeing check-in.' },
      { student_id: secondLearner.studentId, details: 'A fictional learner has mentioned fatigue during the evening study period. Offer a private check-in and discuss time management and suitable rest breaks.' },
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
    await owner.json(`${governance}/profile/`, 'PATCH', { expected_revision: oldProfile.profile.revision, institution_kind: 'coaching',
      country_code: 'IN', state_code: 'MH', district: 'Nagpur', management_kind: 'private_unaided', delivery_mode: 'in_person',
      education_levels: ['upper_secondary'], regulator_codes: [], capability_packs: [], recognition_reference: '', affiliation_reference: '',
      residential: false, transport_provided: false, minors_enrolled: true, staff_count_band: '10_49', reviewed_on: null,
      review_note: 'Fictional demo profile. No real regulatory recognition or affiliation is claimed.' });
    const governanceView = await owner.json<{families:{code:string;title:string;applicable:boolean}[];metrics:{applicable:number};authority:{sources:unknown[]}}>(`${governance}/workspace/`);
    if (governanceView.authority.sources.length === 0) {
      await owner.json(`${governance}/authority/draft/`, 'POST', { legal_operator_name: 'Aaroh Learning Centre',
        lead_officeholder_name: director.name, lead_is_current_user: true, authority_basis_title: 'Fictional owner-led coaching centre declaration',
        authority_reference: 'Demo-only internal organisation declaration' });
    }
    const policies: string[] = [];
    if (governanceView.metrics.applicable === 0) {
      limitations.push('The current governance catalogue contains no applicable coaching-specific policy templates; the coaching profile is configured, and no school or university policy is misrepresented as applicable.');
    } else {
      const drafts = governanceView.families.filter(family => family.applicable && ['attendance_register','communications_acceptable_use'].includes(family.code));
      for (const family of drafts) {
        const draft = await owner.json<Revision>(`${governance}/policies/${family.code}/draft/`, 'POST', {
          title: family.title, summary: 'Aaroh operational procedure', body_markdown: family.code === 'attendance_register' ?
            'Record participation against the published batch and session, review exceptions, and keep the correction reason.' :
            'Use the centre’s official communications, respect personal privacy and report concerns using the protected route.',
          audience_roles: ['admin','staff'], requires_acknowledgement: true, effective_on: localDate(0), review_due_on: localDate(180), source_note: 'Fictional demo procedure' });
        const submitted = await owner.json<Revision>(`${governance}/policy-versions/${draft.id}/submit/`, 'POST', {expected_revision: draft.revision});
        await admin.json(`${governance}/policy-versions/${draft.id}/review/`, 'POST', {expected_revision: submitted.revision,
          decision: 'publish', note: 'Reviewed this fictional centre procedure for clarity and staff responsibilities.' });
        policies.push(draft.id);
      }
    }
    return { policies, limitations };
  });
  limitations.push(...governanceResult.limitations);
  return { inventory: inventoryResult.inventoryCounts, holdings: [...holdings.values()].flat().length,
    loans: loanIds, repairs: repairRecords, calendar: calendarIds, events, visits: visitIds,
    notices: noticeIds, conversations: chat.ids, care: concernIds, policies: governanceResult.policies, limitations };
}
