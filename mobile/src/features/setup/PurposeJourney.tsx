import { iconForDestination } from '../../ui/icon-semantics';
import { useState } from 'react';
import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type { GoalKey, ProgressiveWorkspace } from '../../../../packages/contracts/src/onboarding';
import { useSession } from '../../auth/SessionProvider';
import { apiFetch, captureApiContext } from '../../lib/api';
import { ApiError } from '../../lib/api-client';
import { confirmsStartingPoint, selectedStartingGoals, startingGoalsRequest } from '../../lib/onboarding-policy';
import { institutionProfileSource, institutionProfileStart } from '../../lib/institution-first-setup';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Disclosure } from '../../ui/DomainControls';
import { Button, Notice, Page, Row, Section } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import type { OnboardingProps } from '../OnboardingScreen';

const starterPaths: Array<{ title: string; detail: string; goals: GoalKey[] }> = [
  { title: 'Attendance & timetable', detail: 'Plan classes and keep daily registers.', goals: ['attendance', 'timetable', 'staff'] },
  { title: 'Facilities & gate operations', detail: 'Handle repairs, visits, and equipment.', goals: ['facilities', 'gate', 'resources'] },
  { title: 'Teaching & assessment', detail: 'Set classroom work and track progress.', goals: ['assignments', 'examinations', 'performance'] },
  { title: 'Fees & receipts', detail: 'Create charges, track payments and manage fee accounts.', goals: ['fees'] },
  { title: 'Campus services', detail: 'Coordinate accommodation, dining, and updates.', goals: ['accommodation', 'dining', 'messages'] },
];

