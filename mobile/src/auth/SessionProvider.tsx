import { disableWebPush } from "../lib/web-push-notifications";
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, bindApiSession, blockApiRequests, getApiOrigin, getConfiguredApiOrigin, revokeCurrentNativeSession, setApiCallbacks, setApiOrigin } from '../lib/api';
import { scopeIdentity } from '../lib/api-policy';
import { createSessionLifecycle, readCurrentSession, type SessionOperation } from './session-lifecycle';
import { canRetainSessionPresentation } from './session-presentation';
import { confirmedNativeDemoSwitch, type DemoSwitchWire } from './demo-profile-policy';
import type { AuthUser, Membership, Environment, SessionState, SessionContext, NativeSignInServer } from './session-types';
import { nativeGoogleSignIn } from './google-native-browser';
import type { GoogleLoginOptions } from './google-auth-policy';
import { checkedGoogleNativeExchange } from './google-native-flow';
import { requestVisitOnboarding as visitRequest } from './visit-onboarding-request';
import { assertNativeAccountEntryServer, nativeSignInServerOrigin, selectedNativeSignInServer, storedNativeSession, trustedNativeOrigin, type StoredNativeSession } from './native-session-restore';
import type { VisitPublicAction } from './visit-join-policy';
import { assertSalesDemoEntry, confirmedSalesDemoSelection, confirmedSalesDemoUnlock, type SalesDemoSelection } from './sales-demo-auth';
export type { AuthUser, Membership, Environment } from './session-types';

interface SessionWire { authenticated?: boolean; user: AuthUser; execution_environment: Environment; access_token?: string; expires_at?: string; mfa_required?: boolean; challenge_token?: string; public_demo?: boolean }
interface MeWire { user: AuthUser; memberships: Membership[]; execution_environment: Environment; company_operator?: boolean; institution_setup_required?: boolean; onboarding?: { status: string; resume?: { path: string } } }
const initial: SessionState = { status: 'loading', user: null, memberships: [], environment: { mode: 'live' }, error: null, setupRequired: false };
const Context = createContext<SessionContext | null>(null);
const STORAGE_KEY = 'thatcampus.native-session.v1';
const SERVER_STORAGE_KEY = 'thatcampus.native-sign-in-server.v1';

function confirmedEnvironment(value: Environment | undefined): Environment {
  if (!value || !['live', 'simulation'].includes(value.mode)) throw new Error('The server did not confirm your campus environment.');
  if (value.mode === 'simulation' && (!value.namespace_id || !value.run_id || (!value.unavailable && !value.virtual_clock?.now))) throw new Error('The Simulation environment is incomplete. Return to Live to continue.');
  return value;
}

