import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// This acceptance program performs ordinary authenticated writes on the exact
// fictional engineering fixture. Never point it at the customer application.
const dedicated = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
const origin = new URL(process.env.INSTITUTE_NATIVE_ORIGIN ?? 'http://localhost:8086').origin;
const local = origin === 'http://localhost:8086';
assert.ok(local || origin === dedicated || (origin === process.env.INSTITUTE_CANDIDATE_ORIGIN &&
  /^https:\/\/[a-z0-9-]+---thatcampus-sales-demo-[a-z0-9-]+(?:\.a\.run\.app|\.asia-south1\.run\.app)$/.test(origin)), 'Unrelated origin');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '.runtime/sales-demo-institute');
const output = resolve(process.env.INSTITUTE_EVIDENCE_DIR ?? 'artifacts/sales-demo-institute/college-completion/local');
await mkdir(output, { recursive: true });
const load = async name => JSON.parse(await readFile(join(state, name), 'utf8'));
const [fixture, courses] = await Promise.all(['foundation.json', 'course-state.json'].map(load));
assert.equal(fixture.schoolId, '8df0e834-9660-4815-a322-d501bf677346');
assert.equal(fixture.campuses.length, 3);
const password = (await readFile(join(state, 'password'), 'utf8')).trim();
const release = process.env.INSTITUTE_EXPECTED_RELEASE ?? null;
const base = '/api/v1/schools/' + fixture.schoolId;
const notices = '/api/v1/notices';
const fees = base + '/fees';
const governance = base + '/governance';
const authority = governance + '/fee-authority';
const care = base + '/restricted-care';
const receiptPath = join(output, 'college-role-receipt.json');
const prior = await readFile(receiptPath, 'utf8').then(JSON.parse).catch(error => {
  if (error.code === 'ENOENT') return null;
  throw error;
});
assert.ok(!prior || (prior.origin === origin && prior.release === release), 'Use a separate proof directory per target and release');
const receipt = prior ?? { origin, release, startedAt: new Date().toISOString(), checks: [], roles: [], stages: {}, status: 'running' };
receipt.status = 'running';
const save = () => writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
const time = new Date(receipt.startedAt);
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(time);
const date = days => new Date(Date.parse(day + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
const key = label => {
  const hash = createHash('sha256').update('miet-college-completion:' + fixture.schoolId + ':' + label).digest('hex');
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) + '-a' + hash.slice(17, 20) + '-' + hash.slice(20, 32);
};
const sessions = new Map();
async function request(role, path, method = 'GET', body, allowed = [200, 201]) {
  const url = new URL(path, origin);
  assert.equal(url.origin, origin);
  const token = role ? sessions.get(role) : null;
  assert.ok(!role || token, 'Exact authenticated role required');
  const started = Date.now();
  const response = await fetch(url, {
    method, redirect: 'manual', signal: AbortSignal.timeout(90000),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => null);
  receipt.checks.push({ role: role ?? 'public', method, path, status: response.status, ms: Date.now() - started,
    ...(response.status === 429 ? { retryAfter: Number(response.headers.get('retry-after') ?? 60) } : {}) });
  if (!allowed.includes(response.status)) {
    await save();
    throw new Error(method + ' ' + path + ' (' + role + '): ' + response.status + ' ' + JSON.stringify(payload?.error ?? payload).slice(0, 500));
  }
  return payload;
}
const read = (role, path) => request(role, path);
const post = (role, path, body) => request(role, path, 'POST', body);
const deny = (role, path, body) => request(role, path, body ? 'POST' : 'GET', body, [403, 404]);
let lastLoginAt = 0;
async function login(role) {
  if (sessions.has(role)) return;
  // Native and web credentials share ten admissions per minute. Pace the
  // hosted tour and honor a genuine 429 without weakening the limiter.
  if (!local) {
    const wait = 7000 - (Date.now() - lastLoginAt);
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  }
  const body = { identifier: role === 'owner' ? 'di@thatcampus.com' : 'di_' + role + '@thatcampus.com', password };
  lastLoginAt = Date.now();
  let auth = await request(null, '/api/v1/auth/native/login/', 'POST', body, local ? [200, 201] : [200, 201, 429]);
  if (!local && receipt.checks.at(-1).status === 429) {
    const seconds = receipt.checks.at(-1).retryAfter;
    assert.ok(Number.isFinite(seconds) && seconds <= 60, 'Unexpected credential limiter window');
    await save();
    await new Promise(resolve => setTimeout(resolve, Math.max(7, seconds + 1) * 1000));
    lastLoginAt = Date.now();
    auth = await post(null, '/api/v1/auth/native/login/', body);
  }
  assert.equal(auth.user.id, fixture.actorUserIds[role]);
  sessions.set(role, auth.access_token);
  const workspace = await read(role, '/api/v1/workspace');
  assert.equal(workspace.context.institution_id, fixture.schoolId);
  assert.equal(workspace.context.actor_user_id, fixture.actorUserIds[role]);
  receipt.roles.push({ role, exactScope: true });
}
async function stage(name, action) {
  if (receipt.stages[name]?.status === 'passed') return receipt.stages[name].value;
  receipt.stages[name] = { status: 'running' };
  await save();
  console.log('Checking', name);
  try {
    const result = await action();
    receipt.stages[name] = { status: 'passed', value: result };
    await save();
    return result;
  } catch (error) {
    receipt.stages[name] = { status: 'failed', failure: String(error.message).split('\n')[0] };
    console.error(name + ': ' + error.stack);
    await save();
    return null;
  }
}
const ownRole = (campus, kind) => campus.key === 'TN' ? kind : campus.key.toLowerCase() + '_' + kind;
const learner = campus => {
  const intake = campus.intakes.find(group => group.learners.some(person => person.userId === fixture.actorUserIds[ownRole(campus, 'student')]));
  assert.ok(intake);
  const person = intake.learners.find(item => item.userId === fixture.actorUserIds[ownRole(campus, 'student')]);
  const course = courses.find(item => item.intakeId === intake.id && item.role === ownRole(campus, 'teacher'));
  assert.ok(course, 'The signed-in teacher must have the learner in a current native course');
  return { person, intake, course, role: ownRole(campus, 'student'), teacher: ownRole(campus, 'teacher') };
};
const scoped = fixture.campuses.map(campus => ({ campus, ...learner(campus) }));
const hasWork = async (role, id, direction) => (await read(role, '/api/v1/workspace')).work.items.some(item =>
  (item.href?.includes(id) || item.source?.id === id) && (!direction || item.direction === direction));

try {
  if (!local) {
    assert.match(release ?? '', /^[a-f0-9]{40}$/);
    assert.equal((await request(null, '/releasez')).release_sha, release);
    assert.equal((await request(null, '/readyz')).status, 'ready');
  }
  for (const role of ['owner', 'admin', 'accounts', 'ops', 'counsellor', ...scoped.flatMap(item => [item.role, item.teacher])]) await login(role);
  await stage('reviewed-finance-authority', async () => {
    const holder = fixture.campuses[0].staff.find(person => person.role === 'owner');
    const sourcePath = authority + '/source/';
    let view = await read('owner', authority + '/');
    if (view.route.state !== 'ready') {
      let source = await read('owner', sourcePath);
      if (!source.draft && !view.candidates.length) {
        await deny('teacher', sourcePath);
        await post('owner', sourcePath + 'draft/', {
          command_id: key('finance-source'), expected: null, holder_user_id: holder.userId, holder_person_id: holder.personId,
          document: { issuer: 'Meridian fictional institute management', title: 'Fictional payment-plan delegation',
            reference: 'MIET-DEMO-FINANCE-2026-01', provision: 'Authorises the named principal to approve adult self-payer access and payment plans for fictional enrolled learners.',
            effective_from: date(0), effective_until: date(365), max_amount_inr: 100000 },
          confirmed: true,
        });
        source = await read('owner', sourcePath);
      }
      if (source.draft && !view.candidates.length) {
        const review = { command_id: key('finance-source-review'), expected: source.draft.expected,
          review_note: 'Independent demo review of the fictional delegation, exact officeholder, period and limit.', confirmed: true };
        await deny('owner', sourcePath + 'review/', review);
        await post('admin', sourcePath + 'review/', review);
      }
      view = await read('owner', authority + '/');
      const candidate = view.candidates.find(item => item.user_id === holder.userId);
      assert.ok(candidate, 'Reviewed exact Finance delegation missing');
      const confirmation = { command_id: key('finance-adopt'), mandate_id: candidate.mandate_id, expected: candidate.expected, attestation: true };
      await deny('teacher', authority + '/confirm/', confirmation);
      await post('owner', authority + '/confirm/', confirmation);
      view = await read('owner', authority + '/');
    }
    assert.equal(view.route.state, 'ready');
    assert.equal(view.route.reviewer.user_id, holder.userId);
    return { route: 'ready', holder: holder.userId, sourceReviewed: true };
  });
  for (const item of scoped) {
    const { campus, person, role } = item;
    await stage(campus.key + '-adult-invoice-and-instalment', async () => {
      const ledgerPath = fees + '/?person_id=' + person.personId;
      const ledger = await read('accounts', ledgerPath);
      assert.equal(ledger.invoices.length, 2);
      const invoice = ledger.invoices.find(row => row.reference.includes('JAN27'));
      assert.ok(invoice, 'Exact upcoming tuition invoice required');
      const options = id => fees + '/arrangements/workspace/?person_id=' + person.personId + '&invoice_id=' + id;
      for (const row of ledger.invoices) {
        const own = (await read('owner', options(row.id))).invoices[0];
        assert.equal(own.person_id, person.personId);
        if (own.self_payer?.state !== 'active') {
          assert.equal(own.can_enable_self_payer, true);
          await deny(role, ledgerPath + '&invoice_id=' + row.id);
          const body = { command_id: key(row.id + ':enable'), entitlement_id: key(row.id + ':entitlement'),
            expected_revision: own.stream_revision, valid_from: date(0), valid_until: date(180), attested_adult_self_payer: true };
          await deny(role, fees + '/invoices/' + row.id + '/self-payer/enable/', body);
          await post('owner', fees + '/invoices/' + row.id + '/self-payer/enable/', body);
        }
      }
      const ownLedger = await read(role, ledgerPath);
      assert.deepEqual(ownLedger.invoices.map(row => row.id).sort(), ledger.invoices.map(row => row.id).sort());
      const other = scoped.find(entry => entry.campus.key !== campus.key).person;
      const otherLedger = await read('accounts', fees + '/?person_id=' + other.personId);
      await deny(role, fees + '/?person_id=' + other.personId + '&invoice_id=' + otherLedger.invoices[0].id);
      const requestId = key(invoice.id + ':plan');
      let own = (await read(role, options(invoice.id))).invoices[0];
      let plan = own.requests.find(row => row.id === requestId);
      if (!plan) {
        assert.equal(own.can_request, true);
        const total = Number(own.balance_paise);
        const first = Math.floor(total / 2);
        const body = { command_id: key(invoice.id + ':request'), request_id: requestId, expected_revision: own.stream_revision,
          basis_hash: own.basis_hash, basis_revision: own.basis_revision, schedule: [
            { amount_paise: first, due_on: date(7) }, { amount_paise: total - first, due_on: date(28) },
          ], note: 'Fictional learner proposes two tuition instalments for the upcoming term.' };
        await post(role, fees + '/invoices/' + invoice.id + '/arrangements/request/', body);
        assert.equal((await post(role, fees + '/invoices/' + invoice.id + '/arrangements/request/', body)).replayed, true);
        own = (await read(role, options(invoice.id))).invoices[0];
        plan = own.requests.find(row => row.id === requestId);
      }
      assert.ok(plan);
      if (plan.status === 'pending') {
        assert.ok(await hasWork('owner', requestId, 'needs_me'));
        assert.ok(await hasWork(role, requestId, 'waiting'));
        if (campus.key === 'TN') {
          const decision = { command_id: key(invoice.id + ':approve'), expected_revision: plan.revision ?? own.stream_revision,
            decision: 'approved', response: 'The two fictional tuition due dates are accepted.' };
          await deny(role, fees + '/arrangements/' + requestId + '/decision/', decision);
          await deny('accounts', fees + '/arrangements/' + requestId + '/decision/', decision);
          await post('owner', fees + '/arrangements/' + requestId + '/decision/', decision);
        }
      }
      own = (await read(role, options(invoice.id))).invoices[0];
      const expected = campus.key === 'TN' ? 'approved' : 'pending';
      assert.equal(own.requests.find(row => row.id === requestId)?.status, expected);
      assert.equal(Number(own.balance_paise), Number(invoice.balance_paise));
      if (expected === 'approved') {
        assert.equal(own.agreement.state, 'active');
        assert.equal(await hasWork('owner', requestId, 'needs_me'), false);
      }
      return { campus: campus.key, invoiceId: invoice.id, personId: person.personId, requestId, status: expected, ownInvoices: 2, crossPersonDenied: true };
    });
  }
  const policyBodies = {
    college_grievances: 'Learners may raise academic or service concerns with the campus student services desk. The coordinator acknowledges receipt, assigns an independent reviewer and records the outcome privately. Appeals are escalated to the appropriate institutional committee.',
    college_fees_refunds: 'The accounts office records charges and verifies receipts. An adult learner can view only their explicitly enabled accounts and submit a payment plan. The named delegated authority decides proposals. Refund requests are reviewed separately against current applicable rules.',
    college_health_safety: 'Complete the workshop safety briefing before using equipment. Isolate faulty equipment, notify the laboratory supervisor and use the emergency route when immediate help is needed. Site leads review reported issues and verify closure.',
    college_assessment_integrity: 'Submit original work and use the published assessment schedule. Marking and independent review follow the approved programme rules. Learners may seek clarification or request the applicable result review process.',
  };
  for (const [code, body] of Object.entries(policyBodies)) {
    await stage('policy-' + code, async () => {
      const workspace = await read('owner', governance + '/workspace/');
      const family = workspace.families.find(row => row.code === code && row.applicable);
      assert.ok(family, 'Applicable college policy family missing: ' + code);
      let versionId = family.current_version_id;
      if (!versionId) {
        let draftId = family.work_version_id;
        let revision = family.work_revision;
        let status = family.work_status;
        if (!draftId) {
          const draft = await post('owner', governance + '/policies/' + code + '/draft/', {
            title: family.title, summary: 'Fictional Meridian institute operating procedure', body_markdown: body,
            audience_roles: ['admin', 'staff', 'member'], requires_acknowledgement: true,
            effective_on: date(0), review_due_on: date(180), source_note: 'Fictional demonstration procedure. Current local applicability must be reviewed by the actual institution.',
          });
          draftId = draft.id; revision = draft.revision; status = draft.status;
        }
        if (status === 'draft') {
          const submitted = await post('owner', governance + '/policy-versions/' + draftId + '/submit/', { expected_revision: revision });
          revision = submitted.revision;
        }
        await deny('student', governance + '/policy-versions/' + draftId + '/review/', { expected_revision: revision, decision: 'publish', note: 'Attempted unauthorized publication.' });
        await post('admin', governance + '/policy-versions/' + draftId + '/review/', { expected_revision: revision, decision: 'publish', note: 'Independent review of the fictional institution procedure and audience.' });
        versionId = draftId;
      }
      for (const { role } of scoped) {
        const policies = await read(role, governance + '/policies/');
        const own = policies.policies.find(row => row.id === versionId);
        assert.ok(own, 'Explicit member publication missing');
        if (code === 'college_health_safety' && role === 'student') {
          if (!own.acknowledgement_id) {
            assert.ok(await hasWork(role, versionId, 'needs_me'));
            await post(role, governance + '/policy-versions/' + versionId + '/acknowledgements/', { acknowledgement_text: 'I acknowledge this published fictional policy.' });
          }
          assert.ok((await read(role, governance + '/policies/')).policies.find(row => row.id === versionId).acknowledgement_id);
          assert.equal(await hasWork(role, versionId, 'needs_me'), false);
        }
      }
      return { code, versionId, explicitLearnerAudience: true, independentReview: true, learnerAcknowledged: code === 'college_health_safety' };
    });
  }
  await stage('faculty-course-notice-authority', async () => {
    const staff = base + '/staff';
    const workspace = await read('owner', staff + '/workspace/');
    const role = workspace.access_roles.find(row => row.name === 'Faculty notice participation');
    assert.ok(role && role.context_kind === 'institution');
    if (!role.permissions.includes('messages.send')) {
      await request('owner', staff + '/access-roles/' + role.id + '/', 'PATCH', {
        name: role.name, description: role.description, context_kind: role.context_kind,
        permissions: [...role.permissions, 'messages.send'], expected_revision: role.revision, expected_assignment_count: role.assignment_count,
      });
    }
    const confirmed = (await read('owner', staff + '/workspace/')).access_roles.find(row => row.id === role.id);
    assert.ok(confirmed.permissions.includes('messages.send'));
    return { roleId: role.id, reviewedAssignments: role.assignment_count, exactFacultyScope: true };
  });
  for (const { campus, course, person, role, teacher } of scoped) {
    await stage(campus.key + '-native-course-announcement', async () => {
      const title = campus.key + ' · Engineering mathematics tutorial preparation';
      const path = notices + '?scope=responsibility&school_id=' + fixture.schoolId;
      const list = await read(teacher, path);
      const retained = list.results.filter(row => row.title === title);
      assert.ok(retained.length <= 1);
      const draft = retained[0] ?? await post(teacher, notices, {
        school_id: fixture.schoolId, title, body: 'Bring the current tutorial worksheet and calculator. Review the practice questions before the next session.',
        response_mode: 'acknowledgement', response_options: [], priority: 'normal',
        due_at: new Date(time.getTime() + 96 * 3600000).toISOString(),
        audiences: [{ kind: 'offering_learners', offering_id: course.offeringId }], idempotency_key: key(campus.key + ':notice'),
      });
      let published = draft;
      if (draft.status === 'draft') {
        const review = await read(teacher, notices + '/' + draft.id + '/action-review?operation=publish');
        published = await post(teacher, notices + '/' + draft.id + '/publish', {
          expected_revision: draft.revision, expected_audience_hash: review.publication.audience_hash, idempotency_key: key(campus.key + ':publish'),
        });
      }
      assert.equal(published.status, 'published');
      assert.ok(published.recipient_count > 0);
      const own = '?scope=self&person_id=' + person.personId;
      const detailPath = notices + '/' + published.id;
      assert.ok((await read(role, notices + own)).results.some(row => row.id === published.id));
      const other = scoped.find(entry => entry.campus.key !== campus.key);
      await deny(other.role, detailPath + '?scope=self&person_id=' + other.person.personId);
      await deny(other.role, detailPath + own);
      await read(role, detailPath + own);
      if (campus.key === 'TN') {
        const opened = await post(role, detailPath + '/open', { scope: 'self', person_id: person.personId });
        await post(role, detailPath + '/respond', { scope: 'self', person_id: person.personId,
          expected_revision: opened.revision, idempotency_key: key(campus.key + ':acknowledge') });
        assert.equal(await hasWork(role, published.id, 'needs_me'), false);
      } else {
        assert.ok(await hasWork(role, published.id, 'needs_me'));
      }
      return { campus: campus.key, noticeId: published.id, courseId: course.offeringId, recipients: published.recipient_count, crossCourseDenied: true, acknowledged: campus.key === 'TN' };
    });
  }
  await stage('adult-wellbeing-routes', async () => {
    const workspace = await read('owner', care + '/workspace/');
    assert.equal(workspace.supports_learner_wellbeing, true);
    for (const [role, roleKind, routeKind] of [['counsellor', 'designated_lead', 'primary'], ['owner', 'institution_head', 'alternate']]) {
      const userId = fixture.actorUserIds[role];
      if (!workspace.team.some(row => row.user_id === userId && row.care_kind === 'learner_wellbeing' && row.route_kind === routeKind && row.status === 'active')) {
        await post('owner', care + '/team-assignments/', { user_id: userId, role_kind: roleKind, route_kind: routeKind, care_kind: 'learner_wellbeing', valid_from: date(0), valid_until: null });
      }
    }
    const current = await read('owner', care + '/workspace/');
    assert.ok(current.adult_routes.primary && current.adult_routes.alternate);
    return { separateAdultRoutes: true };
  });
  for (const { campus, teacher, person, role } of scoped) {
    await stage(campus.key + '-protected-adult-person-link', async () => {
      const search = await post(teacher, care + '/learners/', { person_id: person.personId, search: '', page: 1 });
      assert.deepEqual(search.learners.map(row => row.id), [person.personId]);
      const other = scoped.find(entry => entry.campus.key !== campus.key);
      assert.equal((await post(teacher, care + '/learners/', { person_id: other.person.personId, search: '', page: 1 })).learners.length, 0);
      const input = { command_id: key(campus.key + ':adult-care'), student_id: null, learner_person_id: person.personId,
        care_kind: 'learner_wellbeing', details: 'Fictional learner requested a confidential appointment about study planning and assessment workload. No immediate danger was reported.',
        intake_route: 'primary', source_kind: 'student_report', urgency: 'routine', concern_category: 'emotional_wellbeing',
        safety_state: 'no_immediate_danger', ordinary_handler_involved: false, observed_at: time.toISOString() };
      const opened = await post(teacher, care + '/cases/', input);
      assert.equal(opened.owner_user_id, fixture.actorUserIds.counsellor);
      const detailPath = care + '/cases/' + opened.id + '/';
      await deny(role, detailPath);
      await deny('ops', detailPath);
      await deny(other.teacher, detailPath);
      const item = await read('counsellor', detailPath);
      assert.equal(item.case.learner_person_id, person.personId);
      assert.equal(item.case.student_id, null);
      assert.equal(item.case.care_kind, 'learner_wellbeing');
      assert.ok(await hasWork('counsellor', opened.id, 'needs_me'));
      if (campus.key === 'TN' && item.case.status !== 'active') {
        await post('counsellor', detailPath + 'actions/', { command_id: key(campus.key + ':care-active'), expected_revision: item.case.revision,
          action: 'transition', status: 'active', note: 'The counsellor arranged a fictional private consultation with the learner.' });
      }
      const final = await read('counsellor', detailPath);
      assert.equal(final.case.learner_person_id, person.personId);
      return { campus: campus.key, caseId: opened.id, learnerId: person.personId, state: final.case.status, restrictedReadsDenied: 3 };
    });
  }
  receipt.status = Object.values(receipt.stages).every(stage => stage.status === 'passed') ? 'passed' : 'failed';
  if (receipt.status === 'passed') delete receipt.failure;
  else {
    receipt.failure = 'One or more recorded workflow stages failed.';
    process.exitCode = 1;
  }
} catch (error) {
  receipt.status = 'failed';
  receipt.failure = String(error.message).split('\n')[0];
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  for (const role of sessions.keys()) {
    await request(role, '/api/v1/auth/native/logout/', 'POST', undefined, [204]).catch(() => { receipt.status = 'failed'; process.exitCode = 1; });
  }
  receipt.finishedAt = new Date().toISOString();
  await save();
}
