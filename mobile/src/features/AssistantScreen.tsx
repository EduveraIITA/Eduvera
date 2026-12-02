import { useScreenExitGuard } from '../ui/BackNavigation';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import * as Crypto from 'expo-crypto';
import * as Clipboard from 'expo-clipboard';
import * as SecureStore from '../lib/device-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentAction, AgentChartData, AgentRun, AgentSource, AgentThread, AgentPublicWebSource } from '../../../packages/contracts/src/wire/features/assistant/agentApi';
import { ASSISTANT_EXECUTION_POLICY_VERSION, assistantPolicyHeaders, type AssistantBehaviorMode, type AssistantPolicyReference } from '../../../packages/contracts/src/assistant-execution-policy';
import type { AssistantPortal } from '../../../packages/contracts/src/wire/features/assistant/context';
import { WORKSPACE_UI_REVIEW_REQUEST_HEADER, selectWorkspaceUiReviewVersion, workspaceUiScopeMaterial, type UiCapabilityContext, type WorkspaceUiProtocolVersion } from '../../../packages/contracts/src/workspace-ui-v2';
import { useSession } from '../auth/SessionProvider';
import { assistantPerspective, assistantSelectedLearner } from '../lib/assistant-access';
import { ApiError, apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { isInternalHref } from '../lib/api-policy';
import { Button, Empty, Loading, Notice, PageBody, Row } from '../ui/components';
import { useTheme } from '../ui/theme';
import { Glass } from '../ui/Glass';
import { AssistantMark } from '../ui/AssistantMark';
import { useAssistantOperationContext, useAssistantPresentation } from '../ui/AssistantPresentation';
import { AssistantCommandStoppedBeforeDispatch, assistantDefinitiveRefusal, bindAssistantConversation, clearAssistantCommand, dispatchAssistantCommand, restoreAssistantCommand, type AssistantCommand } from '../lib/assistant-command';
import { assistantChartKind, assistantChartValue, assistantLineSegments, groupWorkspaceUiRuns, parseAssistantStatus, parseAssistantThread, parseAssistantThreads } from '../lib/assistant-policy';
import { assistantCampusNameAnswer, assistantCampusNameMessages, assistantInteriorSelectionAction, assistantInteriorSelectionMessages, assistantActionRecordMessages, assistantActionRecordSelected, assistantDecisionMessages, assistantDecisionSelected, assistantReportMessages, assistantReplyMessages, assistantReportSourceSelected, assistantPublicWebSourceMessages, assistantPublicWebSourceSelected } from '../lib/assistant-a2ui';
import { ASSISTANT_A2UI_CATALOG } from '../lib/campus-a2ui';
import { ControlButton, Disclosure, Facts, InfoDisclosure } from '../ui/DomainControls';
import { Alert } from '../ui/Alert';
import { AssistantAnswer, CompactAnswer, ConversationBubble, ConversationCanvas, ConversationComposer, ConversationEmpty, ConversationHistory, ConversationSource, ConversationToolbar, ConversationTurn, ResponseCopyControl } from './assistant/AssistantConversationUI';
import { assertAssistantWriteReady, assistantChartDisplayPoints, assistantCompactPresentation, assistantCompactText, assistantInline, assistantLinkedThreadRequest, assistantPreferenceState, assistantRunAnswer, assistantSourceLabel, prepareAssistantConversationChange } from './assistant/conversation-presentation';
import { assistantCopySnapshot, copyAssistantResponse } from './assistant/assistant-copy';
import { CampusA2uiSurface } from './campus/CampusA2uiSurface';
import { useCopilot } from '../ui/CopilotProvider';
import { useAssistantExecution } from '../ui/AssistantExecutionProvider';
import { copilotCallId, type InteriorCheckpoint, type InteriorTarget } from '../lib/copilot';
import { useWorkspaceUi, type WorkspaceUiLease } from '../ui/WorkspaceUiProvider';
import { exchangeWorkspaceUi, stopWorkspaceUiRun, workspaceUiHeaders } from '../lib/workspace-ui-exchange';
import { extractLegacyWorkspaceContext, negotiateWorkspaceUiV2, sameWorkspaceCapabilityState, selectWorkspaceUiProtocol } from '../lib/workspace-ui-negotiation';

type Props = { href: string; onNavigate: (href: string) => void; onCompactHeightChange?: (height: number) => void };
type Pending = AssistantCommand;
type StopTarget = { threadId: string; runId: string; binding?: string; policy?: AssistantPolicyReference; protocol?: WorkspaceUiProtocolVersion };
const modeChoices = [{ value: 'chat', label: 'Chat' }, { value: 'interactive', label: 'Interactive · opens mini' }, { value: 'read_only', label: 'Read-only' }] as const;
const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
type JournalEntry = { pending: Pending | null; busy: boolean; loading?: Promise<void>; listeners: Set<() => void> };
const journals = new Map<string, JournalEntry>();
function journalFor(key: string) { let value = journals.get(key); if (!value) { value = { pending: null, busy: false, listeners: new Set() }; journals.set(key, value); } return value; }
const notify = (entry: JournalEntry) => entry.listeners.forEach(listener => listener());

function reviewPlace(capability?: string) {
  if (capability === 'create_campus_workspace') return 'Your campuses';
  if (capability === 'acknowledge_diary') return 'Diary';
  if (capability === 'report_repair') return 'Repairs & maintenance';
  if (capability === 'submit_assignment') return 'Assignments';
  if (capability === 'review_report_cards') return 'Reports & remarks';
  return 'the owning workspace';
}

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
  const preference = useQuery({ queryKey: ['campus', scopeKey, '/api/v1/auth/pro-features/'], queryFn: ({ signal }) => apiFetch<{ enabled: boolean }>('/api/v1/auth/pro-features/', { signal }), enabled: presentation.active && status === 'authenticated', staleTime: 15_000, retry: false, refetchInterval: presentation.active ? 60_000 : false });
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
  const copilot = useCopilot();
  const workspaceUi = useWorkspaceUi();
  const [workspaceWork, setWorkspaceWork] = useState(false);
  const workspaceFlight = useRef<WorkspaceUiLease | undefined>(undefined);
  const { session: modes, state: mode, ready: modeReady, error: modePreferenceError } = useAssistantExecution();
  const presentationRef = useRef(presentation);
  presentationRef.current = presentation;
  const selectionEpoch = useRef(0);
  const interactiveSelection = useRef<{ threadId: string; entryToken: string; requestRevision: number; epoch: number; assertCurrent: () => void }>(null);
  const revealApp = () => {};
  const [replyFocus, setReplyFocus] = useState<'full' | 'mini' | null>(null);
  const [sendWork, setSendWork] = useState<'sending' | 'stopping' | null>(null);
  const stopFlight = useRef<((settled: boolean) => void) | null>(null);
  const cancelling = useRef(false);
  const accessPausedRef = useRef(accessPaused); accessPausedRef.current = accessPaused;
  const params = new URLSearchParams(href.split('?')[1] ?? ''), studentId = assistantSelectedLearner(portal, href);
  const scope = new URLSearchParams({ portal, ...(studentId ? { student_id: studentId } : {}) });
  const root = '/api/v1/agent';
  const status = useQuery({ queryKey: ['campus', scopeKey, `${root}/status?${scope}`], queryFn: async ({ signal }) => parseAssistantStatus(await apiFetch(`${root}/status?${scope}`, { signal })), enabled: presentation.active && sessionStatus === 'authenticated', retry: false });
  useAssistantPresentation({ available: status.data?.pro_features_enabled === false || status.error instanceof ApiError && [403, 404, 410].includes(status.error.status) ? false : undefined });
  // Provider availability gates new inference, not authorized retained history.
  const threads = useQuery({ queryKey: ['campus', scopeKey, `${root}/threads?${scope}`], queryFn: async ({ signal }) => parseAssistantThreads(await apiFetch(`${root}/threads?${scope}`, { signal })), enabled: presentation.active && sessionStatus === 'authenticated' && status.data?.pro_features_enabled === true, retry: false });
  const [selected, setSelected] = useState<string | null>(null), [question, setQuestion] = useState(''), [history, setHistory] = useState(false), [historyDismissal, setHistoryDismissal] = useState(0);
  const captureOperation = useAssistantOperationContext(JSON.stringify([href, portal, studentId, selected]));
  const [busy, setBusy] = useState(false), running = useRef(false);
  const [error, setError] = useState(''), [pending, setPending] = useState<Pending | null>(null), [journal, setJournal] = useState<string | null>(null);
  const incomingRequested = params.get('thread'), [requested, setRequested] = useState(incomingRequested);
  const [linkedRequest, setLinkedRequest] = useState<{ id: string; revision: number } | null>(null), observedRequest = useRef(presentation.requestRevision), attemptedRequest = useRef<number | null>(null);
  const knownThreads = threads.data?.threads ?? [];
  const linked = requested && knownThreads.some(thread => thread.id === requested) ? requested : '';
  const missingLinked = !!requested && !linked && threads.isSuccess;
  const threadId = pending ? pending.threadId : selected !== null ? selected : requested ? linked : knownThreads[0]?.id || '';
  const policySupported = status.data?.execution_policy_version === ASSISTANT_EXECUTION_POLICY_VERSION;
  const policySupportedRef = useRef(policySupported);
  policySupportedRef.current = policySupported;
  const workspaceVersions = useRef(status.data?.ui_capability_protocols);
  workspaceVersions.current = status.data?.ui_capability_protocols;
  const workspaceStepReceipts = useRef(status.data?.ui_step_receipt_protocols);
  workspaceStepReceipts.current = status.data?.ui_step_receipt_protocols;
  const workspaceReviewRequests = useRef(status.data?.ui_review_request_protocols);
  workspaceReviewRequests.current = status.data?.ui_review_request_protocols;
  const reference = modes.readReference(threadId);
  const recoveryCanReplay = !!pending && (pending.phase === 'accepted' || pending.kind === 'decision' && pending.decision === 'reject' ||
    !!pending.executionPolicy && JSON.stringify(pending.executionPolicy) === JSON.stringify(reference));
  const canConfirm = !!reference && mode.wanted === 'chat' && mode.policy?.mode === 'chat';
  useEffect(() => {
    if (!modeReady || !policySupported || !presentation.active || accessPaused || !threadId || mode.pending || mode.error || reference || mode.wanted === 'interactive') return;
    void modes.select({ threadId, mode: mode.wanted, presentation: presentation.mode, automatic: true }).catch(() => {});
  }, [modes, modeReady, policySupported, presentation.active, presentation.mode, accessPaused, threadId, mode.pending, mode.error, mode.wanted, reference]);
  const selectMode = async (next: AssistantBehaviorMode) => {
    if (!modeReady || !policySupported || !presentation.active || accessPaused || AppState.currentState !== 'active' ||
      next === 'interactive' && presentation.mode !== 'compact') return;
    if (threadId && modes.readReference(threadId, next)) return;
    const epoch = ++selectionEpoch.current;
    let target = threadId;
    try {
      const view = next === 'interactive' ? presentationRef.current.captureOperation() : undefined;
      const assertView = view && (() => {
        view();
        if (selectionEpoch.current !== epoch || presentationRef.current.mode !== 'compact') {
          throw new Error('Return to the original mini conversation before enabling Interactive.');
        }
      });
      if (!target && next === 'interactive') {
        const assertCurrent = captureOperation();
        void modes.select({ threadId: '', mode: next, presentation: 'compact' });
        const created = await apiFetch<{ id: string }>(`${root}/threads`, { method: 'POST', body: JSON.stringify({ portal, ...(studentId ? { student_id: studentId } : {}) }) });
        assertCurrent();
        if (selectionEpoch.current !== epoch || modes.read().wanted !== 'interactive' || presentationRef.current.mode !== 'compact') return;
        if (!copilotCallId(created.id)) throw new Error('The conversation could not be verified.');
        target = created.id;
        setSelected(target);
        void threads.refetch();
      }
      await modes.select({ threadId: target, mode: next, presentation: presentationRef.current.mode,
        revoking: next !== 'interactive' && modes.read().wanted === 'interactive', assertView });
      if (target) void client.invalidateQueries({ queryKey: ['campus', scopeKey, 'assistant-thread', portal, studentId, target], exact: true });
    } catch (cause) {
      if (selectionEpoch.current === epoch) { modes.leaveInteractive(); setError(cause instanceof Error ? cause.message : 'Assistant mode could not be confirmed.'); }
    }
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') interactiveSelection.current = null;
    });
    return () => subscription.remove();
  }, []);
  useLayoutEffect(() => {
    const selection = interactiveSelection.current;
    if (!selection) return;
    if (!presentation.active || selection.threadId !== threadId || selection.entryToken !== presentation.entryToken || selection.requestRevision !== presentation.requestRevision ||
        selection.epoch !== selectionEpoch.current || accessPaused || !modeReady || !policySupported) {
      interactiveSelection.current = null;
      return;
    }
    if (presentation.mode !== 'compact') return;
    interactiveSelection.current = null;
    try { selection.assertCurrent(); } catch { return; }
    void selectMode('interactive');
  });
  const detail = useQuery({ queryKey: ['campus', scopeKey, 'assistant-thread', portal, studentId, threadId],
    queryFn: async ({ signal }) => parseAssistantThread(await apiFetch(`${root}/threads/${encodeURIComponent(threadId)}`, {
      signal, headers: { [WORKSPACE_UI_REVIEW_REQUEST_HEADER]: selectWorkspaceUiReviewVersion(status.data?.ui_review_request_protocols) ?? '1' },
    }), threadId),
    enabled: presentation.active && sessionStatus === 'authenticated' && !!threadId && status.data?.pro_features_enabled === true,
    retry: false, staleTime: 5_000,
    refetchInterval: query => !presentation.active ? false : query.state.data?.runs.some(run => run.status === 'running' || run.action?.status === 'executing') ? 1500 : query.state.data?.runs.some(run => run.action?.status === 'pending') ? 10_000 : false,
  });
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
  const rawRuns = detail.data?.runs;
  const runs = useMemo(() => groupWorkspaceUiRuns(rawRuns ?? []), [rawRuns]);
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
  async function stopOwnedRun(target: StopTarget, assertCurrent: () => void) {
    assertCurrent();
    if (target.binding) {
      try { await stopWorkspaceUiRun((path, init) => apiFetch(path, { ...init, headers: { ...init?.headers, ...(target.policy ? assistantPolicyHeaders(target.policy) : {}) } }), target.threadId, target.runId, target.binding, target.protocol); assertCurrent(); return; }
      catch (error) { if (!(error instanceof ApiError && error.status === 404)) throw error; }
    }
    assertCurrent();
    const value = await apiFetch<{ cancelled: boolean; outcome?: 'prevented' | 'dispatch_committed' | 'settled' }>(`${root}/threads/${encodeURIComponent(target.threadId)}/runs/${encodeURIComponent(target.runId)}/cancel`, { method: 'POST', body: '{}', ...(target.policy ? { headers: assistantPolicyHeaders(target.policy) } : {}) });
    assertCurrent();
    if (typeof value?.cancelled !== 'boolean') throw new Error('Cancellation was not confirmed. Refresh the original request.');
    if (value.outcome === 'dispatch_committed') setError('This change may already be in progress. The app result will appear here.');
  }
  function showStopError(cause: unknown, assertCurrent: () => void) {
    try { assertCurrent(); } catch { return; }
    setError(cause instanceof Error ? cause.message : 'Cancellation was not confirmed. Refresh before trying again.');
  }
  const activeInteractive = presentation.mode === 'compact' && !!reference && modes.permitsInteractive(reference);
  const localPhase = copilot.pending?.threadId === threadId || copilot.detail?.threadId === threadId ? copilot.activity?.phase : undefined;
  const interiorSelection = activeInteractive && copilot.interiorSelection?.threadId === threadId ? copilot.interiorSelection : null;
  const localWork = workspaceWork || localPhase === 'preparing' || localPhase === 'applying' || !!interiorSelection?.submitting;
  const focusedPreview = assistantCompactPresentation(runs, { attention: false, loading: false });
  const warningRef = useRef<React.ComponentRef<typeof View>>(null), reviewRef = useRef<React.ComponentRef<typeof View>>(null), reviewId = focusedPreview.mode === 'review' ? focusedPreview.action?.id ?? '' : '';
  const awaiting = runs.some(run => run.action?.status === 'pending' || run.action?.status === 'executing');
  const workspaceReview = runs.findLast(run => run.action?.review_location === 'workspace' && run.action.status === 'pending')?.action;
  const workspaceReviewPlace = reviewPlace(workspaceReview?.capability);
  const webAvailable = status.data?.public_web_available === true;
  const canSendRequest = status.data?.ready === true || webAvailable;
  const locked = !presentation.active || !modeReady || !policySupported || !!mode.pending || !!mode.error || !!threadId && !reference || accessPaused || busy || !!pending || !journal || !!activeRun || localWork || awaiting || !canSendRequest || status.data?.pro_features_enabled !== true || threads.isPending || threads.isError || !!threadId && (detail.isPending || detail.isError) || missingLinked && selected === null;
  const conversationChange = useRef({ source: '', question: '', newBlocked: true, historyBlocked: true, knownIds: [] as string[] }), conversationPrompt = useRef(false);
  conversationChange.current = { source: JSON.stringify([scopeKey, href, portal, studentId, threadId]), question, newBlocked: locked, historyBlocked: busy || !!pending || !!activeRun || localWork || awaiting, knownIds: knownThreads.map(thread => thread.id) };
  useScreenExitGuard({ blocked: busy, dirty: !!question.trim() && !pending, draftSignature: JSON.stringify([href, portal, studentId, threadId, question, pending?.kind === 'send' ? pending.clientId : pending?.kind === 'decision' ? pending.actionId : null]), title: 'Leave this assistant question?', message: 'The unsent question will be lost. Saved conversations stay available.', onLeave: () => setQuestion('') });
  const refresh = async () => { await Promise.all([status.refetch({ throwOnError: true }), threads.refetch({ throwOnError: true }), ...(threadId ? [detail.refetch({ throwOnError: true })] : [])]); };
  function followWorkspace(target: StopTarget & { binding: string }, lease: WorkspaceUiLease, context?: UiCapabilityContext) {
    const verify = captureApiContext().assertCurrent;
    const queryKey = ['campus', scopeKey, 'assistant-thread', portal, studentId, target.threadId];
    const refreshThread = () => { void client.invalidateQueries({ queryKey, exact: true }).catch(() => {}); };
    const originalFetch: typeof apiFetch = (path, init) => {
      verify();
      return apiFetch(path, { ...init, headers: { ...init?.headers, ...(target.policy ? assistantPolicyHeaders(target.policy) : {}) } });
    };
    let stopAcknowledgement: Promise<void> | undefined;
    let reviewHandoff: (() => void) | undefined;
    const confirmStop = () => stopAcknowledgement ??= stopWorkspaceUiRun(originalFetch, target.threadId, target.runId, target.binding, target.protocol);
    const stop = () => {
      if (workspaceFlight.current !== lease) return;
      copilot.retire();
      void confirmStop().catch(error => showStopError(error, verify)).finally(refreshThread).catch(() => {});
    };
    workspaceFlight.current = lease;
    setWorkspaceWork(true);
    lease.signal.addEventListener('abort', stop, { once: true });
    if (lease.signal.aborted) stop();
    const exchange = {
      threadId: target.threadId, rootId: target.runId, binding: target.binding, signal: lease.signal,
      fetch: (path: string, init?: RequestInit) => {
        verify();
        if (!target.policy || !modes.permitsInteractive(target.policy)) throw new Error('Interactive mode ended.');
        return originalFetch(path, init);
      },
      async reportHistorical(path: string, init: RequestInit) {
        try {
          await confirmStop();
          await originalFetch(path, init);
        } catch {
          try { verify(); setError('The workspace result could not be recorded. Check the current screen.'); } catch {}
        }
      },
      onFirstCommand() { copilot.retire({ reportStop: false }); },
      refresh: refreshThread,
    };
    const run = async () => {
      if (context?.stepReceipts === '2') {
        const hash = (material: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, material);
        const scope = await hash(workspaceUiScopeMaterial(context.policy));
        return exchangeWorkspaceUi({ ...exchange, protocol: '2', stepReceipts: context.stepReceipts, policy: context.policy, hash,
          reviewRequests: context.reviewRequests, onReviewCreated: handoff => { reviewHandoff = handoff; },
          prepare: command => target.policy && modes.permitsInteractive(target.policy)
            ? workspaceUi.prepareCapabilityStep(command, lease, scope, studentId, context.reviewRequests) : undefined });
      }
      return exchangeWorkspaceUi({ ...exchange, protocol: target.protocol,
        execute: command => target.policy && modes.permitsInteractive(target.policy)
          ? workspaceUi.execute(command, lease) : Promise.resolve({ id: command.id, status: 'stopped' }) });
    };
    void run().catch(error => {
      if (!lease.signal.aborted) { stop(); showStopError(error, verify); }
    }).finally(() => {
      lease.signal.removeEventListener('abort', stop);
      refreshThread();
      if (workspaceFlight.current === lease) {
        workspaceFlight.current = undefined;
        setWorkspaceWork(false);
        if (!lease.signal.aborted) reviewHandoff?.();
      }
    }).catch(() => {});
  }
  async function perform(command: Pending) {
    if (!presentation.active || !journal || running.current || accessPaused && command.phase !== 'accepted' || !status.data?.pro_features_enabled || command.kind === 'send' && command.phase !== 'accepted' && !canSendRequest) return;
    if (command.phase !== 'accepted' && command.kind === 'decision' && command.decision === 'confirm' && !canConfirm) return;
    const entry = journalFor(journal); if (entry.busy) return;
    if (entry.pending && JSON.stringify(entry.pending) !== JSON.stringify(command)) { setError('Recover the exact earlier assistant request before another action.'); return; }
    entry.busy = true; notify(entry); running.current = true; setError('');
    const recovering = entry.pending !== null, progress = { dispatched: false, accepted: command.phase === 'accepted', cleared: false };
    const retained = (value: Pending | null) => { entry.pending = value; notify(entry); };
    let assertCurrent: (() => void) | undefined;
    let runTarget: StopTarget | undefined, stopRequested = false, settledRun = false, cancellation: Promise<void> | undefined;
    let followAfterCleanup: (() => void) | undefined;
    const cancelWhenReady = () => {
      if (!stopRequested || settledRun || !runTarget || !assertCurrent || cancellation || !progress.dispatched && !recovering) return;
      const verify = assertCurrent;
      cancellation = stopOwnedRun(runTarget, verify).catch(cause => showStopError(cause, verify));
    };
    const confirming = command.kind === 'decision' && command.decision === 'confirm' && command.phase !== 'accepted'
      ? runs.find(run => run.action?.id === command.actionId) : undefined;
    if (confirming) runTarget = { threadId: command.threadId, runId: confirming.id };
    if (command.kind === 'send' && command.phase !== 'accepted' || confirming) {
      stopFlight.current = settled => { stopRequested = true; settledRun = settled; setSendWork('stopping'); cancelWhenReady(); };
      setSendWork('sending');
    }
    try {
      assertCurrent = captureOperation();
      const assertInteractive = (policy: AssistantPolicyReference) => {
        assertCurrent?.();
        if (stopRequested) throw new AssistantCommandStoppedBeforeDispatch();
        assertAssistantWriteReady(accessPausedRef.current);
        if (!modes.permitsInteractive(policy) || presentationRef.current.mode !== 'compact' || AppState.currentState !== 'active') {
          throw new Error('Enable Interactive again from mini chat before sending.');
        }
      };
      const completed = await dispatchAssistantCommand({ command, assertCurrent, progress,
        retain: value => SecureStore.setItemAsync(journal, JSON.stringify(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
        retained,
        createThread: () => apiFetch<{ id: string }>(`${root}/threads`, { method: 'POST', body: JSON.stringify({ portal, ...(studentId ? { student_id: studentId } : {}) }) }),
        assertDispatch: (stage, value) => {
          if (stopRequested) throw new AssistantCommandStoppedBeforeDispatch();
          assertAssistantWriteReady(accessPausedRef.current);
          if (stage === 'create' || value.kind === 'decision' && value.decision === 'reject') return;
          if (!value.executionPolicy || JSON.stringify(value.executionPolicy) !== JSON.stringify(modes.readReference(value.threadId, value.behaviorMode))) {
            throw new Error('The Assistant mode changed before sending.');
          }
          if (value.behaviorMode === 'interactive') assertInteractive(value.executionPolicy);
          if (value.kind === 'send' && value.workspaceUiContext) {
            const context = value.workspaceUiContext;
            if (!workspaceVersions.current?.includes(context.version) || context.origin !== getApiOrigin() ||
              context.stepReceipts && !workspaceStepReceipts.current?.includes(context.stepReceipts) ||
              context.reviewRequests && !workspaceReviewRequests.current?.includes(context.reviewRequests)) {
              throw new Error('The Assistant capability server changed before sending.');
            }
            if (context.active && !sameWorkspaceCapabilityState(context.active, workspaceUi.activeCapability(context.active.owner.scope, studentId))) {
              throw new Error('The visible workspace changed before sending. Your question is retained.');
            }
          } else if (value.kind === 'send' && value.behaviorMode === 'interactive' && (value.workspaceBinding || value.uiContext) &&
            !workspaceVersions.current?.includes('1')) {
            throw new Error('The server does not support the original app-control protocol.');
          }
        },
        prepare: async value => {
          if (value.kind === 'decision' && value.decision === 'reject') return value;
          if (!policySupportedRef.current || !value.behaviorMode) throw new Error('This request needs a confirmed Assistant mode.');
          const current = () => modes.readReference(value.threadId, value.behaviorMode);
          if (value.executionPolicy) {
            if (JSON.stringify(value.executionPolicy) !== JSON.stringify(current())) throw new Error('The original Assistant policy has ended. Check the saved conversation for its result.');
            if (!recovering && value.kind === 'send' && value.behaviorMode === 'interactive' && value.workspaceBinding &&
              selectWorkspaceUiProtocol(workspaceVersions.current) === '2') {
              const policy = value.executionPolicy;
              const stepReceipts = workspaceStepReceipts.current?.includes('2') ? '2' : undefined;
              const workspaceUiContext = await negotiateWorkspaceUiV2({ threadId: value.threadId, origin: getApiOrigin(), policy,
                stepReceipts, reviewRequests: stepReceipts ? selectWorkspaceUiReviewVersion(workspaceReviewRequests.current) : undefined,
                assertEligible: () => assertInteractive(policy),
                load: path => apiFetch(path, { headers: assistantPolicyHeaders(policy) }),
                hash: material => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, material),
                active: scope => workspaceUi.activeCapability(scope, studentId), legacy: value.uiContext,
              });
              const { uiContext: _legacy, ...exact } = value;
              return { ...exact, workspaceUiContext };
            }
            return value;
          }
          if (recovering || modes.read().wanted !== value.behaviorMode || value.behaviorMode === 'interactive') {
            throw new Error('The original Assistant policy could not be confirmed. Check the saved conversation.');
          }
          if (!current()) await modes.select({ threadId: value.threadId, mode: value.behaviorMode, presentation: presentationRef.current.mode, automatic: true });
          const exact = current();
          if (!exact) throw new Error('The Assistant mode could not be confirmed.');
          return { ...value, executionPolicy: exact };
        },
        dispatch: async value => {
          const policy = value.executionPolicy;
          if (value.kind === 'decision') return apiFetch(`${root}/threads/${encodeURIComponent(value.threadId)}/actions/${encodeURIComponent(value.actionId)}`, {
            method: 'POST', body: JSON.stringify({ decision: value.decision, ...(policy ? { execution_policy: policy } : {}) }),
          });
          copilot.cancelInteriorSelection(value.threadId);
          const interactive = !!policy && modes.permitsInteractive(policy) && presentationRef.current.mode === 'compact' && AppState.currentState === 'active';
          const capabilityContext = value.workspaceUiContext;
          const protocol = capabilityContext?.version ?? '1';
          const nativeContext = capabilityContext ? extractLegacyWorkspaceContext(capabilityContext) : value.uiContext;
          const lease = !recovering && interactive && nativeContext ? copilot.capture(nativeContext, policy) : undefined;
          const workspaceLease = !recovering && interactive && value.workspaceBinding ? workspaceUi.capture() : undefined;
          const { workflow_steps, building_selection, ...wireUiContext } = value.uiContext ?? {};
          const receipt = await apiFetch<{run_id?: string}>(`${root}/threads/${encodeURIComponent(value.threadId)}/messages`, {
            method:'POST',
            headers: {
              ...(interactive && workflow_steps ? { 'X-ThatCampus-Workflow-Steps': '1' } : {}),
              ...(interactive && building_selection ? { 'X-ThatCampus-Building-Selection': '1' } : {}),
              ...(interactive && value.workspaceBinding ? workspaceUiHeaders(value.workspaceBinding, protocol) : {}),
            },
            body:JSON.stringify({question:value.question,client_id:value.clientId,execution_policy:policy,
              ...(interactive && capabilityContext ? { ui_capability_context: capabilityContext }
                : interactive && value.uiContext ? { ui_context: wireUiContext } : {}) }),
          });
          assertCurrent?.();
          if (copilotCallId(receipt?.run_id)) {
            runTarget = { threadId: value.threadId, runId: receipt.run_id, protocol, ...(value.workspaceBinding ? { binding: value.workspaceBinding } : {}), ...(policy ? { policy } : {}) };
            if (stopRequested) cancelWhenReady();
            else {
              const accepted = runTarget;
              // The request journal still owns the originating screen. A route
              // action can change that screen before its accepted marker clears.
              followAfterCleanup = () => {
                if (!interactive || !policy || !modes.permitsInteractive(policy)) return;
                if (lease) copilot.follow({ id: accepted.runId, threadId: accepted.threadId, lease });
                if (workspaceLease && accepted.binding) followWorkspace({ ...accepted, binding: accepted.binding }, workspaceLease, capabilityContext);
              };
            }
          }
          return receipt;
        },
        clear: () => SecureStore.deleteItemAsync(journal),
      });
      assertCurrent();
      if (cancellation) await cancellation;
      if (completed.kind === 'send') {
        const conversationKey = ['campus', scopeKey, 'assistant-thread', portal, studentId, completed.threadId];
        // Owning workspace reads can initialize records. A conversation read
        // never forces an unrelated mounted domain to refresh.
        await Promise.all([client.invalidateQueries({ queryKey: conversationKey, exact: true }), threads.refetch()]);
      } else if (completed.decision === 'confirm') {
        await client.invalidateQueries({ queryKey: ['campus', scopeKey] });
      } else {
        await detail.refetch();
      }
      if (cancellation) await cancellation;
      assertCurrent();
      setSelected(completed.threadId); if (completed.kind === 'send') setQuestion('');
      if (!stopRequested) followAfterCleanup?.();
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
      stopFlight.current = null; setSendWork(null);
      entry.busy = false; notify(entry); running.current = false;
    }
  }
  async function changeConversation(target: string | null) {
    if (conversationPrompt.current) return;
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
        commit: () => { copilot.takeOver(); copilot.cancelInteriorSelection(threadId); setSelected(target ?? ''); if (target !== null) setRequested(target); setQuestion(''); setHistory(false); setLinkedRequest(current => current?.id === target ? null : current); },
      });
    } finally { conversationPrompt.current = false; }
  }
  function createConversation() { void changeConversation(null); }
  function selectConversation(id: string) {
    if (busy || running.current) return;
    // An ambiguous creation is an explicit binding of the exact retained
    // question/key, not a new conversation or a discard of that preparation.
    if (pending?.kind === 'send' && pending.phase === 'creating') { void resolveUnsent(id); return; }
    if (!pending && !activeRun && !localWork && !awaiting) void changeConversation(id);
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
  useEffect(() => {
    const observed=copilot.pending;
    if (!observed || observed.threadId!==threadId) return;
    if (accessPaused || !presentation.active || !activeInteractive) { copilot.takeOver(); return; }
    if (!workspaceWork && runs.some(run=>run.id===observed.id&&run.status!=='running'))
      copilot.inspect(observed.id, revealApp);
  },[copilot.pending,copilot.activity?.phase,presentation.active,accessPaused,activeInteractive,threadId,runs,copilot.inspect,workspaceWork]);
  useEffect(() => { if (accessPaused || !presentation.active) workspaceUi.takeOver(); }, [accessPaused, presentation.active, workspaceUi]);
  useEffect(() => () => { workspaceUi.takeOver(); }, [workspaceUi]);
  const buildingOpened = copilot.activity?.threadId === threadId &&
    copilot.activity.tool === 'open_campus_interiors' && copilot.activity.phase === 'applied';
  useEffect(() => {
    if (buildingOpened && presentation.active && !accessPaused) void detail.refetch();
  }, [buildingOpened, presentation.active, accessPaused, detail.refetch]);
  async function cancelRun() {
    if (!presentation.active || accessPaused || cancelling.current) return;
    copilot.cancelInteriorSelection(threadId);
    copilot.takeOver();
    if (workspaceFlight.current) { workspaceUi.takeOver(); return; }
    workspaceUi.takeOver();
    if (stopFlight.current) {
      const followedRun = copilot.pending?.threadId === threadId ? copilot.pending.id : undefined;
      stopFlight.current(!!followedRun && runs.some(run => run.id === followedRun && run.status !== 'running'));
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
  const campusDetail = activeInteractive && copilot.detail?.threadId === threadId ? copilot.detail : null;
  const localLabel = interiorSelection?.submitting ? 'Opening building' : localPhase === 'applying' ? copilot.activity?.label : undefined;
  const serverProgress = (activeRun ?? executingRun)?.progress?.trim().replace(/[.…]+$/u, '');
  const working = sendWork === 'stopping' || cancelling.current || mode.pending?.revoking ? 'Stopping…'
    : localLabel ? `${localLabel}…`
      : workspaceWork && workspaceReview ? 'Waiting for your confirmation…'
      : sendWork || activeRun || executingRun || localWork ? `${serverProgress && serverProgress !== 'Checking your request' ? serverProgress : sendWork ? 'Sending request' : 'Working on your request'}…` : undefined;
  const stopDisabled = accessPaused || sendWork === 'stopping' || cancelling.current
    || (!sendWork && !localWork && (busy || !!pending));
  const composerStatus = !policySupported ? 'Assistant mode enforcement needs a server update.'
    : modePreferenceError || mode.error || (mode.pending ? mode.pending.revoking ? 'Waiting for the server to confirm Stop.' : 'Confirming Assistant mode…' : undefined)
    || (accessPaused ? 'Access check paused. Your question is retained.'
    : pending ? 'Recover the earlier request before another question.'
      : awaiting ? 'Review the pending change before another question.'
        : copilot.activity?.phase === 'stopped' ? 'Workspace control ended.'
          : copilot.activity?.phase === 'blocked' ? copilot.activity.label
            : !status.data.ready ? webAvailable ? 'Public web is available. Try “Search the web for…”' : 'AI provider unavailable. Saved conversations remain available.' : undefined);
  const loadingConversation = !!threadId && detail.isPending || threads.isPending;
  const preview = assistantCompactPresentation(runs, { attention: !!attention, loading: loadingConversation });
  const hasAnswerPreview = preview.mode === 'answer' && !!preview.latest && preview.latest.status !== 'running'
    && assistantInline(assistantCompactText(assistantRunAnswer(preview.latest), preview.chartSource?.chart)).some(part => !!part.text.trim());
  const hasCompactPreview = preview.mode === 'attention' || preview.mode === 'review' || hasAnswerPreview;
  const compactPreviewCanExpand = hasCompactPreview && !interiorSelection && !workspaceReview;
  const expandConversation = () => {
    interactiveSelection.current = null;
    if (presentation.expand()) setReplyFocus('full');
  };
  const collapseConversation = () => {
    interactiveSelection.current = null;
    if (presentation.collapse()) setReplyFocus('mini');
  };
  const chooseFullMode = (value: AssistantBehaviorMode) => {
    interactiveSelection.current = null;
    if (value !== 'interactive') { void selectMode(value); return; }
    if (!presentation.expanded || !modeReady || !policySupported || accessPaused) return;
    let assertCurrent: () => void;
    try { assertCurrent = captureOperation(); } catch { return; }
    interactiveSelection.current = { threadId, entryToken: presentation.entryToken, requestRevision: presentation.requestRevision, epoch: ++selectionEpoch.current, assertCurrent };
    if (presentation.collapse()) setReplyFocus('mini');
    else interactiveSelection.current = null;
  };
  const restoreMiniFocus = replyFocus === 'mini' ? () => setReplyFocus(null) : undefined;
  const sendQuestion = () => {
    if (locked) return;
    const behaviorMode = modes.read().wanted, exact = modes.readReference(threadId, behaviorMode);
    if (behaviorMode === 'interactive' && (!exact || !modes.permitsInteractive(exact))) return;
    const workspaceAvailable = behaviorMode === 'interactive' && workspaceUi.available();
    const uiProtocol = workspaceAvailable ? selectWorkspaceUiProtocol(workspaceVersions.current)
      : behaviorMode === 'interactive' && workspaceVersions.current?.includes('1') ? '1' : undefined;
    const uiContext = uiProtocol ? copilot.context() : undefined;
    void perform({ kind: 'send', threadId, question: question.trim(), clientId: Crypto.randomUUID(), behaviorMode,
      ...(exact ? { executionPolicy: exact } : {}), ...(uiContext ? { uiContext } : {}),
      ...(uiProtocol && workspaceAvailable ? { workspaceBinding: Crypto.randomUUID() } : {}),
    });
  };
  const composer = <View style={{ gap: 8, minHeight: 0, flexShrink: 1, width: '100%', maxWidth: presentation.expanded ? 720 : 440, alignSelf: 'center' }}>
    {!presentation.expanded && workspaceReview ? <View style={{ gap: 4 }}>
      <Notice message={workspaceWork ? `Review this action in ${workspaceReviewPlace}.` : 'Dismiss this review before asking the Assistant to prepare it again.'} />
      <ControlButton title="Dismiss review" disabled={busy || !!pending || accessPaused} onPress={() => {
        if (workspaceFlight.current) void cancelRun();
        else void perform({ kind: 'decision', threadId, actionId: workspaceReview.id, decision: 'reject' });
      }} />
    </View> : null}
    {!presentation.expanded && compactPreviewCanExpand ? <CompactConversation preview={preview} onExpand={expandConversation}
      onCopy={copySnapshot ? () => void copyResponse() : undefined} copyState={currentCopyState}
      restoreFocus={restoreMiniFocus} attention={attention} pending={pending} showReplyMark={hasAnswerPreview && !working && !busy && !copilot.pointer} /> : null}
    {campusDetail ? <CampusNameDetail key={campusDetail.id} id={campusDetail.id} locked={!activeInteractive || busy || accessPaused || !!pending || !!activeRun}
      onAnswer={copilot.answerDetail} onUseForm={copilot.takeOver} /> : null}
    {interiorSelection && !interiorSelection.submitting ? <InteriorSelectionDetail
      key={interiorSelection.step_id} checkpoint={interiorSelection} error={interiorSelection.error}
      locked={!presentation.active || accessPaused || busy || !!pending || !!activeRun || localWork || awaiting}
      mapVisible={copilot.interiorMapActive && presentation.mode !== 'fullscreen'}
      onShowMap={() => { if (modes.permitsInteractive() && !copilot.interiorMapActive) onNavigate(copilot.interiorMapHref); }}
      onStop={() => copilot.cancelInteriorSelection(threadId, interiorSelection.step_id)}
      onSelect={selection => copilot.selectInteriorTarget(selection, interiorSelection.step_id, revealApp)} /> : null}
    <ConversationComposer value={question} onChange={setQuestion} locked={locked} busy={busy} working={working}
      stopDisabled={stopDisabled} status={composerStatus} onStop={() => void cancelRun()} loading={loadingConversation}
      onExpand={!presentation.expanded && !compactPreviewCanExpand ? expandConversation : undefined} restoreOpenFocus={restoreMiniFocus}
      modeControl={presentation.expanded ? { value: mode.pending ? undefined : reference ? mode.policy!.mode : !threadId && policySupported ? mode.wanted : undefined,
        pending: !!mode.pending, enabled: policySupported && modeReady && !accessPaused,
        options: modeChoices, onChange: chooseFullMode } : undefined}
      onSend={sendQuestion} />
  </View>;
  return <AssistantFrame canvas maxWidth={720} footer={composer} footerPadding={16} footerSeparator={false} onCompactHeightChange={onCompactHeightChange}>
    <View style={{ flex: presentation.expanded ? 1 : 0, minHeight: 0, display: presentation.expanded ? 'flex' : 'none' }} accessibilityElementsHidden={!presentation.expanded} importantForAccessibility={presentation.expanded ? 'auto' : 'no-hide-descendants'}>
    <ConversationToolbar onHistory={() => setHistory(true)} onNew={createConversation} historyDisabled={busy} newDisabled={locked} onCollapse={collapseConversation} copyControl={copyControl} availableWidth={presentation.frame.width} focusTitle={presentation.expanded && replyFocus === 'full' ? () => setReplyFocus(null) : undefined} />
    <ConversationCanvas visible={presentation.active && presentation.expanded} historyOpen={history} historyDismissal={historyDismissal} state={{ threadId, latestId: runs.at(-1)?.id ?? '', status: runs.at(-1)?.status ?? '', reviewId: attention || reviewId }} reviewRef={attention ? warningRef : reviewRef} refreshing={detail.isRefetching || threads.isRefetching} onRefresh={() => { void refresh().catch(cause => setError(cause instanceof Error ? cause.message : 'The current conversation could not refresh.')); }}>
      {attention ? <View ref={warningRef} collapsable={false} style={{ gap: 8 }}>
      {accessPaused ? <View style={{ gap: 4 }}><Notice tone="warning" message={`Account preference could not be rechecked. Your conversation and unsent question are retained; new requests and decisions are paused.${preferenceError ? ` ${preferenceError}` : ''}`} /><ControlButton title="Retry access check" busy={preferenceRefreshing} onPress={onPreferenceRetry} /></View> : null}
      {!canSendRequest ? <Notice tone="warning" message="The configured AI provider or allowance is unavailable. Saved authorized conversations and existing action review remain available; new questions wait for the provider. Use campus tools directly meanwhile." /> : null}
      {missingLinked && selected === null && !pending ? <Notice tone="warning" message="The requested conversation is not in your current owned history. Choose an available conversation explicitly; another one has not been substituted." /> : null}
      {threads.isError ? <Empty title="Conversations could not load" message={threads.error.message} onRetry={() => void threads.refetch()} /> : null}
      {detail.isError ? <Empty title="Conversation could not load" message={detail.error.message} onRetry={() => void detail.refetch()} /> : null}
      {linkedRequest ? <View style={{ gap: 4 }}><Notice tone="warning" message={knownThreads.some(thread => thread.id === linkedRequest.id) ? 'A link requested another conversation. Your current conversation is retained until that selection is accepted.' : 'The linked conversation is not in the current owned history. Another conversation has not been substituted for it.'} /><ControlButton title="Open requested conversation" disabled={busy || !!pending || !!activeRun || awaiting || !knownThreads.some(thread => thread.id === linkedRequest.id)} onPress={() => void changeConversation(linkedRequest.id)} /><ControlButton title="Refresh conversations" busy={threads.isRefetching} onPress={() => void threads.refetch()} /></View> : null}
      {error ? <Notice tone="danger" message={error} /> : null}
      {pending ? <View style={{ gap: 8 }}><Notice tone="warning" message={pending.phase === 'accepted' ? 'This request was accepted. Finish secure local cleanup, then refresh its saved conversation. It will not be submitted again.' : pending.phase === 'creating' ? 'New conversation creation is unconfirmed. The question has not been sent. Refresh Conversations and explicitly choose where it belongs, or discard this unsent question.' : pending.kind === 'send' ? 'This request has an unconfirmed result. Retry only the same question and message key.' : 'This decision has an unconfirmed result. Retry the original decision to recover its recorded state.'} />{pending.phase === 'creating' ? <><ControlButton title="Refresh conversations" busy={busy || threads.isRefetching} onPress={() => { setHistory(true); void threads.refetch(); }} /><ControlButton title="Discard unsent question" kind="danger" disabled={busy} onPress={() => Alert.alert('Discard this unsent question?', 'No message was sent. An empty conversation may have been created. This removes only the local question preparation.', [{ text: 'Keep question', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => void resolveUnsent() }])} /></> : recoveryCanReplay ? <ControlButton title={pending.phase === 'accepted' ? 'Finish local recovery' : 'Retry original request'} busy={busy} disabled={pending.phase !== 'accepted' && (accessPaused || pending.kind === 'send' && !canSendRequest)} onPress={() => void perform(pending)} /> : <>
        <Notice message="The original mode or view changed. Check the earlier conversation for its result." />
        <ControlButton title="Check conversation and dismiss recovery" busy={busy} onPress={() => Alert.alert('Dismiss local recovery?', 'Earlier work may have reached the server. This refreshes the saved conversation and removes the local retry. It does not cancel any changes.', [
          { text: 'Keep recovery', style: 'cancel' }, { text: 'Check and dismiss', onPress: () => void dismissLocalRecovery() },
        ])} />
      </>}</View> : null}
      </View> : null}
      {detail.isError ? null : threadId && detail.isPending ? <Loading label="Loading conversation…" /> : runs.length ? runs.map((run, index) => <Run key={run.id} run={run} latest={index === runs.length - 1} reviewRef={run.action?.id === reviewId ? reviewRef : undefined} locked={busy || !!pending || accessPaused} canConfirm={canConfirm} onNavigate={onNavigate}
        onDecision={(actionId, decision) => void perform({ kind: 'decision', threadId, actionId, decision,
          ...(decision === 'confirm' && reference ? { behaviorMode: 'chat', executionPolicy: reference } : {}),
        })} />) : <ConversationEmpty />}
    </ConversationCanvas></View>
    <View pointerEvents="none" style={{ flex: presentation.expanded ? 0 : 1 }} />
    <ConversationHistory visible={presentation.active && history} onClose={() => setHistory(false)} onDismiss={() => setHistoryDismissal(value => value + 1)} threads={knownThreads} currentId={threadId} loading={threads.isPending} canSelect={!busy && (pending?.kind === 'send' && pending.phase === 'creating' || !pending && !activeRun && !localWork && !awaiting)} onSelect={selectConversation}>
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

function Run({ run, latest, reviewRef, locked, canConfirm, onNavigate, onDecision }: { run: AgentRun; latest: boolean; reviewRef?: React.RefObject<React.ComponentRef<typeof View> | null>; locked: boolean; canConfirm: boolean; onNavigate: (href: string) => void; onDecision: (actionId: string, decision: 'confirm' | 'reject') => void }) {
  const chartSources = run.evidence.filter(source => source.chart), otherSources = run.evidence.filter(source => !source.chart);
  return <ConversationTurn question={run.question} latest={latest}>
    <AssistantReply run={run} chart={run.status !== 'running' && chartSources.length === 1 ? chartSources[0]!.chart : undefined} />
    <PublicWebSources sources={run.public_web_sources} />
    {chartSources.map(source => <AssistantReport key={source.id} source={source} showChart showSource onNavigate={onNavigate} />)}
    {run.status === 'failed' ? <Notice tone="warning" message="The request stopped. No action was automatically retried." /> : null}
    {run.action ? <View ref={reviewRef} collapsable={false}><ActionReview action={run.action} locked={locked} canConfirm={canConfirm} onNavigate={onNavigate} onDecision={onDecision} /></View> : null}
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

function CampusNameDetail({id,locked,onAnswer,onUseForm}:{id:string;locked:boolean;onAnswer:(id:string,name:string)=>Promise<boolean>;onUseForm:()=>void}) {
  const messages=useMemo(()=>assistantCampusNameMessages(id),[id]);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  return <View style={[styles.detailForm,{ borderColor:useTheme().colors.border }]}>
    <Glass material="assistant" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill,{borderRadius:20}]}/>
    <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} messages={messages} disabled={locked||busy}
      onValueChange={()=>{if(error)setError('');}} onAction={event=>{
        const name=assistantCampusNameAnswer(event,id);
        if(!name){setError('Enter a campus name.');return;}
        setBusy(true);setError('');
        void onAnswer(id,name).then(applied=>{if(!applied)setError('Enter the name in the campus form to continue.');}).finally(()=>setBusy(false));
      }}/>
    {error?<Notice tone="warning" message={error}/>:null}
    <ControlButton title="Use the campus form" disabled={busy} onPress={onUseForm}/>
  </View>;
}

function InteriorSelectionDetail({ checkpoint, mapVisible, locked, error, onShowMap, onSelect, onStop }: {
  checkpoint: InteriorCheckpoint; mapVisible: boolean; locked: boolean; error?: string;
  onShowMap: () => void; onSelect: (selection: InteriorTarget) => boolean; onStop: () => void;
}) {
  const { colors } = useTheme(), [notice, setNotice] = useState('');
  const messages = useMemo(() => assistantInteriorSelectionMessages(checkpoint, mapVisible), [checkpoint, mapVisible]);
  const warning = notice || error;
  return <View style={[styles.detailForm, { borderColor: colors.border }]}>
    <Glass material="assistant" pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { borderRadius: 20 }]} />
    <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} messages={messages} disabled={locked}
      onValueChange={() => setNotice('')} onAction={event => {
        const action = assistantInteriorSelectionAction(event, checkpoint);
        if (action?.kind === 'map') onShowMap();
        if (action?.kind === 'stop') onStop();
        if (action?.kind === 'select' && !onSelect(action.selection)) setNotice('Try selecting the building again.');
        if (action?.kind === 'missing') setNotice('Choose a building.');
      }} />
    {warning ? <Notice tone="warning" message={warning} /> : null}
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
function ActionReview({ action, locked, canConfirm, onNavigate, onDecision }: { action: AgentAction; locked: boolean; canConfirm: boolean; onNavigate: (href: string) => void; onDecision: (actionId: string, decision: 'confirm' | 'reject') => void }) {
  const { colors } = useTheme();
  const pending = action.status === 'pending', expired = Date.parse(action.expires_at) <= Date.now(), preview = action.preview;
  const workspace = action.review_location === 'workspace';
  const assignment = action.capability === 'submit_assignment' && !workspace;
  const assignmentPreview = action.assignment_preview;
  const reviewComplete = canConfirm && (!assignment || !!assignmentPreview);
  const summary = useMemo(() => Object.entries(action.input.body ?? {}).filter(([key]) => !['expected_revision', 'basis_id'].includes(key)).map(([key, value]) => ({ label: label(key), value: formatActionValue(value, action.labels) })), [action.input.body, action.labels]);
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
      {!expired && !canConfirm && !workspace ? <Notice message="Chat mode is required to confirm this change." /> : null}
      {workspace ? <>
        <Notice message={`Confirm this action in ${reviewPlace(action.capability)} during the original Interactive request.`} />
        <ControlButton title="Dismiss review" disabled={locked} onPress={() => onDecision(action.id, 'reject')} />
      </> : <CampusA2uiSurface catalog={ASSISTANT_A2UI_CATALOG} disabled={locked}
        messages={assistantDecisionMessages(action.id, action.contract?.confirmation_label ?? 'Confirm change', expired || !reviewComplete)}
        onAction={event => {
          const decision = assistantDecisionSelected(event, action.id, locked, Date.parse(action.expires_at) <= Date.now());
          if (decision === 'reject' || decision === 'confirm' && reviewComplete) onDecision(action.id, decision);
        }} />}
    </> : action.receipt?.message ? <Notice tone={action.status === 'succeeded' ? 'success' : action.status === 'uncertain' ? 'warning' : 'info'} message={action.receipt.message} /> : <Notice message={action.status === 'executing' ? 'The server is verifying the result.' : action.status === 'uncertain' ? 'The result is uncertain. Verify the affected record before another attempt.' : 'Review the current record before requesting another change.'} />}
    <AssistantActionRecord action={action} onNavigate={onNavigate} />
    {action.receipt?.request_id ? <InfoDisclosure title="Action receipt"><Text selectable style={[styles.caption, { color: colors.ink }]}>{action.receipt.request_id}</Text>{action.receipt.completed_at ? <Text style={[styles.caption, { color: colors.muted }]}>{new Date(action.receipt.completed_at).toLocaleString()}</Text> : null}</InfoDisclosure> : null}
  </View>;
}

function formatActionValue(value: unknown, labels: Record<string, string>): string {
  if (value === null || value === undefined) return 'Not set';
  if (Array.isArray(value)) return value.map(item => formatActionValue(item, labels)).join('\n');
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${label(key)}: ${formatActionValue(item, labels)}`).join('\n');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return labels[String(value)] ?? String(value);
}

const styles = StyleSheet.create({
  detailForm: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 12, gap: 6, overflow: 'hidden' },
  chartTitle: { fontSize: 16, lineHeight: 23, fontWeight: '600' }, caption: { fontSize: 14, lineHeight: 21 }, body: { fontSize: 16, lineHeight: 25 },
  review: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 20, padding: 16, gap: 12 }, change: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16 }, reviewRecord: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
});
