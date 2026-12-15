import { scenePlaceCode, scenePlaceKinds, type ScenePlaceKind } from '../../../packages/contracts/src/campus-scenes/scenePlaceProposals';
import type { ReviewedScenePlaceRow } from '../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusSceneAsset, CampusSceneDocument } from '../../../packages/contracts/src/campus-scenes/types';

export type CampusAreaResearch = { name: string; planUrl?: string };
type PublicResearch = 'ready' | 'no_results' | 'unavailable' | 'limited';
export type CampusMapAssistance = {
  status: 'ai' | 'map_only' | 'simulation';
  messages: unknown[];
  research?: { status?: PublicResearch; suggestions: { name: string; detail: string; url: string }[] };
};

export function checkedCampusResearch(name: string, link: string, canSearch: boolean): CampusAreaResearch | undefined {
  const campusName = name.trim();
  if (campusName.length < 3 || campusName.length > 120 || /[<>\p{Cc}\p{Cf}]/u.test(campusName)) return;
  const plan = link.trim();
  if (!plan) return canSearch ? { name: campusName } : undefined;
  if (plan.length > 500 || /[\s\\?#]/u.test(plan)) return;
  try {
    const url = new URL(plan);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) return;
    return { name: campusName, planUrl: plan };
  } catch { return; }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function campusMapAssistance(value: unknown): CampusMapAssistance | null {
  const source = record(value);
  if (!source || (source.status !== 'ai' && source.status !== 'map_only' && source.status !== 'simulation')
    || !Array.isArray(source.messages) || !source.messages.length || source.messages.length > 10) return null;
  const research = record(source.research);
  const suggestions = Array.isArray(research?.suggestions) ? research.suggestions.slice(0, 6).flatMap(raw => {
    const item = record(raw);
    if (typeof item?.name !== 'string' || typeof item.detail !== 'string' || typeof item.url !== 'string'
      || item.name.length > 120 || item.detail.length > 260 || item.url.length > 1024) return [];
    try {
      const url = new URL(item.url);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return [];
      return [{name:item.name,detail:item.detail,url:url.href}];
    } catch { return []; }
  }) : [];
  const status = research?.status;
  const researchStatus = status === 'ready' || status === 'no_results' || status === 'unavailable' || status === 'limited' ? status : undefined;
  return {
    status: source.status, messages: source.messages,
    ...(research ? { research: { suggestions, ...(researchStatus ? { status: researchStatus } : {}) } } : {}),
  };
}

export function campusPublicResearchStatus(document: CampusSceneDocument, assistance: CampusMapAssistance | null): string {
  switch (document.source.map_evidence?.public_research ?? assistance?.research?.status) {
    case 'not_requested': return 'Public sources were skipped.';
    case 'unavailable': return 'The public-source check was unavailable.';
    case 'limited': return 'The public-source check reached its AI limit.';
    case 'no_results': return 'Public sources were checked. No matching details were found.';
    case 'ready':
    case 'completed': return 'Public sources were checked. Any suggestions need review.';
    case 'simulation': return 'This practice layout used fictional data.';
    default: return 'This draft has no public-source check record.';
  }
}

const buildingAsset: Partial<Record<ScenePlaceKind, CampusSceneAsset>> = {
  building: 'generic', library: 'library', laboratory: 'laboratory', office: 'administration',
  auditorium: 'auditorium', hostel: 'residence',
};

export function applyCampusMapHints(document: CampusSceneDocument, hints: unknown) {
  const entries = record(hints);
  const kinds = new Map<string, ScenePlaceKind>();
  if (!entries) return { document, kinds };
  const groups = new Map(document.elements.flatMap(element => element.source_feature_id && Object.hasOwn(entries,element.id)
    ? [[element.source_feature_id,element.id] as const] : []));
  const elements = document.elements.map(element => {
    const hintId = element.source_feature_id ? groups.get(element.source_feature_id) ?? element.id : element.id;
    if (!Object.hasOwn(entries, hintId) || element.space_id || element.floor_id) return element;
    const hint = record(entries[hintId]);
    const label = typeof hint?.label === 'string' ? hint.label.trim() : '';
    const type = hint?.kind;
    const kind = Array.isArray(type) && type.length === 1 ? type[0] : type;
    const options = scenePlaceKinds(element);
    if (!options.length) return element;
    if (label.length < 2 || label.length > 160) return element;
    const placeKind = typeof kind === 'string' && options.includes(kind as ScenePlaceKind) ? kind as ScenePlaceKind : undefined;
    if (placeKind) kinds.set(element.id, placeKind);
    const asset = element.kind === 'building' && placeKind ? buildingAsset[placeKind] ?? element.asset_key
      : element.kind === 'surface' && placeKind === 'sports_area' ? 'sports' : element.asset_key;
    if (label === element.label && asset === element.asset_key) return element;
    return { ...element, label, ...(asset ? { asset_key: asset } : {}), review_state: 'needs_review' as const };
  });
  return { document: { ...document, elements }, kinds };
}

/** Explicit answers become one reviewed-place command. Other shapes remain available in the drawing. */
export function assistedFacilityReview(document: CampusSceneDocument, hints: unknown, existingCodes: readonly string[]) {
  const result = applyCampusMapHints(document, hints);
  const used = new Set(existingCodes.map(code => code.toUpperCase()));
  const rows: ReviewedScenePlaceRow[] = [];
  const groups = new Map<string, ReviewedScenePlaceRow>();
  for (const element of result.document.elements) {
    const kind = result.kinds.get(element.id);
    if (!kind) continue;
    const group = element.source_feature_id ?? element.id;
    const existing = groups.get(group);
    if (existing) { existing.element_ids.push(element.id); continue; }
    const row: ReviewedScenePlaceRow = {
      proposal_id: `facility_${rows.length + 1}`, element_ids: [element.id],
      action: 'create', name: element.label, kind,
      code: scenePlaceCode(element.label, rows.length, used),
    };
    groups.set(group,row);
    rows.push(row);
  }
  return { document: result.document, rows };
}
