import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const dedicated = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
assert.equal(process.env.SCHOOL_SALES_ORIGIN, dedicated, 'An explicit exact dedicated sales origin is required');
assert.equal(process.env.SCHOOL_LEAVE_FIXTURE_APPROVED, 'true', 'An explicit fictional leave fixture intent is required');
const expectedRelease = process.env.SCHOOL_SALES_EXPECTED_RELEASE;
assert.match(expectedRelease ?? '', /^[0-9a-f]{40}$/);
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-school');
const evidence = resolve(process.env.SALES_DEMO_EVIDENCE_DIR ?? '../artifacts/sales-demo-school');
const foundation = JSON.parse(await readFile(join(state, 'foundation.json'), 'utf8'));
const operations = JSON.parse(await readFile(join(state, 'operations-receipt.json'), 'utf8'));
const catalog = JSON.parse(await readFile(join(state, 'pin-catalog.json'), 'utf8'));
const school = catalog.find(item => item.id === 'school');
assert.ok(school?.institution_id && school.institution_id === foundation.schoolId);
assert.notEqual(school.institution_id, catalog.find(item => item.id === 'coaching')?.institution_id);
for (const role of ['owner', 'admin', 'teacher']) assert.equal(school.accounts.find(item => item.id === role)?.user_id, foundation.actorUserIds[role]);
assert.equal(new Set(['owner', 'admin', 'teacher'].map(role => foundation.actorUserIds[role])).size, 3);
const principal = foundation.staff.find(item => item.userId === foundation.actorUserIds.owner);
const teacherProfile = foundation.staff.find(item => item.userId === foundation.actorUserIds.teacher);
assert.ok(principal && teacherProfile && operations.staffLeave?.policy);
const password = (await readFile(join(state, 'password'), 'utf8')).trim();
assert.ok(password.length);
const root = `/api/v1/schools/${foundation.schoolId}/staff`;
const authorityPath = `${root}/leave-authority`;
const routing = `${root}/leave-review-routing/`;
const receipt = { origin: dedicated, expectedRelease, schoolId: foundation.schoolId, startedAt: new Date().toISOString(),
  checks: [], commands: [], requests: [], status: 'started' };
