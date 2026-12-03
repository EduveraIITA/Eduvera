import { HttpException } from '@nestjs/common';
import { ZodError } from 'zod';
import type { Capability } from './catalogue.js';

const issueOrder = ['permission', 'adapter', 'unavailable', 'temporary'] as const;
export type HistorySourceIssue = typeof issueOrder[number];
export type CurrentSourceRead = { available: true; data: unknown } |
  { available: false; reason: HistorySourceIssue; data?: undefined };
export type HistorySourceVisibility = { visible: true; data: unknown } |
  { visible: false; reason: HistorySourceIssue; data?: undefined };

export function currentSourceReadFailure(error: unknown): CurrentSourceRead {
  if (error instanceof ZodError) return { available: false, reason: 'adapter' };
  const status = error instanceof HttpException
    ? (error as HttpException & { appStatus?: number }).appStatus ?? error.getStatus() : undefined;
  if (status === 401 || status === 403) return { available: false, reason: 'permission' };
  if (status === 405 || status === 501) return { available: false, reason: 'adapter' };
  if (status === 400 || status === 404 || status === 409 || status === 410 || status === 422) {
    return { available: false, reason: 'unavailable' };
  }
  return { available: false, reason: 'temporary' };
}

export function historySourceIssue(sources: readonly HistorySourceVisibility[]) {
  return issueOrder.find(reason => sources.some(source => !source.visible && source.reason === reason));
}

export function historySourceMessage(reason: HistorySourceIssue) {
  switch (reason) {
    case 'permission': return { progress: 'Access changed',
      answer: 'Your current access does not cover every source used for this earlier answer.' };
    case 'adapter': return { progress: 'Source verification unsupported',
      answer: 'The Assistant has no compatible, verified read for every source used in this earlier answer. The saved history is retained.' };
    case 'unavailable': return { progress: 'Source unavailable',
      answer: 'The Assistant could not verify every source for this earlier answer against the current app records.' };
    case 'temporary': return { progress: 'Source check temporarily unavailable',
      answer: 'The Assistant could not check every source for this earlier answer right now. Try refreshing the conversation.' };
  }
}

export function canVerifyHistoricalSource(capability: Pick<Capability,'kind'|'contract'|'observationSafety'>) {
  return capability.kind==='read' && capability.contract.effect==='observe' && capability.observationSafety==='verified_read';
}
