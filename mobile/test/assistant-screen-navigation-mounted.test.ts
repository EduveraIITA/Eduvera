import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act } from 'react';
import * as query from '@tanstack/react-query';
import ts from 'typescript';
import { ApiError } from '../src/lib/api-client';
import * as assistantAccess from '../src/lib/assistant-access';
import * as assistantCommand from '../src/lib/assistant-command';
import * as assistantNavigation from '../src/lib/assistant-navigation';
import * as assistantPolicy from '../src/lib/assistant-policy';
import * as assistantCopy from '../src/features/assistant/assistant-copy';
import * as conversationPresentation from '../src/features/assistant/conversation-presentation';
import * as assistantInput from '../../packages/contracts/src/assistant-input-request';
import * as navigationWire from '../../packages/contracts/src/assistant-navigation';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(container: Element): { render(children: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } };
query.notifyManager.setScheduler(queueMicrotask);
const source = new URL('../src/features/AssistantScreen.tsx', import.meta.url);
const compiled = ts.transpileModule(readFileSync(source,'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX,
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
const threadId = '10000000-0000-4000-8000-000000000001', runId = '10000000-0000-4000-8000-000000000002';
const clientId = '10000000-0000-4000-8000-000000000003', createdAt = '2026-12-03T06:00:00Z';
const destination = { key: 'nav_01234567890123456789', label: 'Calendar', href: '/areas/calendar' };
const previous = { id: '10000000-0000-4000-8000-000000000004', question: 'How can I check upcoming campus dates?',
  answer: 'Calendar lists published dates. Would you like to look at it together?', status: 'completed', progress: '',
  provider: 'vertex', model: 'conversation-fixture', created_at: '2026-12-03T05:59:00Z', action: null, evidence: [] };

const scenarios = {
  none: 'opens one correlated screen while the provider is unavailable',
  focus: 'ignores a result arriving after a focus change',
  background: 'ignores a result arriving after backgrounding',
  stop: 'ignores a result arriving after Stop',
  followup: 'opens a correlated screen for a natural follow-up',
  explanation: 'shows an explanation and waits for a tap to open its suggested screen',
} as const;
for (const [scenario, description] of Object.entries(scenarios)) test(`the mounted Assistant ${description}`, async () => {
  const dom = new JSDOM('<div id="root"></div>'), oldWindow = globalThis.window, oldDocument = globalThis.document;
  Object.assign(globalThis,{ window: dom.window,document: dom.window.document,IS_REACT_ACT_ENVIRONMENT: true });
  const scopeKey = `actor:campus:live:${scenario}`, queryClient = new query.QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const session = { user: { id: 'actor', role: 'admin', active_school_id: 'campus' }, memberships: [], schoolId: 'campus', environment: { mode: 'live' }, status: 'authenticated', scopeKey };
  const modelReady = scenario === 'followup' || scenario === 'explanation';
  const question = scenario === 'followup' ? 'Yes, let’s look at that together.'
    : scenario === 'explanation' ? 'Where would I find the campus dates we discussed?' : 'Open Calendar';
  const answer = scenario === 'explanation' ? 'Use Calendar to browse published dates by month. The list view groups them by day.' : 'I found Calendar.';
  let entryToken = 'same-workspace:1', activeState = 'active';
  const appState = { addEventListener(_name: string, listener: (state: string) => void) { onAppState = listener; return { remove() {} }; } };
  let onAppState: (state: string) => void = () => {};
  let completeRun: (() => void) | undefined, answered = false, detailReads = 0;
  let composer: { value: string; locked: boolean; sendDisabled: boolean; onChange(value: string): void; onSend(): void; onStop(): void } | undefined;
  const posts: unknown[] = [], opened: string[] = [];
  const apiFetch = async (path: string, init?: RequestInit) => {
    if (path === '/api/v1/auth/pro-features/') return { enabled: true };
    if (path === '/api/v1/agent/status?portal=principal') return { provider: 'vertex', model: 'conversation-fixture', ready: modelReady, local: false,
      tools: 1, pro_features_enabled: true, confirmation_required: true, navigation_protocol: '1' };
    if (path === '/api/v1/agent/threads?portal=principal') return { threads: [{ id: threadId,title: 'Workspace',updated_at: createdAt }] };
    const detail = `/api/v1/agent/threads/${threadId}`;
    if (path === detail) {
      detailReads++;
      return { id: threadId,title: 'Workspace',runs: [...(modelReady ? [previous] : []), ...(answered ? [{ id: runId,question,answer,
        status: 'completed',progress: '',provider: 'vertex',model: 'conversation-fixture',created_at: createdAt,action: null,evidence: [],navigation: {
          version: '1',thread_id: threadId,run_id: runId,client_id: clientId,mode: scenario === 'explanation' ? 'choices' : 'open',destinations: [destination],
        } }] : [])] };
    }
    if (path === `${detail}/messages`) {
      posts.push(JSON.parse(String(init?.body)));
      await new Promise<void>(resolve => { completeRun = () => { answered = true; resolve(); }; });
      return { run_id: runId };
    }
    if (path === `${detail}/runs/${runId}/cancel`) return { cancelled: false,outcome: 'dispatch_committed' };
    throw new Error(`Unexpected request: ${path}`);
  };
  const children = ({ children }: React.PropsWithChildren) => React.createElement(React.Fragment,null,children);
  const omitted = () => null;
  const presentation = () => ({ active: true,expanded: true,mode: 'split',entryToken,requestRevision: 0,frame: { width: 500,height: 700 },
    workspaceHref: '/areas/messages/assignments?scope=person&person_id=private-id&draft=private-text' });
  const dependency: Record<string,unknown> = {
    react: React,'react/jsx-runtime': require('react/jsx-runtime'), '@tanstack/react-query': query,
    'react-native': { AppState: appState,View: children,Text: children,ScrollView: children,StyleSheet: { create: (style: unknown) => style },Platform: { OS: 'web' },Linking: {} },
    'react-native-svg': {},'expo-clipboard': {},'expo-crypto': { randomUUID: () => clientId,digestStringAsync: async () => scopeKey,CryptoDigestAlgorithm: { SHA256: 'SHA256' } },
    '../lib/device-storage': { getItemAsync: async () => null,setItemAsync: async () => {},deleteItemAsync: async () => {} },
    '../../../packages/contracts/src/assistant-input-request': assistantInput,'../../../packages/contracts/src/assistant-navigation': navigationWire,
    '../auth/SessionProvider': { useSession: () => session },'../lib/assistant-access': assistantAccess,'../lib/assistant-input': {},
    '../lib/assistant-navigation': assistantNavigation,'../lib/api': { apiFetch,ApiError,getApiOrigin: () => 'https://fixture.example' },'../lib/api-policy': {},'../lib/query':{useCampusTransportHealthy:()=>false},
    '../ui/BackNavigation': { useScreenExitGuard() {} },'../ui/components': { Button: omitted,Empty: omitted,Loading: omitted,Notice: omitted,Row: omitted,
      PageBody: ({ children,footer }: React.PropsWithChildren<{ footer?: React.ReactNode }>) => React.createElement(React.Fragment,null,children,footer) },
    '../ui/theme': { useTheme: () => ({ colors: {} }) },'../ui/AssistantMark': { AssistantMark: omitted },
    '../ui/AssistantPresentation': { useAssistantPresentation: presentation,useAssistantOperationContext: () => () => {
      const token = entryToken;
      return () => { if (token !== entryToken || activeState !== 'active') throw new Error('Stale overlay'); };
    } },
    '../lib/assistant-command': assistantCommand,'../lib/assistant-policy': assistantPolicy,'../lib/assistant-a2ui': { assistantReplyMessages: (_id: string, text: string) => [text] },
    '../lib/campus-a2ui': {},'../ui/DomainControls': { ControlButton: ({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress(): void }) =>
      React.createElement('button', { disabled,onClick: onPress },title),InfoDisclosure: children,Facts: omitted },'../ui/Alert': {},
    './assistant/AssistantConversationUI': { ConversationComposer: (input: NonNullable<typeof composer>) => { composer = input; return null; },
      ConversationCanvas: children,ConversationEmpty: omitted,ConversationHistory: omitted,ConversationToolbar: omitted,ResponseCopyControl: omitted,
      ConversationTurn: children,ConversationBubble: children },
    './assistant/conversation-presentation': conversationPresentation,'./assistant/assistant-copy': assistantCopy,
    './assistant/AssistantInputForm': {},'./campus/CampusA2uiSurface': { CampusA2uiSurface: ({ messages }: { messages: string[] }) => React.createElement('span', null, messages.join(' ')) },
  };
  const exports: { AssistantScreen?: React.ComponentType<{ href: string; onNavigate(href: string, assertCurrent: () => void): void }> } = {};
  runInNewContext(compiled,{ exports,URL,URLSearchParams,setTimeout,clearTimeout,require(name: string) {
    assert.ok(name in dependency,name); return dependency[name];
  } },{ filename: source.pathname,timeout: 1000 });
  const renderer = createRoot(dom.window.document.getElementById('root')!);
  const wait = async (predicate: () => boolean) => {
    for (let turn = 0; turn < 50; turn++) {
      if (predicate()) return;
      await act(async () => { await new Promise(resolve => setTimeout(resolve,2)); });
    }
    assert.fail('Assistant did not settle');
  };
  try {
    await act(async () => renderer.render(React.createElement(query.QueryClientProvider,{ client: queryClient },React.createElement(exports.AssistantScreen!,{
      href: '/areas/assistant/conversation',onNavigate(href, assertCurrent) { assertCurrent(); opened.push(href); },
    }))));
    await wait(() => composer?.locked === false);
    if (!modelReady) {
      await act(async () => { composer!.onChange('Explain Calendar'); });
      assert.equal(composer!.sendDisabled,true);
      await act(async () => { composer!.onSend(); });
    }
    await act(async () => { composer!.onChange(question); });
    assert.equal(composer!.sendDisabled,false);
    await act(async () => composer!.onSend());
    await wait(() => !!completeRun && composer?.locked === true);
    assert.deepEqual(posts,[{ question,client_id: clientId,
      workspace_context: { version: '1',screen_key: '/areas/messages/assignments|scope:person' } }]);
    await act(async () => {
      if (scenario === 'focus') entryToken = 'other-workspace:2';
      if (scenario === 'background') { activeState = 'background'; onAppState(activeState); activeState = 'active'; onAppState(activeState); }
      if (scenario === 'stop') composer!.onStop();
      completeRun!();
    });
    if (scenario !== 'focus') await wait(() => composer?.locked === false);
    await act(async () => queryClient.invalidateQueries({ queryKey: ['campus',scopeKey,'assistant-thread'] }));
    assert.deepEqual(opened, scenario === 'none' || scenario === 'followup' ? [destination.href] : []);
    if (scenario === 'explanation') {
      assert.ok(dom.window.document.body.textContent?.includes(answer));
      const choice = Array.from(dom.window.document.querySelectorAll('button')).find(button => button.textContent === 'Open Calendar');
      assert.ok(choice && !choice.disabled);
      const draft = 'Help me check the events next.';
      await act(async () => { composer!.onChange(draft); });
      const readsBeforeChoice = detailReads;
      await act(async () => { choice.click(); });
      await wait(() => opened.length === 1);
      assert.deepEqual(opened,[destination.href]);
      assert.ok(detailReads > readsBeforeChoice,'The suggested link needs a fresh authorized detail response.');
      assert.equal(composer!.value,draft);
    }
  } finally {
    await act(async () => { renderer.unmount(); queryClient.clear(); await new Promise(resolve => setImmediate(resolve)); });
    Object.assign(globalThis,{ window: oldWindow,document: oldDocument,IS_REACT_ACT_ENVIRONMENT: false }); dom.window.close();
  }
});
