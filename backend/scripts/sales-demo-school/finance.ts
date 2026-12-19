import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { DemoContext } from './shared.js';

interface Invoice {
  id: string;
  student_id: string;
  reference: string;
  amount_paise: number;
  paid_paise: number;
  balance_paise: number;
}
interface Ledger {
  invoices: Invoice[];
  payments: { id: string; invoice_id: string; amount_paise: number; reference: string }[];
  totals: { billed: number; received: number; outstanding: number; invoices: number };
  pagination: { next_cursor: string | null };
  online_payments_enabled: boolean;
}

function paymentKey(reference: string): string {
  const value = createHash('sha256').update(`nirvaan-school-demo:${reference}`).digest('hex');
  return `${value.slice(0,8)}-${value.slice(8,12)}-4${value.slice(13,16)}-a${value.slice(17,20)}-${value.slice(20,32)}`;
}

/** Synthetic INR charges and recorded offline examples. No payment processor,
 * external transfer, real bank details or customer records are used. */
export async function seedSchoolFinance(ctx: DemoContext) {
  const owner = ctx.actors.owner;
  const path = `/api/v1/schools/${ctx.schoolId}/fees`;
  const existing = new Map<string,Invoice>();
  let cursor: string | null = null;
  do {
    const page: Ledger = await owner.json(`${path}/?${new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) })}`);
    for (const invoice of page.invoices) existing.set(invoice.reference, invoice);
    cursor = page.pagination.next_cursor;
  } while(cursor);

  let billed = 0, collected = 0, paidCount = 0, partialCount = 0, unpaidCount = 0;
  const invoiceIds: string[] = [];
  async function issue(studentId: string, reference: string, amount: number, due: string, paid: number, index: number) {
    const description = reference.includes('NOV') ? 'November tuition · fictional demo' : 'December tuition · fictional demo';
    const retained = existing.get(reference);
    let invoice = retained;
    if(!invoice) invoice = await owner.json<Invoice>(`${path}/invoices/`, 'POST', { student_id: studentId, reference, description, amount_paise: amount, due_on: due });
    assert.equal(invoice.student_id,studentId);assert.equal(Number(invoice.amount_paise),amount);
    const alreadyPaid = Number(retained?.paid_paise ?? 0);
    assert.ok(alreadyPaid<=paid,`Unexpected existing payment on ${reference}`);
    if (alreadyPaid<paid) {
      assert.equal(alreadyPaid,0,'A partially committed seed payment needs reconciliation');
      const receiptReference=`DEMO-R-${reference}`;
      const method=index%3===0?'cash':'bank_transfer';
      const receipt=await owner.json<{invoice_id:string;amount_paise:number;reference:string}>(`${path}/invoices/${invoice.id}/payments/`,'POST',{
        amount_paise:paid,method,reference:receiptReference,idempotency_key:paymentKey(receiptReference),
      });
      assert.equal(receipt.invoice_id,invoice.id);assert.equal(Number(receipt.amount_paise),paid);assert.equal(receipt.reference,receiptReference);
    }
    invoiceIds.push(invoice.id);billed+=amount;collected+=paid;
    if(paid===amount)paidCount++;else if(paid>0)partialCount++;else unpaidCount++;
  }

  for (const [classIndex,section] of ctx.batches.entries()) {
    for(const [learnerIndex,learner] of section.learners.entries()) {
      const index=classIndex*24+learnerIndex;
      const amount=(4800+Math.floor(classIndex/2)*300)*100;
      const paid=index===0?amount/2:index%10<7?amount:index%10===7?amount/2:0;
      const reference=`NGS-DEMO-DEC26-${String(index+1).padStart(3,'0')}`;
      await issue(learner.studentId,reference,amount,'2026-12-10',paid,index);
    }
    console.log(`Finance: ${section.name}, 24 fictional tuition accounts recorded`);
  }
  // One paid earlier charge makes the learner/guardian demonstration include a
  // genuine retained receipt alongside the recent partly paid obligation.
  const learner=ctx.batches[0]!.learners[0]!;
  await issue(learner.studentId,'NGS-DEMO-NOV26-001',480000,'2026-11-10',480000,0);
  const totals=await owner.json<Ledger>(`${path}/?limit=100`);
  assert.equal(Number(totals.totals.invoices),invoiceIds.length);
  assert.equal(Number(totals.totals.billed),billed);
  assert.equal(Number(totals.totals.received),collected);
  assert.equal(Number(totals.totals.outstanding),billed-collected);
  assert.equal(totals.online_payments_enabled,false);
  const family={student:false,parent:false};
  for(const role of ['student','parent'] as const){
    const actor=ctx.actors[role];const own=await actor.json<Ledger>(`${path}/?student_id=${learner.studentId}`);
    assert.equal(own.invoices.length,2);assert.ok(own.invoices.some(item=>Number(item.balance_paise)>0));assert.ok(own.payments.length>=2);
    const outsider=ctx.batches[0]!.learners[1]!;
    assert.equal((await actor.request(`${path}/?student_id=${outsider.studentId}`)).status,403);
    family[role]=true;
  }
  return { invoices:invoiceIds.length, paid:paidCount, partial:partialCount, unpaid:unpaidCount, billedPaise:billed,receivedPaise:collected,outstandingPaise:billed-collected, currency:'INR',onlinePaymentsEnabled:false,familyAccessVerified:family };
}
