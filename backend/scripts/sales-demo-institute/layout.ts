import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneDocumentSchema, scenePayloadHash, type SceneDocument, type SceneElement } from '../../src/campus-scenes/campus-scenes.contracts.js';
import { findSceneWalkingRoute } from '../../../packages/contracts/src/campus-scenes/sceneWalking.js';
import type { CampusSceneDocument } from '../../../packages/contracts/src/campus-scenes/types.js';
import { campusRole, type CampusKey, type InstituteCampus, type InstituteContext } from './shared.js';

type Point = [number, number];
type Box = [number, number, number, number];
type Asset = NonNullable<SceneElement['asset_key']>;
type Material = NonNullable<SceneElement['material']>;
type Roof = NonNullable<SceneElement['roof']>;
type Place = { id: string; code: string; name: string; kind: string; parent_space_id: string | null; status?: string };
type Holding = { id: string; name: string; asset_tag: string | null; space_id: string; tracking_mode: 'individual' | 'pooled'; quantity: number; state: string };
type Building = 'ACADEMIC' | 'LAB-BLOCK' | 'LIBRARY-BLOCK' | 'ADMIN-BLOCK' | 'HOSTEL-BLOCK' | 'AUDITORIUM' | 'DINING';
type Outdoor = 'SPORTS-FIELD' | 'COURT' | 'PARKING';
type LayoutDesign = { bounds: Record<Building | Outdoor, Box>; material: Record<Building, Material>; roof: Record<Building, Roof>; tree: Asset; plantName: string; gardenName: string };
const site = { width: 202, height: 154, unit: 'metres' as const };
const spine = 101, cross = 59, southernCross = 111, arrivalCross = 146, gateY = 150;
const grounds: Box = [3, 4, 199, gateY];
const rect = ([x1,y1,x2,y2]: Box): Point[] => [[x1,y1],[x2,y1],[x2,y2],[x1,y2]];
const center = ([x1,y1,x2,y2]: Box): Point => [(x1+x2)/2,(y1+y2)/2];
const inset = ([x1,y1,x2,y2]: Box, margin: number): Box => [x1+margin,y1+margin,x2-margin,y2-margin];
const round = (value: number) => Math.round(value * 1000) / 1000;
const elementId = (code: string) => `place-${code.toLowerCase()}`;

