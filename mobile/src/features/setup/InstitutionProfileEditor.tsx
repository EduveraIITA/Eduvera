import { useEffect, useRef, useState } from 'react';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { ProgressiveWorkspace, SaveInstitutionFirstSetup } from '../../../../packages/contracts/src/onboarding';
import { useSession } from '../../auth/SessionProvider';
import { academicSetupStartHref } from '../../lib/academic-setup-entry';
import { apiFetch } from '../../lib/api';
import { ApiError } from '../../lib/api-client';
import { useApi } from '../../lib/query';
import {
  confirmsInstitutionProfile, firstSetupIsAcademic, institutionProfileEndpoint,
  institutionProfileInput, institutionProfileSource, institutionStartDestination, profileDraft, suggestedInstitutionStarter,
  type InstitutionProfileDraft,
} from '../../lib/institution-first-setup';
import { useOperationContext } from '../../lib/use-operation-context';
import { ScreenBack, useCampusNavigation, useHeaderBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { ControlButton, Disclosure, LabeledSwitch } from '../../ui/DomainControls';
import { Button, Empty, Loading, Notice, Page } from '../../ui/components';
import { InstitutionContextFields, InstitutionEducationFields, InstitutionProfileReview, InstitutionTermsReview } from './InstitutionProfileFields';

type ActiveProfile = ProgressiveWorkspace & {
  workspace: NonNullable<ProgressiveWorkspace['workspace']>;
  first_setup: NonNullable<ProgressiveWorkspace['first_setup']>;
};
type Phase = 'about' | 'education' | 'review';
type AfterSave = Phase | 'start' | 'academic' | 'later' | 'settings';
const gateSetup = '/more/setup/capabilities?task=gate';

export function InstitutionProfileEditor({ source, href, first }: { source: ActiveProfile; href: string; first: boolean }) {
  const session = useSession(), query = useQueryClient(), navigation = useCampusNavigation(href);
  const headerBack = useHeaderBack();
  const [current, setCurrent] = useState(source);
  const [draft, setDraft] = useState(() => profileDraft(source.workspace, source.first_setup));
  const [applyStarter, setApplyStarter] = useState(false);
  const [phase, setPhase] = useState<Phase>('about');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [recovery, setRecovery] = useState<'retry' | 'reload' | null>(null);
  const [returnToGate, setReturnToGate] = useState(false);
  const running = useRef(false), pending = useRef<{ request: SaveInstitutionFirstSetup; destination: AfterSave } | null>(null);
  const capture = useOperationContext(`${href}:${source.workspace.id}`);
  const primaryGoal = current.catalogue.find(item => item.key === current.goals.primary)?.label;
  const academic = firstSetupIsAcademic(current);
  const campuses = current.first_setup_campuses ?? [];
  const startDestination = institutionStartDestination(current);
  const proposedStarter = suggestedInstitutionStarter(draft, current.first_setup_starter_catalogue);
  const adoptedStarter = current.first_setup.starter_template;
  const mayApplyStarter = !!proposedStarter && (proposedStarter.id !== adoptedStarter?.id || proposedStarter.version !== adoptedStarter?.version);
  const chosenStarter = (first || applyStarter) && mayApplyStarter ? proposedStarter : undefined;
  const reviewedStarter = chosenStarter ?? adoptedStarter;
  const settingsBack = new URL(href, 'https://thatcampus.invalid').searchParams.get('from') === 'gate'
    ? gateSetup : '/more/setup/institution';
  const blocked = busy || !!recovery;
  const live = session.environment.mode === 'live' && !session.environment.unavailable
    && !session.publicDemo && source.workspace.id === session.schoolId;
  const dirty = !!chosenStarter && !first || JSON.stringify(draft) !== JSON.stringify(profileDraft(current.workspace, current.first_setup));
  useScreenExitGuard({ blocked: busy, dirty, message: 'Save this setup to resume it on another device.' });
  useEffect(() => {
    if (returnToGate && !busy && headerBack.visible && !headerBack.disabled) {
      setReturnToGate(false);
      headerBack.onPress();
    }
  }, [returnToGate, busy, headerBack]);
  if (!live) return <Page title="Institution settings"><Empty title="Open your institution in Live" message="Institution preferences are managed in the Live workspace." /></Page>;

  const key = ['campus', session.scopeKey, institutionProfileSource];
  async function acceptResponse(value: ProgressiveWorkspace, assertCurrent: () => void) {
    if (value.workspace?.id !== source.workspace.id || !value.workspace || !value.first_setup) {
      throw new Error('The workspace changed. Open the original institution before continuing.');
    }
    await query.cancelQueries({ queryKey: key, exact: true });
    assertCurrent();
    query.setQueryData(key, value);
    setCurrent({ ...value, workspace: value.workspace, first_setup: value.first_setup });
    setDraft(profileDraft(value.workspace, value.first_setup));
    setApplyStarter(false);
  }
  function finish(destination: AfterSave) {
    if (destination === 'about' || destination === 'education' || destination === 'review') { setPhase(destination); return; }
    if (destination === 'settings' && settingsBack === gateSetup) setReturnToGate(true);
    else navigation.complete(destination === 'academic' ? academicSetupStartHref : destination === 'start' ? startDestination
      : destination === 'settings' ? '/more/setup/institution' : '/today');
    void query.invalidateQueries({ queryKey: ['campus', session.scopeKey] });
  }
  async function save(action: SaveInstitutionFirstSetup['action'], destination: AfterSave) {
    if (running.current || !live || recovery === 'reload') return;
    setError('');
    const next = pending.current;
    if (!next && action === 'save_draft' && current.first_setup.status === 'draft' && !dirty) {
      finish(destination);
      return;
    }
    let request: SaveInstitutionFirstSetup;
    try {
      request = next?.request ?? {
        request_id: Crypto.randomUUID(), workspace_id: source.workspace.id,
        expected_revision: current.first_setup.revision, action,
        profile: institutionProfileInput(action === 'skip' ? profileDraft(current.workspace, current.first_setup) : draft,
          action === 'complete' && !current.first_setup_starter_catalogue),
        ...(action === 'complete' && chosenStarter ? { starter_template: { id: chosenStarter.id, version: chosenStarter.version } } : {}),
      };
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check your institution settings.');
      return;
    }
    const target = next?.destination ?? destination;
    running.current = true;
    setBusy(true);
    let sent = false;
    try {
      const assertCurrent = capture();
      pending.current = { request, destination: target };
      sent = true;
      const response = await apiFetch<ProgressiveWorkspace>(institutionProfileEndpoint, {
        method: 'PATCH', body: JSON.stringify(request),
      });
      assertCurrent();
      if (!confirmsInstitutionProfile(response, request)) throw new Error('The saved setup could not be confirmed.');
      await acceptResponse(response, assertCurrent);
      pending.current = null;
      setRecovery(null);
      finish(target);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        pending.current = null;
        setRecovery('reload');
        setError('Someone changed this setup. Review the saved version before making more changes.');
      } else if (sent && (!(cause instanceof ApiError) || cause.status >= 500 || [408, 429].includes(cause.status))) {
        setRecovery('retry');
        setError('The save could not be confirmed. Retry the same save safely.');
      } else {
        pending.current = null;
        setRecovery(null);
        setError(cause instanceof Error ? cause.message : 'Your setup could not be saved.');
      }
    } finally { running.current = false; setBusy(false); }
  }
  async function reloadSaved() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      const assertCurrent = capture();
      await acceptResponse(await apiFetch<ProgressiveWorkspace>(institutionProfileSource), assertCurrent);
      pending.current = null;
      setRecovery(null);
      setError('');
      setPhase('about');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The saved setup could not load.');
    } finally { running.current = false; setBusy(false); }
  }

  const fields = { draft, onChange: setDraft, disabled: blocked };
  const suggestedZone = Intl.DateTimeFormat().resolvedOptions().timeZone || current.workspace.timezone;
  const fieldTitle = phase === 'about' ? 'About your institution' : phase === 'education' ? 'How is learning organised?' : 'Review your setup';
  const title = first ? fieldTitle : 'Institution settings';
  const back = phase === 'review' && academic ? 'education' : 'about';
  return <Page key={phase} title={title} maxWidth={640} avoidDockOverlap
    subtitle={!first ? 'Manage the preferences shared across your workspace.' : phase === 'about'
      ? source.first_setup.status === 'draft' ? 'Pick up where you left off. Your saved answers are filled in.'
        : 'Set your workspace preferences once. You can change them later.' : phase === 'education'
      ? 'Choose all that apply. Use your own terms if you prefer.' : 'Check how dates and terms will appear.'}>
    {phase === 'about' || !first
      ? <ScreenBack title={first ? 'Starting points' : settingsBack === gateSetup ? 'Entry point setup' : 'Institution setup'} disabled={busy}
          preferFallback={settingsBack !== gateSetup} titleWhenReturningToFallback
          fallbackHref={first ? '/onboarding/start' : settingsBack} />
      : <ScreenBack title={back === 'about' ? 'Institution details' : 'Learning setup'} disabled={busy} preservesDraft onPress={() => setPhase(back)} />}
    {phase === 'about' ? <InstitutionContextFields {...fields} campuses={campuses} suggestedZone={suggestedZone} /> : null}
    {phase === 'education' ? <InstitutionEducationFields {...fields} starter={reviewedStarter} /> : null}
    {phase === 'review' ? <InstitutionProfileReview draft={draft} academic={academic} campuses={campuses} starter={reviewedStarter} /> : null}
    {!first ? <Disclosure title="Learning setup and terminology">
      <InstitutionEducationFields {...fields} starter={reviewedStarter} />
      {mayApplyStarter ? <LabeledSwitch label="Use suggested starter terms" value={applyStarter} onChange={setApplyStarter} disabled={blocked} /> : null}
      {reviewedStarter ? <InstitutionTermsReview key={`${reviewedStarter.id}:${reviewedStarter.version}:${applyStarter}`} draft={draft}
        starter={reviewedStarter} defaultOpen={!!chosenStarter} /> : null}
    </Disclosure> : null}
    {first && phase === 'review' && !academic ? <Disclosure title="Personalise academic terms"><InstitutionEducationFields {...fields} starter={reviewedStarter} /></Disclosure> : null}
    {error ? <Notice tone="warning" message={error} /> : null}
    {recovery === 'retry' ? <Button title="Retry the same save" busy={busy} onPress={() => {
      const value = pending.current;
      if (value) void save(value.request.action, value.destination);
    }} /> : null}
    {recovery === 'reload' ? <Button title="Load saved setup" busy={busy} onPress={() => { void reloadSaved(); }} /> : null}
    {!recovery ? first ? <>
      {phase !== 'review' ? <Button title={phase === 'about' ? 'Continue' : 'Review setup'} busy={busy}
        onPress={() => { void save('save_draft', phase === 'about' && academic ? 'education' : 'review'); }} /> : <>
        <Button title={primaryGoal ? `Start setup · ${primaryGoal}` : 'Start setup'} busy={busy} onPress={() => { void save('complete', 'start'); }} />
        {academic || draft.education_modes.length ? <ControlButton title="Set up academics first" disabled={busy}
          onPress={() => { void save('complete', 'academic'); }} /> : null}
      </>}
      <ControlButton title="Save for later" disabled={busy} onPress={() => { void save('save_draft', 'later'); }} />
      <ControlButton title="Skip optional setup" disabled={busy} onPress={() => { void save('skip', 'start'); }} />
      <ControlButton title="Sign out" disabled={busy} onPress={() => { void session.logout().catch(() => {}); }} />
    </> : <Button title="Save institution settings" disabled={!dirty} busy={busy} onPress={() => { void save('complete', 'settings'); }} /> : null}
  </Page>;
}

