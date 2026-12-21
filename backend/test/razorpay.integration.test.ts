import { setFeeFixtureCountry } from "./fee-region.test-support.js";
import { guardianFeeReviewServices, linkGuardianFeeFixtureActor } from "./fee-review.test-support.js";
import { ensureFixtureGuardianProfile } from "./fixture-guardian-profile.test-support.js";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { DatabaseService } from "../src/database/database.service.js";
import { OperationsService } from "../src/operations/operations.service.js";
import type { FeeReviewService } from "../src/operations/fee-review.service.js";
import type { AuthUser } from "../src/common/request.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { RazorpayClient, type RazorpayPayment } from "../src/operations/razorpay.client.js";
import { RazorpayService } from "../src/operations/razorpay.service.js";
import { PaymentEmailService } from '../src/operations/payment-email.service.js';
import * as transport from '../src/common/email-transport.js';
import * as configuration from '../src/config.js';
import { createStaffCoverageReconciliationTestDouble } from './staff-coverage-reconciliation.test-support.js';
const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
const url = isolated ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/unused";
describe.skipIf(!isolated)("Razorpay sandbox invoice integration", () => {
  const pool = new Pool({ connectionString: url, max: 1 });
  let db: DatabaseService; let service: FeeReviewService; let operations: OperationsService;
  let school: string; let student: string; let parent: AuthUser; let admin: AuthUser; let outsider: AuthUser; let learner: AuthUser;
  async function user(role: AuthUser["role"]): Promise<AuthUser> {
    const id = randomUUID(); const name = `fees-${id}`;
    await pool.query("INSERT INTO users(id,username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'unused','Fee','Tester',$4)", [id, name, `${name}@example.test`, role]);
    return { id, username: name, email: `${name}@example.test`, first_name: "Fee", last_name: "Tester", role, is_active: true };
  }
  async function invoice(amount = 10000) {
    return (await pool.query("INSERT INTO fee_invoices(school_id,student_id,reference,description,amount_paise,due_on,created_by) VALUES($1,$2,$3,'Tuition', $4,current_date,$5) RETURNING id", [school, student, randomUUID(), amount, admin.id])).rows[0].id as string;
  }
  const gateway = new RazorpayClient();
  let payments: RazorpayService;
  const providerPayment = (order: { order_id: string; amount: number }, overrides: Partial<RazorpayPayment> = {}): RazorpayPayment => ({ id: `pay_${randomUUID().replaceAll("-", "")}`, order_id: order.order_id, amount: order.amount, currency: "INR", status: "captured", captured: true, ...overrides });
  async function confirm(id: string, order: { order_id: string; amount: number }, payment = providerPayment(order)) {
    vi.spyOn(gateway, "request").mockResolvedValue(payment);
    return payments.verify(parent, school, id, { razorpay_order_id: order.order_id, razorpay_payment_id: payment.id, razorpay_signature: "a".repeat(64) });
  }
  const claim = (reference: string = randomUUID()) => ({ kind: "payment", amount_paise: 4000, method: "bank_transfer", reference, note: "Transferred today", idempotency_key: randomUUID() });

  beforeAll(async () => {
    db = new DatabaseService(); operations = new OperationsService(db, createStaffCoverageReconciliationTestDouble()); service = guardianFeeReviewServices(db, operations).service;
    payments = new RazorpayService(db, gateway);
    vi.spyOn(gateway, "enabled").mockReturnValue(true);
    vi.spyOn(gateway, "keyId").mockReturnValue("rzp_test_fixture");
    vi.spyOn(gateway, "verify").mockImplementation(() => {});
    vi.spyOn(gateway, "request").mockImplementation((_path, body) => Promise.resolve(Object.assign({}, body, { id: `order_${randomUUID().replaceAll("-", "")}` })));
    admin = await user("admin"); parent = await user("parent"); outsider = await user("parent"); learner = await user("student");
    school = (await pool.query("INSERT INTO schools(name,code) VALUES('Review Test School',$1) RETURNING id", [randomUUID().slice(0, 25)])).rows[0].id;
    await setFeeFixtureCountry(db, school, admin.id, "IN");
    for (const [actor, role] of [[admin, "admin"], [parent, "guardian"], [outsider, "guardian"], [learner, "student"]] as const) await pool.query("INSERT INTO school_memberships(school_id,user_id,role) VALUES($1,$2,$3)", [school, actor.id, role]);
    student = (await pool.query("INSERT INTO students(user_id,school_id,admission_number) VALUES($1,$2,$3) RETURNING id", [learner.id, school, randomUUID()])).rows[0].id;
    const p = (await pool.query("INSERT INTO parents(user_id) VALUES($1) RETURNING id", [parent.id])).rows[0].id;
    await ensureFixtureGuardianProfile(pool,{schoolId:school,guardianId:p,firstName:parent.first_name,lastName:parent.last_name});
    await pool.query("INSERT INTO guardian_relationships(school_id,student_id,guardian_id,relationship) VALUES($1,$2,$3,'guardian')", [school, student, p]);
    for (const actor of [admin, parent, learner]) await linkGuardianFeeFixtureActor(db, guardianFeeReviewServices(db, operations).core, school, actor, admin.id);
  });
  afterAll(async () => { await db?.destroy(); await pool.end(); });
  it("blocks new orders outside confirmed India and still reconciles an existing order", async () => {
    const id = await invoice(), otherInvoice = await invoice();
    const order = await payments.create(parent, school, id, { amount_paise: 2000 });
    // The test gateway method is a vi.fn without a this binding.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const provider = vi.mocked(gateway.request);
    const configSpy = vi.spyOn(configuration, "config").mockReturnValue({ ...configuration.config(), RAZORPAY_ENABLED: true });
    try {
      for (const [country, status] of [["GB", "complete"], ["IN", "draft"], ["ZZ", "complete"]]) {
        await setFeeFixtureCountry(db, school, admin.id, country!, status);
        const callsBefore = provider.mock.calls.length;
        await expect(payments.create(parent, school, otherInvoice, { amount_paise: 2000 })).rejects.toThrow(/requires India/);
        expect(await payments.create(parent, school, id, { amount_paise: 2000 })).toEqual(order);
        expect(provider.mock.calls).toHaveLength(callsBefore);
        expect(await service.workspace(parent, school, student, undefined, id)).toMatchObject({
          currency: "INR", online_payments_enabled: false, payment_mode: null, invoices: [{ id }],
        });
      }
      await setFeeFixtureCountry(db, school, admin.id, "GB");
      const captured = providerPayment(order);
      provider.mockResolvedValueOnce({ items: [captured] });
      const result = await payments.status(parent, school, id);
      expect(result[0]).toMatchObject({ state: "captured" });
      const { payment_id: paymentId } = (await pool.query<{ payment_id: string }>(
        "SELECT payment_id FROM fee_gateway_orders WHERE id=$1", [order.id])).rows[0]!;
      expect(result[0]).toMatchObject({ payment_id: paymentId });
      expect((await payments.receipt(parent, school, id, paymentId)).subarray(0, 5).toString()).toBe("%PDF-");
      await expect(payments.receipt(outsider, school, id, paymentId)).rejects.toThrow(/guardian/);
      expect((await pool.query("SELECT count(*)::int AS count FROM fee_gateway_orders WHERE invoice_id=$1", [otherInvoice])).rows[0].count).toBe(0);
    } finally {
      configSpy.mockRestore();
      await setFeeFixtureCountry(db, school, admin.id, "IN");
    }
    expect(await service.workspace(parent, school, student, undefined, id)).toMatchObject({ online_payments_enabled: configuration.config().RAZORPAY_ENABLED });
  });
  it("keeps legacy UPI settings intact and hides them from families outside India", async () => {
    const id = await invoice();
    const details = { payee_name: "Fixture finance office", upi_id: "finance@fixturebank", instructions: "Check with the finance office." };
    await service.settings(admin, school, { ...details, expected_revision: 0 });
    try {
      await setFeeFixtureCountry(db, school, admin.id, "GB");
      expect(await service.workspace(parent, school, student, undefined, id)).toMatchObject({
        payment_settings: { ...details, upi_id: "", revision: 1 },
      });
      await expect(service.settings(admin, school, { ...details, upi_id: "replacement@fixturebank", expected_revision: 1 }))
        .rejects.toThrow(/New INR charges/);
      expect(await service.workspace(admin, school, undefined, undefined, id)).toMatchObject({
        payment_settings: { ...details, revision: 1 },
      });
      await service.settings(admin, school, { ...details, upi_id: "", expected_revision: 1 });
    } finally {
      await setFeeFixtureCountry(db, school, admin.id, "IN");
    }
  });
  it("rejects other families, students and cross-school checkout", async () => {
    const id = await invoice();
    for (const actor of [outsider, learner]) await expect(payments.create(actor, school, id, { amount_paise: 1000 })).rejects.toThrow(/guardian/);
    await expect(payments.create(parent, randomUUID(), id, { amount_paise: 1000 })).rejects.toThrow(/guardian/);
    await expect(payments.create(parent, school, id, { amount_paise: 10001 })).rejects.toThrow(/balance/);
    await expect(payments.create(parent, school, id, { amount_paise: 99 })).rejects.toThrow();
  });
  it("reuses an invoice checkout across retries and rejects changed amounts", async () => {
    const id = await invoice(); const first = await payments.create(parent, school, id, { amount_paise: 2000 });
    expect(await payments.create(parent, school, id, { amount_paise: 2000 })).toEqual(first);
    await expect(payments.create(parent, school, id, { amount_paise: 1000 })).rejects.toThrow(/existing checkout/);
  });
  it("blocks checkout when an offline claim is pending", async () => {
    const id = await invoice(); await service.submit(parent, school, id, claim());
    await expect(payments.create(parent, school, id, { amount_paise: 2000 })).rejects.toThrow(/awaiting school/);
  });
  it("never trusts authorization, wrong amounts, currency or another provider order", async () => {
    const id = await invoice(); const order = await payments.create(parent, school, id, { amount_paise: 2000 });
    for (const mismatch of [{ amount: 1999 }, { currency: "USD" }, { order_id: "order_elsewhere" }]) await expect(confirm(id, order, providerPayment(order, mismatch))).rejects.toThrow(/match/);
    const authorized=providerPayment(order, {status:"authorized",captured:false});
    expect(await confirm(id, order, authorized)).toEqual({ state: "pending", payment_id: null });
    expect(await confirm(id, order, authorized)).toEqual({ state: "pending", payment_id: null });
    const statusEvents=(await pool.query(`SELECT e.payload,e.audience_user_ids,
      event_source_is_valid(e.school_id,e.event_type,e.aggregate_type,e.aggregate_id,e.payload) valid,
      event_user_is_authorized(e.school_id,e.event_type,e.payload,$2) guardian_allowed,
      event_user_is_authorized(e.school_id,e.event_type,e.payload,$3) outsider_allowed
      FROM event_outbox e JOIN fee_checkout_status_receipts r ON r.id=e.aggregate_id
      WHERE r.order_id=$1 AND e.event_type='fees.checkout.status.changed'`,[order.id,parent.id,outsider.id])).rows;
    expect(statusEvents).toHaveLength(1);
    expect(statusEvents[0]).toMatchObject({payload:{invoice_id:id,student_id:student},valid:true,guardian_allowed:true,outsider_allowed:false});
    expect(statusEvents[0].audience_user_ids).toContain(parent.id);
    expect(JSON.stringify(statusEvents)).not.toContain(authorized.id);
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payments WHERE invoice_id=$1", [id])).rows[0].count).toBe(0);
    const captured = providerPayment(order);
    const [one, two] = await Promise.all([confirm(id, order, captured), confirm(id, order, captured)]);
    expect(one).toEqual(two); expect(one.state).toBe("captured");
    expect(await confirm(id,order,{...captured,status:'authorized',captured:false})).toEqual(one);
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payments WHERE invoice_id=$1", [id])).rows[0].count).toBe(1);
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payment_emails WHERE order_id=$1 AND payment_state='captured'",[order.id])).rows[0].count).toBe(1);
    expect((await payments.receipt(parent,school,id,one.payment_id!)).subarray(0,5).toString()).toBe('%PDF-');
    await expect(payments.receipt(outsider,school,id,one.payment_id!)).rejects.toThrow(/guardian/);
    await expect(payments.receipt(parent,school,await invoice(),one.payment_id!)).rejects.toThrow(/not found/);
    const event = (await pool.query("SELECT audience_user_ids,payload FROM event_outbox WHERE aggregate_id=$1", [order.id])).rows[0];
    expect(event.audience_user_ids).toContain(parent.id); expect(event.audience_user_ids).not.toContain(outsider.id);
    expect(event.payload).not.toHaveProperty("provider_payment_id");
    expect(event.payload.refresh).toEqual(["fees", "parent.home", "principal.home"]);
  });
  it("preserves captured funds for review when another payment changes the balance", async () => {
    vi.spyOn(gateway, "request").mockImplementation((_path, body) => Promise.resolve(Object.assign({}, body, { id: `order_${randomUUID().replaceAll("-", "")}` })));
    const id = await invoice(); const order = await payments.create(parent, school, id, { amount_paise: 10000 });
    await operations.payment(admin, school, id, { amount_paise: 10000, method: "cash", reference: "counter", idempotency_key: randomUUID() });
    expect((await confirm(id, order)).state).toBe("review_required");
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payments WHERE invoice_id=$1", [id])).rows[0].count).toBe(1);
  });
  it("deduplicates signed webhook deliveries and rejects event ID reuse", async () => {
    vi.spyOn(gateway, "request").mockImplementation((_path, body) => Promise.resolve(Object.assign({}, body, { id: `order_${randomUUID().replaceAll("-", "")}` })));
    const id = await invoice(); const order = await payments.create(parent, school, id, { amount_paise: 3000 });
    const payment = providerPayment(order);
    vi.spyOn(gateway, "verifyWebhook").mockImplementation(() => {});
    vi.spyOn(gateway, "request").mockResolvedValue(payment);
    const raw = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } }));
    const eventId = randomUUID();
    expect(await payments.webhook(raw, "test-signature", eventId)).toEqual({ received: true });
    expect(await payments.webhook(raw, "test-signature", eventId)).toEqual({ received: true });
    await expect(payments.webhook(Buffer.from(raw.toString() + " "), "test-signature", eventId)).rejects.toThrow(/reused/);
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payments WHERE invoice_id=$1", [id])).rows[0].count).toBe(1);
  });
  it('sends one captured PDF email, skips unverified accounts, and never silently retries an ambiguous send',async()=>{
    await pool.query("UPDATE fee_payment_emails SET delivery_state='skipped' WHERE order_id IN (SELECT id FROM fee_gateway_orders WHERE school_id=$1)",[school]);
    const configSpy=vi.spyOn(configuration,'config').mockReturnValue({...configuration.config(),INVITATION_EMAIL_ENABLED:true,PUBLIC_URL:'https://school.example.test'});
    const sender=vi.spyOn(transport,'sendTransactionalEmail').mockResolvedValue(undefined);
    const worker=new PaymentEmailService(db);
    async function paid(){
      vi.spyOn(gateway,'request').mockImplementation((_path,body)=>Promise.resolve(Object.assign({},body,{id:`order_${randomUUID().replaceAll('-','')}`})));
      const id=await invoice();const order=await payments.create(parent,school,id,{amount_paise:1000});await confirm(id,order);return order;
    }
    try {
      await paid();await worker.deliverPending();expect(sender).not.toHaveBeenCalled();
      await pool.query('UPDATE users SET email_verified_at=now() WHERE id=$1',[parent.id]);
      const order=await paid();await worker.deliverPending();await worker.deliverPending();
      expect(sender).toHaveBeenCalledTimes(1);
      expect(sender.mock.calls[0]![0]).toMatchObject({to:parent.email,senderName:'ThatCampus · Pathyakram',attachments:[{contentType:'application/pdf'}]});
      expect(Buffer.from(sender.mock.calls[0]![0].attachments![0]!.content,'base64').subarray(0,5).toString()).toBe('%PDF-');
      expect((await pool.query('SELECT delivery_state FROM fee_payment_emails WHERE order_id=$1',[order.id])).rows[0].delivery_state).toBe('accepted');
      sender.mockRejectedValue(new Error('timeout after possible acceptance'));
      const uncertain=await paid();await worker.deliverPending();await worker.deliverPending();expect(sender).toHaveBeenCalledTimes(2);
      expect((await pool.query('SELECT delivery_state FROM fee_payment_emails WHERE order_id=$1',[uncertain.id])).rows[0].delivery_state).toBe('unknown');
      expect((await pool.query('SELECT state FROM fee_gateway_orders WHERE id=$1',[uncertain.id])).rows[0].state).toBe('captured');
    } finally {sender.mockRestore();configSpy.mockRestore();}
  });
  it('persists provider-verified failed attempts without recording a receipt',async()=>{
    vi.spyOn(gateway,'request').mockImplementation((_path,body)=>Promise.resolve(Object.assign({},body,{id:`order_${randomUUID().replaceAll('-','')}`})));
    const id=await invoice();const order=await payments.create(parent,school,id,{amount_paise:1000});
    vi.spyOn(gateway,'request').mockResolvedValue({items:[providerPayment(order,{status:'failed',captured:false})]});
    expect((await payments.status(parent,school,id))[0]).toMatchObject({state:'failed',payment_id:null});
    expect((await pool.query("SELECT count(*)::int AS count FROM fee_payment_emails WHERE order_id=$1 AND payment_state='failed'",[order.id])).rows[0].count).toBe(1);
  });
  it("recovers missed callbacks through the status endpoint and rejects revoked guardians", async () => {
    vi.spyOn(gateway, "request").mockImplementation((_path, body) => Promise.resolve(Object.assign({}, body, { id: `order_${randomUUID().replaceAll("-", "")}` })));
    const id = await invoice(); const order = await payments.create(parent, school, id, { amount_paise: 3000 });
    vi.spyOn(gateway, "request").mockResolvedValue({ items: [providerPayment(order)] });
    const result = await payments.status(parent, school, id);
    expect(result[0]).toMatchObject({ state: "captured" });
    await pool.query("UPDATE school_memberships SET is_active=false WHERE school_id=$1 AND user_id=$2", [school, parent.id]);
    await expect(payments.status(parent, school, id)).rejects.toThrow(/guardian/);
  });
});
