import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React, { act, createContext, useContext, useState } from 'react';
import ts from 'typescript';
import * as backPolicy from '../src/lib/back-policy';
import * as backPresentation from '../src/lib/back-presentation';
import * as backTraversal from '../src/lib/back-browser-traversal';
import * as assistantOverlay from '../src/lib/assistant-overlay';
import * as assistantPresentation from '../src/lib/assistant-presentation-policy';
import * as tabs from '../src/lib/campus-tabs';
import * as configuration from '../src/lib/tab-configuration';
import { canonicalNativeHref } from '../src/lib/navigation';

const require = createRequire(import.meta.url);
const { createRoot } = require('react-dom/client') as { createRoot(node: Element): { render(node: React.ReactNode): void; unmount(): void } };
const { JSDOM } = require('jsdom') as { JSDOM: new (html: string, options: { url: string }) => { window: Window & typeof globalThis } };
const listHref = '/areas/messages/diary?scope=self';
const datedHref = '/areas/messages/diary?date=2026-10-23&scope=self';
const itemHref = listHref + '&diary_id=diary-item';
const sourceFile = new URL('../src/ui/BackNavigation.tsx',import.meta.url);
const compiled = ts.transpileModule(readFileSync(sourceFile,'utf8'),{ compilerOptions: {
  jsx: ts.JsxEmit.ReactJSX,module: ts.ModuleKind.CommonJS,target: ts.ScriptTarget.ES2022,esModuleInterop: true,
} }).outputText;

type State = backPolicy.CampusNavigationState;
type Route = backPolicy.CampusNavigationRoute;
type Exports = typeof import('../src/ui/BackNavigation');
type Button = { text: string; onPress(): void };

function route(key: string, href: string): Route {
  const url = new URL(href,'https://campus.test');
  return { key,name: '[...path]',params: { path: url.pathname.split('/').slice(2),...Object.fromEntries(url.searchParams) } };
}
function fixture(routes: Route[]): State {
  const state = (key: string,type: string,children: Route[]): State => ({
    key,type,index: children.length - 1,routes: children,stale: false,routeKeySeq: 10,routeNames: [...new Set(children.map(child => child.name))],
  });
  return state('root','stack',[{ key: 'campus',name: '(campus)',state: state('tabs','tab',[
    { key: 'areas',name: 'areas',state: state('areas-stack','stack',routes) },
  ]) }]);
}

