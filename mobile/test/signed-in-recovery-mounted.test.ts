import * as notificationTrail from '../src/lib/notification-trail';
import * as workspaceLabels from '../src/lib/workspace-labels';
import * as workspaceDayPresentation from '../src/lib/workspace-day-presentation';
import * as betaAvailability from '../src/lib/beta-availability';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as notificationPreferences from '../../packages/contracts/src/notification-preferences';
import * as workspaceContract from '../../packages/contracts/src/workspace-normalizer';
import * as scopePolicy from '../src/lib/scoped-read-policy';
import * as authEntry from '../src/auth/auth-entry';
import * as recovery from '../src/lib/workspace-work-recovery';
import * as attendance from '../src/lib/attendance-work-destination';
import * as onboardingPolicy from '../src/lib/onboarding-policy';
import * as nativeCampus from '../src/lib/native-campus';
import * as todayCampus from '../src/lib/today-campus';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
type Props = Record<string, any>;
const Box = ({ children }: Props) => React.createElement('div', null, children);
const Text = ({ children }: Props) => React.createElement('span', null, children);
const Action = ({ children, title, accessibilityLabel, onPress, disabled }: Props) =>
  React.createElement('button', { 'aria-label': accessibilityLabel, onClick: onPress, disabled }, title, children);
const components = {
  Page: ({ children, title, header }: Props) => React.createElement('main', null, header ?? React.createElement('h1', null, title), children),
  PageTitle: ({ title }: Props) => React.createElement('h1', null, title),
  Section: Box, ListGroup: Box, Row: Action, Button: Action, LinkButton: Action, Loading: () => 'Loading',
  Empty: ({ title, message }: Props) => React.createElement('p', null, title, ' ', message),
  Notice: ({ message }: Props) => React.createElement('p', null, message),
  SearchField: ({ value, onChangeText }: Props) => React.createElement('input', { value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChangeText(event.currentTarget.value) }),
  usePageScroll: () => () => {},
};
function load(name: string, dependencies: Props) {
  const exports: Props = {};
  const source = ts.transpileModule(readFileSync(new URL(`../src/features/${name}.tsx`, import.meta.url), 'utf8'),
    { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  runInNewContext(source, { exports, URL, URLSearchParams, require(id: string) {
    if (id.startsWith('phosphor-react-native/')) return { [id.split('/').at(-1)! + 'Icon']: () => null };
    const libs: Props = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
      'react-native': { View: Box, Text, Pressable: Action, ScrollView: Box, useWindowDimensions: () => ({ width: 393, height: 852 }), Platform: { OS: 'web' }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 } },
      '../ui/components': components, '../ui/theme': { useTheme: () => ({ colors: {} }) },
      '../lib/scoped-read-policy': scopePolicy, ...dependencies };
    assert.ok(id in libs, id);
    return libs[id];
  } });
  return exports[name];
}
async function mounted(run: (container: HTMLElement, render: (node: React.ReactNode) => Promise<void>) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as Props).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  try { await run(container, async node => { await act(async () => root.render(node)); }); }
  finally { await act(async () => root.unmount()); Object.assign(globalThis, previous); dom.window.close(); }
}

