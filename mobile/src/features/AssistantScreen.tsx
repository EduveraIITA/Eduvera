import { useScreenExitGuard } from '../ui/BackNavigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import * as Crypto from 'expo-crypto';
import * as Clipboard from 'expo-clipboard';
import * as SecureStore from '../lib/device-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentAction, AgentChartData, AgentRun, AgentSource, AgentPublicWebSource } from '../../../packages/contracts/src/wire/features/assistant/agentApi';
import { ASSISTANT_INPUT_REQUEST_VERSION, parseAssistantInputSubmission, type AssistantInputRequest, type AssistantInputSubmission } from '../../../packages/contracts/src/assistant-input-request';
import { ASSISTANT_NAVIGATION_VERSION, type AssistantNavigationDestination } from '../../../packages/contracts/src/assistant-navigation';
import type { AssistantPortal } from '../../../packages/contracts/src/wire/features/assistant/context';
import { useCampusTransportHealthy } from '../lib/query';
import { useSession } from '../auth/SessionProvider';
import { assistantPerspective, assistantSelectedLearner } from '../lib/assistant-access';
import { assistantInputAvailable, createAssistantInputStop } from '../lib/assistant-input';
import { assistantOfflineOpenRequest, assistantWorkspaceContext, takeAutomaticAssistantDestination, type AssistantNavigationAdmission } from '../lib/assistant-navigation';
import { ApiError, apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { isInternalHref } from '../lib/api-policy';
import { Button, Empty, Loading, Notice, PageBody, Row } from '../ui/components';
import { useTheme } from '../ui/theme';
import { AssistantMark } from '../ui/AssistantMark';
import { useAssistantOperationContext, useAssistantPresentation } from '../ui/AssistantPresentation';
import { AssistantCommandStoppedBeforeDispatch, assistantDefinitiveRefusal, bindAssistantConversation, clearAssistantCommand, dispatchAssistantCommand, assistantRunId, refreshAcceptedAssistantThread, restoreAssistantCommand, type AssistantCommand } from '../lib/assistant-command';
import { assistantChartKind, assistantChartValue, assistantLineSegments, assistantReviewFieldLabel, assistantRunLifecycleInterval, assistantRunPolling, formatAssistantReviewValue, parseAssistantRunLifecycle, parseAssistantStatus, parseAssistantThread, parseAssistantThreads } from '../lib/assistant-policy';
import { assistantActionRecordMessages, assistantActionRecordSelected, assistantDecisionMessages, assistantDecisionSelected, assistantReportMessages, assistantReplyMessages, assistantReportSourceSelected, assistantPublicWebSourceMessages, assistantPublicWebSourceSelected } from '../lib/assistant-a2ui';
import { ASSISTANT_A2UI_CATALOG } from '../lib/campus-a2ui';
import { ControlButton, Disclosure, Facts, InfoDisclosure } from '../ui/DomainControls';
import { Alert } from '../ui/Alert';
import { AssistantAnswer, CompactAnswer, ConversationBubble, ConversationCanvas, ConversationComposer, ConversationEmpty, ConversationHistory, ConversationSource, ConversationToolbar, ConversationTurn, ResponseCopyControl } from './assistant/AssistantConversationUI';
import { assertAssistantWriteReady, assistantChartDisplayPoints, assistantCompactPresentation, assistantCompactText, assistantInline, assistantLinkedThreadRequest, assistantPreferenceState, assistantRunAnswer, assistantSourceLabel, prepareAssistantConversationChange } from './assistant/conversation-presentation';
import { assistantCopySnapshot, copyAssistantResponse } from './assistant/assistant-copy';
import { AssistantInputForm } from './assistant/AssistantInputForm';
import { CampusA2uiSurface } from './campus/CampusA2uiSurface';

type Props = { href: string; onNavigate: (href: string, assertRequestedNavigation?: () => void) => void; onCompactHeightChange?: (height: number) => void };
type Pending = AssistantCommand;
type StopTarget = { threadId: string; runId: string };
const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
type JournalEntry = { pending: Pending | null; busy: boolean; loading?: Promise<void>; listeners: Set<() => void> };
const journals = new Map<string, JournalEntry>();
function journalFor(key: string) { let value = journals.get(key); if (!value) { value = { pending: null, busy: false, listeners: new Set() }; journals.set(key, value); } return value; }
const notify = (entry: JournalEntry) => entry.listeners.forEach(listener => listener());

export function AssistantScreen(props: Props) {
  const { scopeKey, user, memberships, schoolId, environment } = useSession();
  const portal = assistantPerspective(user, memberships, schoolId);
  useAssistantPresentation({ available: environment.mode === 'simulation' || !portal ? false : undefined });
  if (environment.mode === 'simulation') return <AssistantFrame onCompactHeightChange={props.onCompactHeightChange}><PresentationExit /><AssistantMark /><Notice message="Provider-backed conversations, memory and messaging account links stay in Live. This isolated world does not call a Live AI provider or execute its proposed changes." /><Button title="Open Simulation" kind="secondary" onPress={() => props.onNavigate('/more/simulation')} /><ControlButton title="Account preferences" onPress={() => props.onNavigate('/more/account')} /></AssistantFrame>;
  if (!portal) return <AssistantFrame onCompactHeightChange={props.onCompactHeightChange}><PresentationExit /><AssistantMark /><Empty title="AI assistance is unavailable in this workspace" message="Your current campus relationship determines which assistance is available." /></AssistantFrame>;
  return <AssistantAccess key={`${scopeKey}:${portal}:${assistantSelectedLearner(portal, props.href) ?? ''}`} {...props} portal={portal} />;
}
/** The campus host owns the real background, chrome, scope and safe area. This
 * feature frame supplies no route title, history boundary or duplicate banner. */
function AssistantFrame({ children, footer, canvas = false, maxWidth = 720, footerPadding = 16, footerSeparator = false, onCompactHeightChange }: React.PropsWithChildren<{ onCompactHeightChange?: (height: number) => void; footer?: React.ReactNode; canvas?: boolean; maxWidth?: number; footerPadding?: number; footerSeparator?: boolean }>) {
  const { expanded, frame } = useAssistantPresentation();
  // The host frame can be a tablet side pane. A window-sized limit must not
  // escape that pane or introduce a second layout/owner for its editor.
  const availableWidth = frame.width > 0 ? Math.max(0, frame.width - footerPadding * 2) : maxWidth;
  const contentMaxWidth = Math.min(expanded ? maxWidth : 440, availableWidth);
  const preview = !canvas && !expanded ? <ConversationBubble availableHeight={frame.height}>{children}</ConversationBubble> : null;
  return <View pointerEvents="box-none" style={{ flex: 1, minHeight: 0 }}><PageBody passThrough={!expanded} footer={canvas ? footer : preview} footerPadding={footerPadding} footerSeparator={footerSeparator} maxWidth={contentMaxWidth} footerBackgroundColor="transparent" onFooterHeightChange={expanded ? undefined : onCompactHeightChange}>
    {canvas ? <View pointerEvents={expanded ? 'auto' : 'box-none'} style={{ flex: 1, minHeight: 0 }}>{children}</View> : expanded ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 16, flexGrow: 1 }}>{children}</ScrollView> : <View pointerEvents="none" style={{ flex: 1 }} />}
  </PageBody></View>;
}
function PresentationExit() {
  const presentation = useAssistantPresentation();
  return presentation.expanded ? <ControlButton title="Collapse Assistant" onPress={presentation.collapse} /> : null;
}
function AssistantAccess(props: Props & { portal: AssistantPortal }) {
  const { scopeKey, status } = useSession(), presentation = useAssistantPresentation();
  const transportHealthy=useCampusTransportHealthy();
  const preference = useQuery({ queryKey: ['campus', scopeKey, '/api/v1/auth/pro-features/'], queryFn: ({ signal }) => apiFetch<{ enabled: boolean }>('/api/v1/auth/pro-features/', { signal }), enabled: presentation.active && status === 'authenticated', staleTime: 15_000, retry: false, refetchInterval: presentation.active && !transportHealthy ? 60_000 : false });
  const state = assistantPreferenceState({ enabled: preference.data?.enabled, pending: preference.isPending, failed: preference.isError, statusCode: preference.error instanceof ApiError ? preference.error.status : undefined });
  useAssistantPresentation({ available: state === 'off' || state === 'denied' || preference.error instanceof ApiError && [403, 404, 410].includes(preference.error.status) ? false : undefined });
  // The query key includes scopeKey. Retain this exact mounted conversation only
  // for a transient verification error with cached Pro=true in the same scope.
  if (state === 'ready' || state === 'paused') return <Conversation {...props} accessPaused={state === 'paused'} preferenceError={preference.error?.message} preferenceRefreshing={preference.isRefetching} onPreferenceRetry={() => void preference.refetch()} />;
  if (state === 'loading') return <AssistantFrame onCompactHeightChange={props.onCompactHeightChange}><PresentationExit /><Loading /></AssistantFrame>;
  if (state === 'denied' || state === 'error') return <AssistantFrame onCompactHeightChange={props.onCompactHeightChange}><PresentationExit /><Empty title={state === 'denied' ? 'AI access could not be confirmed' : 'AI preference could not load'} message={preference.error?.message ?? 'The current account preference could not be verified.'} onRetry={() => void preference.refetch()} /></AssistantFrame>;
  return <AssistantFrame onCompactHeightChange={props.onCompactHeightChange}><PresentationExit /><AssistantMark /><Empty title="AI assistance is turned off" message="Enable Pro features in your account settings to continue. Remembered preferences can still be inspected or forgotten there." /><Button title="Account settings" kind="secondary" onPress={() => props.onNavigate('/more/account')} /></AssistantFrame>;
}

