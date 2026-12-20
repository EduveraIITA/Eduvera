import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { academicYear, campusRole, institutionName, requireCampus, requirePlace, type CampusKey, type DemoApi, type DemoRole, type InstituteCampus, type InstituteContext } from './shared.js';
import type { resourceIconCodes } from '../../src/institution-setup/resource-type.contracts.js';

const zone = 'Asia/Kolkata';
export const command = (revision = 0) => ({ command_id: randomUUID(), expected_revision: revision });
export const after = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
export function localDate(days = 0) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}
const at = (days: number, time: string) => new Date(`${localDate(days)}T${time}:00+05:30`).toISOString();
export function stableKey(value: string) {
  const h = createHash('sha256').update(`miet-demo:${value}`).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
}
export function roleMember(campus: InstituteCampus, role: DemoRole) {
  const member = campus.staff.find(person => person.role === role);
  assert.ok(member?.userId, `${campus.key} is missing the ${role} staff endpoint`);
  return member;
}
export function demoStudent(ctx: InstituteContext, campus: InstituteCampus) {
  const id = ctx.actorUserIds[campusRole(campus.key, 'student')];
  const learner = campus.intakes.flatMap(intake => intake.learners).find(person => person.userId === id);
  assert.ok(learner, `${campus.key} must contain the exact signed-in learner`);
  return learner;
}

/** Checkpoints never silently retry a partly completed workflow. Exact retained
 * imports are themselves repeat-safe; a partially completed multi-step workflow
 * requires reconciliation against its existing records in the disposable store. */