test('a notification source opens despite a failed acknowledgement and retained pages disappear only on access loss', async () => {
  const item = { id: 'informational', title: 'Open message', body: 'Current campus source', link: '/areas/messages/conversations',
    read_at: null, created_at: '2026-12-10T07:00:00Z', attention_eligible: false };
  const action = { ...item, id: 'attention', title: 'Open task', link: '/work/staff-leave?request=current', attention_eligible: true };
  let error: unknown = { status: 503 };
  const visited: string[] = [], requested: string[] = [];
  const Screen = load('NotificationsScreen', { '../lib/notification-trail':notificationTrail,
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'actor-a:campus-a', status: 'authenticated', environment: { mode: 'live' } }) },
    '../lib/web-push-notifications': {supportsWebPush:()=>false,webPushEnabled:async()=>false},
    '../lib/api-policy': { isInternalHref: (href: string) => href.startsWith('/') },
    '../lib/query': { useApi: () => ({}) },
    '../ui/DomainControls': { Disclosure: Box },
    '../../../packages/contracts/src/notification-preferences': notificationPreferences,

    '../lib/api': { captureApiContext: () => ({ assertCurrent() {} }), apiFetch: async (path: string) => { requested.push(path); throw Error('Acknowledgement failed'); } },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries() {} }), useInfiniteQuery: () => ({
      data: { pages: [{ results: [item, action], unread_count: 2 }] }, error, isError: Boolean(error), hasNextPage: true,
      isFetchNextPageError: true, isPending: false,
    }) },
  });
  await mounted(async (container, render) => {
    const view = () => render(React.createElement(Screen, { href: '/more/notifications', onNavigate: (href: string) => visited.push(href) }));
    await view();
    assert.match(container.textContent!, /Earlier updates could not load/);
    const click = async (label: string) => act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === label)!.click());
    await click('Open message');
    assert.deepEqual(visited, ['/areas/messages/conversations']);
    assert.deepEqual(requested, ['/api/v1/notifications/informational/read/']);
    await click('Open task');
    assert.equal(visited[1], '/work/staff-leave?request=current&attention_notification_id=attention');
    assert.equal(requested.length, 1);
    error = { status: 403 };
    await view();
    assert.doesNotMatch(container.textContent!, /Open message|Open task|Retry earlier updates/);
  });
});

test('notification switches use confirmed revisions and reconcile a lost response by reading', async () => {
  const preferencePath = '/api/v1/notifications/preferences/';
  let preferences = { revision: 0, editable: true, muted_categories: [] as string[] };
  const sent: { path: string; payload: unknown }[] = [];
  let reconciliations = 0;
  const Screen = load('NotificationsScreen', { '../lib/notification-trail':notificationTrail,
    'react-native': { View: Box, Text, Switch: ({ accessibilityLabel, value, disabled, onValueChange }: Props) =>
      React.createElement('button', { role: 'switch', 'aria-label': accessibilityLabel, 'aria-checked': value,
        disabled, onClick: () => onValueChange(!value) }) },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'actor-a:campus-a', status: 'authenticated', environment: { mode: 'simulation' } }) },
    '../lib/web-push-notifications': {supportsWebPush:()=>false,webPushEnabled:async()=>false},
    '../lib/api-policy': { isInternalHref: () => true },
    '../lib/query': { useApi: () => ({ data: preferences, refetch: async () => { reconciliations++; } }) },
    '../ui/DomainControls': { Disclosure: ({ children, title, expanded, onExpandedChange }: Props) =>
      React.createElement('div', null, React.createElement('button', { onClick: () => onExpandedChange(!expanded) }, title), children) },
    '../../../packages/contracts/src/notification-preferences': notificationPreferences,
    '../lib/api': { captureApiContext: () => ({ assertCurrent() {} }), apiFetch: async (path: string, init: RequestInit) => {
      sent.push({ path, payload: JSON.parse(String(init.body)) });
      preferences = { ...preferences, revision: 1, muted_categories: ['equipment_activity'] };
      throw new Error('Response lost after saving');
    } },
    '@tanstack/react-query': { useQueryClient: () => ({ invalidateQueries() {} }), useInfiniteQuery: () => ({
      data: { pages: [{ results: [], unread_count: 0 }] }, isPending: false,
    }) },
  });
  await mounted(async (container, render) => {
    const view = () => render(React.createElement(Screen, { href: '/more/notifications', onNavigate() {} }));
    const toggle = () => container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="Equipment loans and returns"]')!;
    await view();
    await act(async () => container.querySelector('button')!.click());
    assert.equal(toggle().getAttribute('aria-checked'), 'true');
    await act(async () => toggle().click());
    assert.deepEqual(sent, [{ path: preferencePath, payload: { expected_revision: 0, muted_categories: ['equipment_activity'] } }]);
    assert.equal(reconciliations, 1);
    assert.equal(toggle().getAttribute('aria-checked'), 'false');
    assert.match(container.textContent!, /could not be confirmed/);
    preferences = { ...preferences, editable: false };
    await view();
    assert.equal(toggle().disabled, true);
    assert.equal(sent.length, 1);
  });
});

