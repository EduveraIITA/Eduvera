import { readWorkspaceUiRun, workspaceUiId, WORKSPACE_UI_BINDING_HEADER, WORKSPACE_UI_MANIFEST_HEADER, MAX_WORKSPACE_UI_STEPS, type WorkspaceUiCommand, type WorkspaceUiResult } from '../../../packages/contracts/src/workspace-ui-protocol';
import { isUiCapabilitySource, parseUiCapabilityAdmission, parseUiCapabilityReceiptSubmission, readWorkspaceUiCapabilityRun, sameUiCapabilityOwner,
  workspaceUiCommandInputMaterial, WORKSPACE_UI_ASSIGNMENT_WORK_HEADER, WORKSPACE_UI_REPORT_REVIEW_HEADER, WORKSPACE_UI_REPAIR_REVIEW_HEADER,
  type UiCapabilityContext, type WorkspaceUiProtocolVersion } from '../../../packages/contracts/src/workspace-ui-v2';
import { ApiConnectionError, ApiError } from './api-client';
import { copilotWait } from './copilot-target';
import { workspaceUiCapabilityHeaders } from './workspace-ui-negotiation';
import type { PreparedWorkspaceUiStep } from './workspace-ui-runtime';

type Fetch = (path: string, init?: RequestInit) => Promise<unknown>;
type Exchange = {
  threadId: string;
  rootId: string;
  binding: string;
  protocol?: WorkspaceUiProtocolVersion;
  signal: AbortSignal;
  fetch: Fetch;
  onFirstCommand(): void;
  reportHistorical?(path: string, init: RequestInit): Promise<void>;
  refresh(): void;
} & (
  | { stepReceipts?: undefined; execute(command: WorkspaceUiCommand): Promise<WorkspaceUiResult> }
  | { stepReceipts: '2'; protocol: '2'; policy: UiCapabilityContext['policy']; hash(material: string): Promise<string>;
      reviewRequests?: UiCapabilityContext['reviewRequests']; onReviewCreated?(handoff: () => void): void;
      prepare(command: WorkspaceUiCommand): PreparedWorkspaceUiStep | undefined }
);

const retryable = (error: unknown) => error instanceof ApiConnectionError || error instanceof ApiError && [502, 503, 504].includes(error.status);
const endpoint = (threadId: string, runId: string) => `/api/v1/agent/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(runId)}`;
export const workspaceUiHeaders = (binding: string, protocol: WorkspaceUiProtocolVersion = '1') => ({
  [WORKSPACE_UI_BINDING_HEADER]: binding,
  ...(protocol === '2' ? workspaceUiCapabilityHeaders : { [WORKSPACE_UI_MANIFEST_HEADER]: '1' }),
});

export async function stopWorkspaceUiRun(fetch: Fetch, threadId: string, rootId: string, binding: string, protocol?: WorkspaceUiProtocolVersion) {
  const stop = () => fetch(`${endpoint(threadId, rootId)}/workspace-ui-stop`, { method: 'POST', body: '{}', headers: workspaceUiHeaders(binding, protocol) });
  let value: unknown;
  try { value = await stop(); }
  catch (error) { if (!retryable(error)) throw error; value = await stop(); }
  if (!value || typeof value !== 'object' || !('stopped' in value) || value.stopped !== true) throw new Error('The Assistant could not confirm the stop.');
}

