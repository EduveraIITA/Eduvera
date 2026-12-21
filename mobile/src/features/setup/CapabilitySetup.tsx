import { betaDestinationVisible, betaGoalVisible } from '../../lib/beta-availability';
import { iconForDestination } from '../../ui/icon-semantics';
import { useEffect, useRef } from 'react';
import { useIsFocused } from 'expo-router';
import type { CapabilityReadiness, ProgressiveSetup, ProgressiveWorkspace } from '../../../../packages/contracts/src/onboarding';
import { useSession } from '../../auth/SessionProvider';
import { useApi } from '../../lib/query';
import { capabilityDestination, currentSetup, setupDestination } from '../../lib/onboarding-policy';
import { institutionProfileStart, institutionSettings } from '../../lib/institution-first-setup';
import { ScreenBack, useCampusNavigation } from '../../ui/BackNavigation';
import { ControlButton, InfoDisclosure } from '../../ui/DomainControls';
import { Button, Empty, Loading, Notice, Page, Row, Section } from '../../ui/components';
import type { OnboardingProps } from '../OnboardingScreen';
import { GateStart } from './GateStart';

export function CapabilitySetup({ href, onNavigate, workspace, onRefresh }: OnboardingProps & { workspace: ProgressiveWorkspace; onRefresh: () => void }) {
  const session = useSession(), { complete } = useCampusNavigation(href), school = session.schoolId, focused = useIsFocused();
  const params = new URL(href, 'https://thatcampus.invalid').searchParams, task = params.get('task'), configure = params.get('configure');
  const source = useApi<ProgressiveSetup>(school ? `/api/v1/schools/${school}/get-started/` : null, { staleTime: task === 'gate' ? 0 : undefined });
  const data = !source.isError ? currentSetup(workspace, source.data, school) : null;
  const all = data ? [...data.working_now, ...data.useful_next, ...data.available_anytime].filter(value => betaGoalVisible(value.capability, value.destination)) : [], item = all.find(value => value.capability === task);
  const didRedirect = useRef('');
  const destination = item && ['assignments', 'fees', 'resources', 'facilities', 'accommodation', 'dining'].includes(item.capability) ? capabilityDestination(item) : null;
  const sourceTarget = item?.capability === 'attendance' && item.status !== 'working'
    ? '/areas/timetable/planning?create=attendance' : destination?.startsWith('/areas/') ? destination : null;
  useEffect(() => {
    if (!focused) { didRedirect.current = ''; return; }
    if (sourceTarget && didRedirect.current !== sourceTarget) {
      didRedirect.current = sourceTarget;
      complete(sourceTarget);
    }
  }, [sourceTarget, focused, complete]);
  const refresh = () => { onRefresh(); void source.refetch(); };
  if (!focused) return null;
  if (source.isPending) return <Page title="Campus setup"><Loading /></Page>;
  if (!data) return <Page title="Campus setup"><Empty title="Your current setup could not be confirmed" message={source.error?.message} onRetry={refresh} /></Page>;
  if (task === 'gate' && item && (item.status !== 'working' || configure === 'gate')) return <GateStart key={school} {...{ href, onNavigate, data }} onSaved={value => complete(setupDestination(value.destination))} />;
  if (task && !item) return <Page title="Setup step unavailable"><ScreenBack preferFallback fallbackHref="/more/setup/capabilities" title="Campus setup" /><Empty title="Choose a current starting point" message="Your responsibilities or available starting points may have changed." onRetry={refresh} /></Page>;
  if (item) return <Page title={item.label}><ScreenBack preferFallback fallbackHref="/more/setup/capabilities" title="Campus setup" />{sourceTarget ? <Button title={`Open ${item.label.toLowerCase()}`} onPress={() => complete(sourceTarget)} /> : <><Notice message={item.status === 'working' ? 'Ready to use. Its owner confirms your current access when opened.' : 'Start with the essentials; add detail when it becomes useful.'} />{item.missing.length ? <Section title="What’s needed">{item.missing.filter(value => betaDestinationVisible(value.destination)).map(value => <Row key={value.key} title={value.label} detail={value.reason} attentionHref={setupDestination(value.destination)} onPress={() => onNavigate(setupDestination(value.destination))} />)}</Section> : <Button title={`Open ${item.label.toLowerCase()}`} onPress={() => onNavigate(setupDestination(item.destination))} />}{item.status === 'working' && task === 'gate' ? <ControlButton title="Set up another entry point" onPress={() => onNavigate('/more/setup/capabilities?task=gate&configure=gate')} /> : null}</>}<ControlButton title="Set up later" onPress={() => onNavigate('/today')} /></Page>;
  function group(title: string, values: CapabilityReadiness[]) { values = values.filter(value => betaGoalVisible(value.capability, value.destination)); return values.length ? <Section title={title}>{values.map(value => <Row key={value.capability} icon={iconForDestination(value.destination, value.capability)} iconDestination={value.destination} title={value.label} detail={value.missing[0]?.reason ?? 'Open your current workspace'} onPress={() => { onNavigate(capabilityDestination(value)); }} />)}</Section> : null; }
  return <Page title={data.working_now.length ? 'Your campus setup' : 'Choose your next step'} subtitle="Start with what you need today. Add more when it becomes useful." refreshing={source.isRefetching} onRefresh={refresh}>
    <ScreenBack preferFallback fallbackHref="/more" title="More" />
    <Row title="Set up the whole campus" detail="Build a campus view and connect useful places." icon="campus" attentionHref={'/more/setup/whole-campus'} onPress={() => onNavigate('/more/setup/whole-campus')} />
    {group('Working now', data.working_now)}{group('Useful next', data.useful_next)}
    <InfoDisclosure title="More campus options">{group('Available anytime', data.available_anytime)}<ControlButton title="Change my starting points" onPress={() => onNavigate('/onboarding/start')} /></InfoDisclosure>
    {workspace.first_setup?.offer_onboarding ? <Row title="Continue institution setup" detail="Review the saved workspace preferences." icon="settings" attentionHref={institutionProfileStart} onPress={() => onNavigate(institutionProfileStart)} />
      : workspace.workspace ? <Row title="Institution settings" detail={workspace.workspace.display_name} icon="settings" attentionHref={institutionSettings} onPress={() => onNavigate(institutionSettings)} /> : null}
    <ControlButton title="Set up later" onPress={() => onNavigate('/today')} />
  </Page>;
}
