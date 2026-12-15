import { describe, expect, it } from 'vitest';
import { osmToGeoJson, sceneFromGeoJson } from '../src/campus-scene-import/scene-import.geometry.js';
import { prepareMapArea } from '../src/campus-scene-import/scene-import.area.js';
import { boundMapFeatures } from '../src/campus-scene-import/scene-import.bounds.js';
import { enrichOpenFreeMapBuildings, nameAndGroupTileFeatures } from '../src/campus-scene-import/scene-import.vector-map.js';
import type { SceneDocument } from '../src/campus-scenes/campus-scenes.contracts.js';

const source: SceneDocument['source'] = { kind: 'open_map', label: 'Source campus map', attribution: '© OpenStreetMap contributors' };
const ring: [number, number][] = [[77, 28], [77.0005, 28], [77.0005, 28.0004], [77, 28.0004], [77, 28]];
function polygon(coordinates: unknown[] = [ring], properties: Record<string, unknown> = { building: 'yes', name: 'Learning Block' }) { return { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates } }; }
function point(coordinates: unknown = [77.0006, 28.0002], properties: Record<string, unknown> = { natural: 'tree' }) { return { type: 'Feature', properties, geometry: { type: 'Point', coordinates } }; }
function line(coordinates: unknown = [[77, 28], [77.0007, 28.0005]], properties: Record<string, unknown> = { highway: 'footway' }) { return { type: 'Feature', properties, geometry: { type: 'LineString', coordinates } }; }
function collection(features: unknown[]) { return { type: 'FeatureCollection', features }; }

