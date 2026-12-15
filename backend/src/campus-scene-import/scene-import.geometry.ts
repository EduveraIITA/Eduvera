import clipping, { type Polygon } from 'polygon-clipping';
import { BadRequestException } from '@nestjs/common';
import { polygonIsSimple, sceneDocumentSchema, type SceneDocument, type SceneElement, type ScenePoint } from '../campus-scenes/campus-scenes.contracts.js';

interface Feature { type?: string; id?: string | number; properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } }
interface Coordinate { lon: number; lat: number }
interface ImportedFeature { properties: Record<string, unknown>; points: Coordinate[]; shape: 'polygon' | 'polyline' | 'point'; sourceFeatureId: string }
const MAX_IMPORT_POINTS = 20_000;
function record(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function pair(value: unknown): Coordinate | null {
  if (!Array.isArray(value) || value.length < 2 || !Number.isFinite(value[0]) || !Number.isFinite(value[1])) return null;
  const [lon, lat] = value as number[];
  return Math.abs(lon!) <= 180 && Math.abs(lat!) <= 85 ? { lon: lon!, lat: lat! } : null;
}
function coordinates(value: unknown): Coordinate[] | null {
  if (!Array.isArray(value)) return null;
  const points = value.map(pair);
  // Dropping a malformed vertex changes the source footprint; omit the entire feature instead.
  return points.every((point): point is Coordinate => point !== null) ? points : null;
}
function positive(value: unknown, maximum: number): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim().replace(/\s*m$/u, '')) : NaN;
  return Number.isFinite(parsed) && parsed > 0 && parsed <= maximum ? parsed : undefined;
}
function tagText(value: unknown): string { return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''; }
function tagEnabled(value: unknown): boolean { return !['no', 'false', '0', ''].includes(tagText(value).toLowerCase()); }
/** Preserve the map's local name, falling back to its explicit English label. */
export function mapFeatureName(properties: Record<string, unknown>) {
  for (const value of [properties.name, properties['name:en'], properties.name_en]) {
    if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 160);
  }
  return undefined;
}

/** OSM building:levels counts above-ground non-roof storeys. Render height and POI level do not. */
export function mapBuildingLevels(value: unknown) {
  const levels = typeof value === 'number' ? value
    : typeof value === 'string' && /^\d+$/u.test(value.trim()) ? Number(value) : NaN;
  return Number.isInteger(levels) && levels >= 1 && levels <= 100 ? levels : undefined;
}

