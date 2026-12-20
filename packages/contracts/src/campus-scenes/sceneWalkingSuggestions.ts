import type { CampusSceneDocument, CampusSceneElement, CampusScenePoint, CampusSceneSpace } from './types';

function distanceToSegment(point: CampusScenePoint, start: CampusScenePoint, end: CampusScenePoint) {
  const dx=end.x-start.x,dy=end.y-start.y,length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((point.x-start.x)*dx+(point.y-start.y)*dy)/length)):0;
  return Math.hypot(point.x-start.x-t*dx,point.y-start.y-t*dy);
}

function distanceToFeature(point: CampusScenePoint, element: CampusSceneElement) {
  const points=element.geometry.points;
  if(points.length===1)return Math.hypot(point.x-points[0]!.x,point.y-points[0]!.y);
  const edges=element.geometry.type==='polygon'?points.length:points.length-1;
  return Math.min(...Array.from({length:edges},(_,index)=>distanceToSegment(point,points[index]!,points[(index+1)%points.length]!)));
}

/** Suggest draft links only from explicitly drawn paths and nearby same-floor
 * canonical places. Geometry is unchanged; users review physical walking access.
 * No new path, crossing, indoor transition or step-free claim is inferred. */
export function suggestSceneWalkingLinks(document: CampusSceneDocument, spaces: readonly CampusSceneSpace[]) {
  const current=new Map(spaces.filter(space=>space.status!=='inactive').map(space=>[space.id,space]));
  const candidates=document.elements.filter(element=>element.space_id&&current.has(element.space_id)
    &&(element.kind==='building'||element.kind==='room'||element.asset_key==='gate'||element.asset_key==='door'));
  const tolerance=document.bounds.unit==='metres'?6:Math.min(document.bounds.width,document.bounds.height)*.018;
  function nearest(point:CampusScenePoint,floorId:string|null){
    const byPlace=new Map<string,number>();
    for(const feature of candidates){
      if(feature.floor_id!==floorId)continue;
      const id=feature.space_id!;
      let floor:string|null=null,place=current.get(id);
      const seen=new Set<string>();
      while(place&&!seen.has(place.id)){if(place.kind==='floor'){floor=place.id;break;}seen.add(place.id);place=place.parent_space_id?current.get(place.parent_space_id):undefined;}
      if(floor!==floorId)continue;
      const distance=distanceToFeature(point,feature);
      if(distance<=tolerance)byPlace.set(id,Math.min(byPlace.get(id)??Infinity,distance));
    }
    const ranked=[...byPlace].sort((a,b)=>a[1]-b[1]);
    return ranked.length===1||ranked.length>1&&ranked[1]![1]-ranked[0]![1]>tolerance*.2?ranked[0]![0]:null;
  }
  const pathIds:string[]=[],endpoints=new Set<string>();
  const elements=document.elements.map(element=>{
    if(element.kind!=='path'||element.asset_key==='boundary_wall'||element.geometry.type!=='polyline'||element.geometry.points.length<2||element.navigation)return element;
    const start=nearest(element.geometry.points[0]!,element.floor_id),end=nearest(element.geometry.points.at(-1)!,element.floor_id);
    pathIds.push(element.id);if(start)endpoints.add(start);if(end)endpoints.add(end);
    return {...element,review_state:'needs_review' as const,navigation:{walkable:true as const,accessible:false,status:'open' as const,start_space_id:start,end_space_id:start===end?null:end}};
  });
  return {document:{...document,elements},pathIds,endpointCount:endpoints.size};
}
