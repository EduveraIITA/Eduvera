import { isInternalHref } from './api-policy';

export const NOTIFICATION_CHROME_PATH = '/api/v1/notifications/?limit=1&trail=1';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NotificationTrailTarget {
  id: string;
  href: string;
  title: string;
  count: number;
  attentionEligible: boolean;
}

export interface NotificationChromeResponse {
  unread_count: number;
  unread_trail?: { school_id: string | null; targets: unknown[] };
}

function route(href: string): URL | null {
  if (!isInternalHref(href)) return null;
  const url = new URL(href, 'https://thatcampus.invalid');
  return /^\/(today|work|areas|more)(?:\/|$)/.test(url.pathname) ? url : null;
}

/** Only the account's confirmed, currently selected institution can contribute
 * dots. The bell remains account-wide, including source-free alerts. */
export function notificationTrail(data: NotificationChromeResponse | undefined, schoolId: string | null | undefined): NotificationTrailTarget[] {
  if (!schoolId || data?.unread_trail?.school_id !== schoolId || !Array.isArray(data.unread_trail.targets)) return [];
  return data.unread_trail.targets.flatMap(value => {
    if (!value || typeof value !== 'object') return [];
    const row = value as Record<string, unknown>;
    if (typeof row.id !== 'string' || !uuid.test(row.id) || typeof row.link !== 'string'
      || typeof row.title !== 'string' || typeof row.attention_eligible !== 'boolean'
      || typeof row.count !== 'number' || !Number.isSafeInteger(row.count) || row.count < 1) return [];
    const url = route(row.link);
    if (!url || url.searchParams.has('attention_notification_id')) return [];
    if (typeof row.student_id === 'string' && uuid.test(row.student_id) && !url.searchParams.has('student_id')) url.searchParams.set('student_id', row.student_id);
    return [{ id: row.id, href: `${url.pathname}${url.search}${url.hash}`, title: row.title, count: row.count, attentionEligible: row.attention_eligible }];
  });
}

const pathOf = (url: URL) => url.pathname.replace(/\/$/, '');
function parametersMatch(expected: URL, actual: URL): boolean {
  return [...new Set(expected.searchParams.keys())].filter(key => key !== 'attention_notification_id').every(key => {
    const values = expected.searchParams.getAll(key), actualValues = actual.searchParams.getAll(key);
    return values.length === actualValues.length && values.every((value, index) => value === actualValues[index]);
  });
}

export function targetUnderRoute(target: NotificationTrailTarget, href: string): boolean {
  const ancestor = route(href), destination = route(target.href);
  if (!ancestor || !destination) return false;
  const path = pathOf(ancestor), targetPath = pathOf(destination);
  return (targetPath === path || targetPath.startsWith(`${path}/`)) && parametersMatch(ancestor, destination);
}

export function trailCount(targets: readonly NotificationTrailTarget[], routes: readonly string[]): number {
  return targets.filter(target => routes.some(href => targetUnderRoute(target, href))).reduce((total, target) => total + target.count, 0);
}

/** A screen can surface hidden updates even when its list is filtered or paginated.
 * Exact row matching and acknowledgement still use every stored route parameter. */
export function targetsOnScreen(targets: readonly NotificationTrailTarget[], href: string, directoryRoutes: readonly string[] = []): NotificationTrailTarget[] {
  const opened = route(href);
  if (!opened) return [];
  const screenPath = pathOf(opened);
  if (screenPath === '/more/notifications') return [];
  return targets.filter(target => targetUnderRoute(target, screenPath)
    && !directoryRoutes.some(destination => targetUnderRoute(target, destination)));
}

export function notificationTargetHref(target: NotificationTrailTarget): string {
  const destination = route(target.href);
  if (!destination) return target.href;
  if (target.attentionEligible) destination.searchParams.set('attention_notification_id', target.id);
  return `${destination.pathname}${destination.search}${destination.hash}`;
}

/** Decorate an exact source navigation only. A parent directory, a different
 * learner, or a changed revision must never acknowledge another update. */
export function decorateAttentionNavigation(href: string, targets: readonly NotificationTrailTarget[]): string {
  const opened = route(href);
  if (!opened || opened.searchParams.has('attention_notification_id')) return href;
  const matching = targets.flatMap(target => {
    if (!target.attentionEligible) return [];
    const destination = route(target.href);
    return destination && destination.pathname === opened.pathname && destination.searchParams.size > 0 && parametersMatch(destination, opened)
      ? [{ target, specificity: destination.searchParams.size }] : [];
  });
  const match = matching.sort((a, b) => b.specificity - a.specificity)[0]?.target;
  if (!match) return href;
  opened.searchParams.set('attention_notification_id', match.id);
  return `${opened.pathname}${opened.search}${opened.hash}`;
}
