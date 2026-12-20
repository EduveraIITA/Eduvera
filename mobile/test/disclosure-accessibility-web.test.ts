import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
const source = (name: string) => ts.transpileModule(readFileSync(new URL(`../src/ui/${name}.tsx`, import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

test('real React Native Web disclosure exposes expanded state while retaining its mounted draft', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
  const previous = { window: globalThis.window, document: globalThis.document, ShadowRoot: globalThis.ShadowRoot, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, ShadowRoot: dom.window.ShadowRoot, IS_REACT_ACT_ENVIRONMENT: true });
  const native = require('react-native-web');
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': native,
    './theme': { useTheme: () => ({ colors: { muted: '#555' } }) }, './Motion': { useDisclosureMotion: () => () => {} },
    './Icon': { Icon: () => null }, 'phosphor-react-native/src/icons/Info': { InfoIcon: () => null },
  };
  function load(name: string) { const exports: Record<string, any> = {}; runInNewContext(source(name), { exports, require(name: string) { return deps[name] ?? {}; } }); return exports; }
  deps['./DisclosureBody'] = load('DisclosureBody');
  const { Disclosure } = load('DomainControls');
  const root = createRoot(dom.window.document.getElementById('root'));
  try {
    await act(async () => root.render(React.createElement(Disclosure, { title: 'Employment checks' }, React.createElement('input', { 'aria-label': 'Draft note', defaultValue: 'Original' }))));
    const button = dom.window.document.querySelector('[role="button"]') as HTMLElement;
    const draft = dom.window.document.querySelector('input') as HTMLInputElement;
    assert.ok(button); assert.equal(button.getAttribute('aria-expanded'), 'false'); assert.ok(draft);
    await act(async () => button.click()); assert.equal(button.getAttribute('aria-expanded'), 'true');
    draft.value = 'Retained draft';
    // jsdom does not synthesize a button click from keyboard activation; a browser check covers that behavior.
    await act(async () => button.click());
    assert.equal(button.getAttribute('aria-expanded'), 'false'); assert.equal(dom.window.document.querySelector('input'), draft); assert.equal(draft.value, 'Retained draft');
    await act(async () => button.click()); assert.equal(button.getAttribute('aria-expanded'), 'true'); assert.equal(draft.value, 'Retained draft');
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, previous); }
});

test('disclosure supplies matching native expanded state and honors a controlled value', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const seen: Array<{ native: boolean; aria: boolean }> = [], changes: boolean[] = [];
  let onPress: (() => void) | undefined;
  const Box = ({ children }: any) => React.createElement('div', null, children);
  const native = { View: Box, Text: Box, Pressable: (props: any) => { seen.push({ native: props.accessibilityState.expanded, aria: props['aria-expanded'] }); onPress = props.onPress; return React.createElement('button', null, props.children); }, StyleSheet: { create: (value: unknown) => value } };
  const deps: Record<string, unknown> = { react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': native, './theme': { useTheme: () => ({ colors: {} }) }, './Motion': { useDisclosureMotion: () => () => {} }, './Icon': { Icon: () => null }, './DisclosureBody': { DisclosureBody: Box } };
  const exports: Record<string, any> = {}; runInNewContext(source('DomainControls'), { exports, require(name: string) { return deps[name] ?? {}; } });
  renderToStaticMarkup(React.createElement(exports.Disclosure, { title: 'Review', expanded: false, onExpandedChange: (value: boolean) => changes.push(value) }));
  assert.equal(seen[0]!.native, false); assert.equal(seen[0]!.aria, false); onPress!(); assert.deepEqual(changes, [true]);
  renderToStaticMarkup(React.createElement(exports.Disclosure, { title: 'Review', expanded: true }));
  assert.equal(seen[1]!.native, true); assert.equal(seen[1]!.aria, true);
});

test('web disclosure settles its clickable layout immediately while retaining a visual fade', () => {
  const { renderToStaticMarkup } = require('react-dom/server');
  const exports: Record<string, any> = {};
  runInNewContext(source('DisclosureBody.web'), { exports, require(name: string) {
    if (name === './Motion') return { useReducedMotion: () => false };
    return require(name);
  } });
  const html = renderToStaticMarkup(React.createElement(exports.DisclosureBody, { open: true }, React.createElement('button', null, 'Open Insights')));
  assert.match(html, /grid-template-rows:1fr/);
  assert.match(html, /transition:opacity 140ms ease-out/);
  assert.doesNotMatch(html, /transition:[^";]*grid-template-rows/);
});
