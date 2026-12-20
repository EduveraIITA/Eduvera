import type { SceneResourceOptions, CampusScenePublished } from '../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusSceneDocument } from '../../../packages/contracts/src/campus-scenes/types';
import type { CampusManagedIssue, CampusMapAsset, CampusOperationalProjection } from '../../../packages/contracts/src/campus-operation';
import type { CampusViewResponse } from '../../../packages/contracts/src/campus-view';
import { campusSceneRecords } from '../../../packages/contracts/src/campus-scene-records';
import { boundCampusAssets, campusActivityRecords, campusAssetLabel } from '../../../packages/contracts/src/campus-operation-presentation';
import { projectSceneEvidence, type SceneCanonicalPlace } from '../../../packages/contracts/src/campus-scenes/sceneEvidence';
import { sceneVisibleElements } from '../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { SceneEvidenceGroup, SceneEvidenceMarker, SceneEvidenceRecord } from '../../../packages/contracts/src/campus-scenes/sceneEvidence.types';

/** The response has no scope field: its exact school/campus/room request owns scope. */
export function campusRoomResources(value:unknown,spaceId:string,page:number,mode:'pooled'|'all'='all'):SceneResourceOptions|null{
  if(!value||typeof value!=='object'||!spaceId||!Number.isSafeInteger(page)||page<1)return null;
  const row=value as SceneResourceOptions;
  if(row.page!==page||row.page_size!==20||!Number.isSafeInteger(row.total)||row.total<0||!Array.isArray(row.items)||row.items.length>20||row.items.length>row.total||new Set(row.items.map(item=>item?.id)).size!==row.items.length)return null;
  if(row.items.some(item=>!item||typeof item.id!=='string'||!item.id||typeof item.name!=='string'||!item.name.trim()||item.space_id!==spaceId||!['individual','pooled'].includes(item.tracking_mode??'')||mode==='pooled'&&item.tracking_mode!=='pooled'||item.tracking_mode==='individual'&&(item.quantity!==1||!item.asset_tag)||!Number.isSafeInteger(item.quantity)||(item.quantity??0)<=0||typeof item.unit_label!=='string'||!item.unit_label.trim()||!['available','unavailable'].includes(item.state)))return null;
  return row;
}
export const campusPooledRoomResources=(value:unknown,spaceId:string,page:number)=>campusRoomResources(value,spaceId,page,'pooled');
type MarkerProjection = { markers: SceneEvidenceMarker[]; groups: SceneEvidenceGroup[]; unlocated: SceneEvidenceRecord[] };
const emptyProjection = (): MarkerProjection => ({ markers: [], groups: [], unlocated: [] });

/** Use published place names for the directory; add only owner-authorized
 * ancestry for markers, without making an unillustrated place a new drawing. */
function markerPlaces(places: CampusScenePublished['places'], campusId: string, data?: CampusOperationalProjection, admin?: CampusViewResponse): SceneCanonicalPlace[] {
  const known = new Map<string, SceneCanonicalPlace>(places.map(place => [place.id, { ...place, campus_id: campusId }]));
  for (const place of data?.places ?? []) if (!known.has(place.id)) known.set(place.id, { ...place, campus_id: campusId });
  if (admin?.selected_campus_id === campusId) for (const place of admin.spaces) {
    if (place.campus_id !== campusId) continue;
    const published = known.get(place.id);
    if (!published || published.parent_space_id === place.parent_space_id) known.set(place.id, { ...published, ...place });
  }
  return [...known.values()];
}

function condition(asset: CampusMapAsset, includeUnavailable = false) {
  const reported = asset.signal.state === 'reported_fault' || asset.signal.state === 'awaiting_verification';
  if (!reported && !(includeUnavailable && asset.native_state === 'unavailable')) return null;
  return { label: reported ? campusAssetLabel(asset) : 'Asset unavailable', tone: reported && asset.signal.impact === 'not_working' ? 'fault' as const : 'attention' as const };
}

