import assert from 'node:assert/strict';
import test from 'node:test';
import {fitFocusedSceneViewport,resizeSceneViewport} from '../../packages/contracts/src/campus-scenes/sceneViewportFocus';
import {fitSceneViewport,sceneViewportInsets,type SceneBounds} from '../../packages/contracts/src/campus-scenes/sceneGeometry';
import type {CampusSceneDocument,CampusSceneElement} from '../../packages/contracts/src/campus-scenes/types';
import {initialCampusCamera,nativeCampusFramingBounds,nativeCampusCameraViewport,nativeCampusPlaceFocus,resolveNativeCampusCamera,sameCampusCamera,type NativeCampusCameraInput} from '../src/lib/campus-camera';
import {scenePlaceFocus} from '../../packages/contracts/src/campus-scenes/scenePlaceCamera';
const outline=[{x:400,y:500},{x:500,y:500},{x:500,y:550},{x:400,y:550}],room:CampusSceneElement={id:'room',kind:'room',label:'Room',geometry:{type:'polygon',points:outline},space_id:'room',floor_id:'floor',review_state:'reviewed'};
const scene:CampusSceneDocument={schema_version:1,name:'Campus',bounds:{width:10000,height:8000,unit:'relative'},source:{kind:'manual',label:'Published drawing'},elements:[room]};
const size={width:390,height:470,topInset:120,bottomInset:76},bounds={x:0,y:0,width:1000,height:1000},focus={x:620,y:500,width:100,height:140};
const input=(changes:Partial<NativeCampusCameraInput>={}):NativeCampusCameraInput=>({key:'building',size,bounds,camera:initialCampusCamera,focus,overview:false,...changes});
const close=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
test('published floor fit uses exact local geometry with proportional padding despite a very large relative campus',()=>{const original=JSON.stringify(scene),oldCrop={x:240,y:340,width:420,height:370},crop=nativeCampusFramingBounds(scene,scene.elements,'2d',{publishedInterior:true,outline,viewBounds:oldCrop});assert.deepEqual(crop,{x:394,y:494,width:112,height:62});const fitted=fitSceneViewport(size,crop),oldFit=fitSceneViewport(size,oldCrop);assert.ok(100*fitted.scale>300);assert.ok(100*oldFit.scale<80);assert.equal(JSON.stringify(scene),original);});
test('floor camera keeps authored negative/global coordinates and never borrows outdoor corners',()=>{const points=outline.map(p=>({x:p.x-900,y:p.y-900})),value={...room,geometry:{...room.geometry,points}},crop=nativeCampusFramingBounds({...scene,elements:[value]},[value],'2d',{publishedInterior:true,outline:points});assert.equal(crop.x,-506);assert.equal(crop.y,-406);assert.equal(crop.width,112);assert.ok(crop.x+crop.width<0);});
test('draft editor image and reviewed proposal framing keep the supplied source bounds unchanged',()=>{const source={x:100,y:200,width:900,height:700};assert.equal(nativeCampusFramingBounds(scene,scene.elements,'2d',{publishedInterior:false,outline,viewBounds:source}),source);});
test('focused building refits against numeric panel-resized viewport and control insets',()=>{const first=resolveNativeCampusCamera(null,input({size:{...size,height:790}})),next=resolveNativeCampusCamera(first.frame,input({camera:first.camera}));assert.deepEqual(next.frame.viewport,fitFocusedSceneViewport(size,focus,bounds));assert.equal(next.frame.intent,'focus');const point={x:focus.x+focus.width/2,y:focus.y+focus.height/2},inset=sceneViewportInsets(size);assert.ok(point.x*next.frame.viewport.scale+next.frame.viewport.x>0);assert.ok(point.x*next.frame.viewport.scale+next.frame.viewport.x<size.width);const y=point.y*next.frame.viewport.scale+next.frame.viewport.y;assert.ok(y>=inset.top&&y<=size.height-inset.bottom);});
test('an URL acknowledgement reset after the child frames a new selection cannot strand the camera at the campus origin',()=>{const first=resolveNativeCampusCamera(null,input()),reset=resolveNativeCampusCamera(first.frame,input({camera:initialCampusCamera}));assert.equal(reset.changed,true);assert.deepEqual(reset.frame.viewport,first.frame.viewport);assert.ok(reset.camera.initialized);const acknowledged=resolveNativeCampusCamera(reset.frame,input({camera:reset.camera}));assert.equal(acknowledged.changed,false);assert.ok(sameCampusCamera(reset.camera,acknowledged.camera));});
test('manual pan and zoom survive resized host/insets through actual world viewport preservation',()=>{const first=resolveNativeCampusCamera(null,input()),manual=resolveNativeCampusCamera(first.frame,input({camera:{...first.camera,zoom:4,x:20,y:25}})),larger={...size,width:650,height:700,bottomInset:110};assert.equal(manual.frame.intent,'manual');const resized=resolveNativeCampusCamera(manual.frame,input({camera:manual.camera,size:larger}));assert.deepEqual(resized.frame.viewport,resizeSceneViewport(manual.frame.viewport,size,larger,bounds));assert.equal(resized.frame.intent,'manual');});
test('existing initialized camera is restored on a new fullscreen renderer instead of refocusing its selection',()=>{const camera={zoom:4,x:15,y:20,initialized:true},value=resolveNativeCampusCamera(null,input({camera}));assert.deepEqual(value.frame.viewport,nativeCampusCameraViewport(camera,size,bounds));assert.equal(value.frame.intent,'manual');});
test('scrolling preview always fits its host and does not emit camera shifts when selection or size changes',()=>{
 const interactive=resolveNativeCampusCamera(null,input({overview:true}));
 const previous=resolveNativeCampusCamera(interactive.frame,input({camera:{...interactive.camera,zoom:4,x:20,y:35}}));
 const preview=resolveNativeCampusCamera(previous.frame,input({key:'today-preview',fixedFit:true,overview:true,camera:previous.camera}));
 assert.deepEqual(preview.frame.viewport,fitSceneViewport(size,bounds));assert.equal(preview.frame.intent,'fit');assert.equal(preview.changed,false);
 const resized={width:320,height:540,topInset:8,bottomInset:8};
 const next=resolveNativeCampusCamera(preview.frame,input({key:'today-preview',fixedFit:true,overview:true,camera:previous.camera,size:resized,focus:{x:7,y:8,width:80,height:90}}));
 assert.deepEqual(next.frame.viewport,fitSceneViewport(resized,bounds));assert.equal(next.changed,false);
 const full=resolveNativeCampusCamera(null,input({key:'full-map',overview:true}));assert.notDeepEqual(full.frame.viewport,preview.frame.viewport);
});
test('Fit map uses the exact available viewport and acknowledgements do not create a framing loop',()=>{const first=resolveNativeCampusCamera(null,input()),fitted=resolveNativeCampusCamera(first.frame,input({camera:{...initialCampusCamera,initialized:true}}));assert.equal(fitted.frame.intent,'fit');assert.deepEqual(fitted.frame.viewport,fitSceneViewport(size,bounds));const ack=resolveNativeCampusCamera(fitted.frame,input({camera:fitted.camera}));assert.equal(ack.changed,false);const changedInsets={...size,topInset:70,bottomInset:35};const resized=resolveNativeCampusCamera(ack.frame,input({camera:ack.camera,size:changedInsets}));assert.deepEqual(resized.frame.viewport,fitSceneViewport(changedInsets,bounds));});
test('a new actual floor or focus re-frames once, while equivalent new source objects preserve manual intent',()=>{const first=resolveNativeCampusCamera(null,input()),manual=resolveNativeCampusCamera(first.frame,input({camera:{...first.camera,zoom:4,x:20,y:25}})),same=resolveNativeCampusCamera(manual.frame,input({camera:manual.camera,bounds:{...bounds},focus:{...focus}}));assert.equal(same.frame.intent,'manual');assert.equal(same.changed,false);const floor=resolveNativeCampusCamera(same.frame,input({key:'floor',camera:same.camera,focus:null,bounds:{x:394,y:494,width:112,height:62}}));assert.equal(floor.frame.intent,'fit');close(floor.frame.viewport.scale,fitSceneViewport(size,floor.frame.bounds).scale);});
test('room focus padding follows its floor while authored geometry and outdoor framing remain unchanged',()=>{
 const office={...room,id:'office',space_id:'office-place',geometry:{type:'polygon' as const,points:[{x:425,y:510},{x:440,y:510},{x:440,y:525},{x:425,y:525}]}},document={...scene,elements:[room,office]},before=JSON.stringify(document);
 const focused=nativeCampusPlaceFocus(document,office.id,'2d','floor')!,legacy=scenePlaceFocus(document,office.id,'2d','floor')!;
 assert.ok(focused.bounds.width<25);assert.ok(legacy.bounds.width>900);assert.ok(focused.bounds.x>400);
 const floor=nativeCampusFramingBounds(document,document.elements,'2d',{publishedInterior:true,outline}),framed=resolveNativeCampusCamera(null,input({key:'office',size:{...size,height:480},bounds:floor,focus:focused.bounds}));
 assert.ok(15*framed.frame.viewport.scale>130,'an office is an inspectable destination, not a tiny floor overview');
 assert.deepEqual(nativeCampusPlaceFocus(document,office.id,'2d',null),scenePlaceFocus(document,office.id,'2d',null));
 assert.equal(nativeCampusPlaceFocus(document,office.id,'2d','foreign-floor'),null);assert.equal(nativeCampusPlaceFocus(document,'missing','2d','floor'),null);
 assert.equal(JSON.stringify(document),before);
});
test('an exact indoor resource keeps its footprint and floor-local focus even with a large campus unit',()=>{
 const desk:CampusSceneElement={id:'desk',label:'Registry computer',kind:'fixture',asset_key:'computer',width:1.2,depth:.6,rotation_deg:25,space_id:null,floor_id:'floor',holding_id:'exact-holding',review_state:'reviewed',geometry:{type:'point',points:[{x:432,y:517}]}};
 const document={...scene,elements:[room,desk]},before=JSON.stringify(document),focused=nativeCampusPlaceFocus(document,desk.id,'2d','floor')!;
 assert.ok(focused.bounds.width<7);assert.ok(focused.bounds.height<7);assert.ok(focused.key.includes('desk'));assert.equal(JSON.stringify(document),before);
 const lone=nativeCampusPlaceFocus({...document,elements:[desk]},desk.id,'2d','floor')!;assert.ok(lone.bounds.width<3,'a lone resource cannot borrow outdoor campus corners for padding');
});

