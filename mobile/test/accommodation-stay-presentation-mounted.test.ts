import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, type ComponentType, type CSSProperties, type PropsWithChildren } from 'react';
import ts from 'typescript';
import type { AccommodationPage, AccommodationRoom, StayRecord } from '../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import { countLabel, workspaceDateLabel } from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };

const instant = '2027-01-01T02:10:00Z';
const room = 'North campus · Residential wing · Second floor · Nila Room';
const pagination = { page: 1, page_size: 20, total: 1 };
const stay: StayRecord = {
  id: 'stay-fixture', revision: 3, state: 'accepted', arrangement_basis: 'coordinator_allocation',
  resident: { id: 'learner', label: 'Anaya Das' }, coordinator: { id: 'coordinator', label: 'Mira Rao' }, recorder: { id: 'recorder', label: 'Ravi Das' },
  room: { id: 'room', label: 'Nila Room' }, room_location_label: room, place: { id: 'bed', label: 'Bed 1' },
  planned_starts_at: instant, planned_ends_at: '2027-01-05T10:00:00Z', proposed_ends_at: null,
  actual_move_in_at: instant, actual_move_out_at: null, overstayed: false, updated_at: instant,
  instructions: 'Collect the key from reception.', origin_space: null, origin_note: '', destination_space: null, destination_note: '',
  repair: null, access_mode: 'no_tracked_item', access_loans: [], access_settled: true, route_unavailable: false, recovery_only: false,
  allowed_actions: { accept: false, decline: false, record_response: false, move_in: false, move_out: false, extend: false, change_end: false,
    accept_extension: false, decline_extension: false, cancel: false, correct_move: true, reassign: false, close: false, link_access: false },
  history: [{ id: 'recorded-move', action: 'move_in', actor_label: 'Ravi Das', occurred_at: instant, observed_at: instant, note: null, method: 'in_person' }],
  history_pagination: pagination,
};
const write = { busy: false, locked: false, run: () => assert.fail('Presentation must not submit a command') };

function loadComponents<T>(source: string, dependencies: Record<string, unknown>, expose = '', reportedZone?: string) {
  const file = new URL(source, import.meta.url);
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports = {} as T;
  function DateTimeFormat(locale?: string, options?: Intl.DateTimeFormatOptions) {
    if (options?.timeZone) return new Intl.DateTimeFormat(locale, options);
    return { resolvedOptions: () => ({ timeZone: reportedZone }) };
  }
  runInNewContext(code + expose, {
    exports, Intl: { DateTimeFormat }, URLSearchParams,
    require(name: string) { return dependencies[name] ?? {}; },
  }, { filename: file.pathname });
  return exports;
}