export function FirstInstitutionProfile({ source, href }: { source: ProgressiveWorkspace; href: string }) {
  const navigation = useCampusNavigation(href);
  if (source.workspace && source.first_setup?.offer_onboarding) {
    return <InstitutionProfileEditor key={source.workspace.id} source={{ ...source, workspace: source.workspace, first_setup: source.first_setup }} href={href} first />;
  }
  return <Page title="Institution setup" maxWidth={640}>
    <Button title="Continue to campus setup" onPress={() => navigation.complete(institutionStartDestination(source))} />
  </Page>;
}

export function InstitutionProfileSettings({ href, schoolId }: { href: string; schoolId: string }) {
  const session = useSession();
  const live = session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo && session.schoolId === schoolId;
  const source = useApi<ProgressiveWorkspace>(live ? institutionProfileSource : null);
  const requested = new URL(href, 'https://thatcampus.invalid').searchParams.get('school');
  if (live && (!requested || requested === schoolId) && !source.isError && source.data?.workspace?.id === schoolId && source.data.first_setup) {
    return <InstitutionProfileEditor key={schoolId} href={href} first={false}
      source={{ ...source.data, workspace: source.data.workspace, first_setup: source.data.first_setup }} />;
  }
  return <Page title="Institution settings" maxWidth={640}>
    <ScreenBack title="Institution setup" fallbackHref="/more/setup/institution" />
    {!live ? <Empty title="Open your institution in Live" message="Institution preferences are managed in the Live workspace." />
      : requested && requested !== schoolId ? <Empty title="Your institution context has changed" />
      : source.isPending ? <Loading label="Loading institution settings…" />
      : <Empty title="Institution settings could not load" message={source.error?.message} onRetry={() => { void source.refetch(); }} />}
  </Page>;
}
