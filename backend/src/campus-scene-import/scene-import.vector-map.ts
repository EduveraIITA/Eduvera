import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { z } from 'zod';
import { assertLiveExternalEffect } from '../common/simulation-effects.js';
import type { PreparedMapArea } from './scene-import.area.js';
import { mapBuildingLevels, mapFeatureName, type osmToGeoJson } from './scene-import.geometry.js';

export const OPEN_FREE_MAP_SOURCE = 'OpenStreetMap / OpenFreeMap';
const tileRoot = 'https://tiles.openfreemap.org/planet';
const tileTemplate = z.object({ tiles: z.tuple([
  z.string().regex(/^https:\/\/tiles\.openfreemap\.org\/planet\/[0-9_]+_pt\/\{z\}\/\{x\}\/\{y\}\.pbf$/u),
]), maxzoom: z.literal(14) });
const zoom = 14;
const world = 2 ** zoom;
const maxTileBytes = 2 * 1024 * 1024;

const tileIndex = (value: number) => Math.min(world - 1, Math.max(0, Math.floor(value * world)));
const column = (longitude: number) => tileIndex((longitude + 180) / 360);
const row = (latitude: number) => tileIndex((1 - Math.asinh(Math.tan(latitude * Math.PI / 180)) / Math.PI) / 2);

async function readMapResource(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, redirect: 'error', headers: { 'User-Agent': 'ThatCampus-CampusImporter/1.0 (+https://thatcampus.com)' } });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error('Map tiles are unavailable.');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Buffer.concat(chunks, size);
    size += chunk.value.length;
    if (size > maxTileBytes) {
      await reader.cancel();
      throw new Error('Map resource exceeds the import limit.');
    }
    chunks.push(chunk.value);
  }
}

/** Project physical ground types from the tile layer without inferring land use. */
function mapTileTags(layer: string, properties: Record<string, unknown>): Record<string, unknown> | undefined {
  const category = properties.class;
  if (layer === 'building') return {building:'yes', height:properties.render_height};
  if (layer === 'transportation') return {highway:category === 'minor' ? 'residential' : category};
  if (layer === 'water') return {natural:'water'};
  if (layer === 'landcover' && category === 'grass') return {landuse:'grass'};
  if (layer === 'landcover' && category === 'wood') return {natural:'wood'};
  if (layer === 'landuse' && ['pitch', 'playground'].includes(String(category))) return {leisure:category};
  if (layer === 'landuse' && category === 'parking') return {amenity:'parking'};
  if (layer === 'poi' && properties.subclass === 'gate') return {barrier:'gate'};
  return undefined;
}

type MapCollection = ReturnType<typeof osmToGeoJson>;
type MapFeature = MapCollection['features'][number];

/** OpenFreeMap uses Planetiler's OSM ID × 10 + type. A zero suffix has no OSM type. */
function tileEntityId(id: number | undefined) {
  if (id === undefined || !Number.isSafeInteger(id) || id < 10) return undefined;
  const kind = ({1:'node', 2:'way', 3:'relation'} as const)[id % 10 as 1 | 2 | 3];
  return kind ? `${kind}/${Math.floor(id / 10)}` : undefined;
}

/** Only enrich the exact OSM entity; an approximate tile height never supplies a floor count. */
export function enrichOpenFreeMapBuildings(vector: MapCollection, osm: MapCollection): MapCollection {
  const raw = new Map(osm.features.filter(feature => feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon')
    .filter(feature => feature.properties?.building && feature.properties.building !== 'no')
    .map(feature => [feature.id,feature.properties!]));
  return { ...vector, features: vector.features.map(feature => {
    const id = typeof feature.id === 'string' && feature.id.startsWith('building/') ? feature.id.slice('building/'.length) : undefined;
    const tags = id ? raw.get(id) : undefined;
    if (!tags) return feature;
    const name = mapFeatureName(tags);
    const levels = mapBuildingLevels(tags['building:levels']);
    return { ...feature, properties: { ...feature.properties, ...(name ? {name} : {}),
      ...(levels ? {'building:levels':levels} : {}) } };
  }) };
}

function uniqueEntityNames(labels: MapFeature[]) {
  const names = new Map<string, Set<string>>();
  for (const label of labels) {
    const name = label.properties && mapFeatureName(label.properties);
    if (!name || typeof label.id !== 'string') continue;
    const group = names.get(label.id) ?? new Set<string>();
    group.add(name);
    names.set(label.id, group);
  }
  return names;
}

/** Preserve one editable source group for typed polygon features split by tiles. */
export function nameAndGroupTileFeatures(features: MapFeature[], labels: MapFeature[]) {
  const names = uniqueEntityNames(labels);
  const groups = new Map<string, MapFeature>();
  const output: MapFeature[] = [];
  for (const feature of features) {
    const id = typeof feature.id === 'string' ? feature.id : '';
    const evidence = id ? names.get(id.slice(id.indexOf('/')+1)) : undefined;
    const properties = feature.properties ?? {};
    const name = !mapFeatureName(properties) && evidence?.size === 1 ? evidence.values().next().value : undefined;
    const named = name ? {...feature,properties:{...properties,name}} : feature;
    if (id && named.geometry?.type === 'Polygon' && Array.isArray(named.geometry.coordinates)) {
      const key = JSON.stringify([id,named.properties]);
      const existing = groups.get(key);
      if (Array.isArray(existing?.geometry?.coordinates)) {
        existing.geometry.coordinates.push(named.geometry.coordinates);
        continue;
      }
      const group = { ...named, geometry:{type:'MultiPolygon',coordinates:[named.geometry.coordinates]} };
      groups.set(key,group);
      output.push(group);
    } else output.push(named);
  }
  return output.map(feature => {
    const geometry = feature.geometry;
    return geometry?.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) && geometry.coordinates.length === 1
      ? {...feature,geometry:{type:'Polygon',coordinates:geometry.coordinates[0]}} : feature;
  });
}

