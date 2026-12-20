import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// Read-only smoke for the promoted, fictional engineering institution. Auth
// login/logout are the only writes. The candidate receipt binds every record.
const origin = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
const release = process.env.INSTITUTE_EXPECTED_RELEASE;
assert.match(release ?? '', /^[a-f0-9]{40}$/);
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '.runtime/sales-demo-institute');
const output = resolve(process.env.INSTITUTE_EVIDENCE_DIR ?? 'artifacts/sales-demo-institute/college-completion/live');
const candidate = JSON.parse(await readFile(resolve(process.env.INSTITUTE_CANDIDATE_RECEIPT ?? 'artifacts/sales-demo-institute/college-completion/candidate-college/college-role-receipt.json'), 'utf8'));
assert.equal(candidate.status, 'passed');
assert.equal(candidate.release, release);
const fixture = JSON.parse(await readFile(join(state, 'foundation.json'), 'utf8'));
assert.equal(fixture.schoolId, '8df0e834-9660-4815-a322-d501bf677346');
const password = (await readFile(join(state, 'password'), 'utf8')).trim();
const base = '/api/v1/schools/' + fixture.schoolId;
await mkdir(output, { recursive: true });
const result = { origin, release, startedAt: new Date().toISOString(), checks: [], roles: [], status: 'running' };
const save = () => writeFile(join(output, 'college-public-receipt.json'), JSON.stringify(result, null, 2) + '\n');
const stage = name => {
  const row = candidate.stages[name];
  assert.equal(row?.status, 'passed');
  return row.value;
};
async function req(role, path, token, method = 'GET', body, allowed = [200]) {
  assert.ok(method === 'GET' || ['/api/v1/auth/native/login/', '/api/v1/auth/native/logout/'].includes(path));
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const started = Date.now();
  const response = await fetch(url, {
    method, redirect: 'manual', signal: AbortSignal.timeout(90000),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  result.checks.push({ role, method, path, status: response.status, ms: Date.now() - started });
  assert.ok(allowed.includes(response.status), role + ' ' + path + ': ' + response.status);
  return response.ok && response.status !== 204 ? response.json() : null;
}
async function signedIn(role, action) {
  const auth = await req(role, '/api/v1/auth/native/login/', null, 'POST', { identifier: role === 'owner' ? 'di@thatcampus.com' : 'di_' + role + '@thatcampus.com', password });
  assert.equal(auth.user.id, fixture.actorUserIds[role]);
  const row = { role, passed: false, loggedOut: false };
  result.roles.push(row);
  try {
    const read = (path, allowed) => req(role, path, auth.access_token, 'GET', undefined, allowed);
    const workspace = await read('/api/v1/workspace');
    assert.equal(workspace.context.actor_user_id, fixture.actorUserIds[role]);
    assert.equal(workspace.context.institution_id, fixture.schoolId);
    await action(read, workspace);
    row.passed = true;
  } finally {
    await req(role, '/api/v1/auth/native/logout/', auth.access_token, 'POST', undefined, [204]);
    row.loggedOut = true;
    await save();
  }
}
try {
  assert.equal((await req('public', '/releasez')).release_sha, release);
  assert.equal((await req('public', '/readyz')).status, 'ready');
  const policy = stage('policy-college_health_safety').versionId;
  const cases = fixture.campuses.map(campus => stage(campus.key + '-protected-adult-person-link'));
  for (const campus of fixture.campuses) {
    const prefix = campus.key === 'TN' ? '' : campus.key.toLowerCase() + '_';
    const invoice = stage(campus.key + '-adult-invoice-and-instalment');
    const notice = stage(campus.key + '-native-course-announcement');
    await signedIn(prefix + 'student', async (read, workspace) => {
      const ledger = await read(base + '/fees/?person_id=' + invoice.personId);
      assert.equal(ledger.invoices.length, invoice.ownInvoices);
      assert.ok(ledger.invoices.some(row => row.id === invoice.invoiceId));
      const details = await read(base + '/fees/arrangements/workspace/?person_id=' + invoice.personId + '&invoice_id=' + invoice.invoiceId);
      assert.equal(details.invoices[0].requests.find(row => row.id === invoice.requestId).status, invoice.status);
      const policies = await read(base + '/governance/policies/');
      const published = policies.policies.find(row => row.id === policy);
      assert.ok(published);
      assert.equal(Boolean(published.acknowledgement_id), campus.key === 'TN');
      const addressed = await read('/api/v1/notices/' + notice.noticeId + '?scope=self&person_id=' + invoice.personId);
      assert.equal(Boolean(addressed.recipient.responded_at), notice.acknowledged);
      const needs = id => workspace.work.items.some(item => item.direction === 'needs_me' && (item.href?.includes(id) || item.source?.id === id));
      assert.equal(needs(policy), campus.key !== 'TN');
      assert.equal(needs(notice.noticeId), campus.key !== 'TN');
      await read(base + '/restricted-care/cases/' + cases.find(row => row.campus === campus.key).caseId + '/', [403, 404]);
      const other = stage(fixture.campuses.find(row => row.key !== campus.key).key + '-adult-invoice-and-instalment');
      await read(base + '/fees/?person_id=' + other.personId + '&invoice_id=' + other.invoiceId, [403, 404]);
    });
  }
  await signedIn('counsellor', async read => {
    for (const row of cases) {
      const detail = await read(base + '/restricted-care/cases/' + row.caseId + '/');
      assert.equal(detail.case.learner_person_id, row.learnerId);
      assert.equal(detail.case.student_id, null);
      assert.equal(detail.case.care_kind, 'learner_wellbeing');
    }
  });
  await signedIn('owner', async read => {
    const authority = await read(base + '/governance/fee-authority/');
    assert.equal(authority.route.state, 'ready');
    assert.equal(authority.route.reviewer.user_id, stage('reviewed-finance-authority').holder);
    const governance = await read(base + '/governance/workspace/');
    assert.equal(governance.families.filter(row => row.applicable && row.code.startsWith('college_')).length, 13);
  });
  result.status = 'passed';
} catch (error) {
  result.status = 'failed';
  result.failure = String(error.message).split('\n')[0];
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  result.finishedAt = new Date().toISOString();
  await save();
}
