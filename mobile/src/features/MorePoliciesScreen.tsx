import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import type { PublishedPolicy } from '../../../packages/contracts/src/wire/features/governance/api';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext } from '../lib/api';
import { useApi } from '../lib/query';
import { policyAcknowledgementMatches, policyAttentionProof, selectedPublishedPolicy } from '../lib/policy-attention';
import { usePolicyAttention } from '../lib/use-policy-attention';
import { ControlButton, Facts, InfoDisclosure } from '../ui/DomainControls';
import { Empty, ListGroup, Loading, Notice, Page, Row } from '../ui/components';
import { useTheme } from '../ui/theme';
import { resolveMoreToolItem } from '../lib/more-tool-access';
import { MoreToolBoundary, type MoreToolContext } from './more/MoreToolBoundary';

type Props = { href: string; onNavigate: (href: string) => void };
type Source = { policies: PublishedPolicy[]; membership_roles: string[] };
export function MorePoliciesScreen(props: Props) { return <MoreToolBoundary itemKey="policies" title="Policies & acknowledgements">{context => <PolicyLibrary {...props} {...context} />}</MoreToolBoundary>; }

function PolicyLibrary({ href, onNavigate, manifest, refreshAccess }: Props & MoreToolContext) {
  const { locale } = useInstitutionCalendarPreferences(manifest.context.institution_id);
  const { colors } = useTheme(), { user, scopeKey } = useSession();
  const cache = useQueryClient();
  const focused = useIsFocused(), active = useRef({ scopeKey, focused }); active.current = { scopeKey, focused };
  const school = manifest.context.institution_id, path = `/api/v1/schools/${encodeURIComponent(school)}/governance/policies/`;
  const query = useApi<Source>(path);
  const policies = !query.isError && query.data && Array.isArray(query.data.policies) ? query.data.policies : [];
  const params = new URLSearchParams(href.split('?')[1] ?? '');
  const viewingPolicy = ['policy', 'policy_revision', 'attention_notification_id'].some(key => params.has(key));
  const selected = selectedPublishedPolicy(params, policies);
  const proof = query.isSuccess && !query.isError ? policyAttentionProof(href, policies) : null;
  usePolicyAttention(proof, query.dataUpdatedAt);
  const [busy, setBusy] = useState(false), busyNow = useRef(false), [error, setError] = useState('');
  const [pending, setPending] = useState<{ policy: PublishedPolicy; accepted: boolean } | null>(null);
  const navigate = (policy?: PublishedPolicy) => {
    const next = new URLSearchParams(params); for (const key of ['policy', 'policy_revision', 'attention_notification_id']) next.delete(key);
    if (policy) { next.set('policy', policy.id); if (policy.revision) next.set('policy_revision', String(policy.revision)); }
    onNavigate(`/more/policies${next.size ? `?${next}` : ''}`);
  };
  const assertActive = (context: ReturnType<typeof captureApiContext>) => { context.assertCurrent(); if (active.current.scopeKey !== scopeKey || !active.current.focused || AppState.currentState !== 'active') throw new Error('The original policy view is no longer active. Refresh this version before continuing.'); };
  const refreshWork = () => cache.invalidateQueries({
    queryKey: ['campus', scopeKey],
    predicate: ({ queryKey }) => typeof queryKey[2] === 'string' && queryKey[2].split('?')[0] === '/api/v1/workspace',
  });
  const check = async () => {
    if (busyNow.current || !pending) return; busyNow.current = true; setBusy(true); setError('');
    try {
      const context = captureApiContext(); assertActive(context);
      const result = await query.refetch({ throwOnError: true }); assertActive(context);
      if (result.data?.policies.some(policy => policy.id === pending.policy.id && policy.acknowledgement_id)) {
        setPending(null);
        void refreshWork();
      } else if (!pending.accepted) setError('This version is not confirmed as acknowledged. You may retry the same acknowledgement.');
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The acknowledgement could not be checked.'); }
    finally { busyNow.current = false; setBusy(false); }
  };
  const acknowledge = async (policy: PublishedPolicy) => {
    if (busyNow.current || !user || pending?.accepted || !selected ||
        selected.id !== policy.id || selected.revision !== policy.revision ||
        !selected.requires_acknowledgement || selected.acknowledgement_id) return;
    busyNow.current = true; setBusy(true); setError(''); setPending({ policy, accepted: false });
    try {
      const context = captureApiContext(); assertActive(context);
      const result = await apiFetch<unknown>(`/api/v1/schools/${encodeURIComponent(school)}/governance/policy-versions/${encodeURIComponent(policy.id)}/acknowledgements/`, { method: 'POST', body: JSON.stringify({ acknowledgement_text: `I acknowledge that institution policy version ${policy.version} was presented to me.` }) });
      assertActive(context); if (!policyAcknowledgementMatches(result, policy, user.id, school)) throw new Error('The response did not confirm this exact policy acknowledgement. Refresh to check it.');
      setPending({ policy, accepted: true });
      void refreshWork();
      const refreshed = await query.refetch({ throwOnError: true }); assertActive(context);
      if (refreshed.data?.policies.some(current => current.id === policy.id && current.acknowledgement_id)) setPending(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The acknowledgement could not be confirmed. Refresh before repeating it.'); }
    finally { busyNow.current = false; setBusy(false); }
  };
  return <Page title={viewingPolicy ? selected?.title ?? 'Policy details' : 'Policies'} refreshing={query.isRefetching} onRefresh={() => { refreshAccess(); void query.refetch(); }}>
    {pending ? <View style={{ gap: 8 }}><Notice message={pending.accepted ? `Your acknowledgement of ${pending.policy.title}, version ${pending.policy.version}, was recorded. Refresh to finish updating this view.` : `The acknowledgement of ${pending.policy.title}, version ${pending.policy.version}, is not confirmed. Check before repeating it.`} tone={pending.accepted ? 'success' : 'warning'} /><ControlButton title="Check acknowledgement" busy={busy} onPress={() => { void check(); }} />{!pending.accepted && selected?.id === pending.policy.id ? <ControlButton title="Retry same acknowledgement" disabled={busy} onPress={() => { void acknowledge(pending.policy); }} /> : null}</View> : null}
    {error ? <Notice tone="danger" message={error} /> : null}
    {query.isPending ? <Loading /> : query.isError ? <Empty title="Policies could not load" message={query.error.message} onRetry={() => void query.refetch()} /> : viewingPolicy ? selected ? <View style={{ gap: 16 }}>
      <Facts items={[{ label: 'Version', value: String(selected.version) }, { label: 'Effective', value: workspaceDateLabel(selected.effective_on, { locale }) }, ...(selected.review_due_on ? [{ label: 'Next review', value: workspaceDateLabel(selected.review_due_on, { locale }) }] : [])]} />
      {selected.summary ? <Text style={{ color: colors.ink, fontSize: 16, lineHeight: 24 }}>{selected.summary}</Text> : null}
      <Text selectable style={{ color: colors.ink, fontSize: 16, lineHeight: 25 }}>{selected.body_markdown}</Text>
      {selected.source_note ? <InfoDisclosure title="Institution source note"><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{selected.source_note}</Text></InfoDisclosure> : null}
      {selected.requires_acknowledgement && !selected.acknowledgement_id ? <><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Acknowledgement records the version you have read. It is not consent or a waiver.</Text><ControlButton title="Acknowledge this version" kind="primary" busy={busy} disabled={Boolean(pending)} onPress={() => { void acknowledge(selected); }} /></> : selected.acknowledged_at ? <Notice tone="success" message={`Acknowledged ${workspaceDateLabel(selected.acknowledged_at, { locale, timeZone: manifest.context.time_zone ?? undefined })}`} /> : null}
    </View> : <><Empty title="Policy not available" message="Open the current published version from the policy list." /><ControlButton title="Return to policies" onPress={() => navigate()} /></> : policies.length ? <ListGroup inset>{policies.map((policy, index) => <Row key={policy.id} variant="plain" separator={index > 0} title={policy.title} detail={`Version ${policy.version} · effective ${workspaceDateLabel(policy.effective_on, { locale })}`} status={policy.acknowledgement_id ? 'Acknowledged' : policy.requires_acknowledgement ? 'Action needed' : 'Read'} statusTone={policy.acknowledgement_id ? 'positive' : policy.requires_acknowledgement ? 'warning' : 'muted'} icon="policies" onPress={() => navigate(policy)} />)}</ListGroup> : <><Empty title="No published policies yet" message={resolveMoreToolItem(manifest, 'governance') ? 'Create and review a policy in Governance to publish it here.' : 'Your institution’s published policies will appear here.'} />{resolveMoreToolItem(manifest, 'governance') ? <ControlButton title="Open policy register" kind="primary" onPress={() => onNavigate('/more/governance')} /> : null}</>}
  </Page>;
}