export async function createStages(ctx: InstituteContext, prefix: string) {
  const stateDir = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-institute');
  const path = resolve(stateDir, `${prefix}-${ctx.schoolId}.json`);
  type Checkpoint = { state: 'started' } | { state: 'completed'; value: unknown };
  const checkpoints: Record<string, Checkpoint> = await readFile(path, 'utf8').then(JSON.parse).catch(error => {
    if (error?.code !== 'ENOENT') throw error;
    return {};
  });
  async function persist() {
    const temporary = `${path}.tmp`;
    await writeFile(temporary, JSON.stringify(checkpoints, null, 2) + '\n', { mode: 0o600 });
    await rename(temporary, path);
  }
  return async function stage<T>(name: string, run: () => Promise<T>): Promise<T> {
    const current = checkpoints[name];
    if (current?.state === 'completed') return current.value as T;
    if (current?.state === 'started') throw new Error(`Reconcile the interrupted ${prefix}/${name} stage before retrying.`);
    checkpoints[name] = { state: 'started' }; await persist();
    console.log(`${prefix}: ${name} started`);
    const value = await run();
    checkpoints[name] = { state: 'completed', value }; await persist();
    console.log(`${prefix}: ${name} accepted`);
    return value;
  };
}
interface Revision { id: string; revision: number }
interface Holding { id: string; quantity: number; space_id: string; campus_id: string; resource_type_id: string; name: string; asset_tag: string | null; state: string }
interface Loan extends Revision { state: string; outstanding_count: number; parts: { id: string; outstanding_quantity: number }[] }
interface Repair extends Revision { state: string }
interface Visit { visit: Revision & { last_movement: { direction: string; observed_count: number } | null } }
interface Notice extends Revision { recipient_count: number; status: string }
interface Care extends Revision { status: string; owner_user_id?: string }
interface Stay extends Revision { state: string; actual_move_in_at: string | null; pending_access_loan?: { loan_id: string }; access_loans?: { loan_id: string }[] }
interface Workspace { work: { items: { href: string; direction: string }[] } }
interface InventoryType {
  code: string; name: string; category: 'computer' | 'display' | 'tablet' | 'lab_equipment' | 'furniture' | 'vehicle' | 'network' | 'safety' | 'other';
  icon: typeof resourceIconCodes[number]; unit: string; individual: boolean;
  placements: Record<string, number>;
}
const lectureRooms = Array.from({ length: 12 }, (_, index) => `LECT-${String(index + 1).padStart(2, '0')}`);
const hostelRooms = Array.from({ length: 12 }, (_, index) => `HOSTEL-${String(index + 1).padStart(2, '0')}`);
const labRooms = ['CS-LAB', 'ECE-LAB', 'MECH-LAB', 'ELECTRICAL-LAB', 'MAKER-LAB', 'COMPUTING-LAB'];
const spread = (places: string[], count: number) => Object.fromEntries(places.map(place => [place, count]));
const inventory: InventoryType[] = [
  { code: 'CHAIR', name: 'Lecture and laboratory seating', category: 'furniture', icon: 'seating', unit: 'seats', individual: false, placements: { ...spread(lectureRooms, 40), ...spread(labRooms, 32), LIBRARY: 40, 'READING-ROOM': 30, SEMINAR: 36, AUDITORIUM: 240 } },
  { code: 'DESK', name: 'Student writing desks', category: 'furniture', icon: 'furniture', unit: 'desks', individual: false, placements: { ...spread(lectureRooms, 20), 'READING-ROOM': 15, SEMINAR: 18 } },
  { code: 'WORKSTATION', name: 'Engineering desktop workstation', category: 'computer', icon: 'computer', unit: 'computers', individual: true, placements: { 'CS-LAB': 16, 'COMPUTING-LAB': 16, 'ECE-LAB': 4, 'MAKER-LAB': 4, LIBRARY: 4, ADMIN: 3 } },
  { code: 'PROJECTOR', name: 'Lecture projector', category: 'display', icon: 'projector', unit: 'projectors', individual: true, placements: { ...spread(lectureRooms, 1), SEMINAR: 1, AUDITORIUM: 1 } },
  { code: 'BOARD', name: 'Teaching whiteboard', category: 'other', icon: 'classroom', unit: 'boards', individual: false, placements: { ...spread(lectureRooms, 1), ...spread(labRooms, 1) } },
  { code: 'OSC', name: 'Digital storage oscilloscope', category: 'lab_equipment', icon: 'lab', unit: 'oscilloscopes', individual: true, placements: { 'ECE-LAB': 4, 'ELECTRICAL-LAB': 2 } },
  { code: 'SIGNAL', name: 'Function generator', category: 'lab_equipment', icon: 'lab', unit: 'generators', individual: true, placements: { 'ECE-LAB': 3, 'ELECTRICAL-LAB': 2 } },
  { code: 'METER', name: 'Digital multimeter', category: 'lab_equipment', icon: 'lab', unit: 'meters', individual: true, placements: { 'ECE-LAB': 4, 'ELECTRICAL-LAB': 4, 'MAKER-LAB': 2 } },
  { code: 'ROBOT', name: 'Microcontroller robotics kit', category: 'lab_equipment', icon: 'lab', unit: 'kits', individual: true, placements: { 'MAKER-LAB': 6, 'ECE-LAB': 4 } },
  { code: 'LATHE', name: 'Training lathe', category: 'lab_equipment', icon: 'tools', unit: 'machines', individual: true, placements: { 'MECH-LAB': 2 } },
  { code: 'MILL', name: 'Bench milling machine', category: 'lab_equipment', icon: 'tools', unit: 'machines', individual: true, placements: { 'MECH-LAB': 1 } },
  { code: 'PRINTER3D', name: 'FDM prototyping printer', category: 'lab_equipment', icon: 'printer', unit: 'printers', individual: true, placements: { 'MAKER-LAB': 2 } },
  { code: 'TOOLS', name: 'Workshop hand tools and PPE sets', category: 'lab_equipment', icon: 'tools', unit: 'sets', individual: false, placements: { 'MECH-LAB': 12, 'MAKER-LAB': 12 } },
  { code: 'BENCH', name: 'Engineering laboratory bench', category: 'furniture', icon: 'furniture', unit: 'benches', individual: false, placements: { ...spread(labRooms, 8) } },
  { code: 'SWITCH', name: 'Managed network switch', category: 'network', icon: 'network', unit: 'switches', individual: true, placements: { 'CS-LAB': 2, 'COMPUTING-LAB': 2, ADMIN: 1 } },
  { code: 'UPS', name: 'Uninterruptible power supply', category: 'other', icon: 'power', unit: 'units', individual: true, placements: { 'CS-LAB': 2, 'COMPUTING-LAB': 2, 'ECE-LAB': 1 } },
  { code: 'REFERENCE', name: 'Engineering reference collection', category: 'other', icon: 'library', unit: 'volumes', individual: false, placements: { LIBRARY: 1600 } },
  { code: 'BOOK', name: 'Circulating technical textbook', category: 'other', icon: 'library', unit: 'books', individual: true, placements: { LIBRARY: 12 } },
  { code: 'CCTV', name: 'Security camera', category: 'safety', icon: 'security', unit: 'cameras', individual: true, placements: { RECEPTION: 1, 'MAIN-GATE': 2, 'A-G': 2, 'LAB-G': 2, 'HOSTEL-G': 1 } },
  { code: 'EXT', name: 'Fire extinguisher', category: 'safety', icon: 'fire', unit: 'extinguishers', individual: true, placements: { 'A-G': 2, 'A-1': 1, 'A-2': 1, 'MECH-LAB': 1, 'ECE-LAB': 1, 'HOSTEL-G': 1, DINING: 1 } },
  { code: 'FIRSTAID', name: 'First aid kit', category: 'safety', icon: 'medical', unit: 'kits', individual: true, placements: { INFIRMARY: 2, 'MECH-LAB': 1, 'SPORTS-FIELD': 1, 'HOSTEL-OFFICE': 1 } },
  { code: 'PRINTER', name: 'Office printer', category: 'computer', icon: 'printer', unit: 'printers', individual: true, placements: { ADMIN: 2, RECEPTION: 1, LIBRARY: 1 } },
  { code: 'BED', name: 'Hostel single bed and mattress', category: 'furniture', icon: 'beds', unit: 'beds', individual: false, placements: spread(hostelRooms, 4) },
  { code: 'LOCKER', name: 'Hostel storage locker', category: 'furniture', icon: 'furniture', unit: 'lockers', individual: false, placements: spread(hostelRooms, 4) },
  { code: 'KEY', name: 'Temporary residence access key', category: 'other', icon: 'access', unit: 'keys', individual: true, placements: { 'HOSTEL-OFFICE': 8 } },
  { code: 'WATER', name: 'Filtered drinking water station', category: 'other', icon: 'water', unit: 'stations', individual: true, placements: { 'A-G': 1, 'LAB-G': 1, DINING: 2, 'HOSTEL-G': 1 } },
  { code: 'DINING-TABLE', name: 'Mess dining tables', category: 'furniture', icon: 'dining', unit: 'tables', individual: false, placements: { DINING: 24 } },
  { code: 'DINING-CHAIR', name: 'Mess seating', category: 'furniture', icon: 'seating', unit: 'seats', individual: false, placements: { DINING: 144 } },
  { code: 'SPORTS', name: 'Sports training equipment', category: 'other', icon: 'sport', unit: 'sets', individual: false, placements: { 'SPORTS-FIELD': 12, COURT: 8 } },
];
const titles = ['Engineering Mathematics', 'Introduction to Algorithms', 'Signals and Systems', 'Engineering Thermodynamics', 'Digital Design', 'Computer Networks', 'Machine Design', 'Electric Circuits', 'Data Structures and Algorithms', 'Control Systems', 'Manufacturing Processes', 'Engineering Mechanics'];

