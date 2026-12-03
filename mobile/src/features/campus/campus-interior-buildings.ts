import type { CampusSceneDocument, CampusSceneElement, CampusSceneSpace } from '../../../../packages/contracts/src/campus-scenes/types';
import { createScenePlaceProposals } from '../../../../packages/contracts/src/campus-scenes/scenePlaceProposals';

const cleanName = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase();

export function campusInteriorBuildings(document: CampusSceneDocument, spaces: readonly Pick<CampusSceneSpace, 'id' | 'status'>[]): CampusSceneElement[] {
  const activePlaces = new Set(spaces.filter(place => place.status !== 'inactive').map(place => place.id));
  return document.elements.filter(element => element.kind === 'building' && element.geometry.type === 'polygon'
    && !!element.space_id && activePlaces.has(element.space_id));
}

export function findCampusInteriorBuilding(
  buildings: readonly CampusSceneElement[], spaces: readonly CampusSceneSpace[], query: string,
): CampusSceneElement | undefined {
  const bounded = campusInteriorName(query);
  if (!bounded) return undefined;
  const name = cleanName(bounded);
  const linked = new Map(spaces.map(space => [space.id, space]));
  const matching = buildings.filter(building => {
    const space = building.space_id ? linked.get(building.space_id) : undefined;
    return !!space && [building.label, space.name, space.code].some(label => cleanName(label) === name);
  });
  return matching.length === 1 ? matching[0] : undefined;
}

export function campusInteriorSetupStage(
  document: CampusSceneDocument,
  spaces: readonly Pick<CampusSceneSpace, 'id' | 'status'>[],
  draftOpen: boolean,
): 'reopen' | 'indoor' | 'assisted' | 'preview' | 'map' {
  if (!draftOpen) return 'reopen';
  if (campusInteriorBuildings(document, spaces).length) return 'indoor';
  const unlinkedOutlines = new Set(document.elements.filter(element => element.kind === 'building'
    && element.geometry.type === 'polygon' && !element.space_id && !element.floor_id).map(element => element.id));
  if (unlinkedOutlines.size && createScenePlaceProposals(document, []).some(group =>
    group.category === 'places' && group.elementIds.some(id => unlinkedOutlines.has(id)))) return 'assisted';
  if (!document.elements.length && document.source.kind === 'manual' && !document.source.image_asset_id) return 'map';
  return 'preview';
}

function campusInteriorName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 120 ||
    Array.from(value).some(character => character.charCodeAt(0) < 32)) return null;
  const query = value.trim();
  return query || null;
}

