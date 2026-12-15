import { createHash } from 'node:crypto';
import { assistantNavigationHref } from './assistant-navigation-wire.js';

export interface AssistantNavigationDestination {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly description?: string;
  readonly aliases: readonly string[];
  readonly conversational: boolean;
}

type NavigationScope = { readonly portal?: string; readonly studentId?: string | null };
type DestinationMatch =
  | { kind: 'match'; destination: AssistantNavigationDestination }
  | { kind: 'choices'; destinations: readonly AssistantNavigationDestination[]; exact: boolean }
  | { kind: 'unavailable' };

type Entry = {
  readonly label: string;
  readonly href: string;
  readonly description?: string | null;
  readonly aliases?: readonly string[];
};

type ManifestEntry = Entry & { readonly key: string };
type ManifestRecord = { readonly title: string; readonly href?: string; readonly state?: string };

export interface AssistantNavigationManifest {
  readonly context: { readonly environment: { readonly kind: string } };
  readonly freshness: { readonly state: string };
  readonly areas: readonly (ManifestEntry & { readonly surfaces: readonly ManifestEntry[] })[];
  readonly more: {
    readonly groups?: readonly { readonly items: readonly ManifestEntry[] }[];
    readonly setup: readonly ManifestEntry[];
    readonly other?: readonly ManifestEntry[];
  };
  readonly today: {
    readonly now: readonly ManifestRecord[];
    readonly next: readonly ManifestRecord[];
    readonly completed_automatically?: readonly ManifestRecord[];
  };
  readonly work: { readonly items: readonly ManifestRecord[] };
}

const origin = 'https://thatcampus.invalid';
const publicMenuSelectors = new Set(['participant', 'projection_only', 'scope', 'surface', 'view']);
const shellDestinations: readonly Entry[] = [
  { label: 'Today', href: '/today', aliases: ['home', 'dashboard'] },
  { label: 'Work', href: '/work', aliases: ['my work', 'tasks'] },
  { label: 'Areas', href: '/areas', aliases: ['workspaces'] },
  { label: 'More', href: '/more', aliases: ['more menu'] },
  { label: 'Notifications', href: '/more/notifications' },
];

// These children are presented by the owning screen under the matching
// manifest contribution. Never infer access to an unlisted sibling or editor.
const ownedChildren: Readonly<Record<string, readonly Entry[]>> = {
  '/more/account': [
    { label: 'Personal details', href: '/more/account/details', aliases: ['profile details'] },
    { label: 'Appearance', href: '/more/account/appearance', aliases: ['theme'] },
    { label: 'Assistant preferences', href: '/more/account/assistant', aliases: ['assistant settings', 'assistant memory'] },
    { label: 'Your campuses', href: '/more/account/campuses', aliases: ['my campuses', 'campus memberships'] },
  ],
  '/more/setup/institution': [
    { label: 'Campus & spaces', href: '/more/setup/institution/campus', aliases: ['campus spaces', 'campus topology'] },
    { label: 'Academic structure', href: '/more/setup/institution/academics', aliases: ['academic catalogue', 'academic catalog'] },
    { label: 'Operating rules', href: '/more/setup/institution/operating-rules' },
    { label: 'Promote a class', href: '/more/setup/institution/promotion', aliases: ['class promotion'] },
    { label: 'Administrative history', href: '/more/setup/institution/history' },
    { label: 'Account access', href: '/more/setup/people/access', aliases: ['membership access'] },
  ],
  '/more/setup/capabilities': [
    { label: 'Build your whole campus', href: '/more/setup/whole-campus', aliases: ['whole campus setup'] },
  ],
};

function cleanLabel(value: string, limit: number) {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, limit);
}