async function seedInventory(ctx: InstituteContext) {
  const owner = ctx.actors.owner, base = `/api/v1/schools/${ctx.schoolId}/institution-setup`;
  const workspace = await owner.json<{ resource_types: Array<Revision & { code: string; icon_code?: string }>; holdings: Holding[] }>(`${base}/`);
  const temperature: InventoryType[] = [
    { code: 'AC', name: 'Laboratory air conditioner', category: 'other', icon: 'fan', unit: 'units', individual: true, placements: { 'CS-LAB': 2, 'COMPUTING-LAB': 2, 'ECE-LAB': 1, LIBRARY: 1 } },
    { code: 'HEATER', name: 'Room panel heater', category: 'other', icon: 'power', unit: 'units', individual: true, placements: { ...spread(hostelRooms, 1), LIBRARY: 1, 'READING-ROOM': 1 } },
  ];
  const allTypes = [...inventory, ...temperature];
  const types = new Map(workspace.resource_types.map(type => [type.code, type]));
  for (const type of allTypes) {
    const saved = types.get(type.code) ?? await owner.json<Revision & { code: string }>(`${base}/resource-types/`, 'POST', {
      code: type.code, name: type.name, category: type.category, icon_code: type.icon,
      tracking_mode: type.individual ? 'individual' : 'pooled', unit_label: type.unit,
    });
    assert.equal(saved.code, type.code);
    types.set(type.code, saved);
  }
  type Row = { name: string; resource_type_code: string; place_code: string; quantity: number; asset_tag: string | null };
  const results = [];
  for (const campus of ctx.campuses) {
    const chosen = [...inventory, campus.key === 'JK' ? temperature[1]! : temperature[0]!];
    const rows: Row[] = [];
    for (const type of chosen) {
      let serial = 0;
      for (const [location, quantity] of Object.entries(type.placements)) {
        requirePlace(campus, location);
        for (let copy = 0; copy < (type.individual ? quantity : 1); copy++) {
          serial++;
          const suffix = String(serial).padStart(3, '0');
          const name = type.code === 'BOOK' ? titles[serial - 1]! : type.individual ? `${type.name} ${suffix}` : type.name;
          rows.push({ name, resource_type_code: type.code, place_code: location,
            quantity: type.individual ? 1 : quantity, asset_tag: type.individual ? `MIET-${campus.key}-${type.code}-${suffix}` : null });
        }
      }
    }
    const holdings: (Row & {id: string; space_id: string; resource_type_id: string})[] = [];
    // The normal bounded CSV import retains an exact accepted receipt for each
    // chunk and atomically validates every placement and tracking mode.
    for (let offset = 0; offset < rows.length; offset += 50) {
      const chunk = rows.slice(offset, offset + 50);
      const body = { kind:'equipment', campus_id: campus.id,
        command_id: stableKey(`${ctx.schoolId}:inventory:${campus.key}:${offset}`), rows: chunk };
      const result = await owner.json<{ rows: typeof holdings }>(`${base}/imports/`, 'POST', body);
      assert.equal(result.rows.length, chunk.length);
      for (const [index, row] of result.rows.entries()) {
        assert.equal(row.space_id, requirePlace(campus, chunk[index]!.place_code));
        assert.equal(row.resource_type_id, types.get(chunk[index]!.resource_type_code)?.id);
      }
      holdings.push(...result.rows);
    }
    results.push({ campus: campus.key, records: holdings.length,
      units: holdings.reduce((sum, row) => sum + row.quantity, 0), holdings });
  }
  const current = await owner.json<{ holdings: Holding[] }>(`${base}/`);
  for (const result of results) for (const row of result.holdings) assert.ok(current.holdings.some(holding => holding.id === row.id && holding.space_id === row.space_id));
  return { typeCount: allTypes.length, campuses: results };
}

