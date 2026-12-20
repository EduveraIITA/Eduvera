import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { ApiError, BrowserCookieUnavailableError, createCampusApiClient } from '../src/lib/api-client';
import { browserAuthMutation } from '../src/auth/web-auth-mutation';
import { createBrowserSessionController } from '../src/auth/web-session-controller';
import { createPublicFormLease } from '../src/auth/public-form-operation';
import { SALES_DEMO_ORIGIN, CAMPUS_WEB_ORIGIN } from '../src/auth/sales-demo-origin';
import { confirmedSalesDemoUnlock, confirmedSalesDemoSelection, salesDemoEntryOrigin, salesPinInput, salesDemoRoleLabels, type SalesDemoSelection } from '../src/auth/sales-demo-auth';
import type { SessionState } from '../src/auth/session-types';

const require = createRequire(import.meta.url);
const syntheticGrant = 'synthetic-one-time-grant';
const candidate = (expiry = Date.now() + 120_000) => ({
  grant: syntheticGrant, expires_at: new Date(expiry).toISOString(),
  demos: [
    { id: 'coaching', label: 'Coaching centre', available: true, accounts: [{ id: 'coaching-owner', label: 'Demo owner', role: 'admin' }, { id: 'coaching-teacher', label: 'Demo teacher', role: 'staff' }, { id: 'coaching-student', label: 'Student', role: 'student' }, { id: 'coaching-guardian', label: 'guardian', role: 'guardian' }] },
    { id: 'school', label: 'School', available: false, accounts: [] },
    { id: 'engineering', label: 'Engineering institute', available: false, accounts: [] },
  ],
});
const selection: SalesDemoSelection = { grant: syntheticGrant, demo_id: 'coaching', account_id: 'coaching-teacher' };

test('missing browser cookie is refreshed once without dispatching an unprotected PIN', async () => {
  for (const recovered of [true, false]) {
    let reads = 0, posts = 0;
    const api = createCampusApiClient({ origin: SALES_DEMO_ORIGIN, cookieSession: { readCsrfToken: () => recovered && reads >= 2 ? 'fixture-csrf' : null }, fetcher: async (url, init) => {
      if (url.endsWith('/csrf/')) reads++;
      else { posts++; assert.equal(new Headers(init.headers).get('X-CSRFToken'), 'fixture-csrf'); }
      return new Response(JSON.stringify(candidate()), { headers: {'content-type':'application/json'} });
    } });
    const outcome = browserAuthMutation(api, '/api/v1/auth/sales-demo/unlock/', { pin: '0012' });
    if (recovered) await outcome;
    else await assert.rejects(outcome, BrowserCookieUnavailableError);
    assert.equal(reads, 2);
    assert.equal(posts, recovered ? 1 : 0);
  }
});

test('sales PIN entry is exact-origin or loopback-development only, with four ASCII digits', () => {
  assert.equal(salesDemoEntryOrigin(SALES_DEMO_ORIGIN), true);
  assert.equal(salesDemoEntryOrigin(CAMPUS_WEB_ORIGIN), false);
  assert.equal(salesDemoEntryOrigin(CAMPUS_WEB_ORIGIN, true), false);
  assert.equal(salesDemoEntryOrigin(SALES_DEMO_ORIGIN + ':8443'), false);
  assert.equal(salesDemoEntryOrigin('https://127.0.0.1:8082', true), true);
  assert.equal(salesDemoEntryOrigin('https://127.0.0.1:8082'), false);
  assert.equal(salesDemoEntryOrigin('https://not-a-sales.example.test', true), false);
  assert.equal(salesPinInput('x12 34 56'), '1234');
  assert.equal(salesPinInput('0012'), '0012');
});

