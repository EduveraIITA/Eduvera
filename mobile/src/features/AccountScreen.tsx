import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { Redirect, useIsFocused } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { Alert } from '../ui/Alert';
import { useSession } from '../auth/SessionProvider';
import { Button, Empty, Field, ListGroup, Notice, Page, Row, Section } from '../ui/components';
import { SegmentedControl } from '../ui/DomainControls';
import { useTheme, type ThemePreference } from '../ui/theme';
import { AccountAssistantMemory, AccountProFeatures } from './AccountPreferences';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { safeAccountReturnTarget, accountReturnTitle } from '../auth/account-return';
import { campusSelectionReturn, nativeAuthDestination } from '../auth/auth-entry';
import { AccountSecurityScreen } from '../auth/AccountSecurityScreen';
import { accountProfileHref, accountSection } from '../lib/account-profile';
import { ProfileOverview } from './account/ProfileOverview';
import { PersonalDetails } from './account/PersonalDetails';
import { apiFetch, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useMoreToolAccess } from './more/MoreToolBoundary';

type Props = { href: string; onNavigate: (href: string) => void };
type CampusSetupHandoff = { actorId: string; schoolId: string; origin: string; expires: number };
type CampusCreationIntent = Readonly<{ id: string; name: string }>;
let campusSetupHandoff: CampusSetupHandoff | undefined;
export function AccountScreen(props: Props) {
  if (props.href.split('?')[0]?.endsWith('/security')) return <AccountSecurityScreen href={props.href} />;
  return <AccountPage {...props} />;
}
function AccountPage({ href, onNavigate }: Props) {
  const session = useSession(), section = accountSection(href);
  const focused = useIsFocused(), { tabSelectionBlocked } = useCampusNavigation(href);
  const query = new URL(href, 'https://thatcampus.invalid').searchParams;
  const selecting = section === 'campuses' && query.get('choose') === '1';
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
  if (selecting && focused && session.status === 'authenticated' && session.schoolId) {
    return <Redirect href={campusSelectionReturn(query.get('from'), session.schoolId) as never} />;
  }
  const back = section === 'profile'  ? safeAccountReturnTarget(new URL(href, 'https://thatcampus.invalid').searchParams.get('from')) ?? (session.schoolId && !session.setupRequired ? '/more' : nativeAuthDestination(session)) : accountProfileHref('profile', href);
  const title = { profile: 'Profile', details: 'Personal details', appearance: 'Appearance', assistant: 'Assistant preferences', campuses: 'Workspaces' }[section];
  return <Page title={selecting ? 'Choose a workspace' : title}>
    {!selecting ? <ScreenBack preferFallback fallbackHref={back} title={accountReturnTitle(back)} /> : null}
    {section === 'profile' ? <><ProfileOverview href={href} onNavigate={onNavigate} /><Button title="Sign out" kind="danger" onPress={() => Alert.alert('Sign out of ThatCampus?', 'Your account will be signed out on this device.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: () => { void session.logout().catch(() => {}); } }])} /></> : null}
    {section === 'details' ? <PersonalDetails key={session.user?.id} href={href} onNavigate={onNavigate} /> : null}
    {section === 'appearance' ? <AppearancePreferences /> : null}
    {section === 'assistant' ? <><AccountProFeatures /><AccountAssistantMemory /></> : null}
    {section === 'campuses' ? <CampusMemberships key={session.scopeKey} onNavigate={onNavigate} selecting={selecting} /> : null}
  </Page>;
}
function AppearancePreferences() {
  const { colors, dark, preference, setPreference, persistenceError } = useTheme();
  return <>{persistenceError ? <Notice tone="warning" message={persistenceError} /> : null}<Section title="Choose your appearance"><SegmentedControl label="Appearance" selectedBackground={dark ? colors.surfaceSoft : undefined} value={preference} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'system', label: 'System' }]} onChange={value => setPreference(value as ThemePreference)} /><Text style={{ color: colors.muted, fontSize: 15, lineHeight: 23 }}>System follows your device’s Light or Dark appearance. This preference is saved on this device.</Text></Section></>;
}
function CampusMemberships({ onNavigate, selecting }: Pick<Props, 'onNavigate'> & { selecting: boolean }) {
  const session = useSession(), { colors } = useTheme();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [adding, setAdding] = useState(false), [name, setName] = useState('');
  const creating = useRef(false);
  const attempt = useRef<(CampusCreationIntent & { schoolId?: string }) | null>(null);
  const endpoint = '/api/v1/onboarding/workspaces/';
  const live = session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo;
  const setup = useMoreToolAccess('institution', !selecting && !session.setupRequired && !session.publicDemo);
  const canOpenCampuses = !setup.environment.unavailable && !setup.query.isError
    && (setup.resolved?.item.href === '/more/setup/institution' || live && session.memberships.length > 1);
  const capacity = useApi<{ count: number; limit: number }>(live && !selecting ? endpoint : null);
  useScreenExitGuard({ blocked: busy, dirty: adding && !!name.trim() && !attempt.current,
    draftSignature: name, title: 'Leave the new workspace form?', message: 'Your unsubmitted workspace name will be discarded.' });

  const select = async (id: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await session.selectSchool(id); if (!selecting) onNavigate('/today'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The workspace could not be selected.'); }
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
      setError(cause instanceof Error ? cause.message : 'The workspace could not be created.');
      void capacity.refetch();
    } finally { creating.current = false; setBusy(false); }
  };

  return <>
    {error ? <Notice tone="danger" message={error} /> : null}
    {session.memberships.length ? <ListGroup inset>{session.memberships.map((membership, index) =>
      <Row key={membership.id} variant="plain" separator={index > 0} icon="building" title={membership.school_name}
        status={membership.school_id === session.schoolId ? 'Current workspace' : undefined}
        onPress={membership.school_id === session.schoolId || busy ? undefined : () => void select(membership.school_id)} />)}</ListGroup>
      : <Empty title="No workspace membership yet" message="Accept an invitation, or continue setting up your institution." />}
    {canOpenCampuses ? <ListGroup inset><Row variant="plain" title="Campuses and branches" detail="Add or manage locations in this workspace" icon="building"
      onPress={busy ? undefined : () => onNavigate('/more/setup/institution/campus')} /></ListGroup> : null}
    {!selecting && session.setupRequired ? <Button title="Continue campus setup" onPress={() => onNavigate('/onboarding/start')} /> : null}
    {live && capacity.data ? <Section title="Another institution">
      <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 23 }}>A new workspace starts with its own people, records and access.</Text>
      <Text style={{ color: colors.muted }}>{capacity.data.count} of {capacity.data.limit} created</Text>
      {adding ? <>
        <Field label="Workspace name" placeholder="e.g. Northfield Campus" value={name} onChangeText={setName} maxLength={180} editable={!busy && !attempt.current} />
        <Button title={attempt.current ? 'Retry workspace setup' : 'Create workspace'} busy={busy}
          disabled={name.trim().length < 2} onPress={() => void create(attempt.current ?? { id: randomUUID(), name: name.trim() })} />
        {!attempt.current ? <Button title="Cancel" kind="secondary" disabled={busy} onPress={() => { setAdding(false); setName(''); }} /> : null}
      </> : capacity.data.count < capacity.data.limit ? <Button title="Create a workspace" disabled={busy} onPress={() => setAdding(true)} /> : null}
    </Section> : live && capacity.error ? <Empty title="Workspace limit could not be checked" onRetry={() => void capacity.refetch()} /> : null}
  </>;

}