// The campuses are distinct fictional designs. The same canonical domains and
// asset library are used on every site; the plans are drawings, not surveys.
const designs: Record<CampusKey, LayoutDesign> = {
  TN: {
    bounds: { ACADEMIC:[10,10,87,46], 'LAB-BLOCK':[115,10,192,46], 'ADMIN-BLOCK':[11,72,49,99],
      'LIBRARY-BLOCK':[58,72,91,99], 'HOSTEL-BLOCK':[113,72,159,101], AUDITORIUM:[168,72,194,99], DINING:[113,119,151,143],
      'SPORTS-FIELD':[10,115,61,143], COURT:[70,119,91,143], PARKING:[165,119,193,143] },
    material: { ACADEMIC:'brick', 'LAB-BLOCK':'glass', 'LIBRARY-BLOCK':'neutral', 'ADMIN-BLOCK':'brick', 'HOSTEL-BLOCK':'concrete', AUDITORIUM:'brick', DINING:'neutral' },
    roof:{ ACADEMIC:'flat', 'LAB-BLOCK':'flat', 'LIBRARY-BLOCK':'hip', 'ADMIN-BLOCK':'flat', 'HOSTEL-BLOCK':'flat', AUDITORIUM:'gable', DINING:'hip' },
    tree:'tree_palm', plantName:'Palm and shade garden', gardenName:'Innovation quadrangle',
  },
  JK: {
    bounds: { ACADEMIC:[117,13,193,48], 'LAB-BLOCK':[13,8,84,40], 'ADMIN-BLOCK':[58,70,91,99],
      'LIBRARY-BLOCK':[10,74,48,101], 'HOSTEL-BLOCK':[159,72,194,102], AUDITORIUM:[112,73,152,99], DINING:[117,119,152,142],
      'SPORTS-FIELD':[10,115,61,143], COURT:[70,119,91,143], PARKING:[164,119,194,142] },
    material: { ACADEMIC:'neutral', 'LAB-BLOCK':'concrete', 'LIBRARY-BLOCK':'wood', 'ADMIN-BLOCK':'brick', 'HOSTEL-BLOCK':'brick', AUDITORIUM:'neutral', DINING:'wood' },
    roof:{ ACADEMIC:'gable', 'LAB-BLOCK':'hip', 'LIBRARY-BLOCK':'gable', 'ADMIN-BLOCK':'hip', 'HOSTEL-BLOCK':'gable', AUDITORIUM:'gable', DINING:'gable' },
    tree:'tree_conifer', plantName:'Conifer and alpine planting', gardenName:'Sheltered mountain quadrangle',
  },
  UP: {
    bounds: { ACADEMIC:[10,9,83,45], 'LAB-BLOCK':[120,12,193,46], 'ADMIN-BLOCK':[58,71,89,101],
      'LIBRARY-BLOCK':[11,71,49,100], 'HOSTEL-BLOCK':[115,69,162,103], AUDITORIUM:[170,75,194,103], DINING:[165,118,193,143],
      'SPORTS-FIELD':[10,115,61,143], COURT:[70,119,91,143], PARKING:[115,119,156,143] },
    material: { ACADEMIC:'brick', 'LAB-BLOCK':'concrete', 'LIBRARY-BLOCK':'brick', 'ADMIN-BLOCK':'neutral', 'HOSTEL-BLOCK':'brick', AUDITORIUM:'glass', DINING:'neutral' },
    roof:{ ACADEMIC:'flat', 'LAB-BLOCK':'flat', 'LIBRARY-BLOCK':'hip', 'ADMIN-BLOCK':'hip', 'HOSTEL-BLOCK':'flat', AUDITORIUM:'gable', DINING:'flat' },
    tree:'tree_columnar', plantName:'Formal garden avenue', gardenName:'Founders’ garden court',
  },
};
const buildingAssets: Record<Building,Asset> = { ACADEMIC:'academic','LAB-BLOCK':'laboratory','LIBRARY-BLOCK':'library', 'ADMIN-BLOCK':'administration','HOSTEL-BLOCK':'residence',AUDITORIUM:'auditorium',DINING:'dining' };
const floorSpecs: Partial<Record<Building, string[]>> = { ACADEMIC:['A-G','A-1','A-2'], 'LAB-BLOCK':['LAB-G','LAB-1'], 'LIBRARY-BLOCK':['LIB-G'], 'ADMIN-BLOCK':['ADMIN-G'], 'HOSTEL-BLOCK':['HOSTEL-G','HOSTEL-1'] };
// Canonical IDs remain authoritative. These position lists define a fixed
// reviewed layout for those existing rooms, including indoor circulation.
const floorRooms: Record<string,string[]> = {
  'A-G':['LECT-01','LECT-02','LECT-03','LECT-04'], 'A-1':['LECT-05','LECT-06','LECT-07','LECT-08'], 'A-2':['LECT-09','LECT-10','LECT-11','LECT-12'],
  'LAB-G':['CS-LAB','ECE-LAB','MECH-LAB'], 'LAB-1':['ELECTRICAL-LAB','MAKER-LAB','COMPUTING-LAB'],
  'LIB-G':['LIBRARY','READING-ROOM','SEMINAR'], 'ADMIN-G':['ADMIN','RECEPTION','COUNSELLING','INFIRMARY'],
  'HOSTEL-G':['HOSTEL-01','HOSTEL-02','HOSTEL-03','HOSTEL-04','HOSTEL-05','HOSTEL-06','HOSTEL-OFFICE'],
  'HOSTEL-1':['HOSTEL-07','HOSTEL-08','HOSTEL-09','HOSTEL-10','HOSTEL-11','HOSTEL-12'],
};
const dimensions: Partial<Record<Asset,[number,number,number]>> = {
  desk:[1.5,.65,.75], chair:[.48,.52,.85], computer:[.55,.35,.5], meeting_table:[2.3,1.25,.75], cabinet:[1.35,.55,1.8],
  printer:[.6,.5,.4], whiteboard:[2.2,.15,1.3], projector:[.45,.35,.17], server_rack:[.65,.9,2], fire_extinguisher:[.35,.3,.65],
  first_aid:[.55,.25,.45], door:[1.1,.75,2.1], toilet:[.6,.75,.75], washbasin:[.6,.5,.8], water_point:[.5,.5,1], equipment:[.8,.65,.75], bench:[1.8,.6,.8],
};
function assetForHolding(holding: Holding): Asset {
  const name=`${holding.name} ${holding.asset_tag ?? ''}`.toLowerCase();
  if (/extinguisher|\bext\b/.test(name)) return 'fire_extinguisher';
  if (/projector|\bproj\b/.test(name)) return 'projector';
  if (/whiteboard|smart.?board|blackboard/.test(name)) return 'whiteboard';
  if (/server rack|server cabinet/.test(name)) return 'server_rack';
  if (/workstation|desktop|computer|laptop|\bpc\b/.test(name)) return 'computer';
  if (/printer|photocopier|3d print/.test(name)) return 'printer';
  if (/first.?aid|medical kit/.test(name)) return 'first_aid';
  if (/water purifier|water cooler|water dispenser/.test(name)) return 'water_point';
  if (/bookcase|shelv|cabinet|locker/.test(name)) return 'cabinet';
  if (/chair|stool/.test(name)) return 'chair';
  if (/desk|table|bench/.test(name)) return 'desk';
  return 'equipment';
}
function assetForRoom(code: string): Asset {
  if (code.startsWith('LECT-') || code==='SEMINAR') return 'academic';
  if (code.endsWith('-LAB')) return 'laboratory';
  if (code==='LIBRARY' || code==='READING-ROOM') return 'library';
  if (/^HOSTEL-\d+$/u.test(code)) return 'residence';
  return 'administration';
}

