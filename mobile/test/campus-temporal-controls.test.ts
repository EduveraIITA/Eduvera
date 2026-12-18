import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as temporal from '../src/lib/browser-temporal';
import * as workspaceLabels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url), { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const zone = 'America/New_York', original = '2026-03-07T17:00:00.000Z', minimumDate = new Date('2026-03-07T16:00:00.000Z');
async function mounted(platform: 'web' | 'ios' | 'android', run: (h: any) => Promise<void>,
  { dateOnly = false, emptyDeviceTime = false, emptyCampusTime = false, precision, allowClear, resolveRepeatedTimes, locale }: { dateOnly?: boolean; emptyDeviceTime?: boolean; emptyCampusTime?: boolean; precision?: 'minute'; allowClear?: boolean; resolveRepeatedTimes?: boolean; locale?: string } = {}) {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  let input: any, picker: any, menu: any;
  const exports: Record<string, React.ComponentType<any>> = {}, changed: string[] = [], editing: boolean[] = [], validity: boolean[] = [];
  const Box = ({ children }: any) => React.createElement('div', null, children);
  const ControlButton = ({ title, onPress }: any) => React.createElement('button', { onClick: onPress }, title);
  const dependencies: Record<string, unknown> = {
    react: { ...React, createElement: (type: string, props: any, ...children: React.ReactNode[]) => {
      if (type === 'input') input = props;
      return React.createElement(type, props, ...children);
    } },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: Box, Text: Box, Platform: { OS: platform } },
    '@react-native-community/datetimepicker': (props: any) => { picker = props; return null; },
    '../lib/browser-temporal': temporal,
    '../lib/workspace-labels': workspaceLabels,

    './DomainControls': { ControlButton, ChoiceMenu: (props: any) => { menu = props; return null; } }, './TemporalValueControl': { TemporalValueControl: () => null },
    './theme': { useTheme: () => ({ colors: {}, dark: false }) },
  };
  const file = platform === 'web' ? 'TemporalField.web.tsx' : 'TemporalField.tsx';
  const source = readFileSync(new URL(`../src/ui/${file}`, import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText,
    { exports, Date, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  function Form() {
    const [value, setValue] = React.useState(emptyDeviceTime || emptyCampusTime ? '' : dateOnly ? '2026-03-07' : precision ? '2026-03-07T17:00:38.123Z' : original);
    return React.createElement(exports.TemporalField!, { label: dateOnly ? 'Starts on' : 'Exam time', mode: dateOnly ? 'date' : 'datetime',
      timeZone: emptyDeviceTime ? undefined : zone, initialDate: emptyDeviceTime || emptyCampusTime ? minimumDate : undefined,
      value, precision, allowClear, resolveRepeatedTimes, locale, onValidityChange(valid: boolean) { validity.push(valid); }, minimumDate: dateOnly ? undefined : minimumDate, onEditingChange(open: boolean) { editing.push(open); },
      onChange(next: string) { changed.push(next); setValue(next); } });
  }
  const renderer = createRoot(dom.window.document.getElementById('root'));
  const h = {
    changed, editing, validity, menu: () => menu, input: () => input, picker: () => picker, text: () => dom.window.document.body.textContent,
    select: (instant: string) => act(async () => picker.onValueChange({}, new Date(instant))),
    enter: (value: string, badInput = false) => act(async () => input.onChange({ target: { value, validity: { badInput } } })),
    click: (title: string) => act(async () => {
      const button = [...dom.window.document.querySelectorAll('button')].find(value => value.textContent?.startsWith(title));
      assert.ok(button, title);
      button.click();
    }),
  };
  try { await act(async () => renderer.render(React.createElement(Form))); await run(h); }
  finally { await act(async () => renderer.unmount()); Object.assign(globalThis, { ...previous, IS_REACT_ACT_ENVIRONMENT: false }); dom.window.close(); }
}

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} date picker reports human ownership until closed`, async () => mounted(platform, async h => {
    assert.match(h.text(), /7 Mar 2026/);
    await h.click('Starts on');
    assert.deepEqual(h.editing, [true]);
    assert.equal(h.picker().mode, 'date');
    if (platform === 'ios') await h.click('Done');
    else await act(async () => h.picker().onChange({ type: 'dismissed' }, new Date('2026-03-10T12:00:00')));
    assert.deepEqual(h.editing, [true, false]);
    assert.deepEqual(h.changed, []);
  }, { dateOnly: true }));
}

test('web planned minutes display without rewriting until the user changes the time', async () => mounted('web', async h => {
  assert.equal(h.input().step, 60);
  assert.equal(h.input().value, '2026-03-07T12:00');
  assert.equal(h.input().min, '2026-03-07T11:00');
  await h.enter('2026-03-07T12:00');
  assert.deepEqual(h.changed, []);
  await h.enter('2026-03-07T12:05');
  assert.deepEqual(h.changed, ['2026-03-07T17:05:00.000Z']);
}, { precision: 'minute' }));

test('web optional civil dates accept direct clearing but preserve the last value after invalid native input', async () => mounted('web', async h => {
  await h.enter('2026-04-12');
  await h.enter('', true);
  assert.equal(h.input().value, '2026-04-12');
  assert.deepEqual(h.changed, ['2026-04-12']);
  assert.match(h.text(), /Choose a valid local date/);
  await h.enter('');
  assert.deepEqual(h.changed, ['2026-04-12', '']);
  assert.equal(h.input().value, '');
  assert.doesNotMatch(h.text(), /Choose a valid local date/);
}, { dateOnly: true, allowClear: true }));

test('web date controls still require a valid date unless clearing is opted in', async () => mounted('web', async h => {
  await h.enter('');
  assert.deepEqual(h.changed, []);
  assert.equal(h.input().value, '2026-03-07');
  assert.match(h.text(), /Choose a valid local date/);
}, { dateOnly: true }));

test('web empty device datetime stays unselected and keeps a chosen subsecond instant', async () => mounted('web', async h => {
  assert.equal(h.input().value, '');
  assert.equal(h.input().step, '.001');
  assert.deepEqual(h.changed, []);
  await h.enter(temporal.browserLocalDateTime(new Date('2026-03-07T15:59:59.999Z')));
  assert.deepEqual(h.changed, []);
  const chosen = '2026-03-07T17:00:38.123Z';
  await h.enter(temporal.browserLocalDateTime(new Date(chosen)));
  assert.deepEqual(h.changed, [chosen]);
}, { emptyDeviceTime: true }));

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} empty device datetime opens at the supplied clock without selecting it`, async () => mounted(platform, async h => {
    assert.match(h.text(), /Exam time: Choose/);
    await h.click('Exam time');
    assert.equal(h.picker().value.toISOString(), minimumDate.toISOString());
    assert.deepEqual(h.changed, []);
    if (platform === 'ios') await h.click('Done');
    else await act(async () => h.picker().onChange({ type: 'dismissed' }, minimumDate));
    assert.deepEqual(h.changed, []);
  }, { emptyDeviceTime: true }));
  test(`${platform} empty zoned datetime selects no instant until the clock time is picked`, async () => mounted(platform, async h => {
    await h.click('Exam time');
    assert.equal(h.picker().value.toISOString(), minimumDate.toISOString());
    await h.select('2026-03-08T16:00:00.000Z');
    assert.deepEqual(h.changed, []);
    if (platform === 'ios') await h.click('Choose time');
    await h.select('2000-01-01T03:30:06.723Z');
    if (platform === 'ios') await h.click('Done');
    assert.deepEqual(h.changed, ['2026-03-08T07:30:06.723Z']);
  }, { emptyCampusTime: true }));
}