describe('campus source geometry import', () => {
  it('projects longitude/latitude into bounded metre coordinates and preserves provenance and review', () => {
    const scene = sceneFromGeoJson(collection([polygon(), point(), line()]), 'North campus', source);
    expect(scene.bounds.unit).toBe('metres'); expect(scene.source.attribution).toBe(source.attribution);
    expect(scene.source.notes).toMatch(/not a survey/);
    const building = scene.elements[0]!;
    expect(building).toMatchObject({ kind: 'building', label: 'Learning Block', space_id: null, floor_id: null, review_state: 'needs_review' });
    expect(building.geometry.points).toHaveLength(4);
    const [a, b, c] = building.geometry.points;
    expect(a!.x).toBe(20); expect(b!.x - a!.x).toBeCloseTo(111_320 * Math.cos(28.00025 * Math.PI / 180) * .0005, 1);
    expect(a!.y - c!.y).toBeCloseTo(44.528, 1);
    expect(scene.elements.every((element) => element.geometry.points.every((p) => p.x >= 0 && p.y >= 0 && p.x <= scene.bounds.width && p.y <= scene.bounds.height))).toBe(true);
    expect(scene.elements[1]!.kind).toBe('tree'); expect(scene.elements[2]!.kind).toBe('path');
  });

  it('retains source heights and integer levels, treating missing dimensions as estimates', () => {
    const scene = sceneFromGeoJson(collection([polygon([ring], { building: 'school', height: '13.5 m', 'building:levels': '3' }), line(undefined, { highway: 'service', width: '7 m' })]), 'Campus', source);
    expect(scene.elements[0]).toMatchObject({ height: 13.5, levels: 3 });
    expect(scene.elements[1]).toMatchObject({ kind: 'road', width: 7 });
    const noHeight = sceneFromGeoJson(collection([polygon()]), 'Campus', source).elements[0]!;
    expect(noHeight.height).toBeUndefined(); expect(noHeight.levels).toBeUndefined();
  });

  it('preserves a courtyard as editable wings with one source identity and an open centre', () => {
    const courtyard = [[77.0001, 28.0001], [77.0002, 28.0001], [77.0002, 28.0002], [77.0001, 28.0002], [77.0001, 28.0001]];
    const scene = sceneFromGeoJson(collection([polygon([ring, courtyard]), point()]), 'Campus', source);
    const wings = scene.elements.filter(element => element.kind === 'building');
    expect(wings).toHaveLength(2);
    expect(wings.every(element => element.source_feature_id === 'geojson-feature-1' && element.review_state === 'needs_review')).toBe(true);
    const area = wings.reduce((total, { geometry: { points } }) => total + Math.abs(points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length]!;
      return sum + point.x * next.y - point.y * next.x;
    }, 0)) / 2, 0);
    const expectedArea = 111_320 ** 2 * Math.cos(28.0002 * Math.PI / 180) * (.0005 * .0004 - .0001 ** 2);
    expect(Math.abs(area - expectedArea) / expectedArea).toBeLessThan(0.001);
    expect(scene.source.notes).toMatch(/courtyard.*preserved as editable wings/);
    expect(scene.source.map_evidence).toEqual({named_features:1,buildings_with_levels:0,buildings_without_levels:1});
  });

  it('imports independent MultiPolygon parts without joining disconnected buildings', () => {
    const second = ring.map(([x, y]) => [x + .001, y]);
    const scene = sceneFromGeoJson(collection([{ type: 'Feature', properties: { building: 'yes' }, geometry: { type: 'MultiPolygon', coordinates: [[ring], [second]] } }]), 'Campus', source);
    expect(scene.elements).toHaveLength(2); expect(scene.elements.every((element) => element.geometry.points.length === 4)).toBe(true);
    expect(scene.elements.map(element => element.source_feature_id)).toEqual(['geojson-feature-1', 'geojson-feature-1']);
    expect(scene.elements[1]!.geometry.points[0]!.x).toBeGreaterThan(scene.elements[0]!.geometry.points[1]!.x);
  });

  it('does not merge independent features because their external IDs or names match', () => {
    const first = { ...polygon(), id: 'shared-external-id' };
    const second = { ...polygon([ring.map(([x, y]) => [x + .001, y])]), id: 'shared-external-id' };
    const scene = sceneFromGeoJson(collection([first, second]), 'Campus', source);
    expect(scene.elements.map(element => element.source_feature_id)).toEqual(['geojson-feature-1', 'geojson-feature-2']);
    expect(scene.elements.every(element => element.space_id === null && element.review_state === 'needs_review')).toBe(true);
  });

  it('counts map labels and explicit levels without interpreting units, display height or a POI level as floors', () => {
    const translated = polygon([ring], {building:'yes',name:'  ','name:en':'Learning centre','building:levels':'3'});
    const noLevels = polygon([ring], {building:'yes',name:'Workshop','building:levels':'3 m',height:15,level:4});
    const scene = sceneFromGeoJson(collection([translated,noLevels,point()]), 'Campus', source);
    expect(scene.elements[0]).toMatchObject({label:'Learning centre',levels:3});
    expect(scene.elements[1]).toMatchObject({label:'Workshop',height:15});
    expect(scene.elements[1]?.levels).toBeUndefined();
    expect(scene.source.map_evidence).toEqual({named_features:2,buildings_with_levels:1,buildings_without_levels:1});
  });

  it('omits an entire malformed or crossing shape instead of removing bad vertices', () => {
    const malformed = [ring[0], ['invalid', 28.0002], ...ring.slice(1)];
    const crossing = [ring[0], ring[2], ring[1], ring[3], ring[0]];
    const unclosed = ring.slice(0, -1);
    const scene = sceneFromGeoJson(collection([polygon([malformed]), polygon([crossing]), polygon([unclosed]), point()]), 'Campus', source);
    expect(scene.elements).toHaveLength(1); expect(scene.source.notes).toMatch(/3 unsupported or invalid/);
  });

  it('does not invent benches for arbitrary points or walking paths for utility lines', () => {
    const scene = sceneFromGeoJson(collection([polygon(), point(undefined, { amenity: 'school', name: 'Campus label' }), line(undefined, { power: 'line' }), point([77.0003, 28.0003], { amenity: 'bench' }), point([77.0004, 28.0003], { highway: 'street_lamp' })]), 'Campus', source);
    expect(scene.elements.map((element) => element.asset_key)).toEqual(['generic', 'bench', 'lamp']);
    expect(scene.source.notes).toMatch(/2 unsupported or invalid/);
  });

  it('honours building=no and keeps unclassified polygons neutral until reviewed', () => {
    const scene = sceneFromGeoJson(collection([polygon([ring], { building: 'no', name: 'Outline' })]), 'Campus', source);
    expect(scene.elements[0]).toMatchObject({ kind: 'surface', asset_key: 'generic', material: 'neutral' });
  });

  it('rejects missing attribution, nongeographic coordinates, oversized areas and unsupported input', () => {
    expect(() => sceneFromGeoJson(collection([polygon()]), 'Campus', { kind: 'manual', label: 'My file' })).toThrow(/attribution/);
    expect(() => sceneFromGeoJson(collection([point([1000, 1000])]), 'Campus', source)).toThrow(/No supported/);
    expect(() => sceneFromGeoJson(collection([line([[77, 28], [78, 28]])]), 'Campus', source)).toThrow(/more than 10 km/);
    expect(() => sceneFromGeoJson({ type: 'Polygon', coordinates: [ring] }, 'Campus', source)).toThrow(/FeatureCollection/);
  });

  it('bounds aggregate point work before constructing a giant projection', () => {
    const points = Array.from({ length: 500 }, (_, index) => [77 + index * .000001, 28]);
    expect(() => sceneFromGeoJson(collection(Array.from({ length: 41 }, () => line(points))), 'Campus', source)).toThrow(/20,000 source points/);
  });
});