export function buildInstituteLayout(campus: InstituteCampus, spaces: Place[], holdings: Holding[]): SceneDocument {
  const design=designs[campus.key], places=spaces.filter(item=>!item.status||item.status==='active').sort((a,b)=>a.code.localeCompare(b.code));
  const byCode=new Map(places.map(item=>[item.code,item]));
  const byId=new Map(places.map(item=>[item.id,item]));
  const exact=(actual:string[],expected:string[],label:string)=>assert.deepEqual([...actual].sort(),[...expected].sort(),label);
  assert.equal(byCode.size,places.length);
  exact(places.map(place=>place.id),Object.values(campus.places),`${campus.key}: canonical place scope differs`);
  const place=(code:string)=>{const record=byCode.get(code);assert.ok(record,`${campus.key}: missing ${code}`);return record;};
  const boxes: Record<string,Box>={...design.bounds,OUTDOORS:grounds,'MAIN-GATE':[spine-4,gateY-.7,spine+4,gateY+.7]};
  const elements:SceneElement[]=[], usedIds=new Set<string>(), linked=new Set<string>();
  const floors: Record<string,{building:Building;corridor:Box;accessX:number;yMid:number;doorY:number}>={};
  const rooms: Record<string,{floor:string;building:Building;north:boolean}>={};
  const individual=holdings.filter(item=>item.tracking_mode==='individual'&&item.state!=='retired').sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  assert.equal(new Set(individual.map(item=>item.id)).size,individual.length);
  assert.ok(holdings.every(item=>byId.has(item.space_id)),`${campus.key}: inventory outside canonical places`);
  function add(id:string,kind:SceneElement['kind'],label:string,points:Point[],extra:Partial<SceneElement>={}) {
    assert.ok(!usedIds.has(id),`${campus.key}: duplicate scene element ${id}`);usedIds.add(id);
    const type=['building','room','surface'].includes(kind)?'polygon':['path','road'].includes(kind)?'polyline':'point';
    elements.push({id,kind,label,geometry:{type,points:points.map(([x,y])=>({x:round(x),y:round(y)}))},space_id:null,floor_id:null,review_state:'reviewed',...extra});
  }
  function surface(id:string,label:string,box:Box,asset:Asset,material:Material,extra:Partial<SceneElement>={}){add(id,'surface',label,rect(box),{asset_key:asset,material,...extra});}
  function path(id:string,label:string,points:Point[],width:number,material:Material='paving',asset:Asset='paving',extra:Partial<SceneElement>={}){add(id,'path',label,points,{asset_key:asset,material,width,...extra});}
  function outside(id:string,label:string,asset:Asset,x:number,y:number,width:number,height:number,material:Material='metal',extra:Partial<SceneElement>={}){add(id,'fixture',label,[[x,y]],{asset_key:asset,width,height,material,...extra});}
  function walk(id:string,points:Point[],from:string|null,to:string|null,floor:string|null=null,width=1.4){
    const parent=floor?elementId(floors[floor]!.building):undefined;
    path(`walk-${id}`,'Reviewed design walking link',points,width,'paving','paving',{floor_id:floor?place(floor).id:null,...(parent?{parent_element_id:parent}:{}),
      navigation:{walkable:true,accessible:true,status:'open',start_space_id:from?place(from).id:null,end_space_id:to?place(to).id:null}});
  }
  function connector(id:string,label:string,building:Building,point:Point,from:string|null,to:string,kind:'entrance'|'stairs'|'lift') {
    outside(`connector-${id}`,label,'door',point[0],point[1],1,2.1,'metal',{depth:.85,parent_element_id:elementId(building),floor_id:from?place(from).id:null,
      navigation_connector:{kind,status:'open',accessible:kind!=='stairs',from_floor_id:from?place(from).id:null,to_floor_id:place(to).id}});
  }
  surface(elementId('OUTDOORS'),'Campus grounds',grounds,'grass','grass',{space_id:place('OUTDOORS').id});
  add('approach-road','road','Approach road',[[0,152.5],[202,152.5]],{asset_key:'generic',material:'asphalt',width:2.5});
  path('north-wall','Campus perimeter',[[spine-4,gateY],[3,gateY],[3,4],[199,4],[199,gateY],[spine+4,gateY]],.3,'concrete','boundary_wall',{height:1.65});
  outside(elementId('MAIN-GATE'),place('MAIN-GATE').name,'gate',spine,gateY,8,2.7,'metal',{space_id:place('MAIN-GATE').id});
  surface('arrival-esplanade','Arrival forecourt',[spine-7,gateY-5,spine+7,gateY-.1],'paving','paving');
  // Main promenades and explicitly shared junctions. Every approach touches
  // an authored vertex; no inferred crossings or implicit floor travel.
  walk('gate',[[spine,gateY],[spine,gateY-2]],'MAIN-GATE','OUTDOORS',null,2.3);
  walk('avenue',[[spine,gateY-2],[spine,arrivalCross],[spine,southernCross],[spine,cross],[spine,8]],'OUTDOORS',null,null,3);
  const topBuildings=Object.keys(buildingAssets).filter(code=>design.bounds[code as Building][3]<cross) as Building[];
  const midBuildings=Object.keys(buildingAssets).filter(code=>design.bounds[code as Building][1]>cross&&design.bounds[code as Building][3]<southernCross) as Building[];
  const southBuildings=Object.keys(buildingAssets).filter(code=>design.bounds[code as Building][1]>southernCross) as Building[];
  const openDestinations:Outdoor[]=['SPORTS-FIELD','COURT','PARKING'];
  const accessX=(code:Building|Outdoor)=>round(center(design.bounds[code])[0]);
  const mainEntries=[...topBuildings,...midBuildings], southEntries=[...midBuildings,...openDestinations];
  const crossVertices=(codes:(Building|Outdoor)[],y:number):Point[]=>[...new Set([6,196,spine,...codes.map(accessX)])].sort((a,b)=>a-b).map(x=>[x,y]);
  walk('academic-cross',crossVertices(topBuildings,cross),null,null,null,2.7);
  walk('residential-cross',crossVertices(southEntries,southernCross),null,null,null,2.5);
  const arrivalX=[spine,...southBuildings.map(accessX)].sort((a,b)=>a-b);
  walk('dining-court',arrivalX.map(x=>[x,arrivalCross]),null,null,null,1.8);
  function approach(code:Building|Outdoor,fromY:number,doorY:number){
    const x=accessX(code);walk(`approach-${code.toLowerCase()}`,[[x,fromY],[x,doorY]],null,code,null,1.8);
    return [x,doorY] as Point;
  }
  for(const code of Object.keys(buildingAssets) as Building[]){
    const box=boxes[code]!, [x1,y1,x2,y2]=box, yMid=round((y1+y2)/2);
    const listed=floorSpecs[code]??[];
    const row=listed.length || 1, height=code==='AUDITORIUM'?8.3:code==='DINING'?4.9:row*3.8;
    add(elementId(code),'building',place(code).name,rect(box),{space_id:place(code).id,asset_key:buildingAssets[code],material:design.material[code],roof:design.roof[code],levels:row,height});
    const top=topBuildings.includes(code), bottom=southBuildings.includes(code), doorY=y2;
    const entryPoint=approach(code,top?cross:bottom?arrivalCross:southernCross,doorY);
    if(!listed.length) continue;
    // The central front entrance joins the horizontal corridor through a
    // clear indoor lobby between the south room groups.
    const corridor:Box=[x1+.45,yMid-1.35,x2-.45,yMid+1.35];
    for(const floor of listed){
      assert.equal(place(floor).kind,'floor');assert.equal(place(floor).parent_space_id,place(code).id);
      floors[floor]={building:code,corridor,accessX:entryPoint[0],yMid,doorY};boxes[floor]=corridor;
      surface(elementId(floor),`${place(floor).name} circulation`,corridor,'paving','paving',{space_id:place(floor).id,floor_id:place(floor).id,parent_element_id:elementId(code)});
      const roomsOnFloor=floorRooms[floor]!;assert.ok(roomsOnFloor.length);
      const northCount=Math.floor(roomsOnFloor.length/2), southCount=roomsOnFloor.length-northCount, roomStart=x1+.6, roomEnd=x2-.6;
      for(const [index,room] of roomsOnFloor.entries()){
        const north=index<northCount, southColumn=index-northCount, leftCount=Math.ceil(southCount/2), left=southColumn<leftCount;
        const start=north||left?roomStart:entryPoint[0]+1.55, end=north||!left?roomEnd:entryPoint[0]-1.55;
        const count=north?northCount:left?leftCount:southCount-leftCount, col=north?index:left?southColumn:southColumn-leftCount;
        const width=(end-start)/count;
        const roomBox:Box=[start+col*width+.2,north?y1+.55:yMid+1.65,start+(col+1)*width-.2,north?yMid-1.65:y2-.55];
        assert.equal(place(room).parent_space_id,place(floor).id,`${room} floor`);
        boxes[room]=roomBox;rooms[room]={floor,building:code,north};
        add(elementId(room),'room',place(room).name,rect(roomBox),{space_id:place(room).id,asset_key:assetForRoom(room),material:'neutral',floor_id:place(floor).id,parent_element_id:elementId(code)});
      }
    }
    connector(`${code.toLowerCase()}-entry`,`${place(code).name} entrance`,code,entryPoint,null,listed[0]!,'entrance');
    const liftX=round(x2-2), stairX=round(x2-4.2);
    for(let level=1;level<listed.length;level++){
      const prior=listed[level-1]!,current=listed[level]!;
      connector(`${code.toLowerCase()}-lift-${level}`,'Accessible design lift',code,[liftX,yMid],prior,current,'lift');
      connector(`${code.toLowerCase()}-stairs-${level}`,'Stair landing',code,[stairX,yMid],prior,current,'stairs');
    }
    for(const floor of listed){
      const roomList=floorRooms[floor]!,access=entryPoint[0];
      const doors=roomList.map(room=>round(boxes[room]![0]+1.2));
      const xs=[...new Set([x1+.45,x2-.45,access,liftX,stairX,...doors])].sort((a,b)=>a-b);
      walk(`corridor-${floor.toLowerCase()}`,xs.map(x=>[x,yMid]),floor,null,floor,.65);
      if(floor===listed[0])walk(`lobby-${floor.toLowerCase()}`,[[access,doorY],[access,yMid]],null,null,floor,1.05);
      for(const room of roomList){
        const roomBox=boxes[room]!,x=round(roomBox[0]+1.2),inside=rooms[room]!.north?roomBox[3]-.35:roomBox[1]+.35;
        walk(`door-${room.toLowerCase()}`,[[x,yMid],[x,inside]],null,room,floor,.45);
      }
    }
  }
  // Sports and parking are canonical places; decorative line work remains
  // independent from the linked places and uses the ordinary editable assets.
  for(const code of openDestinations){
    const box=boxes[code]!;
    surface(elementId(code),place(code).name,box,code==='PARKING'?'parking':'sports',code==='PARKING'?'asphalt':code==='COURT'?'concrete':'grass',{space_id:place(code).id});
    approach(code,southernCross,box[1]);
  }
  const field=inset(boxes['SPORTS-FIELD']!,1.4), [fx1,fy1,fx2,fy2]=field, [fcx,fcy]=center(field);
  path('field-lines','Playing field boundaries',[...rect(field),[fx1,fy1]],.13);
  path('field-halfway','Field halfway line',[[fcx,fy1],[fcx,fy2]],.12);
  path('field-centre-circle','Field centre circle',Array.from({length:25},(_,i)=>[fcx+3*Math.cos(i*Math.PI/12),fcy+3*Math.sin(i*Math.PI/12)] as Point),.12);
  for(const [index,x] of [fx1,fx2].entries()){
    const direction=index===0?1:-1;
    path(`goal-area-${index}`,'Goal area',[[x,fcy-5],[x+direction*6,fcy-5],[x+direction*6,fcy+5],[x,fcy+5]],.12);
    outside(`field-goal-${index}`,'Illustrative football goal','gate',x,fcy,5.4,2.5,'metal',{rotation_deg:90});
  }
  const court=inset(boxes.COURT!,1), [cx1,cy1,cx2,cy2]=court,[ccx,ccy]=center(court);
  path('court-lines','Court boundaries',[...rect(court),[cx1,cy1]],.12);path('court-centre','Centre line',[[ccx,cy1],[ccx,cy2]],.12);
  for(const [i,x] of [cx1+.5,cx2-.5].entries())outside(`court-hoop-${i}`,'Illustrative basketball hoop','equipment',x,ccy,.8,3,'metal');
  const [px1,py1,px2,py2]=boxes.PARKING!;
  for(let i=1;i<=Math.floor((py2-py1-2)/3.1);i++){
    const y=py1+i*3.1;path(`parking-line-${i}`,'Visitor parking bay marking',[[px1+.6,y],[px1+6.5,y]],.12);
    path(`parking-line-east-${i}`,'Staff parking bay marking',[[px2-6.5,y],[px2-.6,y]],.12);
  }
  // Designed planting beds and plazas. Ensure tree centers avoid the actual
  // building footprints and gate approach; use explicit regional variation.
  const plaza:Box=[spine-10,cross-6.5,spine+10,cross+6.5];
  surface('quadrangle',design.gardenName,plaza,'paving','paving');
  for(const [index,box] of ([[spine-6.9,10,spine-4.1,46],[spine+4.1,10,spine+6.9,46]] as Box[]).entries()) {
    surface(`avenue-planting-${index}`,design.plantName,box,'flower_bed','grass');
    for(let i=0;i<6;i++){
      const x=(box[0]+box[2])/2,y=box[1]+2.9+i*5.9;
      add(`avenue-tree-${index}-${i}`,'tree',design.plantName,[[x,y]],{asset_key:design.tree,material:'grass',width:3.8,height:design.tree==='tree_conifer'?8:7.1});
    }
  }
  function gardenIsland(id:string,box:Box,label:string,asset:Asset='flower_bed'){
    const [x1,y1,x2,y2]=box,cut=Math.min(1.25,(x2-x1)/4,(y2-y1)/4);
    add(id,'surface',label,[[x1+cut,y1],[x2-cut,y1],[x2,y1+cut],[x2,y2-cut],[x2-cut,y2],[x1+cut,y2],[x1,y2-cut],[x1,y1+cut]],{asset_key:asset,material:'grass'});
  }
  for(const [index,code] of mainEntries.entries()){
    const [x1,y1,x2,y2]=boxes[code]!,north=topBuildings.includes(code);
    const y=y2+2.1, door=accessX(code), end=(north?cross:southernCross)-1.75;
    // A front terrace runs under the visible building entrances. Paired
    // gardens frame the access aisle, keeping the reviewed route clear.
    surface(`terrace-${index}`,`${place(code).name} forecourt`,[x1+1.4,y-1.1,x2-1.4,y+1.1],'paving','paving');
    if(end-y2>5.7){
      for(const [side,box] of ([[x1+3.1,y2+4,door-3.6,end],[door+3.6,y2+4,x2-3.1,end]] as Box[]).entries()){
        if(box[2]-box[0]<2.2)continue;
        gardenIsland(`building-garden-${index}-${side}`,box,design.plantName,campus.key==='JK'?'grass':'flower_bed');
        const count=box[2]-box[0]>16?3:2;
        for(let p=0;p<count;p++){
          const tx=box[0]+(p+.5)*(box[2]-box[0])/count,ty=(box[1]+box[3])/2;
          add(`garden-canopy-${index}-${side}-${p}`,'tree','Mature shade planting',[[tx,ty]],{asset_key:p%2===0?design.tree:'tree_broadleaf',material:'grass',width:4.2,height:campus.key==='JK'?7.8:6.7});
        }
        outside(`terrace-bench-${index}-${side}`,'Illustrative terrace seating','bench',center(box)[0],y,1.8,.85,'wood');
      }
    }
  }
  for(const side of [0,1])for(let index=0;index<11;index++){
    const x=side===0?6.3:195.7,y=11+index*13;
    const tooClose=Object.values(design.bounds).some(box=>x>box[0]-1.25&&x<box[2]+1.25&&y>box[1]-1.25&&y<box[3]+1.25);
    if(!tooClose)add(`side-tree-${side}-${index}`,'tree','Perimeter shade tree',[[x,y]],{asset_key:index%3===0?'tree_broadleaf':design.tree,material:'grass',width:3.8,height:6.5});
  }
  // Decorative garden east of the central promenade across the southern
  // landscaped gap. No fictitious canonical facilities or topological claims.
  for(const [index,box] of ([[spine-7,81,spine-4.5,102],[spine+4.5,81,spine+7,102]] as Box[]).entries()){
    surface(`southern-planter-${index}`,design.plantName,box,'flower_bed','grass');
    for(let i=0;i<4;i++)add(`southern-tree-${index}-${i}`,'tree',design.plantName,[[center(box)[0],box[1]+2+i*5.4]],{asset_key:design.tree,material:'grass',width:3.2,height:6.2});
  }
  // Water garden fits within the broad walkway plaza outer edges. The
  // Lucknow garden has a wider formal basin, and Srinagar compact planting.
  const basin:Box=campus.key==='UP'?[spine+3.2,cross+2.4,spine+9.1,cross+6]:[spine+3.8,cross+2.5,spine+8.6,cross+5.9];
  const [bcx,bcy]=center(basin),brx=(basin[2]-basin[0])/2,bry=(basin[3]-basin[1])/2;
  add('ornamental-basin','surface','Illustrative reflection pool',Array.from({length:20},(_,i)=>[bcx+brx*Math.cos(i*Math.PI/10),bcy+bry*Math.sin(i*Math.PI/10)] as Point),{asset_key:'water',material:'water'});
  for(const [i,[x,y]] of ([[spine-3.6,12],[spine+3.6,29],[spine-3.6,50],[spine+3.6,73],[spine-3.6,108],[spine+3.6,124],[spine-3.6,144],[35,cross+2.7],[75,cross+2.7],[140,cross+2.7],[182,cross+2.7]] as Point[]).entries())outside(`lamp-${i}`,'Campus lighting','lamp',x,y,.55,3.6,'metal');

  function fixture(code:string,id:string,label:string,asset:Asset,x:number,y:number,extra:Partial<SceneElement>={}) {
    const box=boxes[code]!,[x1,y1,x2,y2]=box;assert.ok(x>=x1&&x<=x2&&y>=y1&&y<=y2,`${campus.key}: ${id} outside ${code}`);
    const room=rooms[code],floor=floors[code];const parent=room?elementId(code):floor?elementId(floor.building):buildingAssets[code as Building]?elementId(code):undefined;
    const [width,depth,height]=dimensions[asset]??[.65,.5,.65];
    add(id,'fixture',label,[[x,y]],{asset_key:asset,width,depth,height,material:['desk','cabinet','meeting_table','door','bench'].includes(asset)?'wood':'metal',floor_id:room?place(room.floor).id:floor?place(code).id:null,...(parent?{parent_element_id:parent}:{}),...extra});
  }
  const visual=(code:string,id:string,label:string,asset:Asset,x:number,y:number,extra:Partial<SceneElement>={})=>fixture(code,`visual-${code.toLowerCase()}-${id}`,label,asset,x,y,extra);
  const inPlace=(code:string)=>individual.filter(item=>item.space_id===place(code).id);
  function link(code:string,holding:Holding,x:number,y:number,extra:Partial<SceneElement>={}){
    assert.ok(!linked.has(holding.id),`Duplicate resource ${holding.id}`);linked.add(holding.id);
    fixture(code,`resource-${holding.id}`,holding.name,assetForHolding(holding),x,y,{space_id:place(code).id,holding_id:holding.id,...extra});
  }
  function furnitureGrid(code:string,count:number,columns:number,asset:Asset,width:number,depth:number,withChairs:boolean) {
    const [x1,y1,x2,y2]=boxes[code]!,rows=Math.ceil(count/columns);
    for(let i=0;i<count;i++){
      const x=x1+2+(i%columns+.5)*(x2-x1-4)/columns,y=y1+2.7+(Math.floor(i/columns)+.45)*(y2-y1-5.3)/rows;
      visual(code,`grid-${i}`,'Illustrative furniture',asset,x,y,{width,depth});
      if(withChairs){
        visual(code,`grid-chair-${i}-a`,'Illustrative seat','chair',x-.4,y+.7);
        visual(code,`grid-chair-${i}-b`,'Illustrative seat','chair',x+.4,y+.7);
      }
    }
  }
  for(const [code,room] of Object.entries(rooms)){
    const [x1,y1,x2,y2]=boxes[code]!;
    visual(code,'door',`${place(code).name} entrance`,'door',x1+1.2,room.north?y2-.35:y1+.35,{rotation_deg:room.north?180:0});
    if(code.startsWith('LECT-')) {
      furnitureGrid(code,15,5,'desk',1.65,.68,true);visual(code,'lectern','Illustrative teaching station','desk',x2-2.3,room.north?y1+1.5:y2-1.5,{width:1.3});
    } else if(code==='CS-LAB'||code==='COMPUTING-LAB'){
      const computers=inPlace(code).filter(item=>assetForHolding(item)==='computer');
      const count=Math.max(computers.length,15),columns=Math.min(8,Math.ceil(count/3)),rows=Math.ceil(count/columns);
      for(let i=0;i<count;i++){
        const x=x1+1.1+(i%columns+.5)*(x2-x1-2.2)/columns,y=y1+2.1+(Math.floor(i/columns)+.5)*(y2-y1-4.2)/rows;
        visual(code,`computer-desk-${i}`,'Illustrative workstation desk','desk',x,y,{width:1.2});visual(code,`computer-seat-${i}`,'Illustrative workstation seat','chair',x,y+.7);
        if(computers[i])link(code,computers[i]!,x,y-.05);else visual(code,`computer-illustration-${i}`,'Illustrative workstation','computer',x,y-.05);
      }
    } else if(code.endsWith('-LAB')) furnitureGrid(code,6,3,'meeting_table',2.6,1.35,true);
    else if(code==='LIBRARY'){
      for(let i=0;i<8;i++)visual(code,`bookshelf-${i}`,'Illustrative shelving','cabinet',x1+1.1+i*(x2-x1-2.2)/7,y1+.8,{width:1.2});
      furnitureGrid(code,4,2,'meeting_table',2.3,1.2,true);
    } else if(code==='READING-ROOM'||code==='SEMINAR') furnitureGrid(code,8,4,'meeting_table',2,1.1,true);
    else if(/^HOSTEL-\d+$/u.test(code)){
      for(let i=0;i<4;i++){
        const x=x1+1.1+(x2-x1-2.2)*(i%2),y=i<2?y1+2.1:y2-2.1;
        visual(code,`bed-${i}`,'Illustrative hostel bed','equipment',x,y,{width:.95,depth:2,height:.65,material:'wood'});
        visual(code,`locker-${i}`,'Illustrative hostel storage','cabinet',x,i<2?y1+.6:y2-.6,{width:.7});
      }
      visual(code,'study-desk','Illustrative study desk','desk',(x1+x2)/2,y2-1.1,{width:1.3});
    } else furnitureGrid(code,code==='RECEPTION'?2:3,2,'desk',1.5,.65,true);
  }
  for(const code of ['AUDITORIUM','DINING'])furnitureGrid(code,code==='AUDITORIUM'?20:12,4,'meeting_table',2.1,1.1,true);
  // Attach each current individual holding exactly once, using orderly wall
  // zones for fixtures without surveyed physical coordinates. Pooled stock
  // remains visible through the canonical room inventory and is not duplicated.
  exact(Object.keys(boxes),[...byCode.keys()],`${campus.key}: all canonical places must be drawn`);
  for(const code of byCode.keys()){
    const [x1,y1,x2,y2]=boxes[code]!, pending=inPlace(code).filter(item=>!linked.has(item.id));
    const wall=pending.filter(item=>['whiteboard','projector','fire_extinguisher','first_aid'].includes(assetForHolding(item)));
    for(const [i,item] of wall.entries())link(code,item,x1+.4+(i+.5)*(x2-x1-.8)/wall.length,y1+(y2-y1<2?.35:.45));
    const other=pending.filter(item=>!linked.has(item.id)),cols=Math.max(1,Math.min(12,Math.ceil(Math.sqrt(other.length*Math.max((x2-x1)/(y2-y1),1))))),rows=Math.max(1,Math.ceil(other.length/cols));
    for(const [i,item] of other.entries()){
      const x=x1+.35+(i%cols+.5)*(x2-x1-.7)/cols,y=y2-.35-(Math.floor(i/cols)+.5)*Math.min(.85,Math.max(.12,(y2-y1-.7)/rows));
      link(code,item,x,y);
    }
  }
  assert.equal(linked.size,individual.length,'Every active individual holding placed once');
  const doc=sceneDocumentSchema.parse({schema_version:1,name:campus.name,bounds:site,source:{kind:'manual',label:`Illustrative ${campus.name} engineering campus design`,notes:'Fictional sales campus. Canonical campus places and individual resource records are linked exactly. Site dimensions, regional planting, furniture, and equipment positions are illustrative. Designed accessible routes and planned lifts are reviewed against this fictional drawing; no actual survey, occupancy, or travel time is claimed.'},elements});
  for(const code of byCode.keys())if(code!=='MAIN-GATE'){
    const route=findSceneWalkingRoute(doc as CampusSceneDocument,{fromSpaceId:place('MAIN-GATE').id,toSpaceId:place(code).id,accessibleOnly:true});
    assert.equal(route.status,'available',`${campus.key}: designed route missing to ${code}`);
  }
  return doc;
}