test('Accommodation keeps populated stay, history and review timestamps consistent with the labelled display zone', async () => {
  const { window } = new JSDOM('<div id="root"></div>');
  const global = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = { window: global.window, document: global.document, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });

  const styled = (tag: string) => ({ style, children }: PropsWithChildren<{ style?: CSSProperties | CSSProperties[] }>) =>
    React.createElement(tag, { style: Array.isArray(style) ? Object.assign({}, ...style) : style }, children);
  const Box = ({ title, message, children }: PropsWithChildren<{ title?: string; message?: string }>) =>
    React.createElement('div', null, title, message, children);
  const Row = ({ title, detail }: { title: string; detail?: string }) => React.createElement('div', { 'data-row': title }, detail);
  const Button = ({ title, disabled, onPress, children }: PropsWithChildren<{ title?: string; disabled?: boolean; onPress?: () => void }>) =>
    React.createElement('button', { disabled, onClick: onPress }, title, children);
  const react = { react: React, 'react/jsx-runtime': require('react/jsx-runtime') };
  const native = { Platform: { OS: 'web' }, View: styled('div'), Text: styled('span'), Pressable: Button, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 } };
  const controls = loadComponents<Record<string, unknown>>('../src/ui/DomainControls.tsx', {
    ...react, 'react-native': native, './theme': { useTheme: () => ({ colors: { muted: '#444', row: '#fff', border: '#aaa', ink: '#000' } }) },
    './Icon': { Icon: () => null }, 'phosphor-react-native/src/icons/CaretDown': { CaretDownIcon: () => null },
    './DisclosureBody': { DisclosureBody: ({ open, children }: PropsWithChildren<{ open: boolean }>) => open ? children : null },
    './Motion': { useDisclosureMotion: () => () => {} },
  });
  const page: AccommodationPage = {
    view: 'stays', can_manage: false, can_offer: false, stays: [stay], rooms: [], room_types: [],
    totals: { active: 1, occupied: 1, offered: 0, closed: 0 }, pagination,
  };
  const props = { root: '/fixture', stay, write, accepted: null, onNavigate: () => assert.fail('Unexpected navigation'), historyPage: 2, change: () => assert.fail('Unexpected selection') };
  const container = window.document.getElementById('root')!;
  const renderer = createRoot(container);
  const button = (title: string) => Array.from(container.querySelectorAll('button')).find(node => node.textContent === title);
  const click = async (title: string) => { const target = button(title); assert.ok(target, title); await act(async () => target.click()); };
  try {
    for (const scenario of [
      { reported: 'America/Los_Angeles', zone: 'America/Los_Angeles', day: '31 Dec 2026', width: 320 },
      { reported: 'Asia/Kolkata', zone: 'Asia/Kolkata', day: '1 Jan 2027', width: 393 },
      { reported: 'Unknown/Zone', zone: 'UTC', day: '1 Jan 2027', width: 320 },
      { reported: undefined, zone: 'UTC', day: '1 Jan 2027', width: 393 },
      { reported: 'Asia/Kolkata', zone: 'Pacific/Honolulu', day: '31 Dec 2026', width: 393, roomClock: true, locale: 'en-US' },
    ]) {
      const { reported, zone, day, width, roomClock, locale } = scenario;
      const label = roomClock ? `Room time · ${zone}` : zone === 'UTC' ? 'Time zone · UTC' : `Device time · ${zone}`;
      const presentedStay = roomClock ? { ...stay, room_timezone: zone } : stay;
      const presentedProps = { ...props, stay: presentedStay };
      const formatted = workspaceDateLabel(instant, { time: true, timeZone: zone, locale });
      if (!locale) assert.ok(formatted.startsWith(day), formatted);
      const views = loadComponents<{
        StayView: ComponentType<typeof props>;
        AccommodationList: ComponentType<typeof props & { params: URLSearchParams }>;
        StayActionForm: ComponentType<typeof props & { action: 'correct_move'; onClose: () => void }>;
      }>('../src/features/AccommodationScreen.tsx', {
        ...react, 'react-native': native,
        'expo-router': { useRouter: () => ({ setParams: () => assert.fail('Unexpected filter change') }) },
        '../lib/query': { useApi: () => ({ data: { ...page, stays: [presentedStay] } }) },
        '../auth/SessionProvider': { useSession: () => ({ schoolId: 'fixture-school' }) },
        '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale }) },
        '../lib/use-operation-clock': { useOperationClock: () => ({ now: instant }) },
        '../lib/use-operation-context': { useOperationContext: () => () => {} },
        '../ui/BackNavigation': { useScreenExitGuard: () => {} },
        './OperationsTimeField': { OperationsTimeField: Box },
        '../ui/DomainControls': controls,
        '../ui/components': { Button, Empty: Box, Field: Box, ListGroup: Box, Notice: Box, Row, SearchField: Box, Section: Box },
        './DomainScreenSupport': {
          DomainPages: () => null, DomainText: styled('p'),
          domainDate(value: string, timezone: string, actualLocale?: string) {
            assert.equal(actualLocale, locale);
            assert.ok(timezone === zone || (roomClock && timezone === reported));
            return workspaceDateLabel(value, { time: true, timeZone: timezone, locale: actualLocale });
          },
        },
      }, '\nObject.assign(exports, { StayView, AccommodationList, StayActionForm });', reported);

      await act(async () => renderer.render(React.createElement('div', { style: { width: width - 40 } }, React.createElement(views.StayView, presentedProps))));
      assert.ok(container.textContent?.includes(label));
      const factLabel = Array.from(container.querySelectorAll('span')).find(node => node.textContent === 'Move-in recorded');
      const factRow = factLabel?.parentElement;
      assert.equal(factLabel?.nextElementSibling?.textContent, formatted);
      assert.equal(factRow?.style.columnGap, '16px');
      assert.equal(factRow?.style.rowGap, '4px');
      assert.equal(factRow?.style.flexWrap, 'wrap');
      assert.equal(factRow?.style.borderTopWidth, '1px');
      assert.ok(width - 40 - 32 >= parseInt(factLabel!.style.minWidth) + parseInt(factRow!.style.columnGap) + parseInt((factLabel!.nextElementSibling as HTMLElement).style.minWidth));
      assert.ok(container.textContent?.includes(room + ' · Bed 1'));
      assert.ok(container.querySelector('[data-row="Move in"]')?.textContent?.includes(`Recorded ${formatted}\nObserved ${formatted}`));

      await click('Arrangement details');
      assert.ok(container.textContent?.includes('The room arrangement, resident’s response, move-in or move-out, key handovers and returns, and repair checks are recorded separately.'));
      assert.ok(container.textContent?.includes('Collect the key from reception.'));

      await act(async () => renderer.render(React.createElement(views.AccommodationList, { ...props, params: new URLSearchParams() })));
      assert.ok(container.textContent?.includes(label));
      assert.ok(container.querySelector('[data-row="Anaya Das"]')?.textContent?.includes(formatted));

      await act(async () => renderer.render(React.createElement(views.StayActionForm, { ...presentedProps, action: 'correct_move', onClose: () => {} })));
      const correctionZone = roomClock ? reported : zone;
      const correctionLabel = correctionZone === 'UTC' ? 'Time zone · UTC' : `Device time · ${correctionZone}`;
      assert.ok(container.textContent?.includes(correctionLabel));
      assert.ok(button(`Move in · ${workspaceDateLabel(instant, { time: true, timeZone: correctionZone, locale })}`));
    }
  } finally {
    await act(async () => renderer.unmount());
    Object.assign(global, previous);
    window.close();
  }
});

