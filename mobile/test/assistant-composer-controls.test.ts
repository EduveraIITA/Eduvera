import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import ts from 'typescript';
import * as swipePolicy from '../src/features/assistant/composer-swipe';
import * as presentation from '../src/features/assistant/conversation-presentation';
import * as theme from '../src/ui/theme-tokens';
import type { AssistantBehaviorMode } from '../../packages/contracts/src/assistant-execution-policy';
import type { AssistantComposerModeControl } from '../src/features/assistant/AssistantConversationUI';

const require = createRequire(import.meta.url);
const { JSDOM } = require('jsdom') as { JSDOM: new(html: string) => { window: Window & typeof globalThis } };
const { createRoot } = require('react-dom/client') as { createRoot(node: HTMLElement): { render(node: React.ReactNode): void; unmount(): void } };
const source = ts.transpileModule(readFileSync(new URL('../src/features/assistant/AssistantConversationUI.tsx', import.meta.url), 'utf8'), { compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;
const options = [{ value: 'chat', label: 'Chat' }, { value: 'interactive', label: 'Interactive' }, { value: 'read_only', label: 'Read-only' }] as const;
type PanState = { dx: number; dy: number; numberActiveTouches: number };
type ComposerProps = React.ComponentProps<typeof import('../src/features/assistant/AssistantConversationUI').ConversationComposer>;
type EventTouch = { nativeEvent: object };

async function mounted(platform: 'web' | 'ios', exercise: (host: {
  document: Document; render(next?: Partial<ComposerProps>): Promise<void>; click(label: string): Promise<void>;
  change(mode: Partial<AssistantComposerModeControl>): Promise<void>; focused(value: boolean): void;
  gestures: Array<Record<string, (event: EventTouch, state: PanState) => boolean | void>>;
  events: Array<AssistantBehaviorMode | 'send' | 'stop' | 'expand' | 'collapse'>;
}) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>'), prior = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT') };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(dom.window.document.getElementById('root')!);
  const box = ({ children }: React.PropsWithChildren) => React.createElement('div', null, children);
  const Pressable = React.forwardRef<HTMLButtonElement, React.PropsWithChildren<{ disabled?: boolean; onPress?: () => void;
    accessibilityLabel?: string; 'aria-expanded'?: boolean; 'aria-busy'?: boolean; 'aria-pressed'?: boolean }>>((props, ref) => React.createElement('button', {
      ref, disabled: props.disabled, onClick: props.onPress, 'aria-label': props.accessibilityLabel, 'aria-expanded': props['aria-expanded'],
      'aria-busy': props['aria-busy'], 'aria-pressed': props['aria-pressed'],
    }, props.children));
  const gestures: Array<Record<string, (event: EventTouch, state: PanState) => boolean | void>> = [];
  let focused = false;
  const Input = React.forwardRef<{ isFocused: () => boolean }, { value: string; accessibilityLabel: string }>((props, ref) => {
    React.useImperativeHandle(ref, () => ({ isFocused: () => focused }));
    return React.createElement('textarea', { value: props.value, readOnly: true, 'aria-label': props.accessibilityLabel });
  });
  const exports = {} as typeof import('../src/features/assistant/AssistantConversationUI');
  const mocks: Record<string, unknown> = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View: box, Text: box, Pressable, TextInput: Input,
      Platform: { OS: platform, isPad: false, isTV: false }, StyleSheet: { create: (value: unknown) => value, absoluteFill: {}, hairlineWidth: 1 },
      AccessibilityInfo: { announceForAccessibility() {} }, findNodeHandle: () => null,
      PanResponder: { create: (handlers: typeof gestures[number]) => { gestures.push(handlers); return { panHandlers: {} }; } } },
    'react-native-screens/experimental': {}, 'react-native-safe-area-context': {}, '../../ui/AssistantMark': { BrandLoadingIcon: box },
    '../../ui/components': {}, '../../ui/Motion': {}, '../../ui/theme': { useTheme: () => ({ colors: theme.themePalettes.live.light }) },
    '../../ui/theme-tokens': theme, '../../ui/Glass': { Glass: box }, './conversation-presentation': presentation,
    './composer-swipe': swipePolicy, '../../lib/api-policy': {},
  };
  runInNewContext(source, { exports, window: dom.window, require(name: string) {
    if (name.startsWith('phosphor-react-native/src/icons/')) return { [name.split('/').at(-1) + 'Icon']: box };
    assert.ok(name in mocks, 'Unexpected Composer import ' + name);
    return mocks[name];
  } });
  const events: Array<AssistantBehaviorMode | 'send' | 'stop' | 'expand' | 'collapse'> = [];
  let modeControl: AssistantComposerModeControl = { value: 'chat', enabled: true, pending: false, options, onChange: mode => events.push(mode) };
  let props: ComposerProps = { value: '', onChange() {}, locked: false, busy: false, stopDisabled: false, modeControl,
    onSwipeExpand: () => events.push('expand'), onSend: () => events.push('send'), onStop: () => events.push('stop') };
  const render = async (next?: Partial<ComposerProps>) => { props = { ...props, ...next }; await act(async () => root.render(React.createElement(exports.ConversationComposer, props))); };
  try {
    await render();
    await exercise({ document: dom.window.document, render, gestures, events,
      focused(value) { focused = value; },
      async change(next) { modeControl = { ...modeControl, ...next }; await render({ modeControl }); },
      async click(label) {
        const button = [...dom.window.document.querySelectorAll('button')].find(node => (node.getAttribute('aria-label') ?? node.textContent) === label);
        assert.ok(button, 'Expected action ' + label); await act(async () => button.click());
      },
    });
  } finally { await act(async () => root.unmount()); dom.window.close(); Object.assign(globalThis, prior); }
}