function Conversation({ href, onNavigate, onCompactHeightChange, portal, accessPaused, preferenceError, preferenceRefreshing, onPreferenceRetry }: Props & { portal: AssistantPortal; accessPaused: boolean; preferenceError?: string; preferenceRefreshing: boolean; onPreferenceRetry: () => void }) {
  const { scopeKey, status: sessionStatus } = useSession(), client = useQueryClient(), { colors } = useTheme(), presentation = useAssistantPresentation();
  const [replyFocus, setReplyFocus] = useState<'full' | 'mini' | null>(null);
  const [sendWork, setSendWork] = useState<'sending' | 'stopping' | null>(null);
  const stopFlight = useRef<(() => void) | null>(null);
  const inputFlight = useRef(false), [inputBusy, setInputBusy] = useState(false);
  const cancelling = useRef(false);
  const navigationGeneration = useRef(0), navigationAdmission = useRef<AssistantNavigationAdmission | null>(null);
  const navigationOpening = useRef(false), [openingDestination,setOpeningDestination] = useState(false);
  function retireNavigation() {
    navigationGeneration.current++;
    navigationAdmission.current = null;
  }
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') { navigationGeneration.current++; navigationAdmission.current = null; }
    });
    return () => listener.remove();
  }, []);
  const accessPausedRef = useRef(accessPaused); accessPausedRef.current = accessPaused;
  const params = new URLSearchParams(href.split('?')[1] ?? ''), studentId = assistantSelectedLearner(portal, href);
  const scope = new URLSearchParams({ portal, ...(studentId ? { student_id: studentId } : {}) });
  const root = '/api/v1/agent';
  const status = useQuery({ queryKey: ['campus', scopeKey, `${root}/status?${scope}`], queryFn: async ({ signal }) => parseAssistantStatus(await apiFetch(`${root}/status?${scope}`, { signal })), enabled: presentation.active && sessionStatus === 'authenticated', retry: false });
  useAssistantPresentation({ available: status.data?.pro_features_enabled === false || status.error instanceof ApiError && [403, 404, 410].includes(status.error.status) ? false : undefined });
  // AssistantAccess already checked Pro. The history endpoint revalidates that
  // authority independently, so its first load can overlap provider readiness.
  const canLoadHistory = status.data?.pro_features_enabled === true || !accessPaused && status.isPending;
  const threads = useQuery({ queryKey: ['campus', scopeKey, `${root}/threads?${scope}`], queryFn: async ({ signal }) => parseAssistantThreads(await apiFetch(`${root}/threads?${scope}`, { signal })), enabled: presentation.active && sessionStatus === 'authenticated' && canLoadHistory, retry: false });
  const [selected, setSelected] = useState<string | null>(null), [question, setQuestion] = useState(''), [history, setHistory] = useState(false), [historyDismissal, setHistoryDismissal] = useState(0);
  const [acceptedThreadId, setAcceptedThreadId] = useState('');
  const captureOperation = useAssistantOperationContext(JSON.stringify([href, portal, studentId, selected]));
  const captureNavigationOperation = useAssistantOperationContext(JSON.stringify([href, portal, studentId]));
  const [busy, setBusy] = useState(false), running = useRef(false);
  const [error, setError] = useState(''), [pending, setPending] = useState<Pending | null>(null), [journal, setJournal] = useState<string | null>(null);
  const incomingRequested = params.get('thread'), [requested, setRequested] = useState(incomingRequested);
  const [linkedRequest, setLinkedRequest] = useState<{ id: string; revision: number } | null>(null), observedRequest = useRef(presentation.requestRevision), attemptedRequest = useRef<number | null>(null);
  const knownThreads = threads.data?.threads ?? [];
  const linked = requested && knownThreads.some(thread => thread.id === requested) ? requested : '';
  const missingLinked = !!requested && !linked && threads.isSuccess;
  // Keep the exact detail observer attached between durable cleanup and UI commit.
  const threadId = pending ? pending.threadId : acceptedThreadId || (selected !== null ? selected : requested ? linked : knownThreads[0]?.id || '');
  const inputSupported = status.data?.input_request_protocol === ASSISTANT_INPUT_REQUEST_VERSION;
  const navigationSupported = status.data?.navigation_protocol === ASSISTANT_NAVIGATION_VERSION;
  const recoveryCanReplay = !!pending && pending.phase !== 'reconcile';
  const threadQuery = (target: string) => ({ queryKey: ['campus', scopeKey, 'assistant-thread', portal, studentId, target],
    queryFn: async ({ signal }: { signal: AbortSignal }) =>
      parseAssistantThread(await apiFetch(`${root}/threads/${encodeURIComponent(target)}`, { signal }), target),
  });
  const detailEnabled = presentation.active && sessionStatus === 'authenticated' && !!threadId && status.data?.pro_features_enabled === true;
  const lightweight = detailEnabled && !accessPaused && status.data?.run_lifecycle_protocol === '1';
  const lifecycleOwner = JSON.stringify([getApiOrigin(), scopeKey, portal, studentId, threadId]);
  const transportHealthy=useCampusTransportHealthy();
  const [lifecycleFallback, setLifecycleFallback] = useState<{ owner: string; runId: string }>();
  const fallbackRunId = lifecycleFallback?.owner === lifecycleOwner ? lifecycleFallback.runId : undefined;
  const detail = useQuery({ ...threadQuery(threadId), enabled: detailEnabled,
    retry: false, staleTime: 5_000,
    refetchInterval: query => detailEnabled && !transportHealthy ? assistantRunPolling(query.state.data?.runs ?? [], lightweight && query.state.status === 'success', fallbackRunId).detailInterval : false,
  });
  const tracking = assistantRunPolling(detail.data?.runs ?? [], lightweight && detail.isSuccess, fallbackRunId).active;
  const trackedRun = tracking?.id ?? '', trackedPhase = tracking?.phase;
  const lifecycle = useQuery({ queryKey: ['campus', scopeKey, 'assistant-run-lifecycle', lifecycleOwner, trackedRun],
    queryFn: async ({ signal }) => parseAssistantRunLifecycle(await apiFetch(`${root}/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(trackedRun)}/lifecycle`, { signal }), threadId, trackedRun),
    enabled: !!trackedRun, retry: false, refetchOnWindowFocus: false,
    refetchInterval: query => !transportHealthy && trackedPhase && query.state.status !== 'error' ? assistantRunLifecycleInterval(trackedPhase, query.state.data, query.state.dataUpdateCount) : false,
  });
  const lifecycleScope = JSON.stringify([lifecycleOwner, trackedRun, trackedPhase]);
  const currentLifecycle = useRef(lifecycleScope), detailTransition = useRef('');
  currentLifecycle.current = lifecycleScope;
  const phase = lifecycle.data?.phase, refetchThread = detail.refetch;
  // The run owner can settle without a write when a lease or approval expires.
  // Refresh once at the known deadline instead of continuously sampling the run.
  const nextDeadline = detail.data?.runs.flatMap(run => {
    if (run.action?.status === 'pending') return [Date.parse(run.action.expires_at)];
    if (run.action?.status === 'executing') return [Date.parse(run.action.expires_at)+12*60000];
    if (run.status === 'running') return [Date.parse(run.created_at)+5*60000];
    return [];
  }).filter(Number.isFinite).sort((left,right)=>left-right)[0];
  useEffect(()=>{
    if (!transportHealthy || !detailEnabled || nextDeadline===undefined) return;
    const timer=setTimeout(()=>void refetchThread(),Math.max(1000,nextDeadline-Date.now()+1000));
    return ()=>clearTimeout(timer);
  },[transportHealthy,detailEnabled,nextDeadline,refetchThread]);

  useEffect(() => {
    if (!trackedRun || !trackedPhase) return;
    const fallback = () => { if (currentLifecycle.current === lifecycleScope) setLifecycleFallback({ owner: lifecycleOwner, runId: trackedRun }); };
    if (lifecycle.isError) { fallback(); return; }
    if (!phase || phase === trackedPhase) return;
    const transition = JSON.stringify([lifecycleScope, phase]);
    if (detailTransition.current === transition) return;
    detailTransition.current = transition;
    void refetchThread({ cancelRefetch: false }).then(result => {
      const active = assistantRunPolling(result.data?.runs ?? [], true).active;
      if (result.isError || active?.id === trackedRun && active.phase === trackedPhase) fallback();
    }, fallback);
  }, [lifecycle.isError, lifecycleOwner, lifecycleScope, phase, refetchThread, trackedPhase, trackedRun]);
  useEffect(() => { let active = true; void (async () => { try {
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${getApiOrigin()}:${scopeKey}:${portal}:${studentId ?? 'self'}`);
    const key = `thatcampus.assistant-command.${digest}`, entry = journalFor(key);
    entry.loading ??= (async () => { const raw = await SecureStore.getItemAsync(key);
      if (raw) { const value: unknown = JSON.parse(raw);
        // Older empty-thread records cannot prove creation was never attempted.
        entry.pending = restoreAssistantCommand(value);
      }
    })();
    await entry.loading;
    if (!active) return;
    setPending(entry.pending); if (entry.pending?.kind === 'send') setQuestion(entry.pending.question);
    setJournal(key);
  } catch { if (active) setError('Secure assistant recovery is unavailable. Restore it before sending a new request.'); } })(); return () => { active = false; }; }, [scopeKey, portal, studentId]);
  useEffect(() => { if (!journal) return; const entry = journalFor(journal), sync = () => { setPending(entry.pending); setBusy(entry.busy); }; entry.listeners.add(sync); sync(); return () => { entry.listeners.delete(sync); }; }, [journal]);
  const runs = detail.data?.runs ?? [];
  const latestNavigation = navigationSupported ? runs.at(-1)?.navigation : undefined;
  const activeRun = runs.find(run => run.status === 'running');
  const executingRun = runs.find(run => run.action?.status === 'executing');
  const copySnapshot = assistantCopySnapshot(runs, presentation.active && sessionStatus === 'authenticated' && status.isSuccess && status.data.pro_features_enabled && detail.isSuccess && !(missingLinked && selected === null));
  const copyCurrent = useRef(copySnapshot), copyBusy = useRef(false), copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null), copyOwner = useRef(''), copyMounted = useRef(true);
  const copyIdentity = JSON.stringify([scopeKey, portal, studentId, threadId, presentation.entryToken, copySnapshot]);
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle'); copyCurrent.current = copySnapshot;
  useEffect(() => { setCopyState('idle'); if (copyTimer.current) clearTimeout(copyTimer.current); return () => { if (copyTimer.current) clearTimeout(copyTimer.current); }; }, [copySnapshot?.runId, copySnapshot?.text, presentation.active, scopeKey, threadId]);
  useEffect(() => { copyMounted.current = true; return () => { copyMounted.current = false; }; }, []);
  async function copyResponse() {
    const snapshot = copyCurrent.current; if (!snapshot || copyBusy.current) return;
    let assertCurrent: () => void; try { assertCurrent = captureOperation(); } catch { return; }
    copyBusy.current = true; copyOwner.current = copyIdentity; setCopyState('copying');
    try {
      const result = await copyAssistantResponse({ snapshot, readCurrent: () => copyCurrent.current, assertCurrent,
        write: text => Clipboard.setStringAsync(text, { inputFormat: Clipboard.StringFormat.PLAIN_TEXT, android: { isSensitive: true } }),
      });
      if (!copyMounted.current) return;
      if (result === 'stale') { if (copyOwner.current === copyIdentity) setCopyState('idle'); return; }
      setCopyState(result === 'copied' ? 'copied' : 'failed');
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => { setCopyState('idle'); copyTimer.current = null; }, 2200);
    } finally { copyBusy.current = false; }
  }
  function showStopOutcome(outcome: unknown) {
    if (outcome === 'dispatch_uncertain' || outcome === 'uncertain') setError('The result is uncertain. Check the saved conversation and affected record before retrying.');
    if (outcome === 'dispatch_committed' || outcome === 'committed') setError('The action had already been sent. Check the saved conversation for the result.');
  }
  async function stopOwnedRun(target: StopTarget, assertCurrent: () => void) {
    assertCurrent();
    const value = await apiFetch<{ cancelled: boolean; outcome?: string }>(`${root}/threads/${encodeURIComponent(target.threadId)}/runs/${encodeURIComponent(target.runId)}/cancel`, { method: 'POST', body: '{}' });
    assertCurrent();
    if (typeof value?.cancelled !== 'boolean') throw new Error('Cancellation was not confirmed. Refresh the original request.');
    showStopOutcome(value.outcome);
  }
  function showStopError(cause: unknown, assertCurrent: () => void) {
    try { assertCurrent(); } catch { return; }
    setError(cause instanceof Error ? cause.message : 'Cancellation was not confirmed. Refresh before trying again.');
  }
  const focusedPreview = assistantCompactPresentation(runs, { attention: false, loading: false });
  const warningRef = useRef<React.ComponentRef<typeof View>>(null), reviewRef = useRef<React.ComponentRef<typeof View>>(null), reviewId = focusedPreview.mode === 'review' ? focusedPreview.action?.id ?? '' : '';
  const awaiting = runs.some(run => run.action?.status === 'pending' || run.action?.status === 'executing');
  const webAvailable = status.data?.public_web_available === true;
  const canSendRequest = status.data?.ready === true || webAvailable;
  const canSendQuestion = (value: string) => canSendRequest || navigationSupported && assistantOfflineOpenRequest(value);
  const lastRun = runs.at(-1), offeredInput = inputSupported ? lastRun?.input_request : undefined;
  const activeInput = offeredInput && lastRun && assistantInputAvailable(offeredInput, threadId, lastRun.id)
    ? offeredInput : undefined;
  const inputAllowed = !!activeInput && presentation.active && presentation.expanded && !accessPaused && !busy && !pending &&
    !activeRun && !awaiting && detail.isSuccess;
  const inputOwner = useRef({ request: activeInput, allowed: inputAllowed });
  inputOwner.current = { request: activeInput, allowed: inputAllowed };
  const locked = !presentation.active || accessPaused || busy || inputBusy || !!pending || !journal || !!activeRun || awaiting || !canSendRequest && !navigationSupported || status.data?.pro_features_enabled !== true || threads.isPending || threads.isError || !!threadId && (detail.isPending || detail.isError) || missingLinked && selected === null;
  const conversationChange = useRef({ source: '', question: '', newBlocked: true, historyBlocked: true, knownIds: [] as string[] }), conversationPrompt = useRef(false);
  conversationChange.current = { source: JSON.stringify([scopeKey, href, portal, studentId, threadId]), question, newBlocked: locked, historyBlocked: busy || inputBusy || !!pending || !!activeRun || awaiting, knownIds: knownThreads.map(thread => thread.id) };
  useScreenExitGuard({ blocked: busy || inputBusy, dirty: !!question.trim() && !pending, draftSignature: JSON.stringify([href, portal, studentId, threadId, question, pending?.kind === 'send' ? pending.clientId : pending?.kind === 'decision' ? pending.actionId : null]), title: 'Leave this assistant question?', message: 'The unsent question will be lost. Saved conversations stay available.', onLeave: () => setQuestion('') });
  const navigationReady = presentation.active && !accessPaused && !busy && !inputBusy && !pending &&
    !activeRun && !awaiting && !history && navigationSupported && detail.isSuccess && status.isSuccess && status.data.pro_features_enabled;
  const navigationOwner = useRef({ threadId, ready: navigationReady, draft: question, runId: latestNavigation?.run_id });
  navigationOwner.current = { threadId, ready: navigationReady, draft: question, runId: latestNavigation?.run_id };
  useEffect(() => {
    if (!navigationReady || question.trim() || !latestNavigation) return;
    const admission = navigationAdmission.current;
    const destination = takeAutomaticAssistantDestination(latestNavigation,admission,threadId);
    if (!admission || !destination) return;
    onNavigate(destination.href, () => {
      admission.assertCurrent();
      const current = navigationOwner.current;
      if (!current.ready || current.threadId !== admission.threadId || current.runId !== admission.runId || current.draft.trim()) {
        throw new Error('The original screen is no longer current.');
      }
    });
  },[latestNavigation,navigationReady,onNavigate,question,threadId]);
  async function openNavigationDestination(destination: AssistantNavigationDestination) {
    if (!navigationReady || !latestNavigation || navigationOpening.current) return;
    let assertOperation: () => void;
    try { assertOperation = captureNavigationOperation(); } catch { return; }
    retireNavigation();
    const generation = navigationGeneration.current, original = latestNavigation;
    const assertCurrent = () => {
      assertOperation();
      const current = navigationOwner.current;
      if (generation !== navigationGeneration.current || !current.ready || current.threadId !== original.thread_id ||
          current.runId !== original.run_id || current.draft !== question) throw new Error('The original screen is no longer current.');
    };
    navigationOpening.current = true;
    setOpeningDestination(true);
    try {
      const refreshed = await detail.refetch({ throwOnError: true });
      assertCurrent();
      const navigation = refreshed.data?.runs.at(-1)?.navigation;
      if (!navigation || navigation.run_id !== original.run_id || navigation.client_id !== original.client_id ||
          !navigation.destinations.some(item => item.key === destination.key && item.href === destination.href)) {
        throw new Error('This screen is no longer available from the conversation. Ask for it again.');
      }
      onNavigate(destination.href,assertCurrent);
    } catch (cause) {
      try { assertCurrent(); setError(cause instanceof Error ? cause.message : 'The screen could not be checked.'); } catch { /* Leave current workspace in place. */ }
    } finally { navigationOpening.current = false; setOpeningDestination(false); }
  }
  const refresh = async () => { await Promise.all([status.refetch({ throwOnError: true }), threads.refetch({ throwOnError: true }), ...(threadId ? [detail.refetch({ throwOnError: true })] : [])]); };
  async function completeInput(request: AssistantInputRequest, submission?: AssistantInputSubmission) {
    if (inputFlight.current || running.current || !inputOwner.current.allowed || inputOwner.current.request?.input_id !== request.input_id ||
        !assistantInputAvailable(request, threadId, inputOwner.current.request.run_id) ||
        submission && (!canSendRequest || !parseAssistantInputSubmission(request, submission))) {
      throw new Error('This request for details is no longer available. Refresh the conversation.');
    }
    const assertCurrent = captureOperation();
    assertCurrent();
    const path = `${root}/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(request.run_id)}/input`;
    inputFlight.current = true;
    setInputBusy(true);
    const cancellation = createAssistantInputStop(request.run_id, runId => stopOwnedRun({ threadId, runId }, assertCurrent)
      .catch(cause => showStopError(cause, assertCurrent)));
    const onStop = () => { setSendWork('stopping'); cancellation.request(); };
    if (submission) { stopFlight.current = onStop; setSendWork('sending'); }
    try {
      if (submission) {
        const accepted = await apiFetch<{ run_id?: string }>(path, { method: 'POST', body: JSON.stringify(submission) });
        assertCurrent();
        if (!assistantRunId(accepted?.run_id)) throw new Error('The input could not be confirmed. Continue to retry the same details.');
        cancellation.admit(accepted.run_id!);
        if (cancellation.requested) await cancellation.reconcile();
      } else {
        const result = await apiFetch<{ dismissed?: boolean }>(`${path}/${encodeURIComponent(request.input_id)}`, { method: 'DELETE' });
        assertCurrent();
        if (result?.dismissed !== true) throw new Error('Dismissal could not be confirmed. Refresh the conversation.');
      }
      await refreshAcceptedAssistantThread(client, threadQuery(threadId), assertCurrent);
    } catch (cause) {
      if (cancellation.requested) {
        await cancellation.reconcile();
        await refreshAcceptedAssistantThread(client, threadQuery(threadId), assertCurrent).catch(() => {});
      }
      throw cause;
    } finally {
      if (cancellation.requested) await cancellation.reconcile();
      if (stopFlight.current === onStop) { stopFlight.current = null; setSendWork(null); }
      inputFlight.current = false;
      setInputBusy(false);
    }
  }
  async function perform(command: Pending) {
    if (!presentation.active || !journal || running.current || inputFlight.current || accessPaused && command.phase !== 'accepted' || !status.data?.pro_features_enabled || command.kind === 'send' && command.phase !== 'accepted' && !canSendQuestion(command.question)) return;
    if (command.phase === 'reconcile') return;
    if (command.kind === 'send' && command.workspaceContext && command.phase !== 'accepted' && !navigationSupported) {
      setError('The server could not confirm this request’s original workspace context. Refresh the conversation before continuing.');
      return;
    }
    const entry = journalFor(journal); if (entry.busy) return;
    if (entry.pending && JSON.stringify(entry.pending) !== JSON.stringify(command)) { setError('Recover the exact earlier assistant request before another action.'); return; }
    entry.busy = true; notify(entry); running.current = true; setError('');
    const recovering = entry.pending !== null, progress = { dispatched: false, accepted: command.phase === 'accepted', cleared: false };
    retireNavigation();
    const generation = navigationGeneration.current;
    const retained = (value: Pending | null) => { entry.pending = value; notify(entry); };
    let assertCurrent: (() => void) | undefined;
    let runTarget: StopTarget | undefined, stopRequested = false, cancellation: Promise<void> | undefined;
    const cancelWhenReady = () => {
      if (!stopRequested || !runTarget || !assertCurrent || cancellation || !progress.dispatched && !recovering) return;
      const verify = assertCurrent;
      cancellation = stopOwnedRun(runTarget, verify).catch(cause => showStopError(cause, verify));
    };
    const confirming = command.kind === 'decision' && command.decision === 'confirm' && command.phase !== 'accepted'
      ? runs.find(run => run.action?.id === command.actionId) : undefined;
    if (confirming) runTarget = { threadId: command.threadId, runId: confirming.id };
    if (command.kind === 'send' && command.phase !== 'accepted' || confirming) {
      stopFlight.current = () => { retireNavigation(); stopRequested = true; setSendWork('stopping'); cancelWhenReady(); };
      setSendWork('sending');
    }
    try {
      assertCurrent = captureOperation();
      const assertNavigation = command.kind === 'send' && command.workspaceContext && !recovering ? captureNavigationOperation() : undefined;
      const completed = await dispatchAssistantCommand({ command, assertCurrent, progress,
        retain: value => SecureStore.setItemAsync(journal, JSON.stringify(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
        retained,
        accepted: value => { if (value.kind === 'send') setAcceptedThreadId(value.threadId); },
        createThread: () => apiFetch<{ id: string }>(`${root}/threads`, { method: 'POST', body: JSON.stringify({ portal, ...(studentId ? { student_id: studentId } : {}) }) }),
        assertDispatch: () => {
          if (stopRequested) throw new AssistantCommandStoppedBeforeDispatch();
          assertAssistantWriteReady(accessPausedRef.current);
        },
        dispatch: async value => {
          const path = `${root}/threads/${encodeURIComponent(value.threadId)}`;
          if (value.kind === 'decision') return apiFetch(`${path}/actions/${encodeURIComponent(value.actionId)}`, {
            method: 'POST', body: JSON.stringify({ decision: value.decision }),
          });
          const receipt = await apiFetch<{ run_id?: string }>(`${path}/messages`, {
            method: 'POST', body: JSON.stringify({ question: value.question, client_id: value.clientId,
              ...(value.workspaceContext ? { workspace_context: value.workspaceContext } : {}) }),
          });
          assertCurrent?.();
          if (assistantRunId(receipt?.run_id)) {
            runTarget = { threadId: value.threadId, runId: receipt.run_id };
            if (assertNavigation && !stopRequested && generation === navigationGeneration.current) {
              navigationAdmission.current = { ...runTarget, clientId: value.clientId, claimed: false, assertCurrent: () => {
                assertNavigation();
                if (generation !== navigationGeneration.current) throw new Error('Screen navigation was stopped.');
              } };
            }
            cancelWhenReady();
          }
          return receipt;
        },
        clear: () => SecureStore.deleteItemAsync(journal),
      });
      assertCurrent();
      if (cancellation) await cancellation;
      if (completed.kind === 'send') {
        assertCurrent();
        void threads.refetch().catch(() => {});
        await refreshAcceptedAssistantThread(client, threadQuery(completed.threadId), assertCurrent);
      } else if (completed.decision === 'confirm') {
        await client.invalidateQueries({ queryKey: ['campus', scopeKey] });
      } else {
        await detail.refetch();
      }
      if (cancellation) await cancellation;
      assertCurrent();
      setSelected(completed.threadId); if (completed.kind === 'send') setQuestion('');
    } catch (cause) {
      try { assertCurrent?.(); if (!assertCurrent) return; } catch { return; }
      const stopped = cause instanceof AssistantCommandStoppedBeforeDispatch;
      const notSent = !recovering && !progress.dispatched && !progress.accepted && (stopped || entry.pending?.phase !== 'creating');
      if (notSent || cause instanceof ApiError && assistantDefinitiveRefusal(cause.status, progress, recovering)) {
        try { await clearAssistantCommand({ assertCurrent, clear: () => SecureStore.deleteItemAsync(journal), retained, progress }); } catch { return; }
      }
      setError(stopped ? recovering ? 'This retry stopped before sending. Check the earlier request in the saved conversation.'
        : command.kind === 'send' ? 'Stopped before sending. Your question is still here.' : 'Stopped before applying the reviewed change.'
        : progress.accepted ? 'The assistant request was accepted. Refresh its saved conversation; it will not be sent again.'
          : cause instanceof Error ? cause.message : 'The assistant request could not be confirmed.');
    } finally {
      setAcceptedThreadId('');
      stopFlight.current = null; setSendWork(null);
      entry.busy = false; notify(entry); running.current = false;
    }
  }
  async function changeConversation(target: string | null) {
    if (conversationPrompt.current || inputFlight.current) return;
    if (target !== null && target === threadId) { setHistory(false); setLinkedRequest(current => current?.id === target ? null : current); return; }
    let assertCurrent: () => void; try { assertCurrent = captureOperation(); } catch { return; }
    conversationPrompt.current = true;
    try {
      await prepareAssistantConversationChange({ assertCurrent,
        read: () => {
          const current = conversationChange.current, entry = journal ? journalFor(journal) : null;
          if (target !== null && !current.knownIds.includes(target)) return null;
          return { source: current.source, question: current.question, blocked: running.current || !!entry?.busy || !!entry?.pending || (target === null ? current.newBlocked : current.historyBlocked) };
        },
        confirmDiscard: () => new Promise<boolean>(resolve => {
          let answered = false; const finish = (discard: boolean) => { if (!answered) { answered = true; resolve(discard); } };
          Alert.alert(target === null ? 'Start a new conversation?' : 'Open another conversation?', 'Your unsent question will be discarded. Saved conversations stay available.', [
            { text: 'Keep editing', style: 'cancel', onPress: () => finish(false) },
            { text: target === null ? 'Discard and start new' : 'Discard and open', style: 'destructive', onPress: () => finish(true) },
          ], { cancelable: true, onDismiss: () => finish(false) });
        }),
        commit: () => { retireNavigation(); setSelected(target ?? ''); if (target !== null) setRequested(target); setQuestion(''); setHistory(false); setLinkedRequest(current => current?.id === target ? null : current); },
      });
    } finally { conversationPrompt.current = false; }
  }
  function createConversation() { void changeConversation(null); }
  function selectConversation(id: string) {
    if (busy || running.current) return;
    // An ambiguous creation is an explicit binding of the exact retained
    // question/key, not a new conversation or a discard of that preparation.
    if (pending?.kind === 'send' && pending.phase === 'creating') { void resolveUnsent(id); return; }
    if (!pending && !activeRun && !awaiting) void changeConversation(id);
  }
  async function resolveUnsent(threadId?: string) {
    if (!presentation.active || !journal || busy || pending?.kind !== 'send' || pending.phase !== 'creating') return;
    const entry = journalFor(journal); if (entry.busy || entry.pending !== pending) return;
    let assertCurrent: () => void; try { assertCurrent = captureOperation(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Return to the original conversation.'); return; } entry.busy = true; notify(entry);
    try {
      if (threadId) { const current = await threads.refetch({ throwOnError: true }); assertCurrent(); const bound = bindAssistantConversation(pending, threadId, current.data?.threads ?? []); await SecureStore.setItemAsync(journal, JSON.stringify(bound), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }); entry.pending = bound; notify(entry); assertCurrent(); setSelected(threadId); }
      else { await clearAssistantCommand({ assertCurrent, clear: () => SecureStore.deleteItemAsync(journal), retained: value => { entry.pending = value; notify(entry); } }); setQuestion(''); setSelected(''); }
    } catch (cause) { try { assertCurrent(); setError(cause instanceof Error ? cause.message : 'The unsent question was retained.'); } catch { /* Retain the exact preparation. */ } }
    finally { entry.busy = false; notify(entry); }
  }
  async function dismissLocalRecovery() {
    if (!pending || !journal || busy || recoveryCanReplay || pending.phase === 'creating' || !threadId) return;
    const entry = journalFor(journal);
    if (entry.busy || entry.pending !== pending) return;
    let assertCurrent: () => void;
    try { assertCurrent = captureOperation(); } catch { return; }
    entry.busy = true; notify(entry);
    try {
      await detail.refetch({ throwOnError: true });
      assertCurrent();
      await clearAssistantCommand({ assertCurrent, clear: () => SecureStore.deleteItemAsync(journal), retained: value => { entry.pending = value; notify(entry); } });
      setError('');
    } catch (cause) { try { assertCurrent(); setError(cause instanceof Error ? cause.message : 'The earlier request could not be reconciled.'); } catch {} }
    finally { entry.busy = false; notify(entry); }
  }
  async function cancelRun() {
    retireNavigation();
    if (!presentation.active || accessPaused || cancelling.current) return;
    if (stopFlight.current) { stopFlight.current(); return; }
    const review = runs.findLast(run => run.action?.status === 'pending')?.action;
    if (review && threadId && !activeRun && !executingRun) {
      const verify = captureApiContext().assertCurrent;
      cancelling.current = true;
      try {
        await apiFetch(`${root}/threads/${encodeURIComponent(threadId)}/actions/${encodeURIComponent(review.id)}`, {
          method: 'POST', body: JSON.stringify({ decision: 'reject' }),
        });
        verify();
        await detail.refetch();
      } catch (error) { showStopError(error, verify); }
      finally { cancelling.current = false; }
      return;
    }
    const target = activeRun ?? executingRun;
    if (!target || !threadId || busy || pending) return;
    let assertCurrent: () => void;
    try { assertCurrent = captureOperation(); } catch { return; }
    cancelling.current = true;
    setBusy(true); setError('');
    try { await stopOwnedRun({ threadId, runId: target.id }, assertCurrent); await detail.refetch(); assertCurrent(); }
    catch (cause) { showStopError(cause, assertCurrent); }
    finally { cancelling.current = false; setBusy(false); }
  }
  useEffect(() => {
    if (!Number.isSafeInteger(presentation.requestRevision) || observedRequest.current >= presentation.requestRevision) return;
    const next = assistantLinkedThreadRequest(observedRequest.current, presentation.requestRevision, incomingRequested, threadId);
    observedRequest.current = presentation.requestRevision;
    // Only an explicit canonical activation is a new thread request. Closing,
    // reopening, expansion and returning from a source leave this selection.
    setLinkedRequest(next);
  }, [presentation.requestRevision, incomingRequested, threadId]);
  useEffect(() => {
    if (!linkedRequest || !presentation.active || !threads.isSuccess || attemptedRequest.current === linkedRequest.revision || !knownThreads.some(thread => thread.id === linkedRequest.id)) return;
    attemptedRequest.current = linkedRequest.revision;
    void changeConversation(linkedRequest.id);
  }, [linkedRequest, presentation.active, threads.isSuccess, knownThreads]);
  if (status.isPending) return <AssistantFrame onCompactHeightChange={onCompactHeightChange}><PresentationExit /><Loading /></AssistantFrame>;
  if (status.isError || !status.data) return <AssistantFrame onCompactHeightChange={onCompactHeightChange}><PresentationExit /><AssistantMark /><Empty title={status.error instanceof ApiError && status.error.status === 403 ? 'AI access could not be confirmed' : 'AI assistance is unavailable'} message={status.error instanceof ApiError && status.error.status === 403 ? `${status.error.message} Staff need “Use AI assistance” and each underlying campus permission.` : status.error?.message} onRetry={() => void status.refetch()} /><ControlButton title="Account settings" onPress={() => onNavigate('/more/account')} /></AssistantFrame>;
  if (!status.data.pro_features_enabled) return <AssistantFrame onCompactHeightChange={onCompactHeightChange}><PresentationExit /><AssistantMark /><Empty title="AI assistance is turned off" /><ControlButton title="Account settings" onPress={() => onNavigate('/more/account')} /></AssistantFrame>;
  const attention = accessPaused ? 'access-check' : pending && !busy ? `recovery:${pending.kind}:${pending.phase ?? 'unconfirmed'}` : error ? `error:${error}` : linkedRequest ? 'linked-conversation' : !canSendRequest ? 'provider-unavailable' : missingLinked && selected === null ? 'missing-conversation' : threads.isError ? 'history-error' : detail.isError ? 'conversation-error' : '';
  const currentCopyState = copyOwner.current === copyIdentity ? copyState : 'idle';
  const copyControl = <ResponseCopyControl onCopy={() => void copyResponse()} disabled={!copySnapshot} state={currentCopyState} />;
  const serverProgress = phase === 'applying' ? 'Checking the result' : (activeRun ?? executingRun)?.progress?.trim().replace(/[.…]+$/u, '');
  const working = sendWork === 'stopping' || cancelling.current ? 'Stopping…'
    : sendWork || activeRun || executingRun ? `${serverProgress && serverProgress !== 'Checking your request' ? serverProgress : sendWork ? 'Sending request' : 'Working on your request'}…` : undefined;
  const stopDisabled = accessPaused || sendWork === 'stopping' || cancelling.current || !sendWork && (busy || !!pending);
  const composerStatus = accessPaused ? 'Access check paused. Your question is retained.'
    : pending ? 'Recover the earlier request before another question.'
      : awaiting ? 'Review the pending change before another question.'
        : !status.data.ready ? webAvailable ? 'Public web is available. Try “Search the web for…”' : navigationSupported ? 'AI provider unavailable. You can still send “Open [screen name].”' : 'AI provider unavailable. Saved conversations remain available.' : undefined;
  const loadingConversation = !!threadId && detail.isPending || threads.isPending;
  const preview = assistantCompactPresentation(runs, { attention: !!attention, loading: loadingConversation });
  const hasAnswerPreview = preview.mode === 'answer' && !!preview.latest && preview.latest.status !== 'running'
    && assistantInline(assistantCompactText(assistantRunAnswer(preview.latest), preview.chartSource?.chart)).some(part => !!part.text.trim());
  const hasCompactPreview = preview.mode === 'attention' || preview.mode === 'review' || hasAnswerPreview;
  const expandConversation = () => { if (presentation.expand()) setReplyFocus('full'); };
  const collapseConversation = () => { if (presentation.collapse()) setReplyFocus('mini'); };
  const restoreMiniFocus = replyFocus === 'mini' ? () => setReplyFocus(null) : undefined;
  const sendQuestion = () => {
    const workspaceContext = assistantWorkspaceContext(status.data?.navigation_protocol,presentation.workspaceHref);
    if (!locked && canSendQuestion(question)) void perform({ kind: 'send', threadId, question: question.trim(), clientId: Crypto.randomUUID(), ...(workspaceContext ? { workspaceContext } : {}) });
  };
  const navigationButtons = latestNavigation ? latestNavigation.destinations.map(destination => <ControlButton
    key={destination.key} title={`Open ${destination.label}`} disabled={!navigationReady || openingDestination}
    onPress={() => void openNavigationDestination(destination)} />) : undefined;
  const composer = <View style={{ gap: 8, minHeight: 0, flexShrink: 1, width: '100%', maxWidth: presentation.expanded ? 720 : 440, alignSelf: 'center' }}>
    {!presentation.expanded && activeInput ? <ControlButton title="Open requested details" onPress={expandConversation} /> : null}
    {!presentation.expanded && hasCompactPreview ? <CompactConversation preview={preview} onExpand={expandConversation}
      onCopy={copySnapshot ? () => void copyResponse() : undefined} copyState={currentCopyState}
      restoreFocus={restoreMiniFocus} attention={attention} pending={pending} showReplyMark={hasAnswerPreview && !working && !busy} /> : null}
    {!presentation.expanded && navigationReady && latestNavigation ? latestNavigation.destinations.length > 1
      ? <ControlButton title="Choose a screen" onPress={expandConversation} /> : navigationButtons : null}
    <ConversationComposer value={question} onChange={setQuestion} locked={locked} sendDisabled={!canSendQuestion(question)} busy={busy} working={working} presentation={presentation.mode}
      stopAvailable={awaiting} stopDisabled={stopDisabled} status={composerStatus} onStop={() => void cancelRun()} loading={loadingConversation}
      onExpand={!presentation.expanded && !hasCompactPreview && !activeInput ? expandConversation : undefined} restoreOpenFocus={restoreMiniFocus}
      onSend={sendQuestion} />
  </View>;
  return <AssistantFrame canvas maxWidth={720} footer={composer} footerPadding={16} footerSeparator={false} onCompactHeightChange={onCompactHeightChange}>
    <View style={{ flex: presentation.expanded ? 1 : 0, minHeight: 0, display: presentation.expanded ? 'flex' : 'none' }} accessibilityElementsHidden={!presentation.expanded} importantForAccessibility={presentation.expanded ? 'auto' : 'no-hide-descendants'}>
    <ConversationToolbar onHistory={() => setHistory(true)} onNew={createConversation} historyDisabled={busy || inputBusy} newDisabled={locked} onCollapse={collapseConversation} copyControl={copyControl} availableWidth={presentation.frame.width} focusTitle={presentation.expanded && replyFocus === 'full' ? () => setReplyFocus(null) : undefined} />
    <ConversationCanvas visible={presentation.active && presentation.expanded} historyOpen={history} historyDismissal={historyDismissal} state={{ threadId, latestId: runs.at(-1)?.id ?? '', status: runs.at(-1)?.status ?? '', reviewId: attention || reviewId }} reviewRef={attention ? warningRef : reviewRef} refreshing={detail.isRefetching || threads.isRefetching} onRefresh={() => { void refresh().catch(cause => setError(cause instanceof Error ? cause.message : 'The current conversation could not refresh.')); }}>
      {attention ? <View ref={warningRef} collapsable={false} style={{ gap: 8 }}>
      {accessPaused ? <View style={{ gap: 4 }}><Notice tone="warning" message={`Account preference could not be rechecked. Your conversation and unsent question are retained; new requests and decisions are paused.${preferenceError ? ` ${preferenceError}` : ''}`} /><ControlButton title="Retry access check" busy={preferenceRefreshing} onPress={onPreferenceRetry} /></View> : null}
      {!canSendRequest ? <Notice tone="warning" message={navigationSupported ? 'The AI provider is unavailable. You can still ask the Assistant to open a screen, review existing actions or view saved conversations.' : 'The configured AI provider or allowance is unavailable. Saved authorized conversations and existing action review remain available; new questions wait for the provider. Use campus tools directly meanwhile.'} /> : null}
      {missingLinked && selected === null && !pending ? <Notice tone="warning" message="The requested conversation is not in your current owned history. Choose an available conversation explicitly; another one has not been substituted." /> : null}
      {threads.isError ? <Empty title="Conversations could not load" message={threads.error.message} onRetry={() => void threads.refetch()} /> : null}
      {detail.isError ? <Empty title="Conversation could not load" message={detail.error.message} onRetry={() => void detail.refetch()} /> : null}
      {linkedRequest ? <View style={{ gap: 4 }}><Notice tone="warning" message={knownThreads.some(thread => thread.id === linkedRequest.id) ? 'A link requested another conversation. Your current conversation is retained until that selection is accepted.' : 'The linked conversation is not in the current owned history. Another conversation has not been substituted for it.'} /><ControlButton title="Open requested conversation" disabled={busy || !!pending || !!activeRun || awaiting || !knownThreads.some(thread => thread.id === linkedRequest.id)} onPress={() => void changeConversation(linkedRequest.id)} /><ControlButton title="Refresh conversations" busy={threads.isRefetching} onPress={() => void threads.refetch()} /></View> : null}
      {error ? <Notice tone="danger" message={error} /> : null}
      {pending ? <View style={{ gap: 8 }}><Notice tone="warning" message={pending.phase === 'accepted' ? 'This request was accepted. Finish secure local cleanup, then refresh its saved conversation. It will not be submitted again.' : pending.phase === 'creating' ? 'New conversation creation is unconfirmed. The question has not been sent. Refresh Conversations and explicitly choose where it belongs, or discard this unsent question.' : pending.kind === 'send' ? 'This request has an unconfirmed result. Retry only the same question and message key.' : 'This decision has an unconfirmed result. Retry the original decision to recover its recorded state.'} />{pending.phase === 'creating' ? <><ControlButton title="Refresh conversations" busy={busy || threads.isRefetching} onPress={() => { setHistory(true); void threads.refetch(); }} /><ControlButton title="Discard unsent question" kind="danger" disabled={busy} onPress={() => Alert.alert('Discard this unsent question?', 'No message was sent. An empty conversation may have been created. This removes only the local question preparation.', [{ text: 'Keep question', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => void resolveUnsent() }])} /></> : recoveryCanReplay ? <ControlButton title={pending.phase === 'accepted' ? 'Finish local recovery' : 'Retry original request'} busy={busy} disabled={pending.phase !== 'accepted' && (accessPaused || pending.kind === 'send' && !canSendQuestion(pending.question))} onPress={() => void perform(pending)} /> : <>
        <Notice message="Check the earlier conversation for the recorded outcome before asking again." />
        <ControlButton title="Check conversation and dismiss recovery" busy={busy} onPress={() => Alert.alert('Dismiss local recovery?', 'Earlier work may have reached the server. This refreshes the saved conversation and removes the local retry. It does not cancel any changes.', [
          { text: 'Keep recovery', style: 'cancel' }, { text: 'Check and dismiss', onPress: () => void dismissLocalRecovery() },
        ])} />
      </>}</View> : null}
      </View> : null}
      {detail.isError ? null : threadId && detail.isPending ? <Loading label="Loading conversation…" /> : runs.length ? runs.map((run, index) => <Run key={run.id} run={run} latest={index === runs.length - 1} reviewRef={run.action?.id === reviewId ? reviewRef : undefined} locked={busy || inputBusy || !!pending || accessPaused} onNavigate={onNavigate}
        inputForm={activeInput?.run_id === run.id ? <AssistantInputForm key={activeInput.input_id} request={activeInput} disabled={!inputAllowed} complete={completeInput} /> : undefined}
        navigationLinks={latestNavigation?.run_id === run.id ? navigationButtons : undefined}
        onDecision={(actionId, decision) => void perform({ kind: 'decision', threadId, actionId, decision })} />) : <ConversationEmpty />}
    </ConversationCanvas></View>
    <View pointerEvents="none" style={{ flex: presentation.expanded ? 0 : 1 }} />
    <ConversationHistory visible={presentation.active && history} onClose={() => setHistory(false)} onDismiss={() => setHistoryDismissal(value => value + 1)} threads={knownThreads} currentId={threadId} loading={threads.isPending} canSelect={!busy && (pending?.kind === 'send' && pending.phase === 'creating' || !pending && !activeRun && !awaiting)} onSelect={selectConversation}>
      <InfoDisclosure title="Assistant settings"><Facts items={[{ label: 'Provider', value: status.data.provider }, { label: 'Model', value: status.data.model || 'Not configured' }, { label: 'Connection', value: status.data.ready ? 'Configuration available' : 'Currently unavailable' }]} /><Text style={[styles.caption, { color: colors.muted }]}>Provider credentials and deployment limits are managed by the server. Availability is not proof of a successful answer.</Text><ControlButton title="Pro features & remembered preferences" onPress={() => { setHistory(false); onNavigate('/more/account'); }} /><ControlButton title="Connected apps" onPress={() => { setHistory(false); onNavigate('/more/connections'); }} /></InfoDisclosure>
    </ConversationHistory>
  </AssistantFrame>;
}

function CompactConversation({ preview, onExpand, onCopy, copyState, restoreFocus, attention, pending, showReplyMark }: {
  preview: ReturnType<typeof assistantCompactPresentation>; onExpand: () => void; onCopy?: () => void;
  copyState: ConversationCopyState; restoreFocus?: () => void; attention: string; pending: Pending | null; showReplyMark: boolean;
}) {
  const { mode, latest, action, chartSource } = preview;
  const chart = chartSource?.chart;
  let label: string | undefined;
  if (mode === 'attention') {
    if (pending) label = pending.phase === 'accepted' ? 'Request accepted. Open to finish recovery.' : 'Your request needs recovery. Tap to review.';
    else if (attention === 'access-check') label = 'Access check paused. Tap for details.';
    else if (attention === 'provider-unavailable') label = 'AI provider unavailable. Tap for details.';
    else label = 'Assistant needs your attention. Tap for details.';
  } else if (mode === 'review') {
    label = action?.status === 'pending' ? 'Review the proposed change.'
      : action?.status === 'executing' ? 'Verifying the result…' : 'Check the affected record.';
  }
  return <>
    {showReplyMark ? <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ alignSelf: 'flex-start', marginLeft: 16, marginBottom: -4 }}><AssistantMark size={20} /></View> : null}
    <ConversationBubble summary>
      {label !== undefined ? <CompactAnswer text={label} onExpand={onExpand} restoreFocus={restoreFocus} />
        : latest ? <AssistantReply run={latest} chart={chart} onExpand={onExpand} onCopy={onCopy} copyState={copyState} restoreFocus={restoreFocus} /> : null}
    </ConversationBubble>
  </>;
}

function Run({ run, latest, reviewRef, locked, inputForm, navigationLinks, onNavigate, onDecision }: { run: AgentRun; latest: boolean; reviewRef?: React.RefObject<React.ComponentRef<typeof View> | null>; locked: boolean; inputForm?: React.ReactNode; navigationLinks?: React.ReactNode; onNavigate: (href: string) => void; onDecision: (actionId: string, decision: 'confirm' | 'reject') => void }) {
  const chartSources = run.evidence.filter(source => source.chart), otherSources = run.evidence.filter(source => !source.chart);
  return <ConversationTurn question={run.question} latest={latest}>
    <AssistantReply run={run} chart={run.status !== 'running' && chartSources.length === 1 ? chartSources[0]!.chart : undefined} />
    {inputForm}
    {navigationLinks}
    <PublicWebSources sources={run.public_web_sources} />
    {chartSources.map(source => <AssistantReport key={source.id} source={source} showChart showSource onNavigate={onNavigate} />)}
    {run.status === 'failed' ? <Notice tone="warning" message="The request stopped. No action was automatically retried." /> : null}
    {run.action ? <View ref={reviewRef} collapsable={false}><ActionReview action={run.action} locked={locked} onNavigate={onNavigate} onDecision={onDecision} /></View> : null}
    {otherSources.length ? <InfoDisclosure title={otherSources.length === 1 ? 'Source checked' : `${otherSources.length} sources checked`}>{otherSources.map(source => <AssistantReport key={source.id} source={source} showSource onNavigate={onNavigate} />)}</InfoDisclosure> : null}
  </ConversationTurn>;
}

function PublicWebSources({ sources, compact = false }: { sources?: readonly AgentPublicWebSource[]; compact?: boolean }) {
  const [error, setError] = useState(false);
  if (!sources?.length) return null;
  return <View style={{ gap: 4 }}>
    {sources.map(source => <CampusA2uiSurface key={source.id} catalog={ASSISTANT_A2UI_CATALOG}
      messages={assistantPublicWebSourceMessages(source, compact)} onAction={event => {
        const url = assistantPublicWebSourceSelected(event, source);
        if (url) { setError(false); void Linking.openURL(url).catch(() => setError(true)); }
      }} />)}
    {error ? <Notice tone="warning" message="The public page could not be opened." /> : null}
  </View>;
}

type ConversationCopyState = 'idle' | 'copying' | 'copied' | 'failed';
function AssistantReply({ run, chart, onExpand, onCopy, copyState, restoreFocus }: {
  run: AgentRun; chart?: AgentChartData; onExpand?: () => void; onCopy?: () => void; copyState?: ConversationCopyState; restoreFocus?: () => void;
}) {
  const answer = assistantRunAnswer(run);
  const messages = useMemo(() => assistantReplyMessages(run.id, answer), [run.id, answer]);
  return <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} messages={messages} onAction={() => {}}
    renderAssistantText={text => onExpand ? <CompactAnswer text={text} chart={chart} onExpand={onExpand} onCopy={onCopy} copyState={copyState} restoreFocus={restoreFocus} /> : <AssistantAnswer text={text} chart={chart} />}/>;
}

function AssistantReport({ source, showChart = false, showSource = false, compact = false, onNavigate }: {
  source: AgentSource; showChart?: boolean; showSource?: boolean; compact?: boolean; onNavigate: (href: string) => void;
}) {
  const messages = useMemo(() => assistantReportMessages(source.id, { chart: showChart, source: showSource }), [source.id, showChart, showSource]);
  return <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} messages={messages}
    onAction={event => { if (assistantReportSourceSelected(event, source.id) && isInternalHref(source.href)) onNavigate(source.href); }}
    renderReport={(component, sourceId, onOpen) => {
      if (sourceId !== source.id) return null;
      if (component === 'ReportChart') return source.chart ? <AssistantChart chart={source.chart} compact={compact} /> : null;
      return <ConversationSource source={source} title={source.chart ? assistantSourceLabel(source.chart.title) : source.title} onNavigate={onOpen} />;
    }} />;
}

function AssistantActionRecord({ action, onNavigate }: { action: AgentAction; onNavigate: (href: string) => void }) {
  const target = action.receipt?.href ?? action.href;
  if (!isInternalHref(target)) return null;
  return <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG}
    messages={assistantActionRecordMessages(action.id, action.status === 'succeeded' ? 'Verify in campus record' : 'Open affected screen')}
    onAction={event => { if (assistantActionRecordSelected(event, action.id)) onNavigate(target); }} />;
}

function AssistantChart({ chart, compact = false }: { chart: AgentChartData; compact?: boolean }) {
  const { colors } = useTheme(), segments = assistantLineSegments(chart), palette = [colors.action, colors.positive, colors.warning, colors.danger, colors.muted];
  const kind = assistantChartKind(chart);
  const points = assistantChartDisplayPoints(chart, kind, compact);
  const maximum = chart.unit === 'percent' ? 100 : Math.max(1, ...chart.points.map(point => point.value ?? 0)), total = chart.points.reduce((sum, point) => sum + (point.value ?? 0), 0), circumference = Math.PI * 84;
  let offset = 0;
  const accessible = `${chart.title}. ${chart.scope}. ${chart.from} to ${chart.to}. ${points.map(point => `${point.label}: ${assistantChartValue(point.value, chart.unit)}`).join('; ')}.`;
  return <View style={{ gap: 12, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16 }}>
    <Text accessibilityRole="header" aria-level={3} style={[styles.chartTitle, { color: colors.ink }]}>{chart.title}</Text><Text style={[styles.caption, { color: colors.muted }]}>{chart.scope}{'\n'}{chart.from} – {chart.to}</Text>
    {kind === 'line' ? <View accessible accessibilityLabel={accessible}><Svg accessible={Platform.OS === 'web' ? undefined : false} aria-hidden={Platform.OS === 'web' ? true : undefined} width="100%" height={compact ? 96 : 140} viewBox="0 0 300 130" preserveAspectRatio="none"><Polyline points="12,108 288,108" stroke={colors.border} fill="none" />{segments.filter(segment => segment.length > 1).map((segment, index) => <Polyline key={index} points={segment.map(point => `${point.x},${point.y}`).join(' ')} fill="none" stroke={colors.action} strokeWidth={2.5} />)}{segments.flat().map(point => <Circle key={point.index} cx={point.x} cy={point.y} r={3} fill={colors.action} />)}</Svg><Text style={[styles.caption, { color: colors.muted }]}>Gaps mean no recorded reading.</Text></View>
      : kind === 'donut' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, alignItems: 'center' }}><View accessible accessibilityLabel={accessible}><Svg accessible={Platform.OS === 'web' ? undefined : false} aria-hidden={Platform.OS === 'web' ? true : undefined} width={128} height={128} viewBox="0 0 110 110"><Circle cx={55} cy={55} r={42} fill="none" stroke={colors.border} strokeWidth={12} />{total > 0 ? chart.points.map((point, index) => { const length = (point.value ?? 0) / total * circumference, start = offset; offset += length; return length ? <Circle key={index} cx={55} cy={55} r={42} fill="none" stroke={palette[index % palette.length]} strokeWidth={12} strokeDasharray={`${length} ${circumference - length}`} strokeDashoffset={-start} transform="rotate(-90 55 55)" /> : null; }) : null}</Svg></View><View style={{ flex: 1, minWidth: 130, gap: 8 }}>{chart.points.map((point, index) => <View key={index} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette[index % palette.length] }} /><Text style={[styles.caption, { color: colors.ink, flex: 1 }]}>{point.label}</Text><Text style={[styles.caption, { color: colors.ink }]}>{assistantChartValue(point.value, chart.unit)}</Text></View>)}</View></View>
        : <View style={{ gap: compact ? 8 : 12 }}>{points.map((point, index) => <View key={index} accessible accessibilityLabel={`${point.label}: ${assistantChartValue(point.value, chart.unit)}. ${point.detail}`} style={{ gap: 6 }}><View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}><Text style={[styles.caption, { color: colors.ink, flex: 1 }]}>{point.label}</Text><Text style={[styles.caption, { color: colors.ink, fontWeight: '600' }]}>{assistantChartValue(point.value, chart.unit)}</Text></View><View style={{ height: 7, borderRadius: 4, backgroundColor: colors.row }}>{point.value !== null ? <View style={{ height: 7, borderRadius: 4, width: `${point.value / maximum * 100}%`, backgroundColor: colors.action }} /> : null}</View></View>)}</View>}
    {points.length < chart.points.length ? <Text style={[styles.caption, { color: colors.muted }]}>Showing {points.length} of {chart.shown} available readings. Open the full conversation for data and method.</Text> : null}
    {chart.shown < chart.total ? <Text style={[styles.caption, { color: colors.muted }]}>Showing {chart.shown} of {chart.total}; this is a partial view.</Text> : null}
    {chart.kind === 'donut' && kind !== 'donut' ? <Text style={[styles.caption, { color: colors.muted }]}>This partition is incomplete; values are shown without implying a complete whole.</Text> : null}
    {compact ? <Text style={[styles.caption, { color: colors.muted }]}>{chart.note}</Text> : <Disclosure title="Data and method"><Text selectable style={[styles.caption, { color: colors.muted }]}>{chart.note}</Text>{chart.points.map((point, index) => <Row key={index} title={point.label} status={assistantChartValue(point.value, chart.unit)} detail={point.detail} />)}</Disclosure>}
  </View>;
}
function ActionReview({ action, locked, onNavigate, onDecision }: { action: AgentAction; locked: boolean; onNavigate: (href: string) => void; onDecision: (actionId: string, decision: 'confirm' | 'reject') => void }) {
  const { colors } = useTheme();
  const pending = action.status === 'pending', expired = Date.parse(action.expires_at) <= Date.now(), preview = action.preview;
  const assignment = action.capability === 'submit_assignment';
  const assignmentPreview = action.assignment_preview;
  const reviewComplete = !assignment || !!assignmentPreview;
  const affectedRecord = action.input.id ? action.labels[action.input.id] : undefined;
  const summary = useMemo(() => [
    ...(affectedRecord ? [{ label: 'Affected record', value: affectedRecord }] : []),
    ...Object.entries(action.input.body ?? {}).filter(([key]) => !['expected_revision', 'basis_id'].includes(key))
      .map(([key, value]) => ({ label: assistantReviewFieldLabel(key), value: formatAssistantReviewValue(value,key,action.reference_paths ?? [],action.labels) })),
  ], [action.input.body, action.labels, action.reference_paths, affectedRecord]);
  return <View style={[styles.review, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <View style={{ gap: 4 }}><Text style={[styles.caption, { color: colors.muted }]}>{pending ? 'Review required' : action.status === 'succeeded' ? 'Recorded change' : label(action.status)}</Text><Text accessibilityRole="header" aria-level={3} style={[styles.chartTitle, { color: colors.ink }]}>{action.title}</Text>{action.contract?.summary ? <Text style={[styles.caption, { color: colors.muted }]}>{action.contract.summary}</Text> : null}</View>
    {pending ? <>{assignment ? assignmentPreview ? <>
      <Facts items={[{label:'Assignment',value:assignmentPreview.title},{label:'Saved revision',value:String(assignmentPreview.revision)},
        ...assignmentPreview.files.map(file=>({label:'Attachment',value:`${file.original_name} (${file.size_bytes.toString()} bytes)`}))]} />
      {assignmentPreview.response ? <Text selectable style={[styles.body,{ color:colors.ink }]}>{assignmentPreview.response}</Text> : null}
    </> : <Notice tone="warning" message="The exact saved work is unavailable for review. Dismiss this proposal and check your current assignment." /> : preview ? <>
      <Text style={[styles.body, { color: colors.ink, fontWeight: '600' }]}>{[preview.student, preview.class_name].filter(Boolean).join(' · ') || 'Attendance register'}</Text>
      <Facts items={[{ label: 'Date', value: preview.date }, ...(preview.reason ? [{ label: 'Reason', value: preview.reason }] : []), ...(preview.remarks !== undefined ? [{ label: 'Remarks', value: preview.remarks || 'None' }] : [])]} />
      {preview.previous_status !== undefined || preview.status !== undefined ? <View accessibilityLabel={`Proposed attendance change: ${label(preview.previous_status ?? 'not_marked')} to ${label(preview.status ?? 'not_marked')}`} style={[styles.change, { backgroundColor: colors.row }]}><View style={{ flex: 1, minWidth: 90, gap: 4 }}><Text style={[styles.caption, { color: colors.muted }]}>Current</Text><Text style={[styles.body, { color: colors.ink, fontWeight: '600' }]}>{label(preview.previous_status ?? 'not_marked')}</Text></View><Text style={[styles.body, { color: colors.muted }]}>→</Text><View style={{ flex: 1, minWidth: 90, gap: 4 }}><Text style={[styles.caption, { color: colors.muted }]}>After confirmation</Text><Text style={[styles.body, { color: colors.ink, fontWeight: '600' }]}>{label(preview.status ?? 'not_marked')}</Text></View></View> : null}
      {preview.records ? <View style={{ gap: 8 }}><Text style={[styles.caption, { color: colors.muted }]}>{preview.records.length} {preview.records.length === 1 ? 'student' : 'students'}</Text>{preview.records.map((record, index) => <View key={`${record.student}:${index}`} style={[styles.reviewRecord, { borderColor: colors.border }]}><View style={{ flex: 1, gap: 4 }}><Text style={[styles.body, { color: colors.ink }]}>{record.student}</Text>{record.remarks ? <Text style={[styles.caption, { color: colors.muted }]}>{record.remarks}</Text> : null}</View><Text style={[styles.caption, { color: colors.ink, fontWeight: '600', flexShrink: 1 }]}>{label(record.status ?? 'not_marked')}</Text></View>)}</View> : null}
      <Text style={[styles.caption, { color: colors.muted }]}>{preview.register_note}</Text>
    </> : <Facts items={summary} />}
      <Notice tone={expired ? 'warning' : 'info'} message={expired ? 'This preview has expired. Ask for a fresh preview before changing the record.' : `Nothing has changed. This proposed change has not been confirmed. Expires ${new Date(action.expires_at).toLocaleTimeString()}.`} />
      <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} disabled={locked}
        messages={assistantDecisionMessages(action.id, action.contract?.confirmation_label ?? 'Confirm change', expired || !reviewComplete)}
        onAction={event => {
          const decision = assistantDecisionSelected(event, action.id, locked, Date.parse(action.expires_at) <= Date.now());
          if (decision === 'reject' || decision === 'confirm' && reviewComplete) onDecision(action.id, decision);
        }} />
    </> : action.receipt?.message ? <Notice tone={action.status === 'succeeded' ? 'success' : action.status === 'uncertain' ? 'warning' : 'info'} message={action.receipt.message} /> : <Notice message={action.status === 'executing' ? 'The server is verifying the result.' : action.status === 'uncertain' ? 'The result is uncertain. Verify the affected record before another attempt.' : 'Review the current record before requesting another change.'} />}
    <AssistantActionRecord action={action} onNavigate={onNavigate} />
    {action.receipt?.request_id ? <InfoDisclosure title="Action receipt"><Text selectable style={[styles.caption, { color: colors.ink }]}>{action.receipt.request_id}</Text>{action.receipt.completed_at ? <Text style={[styles.caption, { color: colors.muted }]}>{new Date(action.receipt.completed_at).toLocaleString()}</Text> : null}</InfoDisclosure> : null}
  </View>;
}

const styles = StyleSheet.create({
  chartTitle: { fontSize: 16, lineHeight: 23, fontWeight: '600' }, caption: { fontSize: 14, lineHeight: 21 }, body: { fontSize: 16, lineHeight: 25 },
  review: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 16, gap: 12 }, change: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16 }, reviewRecord: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