/** Convert bounded OpenMapTiles source layers to the existing, boundary-filtered importer. */
export async function openFreeMapFeatures(area: PreparedMapArea): Promise<ReturnType<typeof osmToGeoJson>> {
  assertLiveExternalEffect('Campus map import');
  const { west, east, south, north } = area.bounds;
  const minX = column(west), maxX = column(east), minY = row(north), maxY = row(south);
  if ((maxX - minX + 1) * (maxY - minY + 1) > 16) throw new Error('Too many tiles for a campus import.');
  const signal = AbortSignal.timeout(10_000);
  const { tiles: [template] } = tileTemplate.parse(JSON.parse((await readMapResource(tileRoot, signal)).toString('utf8')));
  const coordinates = Array.from({ length: maxX - minX + 1 }, (_, i) => minX + i)
    .flatMap(x => Array.from({ length: maxY - minY + 1 }, (_, i) => ({ x, y: minY + i })));
  const features = await Promise.all(coordinates.map(async ({ x, y }) => {
    const url = template.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
    const tile = new VectorTile(new PbfReader(await readMapResource(url, signal)));
    const found: MapFeature[] = [];
    const labels: MapFeature[] = [];
    const layers = { building:3, transportation:2, water:3, landcover:3, landuse:3, poi:1 } as const;
    for (const [layerName, geometryType] of Object.entries(layers)) {
      const layer = tile.layers[layerName];
      if (!layer) continue;
      for (let i = 0; i < layer.length; i++) {
        const entry = layer.feature(i);
        if (entry.type !== geometryType) continue;
        const tags = mapTileTags(layerName,entry.properties);
        if (!tags && layerName !== 'poi') continue;
        const [left, top, right, bottom] = entry.bbox();
        if (left === undefined || top === undefined || right === undefined || bottom === undefined) continue;
        const longitude = (offset: number) => (x + offset / entry.extent) / world * 360 - 180;
        const latitude = (offset: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + offset / entry.extent) / world))) * 180 / Math.PI;
        if (longitude(right) < west || longitude(left) > east || latitude(top) < south || latitude(bottom) > north) continue;
        const feature = entry.toGeoJSON(x, y, zoom);
        const entityId = tileEntityId(entry.id);
        const name = mapFeatureName(entry.properties);
        if (layerName === 'poi' && entityId && name) labels.push({type:'Feature', id:entityId,
          geometry:feature.geometry, properties:{name}});
        if (!tags) continue;
        const properties = { ...(name ? {name} : {}), ...tags };
        const geometries = feature.geometry.type === 'MultiLineString'
          ? feature.geometry.coordinates.map(line => ({ type: 'LineString', coordinates: line }))
          : feature.geometry.type === 'MultiPolygon'
            ? feature.geometry.coordinates.map(polygon => ({ type: 'Polygon', coordinates: polygon }))
            : [feature.geometry];
        for (const geometry of geometries) found.push({ type:'Feature', ...(entityId ? {id:`${layerName}/${entityId}`} : {}), geometry, properties });
      }
    }
    return {
      features: area.filter({type:'FeatureCollection',features:found}).features,
      labels: area.filter({type:'FeatureCollection',features:labels}).features,
    };
  }));
  const unique = new Map(features.flatMap(tile => tile.features)
    .map(feature => [JSON.stringify([feature.id,feature.geometry,feature.properties]),feature]));
  return {type:'FeatureCollection',features:nameAndGroupTileFeatures([...unique.values()],features.flatMap(tile=>tile.labels))};
}