describe('OpenStreetMap geometry adapter', () => {
  it('uses source way geometry and node types without inventing coordinates', () => {
    const geojson = osmToGeoJson({ elements: [
      { type: 'way', id: 1, tags: { building: 'school', name: 'School' }, geometry: ring.map(([lon, lat]) => ({ lon, lat })) },
      { type: 'node', id: 2, lon: 77.0007, lat: 28.0004, tags: { natural: 'tree' } },
      { type: 'way', id: 3, tags: { highway: 'service' }, geometry: [{ lon: 77, lat: 28 }, { lon: 77.001, lat: 28 }] },
    ] });
    expect(geojson.features.map((feature) => feature.geometry?.type)).toEqual(['Polygon', 'Point', 'LineString']);
    expect(sceneFromGeoJson(geojson, 'Campus', source).elements.map((element) => element.kind)).toEqual(['building', 'tree', 'road']);
  });

  it('joins split Overpass building relations and suppresses duplicate member footprints', () => {
    const inner = [[77.0001,28.0001],[77.0002,28.0001],[77.0002,28.0002],[77.0001,28.0002],[77.0001,28.0001]];
    const geometry = (coordinates: number[][]) => coordinates.map(([lon,lat]) => ({lon,lat}));
    const relation = {type:'relation',id:42,tags:{type:'multipolygon',building:'yes',name:'Library courtyard'},members:[
      {type:'way',role:'outer',ref:1,geometry:geometry(ring.slice(0,3))},
      {type:'way',role:'outer',ref:2,geometry:geometry(ring.slice(2).reverse())},
      {type:'way',role:'inner',ref:3,geometry:geometry(inner)},
    ]};
    const geojson = osmToGeoJson({elements:[{type:'way',id:3,tags:{building:'yes'},geometry:geometry(inner)},relation]});
    expect(geojson.features.map(feature => feature.id)).toEqual(['relation/42']);
    const scene = sceneFromGeoJson(geojson, 'Campus', source);
    expect(scene.elements).toHaveLength(2);
    expect(scene.elements.every(element => element.label === 'Library courtyard')).toBe(true);
  });

  it('preserves a malformed source vertex for whole-shape rejection', () => {
    const geojson = osmToGeoJson({ elements: [{ type: 'way', id: 1, tags: { highway: 'footway' }, geometry: [{ lon: 77, lat: 28 }, { lat: 28.0001 }, { lon: 77.001, lat: 28 }] }, { type: 'node', id: 2, lon: 77, lat: 28, tags: { natural: 'tree' } }] });
    const scene = sceneFromGeoJson(geojson, 'Campus', source);
    expect(scene.elements).toHaveLength(1); expect(scene.elements[0]!.kind).toBe('tree');
  });

  it('rejects unreadable and oversized provider envelopes', () => {
    expect(() => osmToGeoJson(null)).toThrow(/unreadable/);
    expect(() => osmToGeoJson({ elements: Array.from({ length: 10_001 }, () => ({})) })).toThrow(/oversized/);
  });
});


