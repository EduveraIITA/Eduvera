import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AgentScope, Capability } from './catalogue.js';
import type { AgentChart } from './charts.js';
import type { AuthUser } from '../common/request.js';
import { InternalAgentDelegationService } from '../auth/internal-agent-delegation.js';

import type { AssistantBehaviorMode } from '../../../packages/contracts/src/assistant-execution-policy-contract.js';
import { capabilityOperation, requireAssistantOperation } from './assistant-mode-operations.js';

/** Ephemeral transport credentials. Never store or include these in a model prompt. */
export interface AgentCredentials {
  cookie?: string; csrf?: string; nativeToken?: string; delegatedUser?: AuthUser;
  requestId: string; actorId: string; executionNamespace: string; behaviorMode?: AssistantBehaviorMode;
}
export interface Evidence { id: string; title: string; href: string; retrieved_at: string; capability: string; chart?:AgentChart }

export function stableHash(value: unknown): string {
  function sorted(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(sorted);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b)).map(([key,val]) => [key,sorted(val)]));
    return item;
  }
  return createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
}
export function collectIds(value: unknown, ids = new Set<string>()): Set<string> {
  if (typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)) ids.add(value);
  else if (Array.isArray(value)) value.forEach(item => collectIds(item,ids));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => collectIds(item,ids));
  return ids;
}
export function redactEvidence(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactEvidence);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/(password|secret|token|cookie|download_url|invitation_url|recovery_code|latitude|longitude|latitude_deg|longitude_deg|location_trail|biometric|medical_notes|continuity_snapshot)/i.test(key))
    .map(([key,val]) => [key,redactEvidence(val)]));
  return value;
}
export function assertKnownIds(input: unknown, known: Set<string>) {
  const ids = collectIds(input);
  for (const id of ids) if (!known.has(id)) throw new BadRequestException('Read the target record first; identifiers must come from an authorized source.');
}
// These are reviewed catalogue destinations, not an /areas capability. Their
// owning application routes still resolve current responsibility/relationship
// authority; accepting an evidence link never authorizes its records.
const neutralEvidenceScreens = new Set([
  '/areas/timetable/schedule', '/areas/calendar', '/areas/people/classes', '/areas/attendance/registers', '/areas/facilities',
  '/areas/messages/conversations', '/areas/messages/diary', '/areas/messages/assignments',
  '/areas/assessments/assigned', '/areas/assessments/manage', '/areas/assessments/results',
  '/areas/reports/remarks', '/areas/reports/progress', '/areas/dining', '/areas/resources',
  '/areas/events/assigned', '/areas/events/manage', '/areas/events/calendar',
  '/areas/departure/plan', '/areas/departure/manage', '/areas/departure/operate',
  '/areas/insights', '/areas/insights/review', '/areas/insights/learning-review',
  '/areas/insights/followups', '/areas/insights/operations', '/areas/insights/finance',
  '/more/virtual-campus', '/more/account/campuses', '/more/setup/institution/campus',
]);
const evidenceRecordId = '[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';
const neutralRecordScreen = new RegExp(`^/areas/(?:events/(?:assigned|manage|calendar)|departure/(?:manage/journeys|operate))/${evidenceRecordId}$`, 'u');
export function assertLocalScreen(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')
    || [...path].some(character => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)) throw new Error('Invalid agent screen.');
  const origin = 'https://thatcampus.invalid';
  const screen = new URL(path, origin);
  const rawPathname = path.split(/[?#]/u, 1)[0];
  if (screen.origin !== origin || screen.hash || screen.pathname !== rawPathname || screen.pathname.includes('%') || screen.pathname.includes('//')) {
    throw new Error('Invalid agent screen.');
  }
  if (!/^\/(principal|teacher|parent|student)(?:\/|$)/u.test(screen.pathname) && screen.pathname !== '/account/security'
    && !neutralEvidenceScreens.has(screen.pathname) && !neutralRecordScreen.test(screen.pathname)) throw new Error('Invalid agent screen.');
  return path;
}

@Injectable()
export class AgentGateway {
  constructor(private readonly adapter: HttpAdapterHost,private readonly delegations:InternalAgentDelegationService) {}
  async dispatch(capability: Capability, input: unknown, scope: AgentScope, credentials: AgentCredentials, actionId?: string) {
    requireAssistantOperation(credentials.behaviorMode ?? 'chat',
      capability.kind === 'write' ? 'dispatch_effect' : capabilityOperation(capability));
    if (!capability.request || capability.kind === 'handoff') throw new ForbiddenException('This action must be completed in the app.');
    if (capability.kind === 'write' && !actionId) throw new ForbiddenException('An approved action is required.');
    if (credentials.actorId !== scope.userId || !['live:global',`live:${scope.schoolId}`].includes(credentials.executionNamespace)) {
      throw new ForbiddenException('The app session does not match this conversation.');
    }
    const command = capability.request(input, scope, actionId);
    if (!command.path.startsWith('/') || command.path.includes('..') || command.path.includes('?') || command.path.includes('\\') || command.path.startsWith('//')) throw new BadRequestException('Invalid app operation.');
    const query = new URLSearchParams();
    for (const [key,value] of Object.entries(command.query ?? {})) if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') query.set(key,String(value));
    const app = this.adapter.httpAdapter.getInstance<FastifyInstance>();
    if (credentials.nativeToken && (credentials.cookie || credentials.csrf || credentials.delegatedUser)) {
      throw new ForbiddenException('Present one app session transport at a time.');
    }
    const delegation = credentials.delegatedUser ? this.delegations.issue(credentials.delegatedUser,credentials.requestId) : undefined;
    const response = await app.inject({ method: command.method, url: `/api/v1${command.path}${query.size ? `?${query.toString()}` : ''}`,
      headers: { ...(credentials.cookie ? {cookie:credentials.cookie} : {}), ...(credentials.csrf ? {'x-csrftoken':credentials.csrf} : {}),
        ...(credentials.nativeToken ? {authorization:`Bearer ${credentials.nativeToken}`} : {}),
        ...(delegation ? {'x-omnischool-agent-delegation':delegation} : {}),
        // Assistant scope is Live-only. Resolve the original session afresh but
        // refuse a campus/world switch while a run or queued read is in flight.
        'x-thatcampus-execution-environment':credentials.executionNamespace,
        'x-request-id': credentials.requestId || randomUUID(), ...(actionId ? { 'idempotency-key':actionId } : {}), ...(command.body ? { 'content-type': 'application/json' } : {}) },
      ...(command.body ? { payload: JSON.stringify(command.body) } : {}),
    });
    if (response.body.length > 2_000_000) throw new BadRequestException('Narrow this request; the app returned too many records.');
    let body: unknown;
    try { body = response.body ? JSON.parse(response.body) : { completed: true }; }
    catch { throw new Error('The app returned an unreadable response.'); }
    if (response.statusCode >= 400) {
      const error = body as { detail?: unknown; error?: { detail?: unknown }; message?: unknown };
      const message = error.detail ?? error.error?.detail ?? error.message;
      const clean = typeof message === 'string' && !message.includes('<') ? message.slice(0,500) : `The app rejected this operation (${response.statusCode}).`;
      const failure = new BadRequestException(clean);
      Object.assign(failure, { appStatus: response.statusCode });
      throw failure;
    }
    return redactEvidence(body);
  }
}
