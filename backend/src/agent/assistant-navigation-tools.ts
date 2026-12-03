import { z } from 'zod';
import type { ToolDefinition } from './providers.js';

export const workspaceScreenSearchInput = z.strictObject({ query: z.string().trim().min(1).max(120) });
const screenKey = z.string().regex(/^nav_[a-f0-9]{20}$/u);
export const workspaceScreenPresentationInput = z.strictObject({
  keys: z.array(screenKey).min(1).max(5).refine(keys => new Set(keys).size === keys.length),
});
export const workspaceScreenOpenInput = z.strictObject({
  key: screenKey,
  user_request: z.string().trim().min(1).max(4000).describe('Quote the words of the latest user message that ask to see a screen or accept your offer to show it. Omit earlier conversation and any paraphrase.'),
});

function normalizeUserRequest(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[’‘']/gu, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

export function citesCurrentScreenRequest(question: string, quote: string): boolean {
  const request = normalizeUserRequest(quote);
  return request.length > 0 && ` ${normalizeUserRequest(question)} `.includes(` ${request} `);
}

export const workspaceScreenSearch: ToolDefinition = {
  name: 'find_workspace_screens',
  description: 'Find authorized app screens by short feature names or topics. Use for feature whereabouts, requests to see a screen, and accepted offers to show one. Resolve references to earlier turns first. Follow a matching result with the appropriate open or offer tool. This tool does not read workspace records.',
  parameters: z.toJSONSchema(workspaceScreenSearchInput, { io: 'input' }),
};

export const workspaceScreenPresentation: ToolDefinition = {
  name: 'present_workspace_screens',
  description: 'Offer links to up to five screens from the latest search without moving the app. Use for directions, optional illustrations, or ambiguous destinations. When the latest user message asks or agrees to go there and there is one exact result, use open_workspace_screen instead. Call by itself, then answer normally.',
  parameters: z.toJSONSchema(workspaceScreenPresentationInput, { io: 'input' }),
};

export const workspaceScreenOpen: ToolDefinition = {
  name: 'open_workspace_screen',
  description: 'Open the one exact screen from the latest search when the user asks to see it now or agrees to your earlier offer to show it. Natural language is enough. This also applies if the user wants you to explain the screen as you show it. Call by itself, then answer normally without claiming the app already opened the screen.',
  parameters: z.toJSONSchema(workspaceScreenOpenInput, { io: 'input' }),
};