/** Actions execute once. Transport retries reuse the exact correlated result. */
export async function exchangeWorkspaceUi(exchange: Exchange) {
  const { threadId, rootId, binding, protocol, signal, fetch, onFirstCommand, refresh, reportHistorical } = exchange;
  const deadline = Date.now() + 5 * 60_000;
  let runId = rootId;
  const seen = new Set<string>();
  const assertActive = () => { if (signal.aborted) throw new Error('Assistant stopped.'); };
  const request = async (path: string, init?: RequestInit, retry = true, owningExtension?: 'repair' | 'assignment'): Promise<unknown> => {
    assertActive();
    const headers = { ...workspaceUiHeaders(binding, protocol), ...(owningExtension === 'repair' ? {
      [WORKSPACE_UI_REPORT_REVIEW_HEADER]: '1', [WORKSPACE_UI_REPAIR_REVIEW_HEADER]: '1',
    } : owningExtension === 'assignment' ? { [WORKSPACE_UI_ASSIGNMENT_WORK_HEADER]: '1' } : {}) };
    const send = () => fetch(path, { ...init, headers, signal });
    try { return await send(); }
    catch (error) {
      if (!retry || signal.aborted || !retryable(error)) throw error;
      await copilotWait(250, signal);
      assertActive();
      return send();
    }
  };
  while (Date.now() < deadline) {
    const url = endpoint(threadId, runId);
    const events = await request(`${url}/events`);
    const frame = exchange.stepReceipts === '2' ? readWorkspaceUiCapabilityRun(events, threadId, runId) : readWorkspaceUiRun(events, threadId, runId);
    assertActive();
    if (!frame) throw new Error('The app’s next step could not be verified.');
    if (frame.type === 'done') return seen.size > 0;
    if (frame.type === 'running') { await copilotWait(850, signal); continue; }
    if (frame.type !== 'command') throw new Error('The app’s next step could not be verified.');
    const step = 'step' in frame ? frame.step : undefined;
    const command = 'command' in frame ? frame.command : frame.step.command;
    if (seen.size >= MAX_WORKSPACE_UI_STEPS || seen.has(command.id)) throw new Error('This app control was already handled.');
    let prepared: PreparedWorkspaceUiStep | undefined;
    if (exchange.stepReceipts === '2') {
      if (!step || step.step !== seen.size + 1 || step.policy.contextId !== exchange.policy.contextId ||
          step.policy.revision !== exchange.policy.revision || step.policy.grant !== exchange.policy.grant ||
          await exchange.hash(workspaceUiCommandInputMaterial(command)) !== step.inputHash) {
        throw new Error('This app control does not match the current action or policy.');
      }
      assertActive();
      prepared = exchange.prepare(command);
      if (!prepared || !isUiCapabilitySource(prepared.source)) throw new Error('The current app-control source could not be verified.');
      if (prepared.effect === 'review_request' && !exchange.reviewRequests) {
        throw new Error('The server did not negotiate workspace review.');
      }
    }
    if (seen.size === 0) onFirstCommand();
    seen.add(command.id);
    let admission: ReturnType<typeof parseUiCapabilityAdmission>;
    if (protocol === '2') {
      admission = parseUiCapabilityAdmission(await request(`${url}/workspace-ui-admit`, {
        method: 'POST', body: JSON.stringify({ root_id: rootId, call_id: command.id, ...(prepared ? { source: prepared.source } : {}) }),
      }, false), prepared?.effect === 'review_request' ? 'review_request' : prepared?.effect === 'monitored_effect', exchange.stepReceipts === '2' ? exchange.reviewRequests : undefined);
      if (!admission) {
        throw new Error('The server could not confirm this app control. The step stopped before it could run.');
      }
    }
    let path: string, body: string, reportAfterStop: boolean, canContinue: boolean;
    let presentReview: Awaited<ReturnType<PreparedWorkspaceUiStep['execute']>>['presentReview'];
    if (exchange.stepReceipts === '2' && step && prepared) {
      const review = admission?.review;
      const owningExtension = review?.kind === 'facilities_report' ? 'repair'
        : review?.kind === 'assignment_submit' || admission?.effect?.kind === 'assignment_draft_save' ? 'assignment' : undefined;
      const dispatch = {
        claim: { thread_id: threadId, run_id: runId, root_id: rootId, call_id: command.id },
        send: (path: string, requestInit: RequestInit) => request(path, requestInit, false, owningExtension),
      };
      const evidence: Awaited<ReturnType<PreparedWorkspaceUiStep['execute']>> = signal.aborted
        ? { outcome: { status: 'stopped', execution: 'not_started', verification: 'inconclusive' } }
        : await prepared.execute(admission?.effect ? { ...dispatch, admission: admission.effect } : undefined, review ? {
          ...dispatch, review, async dismiss() {
            await request(`/api/v1/agent/threads/${encodeURIComponent(threadId)}/actions/${encodeURIComponent(review.actionId)}`,
              { method: 'POST', body: JSON.stringify({ decision: 'reject' }) });
          },
        } : undefined);
      const { outcome, workspace } = evidence;
      presentReview = evidence.presentReview;
      if ((outcome.status === 'awaiting_input') !== !!presentReview || presentReview && !review) {
        throw new Error('The app review could not be matched to the admitted step.');
      }
      const after = 'after' in outcome ? outcome.after : undefined;
      const submission = parseUiCapabilityReceiptSubmission({ root_id: rootId, receipt: {
        version: step.version, threadId, runId, step: step.step, callId: command.id, action: step.action,
        inputHash: step.inputHash, policy: step.policy, source: prepared.source, ...outcome,
        ...(after && !sameUiCapabilityOwner(prepared.source.owner, after.owner) ? { destination: after.owner } : {}),
      }, ...(workspace ? { workspace } : {}) });
      if (!submission) throw new Error('The app result could not be matched to the admitted step.');
      path = `${url}/workspace-ui-receipt`;
      body = JSON.stringify(submission);
      reportAfterStop = true;
      canContinue = submission.receipt.status === 'verified';
    } else if (exchange.stepReceipts !== '2') {
      assertActive();
      const result = await exchange.execute(command);
      if (result.id !== command.id) throw new Error('The app result belonged to another step.');
      path = `${url}/workspace-ui-result`;
      body = JSON.stringify({ root_id: rootId, result });
      reportAfterStop = result.status === 'applied' && !!result.observation;
      canContinue = true;
    } else throw new Error('The negotiated app result is unavailable.');
    const receipt = { method: 'POST', body, headers: workspaceUiHeaders(binding, protocol) };
    let reply: unknown;
    try {
      reply = await request(path, receipt);
    } catch (error) {
      if (signal.aborted && reportAfterStop && reportHistorical) {
        // The caller must get the original run's Stop acknowledged before this
        // best-effort receipt. Never use a returned continuation in this path.
        await reportHistorical(path, receipt);
        refresh();
      }
      throw error;
    }
    assertActive();
    refresh();
    if (!reply || typeof reply !== 'object' || !('next_run_id' in reply)) throw new Error('The app result could not be confirmed.');
    if (exchange.stepReceipts === '2' && presentReview) {
      if (Object.keys(reply).length !== 2 || reply.next_run_id !== null || !('review_staged' in reply) || reply.review_staged !== true) {
        throw new Error('The server did not record this review. Nothing was submitted.');
      }
      const handoff = await presentReview();
      if (handoff && !signal.aborted) exchange.onReviewCreated?.(handoff);
      refresh();
      return true;
    }
    if (exchange.stepReceipts === '2' && Object.keys(reply).length !== 1) throw new Error('The app result could not be confirmed.');
    if (reply.next_run_id === null) return true;
    if (!canContinue || !workspaceUiId(reply.next_run_id) || reply.next_run_id === runId || reply.next_run_id === rootId) {
      throw new Error('The next Assistant run could not be verified.');
    }
    runId = reply.next_run_id;
  }
  throw new Error('The app did not finish in time. Any changes already visible in the workspace were kept.');
}
