import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';
import { themePalettes, type ThemeColors } from '../src/ui/theme-tokens';
import * as labels from '../src/lib/workspace-labels';

const require = createRequire(import.meta.url);
const { renderToStaticMarkup } = require('react-dom/server') as { renderToStaticMarkup(node: React.ReactNode): string };
const code = ts.transpileModule(readFileSync(new URL('../src/features/ResourceLoanStatus.tsx', import.meta.url), 'utf8'), {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function render(state: 'overdue' | 'outstanding' | 'returned' | 'held', colors: ThemeColors) {
  const dependencies: Record<string, unknown> = {
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Text: ({ children, style }: React.PropsWithChildren<{ style: React.CSSProperties }>) => React.createElement('span', { style }, children) },
    '../lib/workspace-labels': labels,
    '../ui/theme': { useTheme: () => ({ colors }) },
  };
  const exports = {} as typeof import('../src/features/ResourceLoanStatus');
  runInNewContext(code, { exports, require(name: string) { assert.ok(name in dependencies, name); return dependencies[name]; } });
  return renderToStaticMarkup(React.createElement(exports.ResourceLoanStatus, { state }));
}

function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

test('only the authoritative overdue status is highlighted and every status remains readable as text', () => {
  for (const world of Object.values(themePalettes)) for (const colors of Object.values(world)) {
    for (const state of ['overdue', 'outstanding', 'returned', 'held'] as const) {
      const markup = render(state, colors);
      assert.match(markup, new RegExp(`>${labels.workspaceStatusLabel(state)}</span>`));
      assert.ok(markup.includes(`color:${state === 'overdue' ? colors.warning : colors.ink}`), markup);
    }
    const foreground = luminance(colors.warning), background = luminance(colors.row);
    assert.ok((Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) >= 4.5, 'warning text must contrast with the facts surface');
  }
});
