import {
  assistantPolicyReference, parseAssistantExecutionPolicy,
  type AssistantBehaviorMode, type AssistantExecutionPolicy, type AssistantPolicyReference,
} from '../../../packages/contracts/src/assistant-execution-policy';

export type AssistantPresentationMode = 'compact' | 'fullscreen' | 'split';
type RequestPolicy = (threadId: string, init?: RequestInit) => Promise<unknown>;
type Selection = { threadId: string; mode: AssistantBehaviorMode; presentation: AssistantPresentationMode; revoking?: boolean; automatic?: boolean; assertView?: () => void };
type State = { policy: AssistantExecutionPolicy | null; confirmedThread: string; pending: Selection | null; error: string | null; wanted: AssistantBehaviorMode };

export function createAssistantModeSession({ request, id, clientId, viewSession, prefer, capture = () => () => {}, now = Date.now }: {
  request: RequestPolicy; id(): string; clientId: string; viewSession: string; prefer(mode: 'chat' | 'read_only'): void; capture?(): () => void; now?(): number;
}) {
  const initial: State = { policy: null, confirmedThread: '', pending: null, error: null, wanted: 'chat' };
  let state = initial, generation = 0, requestVersion = 0, queue = Promise.resolve<unknown>(undefined);
  let confirmedTransport: (() => void) | undefined, pendingTransport: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: State) => { state = next; for (const notify of listeners) notify(); };
  const subscribe = (notify: () => void) => { listeners.add(notify); return () => { listeners.delete(notify); }; };
  const read = () => state;
  const readReference = (threadId: string, mode = state.wanted): AssistantPolicyReference | null => {
    const policy = state.policy;
    if (!policy || state.pending || state.confirmedThread !== threadId || policy.mode !== mode || state.wanted !== mode
      || policy.grant && Date.parse(policy.grant.expires_at) <= now()) return null;
    try { confirmedTransport?.(); } catch { return null; }
    return assistantPolicyReference(policy);
  };
  function select(selection: Selection) {
    if (selection.mode === 'interactive' && selection.presentation !== 'compact') {
      return Promise.reject(new Error('Use mini chat to enable Interactive.'));
    }
    const failedActivationMode = state.wanted === 'read_only' || state.wanted === 'interactive' && state.policy?.mode === 'read_only'
      ? 'read_only' : 'chat';
    if (selection.mode !== 'interactive' && !(selection.automatic && selection.mode === 'chat')) prefer(selection.mode);
    const revision = ++requestVersion;
    publish({ ...state, wanted: selection.mode, pending: selection.threadId || selection.mode === 'interactive' ? selection : null, error: null });
    if (!selection.threadId) return Promise.resolve(null);
    let assertTransport: () => void;
    try {
      assertTransport = selection.revoking ? pendingTransport ?? confirmedTransport ?? capture() : capture();
    } catch {
      publish({ ...state, policy: null, pending: null, error: 'The current Assistant connection could not be verified.' });
      return Promise.reject(new Error('The current Assistant connection could not be verified.'));
    }
    pendingTransport = assertTransport;
    const task = queue.catch(() => undefined).then(async () => {
      if (revision !== requestVersion) return null;
      assertTransport();
      selection.assertView?.();
      const snapshot = parseAssistantExecutionPolicy(await request(selection.threadId));
      assertTransport();
      if (!snapshot || snapshot.client_id !== clientId) throw new Error('Assistant mode support could not be verified.');
      if (revision !== requestVersion) return null;
      const effective = selection.automatic && selection.mode === 'chat' && snapshot.mode === 'read_only' ? 'read_only' : selection.mode;
      if (effective !== selection.mode) {
        prefer('read_only');
        publish({ ...state, wanted: effective, pending: { ...selection, mode: effective } });
      }
      generation = Math.max(generation, snapshot.generation) + 1;
      const intendedGeneration = generation;
      selection.assertView?.();
      const policy = parseAssistantExecutionPolicy(await request(selection.threadId, { method: 'PATCH', body: JSON.stringify({
        expected_revision: snapshot.revision, mode: effective, client_id: clientId, view_session: viewSession,
        generation: intendedGeneration, presentation: selection.presentation, request_id: id(),
      }) }));
      assertTransport();
      if (!policy || policy.context_id !== snapshot.context_id || policy.revision <= snapshot.revision || policy.client_id !== clientId ||
        policy.view_session !== viewSession || policy.generation !== intendedGeneration || policy.mode !== effective || !assistantPolicyReference(policy)) {
        throw new Error('The server did not confirm the selected Assistant mode.');
      }
      if (revision !== requestVersion) return null;
      try { selection.assertView?.(); } catch (error) {
        // Reconcile the admitted grant through its original transport while
        // keeping it unavailable to the view that moved away.
        void select({ threadId: selection.threadId, mode: failedActivationMode, presentation: 'compact',
          revoking: true, automatic: true }).catch(() => {});
        throw error;
      }
      confirmedTransport = assertTransport;
      pendingTransport = undefined;
      publish({ ...state, policy, confirmedThread: selection.threadId, pending: null, error: null });
      return policy;
    }).catch((error: unknown) => {
      if (revision === requestVersion) {
        pendingTransport = undefined;
        if (selection.mode === 'interactive') prefer(failedActivationMode);
        publish({ ...state, policy: null, pending: null, error: selection.revoking
          ? 'Remote stop is unconfirmed. Retry the selected mode before sending.'
          : error instanceof Error ? error.message : 'Assistant mode could not be confirmed.',
          wanted: selection.mode === 'interactive' ? failedActivationMode : state.wanted });
      }
      throw error;
    });
    queue = task;
    return task;
  }
  const leaveInteractive = () => {
    if (state.wanted !== 'interactive') return false;
    const threadId = state.pending ? state.pending.threadId : state.confirmedThread;
    void select({ mode: 'chat', threadId, presentation: 'compact', revoking: true, automatic: true }).catch(() => {});
    return true;
  };
  const permitsInteractive = (reference?: AssistantPolicyReference) => {
    const live = readReference(state.confirmedThread, 'interactive');
    return !!live?.grant_id && (!reference || live.grant_id === reference.grant_id &&
      live.context_id === reference.context_id && live.revision === reference.revision && live.view_session === reference.view_session);
  };
  return { read, subscribe, readReference, select, leaveInteractive, permitsInteractive };
}
