import assert from 'node:assert/strict';
import test from 'node:test';
import type {CampusSceneDocument,CampusSceneElement,CampusSceneSpace} from '../../packages/contracts/src/campus-scenes/types';
import {suggestSceneWalkingLinks} from '../../packages/contracts/src/campus-scenes/sceneWalkingSuggestions';
import {findSceneWalkingRoute} from '../../packages/contracts/src/campus-scenes/sceneWalking';

test('walking suggestions only use existing drawing, stay unreviewed, and do not imply accessible or crossing paths',()=>{
 const spaces:CampusSceneSpace[]=[{id:'gate',campus_id:'a',parent_space_id:null,name:'Gate',code:'G',kind:'outdoor'},{id:'library',campus_id:'a',parent_space_id:null,name:'Library',code:'L',kind:'building'}];
 const feature=(id:string,kind:CampusSceneElement['kind'],space_id:string|null,geometry:CampusSceneElement['geometry'],asset_key?:CampusSceneElement['asset_key']):CampusSceneElement=>({id,kind,space_id,geometry,asset_key,label:id,review_state:'reviewed',floor_id:null});
 const gate=feature('gate','fixture','gate',{type:'point',points:[{x:5,y:25}]},'gate');
 const library=feature('library','building','library',{type:'polygon',points:[{x:85,y:20},{x:99,y:20},{x:99,y:40},{x:85,y:40}]});
 const path=feature('walk','path',null,{type:'polyline',points:[{x:5,y:25},{x:45,y:25},{x:85,y:25}]});
 const wall=feature('wall','path',null,{type:'polyline',points:[{x:5,y:20},{x:85,y:20}]},'boundary_wall');
 const document:CampusSceneDocument={schema_version:1,name:'Campus',bounds:{width:100,height:100,unit:'metres'},source:{kind:'manual',label:'Sketch'},elements:[gate,library,path,wall]};
 const result=suggestSceneWalkingLinks(document,spaces);
 assert.deepEqual(result.pathIds,['walk']);assert.equal(result.endpointCount,2);
 assert.deepEqual(result.document.elements[2]!.geometry,path.geometry);assert.equal(result.document.elements[2]!.review_state,'needs_review');
 assert.deepEqual(result.document.elements[2]!.navigation,{walkable:true,accessible:false,status:'open',start_space_id:'gate',end_space_id:'library'});
 assert.equal(findSceneWalkingRoute(result.document,{fromSpaceId:'gate',toSpaceId:'library'}).status,'unavailable');
 const reviewed={...result.document,elements:result.document.elements.map(element=>({...element,review_state:'reviewed' as const}))};
 assert.equal(findSceneWalkingRoute(reviewed,{fromSpaceId:'gate',toSpaceId:'library'}).status,'available');
 assert.equal(findSceneWalkingRoute(reviewed,{fromSpaceId:'gate',toSpaceId:'library',accessibleOnly:true}).status,'unavailable');
 assert.deepEqual(suggestSceneWalkingLinks(reviewed,spaces).pathIds,[]);
});
