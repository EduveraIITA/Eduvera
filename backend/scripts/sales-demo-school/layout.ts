import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sceneDocumentSchema, scenePayloadHash, type SceneDocument, type SceneElement } from '../../src/campus-scenes/campus-scenes.contracts.js';
import type { DemoContext } from './shared.js';
import { findSceneWalkingRoute } from '../../../packages/contracts/src/campus-scenes/sceneWalking.js';
import type { CampusSceneDocument } from '../../../packages/contracts/src/campus-scenes/types.js';

type Box = [number, number, number, number];
type Point = [number, number];
type Asset = NonNullable<SceneElement['asset_key']>;
type Material = NonNullable<SceneElement['material']>;
type Place = { id: string; name: string; code: string; kind: string; parent_space_id: string | null; status?: string };
type Holding = { id: string; name: string; asset_tag: string | null; space_id: string; tracking_mode: 'individual' | 'pooled'; quantity: number; state: string };
type Interior = { code: string; box: Box; asset: Asset; floor: string; building: string };
const site = { width: 120, height: 90, unit: 'metres' as const };
const rect = ([left, top, right, bottom]: Box): Point[] => [[left, top], [right, top], [right, bottom], [left, bottom]];
const academicBox: Box = [8, 7, 62, 35];
const administrationBox: Box = [69, 7, 98, 31];
const hallBox: Box = [75, 37, 98, 54];
const diningBox: Box = [101, 36, 116, 54];
const groundBox: Box = [2, 2, 118, 86];
const fieldBox: Box = [8, 46, 58, 78];
const courtBox: Box = [75, 62, 99, 78];

const rooms: Interior[] = [];
function rowOfRooms(codes: string[], floor: string, building: string, bounds: Box, assets: Asset[]) {
  const [left, top, right, bottom] = bounds;
  const width = (right - left) / codes.length;
  codes.forEach((code, index) => rooms.push({ code, floor, building, asset: assets[index]!,
    box: [left + index * width + .25, top, left + (index + 1) * width - .25, bottom] }));
}
rowOfRooms(['CLASS-6A', 'CLASS-6B', 'CLASS-7A', 'CLASS-7B'], 'GROUND', 'BUILDING', [8.5, 7.5, 61.5, 19], ['academic','academic','academic','academic']);
rowOfRooms(['LIBRARY', 'STORAGE', 'WC-G'], 'GROUND', 'BUILDING', [8.5, 23, 61.5, 34.5], ['library','generic','generic']);
rowOfRooms(['CLASS-8A', 'CLASS-8B', 'CLASS-9A', 'CLASS-9B'], 'FIRST', 'BUILDING', [8.5, 7.5, 61.5, 19], ['academic','academic','academic','academic']);
rowOfRooms(['COMPUTER-LAB', 'STAFF', 'WC-1'], 'FIRST', 'BUILDING', [8.5, 23, 61.5, 34.5], ['laboratory','administration','generic']);
rowOfRooms(['CLASS-10A', 'CLASS-10B', 'SCIENCE-LAB'], 'SECOND', 'BUILDING', [8.5, 7.5, 61.5, 19], ['academic','academic','laboratory']);
rowOfRooms(['ART-ROOM', 'WC-2'], 'SECOND', 'BUILDING', [8.5, 23, 61.5, 34.5], ['academic','generic']);
rowOfRooms(['ADMIN', 'COUNSELLING', 'INFIRMARY'], 'ADMIN-FLOOR', 'ADMIN-BLOCK', [69.5, 7.5, 97.5, 17.75], ['administration','administration','generic']);
rowOfRooms(['RECEPTION', 'STAFF-PANTRY'], 'ADMIN-FLOOR', 'ADMIN-BLOCK', [69.5, 21.25, 97.5, 30.5], ['administration','generic']);