function tidy(points: ScenePoint[], polygon: boolean): ScenePoint[] {
  const result = points.filter((point, index) => !index || point.x !== points[index - 1]!.x || point.y !== points[index - 1]!.y);
  if (polygon && result.length > 1 && result[0]!.x === result.at(-1)!.x && result[0]!.y === result.at(-1)!.y) result.pop();
  return result;
}
function pointKind(properties: Record<string, unknown>): 'tree' | 'gate' | 'bench' | 'lamp' | null {
  if (properties.natural === 'tree' || properties.kind === 'tree') return 'tree';
  if (properties.barrier === 'gate' || properties.kind === 'gate' || properties.asset_key === 'gate') return 'gate';
  if (properties.amenity === 'bench' || properties.asset_key === 'bench') return 'bench';
  if (properties.highway === 'street_lamp' || properties.asset_key === 'lamp') return 'lamp';
  return null;
}
function lineKind(properties: Record<string, unknown>): 'road' | 'path' | null {
  if (properties.kind === 'road') return 'road';
  if (properties.kind === 'path') return 'path';
  const highway = tagText(properties.highway);
  if (['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'living_street', 'service', 'unclassified', 'road'].includes(highway)) return 'road';
  return ['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'track', 'bridleway'].includes(highway) ? 'path' : null;
}

/** Split at a vertical line through each hole. Each resulting solid part stays editable. */
function courtyardWings(rings: Coordinate[][]): Coordinate[][] | null {
  const polygon: Polygon = rings.map(ring => ring.map(({ lon, lat }) => [lon, lat]));
  const bounds = polygon[0]!;
  const west = Math.min(...bounds.map(p => p[0])), east = Math.max(...bounds.map(p => p[0]));
  const south = Math.min(...bounds.map(p => p[1])), north = Math.max(...bounds.map(p => p[1]));
  const cuts = [west, ...rings.slice(1).map(ring => {
    const xs = ring.map(p => p.lon);
    return (Math.min(...xs) + Math.max(...xs)) / 2;
  }), east].sort((a,b) => a-b).filter((cut,index,all) => index === 0 || cut !== all[index-1]);
  if (cuts.length > 34) return null;
  try {
    const pieces = cuts.slice(1).flatMap((right,index) => {
      const left = cuts[index]!;
      return clipping.intersection(polygon, [[[left,south],[right,south],[right,north],[left,north],[left,south]]]);
    });
    if (!pieces.length || pieces.length > 100 || pieces.some(piece => piece.length !== 1 || piece[0]!.length > 501)) return null;
    return pieces.map(piece => piece[0]!.map(([lon,lat]) => ({lon,lat})));
  } catch { return null; }
}

/** Source-backed outlines only. Courtyards use grouped solid wings so the openings stay clear. */
export function sceneFromGeoJson(input: unknown, name: string, source: SceneDocument['source'], areaBounds?: { west: number; east: number; south: number; north: number }): SceneDocument {
  if (!source.attribution?.trim()) throw new BadRequestException('Include the map data attribution before importing it.');
  if (!record(input) || input.type !== 'FeatureCollection' || !Array.isArray(input.features) || input.features.length > 5000)
    throw new BadRequestException('Upload a GeoJSON FeatureCollection with no more than 5,000 features.');
  const extracted: ImportedFeature[] = [];
  let omitted = 0, courtyardParts = 0, preservedCourtyards = 0, pointCount = 0;
  for (const [featureIndex, raw] of input.features.entries()) {
    if (!record(raw)) { omitted++; continue; }
    const feature = raw as Feature, geometry = feature.geometry;
    if (feature.type !== 'Feature' || !geometry || !Array.isArray(geometry.coordinates)) { omitted++; continue; }
    const properties = record(feature.properties) ? feature.properties : {};
    const shape = geometry.type === 'Point' ? 'point' : geometry.type === 'LineString' ? 'polyline' : 'polygon';
    if (shape === 'point' && !pointKind(properties) || shape === 'polyline' && !lineKind(properties)) { omitted++; continue; }
    const polygons = geometry.type === 'MultiPolygon' ? geometry.coordinates : geometry.type === 'Polygon' ? [geometry.coordinates] : null;
    const sets: unknown[] = [];
    if (polygons) for (const polygon of polygons) {
      if (!Array.isArray(polygon) || !polygon.length) { omitted++; continue; }
      if (polygon.length === 1) { sets.push(polygon[0]); continue; }
      const rings = polygon.map(coordinates);
      const valid = rings.every(ring => ring && ring.length >= 4 && ring.length <= 501
        && ring[0]!.lon === ring.at(-1)!.lon && ring[0]!.lat === ring.at(-1)!.lat);
      const parts = valid ? courtyardWings(rings as Coordinate[][]) : null;
      if (!parts) { omitted++; courtyardParts++; continue; }
      preservedCourtyards++;
      sets.push(...parts.map(part => part.map(point => [point.lon, point.lat])));
    }
    else if (geometry.type === 'Point') sets.push([geometry.coordinates]);
    else if (geometry.type === 'LineString') sets.push(geometry.coordinates);
    else { omitted++; continue; }
    for (const set of sets) {
      const points = coordinates(set);
      if (!points || points.length < (shape === 'polygon' ? 4 : shape === 'polyline' ? 2 : 1) || points.length > (shape === 'polygon' ? 501 : 500)) { omitted++; continue; }
      if (shape === 'polygon' && (points[0]!.lon !== points.at(-1)!.lon || points[0]!.lat !== points.at(-1)!.lat)) { omitted++; continue; }
      pointCount += points.length;
      if (pointCount > MAX_IMPORT_POINTS) throw new BadRequestException('Simplify this map to no more than 20,000 source points before importing.');
      // The local feature ordinal groups only this import's polygon parts.
      // External IDs/names may repeat; they cannot establish campus identity.
      extracted.push({ properties, points, shape, sourceFeatureId: `geojson-feature-${featureIndex + 1}` });
    }
  }
  if (!extracted.length && !areaBounds) throw new BadRequestException(courtyardParts ? 'These polygons contain courtyard holes. Draw their separate building wings in the editor; the holes have not been filled.' : 'No supported, valid building outlines, paths or landscape features were found in this map data.');
  let { west = Infinity, east = -Infinity, south = Infinity, north = -Infinity } = areaBounds ?? {};
  if (!areaBounds) for (const item of extracted) for (const point of item.points) {
    west = Math.min(west, point.lon); east = Math.max(east, point.lon); south = Math.min(south, point.lat); north = Math.max(north, point.lat);
  }
  const scaleX = 111_320 * Math.cos((south + north) / 2 * Math.PI / 180), scaleY = 111_320;
  const width = Math.max(80, (east - west) * scaleX + 40), height = Math.max(80, (north - south) * scaleY + 40);
  if (width > 10_000 || height > 10_000) throw new BadRequestException('Choose a single campus. This map covers more than 10 km.');
  const elements: SceneElement[] = [];
  const namedFeatures = new Set<string>();
  const buildingsWithLevels = new Set<string>();
  const buildingsWithoutLevels = new Set<string>();
  for (const { properties, points: raw, shape, sourceFeatureId } of extracted) {
    if (elements.length >= 1000) { omitted++; continue; }
    const points = tidy(raw.map(p => ({ x: Math.round(((p.lon - west) * scaleX + 20) * 100) / 100, y: Math.round(((north - p.lat) * scaleY + 20) * 100) / 100 })), shape === 'polygon');
    if (shape === 'polygon' && !polygonIsSimple(points) || shape === 'polyline' && points.length < 2) { omitted++; continue; }
    const building = shape === 'polygon' && (tagEnabled(properties.building) || tagEnabled(properties['building:part']) || properties.kind === 'building' || properties.type === 'building');
    const pointAsset = shape === 'point' ? pointKind(properties) : null, line = shape === 'polyline' ? lineKind(properties) : null;
    const water = properties.natural === 'water' || properties.leisure === 'swimming_pool';
    const sports = properties.leisure === 'pitch' && ['soccer', 'football'].includes(tagText(properties.sport)), parking = properties.amenity === 'parking';
    const wooded = properties.natural === 'wood';
    const recreation = ['pitch', 'playground'].includes(tagText(properties.leisure));
    const grass = wooded || recreation || ['grass', 'meadow', 'recreation_ground'].includes(tagText(properties.landuse)) || ['park', 'garden'].includes(tagText(properties.leisure)) || properties.natural === 'grassland';
    const kind = building ? 'building' : shape === 'polygon' ? 'surface' : line ?? (pointAsset === 'tree' ? 'tree' : 'fixture');
    const levels = mapBuildingLevels(properties['building:levels']), buildingHeight = positive(properties.height, 1000);
    const pointLabel = pointAsset === 'tree' ? 'Tree' : pointAsset === 'gate' ? 'Gate' : pointAsset === 'bench' ? 'Bench' : 'Lamp';
    const fallback = building ? 'Building' : shape === 'point' ? pointLabel : line === 'road' ? 'Road' : line === 'path' ? 'Path' : water ? 'Water' : recreation ? 'Sports ground' : parking ? 'Parking' : wooded ? 'Wooded area' : grass ? 'Lawn' : 'Map surface';
    const asset: SceneElement['asset_key'] = building ? 'generic' : pointAsset === 'tree' ? 'tree_broadleaf' : pointAsset ?? (water ? 'water' : sports ? 'sports' : parking ? 'parking' : grass ? 'grass' : line === 'path' ? 'paving' : 'generic');
    const material: SceneElement['material'] = building ? 'concrete' : pointAsset === 'tree' || grass || sports ? 'grass' : pointAsset === 'bench' ? 'wood' : pointAsset ? 'metal' : water ? 'water' : line === 'road' || parking ? 'asphalt' : line === 'path' ? 'paving' : 'neutral';
    const name = mapFeatureName(properties);
    if (name) namedFeatures.add(sourceFeatureId);
    if (building) (levels ? buildingsWithLevels : buildingsWithoutLevels).add(sourceFeatureId);
    elements.push({ id: `map_${elements.length + 1}`, source_feature_id: sourceFeatureId, kind, label: name ?? `${fallback} ${elements.length + 1}`, geometry: { type: shape, points }, space_id: null, floor_id: null, review_state: 'needs_review', asset_key: asset, material,
      ...(building ? { roof: 'flat' as const, ...(levels ? { levels } : {}), ...(buildingHeight ? { height: buildingHeight } : {}) } : {}),
      ...(line ? { width: positive(properties.width, 100) ?? (line === 'road' ? 6 : 2.5) } : pointAsset === 'tree' ? { width: 7, height: 9 } : pointAsset === 'gate' ? { width: 5, height: 3 } : pointAsset === 'bench' ? { width: 2, height: 1 } : pointAsset === 'lamp' ? { width: 1, height: 6 } : {}),
    });
  }
  if (!elements.length && !areaBounds) throw new BadRequestException('The map outlines could not be imported. Draw the missing outlines in the editor.');
  const notes = [elements.length ? 'Imported outlines need review. Heights, vegetation and path widths without source values are visual estimates; this local projection is not a survey or a walking route.' : 'The selected area has no usable mapped outlines. Add an aerial image or draw missing outlines.', 'Interior rooms need separate plans.', preservedCourtyards ? `${preservedCourtyards} courtyard footprint(s) were preserved as editable wings.` : '', courtyardParts ? `${courtyardParts} polygon part(s) with courtyard holes were omitted; draw separate wings to preserve them.` : '', omitted ? `${omitted} unsupported or invalid feature(s) were omitted.` : '', source.notes ?? ''].filter(Boolean).join(' ').slice(0, 1000);
  const mapEvidence = {map_evidence:{
    named_features:namedFeatures.size,
    buildings_with_levels:buildingsWithLevels.size,
    buildings_without_levels:buildingsWithoutLevels.size,
  }};
  const document = { schema_version: 1, name, bounds: { width: Math.ceil(width), height: Math.ceil(height), unit: 'metres' }, source: { ...source, ...mapEvidence, attribution: source.attribution.trim(), notes }, elements };
  const checked = sceneDocumentSchema.safeParse(document);
  if (!checked.success) throw new BadRequestException('This map is too complex to import as one campus. Use a smaller boundary or simplify its outlines.');
  return checked.data;
}

const sameCoordinate = (a: Coordinate, b: Coordinate) => a.lon === b.lon && a.lat === b.lat;

function joinOsmRings(ways: Coordinate[][]): Coordinate[][] | null {
  const remaining = [...ways];
  const rings: Coordinate[][] = [];
  while (remaining.length) {
    const ring = [...remaining.pop()!];
    while (!sameCoordinate(ring[0]!, ring.at(-1)!)) {
      const end = ring.at(-1)!;
      const index = remaining.findIndex(way => sameCoordinate(way[0]!, end) || sameCoordinate(way.at(-1)!, end));
      if (index === -1) return null;
      const way = remaining.splice(index, 1)[0]!;
      ring.push(...(sameCoordinate(way[0]!, end) ? way : [...way].reverse()).slice(1));
      if (ring.length > 501) return null;
    }
    if (ring.length < 4 || !polygonIsSimple(ring.slice(0, -1).map(({lon,lat}) => ({x:lon*111_320,y:lat*111_320})))) return null;
    rings.push(ring);
  }
  return rings;
}

function osmBuildingRelation(raw: Record<string, unknown>, tags: Record<string, unknown>) {
  if (raw.type !== 'relation' || tags.type !== 'multipolygon' || !tagEnabled(tags.building) ||
    !Array.isArray(raw.members) || !raw.members.length || raw.members.length > 130) return null;
  const outer: Coordinate[][] = [], inner: Coordinate[][] = [];
  const memberIds = new Set<number>();
  for (const member of raw.members) {
    if (!record(member) || member.type !== 'way' || typeof member.ref !== 'number' ||
      (member.role !== 'outer' && member.role !== 'inner') ||
      !Array.isArray(member.geometry) || member.geometry.length < 2 || member.geometry.length > 501) return null;
    const points = coordinates(member.geometry.map(p => record(p) ? [p.lon,p.lat] : null));
    if (!points || memberIds.has(member.ref)) return null;
    memberIds.add(member.ref);
    (member.role === 'outer' ? outer : inner).push(points);
  }
  const shells = joinOsmRings(outer), holes = joinOsmRings(inner);
  if (!shells?.length || !holes) return null;
  const asRing = (ring: Coordinate[]) => ring.map(({lon,lat}) => [lon,lat] as [number,number]);
  const polygons: Polygon[] = shells.map(shell => [asRing(shell)]);
  for (const hole of holes.map(asRing)) {
    // A valid hole lies completely in exactly one polygon shell. Intersection
    // must preserve the entire ring so a crossing exterior is never filled in.
    const area = (ring: [number,number][]) => Math.abs(ring.slice(1).reduce((sum, point, index) =>
      sum + (ring[index]![0]-ring[0]![0]) * (point[1]-ring[0]![1]) - (point[0]-ring[0]![0]) * (ring[index]![1]-ring[0]![1]), 0));
    const holeArea = area(hole);
    const matches = polygons.filter(polygon => {
      const overlap = clipping.intersection(polygon, [hole]);
      return overlap.length === 1 && overlap[0]?.length === 1 &&
        Math.abs(area(overlap[0][0]!) - holeArea) <= holeArea * 1e-7;
    });
    if (matches.length !== 1) return null;
    matches[0]!.push(hole);
  }
  return { polygons, memberIds };
}

export function osmToGeoJson(input: unknown) {
  if (!record(input) || !Array.isArray(input.elements) || input.elements.length > 10_000) throw new BadRequestException('The map provider returned an unreadable or oversized response.');
  const features: Feature[] = [];
  const relationWays = new Set<number>();
  for (const raw of input.elements) {
    if (!record(raw) || !record(raw.tags)) continue;
    let relation: ReturnType<typeof osmBuildingRelation>;
    try { relation = osmBuildingRelation(raw, raw.tags); } catch { continue; }
    if (!relation) continue;
    for (const id of relation.memberIds) relationWays.add(id);
    features.push({ type:'Feature', id:`relation/${tagText(raw.id)}`, properties:raw.tags,
      geometry:{type:'MultiPolygon',coordinates:relation.polygons} });
  }
  for (const raw of input.elements) {
    if (!record(raw) || !record(raw.tags)) continue;
    const tags = raw.tags;
    if (raw.type === 'node' && typeof raw.lon === 'number' && typeof raw.lat === 'number') {
      features.push({ type: 'Feature', id: `node/${tagText(raw.id)}`, properties: tags, geometry: { type: 'Point', coordinates: [raw.lon, raw.lat] } });
      continue;
    }
    if (raw.type !== 'way' || !Array.isArray(raw.geometry) || raw.geometry.length > 501 ||
      (typeof raw.id === 'number' && relationWays.has(raw.id) && tagEnabled(tags.building))) continue;
    // Keep malformed vertices so the importer rejects the whole geometry rather than joining across a gap.
    const points = raw.geometry.map(p => record(p) ? [p.lon, p.lat] : [null, null]);
    const polygon = tags.area !== 'no' && (tagEnabled(tags.building) || tagEnabled(tags['building:part']) || tagEnabled(tags.landuse) || ['pitch', 'park', 'garden', 'swimming_pool', 'track'].includes(tagText(tags.leisure)) || ['water', 'grassland'].includes(tagText(tags.natural)) || tags.amenity === 'parking');
    features.push({ type: 'Feature', id: `way/${tagText(raw.id)}`, properties: tags, geometry: { type: polygon ? 'Polygon' : 'LineString', coordinates: polygon ? [points] : points } });
  }
  return { type: 'FeatureCollection', features };
}
