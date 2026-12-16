import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';
import type { GovernanceWorkspace, PolicyFamily } from '../../packages/contracts/src/wire/features/governance/api';
import * as scopedRead from '../src/lib/scoped-read-policy';

const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = require('react-dom/server') as { renderToStaticMarkup(node: React.ReactNode): string };
const file = new URL('../src/features/GovernanceScreen.tsx', import.meta.url);
const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
} }).outputText;
const family = {
  id: 'privacy', title: 'Privacy', category: 'privacy', guidance: 'Fixture guidance',
  risk_level: 'standard', source_references: [], default_audiences: ['staff'], applicable: false,
} as unknown as PolicyFamily;
const registerHref = '/more/governance?section=register';

function render({ href = registerHref, families = [], busy = false }: { href?: string; families?: PolicyFamily[]; busy?: boolean } = {}) {
  const navigations: string[] = [];
  const buttons = new Map<string, { onPress: () => void; disabled?: boolean }>();
  const fields = new Map<string, { value: string; placeholder?: string }>();
  const visibleSelectors = new Set<string>();
  let back: { fallbackHref?: string; title?: string; titleWhenReturningToFallback?: boolean } | undefined;
  let dirty: boolean | undefined;
  const workspace = {
    profile: { school_id: 'test-school', education_levels: [], regulator_codes: [] },
    authority: { issues: [], sources: [], offices: [], bodies: [], rules: [] },
    families, metrics: { applicable: families.filter(item => item.applicable).length, published: 0, in_review: 0, review_due: 0 },
  } as unknown as GovernanceWorkspace;
  const View = ({ children, title }: React.PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Button = ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => {
    buttons.set(title, { onPress, disabled });
    return React.createElement('button', { disabled }, title);
  };
  const dependencies: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: View, View, Switch: View },
    '../lib/workspace-labels': {}, '../lib/scoped-read-policy': scopedRead,
    '../auth/SessionProvider': { useSession: () => ({ schoolId: 'test-school', scopeKey: 'scope', environment: {}, user: { id: 'user' } }) },
    '../lib/query': { useApi: () => ({ data: workspace }) }, '../ui/Alert': {},
    '../ui/BackNavigation': {
      ScreenBack: (declaration: typeof back) => { back = declaration; return null; },
      useCampusNavigation: () => ({}), useScreenExitGuard: (guard: { dirty: boolean }) => { dirty = guard.dirty; },
    },
    '../ui/DomainControls': {
      ChoiceMenu: ({ label, showLabel }: { label: string; showLabel?: boolean }) => { if (showLabel) visibleSelectors.add(label); return null; },
      ControlButton: Button, Disclosure: View, Facts: View,
    },
    '../ui/TemporalField': { TemporalField: View },
    '../ui/components': {
      Button, Empty: View, Field: ({ label, ...props }: { label: string; value: string; placeholder?: string }) => { fields.set(label, props); return null; },
      Loading: View, Notice: View, Page: View, Row: Button, Section: View,
    },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },
    './SetupCommand': { SetupCommandStatus: View, useSetupCommand: () => ({ busy, run: () => assert.fail('A presentation change must not write') }) },
    './SetupCommandPolicy': {},
  };
  const exports = {} as typeof import('../src/features/GovernanceScreen');
  runInNewContext(code, { exports, URLSearchParams, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } }, { filename: file.pathname });
  const html = renderToStaticMarkup(React.createElement(exports.GovernanceScreen, { href, onNavigate: destination => navigations.push(destination) }));
  return { html, buttons, fields, visibleSelectors, navigations, back, dirty };
}

test('register distinguishes no matching families from an empty catalogue and keeps existing choices reachable', () => {
  const mismatched = render({ families: [family] });
  assert.match(mismatched.html, /No policy families match this institution profile/);
  assert.match(mismatched.html, /Other policy families/);
  mismatched.buttons.get('Review institution profile')?.onPress();
  mismatched.buttons.get('Privacy')?.onPress();
  assert.deepEqual(mismatched.navigations, ['/more/governance?section=profile', registerHref + '&policy=privacy']);
  assert.equal(render({ families: [family], busy: true }).buttons.get('Review institution profile')?.disabled, true);

  const empty = render();
  assert.match(empty.html, /No policy families are available/);
  assert.doesNotMatch(empty.html, /match this institution profile|Other policy families|Review institution profile/);

  const matched = render({ families: [{ ...family, applicable: true }] });
  assert.match(matched.html, /Privacy/);
  assert.doesNotMatch(matched.html, /No policy families|Other policy families|Review institution profile/);
});

test('governance labels selectors and offers examples without populating or dirtying drafts', () => {
  const authority = render({ href: '/more/governance' });
  assert.ok(authority.visibleSelectors.has('Governance section'));
  for (const name of ['Legal operator', 'Lead officeholder', 'Authority basis title', 'Authority reference']) {
    assert.equal(authority.fields.get(name)?.value, '', name);
    assert.match(authority.fields.get(name)?.placeholder ?? '', /^e\.g\. /, name);
  }
  assert.equal(authority.dirty, false);

  const draft = render({ href: registerHref + '&policy=privacy', families: [family] });
  assert.equal(draft.back?.fallbackHref, registerHref);
  assert.equal(draft.back?.title, 'Back to policies');
  assert.equal(draft.back?.titleWhenReturningToFallback, true);
  for (const name of ['Summary', 'Policy text', 'Institution source note']) {
    assert.equal(draft.fields.get(name)?.value, '', name);
    assert.match(draft.fields.get(name)?.placeholder ?? '', /^e\.g\. /, name);
  }
  assert.equal(draft.dirty, false);

  const profile = render({ href: '/more/governance?section=profile' });
  for (const name of ['Institution type', 'Management', 'Delivery mode', 'Staff count']) assert.ok(profile.visibleSelectors.has(name), name);
  assert.match(profile.fields.get('Education levels, separated by commas')?.placeholder ?? '', /primary, secondary/);
  assert.equal(profile.fields.get('Education levels, separated by commas')?.value, '');
  assert.equal(profile.dirty, false);
});
