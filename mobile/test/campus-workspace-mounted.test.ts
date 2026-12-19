import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React, { act } from 'react';
import ts from 'typescript';
import * as layout from '../src/lib/campus-workspace-layout';

const require = createRequire(import.meta.url), { JSDOM } = require('jsdom'), { createRoot } = require('react-dom/client');
type Props = Record<string, any>;
const flatten = (value: any): Props => Array.isArray(value) ? Object.assign({}, ...value.map(flatten)) : value ?? {};
const Box = ({ children }: Props) => React.createElement('div', null, children);
const Text = ({ children }: Props) => React.createElement('span', null, children);
const View = React.forwardRef<HTMLDivElement, Props>(function View({ children, style }, ref) {
  const flat = flatten(style);
  return React.createElement('div', { ref, 'data-panel-height': flat.borderTopWidth !== undefined && typeof flat.height === 'number' ? flat.height : undefined, 'data-panel-bottom': flat.borderTopWidth !== undefined ? flat.paddingBottom : undefined, 'data-choice-width': flat.maxWidth===440?flat.maxWidth:undefined }, children);
});
const Pressable = React.forwardRef<HTMLButtonElement, Props>(function Pressable({ children, accessibilityLabel, accessibilityState, disabled, onPress }, ref) {
  return React.createElement('button', { ref, 'aria-label': accessibilityLabel, 'aria-pressed': accessibilityState?.selected, 'aria-expanded': accessibilityState?.expanded, disabled, onClick: onPress }, children);
});