function assetRecord(asset: CampusMapAsset, label: string, places: SceneCanonicalPlace[]): SceneEvidenceRecord {
  const place = places.find(row => row.id === asset.space_id);
  return { id: `campus-asset-record:${asset.holding_id}`, spaceId: asset.space_id, dimension: 'accepted',
    title: asset.name, detail: [label, place?.name, asset.asset_tag, 'Shared asset status, not a physical measurement.'].filter(Boolean).join(' · '),
    sourceLabel: 'Shared equipment status', temporal: 'current', occurredAt: asset.signal.updated_at ?? undefined,
    ...(asset.repairs[0]?.target_path||asset.resource_path ? { targetPath: asset.repairs[0]?.target_path??asset.resource_path } : {}) };
}

function managedIssueRecord(issue: CampusManagedIssue, places: SceneCanonicalPlace[]): SceneEvidenceRecord {
  const place = places.find(row => row.id === issue.space_id);
  return { id: `campus-managed-issue:${issue.space_id ?? 'none'}:${issue.holding_id ?? 'none'}`, spaceId: issue.space_id,
    dimension: 'accepted', title: `${issue.open_reports} open ${issue.open_reports === 1 ? 'repair' : 'repairs'}`,
    detail: [place?.name, issue.urgent_reports ? `${issue.urgent_reports} urgent` : '', issue.awaiting_verification ? `${issue.awaiting_verification} ready to check` : '', 'Maintenance oversight summary'].filter(Boolean).join(' · '),
    sourceLabel: 'Authorized maintenance oversight', temporal: 'current', recordCount: issue.open_reports };
}

function exactFloor(spaceId: string | null, places: SceneCanonicalPlace[]): string | null {
  const byId = new Map(places.map(place => [place.id, place]));
  const seen = new Set<string>();
  let current = spaceId;
  while (current && !seen.has(current)) {
    seen.add(current);
    const place = byId.get(current);
    if (!place) return null;
    if (place.kind === 'floor') return place.id;
    current = place.parent_space_id;
  }
  return null;
}

function assetAnchor(scene: CampusSceneDocument, asset: CampusMapAsset, record: SceneEvidenceRecord, spaces: SceneCanonicalPlace[], campusId: string, floorId: string | null) {
  const fixture = sceneVisibleElements(scene.elements, floorId).find(row => row.kind === 'fixture' && row.id === asset.element_id && row.holding_id === asset.holding_id);
  // A fixture may move after review. In that case its current canonical room
  // takes precedence over an old drawing on another floor.
  const floor = exactFloor(asset.space_id, spaces);
  if (fixture && (!asset.space_id || !spaces.some(place => place.id === asset.space_id) || floor === (fixture.floor_id ?? null))) return { elementId: fixture.id, aggregated: false };
  const placement = projectSceneEvidence({ scene, records: [record], spaces, campusId, floorId, layer: 'accepted' }).groups[0];
  return placement ? { elementId: placement.elementId, aggregated: true } : null;
}

/** Record counts remain record counts; only known canonical ancestry places them. */
export function campusMemberMarkers(scene: CampusSceneDocument, places: CampusScenePublished['places'], campusId: string,
  layer: 'none' | 'classes' | 'events' | 'maintenance', data: CampusOperationalProjection | undefined, floorId: string | null): { markers: SceneEvidenceMarker[]; groups: SceneEvidenceGroup[] } {
  if (!data || layer === 'none') return { markers: [], groups: [] };
  if (layer === 'maintenance' && data.managed_issues?.length) return campusLiveOverview(scene, places, campusId,
    { ...data, occupancy:undefined, activities: data.activities.filter(item => item.layer === 'maintenance') }, floorId);
  const reviewed = { ...scene, elements: scene.elements.filter(row => row.review_state === 'reviewed') };
  const records = campusActivityRecords(data.activities.filter(row => row.layer === layer));
  const spaces = markerPlaces(places, campusId, data);
  const projections = (['expected', 'accepted'] as const).map(dimension => projectSceneEvidence({ scene: reviewed, spaces, records, campusId, floorId, layer: dimension }));
  const markers = projections.flatMap(value => value.markers.map(marker => ({ ...marker, id: `campus-layer:${layer}:${marker.id}` })));
  const groups = projections.flatMap(value => value.groups.map(group => ({ ...group, id: `campus-layer:${layer}:${group.id}` })));
  if (layer === 'maintenance') for (const asset of boundCampusAssets(reviewed, data.assets)) {
    const signal = condition(asset);
    if (!signal) continue;
    const record = assetRecord(asset, signal.label, spaces);
    const anchor = assetAnchor(reviewed, asset, record, spaces, campusId, floorId);
    if (!anchor) continue;
    const id = anchor.aggregated ? `campus-layer:asset-rollup:${asset.element_id}` : `campus-layer:asset:${asset.element_id}`;
    markers.push({ id, elementId: anchor.elementId, dimension: 'accepted', count: 1, label: `${signal.label} · ${asset.name}`,
      summary: 'One shared asset status, not a physical measurement.', tone: signal.tone });
    if (anchor.aggregated) groups.push({ id, elementId: anchor.elementId, records: [record], spaceIds: record.spaceId ? [record.spaceId] : [], aggregated: true });
  }
  return { markers, groups };
}

