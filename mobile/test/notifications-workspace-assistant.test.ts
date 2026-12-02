import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';
import * as controls from '../src/lib/workspace-ui-controls';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };

test('mounted Notifications only admits the earlier page read and projects no notification contents', async () => {
  const dom = new JSDOM('<div id="root"></div>');
  const previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const href = '/more/notifications', feature = 'account.notifications';
  const runtime = createWorkspaceUiController({ current: () => ({ eligible: true, scope: 'fixture', href, key: 'notifications' }),
    revision: randomUUID, sameHref: (left, right) => left === right });
  let visible: WorkspaceUiSurface | undefined, loadedPages = 1, reads = 0;
  const outbound: string[] = [];
  const personal = { id: 'private-id', title: 'Synthetic restricted title', body: 'Synthetic private body', link: '/areas/attendance/registers',
    kind: 'attendance', attention_eligible: false, read_at: null, created_at: '2026-12-02T08:00:00.000Z' };
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const mocked: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': {
      useInfiniteQuery: () => ({
        data: { pages: Array.from({ length: loadedPages }, (_, page) => ({ results: [{ ...personal, id: `${personal.id}-${page}` }], unread_count: 4 })) },
        hasNextPage: loadedPages === 1, isRefetching: false, isFetchingNextPage: false,
        fetchNextPage: () => { reads++; return Promise.resolve(); },
      }),
      useQueryClient: () => ({ invalidateQueries: () => undefined }),
    },
    '../auth/SessionProvider': { useSession: () => ({ scopeKey: 'fixture', status: 'authenticated', environment: { mode: 'live' } }) },
    '../lib/api': { apiFetch: (path: string) => { outbound.push(path); throw new Error('Unexpected ordinary click path'); } },
    '../lib/api-policy': { isInternalHref: () => true },
    '../ui/components': { Button: box, Empty: box, Loading: box, Notice: box, Page: box, Row: box, Section: box },
    '../ui/WorkspaceUiProvider': { useWorkspaceUiSurface: (surface: WorkspaceUiSurface | undefined) => { visible = surface; } },
    '../lib/workspace-ui-controls': controls,
  };
  const source = readFileSync(new URL('../src/features/NotificationsScreen.tsx', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {} as typeof import('../src/features/NotificationsScreen');
  runInNewContext(code, { exports, require(name: string) { assert.ok(name in mocked, name); return mocked[name]; } });
  const render = () => act(async () => root.render(React.createElement(exports.NotificationsScreen, { href, onNavigate() {} })));
  runtime.registerSurface(() => visible);
  runtime.registerNavigator(() => {});
  try {
    await render();
    const lease = runtime.capture()!;
    const inspected = await runtime.execute({ id: randomUUID(), kind: 'inspect', feature }, lease);
    assert.equal(inspected.status, 'applied');
    assert.equal(inspected.observation?.summary, '4 unread updates.');
    assert.equal(JSON.stringify(inspected).includes('Synthetic'), false);
    const revision = inspected.observation!.revision;
    const unauthorized = await runtime.execute({ id: randomUUID(), kind: 'act', feature, observationRevision: revision, controlId: 'read-notification' }, lease);
    assert.equal(unauthorized.status, 'blocked');
    const result = runtime.execute({ id: randomUUID(), kind: 'act', feature, observationRevision: revision, controlId: 'earlier-updates' }, lease);
    assert.equal(reads, 1);
    assert.deepEqual(outbound, []);
    loadedPages = 2;
    await render();
    runtime.refreshSurface();
    const observed = await result;
    assert.equal(observed.status, 'applied');
    assert.equal(observed.observation?.controls[0]?.value, 'Loaded 2 pages of campus updates.');
    assert.ok(!observed.observation?.controls.some(control => control.id === 'earlier-updates'));
    assert.deepEqual(outbound, []);
  } finally {
    await act(async () => root.unmount());
    Object.assign(globalThis, previous);
    dom.window.close();
  }
});
