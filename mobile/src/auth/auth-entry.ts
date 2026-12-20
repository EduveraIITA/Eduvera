import { authDestination } from '../../../packages/contracts/src/auth-entry';
import { isInternalHref } from '../lib/api-policy';
import { canonicalNativeHref } from '../lib/navigation';
import type { SessionState } from './session-types';
import { safeAccountReturnTarget } from './account-return';
import { visitJoinReturnTarget } from './visit-join-policy';

const campusChooser = '/more/account/campuses';

export function campusSelectionHref(next?: string): string {
  const target = campusSelectionReturn(next);
  const params = new URLSearchParams({ choose: '1' });
  if (target !== '/today') params.set('from', target);
  return `${campusChooser}?${params}`;
}

/** Keep only ordinary campus routes. Their owners recheck exact access after selection. */
export function campusSelectionReturn(value: unknown, schoolId?: string): string {
  const target = safeAccountReturnTarget(value);
  if (!target || target.includes('#') || !/^\/(?:today|work|areas|more)(?:[/?]|$)/.test(target)
    || target.startsWith(campusChooser)) return '/today';
  const params = new URL(target, 'https://thatcampus.invalid').searchParams;
  const schools = [...params.getAll('school'), ...params.getAll('school_id')];
  return schoolId && schools.some(id => id !== schoolId) ? '/today' : target;
}

export function nativeAuthDestination(session: SessionState, next?: string): string {
  const visitReturn = visitJoinReturnTarget(next);
  const requireVerifiedEmail = !!session.companyOperator || !!visitReturn;
  const destination = canonicalNativeHref(authDestination({ ...session, executionEnvironment: { mode: session.environment.mode, institutionId: session.environment.institution_id } }, { requireVerifiedEmail }));
  if (session.status !== 'authenticated') return destination;
  // A neutral verified visitor account must finish its exact volatile invitation
  // before any optional founder/workspace setup. No token travels through next.
  if (visitReturn && session.user?.email_verified !== false && session.environment.mode === 'live') return visitReturn;
  if (requireVerifiedEmail && session.user?.email_verified === false) {
    const from = safeAccountReturnTarget(next);
    // A verification email may require sign-in first. Keep its exact canonical
    // security continuation; the owning endpoint binds the token to this actor.
    if (from && !from.includes('#') && from.split('?')[0] === '/more/account/security') return from;
    return from && !from.split('?')[0]?.endsWith('/account/security') ? `${destination}?from=${encodeURIComponent(from)}` : destination;
  }
  if (destination === '/today' && session.environment.mode === 'live' && !session.environment.institution_id
    && !session.user?.active_school_id && session.memberships.length > 0) return campusSelectionHref(next);
  const accountReturn = safeAccountReturnTarget(next);
  if (accountReturn && !accountReturn.includes('#')) {
    if (destination.startsWith('/onboarding') && !/^\/more\/account(?:[/?]|$)/.test(accountReturn)) return destination;
    return accountReturn;
  }
  if (!next || !isInternalHref(next) || !/^\/(?:join|onboarding)(?:\/|\?|$)/.test(next) || next.includes('#')) return destination;
  return canonicalNativeHref(next);
}