function workspace(isFocused: () => boolean,bottomOverlap=0,gestures?:Props,components?:Props,width=393) {
  const Insets = React.createContext(bottomOverlap);
  const ScrollView = ({ children,style,contentContainerStyle }: Props) => React.createElement('div',{ 'data-panel-scroll-flex': flatten(style).flex, 'data-scroll-content-bottom': flatten(contentContainerStyle).paddingBottom },children);
  const dependencies: Props = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': { View, Text, Pressable, ScrollView, Platform: { OS: 'ios' }, useWindowDimensions:()=>({width,height:852}), Keyboard: { metrics: () => null, addListener: () => ({ remove() {} }), dismiss() {} }, Dimensions: { get: () => ({ height: 844 }) }, PanResponder: { create: (callbacks:Props) => { if(gestures)Object.assign(gestures,callbacks);return {panHandlers:{}}; } }, StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 } },
    'expo-router': { useIsFocused: isFocused }, 'expo-router/react-navigation': { HeaderShownContext: React.createContext(true) },
    '../../ui/Motion': { MotionModal: ({ visible, children,transparent,onRequestClose }: Props) => visible ? React.createElement('div', { 'data-campus-modal': 'open','data-modal-transparent':Boolean(transparent),'onKeyDown':(e:React.KeyboardEvent)=>{if(e.key==='Escape')onRequestClose();} }, children) : null, useDisclosureMotion:()=>()=>{} },
    'react-native-safe-area-context': { SafeAreaProvider: Box, SafeAreaView: Box },
    '../../ui/components': { NativePageSafeArea: Box, SearchField:({label,value,onChangeText}:Props)=>React.createElement('input',{'aria-label':label,value,onChange:(e:React.ChangeEvent<HTMLInputElement>)=>onChangeText(e.target.value)}) }, '../../ui/ExecutionBanner': { ExecutionBanner: () => null },
    '../../ui/theme': { useTheme: () => ({ colors: { canvas: '#111', surface: '#222', ink: '#fff' } }) },
    '../../ui/native-screen-insets': { NativeScreenInsetsProvider: ({ children,disabled }: Props) => React.createElement(Insets.Provider,{ value: disabled?0:bottomOverlap },children), useNativeScreenInsets: () => ({ bottom: React.useContext(Insets) }) },
    '../../lib/campus-workspace-layout': layout, '../../ui/BackNavigation': { usePageNavigationTitle() {} }, '../../ui/OperatingPane':{useFocusOnOperatingPane(){}},
  };
  const exports: Props = {}, source = ts.transpileModule(readFileSync(new URL('../src/features/campus/CampusWorkspace.tsx', import.meta.url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  runInNewContext(source, { exports, requestAnimationFrame: (callback: () => void) => callback(), require(name: string) {
    if (name.startsWith('phosphor-react-native/src/icons/')) return { [name.split('/').at(-1)! + 'Icon']: () => null };
    assert.ok(name in dependencies, name); return dependencies[name];
  } });
  if(components)components.CampusChoices=exports.CampusChoices;
  return exports.CampusWorkspace;
}

async function mounted(run: (container: HTMLElement, renderer: any) => Promise<void>) {
  const dom = new JSDOM('<div id="root"></div>'), previous = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: (globalThis as Props).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById('root')!, renderer = createRoot(container);
  try { await run(container, renderer); }
  finally { await act(async () => renderer.unmount()); Object.assign(globalThis, previous); dom.window.close(); }
}

const props = () => ({ expanded: true, panel: 'place', title: 'Ground floor', panelContent: React.createElement('p', null, 'Exact room and resource links'), floorControls: React.createElement('p', null, 'Campus · Ground floor'), selectionKey: 'building:ground', onPanel() {}, onZoomIn() {}, onZoomOut() {}, onFit() {}, canZoomIn: true, canZoomOut: false });

test('a retained fullscreen campus yields to its source route on blur and restores on Back without rewriting fullscreen state', async () => {
  let focused = true, mapMounts = 0, mapUnmounts = 0;
  const Screen = workspace(() => focused), expansions: boolean[] = [];
  function Map() { React.useEffect(() => { mapMounts++; return () => { mapUnmounts++; }; }, []); return React.createElement('p', null, 'Published floor'); }
  await mounted(async (container, renderer) => {
    const render = () => act(async () => renderer.render(React.createElement(Screen, { ...props(), onExpandedChange: (value: boolean) => expansions.push(value), map: () => React.createElement(Map) })));
    await render(); assert.ok(container.querySelector('[data-campus-modal="open"]')); assert.match(container.textContent!, /Published floor/);
    focused = false; await render();
    assert.equal(container.querySelector('[data-campus-modal]'), null, 'the report/source screen must not remain covered by the retained campus Modal');
    assert.equal(mapUnmounts, 1);
    focused = true; await render();
    assert.ok(container.querySelector('[data-campus-modal="open"]')); assert.equal(mapMounts, 2);
    assert.deepEqual(expansions, [], 'route focus changes preserve the retained URL/fullscreen choice for Back');
  });
});

test('entering an interior returns expanded details to their map-first resting height, while selecting a room on that floor does not undo the chosen detent', async () => {
  const Screen = workspace(() => true);
  await mounted(async (container, renderer) => {
    let selectionKey = 'building', floorControls:React.ReactNode=undefined;
    const render = () => act(async () => renderer.render(React.createElement(Screen, { ...props(), floorControls, selectionKey, map: () => React.createElement('p', null, 'Floor plan') })));
    const panelHeight = () => Number(container.querySelector('[data-panel-height]')?.getAttribute('data-panel-height'));
    await render(); assert.equal(panelHeight(),layout.campusPanelHeight(600,false,false));
    const expand = () => container.querySelector<HTMLButtonElement>('[aria-label="Expand map details"]')!;
    await act(async () => expand().click()); assert.equal(panelHeight(),layout.campusPanelHeight(600,true,false));
    await render(); assert.equal(panelHeight(),layout.campusPanelHeight(600,true,false),'ordinary rerenders preserve the chosen detail height');
    selectionKey='building:ground';floorControls=React.createElement('p',null,'Campus · Ground floor');await render();
    assert.equal(panelHeight(),layout.campusPanelHeight(600,false,false,true),'new floor gets readable map space immediately');
    await act(async()=>expand().click());
    selectionKey='building:ground:registry';await render();
    assert.equal(panelHeight(),layout.campusPanelHeight(600,true,false,true),'same floor selection retains reading detent');
    assert.ok(container.querySelector('[aria-label="Collapse map details"]'));
  });
});

test('native dock exclusion belongs to the details frame, while fullscreen and a closed panel retain their own inset owner', async () => {
  const dock=110,Screen=workspace(()=>true,dock),mapInsets:number[]=[];
  await mounted(async(container,renderer)=>{
    const render=(fullscreen:boolean,panel:string|null='place')=>act(async()=>renderer.render(React.createElement(Screen,{...props(),expanded:fullscreen,panel,map:(bottom:number)=>{mapInsets.push(bottom);return React.createElement('p',null,'Floor drawing');}})));
    await render(false);
    const panel=container.querySelector('[data-panel-height]')!;
    assert.equal(Number(panel.getAttribute('data-panel-height')),layout.campusPanelHeight(600,false,false,true,dock));
    assert.equal(Number(panel.getAttribute('data-panel-bottom')),dock);
    const scroll=container.querySelector('[data-panel-scroll-flex]')!;
    assert.equal(scroll.getAttribute('data-panel-scroll-flex'),'1');
    assert.equal(scroll.getAttribute('data-scroll-content-bottom'),'24','content does not reserve the same dock a second time');
    assert.equal(mapInsets.at(-1),0,'the details frame separates the map from the dock');
    await render(true);
    assert.ok(container.querySelector('[data-campus-modal="open"]'));
    assert.equal(container.querySelector('[data-panel-bottom]')?.getAttribute('data-panel-bottom'),'0','fullscreen SafeAreaView already owns the system bottom');
    await render(false,null);
    assert.equal(container.querySelector('[data-panel-height]'),null);
    assert.equal(mapInsets.at(-1),dock,'a closed panel keeps the canvas edge-to-edge and offsets map controls instead');
  });
});


test('the visible campus map Search control opens its manual search panel', async () => {
  const Screen = workspace(() => true);
  await mounted(async (container, renderer) => {
    const opened: string[] = [];
    await act(async () => renderer.render(React.createElement(Screen, {
      ...props(), expanded: false, panel: null, map: () => null,
      onPanel: (name: string) => opened.push(name),
    })));
    const button = container.querySelector<HTMLButtonElement>('button[aria-label="Find a place"]');
    assert.ok(button);
    await act(async () => button.click());
    assert.deepEqual(opened, ['search']);
  });
});

test('marker selection keeps general tools inactive and opens the tools sheet rather than dismissing it',async()=>{
 const Screen=workspace(()=>true);const opened:(string|null)[]=[];
 await mounted(async(container,renderer)=>{
  const render=(panelKind:'selection'|'standard')=>act(async()=>renderer.render(React.createElement(Screen,{...props(),expanded:false,panel:'layers',panelKind,onPanel:(value:string|null)=>opened.push(value),map:()=>null})));
  await render('selection');
  const tools=()=>container.querySelector<HTMLButtonElement>('button[aria-label="Map tools"]')!;
  assert.equal(tools().getAttribute('aria-pressed'),'false');await act(async()=>tools().click());assert.deepEqual(opened,['layers']);
  await render('standard');assert.equal(tools().getAttribute('aria-pressed'),'true');await act(async()=>tools().click());assert.deepEqual(opened,['layers',null]);
 });
});

test('quick actions stay outside the independent details scroll and the handle snaps between the two accessible detents',async()=>{
 const gestures:Props={};const Screen=workspace(()=>true,0,gestures);
 await mounted(async(container,renderer)=>{
  await act(async()=>renderer.render(React.createElement(Screen,{...props(),expanded:false,panelActions:React.createElement('button',{id:'primary-action'},'Open floor'),panelSubtitle:'Teaching building',map:()=>React.createElement('p',null,'Actual map')})));
  const scroll=container.querySelector('[data-panel-scroll-flex]')!;
  const action=container.querySelector('#primary-action')!;
  assert.ok(action&&!scroll.contains(action),'primary action is always available above independently scrolling details');
  assert.match(container.textContent!,/Teaching building/);
  assert.equal(gestures.onMoveShouldSetPanResponder(null,{dx:20,dy:1}),false);
  assert.equal(gestures.onMoveShouldSetPanResponder(null,{dx:1,dy:-28}),true);
  const panelHeight=()=>Number(container.querySelector('[data-panel-height]')?.getAttribute('data-panel-height'));
  assert.equal(panelHeight(),layout.campusPanelHeight(600,false,false,true));
  await act(async()=>gestures.onPanResponderRelease(null,{dy:-50}));
  assert.equal(panelHeight(),layout.campusPanelHeight(600,true,false,true));assert.ok(container.querySelector('[aria-label="Collapse map details"]'));
  await act(async()=>gestures.onPanResponderRelease(null,{dy:50}));
  assert.equal(panelHeight(),layout.campusPanelHeight(600,false,false,true));assert.ok(container.querySelector('[aria-label="Expand map details"]'));
 });
});

test('short campus choices use a compact transparent picker, preserve the exact selected option and dismiss after selection',async()=>{
 const components:Props={};workspace(()=>true,0,undefined,components,1100);const Choose=components.CampusChoices;
 await mounted(async(container,renderer)=>{
  const selected:string[]=[];let closed=0;
  await act(async()=>renderer.render(React.createElement(Choose,{visible:true,title:'Academic Block',options:[{id:'ground',name:'Ground floor'},{id:'first',name:'First floor'},{id:'second',name:'Second floor'}],selected:'first',onSelect:(id:string)=>selected.push(id),onClose:()=>{closed++;}})));
  const modal=container.querySelector('[data-campus-modal]')!;assert.equal(modal.getAttribute('data-modal-transparent'),'true');assert.ok(container.querySelector('[data-choice-width="440"]'),'desktop picker is bounded');assert.equal(container.querySelector('input'),null);
  const buttons=[...container.querySelectorAll<HTMLButtonElement>('button')];const current=buttons.find(b=>b.textContent==='First floor')!;assert.equal(current.getAttribute('aria-pressed'),'true');
  await act(async()=>buttons.find(b=>b.textContent==='Second floor')!.click());assert.deepEqual(selected,['second']);assert.equal(closed,1);
 });
});

test('long campus choices retain the searchable modal and the Back/Escape dismissal callback',async()=>{
 const components:Props={};workspace(()=>true,0,undefined,components);const Choose=components.CampusChoices;
 await mounted(async(container,renderer)=>{
  let closed=0;
  await act(async()=>renderer.render(React.createElement(Choose,{visible:true,title:'Choose campus',options:Array.from({length:10},(_,i)=>({id:`${i}`,name:`Campus ${i}`})),onSelect(){},onClose:()=>{closed++;}})));
  const modal=container.querySelector('[data-campus-modal]')!;assert.equal(modal.getAttribute('data-modal-transparent'),'false');assert.ok(container.querySelector('input[aria-label="Search campuses"]'));
  await act(async()=>modal.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.equal(closed,1);
 });
});
