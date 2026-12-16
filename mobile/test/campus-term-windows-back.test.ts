import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';
import { peopleAcademicHref } from '../src/lib/people-academic-classes';

const require = createRequire(import.meta.url), { renderToStaticMarkup } = require('react-dom/server');
test('campus term dates use a concise label for the same academic fallback without overriding retained navigation', () => {
  const source = readFileSync(new URL('../src/features/CampusTermWindows.tsx', import.meta.url), 'utf8');
  let back: any;
  const Box = ({ children }: any) => React.createElement('div', null, children);
  const deps: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    '../lib/people-academic-classes': { peopleAcademicHref }, '../lib/query': { useApi: () => ({ isPending: true }) },
    '../ui/BackNavigation': { ScreenBack: (value: unknown) => { back = value; return null; } },
    '../ui/components': { Page: Box, Loading: Box }, './SetupCommand': { useSetupCommand: () => ({ busy: false }), SetupCommandStatus: () => null },
  };
  const exports: Record<string, React.ComponentType<any>> = {};
  runInNewContext(ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, URLSearchParams, require(name: string) { return deps[name] ?? {}; } });
  const href = '/more/setup/institution/academics?academic_catalog=terms&academic_edit=campus-windows';
  renderToStaticMarkup(React.createElement(exports.CampusTermWindows, { schoolId: 'school', terms: [], href, locked: false }));
  assert.equal(back.title, 'Academics'); assert.equal(back.titleWhenReturningToFallback, true); assert.equal(back.preferFallback, undefined);
  assert.equal(back.fallbackHref, '/more/setup/institution/academics?academic_catalog=terms');
});