test('Work retains matching cached content after a transport error, announces each child, and hides it after access loss', async () => {
  const work = (id: string, subject_label: string) => ({ id, subject_label, kind: 'request', urgency: 'normal',
    title: 'Review field trip consent', action_label: 'Review consent', href: `/areas/events/visit?student_id=${id}` });
  const manifest = { revision: 'r1', generated_at: '2026-12-10T07:00:00Z', context: { actor_user_id: 'guardian', institution_id: 'campus', time_zone: 'UTC', local_date: '2026-12-10', date_label: 'Thursday, 10 Dec 2026',
      environment: { kind: 'live', namespace_id: 'live:campus' } },
    today: { now: [], next: [{ id: "lesson", title: "Workshop", starts_at: "2026-12-10T09:00:00Z", ends_at: "2026-12-10T10:00:00Z", time_zone: "UTC" }], attention: { total: 2, overdue: 0, due_soon: 0 }, completed_automatically: [] },
    areas: [], more: { setup: [], other: [] },
    freshness: { state: 'current', as_of: '7:00 AM', source_revision: 'r1' }, work: { total: 2, items: [work('a', 'Alex'), work('b', 'Jordan')] } };
  let error: unknown = { status: 503 };
  let locale: string | null = null;
  const Screen = load('WorkspaceScreen', { '../ui/NotificationTrail': { AttentionDot:()=>null, useNotificationTrail:()=>({count:()=>0}) }, '../lib/beta-availability': betaAvailability, '../lib/workspace-labels': workspaceLabels, '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale, weekStart: null }) },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'guardian' }, schoolId: 'campus', scopeKey: 'family', environment: { mode: 'live' } }) },
    '../lib/query': { useApi: () => ({ data: manifest, error, isError: Boolean(error), isPending: false, refetch() {} }) },
    '../auth/auth-entry': authEntry, '../lib/workspace-work-recovery': recovery, '../lib/attendance-work-destination': attendance,
    '../lib/onboarding-policy': onboardingPolicy, '../lib/workspace-day-presentation': workspaceDayPresentation,
    '../lib/native-campus': nativeCampus, '../lib/today-campus': todayCampus, './campus/TodayCampusOverview': { TodayCampusOverview: Box, TodayCampusTrigger: Action },
    '../../../packages/contracts/src/workspace-normalizer': workspaceContract,
    '../ui/Motion': { MotionModal: Box }, '@react-native-community/datetimepicker': () => null,
    'react-native-safe-area-context': { SafeAreaProvider: Box, SafeAreaView: Box }, '../ui/DomainControls': { ControlButton: Action, ChoiceMenu: Action, Disclosure: Box },
    '../ui/BackNavigation': { ScreenBack: Action }, '../ui/CampusFilter': { CampusFilter: () => null },
    '../ui/WorkspaceCampusContext': { useWorkspaceCampusView: () => ({}) }, '../ui/Icon': { Icon: () => null, iconForDestination: () => '' },
    '../ui/theme-tokens': { themeRadii: {} },
  });
  await mounted(async (container, render) => {
    const view = () => render(React.createElement(Screen, { view: 'work', onNavigate() {} }));
    await view();
    assert.match(container.textContent!, /last confirmed campus view/);
    const labels = [...container.querySelectorAll('[aria-label]')].map(el => el.getAttribute('aria-label')!);
    assert.ok(labels.some(label => label.includes('Review field trip consent') && label.includes('Alex')));
    assert.ok(labels.some(label => label.includes('Review field trip consent') && label.includes('Jordan')));
    error = { status: 403 };
    await view();
    assert.match(container.textContent!, /Your workspace could not be opened/);
    assert.doesNotMatch(container.textContent!, /Alex|Jordan|Review field trip consent/);
    error = null;
    locale = 'en-US';
    const today = () => render(React.createElement(Screen, { view: 'today', onNavigate() {} }));
    await today();
    assert.match(container.textContent!, /Thursday, Dec 10, 2026/);
    locale = 'en-GB';
    await today();
    assert.match(container.textContent!, /9:00–10:00|09:00–10:00/);

  });
});
