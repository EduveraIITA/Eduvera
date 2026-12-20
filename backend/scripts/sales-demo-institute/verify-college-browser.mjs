import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';

// Local engineering acceptance only. The prepared records and accounts must match
// the separate native/API receipt. No other application or customer origin is allowed.
const origin = process.env.INSTITUTE_BROWSER_ORIGIN ?? 'http://localhost:8086';
assert.equal(origin, 'http://localhost:8086');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '.runtime/sales-demo-institute');
const out = resolve(process.env.INSTITUTE_EVIDENCE_DIR ?? 'artifacts/sales-demo-institute/college-completion/local');
await mkdir(out, { recursive: true });
const fixture = JSON.parse(await readFile(join(state, 'foundation.json'), 'utf8'));
const roleReceipt = JSON.parse(await readFile(join(out, 'college-role-receipt.json'), 'utf8'));
assert.equal(fixture.schoolId, '8df0e834-9660-4815-a322-d501bf677346');
assert.equal(roleReceipt.origin, origin);
assert.equal(roleReceipt.status, 'passed');
const stage = name => {
  const entry = roleReceipt.stages[name];
  assert.equal(entry?.status, 'passed', name);
  return entry.value;
};
const finance = stage('TN-adult-invoice-and-instalment');
const notice = stage('JK-native-course-announcement');
const policy = stage('policy-college_health_safety');
const care = stage('JK-protected-adult-person-link');
const campus = fixture.campuses.find(item => item.key === 'JK');
const studentPerson = campus.intakes.flatMap(group => group.learners).find(person => person.userId === fixture.actorUserIds.jk_student);
assert.equal(studentPerson.personId, care.learnerId);
const password = (await readFile(join(state, 'password'), 'utf8')).trim();
const pw = createRequire(process.env.INSTITUTE_PLAYWRIGHT_PACKAGE ?? '/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser = await pw.chromium.launch({ executablePath: process.env.INSTITUTE_CHROME_EXECUTABLE ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const base = `/api/v1/schools/${fixture.schoolId}`;
const reportPath = join(out, 'college-browser-receipt.json');
const prior = await readFile(reportPath, 'utf8').then(JSON.parse).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
const report = { origin, nativeReceipt: roleReceipt.finishedAt, startedAt: new Date().toISOString(), viewport: { width: 393, height: 852 }, status: 'running', checks: [], screens: [], writes: [], unexpectedOrigins: [], unexpectedMutations: [], apiErrors: [], pageErrors: [], logouts: [] };
const save = () => writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
const sessions = [];
await save();
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' }).first();
const sourcePath = request => new URL(request.url()).pathname;
const matchResponse = (response, path, method = 'GET') => sourcePath(response) === path && response.request().method() === method && response.status() < 300;
const responseTo = (page, path, method = 'GET') => page.waitForResponse(response => matchResponse(response, path, method));
const expectWrite = (session, path, verify) => session.writes.set(path, verify);
const authPaths = new Set(['/api/v1/auth/login', '/api/v1/auth/login/', '/api/v1/auth/active-school/', '/api/v1/auth/logout', '/api/v1/auth/logout/']);
const record = async (check, value) => { report.checks.push({ check, ...value }); await save(); };

async function openRole(role) {
  console.log('Opening browser role', role);
  const context = await browser.newContext({ viewport: report.viewport, hasTouch: true, isMobile: true, locale: 'en-IN', colorScheme: 'light' });
  const session = { role, context, writes: new Map(), page: null };
  sessions.push(session);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin && !['blob:', 'data:'].includes(url.protocol)) { report.unexpectedOrigins.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()) && !authPaths.has(url.pathname)) {
      let body;
      try { body = request.postDataJSON(); } catch { body = null; }
      const verify = session.writes.get(url.pathname);
      if (request.method() !== 'POST' || !verify || !verify(body)) {
        report.unexpectedMutations.push({ role, method: request.method(), path: url.pathname });
        return route.abort();
      }
      report.writes.push({ role, method: request.method(), path: url.pathname });
    }
    return route.continue();
  });
  const page = session.page = await context.newPage();
  page.setDefaultTimeout(90000);
  page.on('pageerror', error => report.pageErrors.push({ role, message: error.message }));
  page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/') && response.status() >= 400) report.apiErrors.push({ role, path: url.pathname, status: response.status() }); });
  await page.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
  console.log('Login document loaded', role);
  const direct = button(page, 'Use account credentials');
  const username = page.getByLabel('Email or username', { exact: true });
  await Promise.race([direct.waitFor(), username.waitFor()]);
  // Anonymous configuration can replace a temporary demo entry button with
  // the credential form while the app is rendering. Prefer the real field.
  if (!(await username.isVisible()) && await direct.isVisible()) {
    try { await direct.click({ timeout: 2500 }); }
    catch { await username.waitFor({ timeout: 15000 }); }
  }
  await username.fill(`di_${role}@thatcampus.com`, { timeout: 15000 });
  await page.getByLabel('Password', { exact: true }).fill(password, { timeout: 15000 });
  const workspace = responseTo(page, '/api/v1/workspace');
  await button(page, 'Sign in').click({ timeout: 15000 });
  console.log('Waiting for exact workspace', role);
  const manifest = await (await workspace).json();
  assert.equal(manifest.context.institution_id, fixture.schoolId);
  assert.equal(manifest.context.actor_user_id, fixture.actorUserIds[role]);
  session.manifest = manifest;
  await record('exact authenticated workspace', { role });
  console.log('Authenticated', role);
  return session;
}
async function get(session, path) {
  assert.ok(path.startsWith('/api/v1/'));
  const response = await session.context.request.get(origin + path);
  assert.equal(response.status(), 200, `${session.role} ${path}`);
  return response.json();
}
async function goto(session, href) {
  assert.ok(href.startsWith('/') && !href.startsWith('//'));
  console.log('Navigating', session.role, new URL(href, origin).pathname);
  await session.page.goto(origin + href, { waitUntil: 'domcontentloaded' });
}
async function capture(page, name, locator) {
  if (locator) { await locator.waitFor(); await locator.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })); await locator.waitFor({ state: 'visible' }); }
  await page.waitForTimeout(300);
  const dimensions = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth) }));
  assert.equal(dimensions.horizontalOverflow, 0, name + ' horizontal overflow');
  const element = locator ? await locator.evaluate(el => { const box = el.getBoundingClientRect(); const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2); return { visible: box.width > 0 && box.height > 0 && box.y >= 0 && box.bottom <= innerHeight && !!hit && (hit === el || el.contains(hit)), width: Math.round(box.width), height: Math.round(box.height) }; }) : undefined;
  if (element) assert.ok(element.visible, name + ' target is covered or clipped');
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' });
  report.screens.push({ name, route: page.url().slice(origin.length), ...dimensions, ...(element ? { target: element } : {}) });
  await save();
  console.log('Captured', name);
}
function attention(session, href) {
  const target = new URL(href, origin);
  const id = target.searchParams.get('attention_notification_id');
  if (id) expectWrite(session, `/api/v1/notifications/${id}/read/`, body => body?.opened_target === href);
}
async function openWork(session, id, searchText) {
  const page = session.page;
  const manifest = await get(session, '/api/v1/workspace');
  const item = manifest.work.items.find(row => row.href?.includes(id) || row.source?.id === id);
  assert.ok(item && item.direction !== 'waiting', `${session.role} requires exact actionable Work item ${id}`);
  attention(session, item.href);
  await goto(session, '/work');
  const search = page.getByLabel('Search work', { exact: true });
  if (searchText) await search.fill(searchText);
  let row = page.getByRole('button', { name: new RegExp(escape(item.title)) });
  if (await row.count() > 1 && item.subject_label) row = row.filter({ hasText: item.subject_label });
  if (await row.count() > 1 && item.detail) row = row.filter({ hasText: item.detail });
  await row.first().waitFor();
  await row.first().scrollIntoViewIfNeeded();
  assert.equal(await row.count(), 1, 'Work selection must resolve to one row');
  await capture(page, `${session.role}-${id.slice(0, 8)}-work`, row.first());
  await row.first().click({ timeout: 15000 });
  await page.waitForURL(url => url.pathname === new URL(item.href, origin).pathname && url.href.includes(id));
  await record('work opens expected owning record', { role: session.role, sourceId: id, href: item.href });
}
function priorWrite(role, path) { return prior?.nativeReceipt === roleReceipt.finishedAt && prior.writes?.some(entry => entry.role === role && entry.path === path); }
async function closeRole(session) {
  if (session.closed) return;
  session.closed = true;
  try {
    const csrf = (await session.context.cookies(origin)).find(cookie => cookie.name === 'csrftoken')?.value;
    const response = csrf ? await session.context.request.post(origin + '/api/v1/auth/logout/', { headers: { 'X-CSRFToken': csrf } }) : null;
    report.logouts.push({ role: session.role, status: response?.status() ?? null });
    if (response && response.status() >= 400) throw new Error(`${session.role} logout failed: ${response.status()}`);
  } finally { await session.context.close(); }
  await save();
}


