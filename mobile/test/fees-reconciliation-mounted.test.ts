import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { feesMoney, feesUuid } from '../src/features/FeesCommandPolicy';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client');
const { JSDOM } = require('jsdom');
const school = '10000000-0000-4000-8000-000000000000';
const first = '20000000-0000-4000-8000-000000000000';
const older = '30000000-0000-4000-8000-000000000000';
const invoice = '40000000-0000-4000-8000-000000000000';
const root = `/api/v1/schools/${school}/fees/gateway-orders/`;

test('the ordinary Finance panel pages exceptions and revalidates the exact older order', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const renderRoot = createRoot(dom.window.document.getElementById('root'));
  const row = (id: string, ref: string) => ({ id, invoice_id: invoice, state: 'review_required', amount_paise: 100,
    payment_id: null, provider_payment_id: ref, invoice_reference: ref, created_at: '2026-11-15T00:00:00.000Z' });
  let denyDetail = false;
  const requests: string[] = [];
  const button = ({ title, onPress }: { title: string; onPress?: () => void }) => React.createElement('button', { onClick: onPress }, title);
  const box = ({ title, children }: React.PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const modules: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '../lib/query': { useApi(path: string | null) {
      if (!path) return {};
      requests.push(path);
      if (path === `${root}${older}/`) return { data: row(older, 'older-capture'), isError: denyDetail };
      const cursor = new URL(path, 'https://campus.invalid').searchParams.get('cursor');
      return { data: cursor === first ? { results: [row(older, 'older-capture')], next_cursor: null }
        : { results: [row(first, 'newer-capture')], next_cursor: first } };
    } },
    '../ui/components': { Empty: box, ListGroup: box, Loading: box, Notice: box, SearchField: box, Section: box,
      Row: ({ title, detail, onPress }: { title: string; detail: string; onPress?: () => void }) => onPress ? button({ title, onPress }) : box({ title, children: detail }) },
    '../ui/DomainControls': { ControlButton: button },
    './EventFields': { eventMoney: (value: number) => `INR ${value / 100}` },
    './FeesCommandPolicy': { feesMoney, feesUuid },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  const source = readFileSync(new URL('../src/features/FeesReconciliation.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS } }).outputText,
    { exports, URLSearchParams, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  const updates: Record<string, string>[] = [];
  const draw = (cursor: string, orderId: string | null, invoiceId: string | null = null) => act(async () => {
    renderRoot.render(React.createElement(exports.FeesReconciliation!, { schoolId: school, cursor, search: '', orderId, invoiceId,
      onChange: (change: Record<string, string>) => updates.push(change) }));
  });
  const click = async (title: string) => act(async () => {
    const target = [...dom.window.document.querySelectorAll('button')].find(element => element.textContent === title);
    assert.ok(target, title);
    target.click();
  });
  const content = () => dom.window.document.body.textContent ?? '';

  try {
    await draw('', null);
    assert.match(content(), /newer-capture/);
    await click('Older provider payments');
    assert.deepEqual({ ...updates.at(-1) }, { gateway_cursor: first });
    await draw(first, null);
    assert.doesNotMatch(content(), /newer-capture/);
    await click('older-capture');
    assert.deepEqual({ ...updates.at(-1) }, { order: older, invoice_id: invoice, invoice: '' });
    await draw(first, older, invoice);
    assert.equal(requests.at(-1), `${root}${older}/`);
    assert.match(content(), /Provider reference older-capture/);
    denyDetail = true;
    await draw(first, older, invoice);
    assert.match(content(), /unavailable for reconciliation/);
    assert.doesNotMatch(content(), /Provider reference older-capture/);
  } finally {
    await act(async () => renderRoot.unmount());
    Object.assign(globalThis, prior);
    dom.window.close();
  }
});