test('sales PIN catalogue rejects expired, duplicate and unavailable-account wire data and binds exact selection echo', () => {
  const value = candidate();
  assert.deepEqual(confirmedSalesDemoUnlock(value).demos.map(d => d.id), ['coaching', 'school', 'engineering']);
  assert.throws(() => confirmedSalesDemoUnlock(candidate(Date.now() - 1)));
  assert.throws(() => confirmedSalesDemoUnlock({ ...value, demos: [value.demos[0], value.demos[0], value.demos[2]] }));
  assert.throws(() => confirmedSalesDemoUnlock({ ...value, demos: [value.demos[0], { ...value.demos[1], accounts: value.demos[0]!.accounts }, value.demos[2]] }));
  assert.throws(() => confirmedSalesDemoUnlock({ ...value, demos: [{ ...value.demos[0], accounts: [value.demos[0]!.accounts[0], value.demos[0]!.accounts[0]] }, value.demos[1], value.demos[2]] }));
  const response = { sales_demo_selection: { demo_id: 'coaching', account_id: 'coaching-teacher' }, public_demo: false };
  assert.doesNotThrow(() => confirmedSalesDemoSelection(response, selection));
  assert.throws(() => confirmedSalesDemoSelection({ ...response, sales_demo_selection: { demo_id: 'school', account_id: 'someone-else' } }, selection));
  assert.throws(() => confirmedSalesDemoSelection({ ...response, mfa_required: true }, selection));
  assert.throws(() => confirmedSalesDemoSelection({ ...response, public_demo: true }, selection));
});

function browserFixture(origin = SALES_DEMO_ORIGIN, options: { wrongEcho?: boolean; badPin?: boolean } = {}) {
  const calls: Array<{ pathname: string; method: string; body: unknown; csrf: string | null }> = [];
  const states: SessionState[] = [];
  const user = { id: 'exact-actor', username: 'demo-teacher', email: 'fixture@example.test', first_name: 'Demo', last_name: 'Teacher', display_name: 'Demo teacher', active_school_id: 'school-1' };
  const environment = { mode: 'live', institution_id: 'school-1', namespace_id: 'live:school-1' };
  let signedIn = false, expired = 0;
  const api = createCampusApiClient({ origin, cookieSession: { readCsrfToken: () => 'fixture-csrf' }, fetcher: async (url, init) => {
    const pathname = new URL(url).pathname;
    calls.push({ pathname, method: init.method ?? 'GET', body: typeof init.body === 'string' ? JSON.parse(init.body) : null, csrf: new Headers(init.headers).get('X-CSRFToken') });
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (pathname.endsWith('/csrf/')) return reply({});
    if (pathname.endsWith('/sales-demo/unlock/')) return options.badPin ? reply({ error: { detail: 'Invalid PIN' } }, 401) : reply(candidate());
    if (pathname.endsWith('/sales-demo/login/')) { signedIn = true; return reply({ user, public_demo: false, sales_demo_selection: { demo_id: 'coaching', account_id: options.wrongEcho ? 'coaching-owner' : 'coaching-teacher' } }); }
    if (pathname.endsWith('/logout/')) { signedIn = false; return new Response(null,{status:204}); }
    if (pathname.endsWith('/session/')) return reply(signedIn ? { authenticated: true, user, execution_environment: environment } : { authenticated: false, user: null });
    if (pathname.endsWith('/me/')) return reply({ user, memberships: [{ id: 'member', school_id: 'school-1', school_name: 'Demo', role: 'staff' }], execution_environment: environment });
    throw new Error('Unexpected request ' + pathname);
  } });
  const controller = createBrowserSessionController({ api, onState: state => states.push(state), clearQueries() {}, isExplicitlyLoggedOut: () => false, markExplicitlyLoggedOut() {}, announceChange() {} });
  api.setApiCallbacks(() => { expired++; controller.expire(); }, () => {});
  return { controller, calls, states, expired: () => expired };
}

test('browser uses CSRF-protected sales ceremonies and the normal authenticated session verification', async () => {
  const f = browserFixture(); await f.controller.refresh();
  const grant = await f.controller.unlockSalesDemo('0012', () => {});
  assert.equal(grant.grant, syntheticGrant);
  assert.equal(f.states.at(-1)?.status, 'anonymous');
  await f.controller.enterSalesDemo(selection, () => {});
  assert.equal(f.states.at(-1)?.user?.id, 'exact-actor');
  assert.equal(f.states.at(-1)?.status, 'authenticated');
  const authCalls = f.calls.filter(call => call.pathname.includes('/sales-demo/'));
  assert.deepEqual(authCalls.map(call => call.body), [{ pin: '0012' }, selection]);
  assert.ok(authCalls.every(call => call.method === 'POST' && call.csrf === 'fixture-csrf'));
  assert.deepEqual(f.calls.slice(-2).map(call => call.pathname), ['/api/v1/auth/session/', '/api/v1/auth/me/']);
});