await mkdir(evidence, { recursive: true });
const file = join(evidence, 'hosted-staff-leave-receipt.json');
await writeFile(file, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
const persist = () => writeFile(file, JSON.stringify(receipt, null, 2) + '\n');
const actors = [];

async function call(actor, path, method = 'GET', body, accepted = [200]) {
  assert.ok(path.startsWith('/api/v1/auth/native/') || path === '/api/v1/workspace' || path.startsWith(root) || ['/releasez', '/readyz'].includes(path), 'Unapproved endpoint');
  const response = await fetch(dedicated + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: { ...(actor ? { authorization: `Bearer ${actor.token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  receipt.checks.push({ role: actor?.role ?? 'public', path, method, status: response.status }); await persist();
  assert.ok(accepted.includes(response.status), `${actor?.role ?? 'public'} ${method} ${path}: ${response.status}`);
  return response.status === 204 || !response.ok ? null : response.json();
}

async function login(role) {
  const result = await call(null, '/api/v1/auth/native/login/', 'POST', { identifier: role === 'owner' ? 'ds@thatcampus.com' : `ds_${role}`, password });
  assert.equal(result.user.id, foundation.actorUserIds[role]); assert.equal(result.token_type, 'Bearer'); assert.ok(result.access_token);
  const actor = { role, token: result.access_token }; actors.push(actor);
  const manifest = await call(actor, '/api/v1/workspace');
  assert.equal(manifest.context.institution_id, foundation.schoolId);
  assert.equal(manifest.context.actor_user_id, foundation.actorUserIds[role]);
  return actor;
}

async function execute(actor, path, operation, input) {
  const command = { ...input, command_id: randomUUID() };
  const row = { operation, actor: actor.role, body: command, accepted: false };
  receipt.commands.push(row); await persist();
  const result = await call(actor, path, 'POST', command, [200, 201]);
  row.accepted = true; row.result = { id: result.rule_id ?? result.id ?? null, revision: result.revision ?? null, state: result.state ?? result.status ?? null, confirmed: result.confirmed ?? null };
  await persist();
  const replay = await call(actor, path, 'POST', command, [200, 201]);
  if (result.replayed !== undefined) assert.equal(replay.replayed, true, `${operation} exact replay`);
  assert.equal(replay.rule_id ?? replay.id ?? null, row.result.id);
  assert.equal(replay.revision ?? null, row.result.revision);
  assert.equal(replay.state ?? replay.status ?? null, row.result.state);
  assert.equal(replay.confirmed ?? null, row.result.confirmed);
  row.replayed = true; await persist();
  return result;
}

function futureWeekday(today, offset) {
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() + 1);
  const day = date.toISOString().slice(0, 10);
  assert.ok(day > today && day <= '2027-03-31', 'Dates must remain in the existing synthetic school academic year');
  return day;
}

try {
  assert.equal((await call(null, '/releasez')).release_sha, expectedRelease);
  assert.equal((await call(null, '/readyz')).status, 'ready');
  const owner = await login('owner'), admin = await login('admin'), teacher = await login('teacher');
  const initial = await call(owner, authorityPath + '/');
  assert.equal(initial.state, 'not_configured'); assert.equal(initial.can_prepare, true);
  assert.ok(initial.candidates.some(item => item.staff_profile_id === principal.staffId && item.user_id === foundation.actorUserIds.owner && item.person_id === principal.personId));
  await call(teacher, authorityPath + '/', 'GET', undefined, [403]);
  assert.equal((await call(owner, routing)).state, 'unavailable');
  const draft = await execute(owner, authorityPath + '/draft/', 'record fictional internal document', {
    expected: null, staff_profile_id: principal.staffId, confirmed: true,
    document: { issuer: 'Nirvaan Grove School fictional management', title: 'Fictional staff leave delegation',
      reference: 'NGS-DEMO-HR-2026-01', provision: 'Authorises the principal to decide staff leave under the fictional institution staff leave policy.',
      effective_from: initial.today, effective_until: '2027-03-31' },
  });
  assert.equal(draft.state, 'draft'); assert.equal(draft.revision, 1);
  const ownerDraft = await call(owner, authorityPath + '/'), review = await call(admin, authorityPath + '/');
  assert.equal(ownerDraft.can_review, false); assert.equal(review.can_review, true);
  assert.equal(review.draft.expected.rule.id, draft.rule_id);
  assert.equal(review.draft.expected.staff_profile.id, principal.staffId);
  assert.equal(review.draft.approver_name, principal.name);
  assert.equal((await call(owner, routing)).state, 'unavailable');
  const confirmationInput = { command_id: randomUUID(), expected: review.draft.expected, confirmed: true,
    review_note: 'Demo only: attempted principal self-review.' };
  await call(owner, authorityPath + '/confirm/', 'POST', confirmationInput, [403]);
  await call(teacher, authorityPath + '/confirm/', 'POST', confirmationInput, [403]);
  const confirmed = await execute(admin, authorityPath + '/confirm/', 'independent fictional document review', {
    expected: review.draft.expected, confirmed: true,
    review_note: 'Demo only: independent vice principal reviewed fictional management delegation NGS-DEMO-HR-2026-01, named principal, scope and dates.',
  });
  assert.equal(confirmed.rule_id, draft.rule_id); assert.equal(confirmed.state, 'confirmed'); assert.equal(confirmed.revision, 2);
  const effective = await call(owner, authorityPath + '/');
  assert.equal(effective.state, 'confirmed'); assert.equal(effective.reviewer.user_id, principal.userId);
  const route = await call(owner, routing);
  assert.equal(route.reviewer.user_id, principal.userId); assert.equal(route.state, 'needs_configuration'); assert.equal(route.can_configure, true);
  assert.equal((await call(admin, routing)).can_configure, false);
  const enabled = await execute(owner, routing, 'enable exact approver review delivery', { expected: route.expected, confirmed: true });
  assert.equal(enabled.confirmed, true);
  assert.equal((await call(teacher, routing)).state, 'ready');

  const approvedDate = futureWeekday(initial.today, 3);
  const pendingDate = futureWeekday(approvedDate, 2);
  const submit = async (day, reason, handover_note) => {
    const request = await execute(teacher, `${root}/leave-requests/`, 'apply for leave', {
      policy_id: operations.staffLeave.policy, starts_on: day, ends_on: day, portion: 'full_day', reason, handover_note,
    });
    assert.equal(request.staff_profile_id, teacherProfile.staffId);
    assert.equal(request.status, 'submitted');
    receipt.requests.push({ id: request.id, day, status: request.status }); await persist();
    return request;
  };
  const first = await submit(approvedDate, 'Planned personal appointment.', 'English reading activity and lesson notes are ready for the assigned cover teacher.');
  const ownerWork = await call(owner, '/api/v1/workspace');
  assert.ok(ownerWork.work.items.some(item => item.href?.includes(first.id)), 'Submitted leave missing from exact reviewer Work');
  await call(admin, `${root}/leave-requests/${first.id}/decision/`, 'POST', { command_id: randomUUID(), expected_revision: first.revision,
    decision: 'approved', note: 'Demo only: attempted unrelated administrator approval.' }, [403, 409]);
  const approved = await execute(owner, `${root}/leave-requests/${first.id}/decision/`, 'approve staff leave', {
    expected_revision: first.revision, decision: 'approved', note: 'Approved under the school casual leave policy; English lesson cover requires assignment.',
  });
  assert.equal(approved.status, 'approved'); assert.equal(approved.revision, first.revision + 1);
  receipt.requests[0].status = approved.status; await persist();
  const own = await call(teacher, `${root}/workspace/?request_id=${first.id}`);
  assert.ok(own.requests.some(item => item.id === first.id && item.status === 'approved'));
  const second = await submit(pendingDate, 'Family appointment.', 'Reading and vocabulary worksheets are prepared.');
  const currentWork = await call(owner, '/api/v1/workspace');
  assert.ok(currentWork.work.items.some(item => item.href?.includes(second.id)), 'Pending leave missing from principal Work');
  assert.ok(!currentWork.work.items.some(item => item.href?.includes(first.id)), 'Approved leave still appears as pending review');
  const pending = await call(owner, `${root}/workspace/?request_id=${second.id}`);
  assert.ok(pending.requests.some(item => item.id === second.id && item.status === 'submitted'));
  receipt.status = 'passed';
} catch (error) {
  receipt.status = 'failed'; receipt.error = String(error.message ?? error).split('\n')[0]; throw error;
} finally {
  for (const actor of actors) await call(actor, '/api/v1/auth/native/logout/', 'POST', undefined, [204]).catch(() => {});
  receipt.finishedAt = new Date().toISOString(); await persist();
  console.log(JSON.stringify({ status: receipt.status, requests: receipt.requests, checks: receipt.checks.length, receipt: file }));
}