export function PurposeJourney({ href, onNavigate, data }: OnboardingProps & { data: ProgressiveWorkspace }) {
  const session = useSession(), cache = useQueryClient(), { colors } = useTheme(), router = useRouter(), params = new URL(href, 'https://thatcampus.invalid').searchParams;
  const [selected, setSelected] = useState(() => selectedStartingGoals(params.get('goals')?.split(',') ?? data.goals.selected, data));
  const [primary, setPrimary] = useState<string>(data.goals.primary ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [unknown, setUnknown] = useState(false);
  const connected = params.get('step') === 'connect' && selected.length > 0, first = selected.includes(primary) ? primary : selected[0] ?? '';
  const live = session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo;
  const savedSelection = selectedStartingGoals(data.goals.selected, data);
  const [starter, setStarter] = useState<string | null>(null);
  const goals = data.catalogue.filter(item => item.selection_kind === 'goal');
  useScreenExitGuard({ blocked: busy, dirty: selected.join(',') !== savedSelection.join(',') });
  const back = connected ? `${href.split('?')[0]}?goals=${encodeURIComponent(selected.join(','))}` : data.workspace ? '/more/setup/capabilities' : undefined;
  function selectGoals(value: string[]) { setSelected(value); router.setParams({ goals: value.join(',') }); }
  function choose(key: string) { if (!busy && !unknown) selectGoals(selected.includes(key) ? selected.filter(item => item !== key) : [...selected, key]); }
  async function start(whole = false) {
    if (!live || busy || unknown) return;
    setBusy(true); setError(''); let sent = false;
    try {
      const context = captureApiContext();
      const request = whole ? { path: institutionProfileSource, method: 'POST', body: { guidance: 'whole_campus' } }
        : startingGoalsRequest(selected, first, data);
      sent = true;
      const accepted = await apiFetch<ProgressiveWorkspace>(request.path, { method: request.method, body: JSON.stringify(request.body) });
      context.assertCurrent();
      if (!confirmsStartingPoint(accepted, data.workspace?.id ?? session.schoolId, whole ? null : first)) {
        setUnknown(true);
        throw new Error('The saved starting point could not be confirmed.');
      }
      // A fresh workspace is loaded under the new session scope. For an
      // existing one, replace the earlier purpose view with its exact receipt.
      if (accepted.workspace?.id === session.schoolId) {
        const key = ['campus', session.scopeKey, institutionProfileSource];
        await cache.cancelQueries({ queryKey: key, exact: true });
        context.assertCurrent();
        cache.setQueryData(key, accepted);
      }
      const target = accepted.first_setup?.offer_onboarding ? institutionProfileStart
        : whole ? '/more/setup/whole-campus' : `/more/setup/capabilities?task=${encodeURIComponent(first)}`;
      await session.refresh(); router.replace(target as never);
    } catch (cause) { if (sent && (!(cause instanceof ApiError) || cause.status >= 500 || [408, 409, 429].includes(cause.status))) setUnknown(true); setError(cause instanceof Error ? cause.message : 'Your starting point could not be confirmed.'); }
    finally { setBusy(false); }
  }
  return <Page title={connected ? 'Your campus starts here' : 'What would you like to run?'} subtitle={connected ? 'Choose your first activity.' : 'Pick a starter path or choose individual activities.'}>
    {back ? <ScreenBack fallbackHref={back} title={connected ? 'Starting points' : 'Campus setup'} disabled={busy} /> : null}
    {live && session.user?.email_verified === false ? <><Notice message="You can set up and use your campus now. Confirm your email to finish securing your account." /><ControlButton title="Open account security" onPress={() => onNavigate('/more/account/security')} /></> : null}
    {error ? <Notice tone="danger" message={error} /> : null}
    {unknown ? <><Notice tone="warning" message="The result is unconfirmed. Check your current workspace before making another setup request; this action has not been repeated." /><ControlButton title="Check current workspace" onPress={() => { void session.refresh(); }} /></> : null}
    {connected ? <><Section title="Start with"><ChoiceMenu label="First activity" value={first} options={selected.map(key => ({ value: key, label: data.catalogue.find(item => item.key === key)?.label ?? key }))} onChange={setPrimary} disabled={busy || unknown} /></Section><Button title={`Start with ${data.catalogue.find(item => item.key === first)?.label.toLowerCase() ?? 'this activity'}`} busy={busy} disabled={!live || unknown} onPress={() => { void start(); }} /></> : <>
      <Section title="Choose a starter path">{starterPaths.map(path => {
        const options = goals.filter(item => path.goals.some(goal => goal === item.key));
        return options.length ? <Row key={path.title} title={path.title} detail={path.detail}
          status={starter === path.title ? 'Selected' : undefined} onPress={() => {
            if (!busy && !unknown) {
              setStarter(path.title);
              const available = new Set(options.map(option => option.key));
              selectGoals(path.goals.filter(goal => available.has(goal)));
            }
          }} /> : null;
      })}</Section>
      <Disclosure title="Choose individual activities">{goals.map(item => <Row key={item.key} icon={iconForDestination(item.destination, item.key)}
        iconDestination={item.destination} title={item.label} detail={item.description} status={selected.includes(item.key) ? 'Selected' : undefined}
        onPress={() => { setStarter(null); choose(item.key); }} />)}</Disclosure>
      <Button title={`Continue${selected.length ? ` · ${selected.length} selected` : ''}`} disabled={!selected.length || busy || unknown} onPress={() => onNavigate(`${href.split('?')[0]}?step=connect&goals=${encodeURIComponent(selected.join(','))}`)} />
      <ControlButton title="Set up the whole campus" disabled={!live || busy || unknown} onPress={() => { void start(true); }} />
      <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 23 }}>One shared campus, with people and records reused across your work.</Text>
      <ControlButton title="Explore a sample campus" disabled={busy || unknown} onPress={() => router.push('/demo' as never)} />
      <ControlButton title="Joining someone else’s campus? Use your invitation" disabled={busy} onPress={() => router.push('/join' as never)} />
    </>}
    <ControlButton title="Sign out" disabled={busy} onPress={() => { void session.logout().catch(() => {}); }} />
  </Page>;
}
