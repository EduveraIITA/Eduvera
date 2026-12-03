import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import { chargeCorrectionApply, chargeCorrectionPreview } from '../operations/fee-corrections.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability, Portal } from './catalogue.js';

const authority = { domain: 'fees', portals: ['principal', 'teacher'] as Portal[], permission: 'fees.manage', permissionScope: 'institution' as const };
const id = z.uuid();
const target = z.strictObject({ id });
const change = chargeCorrectionPreview.shape.change;
const sourceInput = target.extend({ change });
const toolInput = sourceInput.extend({ reason: chargeCorrectionApply.shape.reason });
const amount = z.number().int().nonnegative();
const charge = z.object({ amount_paise: amount, description: z.string(), due_on: z.iso.date(), charge_state: z.enum(['active', 'cancelled']),
  paid_paise: amount, balance_paise: amount, credit_paise: amount });
const quote = z.object({ snapshot_hash: chargeCorrectionApply.shape.snapshot_hash, today: z.iso.date(),
  items: z.array(z.object({ invoice_id: id, name: z.string(), reference: z.string(), before: charge, after: charge })).length(1) });
const staged = target.extend({ basis_id: id, change, snapshot_hash: quote.shape.snapshot_hash,
  body: z.strictObject({ reason: toolInput.shape.reason, account_holder: z.string(), invoice_reference: z.string(), before: charge, after: charge }) });
const receipt = z.strictObject({ id, correction_id: id, invoice_ids: z.array(id).length(1), revision: z.literal(1), replayed: z.boolean() });
const sourceName = 'fee_charge_correction_quote';
const scopePath = (schoolId: string) => `/schools/${schoolId}/fees/corrections`;
const feeScreen = (invoiceId: string) => `/areas/fees/ledger?invoice=${invoiceId}`;

export const financeCorrectionCapabilities: readonly Capability[] = [
  {
    ...authority, name: sourceName, title: 'Check a posted charge’s recording correction', kind: 'read', discoveryHidden: true,
    description: 'Read the before and after ledger amounts for one exact invoice using the owning Finance preview.',
    schema: sourceInput, observationSafety: 'verified_read', contract: observed('Calculates the correction’s effect without saving anything or moving money.'),
    request(input, scope) {
      const exact = sourceInput.parse(input);
      return { method: 'POST', path: `${scopePath(scope.schoolId)}/preview`,
        body: chargeCorrectionPreview.parse({ selection: { invoice_ids: [exact.id] }, change: exact.change }) };
    },
    sourceProjection(raw, input) {
      const current = quote.parse(raw);
      if (current.items[0]?.invoice_id !== input.id) throw new ConflictException('The Finance preview does not cover this invoice.');
      return current;
    },
    screen: input => feeScreen(input.id),
  },
  {
    ...authority, name: 'correct_posted_fee_charge', title: 'Correct a posted fee charge recording error', kind: 'write',
    description: 'Prepare an exact correction or cancellation of one posted invoice that the authorized Finance user identifies as a recording error. Find the exact charge and ask for the user’s reason and corrected values. Use integer paise. A credit shown in the review is not a refund, and this cannot move funds.',
    schema: staged, toolSchema: toolInput, recordArguments: input => ({ id: input.id }),
    contract: reviewed('Confirm this posted charge contains a recording error. The exact correction keeps the original in history and moves no money.', 'Confirm recording error'),
    parseArguments: value => toolInput.parse(value),
    prepare: {
      read: sourceName,
      input: input => ({ id: input.id, change: input.change }),
      bind(input, raw) {
        const exact = toolInput.parse(input), { snapshot_hash, items: [item] } = quote.parse(raw);
        if (!item || item.invoice_id !== exact.id) throw new ConflictException('The reviewed charge no longer matched this invoice.');
        if (item.before.amount_paise === item.after.amount_paise && item.before.description === item.after.description &&
          item.before.due_on === item.after.due_on && item.before.charge_state === item.after.charge_state) {
          throw new ConflictException('Choose an actual change to the posted charge.');
        }
        return { id: exact.id, change: exact.change, snapshot_hash, body: { reason: exact.reason,
          account_holder: item.name, invoice_reference: item.reference, before: item.before, after: item.after } };
      },
    },
    request(input, scope, actionId) {
      const exact = staged.parse(input);
      return { method: 'POST', path: scopePath(scope.schoolId), body: chargeCorrectionApply.parse({
        selection: { invoice_ids: [exact.id] }, change: exact.change, snapshot_hash: exact.snapshot_hash, reason: exact.body.reason,
        command_id: actionId, correction_id: actionId, attested_recording_error: true,
      }) };
    },
    receiptProjection(raw, input, _scope, actionId) {
      const exact = staged.parse(input), result = receipt.parse(raw);
      if (result.id !== actionId || result.correction_id !== actionId || result.invoice_ids[0] !== exact.id) {
        throw new Error('The Finance receipt did not confirm the reviewed charge.');
      }
      return result;
    },
    screen: input => feeScreen(input.id),
  },
];
