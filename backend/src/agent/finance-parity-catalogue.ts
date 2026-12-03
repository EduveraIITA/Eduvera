import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { financeArrangementHref } from '../operations/finance-arrangements.bridge.js';
import { decideInstalments, financeArrangementResult, requestInstalments, withdrawInstalments } from '../operations/finance-arrangements.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';
import { feeModelProjection } from './fee-projection.js';

const family: Portal[] = ['parent', 'student'];
const staff: Portal[] = ['principal', 'teacher'];
const target = z.strictObject({ id: z.uuid() });
const schedule = requestInstalments.pick({ schedule: true, note: true });
const toolInput = target.extend(schedule.shape);
const sourceName = 'read_invoice_instalments';
const managedSourceName = 'read_managed_invoice_instalments';
const selection = target.extend({ request_id: z.uuid().optional() });
const requestTarget = target.extend({ request_id: z.uuid() });
const requestSummary = z.object({ id: z.uuid(), status: z.string(),
  schedule: requestInstalments.shape.schedule, decision_response: z.string().nullable() });
const requestSnapshot = requestSummary.extend({ status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']), note: z.string().max(1000),
  revision: z.number().int().positive(), can_decide: z.boolean(), can_approve: z.boolean(), can_withdraw: z.boolean(),
});
const invoiceSummary = z.object({ id: z.uuid(), student_id: z.uuid().nullable(), reference: z.string(), description: z.string(),
  student_label: z.string(), balance_paise: z.number().int().nonnegative(), basis_hash: z.string().regex(/^[a-f0-9]{64}$/u),
  basis_revision: z.number().int().nonnegative(), stream_revision: z.number().int().nonnegative(), can_request: z.boolean(),
  requests: z.array(requestSummary),
});
const arrangementSummary = z.object({ school_id: z.uuid(), today: z.iso.date(), review_route: z.object({ state: z.enum(['ready', 'unavailable']),
  reviewer: z.object({ user_id: z.uuid(), label: z.string() }).nullable() }), invoices: z.array(invoiceSummary).length(1) });
const arrangementQuery = arrangementSummary.extend({ can_manage: z.boolean(),
  invoices: z.array(invoiceSummary.extend({ requests: z.array(requestSnapshot) })).length(1) });
const review = target.extend({ basis_id: z.uuid(), expected_revision: z.number().int().nonnegative(),
  basis_hash: requestInstalments.shape.basis_hash, basis_revision: requestInstalments.shape.basis_revision,
  body: schedule.extend({ invoice_reference: z.string(), learner: z.string(), reviewer: z.string(), balance_paise: z.number().int().nonnegative() }),
});
const decision = z.strictObject({ decision: decideInstalments.shape.decision, response: decideInstalments.shape.response });
const decisionTool = requestTarget.extend(decision.shape);
const reviewedContext = z.strictObject({ invoice_reference: z.string(), learner: z.string(), schedule: requestInstalments.shape.schedule,
  balance_paise: z.number().int().nonnegative() });
const reviewedRequest = requestTarget.extend({ basis_id: z.uuid(), expected_revision: z.number().int().nonnegative() });
const reviewedDecision = reviewedRequest.extend({ body: reviewedContext.extend(decision.shape) });
const reviewedWithdrawal = reviewedRequest.extend({ body: reviewedContext });
const managerAuthority = { permission: 'fees.manage', permissionScope: 'institution' } as const;

const financeWork = z.object({ context: z.object({ actor_user_id: z.uuid(), institution_id: z.uuid(), environment: z.object({ kind: z.literal('live') }) }),
  freshness: z.object({ state: z.literal('current') }), work: z.object({ items: z.array(z.object({
    source: z.object({ domain: z.string(), kind: z.string(), id: z.string() }).optional(),
    title: z.string(), due_at: z.string().nullable().optional(), href: z.string(), direction: z.string().optional(),
  })) }) });
const workInput = z.strictObject({ page: z.number().int().min(1).max(100).default(1) });