const floorRegions: Record<string, { box: Box; building: string }> = {
  GROUND: { box: [8.5, 19.35, 61.5, 22.65], building: 'BUILDING' },
  FIRST: { box: [8.5, 19.35, 61.5, 22.65], building: 'BUILDING' },
  SECOND: { box: [8.5, 19.35, 61.5, 22.65], building: 'BUILDING' },
  'ADMIN-FLOOR': { box: [69.5, 18.1, 97.5, 20.9], building: 'ADMIN-BLOCK' },
};
const bounds: Record<string, Box> = { BUILDING: academicBox, 'ADMIN-BLOCK': administrationBox, 'MULTIPURPOSE-HALL': hallBox, DINING: diningBox, OUTDOORS: groundBox,
  'SPORTS-FIELD': fieldBox, PLAYGROUND: courtBox, 'MAIN-GATE': [64, 84.75, 70, 86.5] };
for (const room of rooms) bounds[room.code] = room.box;
for (const [code, floor] of Object.entries(floorRegions)) bounds[code] = floor.box;
const roomByCode = new Map(rooms.map(room => [room.code, room]));
const elementId = (code: string) => `place-${code.toLowerCase()}`;
const round = (n: number) => Math.round(n * 1000) / 1000;

const sizes: Partial<Record<Asset, [number, number, number]>> = {
  desk: [1.6, .68, .75], chair: [.48, .5, .86], computer: [.55, .32, .48], meeting_table: [2.35, 1.25, .75],
  cabinet: [1.5, .5, 1.85], printer: [.62, .53, .44], whiteboard: [2.4, .16, 1.25], projector: [.42, .32, .18],
  fire_extinguisher: [.35, .3, .65], first_aid: [.55, .25, .45], door: [1.15, 1.1, 2.1], toilet: [.58, .78, .75],
  washbasin: [.6, .48, .8], equipment: [.58, .45, .5], bench: [2, .52, .88], water_point: [.55, .55, 1.05],
};
function assetFor(holding: Holding): Asset {
  const name = `${holding.name} ${holding.asset_tag ?? ''}`.toLowerCase();
  if (/extinguisher|\bext\b/.test(name)) return 'fire_extinguisher';
  if (/projector|\bproj\b/.test(name)) return 'projector';
  if (/whiteboard|smart board|interactive board|\bboard\b/.test(name)) return 'whiteboard';
  if (/computer|workstation|desktop|laptop|\bpc\b/.test(name)) return 'computer';
  if (/printer|photocopier/.test(name)) return 'printer';
  if (/first[ -]aid|medical kit/.test(name)) return 'first_aid';
  if (/water cooler|water dispenser|water purifier/.test(name)) return 'water_point';
  if (/cabinet|shelv|bookcase/.test(name)) return 'cabinet';
  if (/desk|table|bench/.test(name)) return 'desk';
  if (/chair|stool/.test(name)) return 'chair';
  return 'equipment';
}