test('PIN refusal is an anonymous ceremony, wrong echo never installs a session, and customer origin refuses the action', async () => {
  const bad = browserFixture(SALES_DEMO_ORIGIN, { badPin: true }); await bad.controller.refresh();
  await assert.rejects(bad.controller.unlockSalesDemo('0001', () => {}), (error: unknown) => error instanceof ApiError && error.status === 401);
  assert.equal(bad.expired(), 0);
  assert.equal(bad.states.at(-1)?.status, 'anonymous');
  const wrong = browserFixture(SALES_DEMO_ORIGIN, { wrongEcho: true }); await wrong.controller.refresh();
  await assert.rejects(wrong.controller.enterSalesDemo(selection, () => {}), /selected demo account/);
  assert.equal(wrong.states.at(-1)?.status, 'anonymous');
  assert.ok(!wrong.calls.some(call => call.pathname.endsWith('/me/')));
  assert.equal(wrong.calls.at(-1)?.pathname, '/api/v1/auth/logout/');
  const customer = browserFixture(CAMPUS_WEB_ORIGIN); await customer.controller.refresh();
  assert.throws(() => customer.controller.unlockSalesDemo('0012', () => {}), /dedicated Sales demo/);
  assert.ok(!customer.calls.some(call => call.pathname.includes('/sales-demo/')));
});

