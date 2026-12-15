import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampusSceneWorkspace } from '../../packages/contracts/src/campus-scenes/contracts';
import type { CampusSceneDocument, CampusSceneElement } from '../../packages/contracts/src/campus-scenes/types';
import { applyCampusMapHints, assistedFacilityReview, campusMapAssistance, campusPublicResearchStatus, checkedCampusResearch } from '../src/lib/campus-map-assistance';
import { campusSceneActionAllowed, canResumeCampusMapSetup, canStartCampusMapSetup, nativeSceneDocument } from '../src/lib/campus-scene-policy';
import { campusAreaContainsPoint } from '../src/features/campus/CampusAreaMapPolicy';
import type { NativePendingAction, NativePendingScope } from '../src/lib/native-pending-action';

const campusId = '77285488-ed78-4802-8ecb-c45b0d22a1e2';
const key = 'a6b640b4-20ad-4464-b466-5a7e41b92ec8';
const campus = { id: campusId, name: 'Main Campus', code: 'MAIN' };
const building: CampusSceneElement = {
  id: 'building-1', kind: 'building', label: 'Building 1', space_id: null, floor_id: null, review_state: 'reviewed',
  geometry: { type: 'polygon', points: [{ x: 2, y: 2 }, { x: 18, y: 2 }, { x: 18, y: 10 }] },
};
const document: CampusSceneDocument = {
  schema_version: 1, name: campus.name, elements: [building], bounds: { width: 100, height: 90, unit: 'metres' },
  source: { kind: 'open_map', label: 'Selected map area' },
};

test('the boundary opens on a confirmed empty campus or saved blank manual draft', () => {
  const fresh: CampusSceneWorkspace = { campus, scene: null, spaces: [] };
  const blank: CampusSceneDocument = { ...document, elements: [], source: { kind: 'manual', label: 'Manually drawn campus' } };
  const scene = { id: campusId, revision: 1, draft: blank, published_version: null, published: null, updated_at: '' };
  const draft = (update: Partial<NonNullable<CampusSceneWorkspace['scene']>> = {}): CampusSceneWorkspace => ({ ...fresh, scene: { ...scene, ...update } });
  assert.equal(canStartCampusMapSetup(fresh, campusId, true), true);
  assert.equal(canStartCampusMapSetup(draft(), campusId, true), true);
  assert.equal(canStartCampusMapSetup(draft({ draft: { ...blank, elements: [building] } }), campusId, true), false);
  assert.equal(canStartCampusMapSetup(draft({ draft: { ...blank, source: { ...blank.source, image_asset_id: key } } }), campusId, true), false);
  assert.equal(canStartCampusMapSetup(draft({ draft: { ...document, elements: [] } }), campusId, true), false);
  assert.equal(canStartCampusMapSetup(draft({ published_version: 1 }), campusId, true), false);
  assert.equal(canStartCampusMapSetup(draft({ draft: null }), campusId, true), false);
  assert.equal(canStartCampusMapSetup(fresh, key, true), false);
  assert.equal(canStartCampusMapSetup(fresh, campusId, false), false);
  assert.equal(canStartCampusMapSetup(undefined, campusId, true), false);
});

test('A2UI hints only rename compatible unlinked draft features and never claim authority or geometry', () => {
  const existing = { ...building, id: 'already-linked', space_id: key };
  const other = { ...building, id: 'building-2' };
  const walk = { ...building, id: 'walk', kind: 'path' as const };
  const original = { ...document, elements: [building, existing, other, walk] };
  const { document: updated, kinds } = applyCampusMapHints(original, {
    [building.id]: { label: '  Science library  ', kind: ['library'], geometry: { points: [] }, space_id: key },
    [existing.id]: { label: 'New name', kind: 'building' },
    [other.id]: { label: '', kind: ['gate'] },
    [walk.id]: { label: 'Outdoor classroom', kind: 'classroom' },
    absent: { label: 'Made-up feature', kind: 'building' },
  });
  assert.deepEqual(updated.elements, [{ ...building, label: 'Science library', asset_key: 'library', review_state: 'needs_review' }, existing, other, walk]);
  assert.deepEqual([...kinds], [[building.id, 'library']]);
  assert.equal(campusMapAssistance({ status: 'ai', messages: [] }), null);
  assert.equal(campusMapAssistance({ status: 'simulation', messages: [{}] })?.status, 'simulation');
});

