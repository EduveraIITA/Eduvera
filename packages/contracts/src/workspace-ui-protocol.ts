export const WORKSPACE_UI_TOOL = 'workspace_ui';
export const WORKSPACE_UI_CAPABILITY_STEP_TOOL = 'workspace_ui_v2';
export const WORKSPACE_UI_BINDING_HEADER = 'x-thatcampus-workspace-ui';
export const WORKSPACE_UI_MANIFEST_HEADER = 'x-thatcampus-workspace-ui-manifest';
export const MAX_WORKSPACE_UI_STEPS = 6;

import type { WorkspaceUiCommand, WorkspaceUiObservation, WorkspaceUiResult } from './workspace-ui-control.js';
export type { WorkspaceUiCommand, WorkspaceUiControl, WorkspaceUiControlKind, WorkspaceUiObservation, WorkspaceUiResult } from './workspace-ui-control.js';

const controlKinds = new Set<string>(['button', 'text', 'date', 'select', 'checkbox', 'row', 'table', 'dialog']);
const resultStatuses = new Set<string>(['applied', 'blocked', 'stopped', 'stale']);
const record = (value: unknown): Record<string, unknown> | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max && !/[\p{Cc}]/u.test(value);
export const workspaceUiId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(value);
const key = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9._-]{0,79}$/u.test(value);
const href = (value: unknown): value is string => text(value, 600) && /^\/(areas|more|work|today)(?:[/?]|$)/u.test(value) && !/\\|#/u.test(value);
const scalar = (value: unknown) => value === undefined || typeof value === 'boolean' || text(value, 300);

/** Private values can be transported as immutable requests, but never as UI observations. */
export function workspaceReviewText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length >= 3 && value.length <= max &&
    value.trim() === value && !/[\p{Cc}]/u.test(value.replace(/[\n\r\t]/gu,''));
}
export const workspaceReportReviewNote = (value: unknown): value is string => workspaceReviewText(value,1000);
export const workspaceAssignmentResponse = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 12000 && !value.includes('\0');

export function parseWorkspaceUiCommand(value: unknown, allowReviewText = false): WorkspaceUiCommand | undefined {
  const row = record(value);
  if (!row || !workspaceUiId(row.id) || !key(row.feature)) return;
  const base = { id: row.id, feature: row.feature };
  if (row.kind === 'open' && hasOnly(row, ['id', 'kind', 'feature', 'href']) && href(row.href)) return { ...base, kind: row.kind, href: row.href };
  if (row.kind === 'inspect' && hasOnly(row, ['id', 'kind', 'feature'])) return { ...base, kind: row.kind };
  if (row.kind === 'act' && hasOnly(row, ['id', 'kind', 'feature', 'observationRevision', 'controlId', 'value']) && workspaceUiId(row.observationRevision) && key(row.controlId) &&
      (allowReviewText && row.feature === 'reports.remarks' && row.controlId === 'release-review-note'
        ? workspaceReportReviewNote(row.value)
        : allowReviewText && row.feature === 'facilities.repairs' && (row.controlId === 'repair-location' || row.controlId === 'repair-problem')
          ? scalar(row.value) || workspaceReviewText(row.value,row.controlId === 'repair-location' ? 300 : 2000)
          : allowReviewText && row.feature.startsWith('messages.assignments.') && row.controlId === 'assignment-response'
            ? workspaceAssignmentResponse(row.value)
            : scalar(row.value))) {
    return { ...base, kind: row.kind, observationRevision: row.observationRevision, controlId: row.controlId, ...(row.value !== undefined ? { value: row.value as string | boolean } : {}) };
  }
}