test('editor Fit centers the whole drawing between the left palette and bottom tray', () => {
  const editor = { width: 1024, height: 680, leftInset: 344, rightInset: 16, topInset: 74, bottomInset: 210, allowFitPan: true };
  const framed = resolveNativeCampusCamera(null, input({ size: editor, focus: null, overview: true }));
  const visible = sceneViewportInsets(editor);
  const draw = framed.frame.viewport;
  assert.equal(framed.frame.intent, 'fit');
  close(draw.x + draw.scale * (bounds.x + bounds.width / 2), visible.left + visible.width / 2);
  close(draw.y + draw.scale * (bounds.y + bounds.height / 2), visible.top + visible.height / 2);
  assert.ok(draw.x >= visible.left && draw.y >= visible.top);
  assert.ok(draw.x + draw.scale * bounds.width <= editor.width - visible.right);
  assert.ok(draw.y + draw.scale * bounds.height <= editor.height - visible.bottom);
});

test('editor overlay transitions preserve a manual mapping until explicit Fit', () => {
  const editor = { width: 1024, height: 680, topInset: 74, bottomInset: 65, allowFitPan: true };
  const first = resolveNativeCampusCamera(null, input({ size: editor }));
  const fitting = resolveNativeCampusCamera(first.frame, input({ size: editor, camera: initialCampusCamera }));
  assert.deepEqual(fitting.frame.viewport, fitSceneViewport(editor, bounds));
  const panned = resolveNativeCampusCamera(fitting.frame, input({ size: editor, camera: { ...fitting.camera, x: fitting.camera.x + 140, y: fitting.camera.y + 40 } }));
  assert.equal(panned.frame.intent, 'manual');
  const panels = { ...editor, leftInset: 340, bottomInset: 210 };
  const opened = resolveNativeCampusCamera(panned.frame, input({ size: panels, camera: panned.camera }));
  close(opened.frame.viewport.x, panned.frame.viewport.x);
  close(opened.frame.viewport.y, panned.frame.viewport.y);
  close(opened.frame.viewport.scale, panned.frame.viewport.scale);
  const fitted = resolveNativeCampusCamera(opened.frame, input({ size: panels, camera: initialCampusCamera }));
  assert.equal(fitted.frame.intent, 'fit');
  assert.deepEqual(fitted.frame.viewport, fitSceneViewport(panels, bounds));
});