function normalizeQuery(value: string) {
  return value.normalize('NFKC').toLowerCase().replace(/[’']/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^the /u, '').replace(/ (?:screen|page|tab|workspace)$/u, '');
}

function menuAlias(key: string) {
  return key.replace(/:.*/u, '').replace(/[-_]/gu, ' ');
}

function readOnlyDestinationHref(value: string, scope: NavigationScope) {
  const href = assistantNavigationHref(value);
  if (!href) return;
  const url = new URL(href, origin);
  const path = url.pathname;
  if (/(?:^|\/)(?:edit|new|create|compose|confirm)(?:\/|$)/u.test(path)) return;
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length || keys.some(key =>
    /^(?:action|compose|prefill|draft|auto|confirm|decision|token|academic_edit|edit|create|new|attention_notification_id)(?:_|$)/iu.test(key))) return;
  if (path.startsWith('/areas/attendance/') && url.searchParams.has('occurrence_id') && !url.searchParams.get('register_id')) return;
  // Keep restricted case details in their owning workspace rather than sending
  // case names and identities through chat discovery.
  if (path.startsWith('/areas/care/') && (path !== '/areas/care/concerns' || keys.length > 0)) return;
  if (scope.portal === 'parent' || scope.portal === 'student') {
    // The portal thread attests the selected Student identity. A Person-only
    // target may describe a different learner and needs an owning mapping.
    if (url.searchParams.has('person_id')) return;
    const learners = ['student_id', 'student', 'learner_id', 'learner'].flatMap(key => url.searchParams.getAll(key));
    if (learners.some(learner => !scope.studentId || learner !== scope.studentId)) return;
    if (url.searchParams.get('scope') === 'dependent' && !learners.length) return;
  }
  // The shell uses this to load the workspace without materializing records.
  // Owners that prepare records on entry also use it for their domain reads.
  if (path === '/areas/calendar') {
    // Plain Calendar composes authorized reads; editor and acknowledgement URLs are separate.
    if (keys.some(key => !['date', 'scope', 'student_id', 'surface', 'view', 'projection_only'].includes(key))) return;
    url.searchParams.delete('projection_only');
  } else url.searchParams.set('projection_only', '1');
  url.searchParams.sort();
  return `${path}${url.search}`;
}

export function assistantNavigationDestinations(manifest: AssistantNavigationManifest, scope: NavigationScope = {}) {
  if (manifest.context.environment.kind !== 'live' || manifest.freshness.state !== 'current') return [];
  const destinations = new Map<string, AssistantNavigationDestination>();
  const add = (entry: Entry, menu = true) => {
    const href = readOnlyDestinationHref(entry.href, scope);
    const label = cleanLabel(entry.label, 120);
    if (!href || !label) return;
    const current = destinations.get(href);
    if (current?.conversational && !menu) return href;
    const aliases = [...new Set([...(current?.aliases ?? []), label,
      ...(entry.aliases ?? []).map(alias => cleanLabel(alias, 120)).filter(Boolean)])];
    if (current) {
      destinations.set(href, { ...current, aliases });
      return href;
    }
    const description = cleanLabel(entry.description ?? '', 200);
    destinations.set(href, {
      id: `nav_${createHash('sha256').update(href).digest('hex').slice(0, 20)}`,
      label, href, ...(description ? { description } : {}), aliases,
      conversational: menu && [...new URL(href,origin).searchParams.keys()].every(key => publicMenuSelectors.has(key)),
    });
    return href;
  };
  for (const shell of shellDestinations) add(shell);
  for (const area of manifest.areas) {
    add({ ...area, aliases: [menuAlias(area.key)] });
    for (const surface of area.surfaces) {
      add({ ...surface, aliases: [menuAlias(surface.key), `${area.label} ${menuAlias(surface.key)}`] });
    }
  }
  const more = [...(manifest.more.groups ?? []).flatMap(group => group.items), ...manifest.more.setup, ...(manifest.more.other ?? [])];
  for (const item of more) {
    const aliases = item.href === '/more/account' ? ['profile', 'account', 'profile settings']
      : item.href === '/more/virtual-campus' ? ['campus map', 'school map'] : [menuAlias(item.key)];
    if (add({ ...item, aliases })) for (const child of ownedChildren[item.href] ?? []) add(child);
  }
  // Exact record locations are supplied by the authenticated manifest. Take
  // only the title and a navigation link, never the detail, owner or status.
  for (const item of [...manifest.today.now, ...manifest.today.next, ...(manifest.today.completed_automatically ?? []),
    ...manifest.work.items.filter(item => !item.state || item.state === 'action_required' || item.state === 'waiting_for_review')]) {
    if (item.href) add({ href: item.href, label: item.title },false);
  }
  return [...destinations.values()];
}

export function findAssistantDestinations(destinations: readonly AssistantNavigationDestination[], query: string): DestinationMatch {
  const term = normalizeQuery(query);
  if (!term) return { kind: 'unavailable' };
  const matchingTitles = destinations.filter(destination => normalizeQuery(destination.label) === term);
  const exact = matchingTitles.length ? matchingTitles
    : destinations.filter(destination => destination.aliases.some(alias => normalizeQuery(alias) === term));
  if (exact.length === 1) return { kind: 'match', destination: exact[0]! };
  if (exact.length > 1) return { kind: 'choices', destinations: exact.slice(0, 5), exact: true };
  const words = term.split(' ').filter(word => word.length > 1);
  if (!words.length) return { kind: 'unavailable' };
  const candidates = destinations.flatMap(destination => {
    const titles = destination.aliases.map(normalizeQuery);
    const titleWords = new Set(titles.flatMap(alias => alias.split(' ')));
    const description = new Set(normalizeQuery(destination.description ?? '').split(' '));
    if (!words.every(word => titleWords.has(word) || description.has(word))) return [];
    const score = words.filter(word => titleWords.has(word)).length;
    return [{ destination, score }];
  }).sort((left, right) => right.score - left.score || left.destination.label.localeCompare(right.destination.label));
  return candidates.length ? { kind: 'choices', destinations: candidates.slice(0, 5).map(item => item.destination), exact: false } : { kind: 'unavailable' };
}
