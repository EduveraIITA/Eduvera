import type { FetchQueryOptions, QueryClient } from '@tanstack/react-query';
import { parseAssistantWorkspaceContext, type AssistantWorkspaceContext } from '../../../packages/contracts/src/assistant-navigation';

export type AssistantCommand =
  | { kind: 'send'; threadId: string; question: string; clientId: string; phase?: 'creating' | 'accepted' | 'reconcile'; workspaceContext?: AssistantWorkspaceContext }
  | { kind: 'decision'; threadId: string; actionId: string; decision: 'confirm' | 'reject'; phase?: 'accepted' | 'reconcile' };
export class AssistantCommandStoppedBeforeDispatch extends Error {}
export const assistantRunId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const outcomes = ['executing', 'succeeded', 'rejected', 'expired', 'stale', 'failed', 'uncertain'];
function validRetainedFields(value: unknown): value is AssistantCommand {
  if (!value || typeof value !== 'object') return false;
  const command = value as AssistantCommand;
  return command.kind === 'send'
    ? (command.threadId === '' || assistantRunId(command.threadId)) && assistantRunId(command.clientId) && typeof command.question === 'string' && command.question.trim().length > 0 && command.question.length <= 4000 && (command.phase === undefined || command.phase === 'creating' && !command.threadId || (command.phase === 'accepted' || command.phase === 'reconcile') && !!command.threadId)
    : command.kind === 'decision' && assistantRunId(command.threadId) && assistantRunId(command.actionId) && ['confirm', 'reject'].includes(command.decision) && (command.phase === undefined || command.phase === 'accepted' || command.phase === 'reconcile');
}
const sendFields = ['kind', 'threadId', 'phase', 'question', 'clientId', 'workspaceContext'];
const decisionFields = ['kind', 'threadId', 'phase', 'actionId', 'decision'];

function needsReconciliation(value: AssistantCommand) {
  const fields = value.kind === 'send' ? sendFields : decisionFields;
  return Object.keys(value).some(key => !fields.includes(key)) ||
    value.kind === 'send' && value.workspaceContext !== undefined && !parseAssistantWorkspaceContext(value.workspaceContext);
}

export function validAssistantCommand(value: unknown): value is AssistantCommand {
  return validRetainedFields(value) && !needsReconciliation(value);
}

export function restoreAssistantCommand(value: unknown): AssistantCommand {
  if (!validRetainedFields(value)) throw new Error('The retained assistant action could not be verified.');
  // An older payload can be inspected as history, but replay would reinterpret
  // its original execution contract.
  const reconcile = value.phase === 'reconcile' || value.phase !== 'accepted' && needsReconciliation(value);
  if (value.kind === 'send') {
    const phase = !value.threadId ? 'creating' : reconcile ? 'reconcile' : value.phase;
    const workspaceContext = parseAssistantWorkspaceContext(value.workspaceContext);
    return { kind: value.kind, threadId: value.threadId, question: value.question, clientId: value.clientId, phase, ...(workspaceContext ? { workspaceContext } : {}) };
  }
  return { kind: value.kind, threadId: value.threadId, actionId: value.actionId, decision: value.decision, phase: reconcile ? 'reconcile' : value.phase };
}
export function assistantDefinitiveRefusal(status: unknown, progress: { dispatched: boolean; accepted: boolean; cleared: boolean }, recovering: boolean) {
  return !recovering && progress.dispatched && !progress.accepted && !progress.cleared && [400, 401, 403, 404, 410, 422].includes(Number(status));
}
export function assistantReceiptMatches(command: AssistantCommand, value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const receipt = value as { run_id?: unknown; status?: unknown };
  return command.kind === 'send' ? assistantRunId(receipt.run_id) : typeof receipt.status === 'string' && outcomes.includes(receipt.status);
}
/** No message was dispatched while creation remained unresolved. Only an explicit
 * choice from the refreshed owned history may bind that original unsent question. */
