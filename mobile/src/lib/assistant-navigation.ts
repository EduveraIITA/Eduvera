import {
  ASSISTANT_NAVIGATION_VERSION, assistantScreenKeyForHref,
  type AssistantNavigationResult, type AssistantWorkspaceContext,
} from '../../../packages/contracts/src/assistant-navigation';

export function assistantWorkspaceContext(version: unknown, focusedHref: string | undefined): AssistantWorkspaceContext | undefined {
  if (version !== ASSISTANT_NAVIGATION_VERSION) return;
  const screen = focusedHref ? assistantScreenKeyForHref(focusedHref) : undefined;
  return { version: ASSISTANT_NAVIGATION_VERSION, ...(screen ? { screen_key: screen } : {}) };
}

// The outage affordance advertises a single explicit syntax. The server still
// decides whether it can fulfill the request and whether a screen may open.
export function assistantOfflineOpenRequest(question: string): boolean {
  const match = /^open\s+([^\u0000-\u001f\u007f]+)$/iu.exec(question.normalize('NFKC').trim());
  return !!match && match[1]!.length <= 120;
}

export interface AssistantNavigationAdmission {
  threadId: string;
  runId: string;
  clientId: string;
  assertCurrent(): void;
  claimed: boolean;
}

/** A local admission is armed by a fresh successful send response, never by
 * thread detail or a recovered journal. One result can request one push. */
export function takeAutomaticAssistantDestination(
  result: AssistantNavigationResult | undefined, admission: AssistantNavigationAdmission | null, threadId: string,
) {
  if (!result || !admission || admission.claimed || result.mode !== 'open' || result.destinations.length !== 1 ||
      threadId !== admission.threadId || result.thread_id !== threadId || result.run_id !== admission.runId ||
      result.client_id !== admission.clientId) return;
  try { admission.assertCurrent(); } catch { return; }
  admission.claimed = true;
  return result.destinations[0];
}