/** Editable illustrative plan grounded in the existing school place and holding IDs. */
export function buildSchoolLayout(spaces: Place[], holdings: Holding[]): SceneDocument {
  const active = spaces.filter(space => !space.status || space.status === 'active');
  const byCode = new Map(active.map(place => [place.code, place]));
  assert.equal(byCode.size, active.length);
  assert.deepEqual([...byCode.keys()].sort(), Object.keys(bounds).sort(), 'All canonical campus places must be laid out');
  const place = (code: string) => { const value = byCode.get(code); assert.ok(value, `Missing ${code}`); return value; };
  const records = holdings.filter(holding => holding.state !== 'retired');
  assert.equal(new Set(records.map(holding => holding.id)).size, records.length);
  const elements: SceneElement[] = [];
  const usedIds = new Set<string>();
  const linked = new Set<string>();
  function add(id: string, kind: SceneElement['kind'], label: string, points: Point[], extra: Partial<SceneElement> = {}) {
    assert.ok(!usedIds.has(id), `Duplicate scene element ${id}`); usedIds.add(id);
    const type = ['building','room','surface'].includes(kind) ? 'polygon' : ['path','road'].includes(kind) ? 'polyline' : 'point';
    elements.push({ id, kind, label, geometry: { type, points: points.map(([x,y]) => ({ x: round(x), y: round(y) })) }, space_id: null, floor_id: null, review_state: 'reviewed', ...extra });
  }
  const surface = (id: string, label: string, box: Box, asset: Asset, material: Material, extra: Partial<SceneElement> = {}) => add(id, 'surface', label, rect(box), { asset_key: asset, material, ...extra });
  const path = (id: string, label: string, points: Point[], width: number, material: Material = 'paving', asset: Asset = 'paving', height?: number) => add(id, 'path', label, points, { asset_key: asset, material, width, ...(height ? { height } : {}) });
  function outside(id: string, label: string, asset: Asset, x: number, y: number, width: number, height: number, material: Material = 'metal', extra: Partial<SceneElement> = {}) {
    add(id, 'fixture', label, [[x,y]], { asset_key: asset, width, height, material, ...extra });
  }
  function building(code: string, asset: Asset, levels: number, height: number, roof: 'flat'|'gable'|'hip', material: Material) {
    add(elementId(code), 'building', place(code).name, rect(bounds[code]!), { space_id: place(code).id, asset_key: asset, levels, height, roof, material });
  }
  surface(elementId('OUTDOORS'), 'School grounds', groundBox, 'grass', 'grass', { space_id: place('OUTDOORS').id });
  add('public-road','road','Approach road',[[0,88.5],[120,88.5]],{ asset_key:'generic', material:'asphalt', width:2.4 });
  path('north-perimeter','Campus boundary',[[2,86],[2,2],[118,2],[118,86],[71,86]],.28,'concrete','boundary_wall',1.6);
  path('south-perimeter','Campus boundary',[[63,86],[2,86]],.28,'concrete','boundary_wall',1.6);
  surface('entry-plaza','Entry and assembly forecourt',[61,79,74,85.5],'paving','paving');
  outside(elementId('MAIN-GATE'),place('MAIN-GATE').name,'gate',67,86,7,2.7,'metal',{ space_id: place('MAIN-GATE').id });
  surface('arrival-court','Central campus courtyard',[8,36,62,43.5],'paving','paving');
  path('central-walk','Central pedestrian promenade',[[67,85],[67,68],[67,40],[67,32],[67,7]],3.2);
  path('academic-entry','Academic block approach',[[67,40],[35,40],[35,35]],2.5);
  path('office-entry','Administration approach',[[67,32],[84,32],[84,30.5]],2.5);
  path('assembly-entry','Assembly hall approach',[[67,45],[74.75,45]],2.2);
  path('dining-entry','Dining promenade',[[67,56],[108,56],[108,53.75]],2.2);
  path('games-entry','Games court approach',[[67,70],[75,70]],1.8);
  path('field-entry','Sports field approach',[[67,71],[58,71]],1.8);
  path('garden-loop','Reading garden walk',[[8,43.5],[5.2,43.5],[5.2,6.5],[63.7,6.5]],1.4);
  surface('reading-garden','Reading garden',[3,36,7,43.5],'flower_bed','grass');
  surface('parking','Staff and visitor parking',[102,61,116,82.5],'parking','asphalt');
  path('parking-walk','Parking pedestrian access',[[102,74],[100.5,74],[100.5,58],[67,58]],1.4);
  for (let i = 0; i < 5; i++) path(`parking-stall-${i}`,'Parking bay marking',[[103,63 + i*3.65],[108.6,63 + i*3.65]],.12);
  surface(elementId('SPORTS-FIELD'),place('SPORTS-FIELD').name,fieldBox,'sports','grass',{ space_id:place('SPORTS-FIELD').id });
  path('field-marking','Playing field markings',[[10,48],[56,48],[56,76],[10,76],[10,48]],.12);
  path('halfway-line','Halfway line',[[33,48],[33,76]],.12);
  path('centre-circle','Centre circle',Array.from({length:25},(_,i)=>[33+3.2*Math.cos(i*2*Math.PI/24),62+3.2*Math.sin(i*2*Math.PI/24)] as Point),.12);
  for (const [i,x] of [10,56].entries()) {
    const direction=i===0?1:-1;
    path(`penalty-${i}`,'Goal area',[[x,56],[x+direction*6,56],[x+direction*6,68],[x,68]],.12);
    outside(`goal-${i}`,'Illustrative football goal','gate',x,62,5.2,2.4,'metal',{ rotation_deg:90 });
  }
  surface(elementId('PLAYGROUND'),place('PLAYGROUND').name,courtBox,'sports','concrete',{ space_id:place('PLAYGROUND').id });
  path('court-outline','Games court markings',[[76,63],[98,63],[98,77],[76,77],[76,63]],.12);
  path('court-centre','Centre line',[[87,63],[87,77]],.12);
  for (const [i,x] of [76.5,97.5].entries()) outside(`hoop-${i}`,'Illustrative basketball hoop','equipment',x,70,.9,3,'metal');
  for (const [i,box] of ([[6,39,7.6,43],[63.2,14,65.1,26],[69,58,73.8,85],[100,7,116,30]] as Box[]).entries()) surface(`planting-${i}`,'Landscaped garden',box,'flower_bed','grass');
  for (const [i,[x,y]] of ([[4,5],[18,4],[35,4],[53,4],[65,5],[102,5],[115,5],[4,17],[4,30],[5,51],[5,65],[5,80],[18,82],[40,82],[57,83],[72,83],[115,58],[115,33],[102,19],[110,18],[110,27],[72,58],[60,62]] as Point[]).entries()) {
    add(`shade-tree-${i}`,'tree','School shade tree',[[x,y]],{ asset_key:'tree_broadleaf',material:'grass',width:3.7,height:5.2 });
  }
  for (const [i,[x,y]] of ([[7,40],[24,42],[43,42],[61,41],[65,57],[73,80],[100,58],[103,32],[114,32]] as Point[]).entries()) outside(`garden-bench-${i}`,'Garden bench','bench',x,y,2,.9,'wood');
  for (const [i,[x,y]] of ([[63,83],[70.5,77],[63,60],[70.5,45],[64.8,32],[61,39],[9,39],[100.5,58],[115.5,83]] as Point[]).entries()) outside(`lamp-${i}`,'Campus lighting','lamp',x,y,.65,3.5,'metal');

  building('BUILDING','academic',3,10.8,'flat','brick');
  building('ADMIN-BLOCK','administration',1,4.4,'flat','neutral');
  building('MULTIPURPOSE-HALL','auditorium',1,6.2,'gable','brick');
  building('DINING','dining',1,4.7,'hip','neutral');
  for (const [code,floor] of Object.entries(floorRegions)) {
    assert.equal(place(code).kind,'floor');assert.equal(place(code).parent_space_id,place(floor.building).id);
    surface(elementId(code),`${place(code).name} circulation`,floor.box,'paving','paving',{ space_id:place(code).id, floor_id:place(code).id,parent_element_id:elementId(floor.building) });
  }
  const shortLabels: Record<string,string> = {
    LIBRARY:'Library', 'COMPUTER-LAB':'Computer lab', 'SCIENCE-LAB':'Science lab', 'ART-ROOM':'Art studio',
    STAFF:'Staff room', STORAGE:'Store', 'WC-G':'Washrooms', 'WC-1':'Washrooms', 'WC-2':'Washrooms',
    ADMIN:'Office', COUNSELLING:'Counselling', INFIRMARY:'Health room', RECEPTION:'Reception', 'STAFF-PANTRY':'Staff pantry',
  };
  for (const room of rooms) {
    assert.equal(place(room.code).parent_space_id,place(room.floor).id);
    const label = room.code.startsWith('CLASS-') ? `Class ${room.code.slice(6)}` : shortLabels[room.code] ?? place(room.code).name;
    add(elementId(room.code),'room',label,rect(room.box),{ asset_key:room.asset, material:'neutral',space_id:place(room.code).id,floor_id:place(room.floor).id,parent_element_id:elementId(room.building) });
  }

  // The school is a fictional designed facility. Published route endpoints are
  // authored against this exact illustrative plan, including the west academic
  // entrance, administration entrance, floor corridor, stairs and planned lift.
  // No real-world accessibility survey or travel time is represented.
  function walk(id:string, points:Point[], from:string|null, to:string|null, floor:string|null=null, width=.28) {
    const floorId=floor?place(floor).id:null;
    const parent=floor?elementId(floorRegions[floor]!.building):undefined;
    add(`walk-${id}`,'path','Design walking connection',points,{
      asset_key:'paving',material:'paving',width,floor_id:floorId,
      ...(parent?{parent_element_id:parent}:{}),navigation:{walkable:true,accessible:true,status:'open',start_space_id:from?place(from).id:null,end_space_id:to?place(to).id:null},
    });
  }
  walk('gate',[[67,86],[67,85]],'MAIN-GATE','OUTDOORS',null,1.8);
  walk('promenade',[[67,85],[67,71],[67,70],[67,56],[67,45],[67,40],[67,19.5]],'OUTDOORS',null,null,1.8);
  walk('academic-entrance',[[67,40],[5.2,40],[5.2,21],[8.5,21]],null,'BUILDING',null,1.1);
  walk('admin-entrance',[[67,19.5],[69.5,19.5]],null,'ADMIN-BLOCK',null,1.2);
  walk('assembly-hall',[[67,45],[75,45]],null,'MULTIPURPOSE-HALL',null,1.2);
  walk('dining',[[67,56],[108,56],[108,54]],null,'DINING',null,1.2);
  walk('sports-field',[[67,71],[58,71]],null,'SPORTS-FIELD',null,1.2);
  walk('games-court',[[67,70],[75,70]],null,'PLAYGROUND',null,1.2);
  function connector(id:string, label:string, buildingCode:string, point:Point, from:string|null, to:string, kind:'entrance'|'stairs'|'lift') {
    add(`connector-${id}`,'fixture',label,[point],{asset_key:'door',material:'metal',width:.9,depth:.85,height:2.1,
      parent_element_id:elementId(buildingCode),floor_id:from?place(from).id:null,
      navigation_connector:{kind,status:'open',accessible:kind!=='stairs',from_floor_id:from?place(from).id:null,to_floor_id:place(to).id}});
  }
  connector('academic-entry','Academic west entrance','BUILDING',[8.5,21],null,'GROUND','entrance');
  connector('admin-entry','Administration entrance','ADMIN-BLOCK',[69.5,19.5],null,'ADMIN-FLOOR','entrance');
  for(const [i,[from,to]] of ([['GROUND','FIRST'],['FIRST','SECOND']] as const).entries()){
    connector(`stairs-${i}`,'Stair landing','BUILDING',[34,21],from,to,'stairs');
    connector(`lift-${i}`,'Accessible lift','BUILDING',[53,21],from,to,'lift');
  }
  for(const [code,floor] of Object.entries(floorRegions)){
    const y=round((floor.box[1]+floor.box[3])/2);
    const floorRooms=rooms.filter(room=>room.floor===code);
    const doors=floorRooms.map(room=>round(room.box[0]+1.25));
    const vertices=[...new Set([floor.box[0],floor.box[2],...doors,...(floor.building==='BUILDING'?[34,53]:[])])].sort((a,b)=>a-b);
    walk(`corridor-${code.toLowerCase()}`,vertices.map(x=>[x,y]),code,null,code,.34);
    for(const room of floorRooms){
      const x=round(room.box[0]+1.25), north=room.box[1]<y;
      const entrance=round(north?room.box[3]-.4:room.box[1]+.4);
      walk(`door-${room.code.toLowerCase()}`,[[x,y],[x,entrance]],null,room.code,code,.28);
    }
  }
  function fixture(code: string, id: string, label: string, asset: Asset, x: number, y: number, extra: Partial<SceneElement> = {}) {
    const region = bounds[code]!;
    assert.ok(x>=region[0]&&x<=region[2]&&y>=region[1]&&y<=region[3],`Fixture ${id} outside ${code}`);
    const room=roomByCode.get(code), floor=floorRegions[code];
    const [width,depth,height]=sizes[asset]??[.65,.5,.5];
    const parent=room?elementId(code):floor?elementId(floor.building):undefined;
    const floorId=room?place(room.floor).id:floor?place(code).id:null;
    add(id,'fixture',label,[[x,y]],{ asset_key:asset,width,depth,height,material: ['desk','cabinet','meeting_table','door','bench'].includes(asset)?'wood':'metal',floor_id:floorId,...(parent?{parent_element_id:parent}:{}),...extra });
  }
  const visual=(code:string,id:string,label:string,asset:Asset,x:number,y:number,extra:Partial<SceneElement>={})=>fixture(code,`visual-${code.toLowerCase()}-${id}`,label,asset,x,y,extra);
  const inRoom=(code:string)=>records.filter(holding=>holding.space_id===place(code).id);
  function link(code:string,holding:Holding,x:number,y:number,extra:Partial<SceneElement>={}) {
    assert.ok(!linked.has(holding.id));linked.add(holding.id);
    fixture(code,`resource-${holding.id}`,holding.name,assetFor(holding),x,y,{space_id:place(code).id,holding_id:holding.id,...extra});
  }
  function studentSeats(code:string,count:number) {
    const [x1,y1,x2,y2]=bounds[code]!;
    for(let i=0;i<Math.ceil(count/2);i++) {
      const x=x1+1.6+(i%4+.5)*(x2-x1-3.2)/4, y=y1+2.75+Math.floor(i/4)*(y2-y1-4.6)/Math.max(1,Math.ceil(count/8)-1);
      visual(code,`desk-${i+1}`,'Illustrative shared learner desk','desk',x,y);
      for(const seat of [0,1]) if(i*2+seat<count) visual(code,`chair-${i*2+seat+1}`,'Illustrative learner chair','chair',x+(seat===0?-.43:.43),y+.73);
    }
    visual(code,'teacher-desk','Illustrative teaching desk','desk',x1+1.25,y1+1.1,{width:1.25});
  }
  for(const room of rooms) {
    const { code, box:[x1,y1,x2,y2] }=room;
    const north=y1<19;
    visual(code,'door',`${place(code).name} entrance`,'door',x1+1.25,north?y2-.4:y1+.4,{rotation_deg:north?180:0});
    if(code.startsWith('CLASS-')) studentSeats(code,24);
    else if(code==='LIBRARY') {
      for(let i=0;i<6;i++) visual(code,`shelf-${i}`,'Illustrative library shelving','cabinet',x1+.5,y1+1.3+i*(y2-y1-2.6)/5,{rotation_deg:90,width:1.45});
      for(let i=0;i<4;i++) visual(code,`reading-desk-${i}`,'Illustrative reading table','meeting_table',x1+4.25+(i%2)*(x2-x1-8.5),y1+3+Math.floor(i/2)*4.5);
    } else if(code==='COMPUTER-LAB') {
      const computers=inRoom(code).filter(holding=>holding.tracking_mode==='individual'&&assetFor(holding)==='computer');
      for(const [i,holding] of computers.entries()) {
        const columns=Math.min(6,Math.max(1,Math.ceil(computers.length/4))), rows=Math.ceil(computers.length/columns);
        const x=x1+1.35+(i%columns+.5)*(x2-x1-2.7)/columns, y=y1+2+Math.floor(i/columns)*(y2-y1-4.5)/Math.max(1,rows-1);
        visual(code,`computer-desk-${i}`,'Illustrative computer desk','desk',x,y,{width:1.2});visual(code,`computer-chair-${i}`,'Illustrative chair','chair',x,y+.7);link(code,holding,x,y-.05);
      }
    } else if(code==='SCIENCE-LAB'||code==='ART-ROOM') {
      for(let i=0;i<6;i++) visual(code,`workbench-${i}`,'Illustrative practical work table','meeting_table',x1+2.5+(i%3+.5)*(x2-x1-5)/3,y1+3+Math.floor(i/3)*4.4);
    } else if(code.startsWith('WC-')) {
      for(let i=0;i<4;i++){visual(code,`toilet-${i}`,'Illustrative toilet','toilet',x1+1+i*(x2-x1-2)/3,y2-1.3);visual(code,`basin-${i}`,'Illustrative basin','washbasin',x1+1+i*(x2-x1-2)/3,y1+1.35);}
    } else if(code==='STORAGE'||code==='STAFF-PANTRY') {
      for(let i=0;i<5;i++) visual(code,`cupboard-${i}`,'Illustrative storage cabinet','cabinet',x1+1.2+i*(x2-x1-2.4)/4,y2-.5);
    } else {
      const count=code==='STAFF'?4:2;
      for(let i=0;i<count;i++){const x=x1+1.5+(i+.5)*(x2-x1-3)/count;visual(code,`desk-${i}`,'Illustrative work desk','desk',x,y1+2.5);visual(code,`chair-${i}`,'Illustrative chair','chair',x,y1+3.25);}
      visual(code,'meeting','Illustrative meeting table','meeting_table',(x1+x2)/2,y2-2.4);
    }
  }
  for(const code of byCode.keys()) {
    const [x1,y1,x2,y2]=bounds[code]!;
    const pending=inRoom(code).filter(item=>item.tracking_mode==='individual'&&!linked.has(item.id));
    const main=pending.filter(item=>['whiteboard','projector','fire_extinguisher','first_aid'].includes(assetFor(item)));
    for(const [i,item] of main.entries()) link(code,item,x1+.6+(i+.5)*(x2-x1-1.2)/Math.max(main.length,1),y1+.45);
    const other=pending.filter(item=>!linked.has(item.id));
    // Place each recorded individual at its exact canonical location. Equipment
    // without surveyed coordinates uses an illustrative orderly arrangement.
    const columns=Math.max(1,Math.min(7,Math.ceil(Math.sqrt(other.length*Math.max((x2-x1)/(y2-y1),1))))), rows=Math.ceil(other.length/columns);
    for(const [i,item] of other.entries()) {
      const x=x1+.7+(i%columns+.5)*Math.max(.2,x2-x1-1.4)/columns;
      const y=y2-.65-(Math.floor(i/columns)+.5)*Math.min(Math.max(.3,(y2-y1-1.3)/Math.max(rows,1)),.9);
      link(code,item,x,y);
    }
  }
  const individuals=records.filter(item=>item.tracking_mode==='individual');
  assert.equal(linked.size,individuals.length,'Every individual holding must be placed once');
  const document=sceneDocumentSchema.parse({schema_version:1,name:'Nirvaan Grove School • Pune',bounds:site,source:{kind:'manual',label:'Illustrative Nirvaan Grove School campus plan',notes:'Fictional demonstration campus. School places and resource records are linked exactly. Site dimensions, landscaping, furniture and equipment placement are illustrative. Walking routes and the planned lift are reviewed against this fictional drawing; no real-world survey or travel time is claimed.'},elements});
  for (const code of Object.keys(bounds).filter(code=>code!=='MAIN-GATE')) {
    const route=findSceneWalkingRoute(document as unknown as CampusSceneDocument,{fromSpaceId:place('MAIN-GATE').id,toSpaceId:place(code).id,accessibleOnly:true});
    assert.equal(route.status,'available',`Expected designed route to ${code}`);
  }
  return document;
}

