import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { Alert } from '../ui/Alert';
import { useSession } from '../auth/SessionProvider';
import { Button, Empty, Field, ListGroup, Notice, Page, Row, Section } from '../ui/components';
import { usePageReveal } from '../ui/use-page-reveal';
import { SegmentedControl } from '../ui/DomainControls';
import { useTheme, type ThemePreference } from '../ui/theme';
import { AccountAssistantMemory, AccountProFeatures } from './AccountPreferences';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { useCopilotAction, useCopilotActiveAction, useCopilotTakeOver, useCopilotTarget } from '../ui/CopilotProvider';
import { useWorkspaceUi, useWorkspaceUiSurface } from '../ui/WorkspaceUiProvider';
import type { WorkspaceUiReviewAction } from '../lib/workspace-ui-runtime';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../lib/workspace-ui-controls';
import { useOperationContext } from '../lib/use-operation-context';
import { safeAccountReturnTarget, accountReturnTitle } from '../auth/account-return';
import { nativeAuthDestination } from '../auth/auth-entry';
import { AccountSecurityScreen } from '../auth/AccountSecurityScreen';
import { accountProfileHref, accountSection } from '../lib/account-profile';
import { ProfileOverview } from './account/ProfileOverview';
import { PersonalDetails } from './account/PersonalDetails';
import { apiFetch, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';

type Props = { href: string; onNavigate: (href: string) => void };
type CampusSetupHandoff = { actorId: string; schoolId: string; origin: string; expires: number };
type CampusCreationIntent = Readonly<{ id: string; name: string }>;
type PendingCampusReview = { invalidate(): void };
let campusSetupHandoff: CampusSetupHandoff | undefined;
export function AccountScreen(props: Props) {
  if (props.href.split('?')[0]?.endsWith('/security')) return <AccountSecurityScreen href={props.href} />;
  return <AccountPage {...props} />;
}
function AccountPage({ href, onNavigate }: Props) {
  const session = useSession(), section = accountSection(href);
  const { scrollRef, reveal } = usePageReveal();
  const focused = useIsFocused(), { tabSelectionBlocked } = useCampusNavigation(href);
  const accountArrival = useCopilotTarget('open_campus_create', { enabled: section === 'campuses', stage: 'after', reveal });
  useEffect(() => {
    const handoff = campusSetupHandoff;
    if (!handoff || session.status !== 'authenticated') return;
    if (handoff.expires <= Date.now() || handoff.actorId !== session.user?.id || handoff.origin !== getApiOrigin()) {
      campusSetupHandoff = undefined;
      return;
    }
    // Campus selection deliberately retires the old navigation tree. Only
    // the confirmed destination account screen can continue its setup.
    if (section !== 'campuses' || !focused || tabSelectionBlocked || session.schoolId !== handoff.schoolId
      || session.environment.mode !== 'live' || session.environment.unavailable || !session.setupRequired) return;
    campusSetupHandoff = undefined;
    onNavigate('/onboarding/start');
  }, [section, focused, tabSelectionBlocked, session.status, session.user?.id, session.schoolId,
    session.environment.mode, session.environment.unavailable, session.setupRequired, onNavigate]);
  const back = section === 'profile' ? safeAccountReturnTarget(new URL(href, 'https://thatcampus.invalid').searchParams.get('from')) ?? nativeAuthDestination(session) : accountProfileHref('profile', href);
  const title = { profile: 'Profile', details: 'Personal details', appearance: 'Appearance', assistant: 'Assistant preferences', campuses: 'Your campuses' }[section];
  return <Page title={title} scrollRef={section === 'campuses' ? scrollRef : undefined} titleTarget={section === 'campuses' ? accountArrival : undefined}>
    <ScreenBack fallbackHref={back} title={accountReturnTitle(back)} />
    {section === 'profile' ? <><ProfileOverview href={href} onNavigate={onNavigate} /><Button title="Sign out" kind="danger" onPress={() => Alert.alert('Sign out of ThatCampus?', 'Your account will be signed out on this device.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => { void session.logout().catch(() => {}); } }])} /></> : null}
    {section === 'details' ? <PersonalDetails key={session.user?.id} href={href} onNavigate={onNavigate} /> : null}
    {section === 'appearance' ? <AppearancePreferences /> : null}
    {section === 'assistant' ? <><AccountProFeatures /><AccountAssistantMemory /></> : null}
    {section === 'campuses' ? <CampusMemberships key={session.scopeKey} href={href} onNavigate={onNavigate} reveal={reveal} focused={focused} /> : null}
  </Page>;
}
function AppearancePreferences() {
  const { colors, preference, setPreference, persistenceError } = useTheme();
  return <>{persistenceError ? <Notice tone="warning" message={persistenceError} /> : null}<Section title="Choose your appearance"><SegmentedControl label="Appearance" value={preference} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} onChange={value => setPreference(value as ThemePreference)} /><Text style={{ color: colors.muted, fontSize: 15, lineHeight: 23 }}>System follows your device’s Light or Dark appearance. This preference is saved on this device.</Text></Section></>;
}
function CampusMemberships({ href, onNavigate, reveal, focused }: Props & { focused: boolean; reveal: ReturnType<typeof usePageReveal>['reveal'] }) {
  const session = useSession(), { colors } = useTheme();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [adding, setAdding] = useState(false), [name, setName] = useState('');
  const [assistantPrepared, setAssistantPrepared] = useState(false);
  const pendingReview = useRef<PendingCampusReview | null>(null), managedDraftName = useRef<string | undefined>(undefined);
  const creating = useRef(false), takeOverCopilot = useCopilotTakeOver();
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') pendingReview.current?.invalidate(); });
    return () => { pendingReview.current?.invalidate(); subscription.remove(); };
  }, [focused, href]);
  const { takeOver: takeOverWorkspace } = useWorkspaceUi();
  const takeOver = () => { takeOverCopilot(); takeOverWorkspace(); };
  const highlighted = useCopilotActiveAction('prepare_campus_create');
  const attempt = useRef<(CampusCreationIntent & { schoolId?: string }) | null>(null);
  const endpoint = '/api/v1/onboarding/workspaces/';
  const live = session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo;
  const capacity = useApi<{ count: number; limit: number }>(live ? endpoint : null);
  const roomAvailable = live && capacity.isSuccess && !capacity.error && !!capacity.data && capacity.data.count < capacity.data.limit;
  const capture = useOperationContext(JSON.stringify([session.scopeKey, href, adding, name.trim(), roomAvailable]));
  const canPrepare = roomAvailable && !busy && !attempt.current && !pendingReview.current && (!name.trim() || assistantPrepared);
  const reviewReady = roomAvailable && !busy && !attempt.current && adding && assistantPrepared &&
    name === managedDraftName.current && name.length >= 2;
  const createCampusTarget = useCopilotTarget('prepare_campus_create', { enabled: canPrepare && !adding, reveal });
  const campusNameBefore = useCopilotTarget('prepare_campus_create', { enabled: canPrepare && adding, reveal });
  const campusNameAfter = useCopilotTarget('prepare_campus_create', { enabled: adding && !busy, stage: 'after', reveal });
  const campusNameTarget = useCallback<typeof campusNameBefore>(node => {
    campusNameBefore(node);
    campusNameAfter(node);
  }, [campusNameBefore, campusNameAfter]);
  const prepare = (proposed: unknown) => {
    if (!canPrepare || pendingReview.current || proposed !== undefined && (typeof proposed !== 'string' || proposed !== proposed.trim() ||
      proposed.length < 2 || proposed.length > 180 || /[<>\p{Cc}]/u.test(proposed))) return false;
    if (name.trim() && name.trim() !== proposed) return false;
    if (typeof proposed === 'string' && !name.trim()) setName(proposed);
    setAssistantPrepared(true);
    setAdding(true);
    setError('');
    return true;
  };
  useCopilotAction({
    name: 'prepare_campus_create', label: 'Prepare the new campus form',
    sourceKey: JSON.stringify([session.scopeKey, capacity.data?.count, capacity.data?.limit]), available: canPrepare,
    run(args, signal) {
      return !signal.aborted && !Object.keys(args).some(key => key !== 'name') && prepare(args.name);
    },
  });
  useWorkspaceUiSurface({
    feature: 'account.campuses', href, title: 'Your campuses',
    state: !live || capacity.isError ? 'blocked' : capacity.isSuccess && !capacity.isFetching ? 'ready' : 'loading',
    summary: capacity.data ? `${capacity.data.count} of ${capacity.data.limit} campus workspaces created` : undefined,
    controls: adding ? [
      workspaceUiSummary({ id: 'campus-create-form', kind: 'dialog', label: 'New campus form' }),
      workspaceUiInput({ id: 'campus-name', kind: 'text', label: 'Campus name', value: name, enabled: canPrepare && !name.trim(),
        onChange: value => {
          if (name.trim() || !prepare(value)) return false;
          managedDraftName.current = value;
          return true;
        } }),
      ...(reviewReady ? [{ id: 'review-create-campus', kind: 'button' as const, label: 'Review campus creation', enabled: true, stageReview: stageCampusReview }] : []),
    ] : [
      workspaceUiPress({ id: 'start-campus-form', label: 'Create a campus', enabled: canPrepare,
        onPress: () => prepare(undefined),
        verify: observation => observation.controls.some(control => control.id === 'campus-create-form') }),
    ],
  });
  useScreenExitGuard({ blocked: busy, dirty: adding && !!name.trim() && !attempt.current,
    draftSignature: name, title: 'Leave the new campus form?', message: 'Your unsubmitted campus name will be discarded.' });

  const select = async (id: string) => {
    if (busy) return;
    takeOver();
    setBusy(true); setError('');
    try { await session.selectSchool(id); onNavigate('/today'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The campus could not be selected.'); }
    finally { setBusy(false); }
  };
  const enterCreatedCampus = async (schoolId: string) => {
    const handoff = session.user?.id ? { actorId: session.user.id, schoolId, origin: getApiOrigin(), expires: Date.now() + 60_000 } : undefined;
    if (handoff) campusSetupHandoff = handoff;
    try { await session.selectSchool(schoolId); }
    catch (cause) {
      if (handoff && campusSetupHandoff === handoff) campusSetupHandoff = undefined;
      throw cause;
    }
  };
  const create = async (intent: CampusCreationIntent) => {
    if (!live || busy || creating.current || intent.name.length < 2 ||
      attempt.current && (attempt.current.id !== intent.id || attempt.current.name !== intent.name)) return;
    creating.current = true;
    const request = attempt.current ?? { ...intent };
    attempt.current = request;
    setBusy(true); setError('');
    try {
      if (!request.schoolId) {
        const result = await apiFetch<{ school_id: string }>(endpoint, {
          method: 'POST', body: JSON.stringify({ request_id: request.id, name: request.name }),
        });
        request.schoolId = result.school_id;
      }
      await enterCreatedCampus(request.schoolId);
      attempt.current = null;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The campus could not be created.');
      void capacity.refetch();
    } finally { creating.current = false; setBusy(false); }
  };

  function showCampusReview(proposed: CampusCreationIntent, confirm: () => void, dismiss: () => void) {
    if (pendingReview.current) return;
    const retire = () => {
      if (pendingReview.current !== pending) return false;
      pendingReview.current = null;
      return true;
    };
    const pending = { invalidate: () => { if (retire()) dismiss(); } };
    pendingReview.current = pending;
    Alert.alert('Create this campus?', `Create “${proposed.name}” as a private campus workspace and start its setup.`, [
      { text: 'Keep editing', style: 'cancel', onPress: pending.invalidate },
      { text: 'Create campus', onPress: () => { if (retire()) confirm(); } },
    ], { cancelable: true, onDismiss: pending.invalidate });
    return pending.invalidate;
  }

  function stageCampusReview(action: WorkspaceUiReviewAction) {
    const { review, claim, signal } = action;
    if (review.kind !== 'campus_creation') return;
    const expires = Date.parse(review.expiresAt);
    if (!reviewReady || pendingReview.current || signal.aborted || name !== review.name || !Number.isFinite(expires) || expires <= Date.now()) return;
    const proposed = { id: review.actionId, name: review.name };
    const check = capture();
    return () => new Promise<(() => void) | undefined>((resolve, reject) => {
      action.assertCurrent();
      check();
      if (expires <= Date.now()) { reject(new Error('This review expired. Ask the Assistant to prepare a fresh review.')); return; }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const clean = () => {
        clearTimeout(timer);
        if (invalidate) signal.removeEventListener('abort', invalidate);
      };
      const dismiss = () => {
        clean();
        if (signal.aborted) resolve(undefined);
        else void action.dismiss().then(() => resolve(undefined), reject);
      };
      const confirm = async () => {
        clean();
        try {
          action.assertCurrent();
          check();
          if (expires <= Date.now()) throw new Error('This review expired. Ask the Assistant to prepare a fresh review.');
        } catch (cause) {
          managedDraftName.current = undefined;
          setError(cause instanceof Error ? cause.message : 'The campus review is no longer current.');
          reject(cause);
          return;
        }
        let result: unknown;
        try {
          const response = action.send(endpoint, { method: 'POST',
            body: JSON.stringify({ request_id: proposed.id, name: proposed.name, workspace_review: claim }) });
          setBusy(true);
          setError('');
          result = await response;
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : 'Campus creation could not be confirmed. Check the saved Assistant result.');
          reject(cause);
          return;
        } finally {
          setBusy(false);
          managedDraftName.current = undefined;
          void capacity.refetch();
        }
        const id = result && typeof result === 'object' && 'school_id' in result ? result.school_id : undefined;
        if (typeof id !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu.test(id)) {
          const error = new Error('Campus creation could not be confirmed. Check the saved Assistant result.');
          setError(error.message);
          reject(error);
          return;
        }
        setAdding(false); setName(''); setAssistantPrepared(false);
        let handedOff = false;
        resolve(() => {
          if (handedOff) return;
          try { action.assertCurrent(); } catch { return; }
          handedOff = true;
          setBusy(true);
          void enterCreatedCampus(id).catch(cause => setError(cause instanceof Error ? cause.message : 'Open Your campuses to continue setup.'))
            .finally(() => setBusy(false));
        });
      };
      const invalidate = showCampusReview(proposed, () => void confirm(), dismiss);
      if (!invalidate) { reject(new Error('Another campus review is already open.')); return; }
      signal.addEventListener('abort', invalidate, { once: true });
      timer = setTimeout(invalidate, Math.max(0, expires - Date.now()));
    });
  }

  const submit = () => {
    if (pendingReview.current) return;
    takeOver();
    const proposed = attempt.current ?? { id: randomUUID(), name: name.trim() };
    if (!assistantPrepared || attempt.current) { void create(proposed); return; }
    if (!roomAvailable || busy || proposed.name.length < 2) return;
    let check: () => void;
    try { check = capture(); } catch { return; }
    showCampusReview(proposed, () => {
      try { check(); } catch { return; }
      void create(proposed);
    }, () => {});
  };

  return <>
    {error ? <Notice tone="danger" message={error} /> : null}
    <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 23 }}>Your profile is shared across these memberships. Campus responsibilities and official person records are managed by each campus.</Text>
    {session.memberships.length ? <Section title="Memberships"><ListGroup inset>{session.memberships.map((membership, index) =>
      <Row key={membership.id} variant="plain" separator={index > 0} icon="building" title={membership.school_name}
        status={membership.school_id === session.schoolId ? 'Current campus' : undefined}
        onPress={membership.school_id === session.schoolId || busy ? undefined : () => void select(membership.school_id)} />)}</ListGroup></Section>
      : <Empty title="No campus membership yet" message="Accept a campus invitation, or continue setting up your own campus." />}
    {session.setupRequired ? <Button title="Continue campus setup" onPress={() => onNavigate('/onboarding/start')} /> : null}
    {live && capacity.data ? <Section title="Your campus workspaces">
      <Text style={{ color: colors.muted }}>{capacity.data.count} of {capacity.data.limit} created</Text>
      {adding ? <>
        <View ref={campusNameTarget} collapsable={false} style={highlighted ? { borderWidth: 1, borderColor: colors.action, borderRadius: 16, padding: 4 } : undefined}>
          <Field label="Campus name" value={name} onChangeText={value => { takeOver(); pendingReview.current?.invalidate(); managedDraftName.current = undefined; setName(value); }} maxLength={180} editable={!busy && !attempt.current} />
        </View>
        <Button title={attempt.current ? 'Retry campus setup' : 'Create campus'} busy={busy}
          disabled={name.trim().length < 2 || assistantPrepared && !attempt.current && !roomAvailable} onPress={submit} />
        {!attempt.current ? <Button title="Cancel" kind="secondary" disabled={busy} onPress={() => { takeOver(); pendingReview.current?.invalidate(); managedDraftName.current = undefined; setAdding(false); setAssistantPrepared(false); setName(''); }} /> : null}
      </> : capacity.data.count < capacity.data.limit ? <View ref={createCampusTarget} collapsable={false}><Button title="Create a campus" disabled={busy} onPress={() => { takeOver(); setAdding(true); }} /></View> : null}
    </Section> : live && capacity.error ? <Empty title="Campus limit could not be checked" onRetry={() => void capacity.refetch()} /> : null}
  </>;

}
