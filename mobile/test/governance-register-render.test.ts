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

function render({ href = registerHref, families = [], busy = false, suggestedCountry }: { href?: string; families?: PolicyFamily[]; busy?: boolean; suggestedCountry?: string } = {}) {
  const navigations: string[] = [];
  const buttons = new Map<string, { onPress: () => void; disabled?: boolean }>();
  const fields = new Map<string, { value: string; placeholder?: string }>();
  const visibleSelectors = new Set<string>();
  const geography = new Map<string, string>();
  let back: { fallbackHref?: string; title?: string; titleWhenReturningToFallback?: boolean } | undefined;
  let dirty: boolean | undefined;
  const workspace = {
    profile: { school_id: 'test-school', institution_kind: 'unspecified', country_code: '', education_levels: [], regulator_codes: [] },
    suggested_country_code: suggestedCountry,
    authority: { issues: [], sources: [], offices: [], bodies: [], rules: [] },
    families, metrics: { applicable: families.filter(item => item.applicable).length, published: 0, in_review: 0, review_due: 0 },
  } as unknown as GovernanceWorkspace;
  const View = ({ children, title }: React.PropsWithChildren<{ title?: string }>) => React.createElement('div', null, title, children);
  const Button = ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled?: boolean }) => {
    buttons.set(title, { onPress, disabled });
    return React.createElement('button', { disabled }, title);
  };
  const dependencies: Record<string, unknown> = {
    'expo-crypto': { randomUUID: () => '00000000-0000-4000-8000-000000000001' }, react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-native': { Text: View, View, Switch: View },
    '../lib/workspace-labels': {}, '../lib/scoped-read-policy': scopedRead,
    '../lib/use-institution-calendar-preferences': { useInstitutionCalendarPreferences: () => ({ locale: 'en-GB' }) },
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
    '../ui/InstitutionGeographyFields': { CountryChoice: ({ label, value }: { label: string; value: string }) => { geography.set(label, value); return null; } },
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
  return { html, buttons, fields, visibleSelectors, navigations, back, dirty, geography };
}

test('register distinguishes unsupported templates and keeps retained policy records reachable', () => {
  const mismatched = render({ families: [family] });
  assert.match(mismatched.html, /No policy templates match this regulatory profile/);
  assert.doesNotMatch(mismatched.html, /Privacy|Existing policies outside the current profile/);
  mismatched.buttons.get('Review institution profile')?.onPress();
  assert.deepEqual(mismatched.navigations, ['/more/governance?section=profile']);
  assert.equal(render({ families: [family], busy: true }).buttons.get('Review institution profile')?.disabled, true);

  const historical = render({ families: [{ ...family, current_version_id: 'published', current_version: 1 }] });
  assert.match(historical.html, /Existing policies outside the current profile/);
  historical.buttons.get('Privacy')?.onPress();
  assert.deepEqual(historical.navigations, [registerHref + '&policy=privacy']);

  const empty = render();
  assert.match(empty.html, /No policy families are available/);
  assert.doesNotMatch(empty.html, /match this regulatory profile|Review institution profile/);

  const matched = render({ families: [{ ...family, applicable: true }] });
  assert.match(matched.html, /Privacy/);
  assert.doesNotMatch(matched.html, /No policy families|Existing policies outside the current profile|Review institution profile/);
});

test('an in-review policy outside its profile can return to draft and cannot publish', () => {
  const held = render({ href: registerHref + '&policy=privacy', families: [{
    ...family, work_status: 'in_review', work_version: 2, work_revision: 4, work_body_markdown: 'Existing draft body',
  }] });
  assert.match(held.html, /Existing draft body/);
  assert.ok(held.buttons.has('Return for changes'));
  assert.equal(held.buttons.has('Review and publish this version'), false);
  assert.doesNotMatch(held.html, /Fixture guidance/);
});

test('governance labels selectors and offers examples without populating or dirtying drafts', () => {
  const authority = render({ href: '/more/governance' });
  assert.ok(authority.visibleSelectors.has('Governance section'));
  for (const name of ['Legal operator', 'Lead officeholder', 'Authority basis title', 'Authority reference']) {
    assert.equal(authority.fields.get(name)?.value, '', name);
    assert.match(authority.fields.get(name)?.placeholder ?? '', /^e\.g\. /, name);
  }
  assert.equal(authority.dirty, false);

  const draft = render({ href: registerHref + '&policy=privacy', families: [{ ...family, applicable: true }] });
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
  assert.equal(profile.geography.get('Regulatory country or territory'), '');
  assert.equal(profile.dirty, false);
  const suggested = render({ href: '/more/governance?section=profile', suggestedCountry: 'AU' });
  assert.equal(suggested.geography.get('Regulatory country or territory'), 'AU');
  assert.equal(suggested.dirty, false);
});