export function bindAssistantConversation(command: AssistantCommand, threadId: string, owned: readonly { id: string }[]): AssistantCommand {
  if (command.kind !== 'send' || command.phase !== 'creating' || command.threadId || !assistantRunId(threadId) || !owned.some(thread => thread.id === threadId)) throw new Error('Choose a current owned conversation for the original unsent question.');
  return { ...command, threadId, phase: undefined };
}
export async function clearAssistantCommand(input: { assertCurrent(): void; clear(): Promise<void>; retained(command: AssistantCommand | null): void; progress?: { cleared: boolean } }) {
  input.assertCurrent(); await input.clear();
  input.retained(null); // Durable deletion completed before a late visibility check.
  if (input.progress) input.progress.cleared = true;
  input.assertCurrent();
}

export async function refreshAcceptedAssistantThread<T>(client: QueryClient, options: FetchQueryOptions<T>, assertCurrent: () => void) {
  assertCurrent();
  // A new thread's initial GET can still be in flight when the message is accepted.
  // TanStack invalidation can reuse that promise and retain its pre-message snapshot.
  await client.cancelQueries({ queryKey: options.queryKey, exact: true });
  assertCurrent();
  // A load error remains on the thread query for its normal retry UI.
  await client.fetchQuery({ ...options, staleTime: 0, retry: false }).catch(() => undefined);
  assertCurrent();
}

/** Every boundary uses the lease captured before the first storage await. */
export async function dispatchAssistantCommand(input: {
  command: AssistantCommand;
  assertCurrent(): void;
  assertDispatch?(stage: 'create' | 'execute', command: AssistantCommand): void;
  retain(command: AssistantCommand): Promise<void>;
  retained(command: AssistantCommand | null): void;
  createThread(): Promise<{ id: string }>;
  dispatch(command: AssistantCommand): Promise<unknown>;
  accepted?(command: AssistantCommand): void;
  clear(): Promise<void>;
  progress?: { dispatched: boolean; accepted: boolean; cleared: boolean };
}): Promise<AssistantCommand> {
  const { assertCurrent } = input;
  let command = { ...input.command };
  assertCurrent();
  if (!validAssistantCommand(command)) throw new Error('The original assistant action could not be verified.');
  if (command.phase === 'accepted') {
    if (input.progress) input.progress.accepted = true;
    input.accepted?.(command);
    await clearAssistantCommand(input); if (input.progress) input.progress.cleared = true;
    return command;
  }
  if (command.phase === 'reconcile') throw new Error('Check the saved conversation for the earlier result. The request has not been repeated.');
  if (command.phase === 'creating') throw new Error('Conversation creation is unconfirmed. Refresh history and explicitly choose a conversation for the unsent question. It has not been repeated.');
  input.retained(command);
  await input.retain(command);
  assertCurrent();
  if (command.kind === 'send' && !command.threadId) {
    command = { ...command, phase: 'creating' };
    input.retained(command); await input.retain(command); assertCurrent();
    input.assertDispatch?.('create', command);
    const created = await input.createThread(); assertCurrent();
    if (!assistantRunId(created.id)) throw new Error('The server did not confirm the new conversation.');
    command = { ...command, threadId: created.id, phase: undefined };
    input.retained(command);
    await input.retain(command);
    assertCurrent();
  }
  assertCurrent(); input.assertDispatch?.('execute', command);
  if (input.progress) input.progress.dispatched = true;
  const receipt = await input.dispatch(command); assertCurrent();
  if (!assistantReceiptMatches(command, receipt)) throw new Error('The response did not confirm the original assistant request. Keep its exact key and check again.');
  command = { ...command, phase: 'accepted' };
  if (input.progress) input.progress.accepted = true;
  input.retained(command); await input.retain(command); assertCurrent();
  input.accepted?.(command);
  await clearAssistantCommand(input); if (input.progress) input.progress.cleared = true;
  return command;
}
