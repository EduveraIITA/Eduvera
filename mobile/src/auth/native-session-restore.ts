import { normalizeApiOrigin } from '../lib/api-policy';
import type { NativeSignInServer } from './session-types';

export interface StoredNativeSession { token: string; origin: string; expiresAt: string }
const CAMPUS_ORIGIN = 'https://app2.thatcampus.com';
const SALES_DEMO_ORIGIN = 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app';

/** Only the standard ThatCampus native build offers this explicit selection. */
export function nativeSignInServerOrigin(configuredOrigin: string, target: NativeSignInServer): string | null {
  if (configuredOrigin !== CAMPUS_ORIGIN) return null;
  if (target === 'campus') return CAMPUS_ORIGIN;
  if (target === 'sales-demo') return SALES_DEMO_ORIGIN;
  return null;
}

export function selectedNativeSignInServer(configuredOrigin: string, origin: string): NativeSignInServer | null {
  if (origin === nativeSignInServerOrigin(configuredOrigin, 'campus')) return 'campus';
  if (origin === nativeSignInServerOrigin(configuredOrigin, 'sales-demo')) return 'sales-demo';
  return null;
}

export function trustedNativeOrigin(origin: string, configuredOrigin: string, development: boolean): boolean {
  const configured = normalizeApiOrigin(configuredOrigin, development);
  const normalized = normalizeApiOrigin(origin, development);
  return development || normalized === configured || nativeSignInServerOrigin(configured, 'sales-demo') === normalized;
}

/** Sales account entry is by its provisioned username and password. Public
 * account proofs and invitation links belong to their original campus server. */
export function assertNativeAccountEntryServer(origin: string, path: string): void {
  if (origin !== SALES_DEMO_ORIGIN) return;
  const pathname = decodeURIComponent(path.split(/[?#]/, 1)[0]!);
  if (/^\/api\/v1\/auth\/(?:native\/)?(?:register|google|public-demo-session|demo-profile-switch|password-reset|email-verification|invitations|visit-onboarding)(?:\/|$)/iu.test(pathname)
    || /^\/api\/v1\/invitations\/(?:accept|recipient-proof)(?:\/|$)/iu.test(pathname)) {
    throw new Error('Open your campus sign-in for this account action. Sales demo accounts use their assigned sign-in details.');
  }
}

/** A device credential belongs only to the server that issued it. Production
 * storage can restore only an exact origin trusted by the installed binary. */
export function storedNativeSession(raw: string, configuredOrigin: string, development: boolean, now: number): StoredNativeSession | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const saved = value as Record<string, unknown>;
    if (typeof saved.token !== 'string' || !saved.token || typeof saved.origin !== 'string' || typeof saved.expiresAt !== 'string'
      || !Number.isFinite(Date.parse(saved.expiresAt)) || Date.parse(saved.expiresAt) <= now) return null;
    const origin = normalizeApiOrigin(saved.origin, development);
    if (!trustedNativeOrigin(origin, configuredOrigin, development)) return null;
    return { token: saved.token, origin, expiresAt: saved.expiresAt };
  } catch { return null; }
}