try {
  const tamil = await openRole('student');
  const feeSurface = tamil.manifest.areas.find(area => area.key === 'fees')?.surfaces.find(surface => surface.href.includes(finance.personId));
  assert.ok(feeSurface, 'Own adult fee account must be discoverable');
  const ledger = await get(tamil, `${base}/fees/workspace/?person_id=${finance.personId}`);
  assert.equal(ledger.invoices.length, 2);
  const invoice = ledger.invoices.find(item => item.id === finance.invoiceId);
  assert.ok(invoice);
  assert.ok(ledger.invoices.every(item => (item.beneficiary?.person_id ?? item.person_id) === finance.personId));
  await goto(tamil, feeSurface.href);
  await Promise.race([
    tamil.page.getByText(invoice.reference, { exact: false }).first().waitFor(),
    tamil.page.getByText('This workspace is paused', { exact: true }).waitFor().then(() => { throw new Error('Authorized fee workspace remains paused'); }),
    tamil.page.getByText('This fee account is unavailable', { exact: true }).waitFor().then(() => { throw new Error('Authorized fee account unavailable'); }),
  ]);
  await capture(tamil.page, 'student-own-fee-ledger');
  const invoiceRow = button(tamil.page, new RegExp(escape(invoice.reference)));
  await invoiceRow.click({ timeout: 15000 });
  await tamil.page.waitForURL(url => url.searchParams.get('invoice_id') === finance.invoiceId);
  const plans = button(tamil.page, 'Payment plans and account access');
  await plans.waitFor(); await plans.click({ timeout: 15000 });
  const agreement = tamil.page.getByText('Agreed payment dates', { exact: true }).first();
  await agreement.waitFor(); await capture(tamil.page, 'student-approved-payment-plan', agreement);
  const arrangements = await get(tamil, `${base}/fees/arrangements/workspace/?person_id=${finance.personId}&invoice_id=${finance.invoiceId}`);
  assert.equal(arrangements.invoices[0]?.agreement?.state, 'active');
  assert.ok(arrangements.invoices[0].requests.some(item => item.id === finance.requestId && item.status === 'approved'));
  await record('own ledger and approved payment dates', { role: tamil.role, personId: finance.personId, invoiceId: finance.invoiceId });
  await closeRole(tamil);

  const jk = await openRole('jk_student');
  const noticePath = `/api/v1/notices/${notice.noticeId}`;
  const noticeScope = `?scope=self&person_id=${studentPerson.personId}`;
  const pendingBefore = await get(jk, noticePath + noticeScope);
  const exactPerson = body => body?.scope === 'self' && body.person_id === studentPerson.personId && !body.student_id;
  expectWrite(jk, noticePath + '/open', exactPerson);
  expectWrite(jk, noticePath + '/respond', body => exactPerson(body) && Number.isInteger(body.expected_revision) && typeof body.idempotency_key === 'string');
  if ((pendingBefore.recipient ?? pendingBefore.self_recipient)?.responded_at) {
    assert.ok(priorWrite(jk.role, noticePath + '/respond'), 'Notice was already acknowledged before this browser acceptance');
    await goto(jk, `/areas/messages/updates/${notice.noticeId}${noticeScope}`);
    report.writes.push({ role: jk.role, method: 'POST', path: noticePath + '/respond', retainedFromPriorRun: true });
  } else {
    await openWork(jk, notice.noticeId, 'Engineering mathematics tutorial preparation');
    const acknowledge = button(jk.page, 'Acknowledge');
    await capture(jk.page, 'jk-notice-pending-acknowledgement', acknowledge);
    const accepted = responseTo(jk.page, noticePath + '/respond', 'POST');
    await acknowledge.click({ timeout: 15000 }); await accepted; await save();
  }
  await jk.page.getByText('Acknowledged', { exact: true }).first().waitFor();
  await capture(jk.page, 'jk-notice-acknowledged');
  const noticeAfter = await get(jk, noticePath + noticeScope);
  assert.ok((noticeAfter.recipient ?? noticeAfter.self_recipient)?.responded_at, 'Exact recipient response not confirmed');
  assert.ok(!(await get(jk, '/api/v1/workspace')).work.items.some(item => item.href?.includes(notice.noticeId) && item.direction !== 'waiting'));
  await record('learner notice acknowledged and removed from actionable Work', { role: jk.role, noticeId: notice.noticeId });

  const policiesPath = `${base}/governance/policies/`;
  const currentPolicy = (await get(jk, policiesPath)).policies.find(item => item.id === policy.versionId);
  assert.ok(currentPolicy?.requires_acknowledgement);
  const acknowledgePath = `${base}/governance/policy-versions/${policy.versionId}/acknowledgements/`;
  expectWrite(jk, acknowledgePath, body => body?.acknowledgement_text === `I acknowledge that institution policy version ${currentPolicy.version} was presented to me.`);
  if (currentPolicy.acknowledgement_id) {
    assert.ok(priorWrite(jk.role, acknowledgePath), 'Policy was already acknowledged before this browser acceptance');
    await goto(jk, `/more/policies?policy=${currentPolicy.id}&policy_revision=${currentPolicy.revision}`);
    report.writes.push({ role: jk.role, method: 'POST', path: acknowledgePath, retainedFromPriorRun: true });
  } else {
    await openWork(jk, policy.versionId, currentPolicy.title);
    const acknowledge = button(jk.page, 'Acknowledge this version');
    await capture(jk.page, 'jk-policy-pending-acknowledgement', acknowledge);
    const accepted = responseTo(jk.page, acknowledgePath, 'POST');
    await acknowledge.click({ timeout: 15000 }); await accepted; await save();
  }
  await jk.page.getByText(/^Acknowledged /).first().waitFor();
  await capture(jk.page, 'jk-policy-acknowledged');
  assert.ok((await get(jk, policiesPath)).policies.find(item => item.id === policy.versionId).acknowledgement_id);
  assert.ok(!(await get(jk, '/api/v1/workspace')).work.items.some(item => item.href?.includes(policy.versionId) && item.direction !== 'waiting'));
  await record('learner policy acknowledged and removed from actionable Work', { role: jk.role, policyVersionId: policy.versionId });
  await closeRole(jk);

  const teacher = await openRole('jk_teacher');
  const refs = await get(teacher, `/api/v1/notices/references?scope=responsibility&school_id=${fixture.schoolId}`);
  const offering = refs.offerings.find(item => item.id === notice.courseId);
  assert.ok(offering && refs.audience_kinds.includes('offering_learners'));
  assert.ok(!refs.offerings.some(item => item.id === stage('TN-native-course-announcement').courseId));
  await goto(teacher, '/areas/messages/updates');
  await button(teacher.page, 'New update').click({ timeout: 15000 });
  const searchCourse = teacher.page.getByLabel('Find a course', { exact: true });
  await searchCourse.fill(offering.name);
  const courseBox = teacher.page.getByRole('checkbox', { name: `${offering.name} learners`, exact: true });
  await courseBox.click({ timeout: 15000 });
  const checkedCourse = teacher.page.getByRole('checkbox', { name: `${offering.name} learners`, exact: true, checked: true });
  await checkedCourse.waitFor({ timeout: 15000 });
  await teacher.page.getByText('Audience · 1 selected', { exact: true }).waitFor({ timeout: 15000 });
  await capture(teacher.page, 'jk-teacher-course-audience-picker', checkedCourse);
  await record('faculty current course audience selectable', { role: teacher.role, courseId: offering.id, otherCampusAbsent: true });
  await closeRole(teacher);

  const counsellor = await openRole('counsellor');
  const detailPath = `${base}/restricted-care/cases/${care.caseId}/`;
  const protectedDetail = await get(counsellor, detailPath);
  assert.equal(protectedDetail.case.learner_person_id, care.learnerId);
  assert.equal(protectedDetail.case.student_id, null);
  assert.equal(protectedDetail.case.care_kind, 'learner_wellbeing');
  assert.equal(protectedDetail.access.access_level, 'full');
  const careWork = (await get(counsellor, '/api/v1/workspace')).work.items.find(item => item.href?.includes(care.caseId));
  assert.ok(careWork?.direction === 'needs_me');
  attention(counsellor, careWork.href);
  await goto(counsellor, careWork.href);
  await record('protected Work uses neutral exact case link', { role: counsellor.role, caseId: care.caseId });
  const identity = counsellor.page.getByText(protectedDetail.case.subject_name, { exact: true }).first();
  await capture(counsellor.page, 'counsellor-exact-adult-learner', identity);
  await counsellor.page.getByText('Adult learner wellbeing', { exact: true }).waitFor();
  await capture(counsellor.page, 'counsellor-protected-wellbeing-case');
  await record('counsellor current assigned adult learner wellbeing', { role: counsellor.role, caseId: care.caseId, learnerId: care.learnerId });
  await closeRole(counsellor);
  assert.deepEqual(report.unexpectedOrigins, []);
  assert.deepEqual(report.unexpectedMutations, []);
  assert.deepEqual(report.apiErrors, []);
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.failure = String(error.message).split('\n')[0];
  console.error(error.stack);
  const session = sessions.findLast(item => item.page && !item.page.isClosed());
  if (session) await session.page.screenshot({ path: join(out, 'college-browser-failure.png'), animations: 'disabled' }).catch(() => {});
  process.exitCode = 1;
} finally {
  for (const session of sessions) {
    try { await closeRole(session); }
    catch (error) { report.status = 'failed'; report.failure ??= String(error.message); process.exitCode = 1; }
  }
  await browser.close(); report.finishedAt = new Date().toISOString(); await save();
}
