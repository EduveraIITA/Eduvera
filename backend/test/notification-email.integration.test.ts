import type * as ConfigModule from "../src/config.js";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { DatabaseService } from "../src/database/database.service.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";
import { changeNotificationEmail, deliverPendingNotificationMail, notificationChannelStatus } from "../src/school/notification-email.js";
import { sendTransactionalEmail } from "../src/common/email-transport.js";

vi.mock("../src/config.js",async load=>{
  const source=await load<typeof ConfigModule>();
  return {...source,config:()=>({...source.config(),INVITATION_EMAIL_ENABLED:true,PUBLIC_URL:"https://app.example.test"})};
});
vi.mock("../src/common/email-transport.js",()=>({sendTransactionalEmail:vi.fn().mockResolvedValue({provider_message_id:"fixture-email"})}));
const isolated=process.env.TEST_DATABASE_ISOLATED==="true";
if(isolated)requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
let db:DatabaseService;
afterAll(async()=>{await db?.destroy();});
describe.skipIf(!isolated)("Account notification email",()=>{
  it("requires verified opt-in, delivers only visible new updates and is idempotent", async()=>{
    db=new DatabaseService();
    const fixture=await createClassPracticeFixture(db), user=fixture.owner;
    await db.updateTable("users").set({email_verified_at:new Date()}).where("id","=",user.id).execute();
    expect(await notificationChannelStatus(db,user.id)).toMatchObject({email:{enabled:false,available:true}});
    const old=await db.insertInto("notifications").values({recipient_id:user.id,kind:"general",title:"Older",
      body:"Private",dedupe_key:`synthetic:${randomUUID()}`,created_at:new Date(Date.now()-10000)}).returning("id").executeTakeFirstOrThrow();
    // An empty opted-in audience must not execute the deeply nested visibility scan,
    // even when there is a fresh notification for an ordinary active account.
    const rollback = new Error("rollback empty-audience probe");
    await expect(db.transaction().execute(async tx=>{
      await tx.updateTable("notification_preferences").set({email_enabled_at:null}).execute();
      const queries=vi.spyOn(tx,"executeQuery");
      expect(await deliverPendingNotificationMail(tx,1)).toBe(0);
      expect(queries.mock.calls.some(([query])=>typeof query==='object' && 'sql' in query && query.sql.includes('notification_is_currently_visible'))).toBe(false);
      queries.mockRestore();
      throw rollback;
    })).rejects.toBe(rollback);
    const enabled=await changeNotificationEmail(db,user.id,{expected_revision:0,enabled:true});
    expect(enabled).toMatchObject({revision:1,email:{enabled:true}});
    const row=await db.insertInto("notifications").values({recipient_id:user.id,kind:"general",title:"Private learner name",
      body:"Sensitive content",dedupe_key:`synthetic:${randomUUID()}`,created_at:new Date(Date.now()+1000)}).returning("id").executeTakeFirstOrThrow();
    const muted=await db.insertInto("notifications").values({recipient_id:user.id,kind:"general",title:"Muted",
      body:"Muted",routine_category:"fee_activity",dedupe_key:`synthetic:${randomUUID()}`,created_at:new Date(Date.now()+1000)}).returning("id").executeTakeFirstOrThrow();
    await db.updateTable("notification_preferences").set({muted_categories:["fee_activity"]}).where("user_id","=",user.id).execute();
    const send=vi.mocked(sendTransactionalEmail);
    await deliverPendingNotificationMail(db,10);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({subject:"New ThatCampus update",idempotencyKey:`notification/${row.id}`}));
    const message=send.mock.calls.find(call=>call[0].idempotencyKey===`notification/${row.id}`)![0];
    expect(JSON.stringify(message)).not.toContain("Sensitive content");
    expect(JSON.stringify(message)).not.toContain("Private learner name");
    expect(send.mock.calls.some(call=>[old.id,muted.id].some(id=>call[0].idempotencyKey===`notification/${id}`))).toBe(false);
    await deliverPendingNotificationMail(db,10);
    expect(send.mock.calls.filter(call=>call[0].idempotencyKey===`notification/${row.id}`)).toHaveLength(1);
    expect(await changeNotificationEmail(db,user.id,{expected_revision:1,enabled:false})).toMatchObject({revision:2,email:{enabled:false}});
  });
});
