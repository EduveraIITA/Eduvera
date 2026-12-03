import type { AuthenticatedRequest } from '../common/request.js';
import { ASSISTANT_NAVIGATION_HEADER, ASSISTANT_NAVIGATION_VERSION } from './assistant-navigation-wire.js';

export type AssistantNavigationIntent = { query: string; open: boolean };
export const ASSISTANT_NAVIGATION_STEP = 'assistant_screen_navigation';

export function offeredAssistantNavigation(request: AuthenticatedRequest): boolean {
  return request.headers[ASSISTANT_NAVIGATION_HEADER] === ASSISTANT_NAVIGATION_VERSION &&
    !request.internalAgentDelegation && !request.hostedCampusSimulator && !request.publicDemo &&
    request.executionEnvironmentView?.mode === 'live' && !!request.executionEnvironmentView.institution_id && !!request.sessionHash;
}

// A short direct instruction can skip inference when it matches an exact
// title. Everything else can use the ordinary conversational discovery tools.
export function assistantNavigationIntent(question: string): AssistantNavigationIntent | undefined {
  const text = question.normalize('NFKC').trim().replace(/[.!?]+$/u, '').trim();
  const request = /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:open|go to|take me to|navigate to|switch to|bring up)\s+(.+)$/iu.exec(text);
  const search = /^(?:where in the app (?:can I find|do I find|is)|find the screen for|show me where to open)\s+(.+)$/iu.exec(text);
  const query = (request?.[1] ?? search?.[1])?.replace(/\s+(?:please|for me)$/iu, '').trim();
  if (!query || query.length > 120 || /\p{Cc}/u.test(query)) return;
  return { query, open: !!request };
}