async function seedCampus(ctx:InstituteContext,campus:InstituteCampus,stateDir:string) {
  const owner=ctx.actors.owner,member=ctx.actors[campusRole(campus.key,'student')];
  const root=`/api/v1/schools/${ctx.schoolId}/campus-scenes/${campus.id}`;
  const exact=(a:string[],b:string[],message:string)=>assert.deepEqual([...a].sort(),[...b].sort(),message);
  const initial=await owner.json<any>(`${root}/workspace/`);assert.equal(initial.campus.id,campus.id);
  exact(initial.spaces.map((item:Place)=>item.id),Object.values(campus.places),`${campus.key} canonical place list`);
  async function inventory(spaceId?:string){
    const records:Holding[]=[];let total:number|undefined;
    for(let page=1;;page++){
      const response=await owner.json<{items:Holding[];total:number;page:number}>(`${root}/resources/?${new URLSearchParams({tracking_mode:'all',page:String(page),...(spaceId?{space_id:spaceId}:{})})}`);
      total??=response.total;assert.equal(response.total,total);assert.equal(response.page,page);records.push(...response.items);
      if(records.length>=total)break;assert.ok(response.items.length,'Empty inventory page before its total');
    }
    assert.equal(records.length,total);assert.equal(new Set(records.map(record=>record.id)).size,records.length);return records;
  }
  const holdings=await inventory(),document=buildInstituteLayout(campus,initial.spaces,holdings),hash=scenePayloadHash(document);
  const refs=new Set(document.elements.flatMap(element=>[element.space_id,element.floor_id].filter((id):id is string=>Boolean(id))));
  const individuals=holdings.filter(item=>item.tracking_mode==='individual'&&item.state!=='retired');
  exact([...refs],Object.values(campus.places),`${campus.key}: every place linked`);
  exact(document.elements.flatMap(element=>element.holding_id?[element.holding_id]:[]),individuals.map(item=>item.id),`${campus.key}: every active individual linked`);
  const commandsPath=join(stateDir,`virtual-campus-${campus.key}-commands-${hash.slice(0,12)}.json`),documentPath=join(stateDir,`virtual-campus-${campus.key}.json`);
  let keys:{hash:string;draftKey:string;publishKey:string};
  try{keys=JSON.parse(await readFile(commandsPath,'utf8'));assert.equal(keys.hash,hash);}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;keys={hash,draftKey:randomUUID(),publishKey:randomUUID()};await writeFile(commandsPath,JSON.stringify(keys,null,2)+'\n',{flag:'wx',mode:0o600});}
  let scene=initial.scene;
  if(!scene){
    const draft=await owner.json<any>(`${root}/draft/`,'PUT',{document,expected_revision:0,idempotency_key:keys.draftKey});assert.equal(draft.revision,1);assert.equal(scenePayloadHash(draft.document),hash);
    scene=(await owner.json<any>(`${root}/workspace/`)).scene;
  }
  if(scene.draft){
    assert.equal(scenePayloadHash(scene.draft),hash,'Refusing to overwrite an independently edited campus draft');
    const published=await owner.json<any>(`${root}/publish/`,'POST',{expected_revision:scene.revision,idempotency_key:keys.publishKey});assert.equal(published.version,scene.revision+1);
  }
  const saved=await owner.json<any>(`${root}/published/`);assert.ok(saved.scene.version>=2);
  assert.deepEqual(saved.scene.document.elements,document.elements,'Refusing a differing prior publication');
  exact(saved.places.map((place:Place)=>place.id),Object.values(campus.places),`${campus.key}: published directory`);
  await writeFile(documentPath,JSON.stringify(document,null,2)+'\n',{mode:0o600});
  const inventoryReceipts=[];
  for(const code of ['CS-LAB','ECE-LAB','MECH-LAB','COMPUTING-LAB','LECT-01','LIBRARY','HOSTEL-01','DINING']){
    const id=campus.places[code]!,records=await inventory(id),expected=holdings.filter(holding=>holding.space_id===id);
    exact(records.map(item=>item.id),expected.map(item=>item.id),`${campus.key}: inventory ${code}`);
    inventoryReceipts.push({code,holdings:records.length,units:records.reduce((sum,item)=>sum+item.quantity,0)});
  }
  const states=await owner.json<any>(`${root}/resource-states/`);exact(states.items.map((item:any)=>item.holding_id),individuals.map(item=>item.id),`${campus.key}: resource-state scope`);
  const viewed=await member.json<any>(`${root}/published/`);assert.equal(viewed.can_edit,false);assert.equal(viewed.scene.version,saved.scene.version);assert.deepEqual(viewed.scene.document.elements,document.elements);
  assert.equal((await member.request(`${root}/workspace/`)).status,403);assert.equal((await member.request(`${root}/resources/`)).status,403);
  return {campus:campus.key,campusId:campus.id,version:saved.scene.version,layoutHash:hash,elements:document.elements.length,places:refs.size,individual:individuals.length,holdings:holdings.length,units:holdings.reduce((sum,item)=>sum+item.quantity,0),inventoryReceipts,walkingDestinations:refs.size-1,walkingPaths:document.elements.filter(element=>element.navigation).length,connectors:document.elements.filter(element=>element.navigation_connector).length,memberAccessVerified:true,operationalAssets:states.items.length};
}

export async function seedVirtualCampuses(ctx:InstituteContext,stateDir:string){
  assert.equal(ctx.campuses.length,3,'Exactly three fictional engineering campuses are required');
  const receipts=[];
  for(const campus of ctx.campuses)receipts.push(await seedCampus(ctx,campus,stateDir));
  assert.equal(new Set(receipts.map(item=>item.layoutHash)).size,3,'Each campus must retain its independent authored design');
  return {status:'passed',campuses:receipts};
}
