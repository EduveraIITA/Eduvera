import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// Read-only promotion acceptance for the dedicated fictional sales application.
// Every domain operation is blocked, including notice opening or acknowledgement.
const origin = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';
const expectedRelease = process.env.INSTITUTE_EXPECTED_RELEASE;
assert.match(expectedRelease ?? '', /^[a-f0-9]{40}$/);
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '.runtime/sales-demo-institute');
const candidateReceipt = process.env.INSTITUTE_CANDIDATE_RECEIPT;
assert.ok(candidateReceipt, 'Supply the verified candidate college receipt');
const out = resolve(process.env.INSTITUTE_EVIDENCE_DIR ?? 'artifacts/sales-demo-institute/college-completion/live');
const readJson = async path => JSON.parse(await readFile(path, 'utf8'));
const [fixture, catalogue, candidate] = await Promise.all([
  readJson(join(state, 'foundation.json')), readJson(join(state, 'pin-catalog.json')), readJson(resolve(candidateReceipt)),
]);
assert.equal(fixture.schoolId, '8df0e834-9660-4815-a322-d501bf677346');
assert.equal(candidate.release, expectedRelease);
assert.equal(candidate.status, 'passed');
const stage = name => {
  const item = candidate.stages[name];
  assert.equal(item?.status, 'passed', name);
  return item.value;
};
const finance = stage('TN-adult-invoice-and-instalment');
const policy = stage('policy-college_health_safety');
assert.equal(policy.learnerAcknowledged, true);
const release = await fetch(origin + '/releasez', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
assert.equal(release.status, 200);
assert.equal((await release.json()).release_sha, expectedRelease);
const ready = await fetch(origin + '/readyz', { redirect: 'manual', signal: AbortSignal.timeout(15000) });
assert.equal(ready.status, 200);
assert.equal((await ready.json()).status, 'ready');
const pin = (await readFile(resolve(process.env.INSTITUTE_PIN_FILE ?? join(state, 'pin')), 'utf8')).trim();
assert.match(pin, /^\d{4}$/);
await mkdir(out, { recursive: true });
const reportPath = join(out, 'college-hosted-browser-receipt.json');
const report = { origin, expectedRelease, candidateReceiptFinishedAt: candidate.finishedAt, startedAt: new Date().toISOString(), status: 'running', viewport: { width: 393, height: 852 }, checks: [], screens: [], authRequests: [], apiErrors: [], pageErrors: [], unexpectedOrigins: [], unexpectedMutations: [], logouts: [] };
const save = () => writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
await save();
console.log('Verified promoted release and candidate receipt');
const pw = createRequire(process.env.INSTITUTE_PLAYWRIGHT_PACKAGE ?? '/Users/abhishekyadav/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json')('playwright');
const browser = await pw.chromium.launch({ executablePath: process.env.INSTITUTE_CHROME_EXECUTABLE ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const authPaths = new Set(['/api/v1/auth/sales-demo/unlock/', '/api/v1/auth/sales-demo/login/', '/api/v1/auth/active-school/', '/api/v1/auth/logout', '/api/v1/auth/logout/']);
const contexts = [];
let lastSelectionAt = 0;
const base = `/api/v1/schools/${fixture.schoolId}`;
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const button = (page, label) => page.getByRole('button', { name: label, exact: typeof label === 'string' }).first();
const expectedResponse = (page, path, method) => page.waitForResponse(response => new URL(response.url()).pathname.replace(/\/$/, '') === path.replace(/\/$/, '') && response.request().method() === method && response.status() === 200, { timeout: 90000 });
async function check(name, fields) { report.checks.push({ check: name, ...fields }); await save(); console.log('Verified', name); }
async function capture(page, name, target) {
  if (target) { await target.waitFor(); await target.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })); }
  await page.waitForTimeout(250);
  const dimensions = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - innerWidth) }));
  assert.equal(dimensions.horizontalOverflow, 0, name);
  const hit = target ? await target.evaluate(el => { const bounds = el.getBoundingClientRect(); const at = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2); return bounds.width > 0 && bounds.height > 0 && bounds.top >= 0 && bounds.bottom <= innerHeight && !!at && (at === el || el.contains(at)); }) : undefined;
  if (hit !== undefined) assert.ok(hit, name + ' target is covered or clipped');
  await page.screenshot({ path: join(out, `${name}.png`), animations: 'disabled' });
  report.screens.push({ name, route: page.url().slice(origin.length), ...dimensions, ...(hit !== undefined ? { targetVisible: hit } : {}) });
  await save(); console.log('Captured', name);
}
async function openRole(role) {
  console.log('Opening hosted role', role);
  const context = await browser.newContext({ viewport: report.viewport, hasTouch: true, isMobile: true, locale: 'en-IN', colorScheme: 'light' });
  const session = { context, role, page: null, closed: false };
  contexts.push(session);
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin && !['blob:', 'data:'].includes(url.protocol)) { report.unexpectedOrigins.push(url.origin); return route.abort(); }
    if (url.pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      if (request.method() !== 'POST' || !authPaths.has(url.pathname)) {
        report.unexpectedMutations.push({ role, method: request.method(), path: url.pathname });
        return route.abort();
      }
      report.authRequests.push({ role, method: request.method(), path: url.pathname });
    }
    return route.continue();
  });
  const page = session.page = await context.newPage();
  page.setDefaultTimeout(60000);
  page.on('pageerror', error => report.pageErrors.push({ role, message: error.message }));
  page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/') && response.status() >= 400) report.apiErrors.push({ role, path: url.pathname, status: response.status() }); });
  await page.goto(origin + '/login', { waitUntil: 'domcontentloaded' });
  const field = page.getByLabel('Sales PIN', { exact: true });
  await field.waitFor();
  const unlock = expectedResponse(page, '/api/v1/auth/sales-demo/unlock/', 'POST');
  await field.fill(pin, { timeout: 15000 });
  await button(page, 'Continue').click({ timeout: 15000 });
  const payload = await (await unlock).json();
  assert.equal(payload.demos.length, 3);
  for (const slot of catalogue) {
    const actual = payload.demos.find(value => value.id === slot.id);
    assert.ok(actual?.available);
    assert.deepEqual(actual.accounts.map(account => account.id).sort(), slot.accounts.map(account => account.id).sort());
  }
  await page.getByText('Choose a demo', { exact: true }).waitFor();
  for (const label of ['Coaching centre', 'School', 'Engineering institute']) assert.equal(await button(page, new RegExp('^' + label + '(?:,|$)', 'i')).isDisabled(), false);
  if (role === 'student') await capture(page, 'sales-demo-chooser');
  await button(page, /^Engineering institute(?:,|$)/i).click({ timeout: 15000 });
  await page.getByText('Choose an account', { exact: true }).waitFor();
  const selection = catalogue.find(item => item.id === 'engineering');
  const account = selection.accounts.find(item => item.id === role);
  assert.ok(account);
  const remainingSelectionPace = 7000 - (Date.now() - lastSelectionAt);
  if (remainingSelectionPace > 0) await new Promise(resolve => setTimeout(resolve, remainingSelectionPace));
  const workspace = expectedResponse(page, '/api/v1/workspace', 'GET');
  lastSelectionAt = Date.now();
  await button(page, new RegExp('^' + escape(account.label) + '(?:,|$)')).click({ timeout: 15000 });
  const manifest = await (await workspace).json();
  assert.equal(manifest.context.institution_id, fixture.schoolId);
  assert.equal(manifest.context.actor_user_id, fixture.actorUserIds[role]);
  session.manifest = manifest;
  await check('actual sales PIN and exact authenticated workspace', { role, institutionId: fixture.schoolId });
  return session;
}
async function get(session, path) {
  assert.ok(path.startsWith('/api/v1/') && !path.includes('//'));
  const response = await session.context.request.get(origin + path, { timeout: 90000, maxRedirects: 0 });
  assert.equal(response.status(), 200, `${session.role} ${path}`);
  return response.json();
}
async function goto(session, href) {
  assert.ok(href.startsWith('/') && !href.startsWith('//'));
  console.log('Navigating', session.role, new URL(href, origin).pathname);
  await session.page.goto(origin + href, { waitUntil: 'domcontentloaded' });
}
async function closeRole(session) {
  if (session.closed) return;
  session.closed = true;
  try {
    const csrf = (await session.context.cookies(origin)).find(cookie => cookie.name === 'csrftoken')?.value;
    assert.ok(csrf, 'Signed-in browser CSRF binding missing');
    const response = await session.context.request.post(origin + '/api/v1/auth/logout/', { headers: { 'X-CSRFToken': csrf }, timeout: 20000, maxRedirects: 0 });
    report.logouts.push({ role: session.role, status: response.status() });
    assert.equal(response.status(), 204);
  } finally { await session.context.close(); }
  await save();
}
try {
  const student = await openRole('student');
  const feeSurface = student.manifest.areas.find(area => area.key === 'fees')?.surfaces.find(surface => surface.href.includes(finance.personId));
  assert.ok(feeSurface, 'Own finance account source is absent');
  const ownLedger = await get(student, `${base}/fees/workspace/?person_id=${finance.personId}`);
  assert.equal(ownLedger.invoices.length, 2);
  assert.ok(ownLedger.invoices.every(item => (item.beneficiary?.person_id ?? item.person_id) === finance.personId));
  const invoice = ownLedger.invoices.find(item => item.id === finance.invoiceId);
  assert.ok(invoice);
  await goto(student, feeSurface.href);
  const invoiceRow = button(student.page, new RegExp(escape(invoice.reference)));
  await Promise.race([
    invoiceRow.waitFor(),
    student.page.getByText('This workspace is paused', { exact: true }).waitFor().then(() => { throw new Error('Authorized fee workspace is paused'); }),
    student.page.getByText('This fee account is unavailable', { exact: true }).waitFor().then(() => { throw new Error('Authorized fee account unavailable'); }),
  ]);
  await capture(student.page, 'hosted-own-fee-ledger', invoiceRow);
  await invoiceRow.click({ timeout: 15000 });
  await student.page.waitForURL(url => url.searchParams.get('invoice_id') === finance.invoiceId);
  const disclosure = button(student.page, 'Payment plans and account access');
  await disclosure.waitFor(); await disclosure.click({ timeout: 15000 });
  const agreement = student.page.getByText('Agreed payment dates', { exact: true }).first();
  await agreement.waitFor();
  await capture(student.page, 'hosted-approved-payment-plan', agreement);
  const arrangements = await get(student, `${base}/fees/arrangements/workspace/?person_id=${finance.personId}&invoice_id=${finance.invoiceId}`);
  assert.equal(arrangements.invoices[0]?.agreement?.state, 'active');
  assert.ok(arrangements.invoices[0].requests.some(item => item.id === finance.requestId && item.status === 'approved'));
  await check('own adult ledger and approved payment plan', { role: 'student', invoiceId: finance.invoiceId });
  const policies = await get(student, `${base}/governance/policies/`);
  const safety = policies.policies.find(item => item.id === policy.versionId);
  assert.ok(safety?.requires_acknowledgement && safety.acknowledgement_id);
  assert.ok(!student.manifest.work.items.some(item => item.href?.includes(safety.id) && item.direction !== 'waiting'));
  await goto(student, '/more/policies');
  const row = button(student.page, new RegExp(escape(safety.title)));
  await row.waitFor(); await row.click({ timeout: 15000 });
  await student.page.waitForURL(url => url.searchParams.get('policy') === safety.id);
  const acknowledged = student.page.getByText(/^Acknowledged /).first();
  await acknowledged.waitFor();
  await capture(student.page, 'hosted-safety-policy-acknowledged', acknowledged);
  await check('published and already acknowledged exact college policy visible; no actionable Work', { role: 'student', policyVersionId: safety.id });
  await closeRole(student);
  if (process.env.INSTITUTE_INCLUDE_COUNSELLOR === '1') {
    const care = stage('JK-protected-adult-person-link');
    const counsellor = await openRole('counsellor');
    const detail = await get(counsellor, `${base}/restricted-care/cases/${care.caseId}/`);
    assert.equal(detail.case.learner_person_id, care.learnerId);
    assert.equal(detail.case.student_id, null);
    assert.equal(detail.case.care_kind, 'learner_wellbeing');
    assert.equal(detail.access.access_level, 'full');
    const item = counsellor.manifest.work.items.find(work => work.href?.includes(care.caseId) && work.direction === 'needs_me');
    assert.ok(item);
    await goto(counsellor, item.href);
    const purpose = counsellor.page.getByText('Adult learner wellbeing', { exact: true });
    await purpose.waitFor();
    await capture(counsellor.page, 'hosted-adult-wellbeing-case', purpose);
    await check('counsellor exact protected adult learner case visible', { role: 'counsellor', caseId: care.caseId });
    await closeRole(counsellor);
  }
  assert.deepEqual(report.unexpectedOrigins, []);
  assert.deepEqual(report.unexpectedMutations, []);
  assert.deepEqual(report.apiErrors, []);
  assert.deepEqual(report.pageErrors, []);
  report.status = 'passed';
} catch (error) {
  report.status = 'failed'; report.failure = String(error.message).split('\n')[0];
  console.error(error.stack);
  const last = contexts.findLast(item => item.page && !item.page.isClosed());
  if (last) await last.page.screenshot({ path: join(out, 'college-hosted-browser-failure.png'), animations: 'disabled' }).catch(() => {});
  process.exitCode = 1;
} finally {
  for (const session of contexts) {
    try { await closeRole(session); }
    catch (error) { report.status = 'failed'; report.failure ??= String(error.message); process.exitCode = 1; }
  }
  await browser.close(); report.finishedAt = new Date().toISOString(); await save();
}