test('guided setup resumes only an unpublished map layout', () => {
  const map: CampusSceneDocument = { ...document, source: { ...document.source, provider: 'OpenStreetMap / Overpass' } };
  const scene = { id: campusId, revision: 2, draft: map, published_version: null, published: null, updated_at: '' };
  const workspace = { campus, scene, spaces: [] };
  assert.equal(canResumeCampusMapSetup(workspace, campusId, true), true);
  assert.equal(canResumeCampusMapSetup(workspace, campusId, false), false);
  assert.equal(canResumeCampusMapSetup(workspace, key, true), false);
  assert.equal(canResumeCampusMapSetup({ ...workspace, scene: { ...scene, draft: document } }, campusId, true), false);
  const outline: CampusSceneDocument = { ...map, source: { kind: 'open_map', label: 'Drawn campus boundary',
    map_coverage: 'boundary_only_unavailable', drawn_boundary: [{ latitude: 12, longitude: 77 },
      { latitude: 12.001, longitude: 77 }, { latitude: 12, longitude: 77.001 }] },
    elements: [{ ...map.elements[0]!, id: 'map-boundary' }] };
  assert.equal(canResumeCampusMapSetup({ ...workspace, scene: { ...scene, draft: outline } }, campusId, true), true);

  assert.equal(canResumeCampusMapSetup({ ...workspace, scene: { ...scene, published_version: 1 } }, campusId, true), false);
});

test('save facilities creates rows only for answered compatible outlines and reserves existing codes', () => {
  const skipped = { ...building, id: 'skipped' };
  const linked = { ...building, id: 'linked', space_id: key };
  const original = { ...document, elements: [building, skipped, linked] };
  const reviewed = assistedFacilityReview(original, {
    [building.id]: { label: 'Science Library', kind: ['library'] },
    [linked.id]: { label: 'Existing Library', kind: ['library'] },
    absent: { label: 'Made up', kind: ['laboratory'] },
  }, ['science_library_1']);
  assert.deepEqual(reviewed.rows, [{
    proposal_id: 'facility_1', element_ids: [building.id], action: 'create',
    name: 'Science Library', kind: 'library', code: 'SCIENCE_LIBRARY_2',
  }]);
  assert.equal(reviewed.document.elements[0]?.asset_key, 'library');
  assert.deepEqual(reviewed.document.elements[0]?.geometry, building.geometry);
  assert.equal(reviewed.document.elements[0]?.review_state, 'needs_review');
  assert.deepEqual(reviewed.document.elements.slice(1), [skipped, linked]);
});

test('the retained map import replays only its bounded polygon and exact campus scope', () => {
  const scope: NativePendingScope = { actorId: key, schoolId: key, mode: 'simulation', namespaceId: 'world', origin: 'https://example.test' };
  const endpoint = `/api/v1/schools/${key}/campus-scenes/${campusId}/`;
  const boundary = [{latitude:28.61,longitude:77.23},{latitude:28.61,longitude:77.24},{latitude:28.62,longitude:77.24}];
  const action = (value: unknown, extras = {}) => ({
    scope, clientId: key, domain: 'campus', endpoint: endpoint + 'imports/', refreshPath: endpoint + 'workspace/',
    source: { kind: 'campus_scene', sourceId: campusId, revision: 0 }, method: 'POST', replayPolicy: 'same_request',
    phase: 'unknown', payload: { kind:'json', body:JSON.stringify({ kind: 'map_area', label: 'Main Campus', boundary: value, idempotency_key: key, ...extras }) },
  } as NativePendingAction);
  assert.equal(campusSceneActionAllowed(action(boundary), scope), true);
  assert.equal(campusSceneActionAllowed(action(boundary), {...scope, schoolId:campusId}), false);
  assert.equal(campusSceneActionAllowed(action(boundary.slice(0, 2)), scope), false);
  assert.equal(campusSceneActionAllowed(action([...boundary, {latitude:90,longitude:77}]), scope), false);
  assert.equal(campusSceneActionAllowed(action(boundary,{url:'https://example.test/map'}), scope), false);
});