export function SessionProvider({ children }: React.PropsWithChildren) {
  const client = useQueryClient();
  const [state, setState] = useState<SessionState>(initial);
  const presentation = useRef(state); presentation.current = state;
  const credential = useRef<StoredNativeSession | null>(null);
  const configuredOrigin = getConfiguredApiOrigin();
  const selectingServer = useRef(false);
  const pendingMfa = useRef<{ challenge: string; origin: string } | null>(null);
  const revision = useRef(0);
  const lifecycle = useRef(createSessionLifecycle(getApiOrigin)).current;
  const invalidate = useCallback((clear = true) => { blockApiRequests(); void client.cancelQueries(); if (clear) client.clear(); revision.current++; }, [client]);
  const forget = useCallback(async () => {
    lifecycle.begin();
    invalidate(); credential.current = null; pendingMfa.current = null; bindApiSession(null, null);
    setState({ ...initial, status: 'anonymous' });
    await lifecycle.serialize(() => SecureStore.deleteItemAsync(STORAGE_KEY));
  }, [invalidate, lifecycle]);

  const restore = useCallback(async (operation: SessionOperation = lifecycle.capture(), expectedActor?: string, strict = false, expectedPublicDemo?: boolean) => {
    if (!operation.isCurrent()) return;
    const stored = credential.current;
    if (!stored) { setState({ ...initial, status: 'anonymous' }); return; }
    if (stored.origin !== getApiOrigin() || !trustedNativeOrigin(stored.origin, configuredOrigin, __DEV__)) { await forget(); return; }
    const previous = presentation.current;
    invalidate(!previous.user);
    const started = revision.current;
    setState(previous => ({ ...previous, status: 'loading', error: null }));
    bindApiSession(stored.token, null);
    try {
      const session = await readCurrentSession(operation, () => apiFetch<SessionWire>('/api/v1/auth/native/session/'));
      if (!operation.isCurrent() || started !== revision.current) return;
      const environment = confirmedEnvironment(session.execution_environment);
      const me = await readCurrentSession(operation, () => apiFetch<MeWire>('/api/v1/auth/me/'));
      if (!operation.isCurrent() || started !== revision.current) return;
      if (!me.user?.id || me.user.id !== session.user.id || expectedActor && me.user.id !== expectedActor) throw new Error('Your account context changed. Please sign in again.');
      const world = confirmedEnvironment(me.execution_environment ?? environment);
      if (expectedPublicDemo !== undefined && ((session.public_demo === true) !== expectedPublicDemo || world.mode !== 'live')) throw new Error('The server did not confirm the selected account in Live with its original demo restrictions.');
      bindApiSession(stored.token, world.namespace_id ?? null, world.unavailable === true);
      const next: SessionState = { status: 'authenticated', user: me.user, memberships: me.memberships ?? [], environment: world, error: null,
        setupRequired: me.institution_setup_required === true || me.onboarding?.status === 'workspace_required', companyOperator: me.company_operator === true, publicDemo: session.public_demo === true, onboarding: me.onboarding };
      if (!canRetainSessionPresentation(previous, next)) client.clear();
      setState(next);
    } catch (error) {
      if (!operation.isCurrent() || started !== revision.current) return;
      blockApiRequests();
      setState(previous => ({ ...previous, status: 'error', error: error instanceof Error ? error.message : 'Your session could not be restored.' }));
      if (strict) throw error;
    }
  }, [invalidate, lifecycle, client, forget, configuredOrigin]);

  useEffect(() => {
    setApiCallbacks(() => { void forget(); }, () => { void restore(); });
    let mounted = true;
    const operation = lifecycle.capture();
    void lifecycle.serialize(async () => {
      const raw = await SecureStore.getItemAsync(STORAGE_KEY);
      const selected = nativeSignInServerOrigin(configuredOrigin, 'sales-demo') ? await SecureStore.getItemAsync(SERVER_STORAGE_KEY) : null;
      return { raw, selected };
    }).then(async ({ raw, selected }) => {
      if (!mounted || !operation.isCurrent()) return;
      const selectedOrigin = selected === 'campus' || selected === 'sales-demo' ? nativeSignInServerOrigin(configuredOrigin, selected) : null;
      if (raw) {
        const parsed = storedNativeSession(raw, configuredOrigin, __DEV__, Date.now());
        if (!parsed || selectedOrigin && parsed.origin !== selectedOrigin && (!__DEV__ || selectedNativeSignInServer(configuredOrigin, parsed.origin))) {
          if (selectedOrigin && getApiOrigin() !== selectedOrigin) setApiOrigin(selectedOrigin);
          await forget(); return;
        }
        if (getApiOrigin() !== parsed.origin) setApiOrigin(parsed.origin);
        credential.current = parsed;
      } else if (selectedOrigin && getApiOrigin() !== selectedOrigin) setApiOrigin(selectedOrigin);
      if (mounted) await restore(lifecycle.capture());
    }).catch(error => { if (mounted && operation.isCurrent()) setState({ ...initial, status: 'error', error: String(error) }); });
    return () => { mounted = false; setApiCallbacks(() => {}, () => {}); };
  }, [forget, restore, lifecycle, configuredOrigin]);

  const selectSignInServer = useCallback(async (target: NativeSignInServer) => {
    const nextOrigin = nativeSignInServerOrigin(configuredOrigin, target);
    if (!nextOrigin) throw new Error('This sign-in server is unavailable in this installed app.');
    if (presentation.current.status !== 'anonymous' || presentation.current.user || credential.current || selectingServer.current) {
      throw new Error('Sign out of your current account before choosing a sign-in server.');
    }
    if (nextOrigin === getApiOrigin()) return;
    const operation = lifecycle.begin();
    selectingServer.current = true;
    invalidate(); pendingMfa.current = null; bindApiSession(null, null);
    try {
      await lifecycle.serialize(async () => {
        operation.assertCurrent();
        await SecureStore.deleteItemAsync(STORAGE_KEY);
        operation.assertCurrent();
        await SecureStore.setItemAsync(SERVER_STORAGE_KEY, target, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
        operation.assertCurrent();
        setApiOrigin(nextOrigin);
        setState({ ...initial, status: 'anonymous' });
      });
    } finally { selectingServer.current = false; }
  }, [configuredOrigin, invalidate, lifecycle]);

  const accept = useCallback(async (response: SessionWire, operation: SessionOperation) => {
    operation.assertCurrent();
    if (!response.access_token || !response.expires_at || !response.user?.id) throw new Error('The server did not issue a complete native session.');
    confirmedEnvironment(response.execution_environment);
    const stored = { token: response.access_token, origin: getApiOrigin(), expiresAt: response.expires_at };
    await lifecycle.serialize(async () => {
      operation.assertCurrent();
      await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(stored), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      operation.assertCurrent();
    });
    operation.assertCurrent();
    credential.current = stored;
    await restore(operation, response.user.id, true, response.public_demo === true);
  }, [restore, lifecycle]);
  const beginSignIn = useCallback(async (clearMfa = true) => {
    if (credential.current) throw new Error('Sign out of your current account before starting another sign-in.');
    if (selectingServer.current) throw new Error('Wait for your sign-in server to finish changing.');
    const operation = lifecycle.begin();
    invalidate(); credential.current = null; bindApiSession(null, null);
    if (clearMfa) pendingMfa.current = null;
    await lifecycle.serialize(() => SecureStore.deleteItemAsync(STORAGE_KEY));
    operation.assertCurrent();
    return operation;
  }, [invalidate, lifecycle]);
  const login = useCallback(async (identifier: string, password: string) => {
    const operation = await beginSignIn();
    const response = await apiFetch<SessionWire>('/api/v1/auth/native/login/', { method: 'POST', body: JSON.stringify({ identifier: identifier.trim(), password }) });
    operation.assertCurrent();
    if (response.mfa_required && response.challenge_token) {
      pendingMfa.current = { challenge: response.challenge_token, origin: getApiOrigin() };
      return response.challenge_token;
    }
    await accept(response, operation); return null;
  }, [accept, beginSignIn]);
  const unlockSalesDemo = useCallback(async (pin: string, assertCurrent: () => void) => {
    assertSalesDemoEntry(getApiOrigin(), __DEV__);
    if (presentation.current.status !== 'anonymous' || presentation.current.error || credential.current || selectingServer.current || !/^[0-9]{4}$/.test(pin)) {
      throw new Error('Confirm your sales sign-in and enter a four-digit PIN.');
    }
    assertCurrent();
    const operation = lifecycle.capture();
    const response = await apiFetch('/api/v1/auth/native/sales-demo/unlock/', { method: 'POST', body: JSON.stringify({ pin }) });
    operation.assertCurrent(); assertCurrent();
    return confirmedSalesDemoUnlock(response);
  }, [lifecycle]);
  const enterSalesDemo = useCallback(async (selection: SalesDemoSelection, assertCurrent: () => void) => {
    assertSalesDemoEntry(getApiOrigin(), __DEV__);
    if (presentation.current.status !== 'anonymous' || presentation.current.error) throw new Error('Confirm your sales sign-in before choosing an account.');
    assertCurrent();
    const operation = await beginSignIn();
    operation.assertCurrent(); assertCurrent();
    const response = await apiFetch<SessionWire>('/api/v1/auth/native/sales-demo/login/', { method: 'POST', body: JSON.stringify(selection) });
    operation.assertCurrent(); assertCurrent();
    confirmedSalesDemoSelection(response, selection);
    if (response.execution_environment?.mode !== 'live') throw new Error('The server did not confirm a Live sales account.');
    await accept(response, operation);
  }, [accept, beginSignIn]);
  const googleLogin = useCallback(async (credential?: string,options?: GoogleLoginOptions) => {
    assertNativeAccountEntryServer(getApiOrigin(), '/api/v1/auth/native/google/start/');
    if (credential !== undefined) throw new Error('Start Google sign-in from this device.');
    options?.assertCurrent();
    const operation = await beginSignIn();
    const assertCurrent = () => { operation.assertCurrent(); options?.assertCurrent(); };
    assertCurrent(); const result = await nativeGoogleSignIn(assertCurrent); assertCurrent();
    if (result.kind === 'cancelled') return null;
    const confirmed = checkedGoogleNativeExchange(result.response);
    if (confirmed.kind === 'mfa') {
      pendingMfa.current = { challenge: confirmed.challenge, origin: getApiOrigin() };
      return confirmed.challenge;
    }
    // Once the exact grant is confirmed, ordinary session commit owns the
    // Keychain/restore boundary. Its lifecycle survives the expected loading
    // presentation while still rejecting another sign-in, logout or origin.
    await accept(confirmed.response,operation); return null;
  }, [accept,beginSignIn]);
  const completeMfa = useCallback(async (challenge: string, code: string) => {
    if (pendingMfa.current?.challenge !== challenge || pendingMfa.current.origin !== getApiOrigin()) throw new Error('Start sign-in again on your chosen server.');
    const operation = await beginSignIn(false);
    await accept(await apiFetch<SessionWire>('/api/v1/auth/native/mfa/login/', { method: 'POST', body: JSON.stringify({ challenge_token: challenge, code }) }), operation);
    if (operation.isCurrent()) pendingMfa.current = null;
  }, [accept, beginSignIn]);
  const register = useCallback(async (email: string, password: string) => {
    assertNativeAccountEntryServer(getApiOrigin(), '/api/v1/auth/native/register/');
    const operation = await beginSignIn();
    await accept(await apiFetch<SessionWire>('/api/v1/auth/native/register/', { method: 'POST', body: JSON.stringify({ email: email.trim(), password }) }), operation);
  }, [accept, beginSignIn]);
  const logout = useCallback(async () => {
    await disableWebPush().catch(()=>{});
    const revocation = revokeCurrentNativeSession();
    await forget();
    await revocation;
  }, [forget]);
  const enterPublicDemo = useCallback(async (role: import('./session-types').PublicDemoRole) => {
    assertNativeAccountEntryServer(getApiOrigin(), '/api/v1/auth/native/public-demo-session/');
    const operation = await beginSignIn();
    const response = await apiFetch<SessionWire>('/api/v1/auth/native/public-demo-session/', { method: 'POST', body: JSON.stringify({ role }) });
    operation.assertCurrent();
    if (response.public_demo !== true) throw new Error('The server did not confirm a read-only sample session.');
    await accept(response, operation);
  }, [accept, beginSignIn]);
  const switchDemoProfile = useCallback(async (profile: { role: import('./session-types').PublicDemoRole; username: string }) => {
    assertNativeAccountEntryServer(getApiOrigin(), '/api/v1/auth/native/demo-profile-switch/');
    const current = presentation.current, stored = credential.current;
    if (current.status !== 'authenticated' || !current.user || !stored) throw new Error('Confirm your current account before switching demo profiles.');
    const operation = lifecycle.begin();
    invalidate(); setState(previous => ({ ...previous, status: 'loading', error: null }));
    try {
      const response = await apiFetch<DemoSwitchWire>('/api/v1/auth/native/demo-profile-switch/', { method: 'POST', body: JSON.stringify({ role: profile.role }) });
      operation.assertCurrent();
      confirmedNativeDemoSwitch(response, profile, current.user, current.publicDemo === true, stored.expiresAt);
      if (response.session_retained === true) await restore(operation, current.user.id, true, current.publicDemo === true);
      else await accept(response as SessionWire, operation);
    } catch (cause) {
      // A lost rotation response may have revoked the old token. Never repeat
      // the switch or claim to have restored the previous account automatically.
      if (operation.isCurrent()) { blockApiRequests(); setState(previous => ({ ...previous, status: 'error', error: 'The profile switch could not be confirmed. Verify your session before switching again.' })); }
      throw cause;
    }
  }, [accept, invalidate, lifecycle, restore]);
  const selectSchool = useCallback(async (schoolId: string) => {
    const operation = lifecycle.begin();
    invalidate(); setState(previous => ({ ...previous, status: 'loading' }));
    try { await apiFetch('/api/v1/auth/active-school/', { method: 'POST', body: JSON.stringify({ school_id: schoolId }) }); }
    finally { if (operation.isCurrent()) await restore(operation); }
  }, [invalidate, restore, lifecycle]);
  const selectEnvironment = useCallback(async (selection: { mode: 'live' } | { mode: 'simulation'; run_id: string }) => {
    const operation = lifecycle.begin();
    invalidate(); setState(previous => ({ ...previous, status: 'loading' }));
    try { await apiFetch('/api/v1/auth/execution-environment/', { method: 'POST', body: JSON.stringify(selection) }); }
    finally { if (operation.isCurrent()) await restore(operation); }
  }, [invalidate, restore, lifecycle]);
  const requestVisitOnboarding = useCallback((action: VisitPublicAction, body: unknown, assertCurrent: () => void, onDispatch?: () => void) => {
    try { assertNativeAccountEntryServer(getApiOrigin(), '/api/v1/auth/native/visit-onboarding/'); }
    catch (error) { return Promise.reject(error); }
    if (selectingServer.current || !['anonymous','authenticated'].includes(presentation.current.status)) return Promise.reject(new Error('Confirm your current account before continuing with this visit.'));
    return visitRequest({ apiFetch }, 'native', action, body, lifecycle.capture(), assertCurrent,onDispatch);
  }, [lifecycle]);
  const schoolId = state.user?.active_school_id ?? state.environment.institution_id ?? null;
  const selected = selectedNativeSignInServer(configuredOrigin, getApiOrigin());
  return <Context.Provider value={{ ...state, ready: state.status !== 'loading', schoolId,
    scopeKey: JSON.stringify([getApiOrigin(), scopeIdentity(state.user?.id ?? 'anonymous', schoolId, state.environment)]),
    signInServer: selected ? { selected, select: selectSignInServer } : undefined,
    login, unlockSalesDemo, enterSalesDemo, googleLogin, completeMfa, register, requestVisitOnboarding, enterPublicDemo, switchDemoProfile, logout, refresh: () => restore(), selectSchool, selectEnvironment }}>{children}</Context.Provider>;
}
export function useSession() { const value = useContext(Context); if (!value) throw new Error('SessionProvider is required.'); return value; }