async function mountReturn(list: string, platform: 'ios' | 'web' = 'ios', actualBrowserPrior?: string) {
  const dom = new JSDOM('<div id="root"></div>',{ url: 'https://campus.test' + list });
  const old = { window: globalThis.window,document: globalThis.document,IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis,{ window: dom.window,document: dom.window.document,IS_REACT_ACT_ENVIRONMENT: true });
  const commits: string[] = [], prompts: Button[][] = [];
  let discards = 0, closes = 0, destination = '';
  const retained = route('retained-diary',list), item = route('diary-detail',itemHref);
  let tree = fixture([retained]);
  let mode = 'compact';
  const session = { scopeKey: 'actor:campus:live',ready: true,status: 'authenticated',user: { id: 'actor' } };
  const routeContext = createContext({ key: retained.key });
  const assistantOwner = createContext(false);
  const navigation = { dispatch(action: { type: string; payload: State }) {
    commits.push(action.type);
    tree = action.payload;
  },setOptions() {} };
  const router = {
    push(href: string) {
      assert.equal(href,itemHref);
      tree = fixture([retained,item]);
      dom.window.history.pushState({ id: 'item-entry' },'',href);
    },
    replace(href: string) {
      commits.push('replace');
      destination = href;
      tree = fixture([retained,route('replacement-diary',href)]);
      dom.window.history.replaceState({ id: 'replacement-entry' },'',href);
    },
    back() { commits.push('back'); tree = fixture([retained]); },
    setParams() { assert.fail('a semantic return must leave the detail owner'); },
  };
  if (platform === 'web') {
    dom.window.history.replaceState({ id: 'list-entry' },'',list);
    Object.defineProperty(dom.window.history,'back',{ value: () => {
      commits.push('browser-back'); tree = fixture([retained]);
      dom.window.history.replaceState({ id: 'list-entry' },'',list);
    } });
    Object.defineProperty(dom.window,'navigation',{ value: {
      currentEntry: { index: 1,key: 'item-browser-entry' },
      entries: () => [{ index: 0,sameDocument: true,url: 'https://campus.test' + (actualBrowserPrior ?? list) }],
      addEventListener() {},removeEventListener() {},
    } });
  }
  const dependencies: Record<string,unknown> = {
    react: React,'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { Platform: { OS: platform },Keyboard: { dismiss() {} },BackHandler: { addEventListener() { return { remove() {} }; } } },
    'expo-router': { useIsFocused: () => true,useNavigation: () => navigation,useRootNavigation: () => navigation,useRootNavigationState: () => tree,useRoute: () => useContext(routeContext),useRouter: () => router,useUnstableGlobalHref: () => itemHref,usePreventRemove: () => () => {} },
    '../auth/SessionProvider': { useSession: () => session },'../lib/api': { captureApiContext: () => ({ assertCurrent() {} }) },
    '../lib/campus-tabs': tabs,'../lib/tab-configuration': configuration,'../lib/navigation': { canonicalNativeHref },'../lib/back-policy': backPolicy,
    '../lib/assistant-presentation-policy': assistantPresentation,'../lib/assistant-overlay': assistantOverlay,
    './assistant-presentation-context': { useAssistantPresentationState: () => ({ mode,active: true,setExpanded() {} }) },
    './assistant-overlay-context': { AssistantOverlayOwnerContext: assistantOwner },'./Alert': { Alert: { alert(_title: string,_message: string,buttons: Button[]) { prompts.push(buttons); } } },
    '../lib/back-browser-traversal': backTraversal,'../lib/back-presentation': backPresentation,
  };
  const exports = {} as Exports;
  runInNewContext(compiled,{ exports,window: dom.window,Map,Set,URL,JSON,setTimeout,clearTimeout,require(name: string) { assert.ok(name in dependencies,name); return dependencies[name]; } });
  let actions!: ReturnType<Exports['useCampusNavigation']>, back!: ReturnType<Exports['useHeaderBack']>;
  let setDraft!: (next: string) => void, setBusy!: (next: boolean) => void, setModal!: (next: boolean) => void;
  function Probe() {
    const [draft,changeDraft] = useState(''), [busy,changeBusy] = useState(false), [modal,changeModal] = useState(false);
    setDraft = changeDraft; setBusy = changeBusy; setModal = changeModal;
    actions = exports.useCampusNavigation();
    back = exports.useHeaderBack();
    exports.usePageNavigationTitle('Diary');
    exports.useScreenExitGuard({ dirty: !!draft,blocked: busy,draftSignature: draft,onLeave() { discards++; changeDraft(''); } });
    return React.createElement(React.Fragment,null,React.createElement('div',null,draft),
      modal ? React.createElement(exports.ScreenBack,{ title: 'Close editor', onPress() { closes++; changeModal(false); }, preservesDraft: true }) : null);
  }
  const renderer = createRoot(dom.window.document.getElementById('root')!);
  const focused = () => backPolicy.focusedCampusRoute(tree)!;
  const render = () => act(async () => renderer.render(React.createElement(exports.BackNavigationProvider,null,
    React.createElement(routeContext.Provider,{ value: { key: focused().key } },React.createElement(Probe,{ key: focused().key })))));
  await render();
  await act(async () => actions.onNavigate(itemHref));
  await render();
  assert.equal(focused().key,item.key);
  return {
    transition(signal = new AbortController().signal) { actions.navigateWorkspaceUi(datedHref,signal,() => commits.push('admit')); },
    manualBack: () => back.onPress(),render,
    setDraft: (value: string) => setDraft(value),setBusy: (busy: boolean) => setBusy(busy),setModal: (open: boolean) => setModal(open),
    expand: () => { mode = 'fullscreen'; },
    text: () => dom.window.document.body.textContent,
    focused: () => ({ key: focused().key,href: backPolicy.campusHrefForRoute(tree,focused().key) }),
    commits,prompts,discards: () => discards,closes: () => closes,destination: () => destination,
    async dispose() { await act(async () => renderer.unmount()); Object.assign(globalThis,old); dom.window.close(); },
  };
}