export function parseWorkspaceUiObservation(value: unknown): WorkspaceUiObservation | undefined {
  const row = record(value);
  if (!row || !hasOnly(row, ['feature', 'href', 'revision', 'title', 'controls', 'summary']) || !key(row.feature) || !href(row.href) || !workspaceUiId(row.revision) || !text(row.title, 150) || !row.title.length || !Array.isArray(row.controls) || row.controls.length > 32 || (row.summary !== undefined && !text(row.summary, 1200))) return;
  const ids = new Set<string>();
  for (const value of row.controls) {
    const control = record(value);
    if (!control || !hasOnly(control, ['id', 'label', 'kind', 'enabled', 'value', 'choices']) || !key(control.id) || ids.has(control.id) || !text(control.label, 150) || typeof control.kind !== 'string' || !controlKinds.has(control.kind) || typeof control.enabled !== 'boolean' || !scalar(control.value)) return;
    ids.add(control.id);
    if (control.choices === undefined) continue;
    if (!Array.isArray(control.choices) || control.choices.length > 24) return;
    const values = new Set<string>();
    for (const value of control.choices) {
      const choice = record(value);
      if (!choice || !hasOnly(choice, ['value', 'label']) || !text(choice.value, 120) || !text(choice.label, 150) || values.has(choice.value)) return;
      values.add(choice.value);
    }
  }
  return row as WorkspaceUiObservation;
}

export function parseWorkspaceUiResult(value: unknown): WorkspaceUiResult | undefined {
  const row = record(value);
  if (!row || !hasOnly(row, ['id', 'status', 'observation', 'error']) || !workspaceUiId(row.id) || typeof row.status !== 'string' || !resultStatuses.has(row.status) || (row.error !== undefined && !text(row.error, 220))) return;
  const observation = parseWorkspaceUiObservation(row.observation);
  if (row.observation !== undefined && !observation || row.status === 'applied' && !observation || row.status === 'stopped' && observation) return;
  return row as WorkspaceUiResult;
}

/** A managed command occupies the single pending call in the AG-UI run. */
export function readWorkspaceUiToolFrame(value: unknown, threadId: string, runId: string, tool: typeof WORKSPACE_UI_TOOL | typeof WORKSPACE_UI_CAPABILITY_STEP_TOOL):
  { type: 'running' | 'done' } | { type: 'call'; callId: string; args: unknown } | undefined {
  const frame = record(value);
  if (frame?.version !== '1.0' || !Array.isArray(frame.events) || frame.events.length < 2 || frame.events.length > 64) return;
  const rows = frame.events.map(record);
  const first = rows[0], last = rows.at(-1);
  if (rows.some(row => !row) || first?.type !== 'RUN_STARTED' || first.threadId !== threadId || first.runId !== runId || !last) return;
  if (last.type === 'STATE_SNAPSHOT' && record(last.snapshot)?.status === 'running') return { type: 'running' };
  if (last.type === 'RUN_ERROR') return { type: 'done' };
  if (last.type !== 'RUN_FINISHED' || last.threadId !== threadId || last.runId !== runId) return;
  const calls = rows.filter(row => row?.type === 'TOOL_CALL_START');
  const managed = calls.find(row => row?.toolCallName === WORKSPACE_UI_TOOL || row?.toolCallName === WORKSPACE_UI_CAPABILITY_STEP_TOOL);
  if (!managed) return { type: 'done' };
  if (managed.toolCallName !== tool) return;
  const [start, args, end] = rows.slice(-4, -1);
  const outcome = record(last.outcome);
  const pending = outcome?.pendingToolCallIds;
  const maxArgs = tool === WORKSPACE_UI_TOOL ? 1500 : 4600;
  if (calls.length !== 1 || start !== managed || !workspaceUiId(start?.toolCallId) || args?.type !== 'TOOL_CALL_ARGS' || end?.type !== 'TOOL_CALL_END' || args.toolCallId !== start.toolCallId || end.toolCallId !== start.toolCallId || typeof args.delta !== 'string' || args.delta.length > maxArgs || outcome?.type !== 'success' || !Array.isArray(pending) || pending.length !== 1 || pending[0] !== start.toolCallId) return;
  try {
    return { type: 'call', callId: start.toolCallId, args: JSON.parse(args.delta) as unknown };
  } catch { /* Incomplete or invalid event batches never run controls. */ }
}

export function readWorkspaceUiRun(value: unknown, threadId: string, runId: string): { type: 'running' | 'done' } | { type: 'command'; command: WorkspaceUiCommand } | undefined {
  const frame = readWorkspaceUiToolFrame(value, threadId, runId, WORKSPACE_UI_TOOL);
  if (!frame || frame.type !== 'call') return frame;
  const fields = record(frame.args);
  const command = fields && !Object.hasOwn(fields, 'id') ? parseWorkspaceUiCommand({ ...fields, id: frame.callId }) : undefined;
  return command ? { type: 'command', command } : undefined;
}