test('mounted sales flow waits for a PIN, exposes unavailable slots, signs selected account only and clears departed grants', async () => {
  const { JSDOM } = require('jsdom'), dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = require('react-dom/client');
  let pinField: { value: string; onChangeText(value: string): void; secureTextEntry: boolean; autoComplete: string; style?: { letterSpacing?: number } } | undefined;
  const reached: SalesDemoSelection[] = [], pins: string[] = [];
  let background: ((status: string) => void) | undefined;
  let configReads = 0, manual = 0;
  let delayedUnlock: Promise<ReturnType<typeof confirmedSalesDemoUnlock>> | null = null;
  let refusal: Error | null = null;
  const Box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const Button = ({ title, onPress, disabled, busy }: { title: string; onPress: () => void; disabled?: boolean; busy?: boolean }) => React.createElement('button', { onClick: onPress, disabled: disabled || busy }, title);
  const moduleFile = join(dirname(fileURLToPath(import.meta.url)), '../src/auth/SalesPinFlow.tsx');
  const exports: Record<string, unknown> = {};
  const code = ts.transpileModule(readFileSync(moduleFile, 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': {
      AppState: { currentState: 'active', addEventListener: (_type: string, onChange: typeof background) => { background = onChange; return { remove() { background = undefined; } }; } },
      Pressable: ({ children, onPress, disabled, accessibilityLabel }: React.PropsWithChildren<{ onPress(): void; disabled?: boolean; accessibilityLabel?: string }>) => React.createElement('button', { onClick: onPress, disabled, 'aria-label': accessibilityLabel }, children),
      StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 }, Text: Box, View: Box,
    },
    '../lib/api': { apiFetch: async (pathname: string) => { assert.equal(pathname, '/api/v1/auth/sales-demo-config/'); configReads++; return { enabled: true }; } },
    '../lib/api-client': { ApiError, BrowserCookieUnavailableError }, '../ui/components': { Button, Field: (props: typeof pinField) => { pinField = props; return React.createElement('span', null, 'Sales PIN'); }, Notice: ({message}:{message:string}) => React.createElement('p',null,message) },
    '../ui/Icon': { Icon: () => null }, '../ui/theme': { useTheme: () => ({ colors: {} }) },
    './public-form-operation': { createPublicFormLease }, './sales-demo-auth': { salesPinInput, salesDemoRoleLabels },
  };
  runInNewContext(code, { exports, Date, Error, setTimeout, clearTimeout, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } }, { filename: moduleFile });
  const Flow = exports.SalesPinFlow as React.ComponentType<Record<string, unknown>>, root = createRoot(dom.window.document.getElementById('root'));
  const props = { entryKey: 'scope', focused: true, unlock: async (pin: string, assertCurrent: () => void) => { assertCurrent(); pins.push(pin); if(refusal) throw refusal; return delayedUnlock ?? confirmedSalesDemoUnlock(candidate()); },
    enter: async (value: SalesDemoSelection, assertCurrent: () => void) => { assertCurrent(); reached.push(value); }, onManual: () => { manual++; }, onUnavailable: () => { throw Error('Expected enabled config'); }, onBusyChange: () => {} };
  const button = (title: string) => [...dom.window.document.querySelectorAll('button')].find(node => node.textContent === title || node.getAttribute('aria-label') === title);
  const click = async (title: string) => { const node = button(title); assert.ok(node, title); assert.equal(node.disabled, false); await act(async () => node.click()); };
  try {
    await act(async () => root.render(React.createElement(Flow, props)));
    assert.equal(configReads, 1); assert.equal(pinField?.secureTextEntry, true); assert.equal(pinField?.autoComplete, 'off'); assert.equal(pinField?.style?.letterSpacing ?? 0, 0);
    assert.equal(button('Continue')?.disabled, true);
    for (const remaining of [2, 1]) {
      refusal = new ApiError('Invalid PIN', 401, {error:{fields:{attempts_remaining:remaining}}});
      await act(async () => pinField?.onChangeText('1111')); await click('Continue');
      assert.ok(dom.window.document.body.textContent?.includes(`The PIN did not match. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`));
      assert.equal(pinField?.value, '');
      assert.equal(button('Coaching centre'), undefined);
    }
    refusal = new ApiError('Locked',429,{error:{code:'sales_pin_locked',fields:{retry_after_seconds:899}}});
    await act(async () => pinField?.onChangeText('1111')); await click('Continue');
    assert.match(dom.window.document.body.textContent ?? '', /Too many PIN attempts\. Try again in 15 minutes\./);
    assert.equal(pinField?.value, '');
    assert.equal(button('Coaching centre'), undefined);
    refusal = new ApiError('Too many requests',429);
    await act(async () => pinField?.onChangeText('0012')); await click('Continue');
    assert.match(dom.window.document.body.textContent ?? '', /Too many PIN attempts\. Try again later\./);
    refusal = null;
    await act(async () => pinField?.onChangeText('0012')); await click('Continue');
    assert.deepEqual(pins, ['1111', '1111', '1111', '0012', '0012']); assert.equal(reached.length, 0);
    assert.equal(button('School, Coming soon')?.disabled, true); assert.equal(button('Engineering institute, Coming soon')?.disabled, true);
    await click('Coaching centre'); assert.equal(reached.length, 0); assert.ok(button('Demo teacher, Staff'));
    assert.equal(button('Student')?.textContent, 'Student');
    assert.equal(button('Student')?.getAttribute('aria-label'), 'Student');
    assert.equal(button('guardian')?.textContent, 'guardian');
    assert.equal(button('guardian')?.getAttribute('aria-label'), 'guardian');
    assert.equal(button('Student, Student'), undefined);
    assert.equal(button('guardian, Guardian'), undefined);
    await act(async () => background?.('background')); await act(async () => background?.('active'));
    assert.equal(pinField?.value, ''); assert.equal(button('Continue')?.disabled, true); assert.equal(button('Demo teacher, Staff'), undefined);
    let resolveDelayed!: (value: ReturnType<typeof confirmedSalesDemoUnlock>) => void;
    delayedUnlock = new Promise(resolve => { resolveDelayed = resolve; });
    await act(async () => pinField?.onChangeText('0012')); await click('Continue');
    await act(async () => root.render(React.createElement(Flow, {...props, focused: false})));
    await act(async () => resolveDelayed(confirmedSalesDemoUnlock(candidate())));
    await act(async () => root.render(React.createElement(Flow, props)));
    assert.equal(button('Coaching centre'), undefined, 'Late PIN result cannot restore a departed grant.');
    delayedUnlock = null;
    await act(async () => pinField?.onChangeText('0012')); await click('Continue'); await click('Coaching centre'); await click('Demo teacher, Staff');
    assert.deepEqual(JSON.parse(JSON.stringify(reached)), [selection]);
    assert.equal(manual, 0);
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});