test('managed Diary return replaces the detail with the requested date and leaves the retained undated list unchanged', async () => {
  const h = await mountReturn(listHref);
  try {
    await act(async () => h.transition());
    assert.deepEqual(h.commits,['admit','replace']);
    assert.equal(h.destination(),datedHref);
    await h.render();
    assert.deepEqual(h.focused(),{ key: 'replacement-diary',href: datedHref });
    await act(async () => h.manualBack());
    assert.deepEqual(h.focused(),{ key: 'retained-diary',href: listHref });
  } finally { await h.dispose(); }
});

test('managed exact return reuses the mounted native owner and manual Back keeps visiting the real origin', async () => {
  const exact = await mountReturn('/areas/messages/diary?scope=self&date=2026-10-23');
  try {
    await act(async () => exact.transition());
    assert.deepEqual(exact.commits,['admit','RESET']);
    assert.equal(exact.focused().key,'retained-diary');
  } finally { await exact.dispose(); }
  const manual = await mountReturn(listHref);
  try {
    await act(async () => manual.manualBack());
    assert.deepEqual(manual.commits,['RESET']);
    assert.deepEqual(manual.focused(),{ key: 'retained-diary',href: listHref });
  } finally { await manual.dispose(); }
});

test('exact browser Back requires the real prior browser URL to agree with the retained app origin', async () => {
  for (const prior of [datedHref,listHref]) {
    const h = await mountReturn(datedHref,'web',prior);
    try {
      await act(async () => h.transition());
      assert.deepEqual(h.commits,['admit',prior === datedHref ? 'browser-back' : 'replace']);
    } finally { await h.dispose(); }
  }
});

test('managed return keeps the draft and does not admit a blocked, cancelled or stale leave', async () => {
  const h = await mountReturn(listHref);
  const button = (text: string) => h.prompts.at(-1)!.find(choice => choice.text === text)!.onPress();
  try {
    await act(async () => { h.setDraft('original draft'); h.setBusy(true); });
    await act(async () => h.transition());
    assert.equal(h.prompts.length,0);
    await act(async () => h.setBusy(false));
    await act(async () => h.transition());
    await act(async () => button('Keep editing'));
    assert.match(h.text()!,/original draft/);
    const abort = new AbortController();
    await act(async () => h.transition(abort.signal));
    abort.abort();
    await act(async () => button('Discard and leave'));
    await act(async () => h.transition());
    await act(async () => h.setDraft('newer user draft'));
    await act(async () => button('Discard and leave'));
    assert.match(h.text()!,/newer user draft/);
    await act(async () => h.transition());
    await act(async () => h.setModal(true));
    await act(async () => button('Discard and leave'));
    assert.equal(h.closes(),0);
    await act(async () => h.setModal(false));
    await act(async () => h.transition());
    h.expand(); await h.render();
    await act(async () => button('Discard and leave'));
    assert.deepEqual(h.commits,[]);
    assert.equal(h.discards(),0);
    assert.match(h.text()!,/newer user draft/);
  } finally { await h.dispose(); }
});

test('an explicit current discard permits the request once through the ordinary draft guard', async () => {
  const h = await mountReturn(listHref);
  try {
    await act(async () => h.setDraft('unchanged user draft'));
    await act(async () => h.transition());
    assert.deepEqual(h.commits,[]);
    assert.equal(h.discards(),0);
    const discard = h.prompts[0]!.find(choice => choice.text === 'Discard and leave')!;
    await act(async () => { discard.onPress(); discard.onPress(); });
    assert.equal(h.discards(),1);
    assert.deepEqual(h.commits,['admit','replace']);
    assert.equal(h.destination(),datedHref);
  } finally { await h.dispose(); }
});