function familyAccount(scope: AgentScope, invoiceId?: string) {
  if (!scope.studentId) throw new ForbiddenException('Choose the learner who owns this fee account.');
  const query = new URLSearchParams({ scope: scope.portal === 'parent' ? 'dependent' : 'self', student_id: scope.studentId,
    ...(invoiceId ? { invoice: invoiceId } : {}) });
  return `/areas/fees/account?${query.toString()}`;
}

function managedArrangement(invoiceId: string, requestId?: string) {
  return requestId ? financeArrangementHref(requestId, invoiceId) : `/areas/fees/ledger?view=arrangements&invoice=${invoiceId}`;
}

function readArrangement(managed: boolean): Capability {
  return {
    name: managed ? managedSourceName : sourceName, domain: 'fees', portals: managed ? staff : family, kind: 'read',
    ...(managed ? managerAuthority : {}),
    title: managed ? 'Read a managed invoice’s instalment arrangements' : 'Read an invoice’s instalment arrangements',
    description: managed
      ? 'Open one authorized Finance invoice and optionally one exact instalment proposal from the current Finance Work queue. Shows the schedule, balance and whether the signed-in reviewer can decide it.'
      : 'Read requests, decisions and the payable balance for one invoice in the selected learner’s fee account. Find the invoice in the fee workspace first. An optional request ID selects exact proposal details.',
    observationSafety: 'verified_read', schema: selection, contract: observed('Reads arrangements and balance for one exact authorized fee invoice.'),
    request(args, scope) {
      if (!managed && !scope.studentId) throw new ForbiddenException('Choose the learner who owns this fee account.');
      return { method: 'GET', path: `/schools/${scope.schoolId}/fees/arrangements/workspace`,
        query: { ...(!managed ? { student_id: scope.studentId } : {}), invoice_id: selection.parse(args).id } };
    },
    sourceProjection(raw, args, scope) {
      const data = arrangementQuery.parse(raw), invoice = data.invoices[0]!;
      if (data.school_id !== scope.schoolId || invoice.id !== args.id || (managed ? !data.can_manage : invoice.student_id !== scope.studentId)) {
        throw new ConflictException('The instalment record is outside the selected fee account.');
      }
      // Keep the existing family invoice source hash for pending requests across upgrades.
      if (!managed && !args.request_id) return arrangementSummary.parse(data);
      if (args.request_id) {
        const selected = invoice.requests.find(request => request.id === args.request_id);
        if (!selected) throw new ConflictException('The proposal is unavailable for this invoice.');
        invoice.requests = [selected];
      } else invoice.requests = invoice.requests.slice(0, 20);
      return data;
    },
    modelProjection(value, args) {
      const data = managed || args?.request_id ? arrangementQuery.parse(value) : arrangementSummary.parse(value);
      const invoices = data.invoices.map(({ basis_hash, basis_revision, stream_revision, ...invoice }) => {
        void basis_hash; void basis_revision; void stream_revision; return invoice;
      });
      return feeModelProjection({ today: data.today, invoices, reviewer: data.review_route.reviewer?.label });
    },
    screen(args, scope) {
      const { id, request_id } = selection.parse(args);
      return managed ? managedArrangement(id, request_id) : familyAccount(scope, id);
    },
  };
}

function bindRequest(args: unknown, raw: unknown, allowed: (request: z.infer<typeof requestSnapshot>) => boolean) {
  const input = requestTarget.parse(args), invoice = arrangementQuery.parse(raw).invoices[0]!;
  const request = invoice.requests.find(item => item.id === input.request_id);
  if (invoice.id !== input.id || !request || request.status !== 'pending' || !allowed(request)) {
    throw new ForbiddenException('This exact proposal cannot be changed by the signed-in account.');
  }
  return { ...input, expected_revision: invoice.stream_revision,
    body: { invoice_reference: invoice.reference, learner: invoice.student_label, schedule: request.schedule, balance_paise: invoice.balance_paise } };
}