export async function seedOperations(ctx: InstituteContext) {
  const { owner, reception, ops, counsellor, admin, warden } = ctx.actors;
  const main = requireCampus(ctx, 'TN'), base = `/api/v1/schools/${ctx.schoolId}`;
  const resources = `${base}/resources`, repairs = `${base}/facilities`, governance = `${base}/governance`;
  const stage = await createStages(ctx, 'operations');
  const inventoryResult = await stage('inventory', () => seedInventory(ctx));
  function asset(key: CampusKey, code: string, copy = 0) {
    const value = inventoryResult.campuses.find(campus => campus.campus === key)?.holdings.filter(row => row.resource_type_code === code)[copy];
    assert.ok(value, `Missing exact inventory ${key}/${code}/${copy}`);
    return value;
  }
  const mainOps = roleMember(main, 'ops'), primaryOwner = roleMember(main, 'owner');
  const loanRecords = [];
  const repairRecords = [];
  const visitRecords = [];
  const diningRecords = [];
  const accommodationRecords = [];
  const scopeChecks: Array<{ campus: CampusKey; check: string; passed: boolean }> = [];
  await stage('repair-intake', async () => {
    const settings = await owner.json<{revision:number}>(`${repairs}/settings`);
    const offline = main.staff.find(person => /maintenance|caretaker|technician/i.test(person.designation) && !person.userId);
    return owner.json(`${repairs}/settings`, 'POST', { ...command(settings.revision), handler_person_id: mainOps.personId,
      ...(offline ? { offline_worker_person_id: offline.personId } : {}), verifier_mode: 'reporter',
      emergency_contact: 'Meridian campus security and facilities duty desk', urgent_acceptance_reminder_minutes: 15, urgent_acceptance_escalation_minutes: 60 });
  });
  const roomType = await stage('hostel-room-type', () => owner.json<Revision>(`${repairs}/accommodation/room-types`, 'POST', {
    ...command(), name: 'Four-bed shared student room', default_capacity: 4, allocation_mode: 'shared',
  }));
  for (const campus of ctx.campuses) {
    const key = campus.key, operator = ctx.actors[campusRole(key,'ops')];
    const student = ctx.actors[campusRole(key,'student')], teacher = ctx.actors[campusRole(key,'teacher')];
    const localOps = roleMember(campus, campusRole(key,'ops')), instructor = roleMember(campus, campusRole(key,'teacher'));
    const localAdmin = roleMember(campus, campusRole(key,'admin'));
    const learner = demoStudent(ctx, campus), other = campus.intakes.flatMap(item => item.learners).find(person => person.personId !== learner.personId)!;
    assert.ok(other);
    loanRecords.push(await stage(`${key}-loans`, async () => {
      const issue = (holdingId: string, personId: string, dueHours: number, purpose: string) => operator.json<Loan>(`${resources}/loans`, 'POST', {
        ...command(), holding_id: holdingId, borrower_person_id: personId, due_at: after(dueHours),
        expected_item_timezone: zone, custody_confirmed: true, custody_purpose: purpose, components: [],
      });
      let learnerLoan = await issue(asset(key,'BOOK').id, learner.personId, 120, 'Independent study for the next engineering tutorial');
      const sharedLoan = await issue(asset(key,'BOOK',1).id, other.personId, 48, 'Technical reference reading');
      const labLoan = await issue(asset(key,'ROBOT').id, instructor.personId, 24, 'Faculty-supervised prototyping workshop');
      let returned = await issue(asset(key,'BOOK',2).id, learner.personId, 72, 'Revision reading');
      returned = await operator.json<Loan>(`${resources}/loans/${returned.id}/returns`, 'POST', {
        ...command(returned.revision), observed_at: new Date().toISOString(), parts: returned.parts.map(part => ({ part_id: part.id, quantity: part.outstanding_quantity, condition: 'usable' })),
      });
      assert.equal(returned.state, 'returned');
      const own = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}`);
      assert.equal(own.outstanding_count, 1);
      learnerLoan = await student.json<Loan>(`${resources}/loans/${learnerLoan.id}/questions`, 'POST', {
        ...command(own.revision), kind: 'question', note: 'May I retain the book until my next tutorial to finish the reading assignment?',
      });
      assert.equal((await student.request(`${resources}/loans/${sharedLoan.id}`)).status, 403);
      assert.ok((await operator.json<Workspace>('/api/v1/workspace')).work.items.some(item => item.href.includes(learnerLoan.id) && item.direction === 'needs_me'));
      return { campus: key, loanIds: [learnerLoan.id, sharedLoan.id, labLoan.id, returned.id], returned: returned.id, privateScopeVerified: true };
    }));
    repairRecords.push(await stage(`${key}-repairs`, async () => {
      const action = (actor: DemoApi, repair: Repair, name: string, details: Record<string,unknown> = {}) => actor.json<Repair>(`${repairs}/repairs/${repair.id}/actions`, 'POST', {
        ...command(repair.revision), action: name, ...details,
      });
      async function report(actor: DemoApi, problem: string, where: { space_id?: string; holding_id?: string; asset_impact?: 'not_working'|'degraded' }, urgent = false) {
        let item = await actor.json<Repair>(`${repairs}/repairs`, 'POST', { ...command(), problem, ...where, urgent });
        // The current intake rule is institution-wide. Hand off to an exact site
        // operator through the current coordinator, preserving the audit chain.
        if (key !== 'TN') {
          item = await action(ops, item, 'assign', { handler_person_id: localOps.personId, note:'Assigned to the facilities lead at the affected campus.' });
          item = await action(ops, item, 'assign', { coordinator_person_id: localOps.personId, note:'The site facilities lead coordinates this report.' });
          item = await operator.json<Repair>(`${repairs}/repairs/${item.id}`);
        }
        return item;
      }
      const urgent = await report(teacher, 'Loose safety guard on mechanical workshop training lathe; isolate before use', { holding_id: asset(key,'LATHE').id, asset_impact: 'not_working' }, true);
      let waiting = await report(teacher, 'Oscilloscope probe intermittently loses signal during laboratory measurements', { holding_id: asset(key,'OSC').id, asset_impact: 'degraded' });
      waiting = await action(operator, waiting, 'accept');
      waiting = await action(operator, waiting, 'update', { status:'waiting', wait_reason:'parts', note:'Replacement insulated probe requested from the equipment supplier.', expected_finish_at: after(48), expected_work_timezone: zone });
      let progress = await report(teacher, 'Loose network socket near the computing lab entrance', { space_id: requirePlace(campus,'COMPUTING-LAB') });
      progress = await action(operator, progress, 'accept');
      progress = await action(operator, progress, 'update', {status:'in_progress',note:'Network team is testing the local patch panel.'});
      let review = await report(student, key === 'JK' ? 'Hostel room heater does not maintain a steady temperature' : 'Lab projector image goes blank during presentations', { holding_id: key === 'JK' ? asset(key,'HEATER').id : asset(key,'PROJECTOR').id, asset_impact:'degraded' });
      review = await action(operator, review, 'accept');
      review = await action(operator, review, 'complete', {note:'The component was cleaned and tested; awaiting the original reporter’s check.'});
      let closed = await report(teacher, 'Library printer paper feed jam', {holding_id: asset(key,'PRINTER',3).id});
      closed = await action(operator, closed, 'accept');
      closed = await action(operator, closed, 'complete', {note:'Paper feed rollers cleaned and test pages completed.'});
      closed = await action(teacher, closed, 'verify', {note:'Checked that notes print and the feed runs correctly.'});
      assert.deepEqual([urgent.state,waiting.state,progress.state,review.state,closed.state], ['reported','waiting','in_progress','awaiting_verification','closed']);
      assert.ok((await student.json<Workspace>('/api/v1/workspace')).work.items.some(item => item.href.includes(review.id) && item.direction === 'needs_me'));
      assert.ok((await operator.json<Workspace>('/api/v1/workspace')).work.items.some(item => item.href.includes(urgent.id)));
      return { campus: key, records: [urgent,waiting,progress,review,closed].map(({id,state}) => ({id,state})), learnerVerification: review.id, handler: localOps.personId };
    }));
    visitRecords.push(await stage(`${key}-visits`, async () => {
      const path = `/api/v1/gate/schools/${ctx.schoolId}/visit-arrangements/`;
      const gate = key === 'TN' ? reception : owner;
      const host = key === 'TN' ? roleMember(main,'counsellor') : localAdmin;
      const response = await gate.json<{ people:{id:string;revision:number}[] }>(`${path}options/?q=${encodeURIComponent(host.name)}&contact_person_id=${host.personId}`);
      const contact = response.people.find(person => person.id === host.personId);
      assert.ok(contact, 'Use a current named host from the person catalogue');
      const arrange = (guest_name: string, title: string, party_size: number, starts_at: string, ends_at: string) => gate.json<Visit>(path, 'POST', {
        ...command(), guest_name, title, party_size, starts_at, ends_at, place_id: requirePlace(campus,'ADMIN'),
        contact_person_id: contact.id, contact_revision: contact.revision, destination_clock: { campus_id: campus.id, timezone: zone },
      });
      const visitor = await arrange('Prospective applicant and family', 'B.Tech admissions and facilities tour', 3, at(1,'11:30'), at(1,'12:30'));
      const industry = await arrange('Fictional industry panel', 'Engineering placements discussion', 2, at(3,'14:30'), at(3,'15:15'));
      let completed = await arrange('Fictional instrumentation supplier', 'Laboratory equipment delivery', 1, after(-5), after(-4));
      for (const [direction, time] of [['in',after(-4.9)],['out',after(-4.2)]] as const) completed = await gate.json<Visit>(`${path}${completed.visit.id}/movements/`, 'POST', {
        ...command(completed.visit.revision), direction, observed_count:1, occurred_at: time,
      });
      assert.equal(completed.visit.last_movement?.direction,'out');
      return {campus:key, upcoming:[visitor.visit.id,industry.visit.id], completed:completed.visit.id};
    }));
    diningRecords.push(await stage(`${key}-dining`, async () => {
      const path = `${base}/dining`, serving = requirePlace(campus,'DINING');
      const city = campus.name.split('·').at(-1)!.trim();
      const service = await owner.json<Revision>(`${path}/services`, 'POST', {
        ...command(), name: `${city} student mess and cafeteria`, coordinator_person_id: localOps.personId, space_id: serving,
      });
      const menus: Record<CampusKey,string[]> = {
        TN: ['Rice, sambar, poriyal and buttermilk','Lemon rice, chickpeas and curd','Vegetable biryani and raita','Chapati, vegetable kurma and fruit','Rice, rasam, dal and greens','Pongal, chutney and vegetable curry','Tomato rice, lentils and fruit'],
        JK: ['Rice, rajma and seasonal greens','Chapati, chana and curd','Rice, vegetable yakhni and fruit','Dal, rice and cabbage','Kashmiri-style vegetable pulao and curd','Chapati, mixed vegetables and lentils','Rice, dum aloo and seasonal greens'],
        UP: ['Chapati, dal, seasonal sabzi and curd','Vegetable tahri and raita','Rice, rajma and greens','Chapati, chole and salad','Khichdi, curd and fruit','Vegetable pulao, dal and salad','Chapati, aloo matar and cucumber'],
      };
      const plan = await operator.json<Revision>(`${path}/plans`, 'POST', {
        ...command(), service_id:service.id, service_expected_revision:service.revision, label:'Daily residential campus lunch', timezone:zone,
        starts_on:localDate(1), ends_on:null,
        days:menus[key].map((menu_text,index) => ({weekday:index+1,menu_text,starts_at:'12:00', ends_at:'14:15',end_day_offset:0,space_id:serving,operator_person_id:localOps.personId,start_fold:'reject',end_fold:'reject'})),
        note:'Reviewed weekly mess menu for residential students and campus staff.',
      });
      await operator.json(`${path}/plans/${plan.id}/publish`, 'POST', {...command(plan.revision),note:'Daily menu reviewed and published.'});
      const published = await operator.json<Revision & {state:string;series_id:string}>(`${path}/plans/${plan.id}`);
      assert.equal(published.state,'published');
      let session = await operator.json<Revision>(`${path}/sessions`, 'POST', {
        ...command(),service_id:service.id,service_expected_revision:service.revision,label:'Campus refreshments service',operator_person_id:localOps.personId,
        space_id:serving,starts_at:after(-1),ends_at:after(1.5),menu_text:key==='JK'?'Tea, bread and fruit':'Tea, snacks and fruit',expected_venue_timezone:zone,
      });
      const act = (action:string, details:Record<string,unknown>={}) => operator.json<Revision>(`${path}/sessions/${session.id}/actions`,'POST',{...command(session.revision),action,...details});
      session = await act('publish'); session = await act('open');
      session = await act('count',{count_total:key==='TN'?128:key==='JK'?104:117,observed_at:new Date().toISOString()});
      const issue = await operator.json<Revision>(`${path}/sessions/${session.id}/issues`,'POST',{
        ...command(session.revision),title:'Replenish drinking-water dispenser',note:'Refreshment counter needs a replacement sealed water container.',handler_person_id:localAdmin.personId,
      });
      const current = await operator.json<Revision & {state:string;count_total:number}>(`${path}/sessions/${session.id}`);
      assert.equal(current.state,'open'); assert.ok(current.count_total>0);
      return {campus:key,service:service.id,plan:published.id,series:published.series_id,session:session.id,count:current.count_total,issue:issue.id};
    }));
    accommodationRecords.push(await stage(`${key}-accommodation`, async () => {
      const path = `${repairs}/accommodation`;
      const steward = key==='TN'?warden:operator, stewardMember = key==='TN'?roleMember(main,'warden'):localOps;
      const rooms: Array<Revision & { places:Array<{id:string;label:string}> }> = [];
      for (const code of hostelRooms) {
        const room=await owner.json<typeof rooms[number]>(`${path}/rooms`,'POST',{
          ...command(),space_id:requirePlace(campus,code),room_type_id:roomType.id,sleeping_capacity:4,allocation_mode:'shared',generate_named_beds:true,
        });
        assert.equal(room.places.length,4); rooms.push(room);
      }
      const roster = [learner,...campus.intakes.flatMap(item=>item.learners).filter(person=>person.personId!==learner.personId).slice(0,29)];
      const stays: Array<{id:string;state:string;movedIn:boolean;roomId:string;personId:string}> = [];
      let linkedKey: string | null=null;
      for (const [index,person] of roster.entries()) {
        const room=rooms[Math.floor(index/4)]!, bed=room.places[index%4]!;
        const offered=index===0 || index===28;
        let stay=await steward.json<Stay>(`${path}/stays`,'POST',{
          ...command(),arrangement_basis:offered?'resident_offer':'coordinator_allocation',resident_person_id:person.personId,
          room_id:room.id,place_id:bed.id,coordinator_person_id:stewardMember.personId,recorder_person_id:stewardMember.personId,
          starts_at:index>=28?at(1,'10:00'):at(-12,'09:00'),ends_at:at(90,'11:00'),expected_room_timezone:zone,
          access_mode:index===0?'tracked_required':'existing_access',instructions:'Student residence check-in at the hostel office.',
        });
        const act=(actor:DemoApi,action:string,extra:Record<string,unknown>={})=>actor.json<Stay>(`${path}/stays/${stay.id}/actions`,'POST',{...command(stay.revision),action,...extra});
        if(index===0) { assert.equal(stay.state,'offered'); stay=await act(student,'accept'); }
        if(index<28){
          assert.equal(stay.state,'accepted');
          stay=await act(steward,'move_in',{observed_at:after(-24-index)});
          assert.ok(stay.actual_move_in_at);
        }
        if(index===0){
          const loan=await steward.json<Loan>(`${resources}/loans`,'POST',{
            ...command(),holding_id:asset(key,'KEY').id,borrower_person_id:person.personId,due_at:at(90,'11:00'),expected_item_timezone:zone,
            custody_confirmed:true,custody_purpose:'Temporary residence key collected at the hostel desk.',components:[],accommodation_source:{stay_id:stay.id,revision:stay.revision},
          });
          stay=await steward.json<Stay>(`${path}/stays/${stay.id}/access-loans`,'POST',{...command(stay.revision),loan_id:loan.id,return_required:true});
          linkedKey=loan.id;
          assert.ok(stay.access_loans?.some(entry=>entry.loan_id===loan.id));
          assert.equal((await student.json<Stay>(`${path}/stays/${stay.id}`)).actual_move_in_at,stay.actual_move_in_at);
        } else if(index===1) {
          assert.equal((await student.request(`${path}/stays/${stay.id}`)).status,403);
        }
        stays.push({id:stay.id,state:stay.state,movedIn:!!stay.actual_move_in_at,roomId:room.id,personId:person.personId});
      }
      assert.equal(stays.filter(item=>item.movedIn).length,28);
      return {campus:key,roomIds:rooms.map(item=>item.id),beds:48,stays,physicalResidents:28,linkedKey};
    }));
    scopeChecks.push({campus:key,check:'Own loan, own hostel, reporter verification and exact operator work',passed:true});
  }
  await stage('faculty-notice-access', async () => {
    const path=`${base}/staff`;
    type Role = { id:string; revision:number; name:string; permissions:string[] };
    type Binding = { role_id:string; staff_profile_id:string; status:string };
    const workspace=()=>owner.json<{access_roles:Role[];role_assignments:Binding[]}>(`${path}/workspace/`);
    let current=await workspace();
    const name='Faculty notice participation';
    const role=current.access_roles.find(item=>item.name===name)??await owner.json<Role>(`${path}/access-roles/`,'POST',{name,context_kind:'institution',permissions:['messages.view']});
    const staff=ctx.campuses.flatMap(campus=>campus.staff.filter(person=>person.userId&&(person.teaching||person.role===campusRole(campus.key,'admin'))));
    for(const person of staff){
      if(current.role_assignments.some(binding=>binding.role_id===role.id&&binding.staff_profile_id===person.staffId&&binding.status==='active'))continue;
      await owner.json(`${path}/role-assignments/`,'POST',{role_id:role.id,expected_role_revision:role.revision,staff_profile_id:person.staffId,scope_kind:'institution',scope_id:null,starts_on:localDate()});
    }
    current=await workspace();assert.ok(staff.every(person=>current.role_assignments.some(binding=>binding.role_id===role.id&&binding.staff_profile_id===person.staffId&&binding.status==='active')));
    return {roleId:role.id,staff:staff.length};
  });
  const announcements = await stage('staff-updates', async () => {
    const path='/api/v1/notices';
    const designs = [
      { title:'December engineering lab safety briefing', body:'Review machine guards, electrical isolation, PPE and equipment checkout at your campus before practical sessions.', priority:'high', response_mode:'acknowledgement' },
      { title:'Semester viva and project review guidance', body:'Review the project documentation checklist with your programme team and report room or equipment conflicts this week.', priority:'normal', response_mode:'acknowledgement' },
      { title:'Inter-campus faculty coordination', body:'The teaching teams in Coimbatore, Srinagar and Lucknow will share their programme review notes using the regular meeting schedule.', priority:'normal', response_mode:'information' },
    ];
    const published:Array<{id:string;count:number}>=[];
    for(const design of designs){
      const retained=(await owner.json<{results:(Notice&{title:string;body:string})[]}>(`${path}?scope=responsibility&school_id=${ctx.schoolId}`)).results.filter(item=>item.title===design.title);
      assert.ok(retained.length<=1 && retained.every(item=>item.body===design.body),'Notice source changed or duplicated');
      const draft=retained[0]??await owner.json<Notice>(path,'POST',{school_id:ctx.schoolId,...design,audiences:[{kind:'school_staff'}],response_options:[],...(design.response_mode==='acknowledgement'?{due_at:after(96)}:{}),idempotency_key:randomUUID()});
      let notice:Notice=draft;
      if(draft.status==='draft'){
        const reviewed=await owner.json<{publication:{audience_hash:string}}>(`${path}/${draft.id}/action-review?operation=publish`);
        notice=await owner.json<Notice>(`${path}/${draft.id}/publish`,'POST',{expected_revision:draft.revision,expected_audience_hash:reviewed.publication.audience_hash,idempotency_key:randomUUID()});
      }
      assert.equal(notice.status,'published'); assert.ok(notice.recipient_count>0);
      published.push({id:notice.id,count:notice.recipient_count});
    }
    const first=published[0]!;
    const opened=await ctx.actors.teacher.json<Revision>(`${path}/${first.id}/open`,'POST',{scope:'responsibility'});
    await ctx.actors.teacher.json(`${path}/${first.id}/respond`,'POST',{scope:'responsibility',expected_revision:opened.revision,idempotency_key:randomUUID()});
    assert.ok((await ctx.actors.teacher.json<Workspace>('/api/v1/workspace')).work.items.some(item=>item.href.includes(published[1]!.id)));
    return published;
  });
  const care = await stage('protected-care', async()=>{
    const path=`${base}/restricted-care`, lead=roleMember(main,'counsellor');
    await owner.json(`${path}/team-assignments/`,'POST',{user_id:lead.userId,role_kind:'designated_lead',route_kind:'primary',valid_from:localDate(-1),valid_until:null});
    await owner.json(`${path}/team-assignments/`,'POST',{user_id:primaryOwner.userId,role_kind:'institution_head',route_kind:'alternate',valid_from:localDate(-1),valid_until:null});
    // The current Care contract accepts an unlinked intake but has no native
    // adult-person subject reference, so do not invent a legacy child record.
    const created:Care[]=[];
    for(const detail of [
      'Fictional campus wellbeing intake: a faculty member requested a private consultation about managing assessment and project workloads. Exact adult learner identity has not been reviewed by Care. No immediate danger reported.',
      'Fictional hostel wellbeing observation: arrange a private review of study and rest balance with the appropriate counsellor. Exact individual identity has not been reviewed. No immediate safety concern reported.',
    ]){
      const item=await owner.json<Care>(`${path}/cases/`,'POST',{command_id:randomUUID(),student_id:null,details:detail,intake_route:'primary',source_kind:'staff_observation',urgency:'routine',concern_category:'emotional_wellbeing',safety_state:'no_immediate_danger',ordinary_handler_involved:false,observed_at:new Date().toISOString()});
      assert.equal(item.owner_user_id,lead.userId);
      await counsellor.json(`${path}/cases/${item.id}/`);
      assert.equal((await ctx.actors.student.request(`${path}/cases/${item.id}/`)).ok,false);
      assert.equal((await ctx.actors.ops.request(`${path}/cases/${item.id}/`)).ok,false);
      created.push(item);
    }
    await counsellor.json(`${path}/cases/${created[0]!.id}/actions/`,'POST',{...command(created[0]!.revision),action:'transition',status:'active',note:'A fictional private consultation is being arranged to review workload and wellbeing support.'});
    return {caseIds:created.map(item=>item.id),restrictedScopePassed:true,adultPersonLinkSupported:false};
  });
  const policies = await stage('governance',async()=>{
    const state=await owner.json<{profile:{revision:number}}>(`${governance}/workspace/`);
    const staffCount=ctx.campuses.reduce((sum,campus)=>sum+campus.staff.length,0);
    await owner.json(`${governance}/profile/`,'PATCH',{expected_revision:state.profile.revision,institution_kind:'college',country_code:'IN',state_code:'TN',district:'Coimbatore',management_kind:'private_unaided',delivery_mode:'in_person',education_levels:['undergraduate'],regulator_codes:[],capability_packs:[],recognition_reference:'',affiliation_reference:'',residential:true,transport_provided:false,minors_enrolled:false,staff_count_band:staffCount>=100?'100_249':staffCount>=50?'50_99':'10_49',reviewed_on:null,review_note:'Fictional multi-campus engineering college demonstration; no real affiliation or regulatory recognition claimed.'});
    const view=await owner.json<{families:{code:string;title:string;applicable:boolean}[];authority:{sources:unknown[]}}>(`${governance}/workspace/`);
    if(!view.authority.sources.length) await owner.json(`${governance}/authority/draft/`,'POST',{legal_operator_name:institutionName,lead_officeholder_name:primaryOwner.name,lead_is_current_user:true,authority_basis_title:'Fictional institute governance instrument',authority_reference:'MIET-DEMO-GOV-2026'});
    const rows=[];
    for(const family of view.families.filter(item=>item.applicable && /attendance|communication|safety|residence|hostel/.test(item.code)).slice(0,3)){
      const text = /attendance/.test(family.code)?'Use the published academic session and exact participation register. Review exceptions through the approved correction path.':/communication/.test(family.code)?'Communicate through the reviewed campus channels. Respect personal privacy and use a protected route for concerns.':'Check equipment and shared spaces before use, report hazards to facilities, and retain the authorized work and verification evidence.';
      const draft=await owner.json<Revision>(`${governance}/policies/${family.code}/draft/`,'POST',{title:family.title,summary:'Meridian engineering institute fictional operating procedure',body_markdown:text,audience_roles:['admin','staff'],requires_acknowledgement:true,effective_on:localDate(),review_due_on:localDate(180),source_note:'Fictional demo procedure'});
      const submitted=await owner.json<Revision>(`${governance}/policy-versions/${draft.id}/submit/`,'POST',{expected_revision:draft.revision});
      await admin.json(`${governance}/policy-versions/${draft.id}/review/`,'POST',{expected_revision:submitted.revision,decision:'publish',note:'Independent review of the fictional institute operating procedure for staff responsibilities.'});
      rows.push(draft.id);
    }
    return {applicableFamilies:view.families.filter(item=>item.applicable).map(item=>item.code),published:rows};
  });
  const leaves=await stage('staff-leave',()=>seedStaffLeave(ctx,primaryOwner.staffId));
  return { inventory: { typeCount:inventoryResult.typeCount,campuses:inventoryResult.campuses.map(({campus,records,units})=>({campus,records,units})) }, loans:loanRecords, repairs:repairRecords, visits:visitRecords, dining:diningRecords, accommodation:accommodationRecords, announcements,care,policies,leaves,scopeChecks,
    limitations:['Legacy Notices uses enrollment-based learner/guardian audiences; course-led learners have no synthetic school enrollment. Staff notices and native learning activities are used.', 'Protected Care currently supports school-student or unlinked intake, so adult-person cases remain unlinked and protected.', 'School guardian collection, consent and departure are inapplicable to ordinary adult college operation.'] };
}

async function seedStaffLeave(ctx: InstituteContext, approverStaffId:string){
  const {owner,admin}=ctx.actors, path=`/api/v1/schools/${ctx.schoolId}/staff`, authority=`${path}/leave-authority`, routing=`${path}/leave-review-routing/`;
  const policy=await owner.json<Revision>(`${path}/leave-policies/`,'POST',{academic_year:academicYear,code:'MIET-CASUAL',name:'Casual leave (fictional institute policy)',annual_allowance:12,carry_forward_limit:0,is_paid:true,is_statutory:false,is_active:true});
  type Auth={state:string;today:string;draft?:{expected:unknown};reviewer?:{user_id:string};can_prepare:boolean;can_review:boolean};
  let current=await owner.json<Auth>(`${authority}/`);
  if(current.state==='not_configured'){
    await owner.json(`${authority}/draft/`,'POST',{command_id:randomUUID(),expected:null,staff_profile_id:approverStaffId,confirmed:true,document:{issuer:'Meridian fictional institute management',title:'Fictional staff leave delegation',reference:'MIET-DEMO-HR-2026-01',provision:'Authorises the principal to decide casual leave requests under the fictional institute policy.',effective_from:current.today,effective_until:localDate(180)}});
    const independent=await admin.json<Auth>(`${authority}/`); assert.ok(independent.can_review&&independent.draft);
    assert.equal((await owner.request(`${authority}/confirm/`,'POST',{command_id:randomUUID(),expected:independent.draft.expected,confirmed:true,review_note:'Synthetic attempted self-review.'})).status,403);
    await admin.json(`${authority}/confirm/`,'POST',{command_id:randomUUID(),expected:independent.draft.expected,confirmed:true,review_note:'Independent demo review of the fictional delegation, named approver, scope and dates.'});
    current=await owner.json<Auth>(`${authority}/`);
  }
  assert.equal(current.state,'confirmed'); assert.equal(current.reviewer?.user_id,ctx.actorUserIds.owner);
  const route=await owner.json<{state:string;reviewer:{user_id:string}|null;can_configure:boolean;expected:unknown}>(routing);
  if(route.state==='needs_configuration'){
    assert.equal(route.reviewer?.user_id,ctx.actorUserIds.owner); assert.equal(route.can_configure,true);
    await owner.json(routing,'POST',{command_id:randomUUID(),expected:route.expected,confirmed:true});
  }
  const leave=[];
  for(const campus of ctx.campuses){
    const teacher=ctx.actors[campusRole(campus.key,'teacher')];
    assert.equal((await teacher.json<{state:string}>(routing)).state,'ready');
    const day=localDate(campus.key==='TN'?4:campus.key==='JK'?5:6);
    let request=await teacher.json<Revision & {status:string}>(`${path}/leave-requests/`,'POST',{policy_id:policy.id,starts_on:day,ends_on:day,portion:'full_day',reason:'Planned personal appointment.',handover_note:'Session plan and laboratory safety notes are ready for the appointed cover teacher.',command_id:randomUUID()});
    assert.equal(request.status,'submitted');
    assert.ok((await owner.json<Workspace>('/api/v1/workspace')).work.items.some(item=>item.href.includes(request.id)));
    if(campus.key==='TN'){
      request=await owner.json<typeof request>(`${path}/leave-requests/${request.id}/decision/`,'POST',{command_id:randomUUID(),expected_revision:request.revision,decision:'approved',note:'Reviewed the teaching handover and approved the planned leave under the fictional institute policy.'});
      assert.equal(request.status,'approved');
    }
    leave.push({campus:campus.key,id:request.id,status:request.status});
  }
  return {policy:policy.id,authorityConfirmed:true,exactApprover:ctx.actorUserIds.owner,requests:leave};
}