test('courtyard wings retain their outlines and resolve together as one reviewed place', () => {
  const west = { ...building, source_feature_id: 'source-1' };
  const east = { ...building, id: 'building-2', source_feature_id: 'source-1' };
  const reviewed = assistedFacilityReview({ ...document, elements: [west, east] }, {
    [west.id]: { label: 'Courtyard library', kind: ['library'] },
  }, []);
  assert.equal(reviewed.rows.length, 1);
  assert.deepEqual(reviewed.rows[0]?.element_ids, [west.id, east.id]);
  assert.deepEqual(reviewed.document.elements.map(element => element.geometry), [west.geometry, east.geometry]);
});

test('public research links stay bounded and cannot open executable URLs', () => {
  const result = campusMapAssistance({status:'map_only',messages:[{}],research:{suggestions:[
    {name:'Public library',detail:'Check the outline',url:'https://school.edu/campus-plan.pdf'},
    {name:'Executable',detail:'No',url:'javascript:alert(1)'},
    {name:'Private URL',detail:'No',url:'https://school.edu/campus-plan.pdf?token=secret'},
  ]}});
  assert.deepEqual(result?.research?.suggestions.map(item=>item.name), ['Public library']);
});

test('the public map search match must lie within the current drawn outline', () => {
  const boundary = [
    {latitude:21.12,longitude:79.04}, {latitude:21.12,longitude:79.06},
    {latitude:21.14,longitude:79.06}, {latitude:21.14,longitude:79.04},
  ];
  assert.equal(campusAreaContainsPoint(boundary, {latitude:21.13,longitude:79.05}), true);
  assert.equal(campusAreaContainsPoint(boundary, {latitude:21.13,longitude:79.07}), false);
  assert.equal(campusAreaContainsPoint(boundary.slice(1, 3), {latitude:21.13,longitude:79.05}), false);
});

test('public research needs a deliberate campus identity and a safe plan link when search is unavailable', () => {
  assert.deepEqual(checkedCampusResearch(' VNIT Nagpur ', '', true), {name:'VNIT Nagpur'});
  assert.equal(checkedCampusResearch('VNIT Nagpur', '', false), undefined);
  assert.equal(checkedCampusResearch('VNIT Nagpur', 'https://school.edu/path?token=private', true), undefined);
  assert.deepEqual(checkedCampusResearch('VNIT Nagpur','https://school.edu/map.pdf', false), {
    name:'VNIT Nagpur',planUrl:'https://school.edu/map.pdf',
  });
});

test('opening a saved draft distinguishes skipped, attempted and unknown public-source checks', () => {
  assert.equal(campusPublicResearchStatus(document, null), 'This draft has no public-source check record.');
  const source = {...document.source, map_evidence:{named_features:1,buildings_with_levels:0,buildings_without_levels:1,public_research:'not_requested' as const}};
  assert.equal(nativeSceneDocument({...document,source}), true);
  assert.equal(campusPublicResearchStatus({...document,source},null),'Public sources were skipped.');
  assert.match(campusPublicResearchStatus({...document,source:{...source,map_evidence:{...source.map_evidence,public_research:'no_results'}}},null),/No matching details/);
  assert.equal(nativeSceneDocument({...document,source:{...source,map_evidence:{...source.map_evidence,buildings_without_levels:-1}}}), false);
});
