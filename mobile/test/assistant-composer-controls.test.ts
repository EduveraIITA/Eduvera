import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as presentation from '../src/features/assistant/conversation-presentation';
import * as theme from '../src/ui/theme-tokens';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const source = ts.transpileModule(readFileSync(new URL('../src/features/assistant/AssistantConversationUI.tsx', import.meta.url), 'utf8'), { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;
type ComposerProps = React.ComponentProps<typeof import('../src/features/assistant/AssistantConversationUI').ConversationComposer>;

async function mounted(exercise: (host: {
  document: Document; render(next?: Partial<ComposerProps>): Promise<void>; click(label: string): Promise<void>;
  expand(view?: 'fullscreen' | 'split'): Promise<void>; type(value: string): Promise<void>;
  events: Array<'send' | 'stop' | 'expand'>;
}) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>'), prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const box = ({ children, style, accessibilityLabel }: React.PropsWithChildren<{ style?: React.CSSProperties[]; accessibilityLabel?: string }>) =>
    React.createElement('div', { style: Object.assign({}, ...(Array.isArray(style) ? style : [])), 'aria-label': accessibilityLabel }, children);
  const Pressable = React.forwardRef<HTMLButtonElement, React.PropsWithChildren<{ disabled?: boolean; onPress?: () => void;
    accessibilityLabel?: string; 'aria-expanded'?: boolean; 'aria-busy'?: boolean; 'aria-pressed'?: boolean }>>((props, ref) => React.createElement('button', {
      ref, disabled: props.disabled, onClick: props.onPress, 'aria-label': props.accessibilityLabel, 'aria-expanded': props['aria-expanded'],
      'aria-busy': props['aria-busy'], 'aria-pressed': props['aria-pressed'],
    }, props.children));
  const Input = React.forwardRef<HTMLTextAreaElement, { value: string; accessibilityLabel: string; editable: boolean; onChangeText: (value: string) => void }>((props, ref) =>
    React.createElement('textarea', { ref, value: props.value, readOnly: !props.editable, 'aria-label': props.accessibilityLabel,
      onInput: event => props.onChangeText(event.currentTarget.value) }));
  const exports = {} as typeof import('../src/features/assistant/AssistantConversationUI');
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: box, Text: box, Pressable, TextInput: Input,
      Platform: { OS: 'web', isPad: false, isTV: false }, StyleSheet: { create: (value: unknown) => value, absoluteFill: {}, hairlineWidth: 1 },
      AccessibilityInfo: {}, findNodeHandle: () => null },
    'react-native-screens/experimental': {}, 'react-native-safe-area-context': {}, '../../ui/AssistantMark': { BrandLoadingIcon: box },
    '../../ui/components': {}, '../../ui/Motion': {}, '../../ui/theme': { useTheme: () => ({ colors: theme.themePalettes.live.light }) },
    '../../ui/theme-tokens': theme, '../../ui/Glass': { Glass: box }, './conversation-presentation': presentation, '../../lib/api-policy': {},
  };
  runInNewContext(source, { exports, window: dom.window, require(name: string) {
    if (name.startsWith('phosphor-react-native/src/icons/')) return { [name.split('/').at(-1) + 'Icon']: box };
    assert.ok(name in mocks, 'Unexpected Composer import ' + name);
    return mocks[name];
  } });
  const events: Array<'send' | 'stop' | 'expand'> = [];
  let props: ComposerProps = { value: '', onChange(value) { props = { ...props, value }; commit(); }, locked: false, busy: false, stopDisabled: false,
    presentation: 'compact',
    onExpand: () => events.push('expand'), onSend: () => events.push('send'), onStop: () => events.push('stop') };
  const commit = () => root.render(React.createElement(exports.ConversationComposer, props));
  const render = async (next?: Partial<ComposerProps>) => { props = { ...props, ...next }; await act(async () => commit()); };
  try {
    await render();
    await exercise({ document: dom.window.document, render, events,
      async expand(view = 'fullscreen') { await render({ presentation: view, onExpand: undefined }); },
      async type(value) {
        const editor = dom.window.document.querySelector('textarea');
        assert.ok(editor);
        await act(async () => { editor.value = value; editor.dispatchEvent(new dom.window.Event('input', { bubbles: true })); });
      },
      async click(label) {
        const button = [...dom.window.document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent) === label);
        assert.ok(button, 'Expected action ' + label); await act(async () => button.click());
      },
    });
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
}

for (const view of ['fullscreen', 'split'] as const) {
  test(`compact and ${view} have one send control and retain the same draft editor`, async () => mounted(async host => {
    const editor = host.document.querySelector('textarea');
    assert.ok(editor);
    const container = editor.parentElement;
    assert.equal(container?.style.flexDirection, 'row');
    assert.deepEqual([...host.document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')), ['Open conversation', 'Send question']);
    await host.type('Keep this draft\nwith its second line');
    await host.click('Open conversation');
    await host.expand(view);
    assert.equal(container?.style.flexDirection, 'column');
    assert.equal(host.document.querySelector('textarea'), editor);
    assert.equal(editor.value, 'Keep this draft\nwith its second line');
    assert.deepEqual([...host.document.querySelectorAll('button')].map(button => button.getAttribute('aria-label')), ['Send question']);
    await host.click('Send question');
    assert.deepEqual(host.events, ['expand', 'send']);
  }));
}

test('Stop remains available while an action is working or awaiting review', async () => mounted(async host => {
  await host.type('An unsent reply');
  await host.render({ locked: true, stopAvailable: true });
  await host.click('Stop request');
  await host.render({ working: 'Working on your request…' });
  await host.click('Stop request');
  assert.deepEqual(host.events, ['stop', 'stop']);
  assert.equal(host.document.querySelector('textarea')?.value, 'An unsent reply');
}));