test('inline mode choices remain available during a pending selection without sending or replacing a draft', async () => {
  await mounted('web', async host => {
    await host.render({ value: 'Keep this draft' });
    await host.click('Assistant mode, Chat, current mode');
    assert.equal(host.document.activeElement?.textContent, 'Chat');
    assert.equal(host.document.activeElement?.getAttribute('aria-pressed'), 'true');
    assert.equal(host.document.querySelector('[aria-expanded]')?.getAttribute('aria-expanded'), 'true');
    assert.match(host.document.body.textContent ?? '', /Interactive/);
    await host.click('Interactive');
    assert.deepEqual(host.events, ['interactive']);
    assert.equal(host.document.activeElement?.getAttribute('aria-label'), 'Assistant mode, Chat, current mode');
    await host.change({ value: undefined, pending: true, options: options.filter(option => option.value !== 'interactive') });
    await host.click('Changing mode…');
    assert.equal(host.document.querySelector('[aria-expanded]')?.getAttribute('aria-busy'), 'true');
    assert.doesNotMatch(host.document.body.textContent ?? '', /Interactive/);
    assert.equal(host.document.querySelector('textarea')?.value, 'Keep this draft');
    await host.click('Read-only');
    assert.deepEqual(host.events, ['interactive', 'read_only']);
    await host.render({ working: 'Working…' });
    await host.click('Stop request');
    assert.deepEqual(host.events, ['interactive', 'read_only', 'stop']);
    assert.equal(host.document.querySelector('textarea')?.value, 'Keep this draft');
  });
});

test('iPhone swipes use only deliberate one-finger motion and keep selection in a populated focused draft', async () => {
  await mounted('ios', async host => {
    const [editor, band] = host.gestures;
    assert.ok(editor && band);
    const stub = { nativeEvent: {} };
    function move(target: typeof editor, dx: number, dy: number, touches = 1) {
      return target.onMoveShouldSetPanResponder!(stub, { dx, dy, numberActiveTouches: touches });
    }
    function release(target: typeof editor, dx: number, dy: number, cancel = false) {
      target.onPanResponderGrant!(stub, { dx: 0, dy: 0, numberActiveTouches: 1 });
      if (cancel) target.onPanResponderMove!(stub, { dx, dy, numberActiveTouches: 2 });
      target.onPanResponderRelease!(stub, { dx, dy, numberActiveTouches: 0 });
    }
    assert.equal(move(editor, -55, 0, 2), false);
    assert.equal(move(editor, -40, -35), false);
    host.focused(true);
    assert.equal(move(editor, -35, 0), true);
    release(editor, -48, 0);
    assert.deepEqual(host.events, ['interactive']);
    await host.render({ value: 'Select this text' });
    assert.equal(move(editor, -40, 0), false);
    assert.equal(move(band, -40, 0), true);
    release(band, -50, 0, true);
    assert.deepEqual(host.events, ['interactive']);
    assert.equal(move(band, 0, -34), true);
    release(band, 0, -48);
    assert.deepEqual(host.events, ['interactive', 'expand']);
    await host.render({ onSwipeExpand: undefined, onSwipeCollapse: () => host.events.push('collapse') });
    assert.equal(move(band, 0, -25), false);
    assert.equal(move(band, 0, 29), true);
    release(band, 0, 49);
    assert.deepEqual(host.events, ['interactive', 'expand', 'collapse']);
    await host.change({ options: options.filter(option => option.value !== 'interactive') });
    assert.equal(move(band, -26, 0), true);
    release(band, -51, 0);
    assert.deepEqual(host.events, ['interactive', 'expand', 'collapse', 'read_only']);
    await host.change({ value: undefined, pending: true });
    assert.equal(move(band, 40, 0), false);
  });
});