function exactInstalmentResult(raw: unknown, input: z.infer<typeof reviewedRequest>) {
  const result = financeArrangementResult.parse(raw);
  if (result.request_id !== input.request_id || result.invoice_id !== input.id || result.revision !== input.expected_revision + 1) {
    throw new Error('The recorded instalment outcome does not match the reviewed action.');
  }
  return result;
}

export const financeParityCapabilities: readonly Capability[] = [
  readArrangement(false),
  readArrangement(true),
  {
    name: 'find_fee_instalment_reviews', title: 'My fee instalment reviews', domain: 'fees', portals: staff, kind: 'read',
    ...managerAuthority, schema: workInput, observationSafety: 'verified_read',
    description: 'List pending instalment proposals actually assigned to the signed-in Finance reviewer. Returns the invoice and exact proposal IDs for read_managed_invoice_instalments.',
    contract: observed('Reads neutral fee proposal entries from the current actor’s existing Work queue.'),
    request: () => ({ method: 'GET', path: '/workspace', query: { projection_only: '1' } }),
    sourceProjection(raw, args, scope) {
      const { context, work } = financeWork.parse(raw);
      if (context.actor_user_id !== scope.userId || context.institution_id !== scope.schoolId) throw new ConflictException('Finance Work does not match the current account.');
      const page = workInput.parse(args).page;
      const rows = work.items.flatMap(item => {
        if (item.direction !== 'needs_me' || item.source?.domain !== 'finance' || item.source.kind !== 'fee_instalment_request'
          || !item.href.startsWith('/areas/fees/ledger?')) return [];
        const query = new URLSearchParams(item.href.split('?')[1]);
        const invoiceId = z.uuid().safeParse(query.get('invoice')), requestId = z.uuid().safeParse(item.source.id);
        if (!invoiceId.success || !requestId.success || query.get('arrangement') !== requestId.data || query.get('view') !== 'arrangements') return [];
        return [{ id: invoiceId.data, request_id: requestId.data, title: item.title, due_at: item.due_at ?? null }];
      });
      return { page, has_more: rows.length > page * 20, results: rows.slice((page - 1) * 20, page * 20) };
    },
    screen: () => '/areas/fees/ledger?view=arrangements',
  },
  {
    name: 'request_fee_instalments', title: 'Request instalments for a fee invoice', domain: 'fees', portals: family, kind: 'write',
    description: 'Prepare a request to the current Finance reviewer for one invoice in the selected learner’s fee account. Use the outstanding amount from the app and the dated amounts supplied by the user. Amounts are integer paise (100 paise per INR). This does not pay the fee or approve a schedule.',
    schema: review, toolSchema: toolInput, contract: reviewed('Sends a dated instalment proposal to the current Finance reviewer without paying or changing the invoice.', 'Send instalment request'),
    parseArguments(value) { const { id, ...body } = toolInput.parse(value); return { id, body }; },
    recordArguments: args => ({ id: args.id }),
    prepare: {
      read: sourceName,
      input: args => ({ id: args.id }),
      bind(args, raw, scope) {
        const data = arrangementSummary.parse(raw), invoice = data.invoices[0]!, body = schedule.parse(args.body);
        const reviewer = data.review_route.reviewer;
        if (args.id !== invoice.id || invoice.student_id !== scope.studentId || !invoice.can_request ||
          data.review_route.state !== 'ready' || !reviewer || reviewer.user_id === scope.userId) {
          throw new ForbiddenException('An instalment proposal cannot be sent for this invoice in the current account.');
        }
        if (body.schedule.some(item => item.due_on < data.today) || body.schedule.reduce((total, item) => total + item.amount_paise, 0) !== invoice.balance_paise) {
          throw new ConflictException('Use current or future dates and instalment amounts that add up to the invoice balance.');
        }
        return { id: invoice.id, expected_revision: invoice.stream_revision, basis_hash: invoice.basis_hash, basis_revision: invoice.basis_revision,
          body: { ...body, invoice_reference: invoice.reference, learner: invoice.student_label, reviewer: reviewer.label, balance_paise: invoice.balance_paise } };
      },
    },
    request(args, scope, actionId) {
      const exact = review.parse(args);
      const command = requestInstalments.parse({ schedule: exact.body.schedule, note: exact.body.note, command_id: actionId, request_id: actionId,
        expected_revision: exact.expected_revision, basis_hash: exact.basis_hash, basis_revision: exact.basis_revision });
      return { method: 'POST', path: `/schools/${scope.schoolId}/fees/invoices/${exact.id}/arrangements/request`, body: command };
    },
    receiptProjection(raw, args, _scope, actionId) {
      const { id, expected_revision } = review.parse(args);
      const result = financeArrangementResult.parse(raw);
      if (result.id !== actionId || result.invoice_id !== id || result.revision !== expected_revision + 1) {
        throw new Error('The recorded instalment request does not match the review.');
      }
      return result;
    },
    screen: (args, scope) => familyAccount(scope, target.parse({ id: args.id }).id),
  },
  {
    name: 'decide_fee_instalments', title: 'Record the Finance decision on a payment plan', domain: 'fees', portals: staff, kind: 'write',
    ...managerAuthority, schema: reviewedDecision, toolSchema: decisionTool,
    description: 'Prepare the named Finance reviewer’s explicit approve or decline decision on one current proposal from their queue. Never decide on their behalf. A decline needs their stated explanation. Approval records agreed dates and does not record any payment.',
    contract: reviewed('Records the current designated Finance reviewer’s exact decision on this dated proposal without changing the ledger.', 'Confirm Finance decision'),
    parseArguments: value => decisionTool.parse(value),
    recordArguments: args => ({ id: args.id, request_id: args.request_id }),
    prepare: {
      read: managedSourceName,
      input: args => ({ id: args.id, request_id: args.request_id }),
      bind(args, raw) {
        const fields = decision.parse({ decision: args.decision, response: args.response });
        const bound = bindRequest({ id: args.id, request_id: args.request_id }, raw,
          request => request.can_decide && (fields.decision !== 'approved' || request.can_approve));
        return { ...bound, body: { ...bound.body, ...fields } };
      },
    },
    request(args, scope, actionId) {
      const exact = reviewedDecision.parse(args);
      const body = decideInstalments.parse({ command_id: actionId, expected_revision: exact.expected_revision,
        decision: exact.body.decision, response: exact.body.response });
      return { method: 'POST', path: `/schools/${scope.schoolId}/fees/arrangements/${exact.request_id}/decision`, body };
    },
    receiptProjection(raw, args) {
      const exact = reviewedDecision.parse(args), result = exactInstalmentResult(raw, exact);
      if (result.decision !== exact.body.decision) throw new Error('The recorded Finance decision does not match the review.');
      return result;
    },
    screen: args => managedArrangement(args.id, args.request_id),
  },
  {
    name: 'withdraw_fee_instalments', title: 'Withdraw my pending payment plan request', domain: 'fees', portals: family, kind: 'write',
    schema: reviewedWithdrawal, toolSchema: requestTarget,
    description: 'Close one pending instalment proposal made by the signed-in requester for the selected learner. Resolve the exact invoice and proposal first. Earlier approved schedules and actual receipts remain.',
    contract: reviewed('Withdraws this exact pending proposal without changing earlier plans or payments.', 'Withdraw this request'),
    parseArguments: value => requestTarget.parse(value),
    recordArguments: args => ({ id: args.id, request_id: args.request_id }),
    prepare: {
      read: sourceName,
      input: args => ({ id: args.id, request_id: args.request_id }),
      bind: (args, raw) => bindRequest(args, raw, request => request.can_withdraw),
    },
    request(args, scope, actionId) {
      const exact = reviewedWithdrawal.parse(args);
      return { method: 'POST', path: `/schools/${scope.schoolId}/fees/arrangements/${exact.request_id}/withdraw`,
        body: withdrawInstalments.parse({ command_id: actionId, expected_revision: exact.expected_revision }) };
    },
    receiptProjection: (raw, args) => exactInstalmentResult(raw, reviewedWithdrawal.parse(args)),
    screen: (args, scope) => familyAccount(scope, args.id),
  },
];