test('web campus datetime clears stale values on DST rejection and preserves the input for correction', async () => mounted('web', async h => {
  assert.equal(h.input().value, '2026-03-07T12:00:00');
  assert.equal(h.input().min, '2026-03-07T11:00:00');
  await h.enter('2026-03-08T02:30');
  assert.deepEqual(h.changed, ['']);
  assert.equal(h.input().value, '2026-03-08T02:30');
  assert.match(h.text(), /occurs once in the campus time zone/);
  await h.enter('2026-11-01T01:30');
  assert.deepEqual(h.changed, ['', '']);
  await h.enter('2026-03-08T03:30');
  assert.equal(h.changed.at(-1), '2026-03-08T07:30:00.000Z');
}));

for (const platform of ['ios', 'android'] as const) {
  test(`${platform} campus datetime preserves chosen wall digits across native picker events`, async () => mounted(platform, async h => {
    await h.click('Exam time');
    assert.equal(h.picker().timeZoneName, zone);
    assert.equal(h.picker().minimumDate, platform === 'ios' ? minimumDate : undefined);
    await h.select('2026-03-08T16:00:00.000Z');
    if (platform === 'ios') await h.click('Choose time');
    assert.equal(h.picker().timeZoneName, 'UTC');
    await h.select('2000-01-01T02:30:00.000Z');
    if (platform === 'ios') await h.click('Done');
    assert.deepEqual(h.changed, ['']);
    assert.match(h.text(), /occurs once in the campus time zone/);
    if (platform === 'android') {
      await h.click('Exam time');
      await h.select('2026-03-08T16:00:00.000Z');
    }
    await h.select('2000-01-01T03:30:00.000Z');
    if (platform === 'ios') await h.click('Done');
    assert.equal(h.changed.at(-1), '2026-03-08T07:30:00.000Z');
  }));
}

for (const platform of ['web', 'ios', 'android'] as const) {
  test(`${platform} requires an explicit occurrence for a repeated evidence time`, async () => mounted(platform, async h => {
    if (platform === 'web') await h.enter('2026-11-01T01:30:06.123');
    else {
      await h.click('Exam time');
      await h.select('2026-11-01T16:00:00.000Z');
      if (platform === 'ios') await h.click('Choose time');
      await h.select('2000-01-01T01:30:06.123Z');
      if (platform === 'ios') await h.click('Done');
    }
    assert.deepEqual(h.changed, ['']);
    const choices = h.menu().options;
    assert.equal(choices[0].value, '2026-11-01T05:30:06.123Z');
    assert.equal(choices[1].value, '2026-11-01T06:30:06.123Z');
    assert.match(choices[0].label, /Earlier occurrence.*GMT-4/);
    assert.match(choices[1].label, /Later occurrence.*GMT-5/);
    await act(async () => h.menu().onChange('2026-11-01T07:30:06.123Z'));
    assert.deepEqual(h.changed, ['']);
    await act(async () => h.menu().onChange(choices[1].value));
    assert.deepEqual(h.changed, ['', '2026-11-01T06:30:06.123Z']);
  }, { resolveRepeatedTimes: true }));
}


test('optional campus deadline distinguishes an invalid wall time from an intentional clear', async () => mounted('web', async h => {
  assert.equal(h.input().lang, 'en-US');
  await h.enter('2026-03-08T02:30');
  assert.equal(h.validity.at(-1), false);
  assert.equal(h.changed.at(-1), '');
  await h.enter('2026-03-08T09:00');
  assert.equal(h.validity.at(-1), true);
  assert.equal(h.changed.at(-1), '2026-03-08T13:00:00.000Z');
  await h.enter('');
  assert.equal(h.validity.at(-1), true);
  assert.equal(h.changed.at(-1), '');
}, { allowClear: true, resolveRepeatedTimes: true, locale: "en-US" }));
