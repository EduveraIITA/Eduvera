import assert from 'node:assert/strict';
import test from 'node:test';
import {campusKeyboardOverlap,campusMapControlLayout,campusPanelHeight} from '../src/lib/campus-workspace-layout';
import {fitSceneViewport,sceneViewportInsets} from '../../packages/contracts/src/campus-scenes/sceneGeometry';
test('keyboard padding uses actual host intersection below native header, not keyboard height',()=>{assert.equal(campusKeyboardOverlap({y:180,height:620},480),320);assert.equal(campusKeyboardOverlap({y:180,height:300},480),0);assert.equal(campusKeyboardOverlap({y:100,height:700},null),0);assert.equal(campusKeyboardOverlap({y:200,height:100},100),100);});
test('Android resized host and floating keyboard outside host add no second inset',()=>{assert.equal(campusKeyboardOverlap({y:180,height:280},460),0);assert.equal(campusKeyboardOverlap({y:180,height:280},800),0);for(const height of [0,NaN,-1])assert.equal(campusKeyboardOverlap({y:10,height},400),0);});
test('phone keyboard reserves most available space for a scrollable panel and a bounded map strip',()=>{assert.equal(campusPanelHeight(300,false,true),236);assert.equal(campusPanelHeight(200,false,true),152);assert.equal(campusPanelHeight(0,false,true),0);assert.equal(campusPanelHeight(600,false,false),300);assert.equal(campusPanelHeight(600,true,false),456);assert.ok(campusPanelHeight(120,false,false)>=100);});
test('phone interior entry leaves the real floor usable below its controls instead of the expanded outdoor sheet',()=>{
 const host=650,width=390,bounds={x:337.76936,y:280.95536,width:133.66528,height:111.97128},outline={width:119.344,height:97.65};
 const mapSize=(expanded:boolean,interior:boolean)=>{const height=host-campusPanelHeight(host,expanded,false,interior);const {viewportInsets}=campusMapControlLayout(height,interior,false);return {width,height,topInset:viewportInsets.top,bottomInset:viewportInsets.bottom};};
 const before=mapSize(true,false),after=mapSize(false,true),oldFit=fitSceneViewport(before,bounds),fit=fitSceneViewport(after,bounds);
 assert.ok(sceneViewportInsets(before).height<120);assert.ok(sceneViewportInsets(after).height>240);
 assert.ok(outline.width*oldFit.scale<115);assert.ok(outline.width*fit.scale>240);assert.ok(outline.height*fit.scale>195);
 assert.ok(fit.scale>oldFit.scale*2,'entering a floor leaves room for a useful drawing alongside immediate sheet actions');
});
test('expanded floor details keep a bounded map while short/landscape hosts and keyboard remain finite',()=>{
 for(const host of [0,120,200,300,400,600,650,844,1024,NaN]){
  const available=Number.isFinite(host)?host:0,resting=campusPanelHeight(host,false,false,true),expanded=campusPanelHeight(host,true,false,true);
  assert.ok(resting>=0&&resting<=available);assert.ok(expanded>=resting&&expanded<=available);
  assert.equal(campusPanelHeight(host,false,true,true),campusPanelHeight(host,false,true),'indoor mode does not change keyboard ownership');
  if(available>=600){assert.ok(available-expanded>=Math.min(156,available*.24)-1e-6,'reading full details retains a compact map strip');assert.ok(available-resting>=.6*available,'resting indoor details retain substantial floor space');}
 }
 assert.equal(campusPanelHeight(650,false,false,true),650*.35);assert.equal(campusPanelHeight(650,true,false,true),494);
});
test('a resting panel reserves the measured native dock outside its useful details viewport',()=>{
 for(const interior of [false,true])for(const expanded of [false,true])for(const dock of [34,94,110,140]){
  const host=650,withDock=campusPanelHeight(host,expanded,false,interior,dock),usable=campusPanelHeight(host-dock,expanded,false,interior);
  assert.ok(Math.abs(withDock-dock-usable)<1e-6,'dock space does not consume the chosen usable panel height');
  assert.ok(withDock<=host&&withDock>=dock);
  assert.equal(campusPanelHeight(host,expanded,true,interior,dock),campusPanelHeight(host,expanded,true,interior),'keyboard overlap already excludes the dock');
 }
 const dock=110,panel=campusPanelHeight(650,false,false,true,dock);
 assert.ok(panel-dock-56>=44,'the resting floor sheet exposes a complete action below its heading and above the dock');
 assert.ok(650-panel>310,'the drawing retains a bounded map viewport, even with a dock');
 for(const dock of [NaN,-1,Infinity])assert.equal(campusPanelHeight(650,false,false,true,dock),campusPanelHeight(650,false,false,true));
 assert.equal(campusPanelHeight(80,false,false,true,110),80,'a short host never overflows its actual bounds');
});

test('compact expanded map strips retain floor context but do not stack overlapping toolbars, zoom and keyboard controls',()=>{
 const indoor=campusMapControlLayout(156,true,false),outdoor=campusMapControlLayout(156,false,false);
 assert.equal(indoor.floor,true);assert.equal(indoor.toolbar,false);assert.equal(indoor.zoom,false);
 assert.equal(outdoor.toolbar,true);assert.equal(outdoor.zoom,false);
 assert.deepEqual(indoor.viewportInsets,{top:62,bottom:8});
 const resting=campusMapControlLayout(400,true,false);assert.ok(resting.floor&&resting.toolbar&&resting.zoom);assert.deepEqual(resting.viewportInsets,{top:112,bottom:62});
 const keyboard=campusMapControlLayout(64,true,true);assert.ok(!keyboard.floor&&!keyboard.toolbar&&!keyboard.zoom);
});

test('a short landscape floor panel keeps one full scroll target above the tray and compact reply', () => {
  const host = 300, combinedDock = 180;
  for (const expanded of [false, true]) {
    const panel = campusPanelHeight(host, expanded, false, true, combinedDock);
    assert.ok(panel - combinedDock - 56 >= 44);
    assert.ok(panel < host);
  }
});