export async function seedVirtualCampus(ctx:DemoContext,stateDir:string) {
  const owner=ctx.actors.owner, student=ctx.actors.student;
  const root=`/api/v1/schools/${ctx.schoolId}/campus-scenes/${ctx.campusId}`;
  const initial=await owner.json<any>(`${root}/workspace/`);
  assert.equal(initial.campus.id,ctx.campusId);assert.equal(initial.campus.code,'NIRVAAN-PUN');
  const exact=(a:string[],b:string[],message:string)=>assert.deepEqual([...a].sort(),[...b].sort(),message);
  exact(initial.spaces.map((space:Place)=>space.id),Object.values(ctx.places),'Exact canonical places');
  async function inventory(spaceId?:string) {
    const records:Holding[]=[];let expected:number|undefined;
    for(let page=1;;page++){
      const result=await owner.json<{items:Holding[];total:number;page:number}>(`${root}/resources/?${new URLSearchParams({tracking_mode:'all',page:String(page),...(spaceId?{space_id:spaceId}:{})})}`);
      expected??=result.total;assert.equal(result.total,expected);assert.equal(result.page,page);records.push(...result.items);
      if(records.length>=expected)break;assert.ok(result.items.length);
    }
    assert.equal(records.length,expected);assert.equal(new Set(records.map(item=>item.id)).size,records.length);return records;
  }
  const holdings=await inventory(),document=buildSchoolLayout(initial.spaces,holdings),hash=scenePayloadHash(document);
  const placeRefs=new Set(document.elements.flatMap(element=>[element.space_id,element.floor_id].filter((id):id is string=>Boolean(id))));
  exact([...placeRefs],Object.values(ctx.places),'Every school place linked');
  const individual=holdings.filter(item=>item.tracking_mode==='individual'&&item.state!=='retired');
  exact(document.elements.flatMap(element=>element.holding_id?[element.holding_id]:[]),individual.map(item=>item.id),'Every active individual holding linked');
  const documentPath=join(stateDir,'virtual-campus-layout.json');
  const commandPath=join(stateDir,`virtual-campus-commands-${hash.slice(0,12)}.json`);
  let commands:{hash:string;draftKey:string;publishKey:string;reopenKey:string};
  try {commands=JSON.parse(await readFile(commandPath,'utf8'));assert.equal(commands.hash,hash);}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;commands={hash,draftKey:randomUUID(),publishKey:randomUUID(),reopenKey:randomUUID()};await writeFile(commandPath,JSON.stringify(commands,null,2)+'\n',{flag:'wx',mode:0o600});}
  let scene=initial.scene;
  const sameElements=(value:unknown)=>Array.isArray(value)&&scenePayloadHash(value)===scenePayloadHash(document.elements);
  if (scene && !sameElements(scene.published?.document.elements) && scene.published_version) {
    // The explicit refinement path can only replace the prior saved synthetic
    // map reviewed in this same fixture directory. It cannot overwrite a map
    // edited by a salesperson or another process.
    assert.equal(process.env.SALES_DEMO_LAYOUT_REFINEMENT,'true','Refinement requires explicit fixture intent');
    const previous=JSON.parse(await readFile(documentPath,'utf8')) as SceneDocument;
    assert.deepEqual(scene.published.document.elements,previous.elements,'Prior publication is not the retained fixture map');
    if(!scene.draft){
      await owner.json(`${root}/reopen/`,'POST',{expected_revision:scene.revision,idempotency_key:commands.reopenKey});
      scene=(await owner.json<any>(`${root}/workspace/`)).scene;
    }
    if(!sameElements(scene.draft?.elements))assert.deepEqual(scene.draft?.elements,previous.elements,'Unexpected concurrent map draft');
  }
  if(!scene || (scene.draft&&!sameElements(scene.draft.elements))) {
    const revision=scene?.revision??0;
    const draft=await owner.json<any>(`${root}/draft/`,'PUT',{document,expected_revision:revision,idempotency_key:commands.draftKey});
    assert.equal(draft.revision,revision+1);assert.equal(scenePayloadHash(draft.document),hash);
    scene=(await owner.json<any>(`${root}/workspace/`)).scene;
  }
  if (scene.draft) {
    assert.equal(scenePayloadHash(scene.draft),hash,'Exact saved draft');
    const published=await owner.json<any>(`${root}/publish/`,'POST',{expected_revision:scene.revision,idempotency_key:commands.publishKey});
    assert.equal(published.version,scene.revision+1);
  }
  const saved=await owner.json<any>(`${root}/published/`);assert.ok(saved.scene.version>=2);assert.deepEqual(saved.scene.document.elements,document.elements);
  await writeFile(documentPath,JSON.stringify(document,null,2)+'\n',{mode:0o600});
  exact(saved.places.map((item:Place)=>item.id),Object.values(ctx.places),'Published place directory');
  const roomInventory=[];
  for(const code of Object.keys(bounds)){
    const items=await inventory(ctx.places[code]);const expected=holdings.filter(item=>item.space_id===ctx.places[code]);
    exact(items.map(item=>item.id),expected.map(item=>item.id),`Inventory ${code}`);roomInventory.push({code,holdings:items.length,units:items.reduce((sum,item)=>sum+item.quantity,0)});
  }
  const states=await owner.json<any>(`${root}/resource-states/`);exact(states.items.map((item:any)=>item.holding_id),individual.map(item=>item.id),'Published resource state');
  const member=await student.json<any>(`${root}/published/`);assert.equal(member.can_edit,false);assert.equal(member.scene.version,saved.scene.version);assert.deepEqual(member.scene.document.elements,document.elements);
  assert.equal((await student.request(`${root}/workspace/`)).status,403);
  assert.equal((await student.request(`${root}/resources/`)).status,403);
  return {schoolId:ctx.schoolId,campusId:ctx.campusId,version:saved.scene.version,layoutHash:hash,elements:document.elements.length,places:placeRefs.size,rooms:rooms.length,holdings:holdings.length,individual:individual.length,units:holdings.reduce((sum,item)=>sum+item.quantity,0),roomInventory,memberAccessVerified:true,operationalAssets:states.items.length,walkingDestinations:Object.keys(bounds).length-1,walkingPaths:document.elements.filter(element=>element.navigation).length,connectors:document.elements.filter(element=>element.navigation_connector).length};
}
