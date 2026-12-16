import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';

const require = createRequire(import.meta.url), { renderToStaticMarkup } = require('react-dom/server');
test('assessment evidence labels its exact assessment fallback without overriding another history destination', () => {
  const source = readFileSync(new URL('../src/features/AssessmentEvidenceScreen.tsx', import.meta.url), 'utf8');
  let back: any;
  const Box = ({ children }: any) => React.createElement('div', null, children);
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'expo-router': { useIsFocused: () => true },
    '../lib/use-operation-context': { useOperationContext: () => () => {} },
    '../auth/SessionProvider': { useSession: () => ({ user: { id: 'user' }, environment: { mode: 'live' } }) },
    '../lib/api': { getApiOrigin: () => 'http://localhost' },
    '../lib/assessment-operations': { assessmentDetailPath: () => '/assessment' },
    '../lib/native-pending-action': { useNativePendingAction: () => ({ busy: false }) },
    '../ui/BackNavigation': { ScreenBack: (value: unknown) => { back = value; return null; }, useCampusNavigation: () => ({}), useScreenExitGuard() {} },
    '../ui/components': { Page: Box, Section: Box, Empty: Box, Notice: Box },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, URLSearchParams, require(name: string) { return deps[name] ?? {}; } });
  renderToStaticMarkup(React.createElement(exports.AssessmentEvidenceScreen, {
    href: '/areas/assessments/manage?assessment=a&status=all&evidence_result=r', schoolId: 's', resultId: 'r',
    detail: { assessment: { id: 'a', title: 'Long assessment title', status: 'published' }, results: [{ id: 'r', first_name: 'A', last_name: 'B' }], viewer_role: 'admin' },
    onNavigate() {}, async refresh() {},
  }));
  assert.equal(back.title, 'Assessment');
  assert.equal(back.titleWhenReturningToFallback, true);
  assert.equal(back.fallbackHref, '/areas/assessments/manage?assessment=a&status=all');
  assert.equal(back.preferFallback, undefined);
});