describe('source-qualified map names and levels', () => {
  const building = (id: string, coordinates = [ring]) => ({...polygon(coordinates,{building:'yes',height:12}),id});
  const label = (id: string, name: string) => ({...point([77.0003,28.0002],{name,level:2}),id});
  it('applies only exact typed POI names, groups polygon pieces and ignores ambiguous labels', () => {
    const wing = ring.map(([x, y]): [number, number] => [x + .001, y]);
    const named = nameAndGroupTileFeatures([
      building('building/way/1'),building('building/way/1',[wing]),
      building('building/way/2'),building('building/way/3'),
    ], [label('way/1','Courtyard library'),label('node/2','Nearby café'),label('way/3','Conflicting'),label('way/3','Conflicting again')]);
    const scene = sceneFromGeoJson(collection(named), 'Campus', source);
    expect(scene.elements.map(element=>element.label)).toEqual(['Courtyard library','Courtyard library','Building 3','Building 4']);
    expect(scene.elements.every(element=>element.levels===undefined)).toBe(true);
    expect(scene.source.map_evidence).toEqual({named_features:1,buildings_with_levels:0,buildings_without_levels:3});
  });

  it('enriches tile footprints from exact raw OSM identity and leaves other building counts unknown', () => {
    const raw = osmToGeoJson({elements:[
      {id:7,type:'way',tags:{building:'yes',name:'Library','building:levels':'4'},geometry:ring.map(([lon,lat])=>({lon,lat}))},
      {id:8,type:'node',tags:{building:'yes',name:'Nearby building','building:levels':'9'},lon:77,lat:28},
    ]});
    const tiles = {type:'FeatureCollection',features:[building('building/way/7'),building('building/way/8')]};
    const scene = sceneFromGeoJson(enrichOpenFreeMapBuildings(tiles,raw), 'Campus', source);
    expect(scene.elements[0]).toMatchObject({label:'Library',levels:4,space_id:null,review_state:'needs_review'});
    expect(scene.elements[1]?.levels).toBeUndefined();
    expect(scene.source.map_evidence).toEqual({named_features:1,buildings_with_levels:1,buildings_without_levels:1});
  });

  it('keeps complete building-relation parts through both map bounds filters', () => {
    const outer = [[77,28],[77.001,28],[77.001,28.001],[77,28.001]];
    const area = prepareMapArea(outer.map(([longitude,latitude])=>({longitude:longitude!,latitude:latitude!})));
    const courtyard = [[77.0001,28.0001],[77.0002,28.0001],[77.0002,28.0002],[77.0001,28.0002],[77.0001,28.0001]];
    const outside = ring.map(([x,y])=>[x+.003,y]);
    const features = {type:'FeatureCollection',features:[{...building('relation/1'),
      geometry:{type:'MultiPolygon',coordinates:[[ring,courtyard],[outside]]}}]};
    for (const filtered of [area.filter(features),boundMapFeatures(features,area.bounds)]) {
      const scene = sceneFromGeoJson(filtered, 'Campus', source, area.bounds);
      expect(scene.elements).toHaveLength(2);
      expect(scene.source.map_evidence?.buildings_without_levels).toBe(1);
    }
  });
});