test('room lists and details share allocation labels and explain empty named-bed lists', () => {
  const { renderToStaticMarkup } = require('react-dom/server') as { renderToStaticMarkup(node: React.ReactNode): string };
  const sharedRoom: AccommodationRoom = {
    id: 'shared-room', revision: 1, space: { id: 'shared-space', label: 'Nila Room' }, room_type: { id: 'type', label: 'Residential' },
    sleeping_capacity: 2, occupied_places: 1, occupied_without_named_place: 1,
    allocation_mode: 'shared', active: true, places: [], furnishings: [],
  };
  const exclusiveRoom: AccommodationRoom = {
    ...sharedRoom, id: 'exclusive-room', space: { id: 'exclusive-space', label: 'Amaltas Room' }, allocation_mode: 'whole_room',
  };
  const populatedRoom: AccommodationRoom = {
    ...sharedRoom, places: [{ id: 'bed-1', revision: 1, label: 'Bed 1', active: true, status: 'vacant', holding: null }],
  };
  const page: AccommodationPage = {
    view: 'rooms', can_manage: true, can_offer: false, stays: [], rooms: [sharedRoom, exclusiveRoom], room_types: [],
    totals: { active: 0, offered: 0, occupied: 0, closed: 0 }, pagination,
  };
  let authority = { can_manage: true, can_offer: true };
  const Box = ({ title, children }: PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Row = ({ title, detail, status }: { title: string; detail?: string; status?: string }) => React.createElement('div', { 'data-room': title, 'data-status': status }, detail);
  const Button = ({ title, disabled }: { title: string; disabled?: boolean }) => React.createElement('button', { disabled }, title);
  const Facts = ({ items }: { items: { label: string; value: string }[] }) => React.createElement('dl', null, items.map(item => React.createElement('dd', { key: item.label, 'data-fact': item.label }, item.value)));
  const props = { root: '/fixture', href: '/areas/accommodation', saved: null, change: () => assert.fail('Unexpected navigation'), write };
  const screens = loadComponents<{
    AccommodationList: ComponentType<typeof props & { params: URLSearchParams }>;
    RoomView: ComponentType<typeof props & { room: AccommodationRoom }>;
  }>('../src/features/AccommodationScreen.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { View: Box },
    'expo-router': { useRouter: () => ({ setParams: () => assert.fail('Unexpected filter update') }) },
    '../lib/query': { useApi: () => ({ data: page }) },
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'fixture' }) },
    './SetupCommand': { useSetupCommand: () => ({ locked: false }), SetupCommandStatus: Box },
    '../lib/use-operation-clock': { useOperationClock: () => ({ now: '2026-12-16T08:00:00Z' }) },
    './OperationsTimeField': { OperationsTimeField: Box },
    '../lib/accommodation-stay-operations': {},
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: null }) },
    '../lib/use-accommodation-options': { useAccommodationOptions: () => ({ data: authority }) },
    '../lib/workspace-labels': { countLabel },
    '../ui/DomainControls': { ChoiceMenu: Box, ControlButton: Button, Disclosure: Box, InfoDisclosure: Box, SegmentedControl: Box, Facts },
    '../ui/components': { Button, Field: Box, ListGroup: Box, Notice: Box, Row, SearchField: Box, Section: Box },
    './DomainScreenSupport': { DomainPages: () => null, DomainText: Box },
  }, '\nObject.assign(exports, { AccommodationList, RoomView });');
  const roomMarkup = (room: AccommodationRoom, locked = false) => renderToStaticMarkup(React.createElement(screens.RoomView, { ...props, room, write: { ...write, locked } }));
  const list = renderToStaticMarkup(React.createElement(screens.AccommodationList, { ...props, params: new URLSearchParams('view=rooms') }));
  for (const [room, allocation, occupancy] of [
    [sharedRoom, 'Shared sleeping places', '1 of 2 sleeping places occupied'],
    [exclusiveRoom, 'Whole room · exclusive', 'Room occupied'],
  ] as const) {
    assert.ok(list.includes(`data-room="${room.space.label}" data-status="${occupancy}">Residential · 2 sleeping places\n${allocation}`));
    assert.ok(roomMarkup(room).includes(`data-fact="Allocation">${allocation}</dd>`));
  }
  const empty = 'No individual beds have been named for this room.';
  const shared = roomMarkup(sharedRoom);
  assert.ok(shared.includes(empty));
  assert.ok(shared.includes('1 move-in'));
  assert.ok(shared.includes('<button>Add named place</button>'));
  assert.ok(roomMarkup(sharedRoom, true).includes('<button disabled="">Add named place</button>'));
  assert.ok(!roomMarkup({ ...sharedRoom, active: false }).includes('Add named place'));
  assert.ok(!roomMarkup(exclusiveRoom).includes('Named places'));

  authority = { can_manage: false, can_offer: false };
  assert.ok(roomMarkup(sharedRoom).includes(empty));
  assert.ok(!roomMarkup(sharedRoom).includes('Add named place'));
  const populated = roomMarkup(populatedRoom);
  assert.ok(populated.includes('data-room="Bed 1" data-status="Vacant"'));
  assert.ok(!populated.includes(empty));
});
