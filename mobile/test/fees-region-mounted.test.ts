import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { feeCheckoutEligible } from '../src/lib/fee-checkout-policy';
import { feesDay } from '../src/features/FeesCommandPolicy';
import type { Ledger } from '../src/features/FeesScreen';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');
const { JSDOM } = require('jsdom');
const schoolId = 'e995e518-ac65-4c46-8208-3530e8c2f899';
const invoiceId = '39507b5a-ebe5-4a00-a2a0-b631a819732b';
const ledgerHref = '/areas/fees/ledger';

test('the Finance ledger keeps historical INR invoices and routes a restricted charge link back to them', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const prior = { window: globals.window, document: globals.document, IS_REACT_ACT_ENVIRONMENT: globals.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globals, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root'));
  const message = 'New INR charges are unavailable for the institution’s configured country.';
  const ledger: Ledger = {
    can_issue: true, today: '2026-12-18', currency: 'INR', payments: [],
    invoices: [{ id: invoiceId, reference: 'WORKSHOP-01', description: 'Robotics workshop',
      due_on: '2026-12-18', student_id: null, amount_paise: 15000, adjusted_amount_paise: 15000,
      paid_paise: 0, refund_due_paise: 0, balance_paise: 15000 }],
  };
  const box = ({ title, message, detail, children }: React.PropsWithChildren<{ title?: string; message?: string; detail?: string }>) =>
    React.createElement('div', null, title, message, detail, children);
  const button = ({ title, onPress, children }: React.PropsWithChildren<{ title?: string; onPress?: () => void }>) =>
    React.createElement('button', { onClick: onPress }, title, children);
  const noOp = () => null;
  const journal = { listeners: new Set(), ready: true };
  const modules: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Pressable: button, View: box, Text: box },
    'expo-crypto': { randomUUID: () => invoiceId },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    '../ui/Icon': { Icon: noOp },
    '../ui/BackNavigation': { ScreenBack: noOp, useCampusNavigation: () => ({ complete: noOp }) },
    '../ui/components': { Page: box, Notice: box, Row: box, Section: box, Empty: box, Loading: noOp, SearchField: noOp },
    '../ui/DomainControls': { ChoiceMenu: noOp, ControlButton: button, SegmentedControl: noOp },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: schoolId }, schoolId, scopeKey: schoolId, environment: { mode: 'live' } }) },
    '../../../packages/contracts/src/workspace-normalizer': {
      normalizeWorkspaceManifest: () => ({ areas: [{ key: 'fees', surfaces: [{ key: 'ledger' }] }] }),
      assertWorkspaceManifestContext: noOp,
    },
    '../lib/use-operation-context': { useOperationContext: noOp },
    '../lib/query': { useApi(path: string | null) {
      if (path === '/api/v1/workspace') return { data: {} };
      if (path?.includes('/fees/workspace')) return { data: ledger };
      return { isPending: true };
    } },
    '../lib/fee-checkout-policy': { feeCheckoutEligible },
    './FeesCommandPolicy': { feesDay },
    './FeesCommand': { FeesCommandStatus: () => box({ title: 'Check exact finance result' }), useFeesCommands: () => ({}) },
    './FeeOnlineCheckout': { FeeOnlineCheckout: noOp },
    './FeesReviewJournal': { feesReviewJournal: () => journal, hydrateFeesReviewJournal: noOp },
    './FeesAuthoring': { FeesChargeForm: () => box({ title: 'Charge form' }) },
  };
  type Screen = React.ComponentType<{ href: string; onNavigate: (href: string) => void }>;
  const exports: { FeesScreen?: Screen } = {};
  const source = readFileSync(new URL('../src/features/FeesScreen.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, URLSearchParams, require: (name: string) => modules[name] ?? {} });
  const navigation: string[] = [];
  const draw = (href: string) => act(async () => root.render(React.createElement(exports.FeesScreen!, { href, onNavigate: next => navigation.push(next) })));
  const content = () => dom.window.document.body.textContent ?? '';
  try {
    await draw(ledgerHref);
    assert.match(content(), /Record charge for people or groups/);
    ledger.inr_charge_unavailable = message;
    await draw(ledgerHref);
    assert.match(content(), /New INR charges are unavailable/);
    assert.doesNotMatch(content(), /Record charge for people or groups/);
    assert.match(content(), /Robotics workshop/);
    assert.match(content(), /₹150/);
    await draw(ledgerHref + '?view=charge');
    assert.doesNotMatch(content(), /Charge form/);
    assert.match(content(), /Check exact finance result/);
    const back = [...dom.window.document.querySelectorAll('button')].find(element => element.textContent === 'Back to charges');
    assert.ok(back);
    await act(async () => back.click());
    assert.deepEqual(navigation, [ledgerHref]);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globals, prior);
    dom.window.close();
  }
});