/** One live marker per reviewed visible element. Exact authorized repair records
 * retain their detail; a corresponding asset signal contributes severity, not
 * another counted issue. Admin evidence is current, scheduled, location-bound
 * only and must be supplied by the separately authorized admin snapshot. */
export function campusLiveOverview(scene: CampusSceneDocument, places: CampusScenePublished['places'], campusId: string,
  data: CampusOperationalProjection | undefined, floorId: string | null, adminData?: CampusViewResponse): MarkerProjection {
  if (!data && !adminData) return emptyProjection();
  const reviewed = { ...scene, elements: scene.elements.filter(row => row.review_state === 'reviewed') };
  const admin = adminData?.selected_campus_id === campusId && (!data || adminData.school.id === data.school_id) ? adminData : undefined;
  const spaces = markerPlaces(places, campusId, data, admin);
  const at = Date.parse(data?.as_of ?? admin?.as_of ?? '');
  if (!Number.isFinite(at)) return emptyProjection();
  const until = at + 24 * 3600_000;
  const activities = data?.activities.filter(item => item.layer === 'maintenance' || item.state === 'in_progress'
    || item.state === 'upcoming' && Date.parse(item.starts_at ?? '') <= until) ?? [];
  const mapAssets = boundCampusAssets(reviewed, data?.assets ?? []);
  const activityById = new Map(activities.map(item => [`campus-layer-record:${item.id}`, item]));
  const records = campusActivityRecords(activities);
  for(const room of data?.occupancy??[])records.push({id:`campus-occupancy:${room.room_id}`,spaceId:room.space_id,dimension:'accepted',
    title:room.label,detail:`${room.occupied} of ${room.capacity} sleeping places have a recorded resident.`,sourceLabel:'Recorded residential occupancy',
    temporal:'current',targetPath:room.target_path,recordedOccupancy:{occupied:room.occupied,capacity:room.capacity}});
  const managed = new Map((data?.managed_issues ?? []).map(issue => [managedIssueRecord(issue, spaces).id, issue]));
  const toneByRecord = new Map<string, 'fault' | 'attention'>();
  for (const [id, item] of activityById) if (item.layer === 'maintenance') toneByRecord.set(id, item.urgent ? 'fault' : 'attention');
  for (const [id, issue] of managed) {
    records.push(managedIssueRecord(issue, spaces));
    toneByRecord.set(id, issue.urgent_reports > 0 ? 'fault' : 'attention');
  }

  // An administrator's current timetable view can show other current classes
  // and planned load using the owner's exact space/capacity and source record.
  // Suppress duplicate personal sessions by source, place, and exact interval.
  const mirrorIds = new Set<string>();
  if (admin) {
    for (const space of admin.spaces.filter(row => row.campus_id === campusId)) for (const item of space.expected_now) {
      if (item.state !== 'in_progress' || item.space_id !== space.id || Date.parse(item.starts_at) > at || Date.parse(item.ends_at) <= at) continue;
      const own = activities.find(row => row.dimension === 'expected' && row.source.domain === item.source.domain && row.source.record_id === item.source.record_id
        && row.space_id === space.id && row.starts_at === item.starts_at && row.ends_at === item.ends_at);
      if (!own) continue;
      const record = records.find(row => row.id === `campus-layer-record:${own.id}`);
      if (record && Number.isSafeInteger(item.expected_count) && item.expected_count >= 0) record.expectedCount = item.expected_count;
      mirrorIds.add(`expected:${space.id}:${item.id}`);
    }
    records.push(...campusSceneRecords(admin, campusId).filter(record => record.dimension === 'expected' && record.temporal === 'current' && !mirrorIds.has(record.id)));
  }

  const byElement = new Map<string, SceneEvidenceGroup>();
  const unlocated: SceneEvidenceRecord[] = [];
  const elementByRecord = new Map<string, string>();
  const recordOnce = (elementId: string, record: SceneEvidenceRecord, aggregated: boolean) => {
    const group = byElement.get(elementId) ?? { id: `campus-live:${elementId}`, elementId, records: [], spaceIds: [], aggregated: false };
    if (group.records.some(item => item.id === record.id)) return;
    group.records.push(record);
    if (record.spaceId && !group.spaceIds.includes(record.spaceId)) group.spaceIds.push(record.spaceId);
    group.aggregated ||= aggregated;
    byElement.set(elementId, group);
    elementByRecord.set(record.id, elementId);
  };

  // Exact repairs can use the same fixture anchor as the related shared fault.
  const directlyPlaced = new Set<string>();
  for (const record of records) {
    const activity = activityById.get(record.id);
    const holdingId = activity?.layer === 'maintenance' ? activity.holding_id : managed.get(record.id)?.holding_id;
    if (!holdingId) continue;
    const asset = mapAssets.find(row => row.holding_id === holdingId);
    if (!asset || (record.spaceId && record.spaceId !== asset.space_id)) continue;
    const anchor = assetAnchor(reviewed, asset, record, spaces, campusId, floorId);
    if (!anchor) continue;
    recordOnce(anchor.elementId, record, anchor.aggregated);
    directlyPlaced.add(record.id);
  }
  for (const dimension of ['expected', 'accepted'] as const) {
    const projection = projectSceneEvidence({ scene: reviewed, spaces, records: records.filter(record => !directlyPlaced.has(record.id)), campusId, floorId, layer: dimension });
    for (const group of projection.groups) for (const record of group.records) recordOnce(group.elementId, record, group.aggregated);
    unlocated.push(...projection.unlocated);
  }
  for (const asset of mapAssets) {
    const signal = condition(asset, true);
    if (!signal) continue;
    const record = assetRecord(asset, signal.label, spaces);
    const anchor = assetAnchor(reviewed, asset, record, spaces, campusId, floorId);
    if (!anchor) { unlocated.push(record); continue; }
    const related = [...activities.filter(item => item.layer === 'maintenance' && item.holding_id === asset.holding_id)
      .map(item => `campus-layer-record:${item.id}`), ...[...managed].filter(([, issue]) => issue.holding_id === asset.holding_id).map(([id]) => id)]
      .filter(id => elementByRecord.get(id) === anchor.elementId);
    if (related.length) {
      for (const id of related) {
        if (signal.tone === 'fault' || !toneByRecord.has(id)) toneByRecord.set(id, signal.tone);
        const existing = byElement.get(anchor.elementId)?.records.find(row => row.id === id);
        if (existing) existing.detail = [existing.detail, signal.label, asset.name].filter(Boolean).join(' · ');
      }
      continue;
    }
    toneByRecord.set(record.id, signal.tone);
    recordOnce(anchor.elementId, record, anchor.aggregated);
  }

  const groups = [...byElement.values()];
  const spaceById = new Map(spaces.map(place => [place.id, place]));
  const priorities = (record: SceneEvidenceRecord) => toneByRecord.get(record.id) === 'fault' ? 0
    : activityById.get(record.id)?.action_required ? 1 : toneByRecord.get(record.id) === 'attention' ? 2 : record.temporal === 'current' ? 3 : 4;
  const markers: SceneEvidenceMarker[] = groups.map(group => {
    const pressures: { expectedCount: number; capacity: number }[] = [];
    const planned: { expectedCount: number; capacity: number }[] = [];
    for (const record of group.records) {
      const place = record.spaceId ? spaceById.get(record.spaceId) : undefined;
      const expectedCount = record.expectedCount, capacity = place?.capacity;
      if (record.dimension !== 'expected' || record.temporal !== 'current' || expectedCount === undefined || typeof capacity !== 'number' || capacity <= 0) continue;
      planned.push({ expectedCount, capacity });
      record.detail = [record.detail, `Planned load at ${place?.name ?? 'this place'}: ${expectedCount} scheduled, recorded capacity ${capacity}.`].filter(Boolean).join(' · ');
      if (expectedCount > capacity) { pressures.push({ expectedCount, capacity }); toneByRecord.set(record.id, 'attention'); }
    }
    group.records.sort((a, b) => priorities(a) - priorities(b) || (a.occurredAt ?? '').localeCompare(b.occurredAt ?? '') || a.id.localeCompare(b.id));
    group.spaceIds.sort();
    const faults = group.records.filter(record => toneByRecord.get(record.id) === 'fault').length;
    const attention = group.records.filter(record => toneByRecord.get(record.id) === 'attention').length;
    const now = group.records.filter(record => record.dimension === 'expected' && record.temporal === 'current').length;
    const upcoming = group.records.filter(record => record.dimension === 'expected' && record.temporal === 'upcoming').length;
    const work = group.records.filter(record => record.dimension === 'accepted'&&!record.recordedOccupancy).reduce((count, record) => count + (record.recordCount ?? 1), 0);
    const occupancyRecords=group.records.filter(record=>record.recordedOccupancy);
    const occupancy=occupancyRecords.length?occupancyRecords.reduce((sum,record)=>({occupied:sum.occupied+record.recordedOccupancy!.occupied,capacity:sum.capacity+record.recordedOccupancy!.capacity}),{occupied:0,capacity:0}):undefined;
    const actions = group.records.filter(record => activityById.get(record.id)?.action_required).length;
    const element = reviewed.elements.find(item => item.id === group.elementId)!;
    const summary = [now ? `${now} scheduled now` : '', upcoming ? `${upcoming} upcoming` : '', work ? `${work} operational ${work === 1 ? 'record' : 'records'}` : '', actions ? `${actions} need you` : '', occupancy ? `${occupancy.occupied}/${occupancy.capacity} recorded occupied sleeping places` : '', planned.length === 1 && now === 1 ? `${planned[0]!.expectedCount}/${planned[0]!.capacity} planned places` : '', pressures.length ? `${pressures.length} planned capacity ${pressures.length === 1 ? 'warning' : 'warnings'}` : ''].filter(Boolean).join(' · ');
    return { id: group.id, elementId: group.elementId, dimension: work || occupancy ? 'accepted' : 'expected', count: group.records.reduce((count, record) => count + (record.recordCount ?? 1), 0),
      label: `${faults || attention ? 'Needs attention' : now ? 'Scheduled now' : occupancy ? 'Recorded occupancy' : 'Upcoming'} · ${element.label}`,
      summary, ...(work ? { issueCount: work } : {}), ...(faults ? { tone: 'fault' as const } : attention ? { tone: 'attention' as const } : {}),
      ...(planned.length === 1 && now === 1 ? { plannedLoad: planned[0] } : {}),
      ...(occupancy ? { recordedOccupancy: occupancy } : {}),
      ...(pressures.length === 1 ? { plannedCapacityPressure: pressures[0] } : {}) };
  });
  const severity = (marker: SceneEvidenceMarker) => marker.tone === 'fault' ? 0 : marker.tone === 'attention' ? 1 : 2;
  markers.sort((a, b) => severity(a) - severity(b) || a.label.localeCompare(b.label));
  return { markers, groups, unlocated };
}

/** Private administrator evidence is never reconstructed from member layers. */
export function campusAdministratorMarkers(scene:CampusSceneDocument,data:import('../../../packages/contracts/src/campus-view').CampusViewResponse|undefined,campusId:string,layer:import('../../../packages/contracts/src/campus-scenes/sceneEvidence.types').SceneEvidenceLayer,floorId:string|null){
  if(!data||layer==='none')return{markers:[]as SceneEvidenceMarker[],groups:[]as SceneEvidenceGroup[],unlocated:[]as import('../../../packages/contracts/src/campus-scenes/sceneEvidence.types').SceneEvidenceRecord[]};
  const result=projectSceneEvidence({scene:{...scene,elements:scene.elements.filter(row=>row.review_state==='reviewed')},records:campusSceneRecords(data,campusId),spaces:data.spaces,campusId,layer,floorId});
  return{...result,markers:result.markers.map(marker=>({...marker,id:`campus-evidence:${marker.id}`})),groups:result.groups.map(group=>({...group,id:`campus-evidence:${group.id}`}))};
}
