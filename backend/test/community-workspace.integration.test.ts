import "reflect-metadata";
import { workspaceHiddenTransition } from "../src/campus-model-core/workspace-temporal-projection.js";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { afterAll, describe, expect, it } from "vitest";
import { DatabaseService } from "../src/database/database.service.js";
import { NoticesService } from "../src/notices/notices.service.js";
import { institutionLocalDate } from "../src/institution-activation/progressive-setup.contracts.js";
import type { AuthenticatedRequest, AuthUser } from "../src/common/request.js";
import { createClassPracticeFixture } from "./class-practice.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
let db: DatabaseService;
afterAll(async()=>{ await db?.destroy(); });

function request(authUser: AuthUser): AuthenticatedRequest {
  return { authUser,requestId:randomUUID(),ip:"127.0.0.1" } as AuthenticatedRequest;
}

describe.skipIf(!isolated)("Community Workspace owner reads",()=>{
  it("exposes exact personal announcement obligations, completion, information and follow-up",async()=>{
    db = new DatabaseService();
    const f = await createClassPracticeFixture(db);
    const notices = new NoticesService(db,f.events), schoolId = f.schoolId;
    // An administrator can also have a staff membership. It must never demote
    // authoring authority or multiply the recipient row on acknowledgement.
    await db.insertInto("school_memberships").values({school_id:schoolId,user_id:f.owner.id,role:"staff"}).execute();
    const zone = "Asia/Kolkata", today = institutionLocalDate(zone,new Date());
    const read = (actor:AuthUser) => notices.workspaceSources(actor,schoolId,today,zone,false);
    const publish = async (responseMode:"acknowledgement"|"information",audience:"school_staff"|"school_guardians")=>{
      const draft = await notices.create(request(f.owner),{ school_id:schoolId,idempotency_key:randomUUID(),
        title: `Fixture ${responseMode} ${audience}`,body:"Private announcement body for the exact audience.",
        response_mode:responseMode,response_options:[],priority:"normal",due_at:responseMode==="information"?null:new Date(Date.now()+86_400_000).toISOString(),
        audiences:[{kind:audience}] });
      return notices.publish(request(f.owner),draft.id,{ expected_revision:draft.revision,idempotency_key:randomUUID() });
    };

    const tomorrow=institutionLocalDate(zone,new Date(Date.now()+86_400_000));
    const closure = await db.insertInto("school_calendar_days").values({
      school_id:schoolId,date:tomorrow,label:"Fictional closure",is_instructional:false,kind:"local_holiday",
    }).returning("id").executeTakeFirstOrThrow();
    expect(await f.school.calendarDays(f.guardian,{school_id:schoolId,from:today,to:tomorrow})).toMatchObject([
      {id:closure.id,label:"Fictional closure",date:tomorrow,is_instructional:false},
    ]);

    // OtherTeacher has no class communication assignment. The direct receipt
    // remains accessible with their staff membership alone.
    expect((await notices.workspaceSources(f.owner,schoolId,today,zone,true)).direct_updates).toBe(true);
    const staffNotice = await publish("acknowledgement","school_staff");
    const at=new Date();
    const ownerIdentity=await db.transaction().execute(tx=>f.core.resolveAccountEndpoint(tx,{school_id:schoolId,user_id:f.owner.id,at:at.toISOString()}));
    const guardianIdentity=await db.transaction().execute(tx=>f.core.resolveAccountEndpoint(tx,{school_id:schoolId,user_id:f.guardian.id,at:at.toISOString()}));
    expect(ownerIdentity.acting&&guardianIdentity.acting).toBe(true);
    if(!ownerIdentity.acting||!guardianIdentity.acting)throw Error("Fixture identities are unavailable");
    const next=async(userId:string,personId:string,admin:boolean,instant=at)=>(await sql<{next:Date|null}>`SELECT ${workspaceHiddenTransition({
      schoolId,userId,personId,agentId:userId===f.owner.id?ownerIdentity.agent_id:guardianIdentity.agent_id,namespace:`live:${schoolId}`,at:instant,institutionCommunication:admin,sis:admin,admin,effectiveUntil:null
    })} AS next`.execute(db)).rows[0]!.next;
    const {due_at:due}=(await sql<{due_at:Date|null}>`SELECT due_at FROM school_notices WHERE id=${staffNotice.id}::uuid`.execute(db)).rows[0]!;
    const civil=(await sql<{next:Date}>`SELECT ((${at}::timestamptz AT TIME ZONE timezone)::date+1)::timestamp AT TIME ZONE timezone AS next FROM schools WHERE id=${schoolId}::uuid`.execute(db)).rows[0]!.next;
    expect((await next(f.owner.id,ownerIdentity.person_id,true))?.toISOString()).toBe(new Date(Math.min(new Date(due!).getTime()+1,new Date(civil).getTime())).toISOString());
    expect((await next(f.guardian.id,guardianIdentity.person_id,false))?.toISOString()).toBe(new Date(civil).toISOString());
    // The notice deadline remains a distinct scheduled transition after the
    // intervening school-day rollover. A guardian outside its audience has no deadline.
    const beforeDue=new Date(new Date(due!).getTime()-1);
    expect((await next(f.owner.id,ownerIdentity.person_id,true,beforeDue))?.toISOString()).toBe(new Date(new Date(due!).getTime()+1).toISOString());
    expect((await next(f.guardian.id,guardianIdentity.person_id,false,beforeDue))?.getTime()).toBeGreaterThan(new Date(due!).getTime()+1);
    expect((await read(f.owner)).items).not.toContainEqual(expect.objectContaining({notice_id:staffNotice.id,kind:"follow_up"}));

    const bell = await db.selectFrom("notifications").select("routine_category").where("recipient_id","=",f.otherTeacher.id)
      .where("dedupe_key","like",`notice:${staffNotice.id}:recipient:%`).executeTakeFirstOrThrow();
    expect(bell.routine_category).toBeNull();
    const staff = f.otherTeacher;
    const own = (await read(staff)).items.find(item=>item.notice_id===staffNotice.id);
    expect(own).toMatchObject({kind:"response",recipient_role:"staff"});
    expect((await read(f.owner)).items).toContainEqual(expect.objectContaining({notice_id:staffNotice.id,kind:"response"}));
    const ownerOpened=await notices.open(request(f.owner),staffNotice.id,{});
    await notices.respond(request(f.owner),staffNotice.id,{expected_revision:ownerOpened.revision,idempotency_key:randomUUID()});
    expect((await read(f.owner)).items).toContainEqual(expect.objectContaining({notice_id:staffNotice.id,kind:"completed"}));
    expect((await read(f.guardian)).items).not.toContainEqual(expect.objectContaining({notice_id:staffNotice.id}));
    expect((await read(staff)).direct_updates).toBe(true);
    expect(JSON.stringify(own)).not.toContain("Private announcement body");
    const opened = await notices.open(request(staff),staffNotice.id,{});
    expect((await read(staff)).items).toContainEqual(expect.objectContaining({recipient_id:own!.recipient_id,kind:"response"}));
    await notices.respond(request(staff),staffNotice.id,{ expected_revision:opened.revision,idempotency_key:randomUUID() });
    expect(await read(staff)).toMatchObject({direct_updates:true,items:[expect.objectContaining({recipient_id:own!.recipient_id,kind:"completed"})]});

    const info = await publish("information","school_staff");
    expect(await db.selectFrom("notifications").select("routine_category").where("recipient_id","=",f.otherTeacher.id)
      .where("dedupe_key","like",`notice:${info.id}:recipient:%`).executeTakeFirstOrThrow()).toMatchObject({routine_category:"announcement_activity"});
    expect((await read(staff)).items).toContainEqual(expect.objectContaining({notice_id:info.id,kind:"information"}));
    await notices.open(request(staff),info.id,{});
    expect((await read(staff)).items).not.toContainEqual(expect.objectContaining({notice_id:info.id}));

    const family = await publish("acknowledgement","school_guardians");
    const parent = await read(f.guardian);
    expect(parent.items).toContainEqual(expect.objectContaining({notice_id:family.id,student_id:f.learner.id,kind:"response"}));
    expect(parent.items).not.toContainEqual(expect.objectContaining({notice_id:family.id,student_id:f.secondLearner.id}));
    // Expiry is arranged only on this disposable synthetic notice. The owner
    // prohibits submission after the deadline; Work must match that rule.
    await sql`UPDATE school_notices SET due_at=now()-interval '1 minute' WHERE id=${family.id}::uuid`.execute(db);
    expect((await read(f.guardian)).items).not.toContainEqual(expect.objectContaining({notice_id:family.id,kind:"response"}));
    expect((await read(f.owner)).items).toContainEqual(expect.objectContaining({notice_id:family.id,kind:"follow_up",overdue_responses:expect.any(Number)}));
    expect((await read(staff)).items).not.toContainEqual(expect.objectContaining({notice_id:family.id,kind:"follow_up"}));

    await db.updateTable("school_memberships").set({is_active:false}).where("school_id","=",schoolId).where("user_id","=",staff.id).execute();
    expect(await read(staff)).toEqual({items:[],direct_updates:false});
    expect(await notices.workspaceSources({...f.owner,active_school_id:randomUUID()},schoolId,today,zone,false)).toEqual({items:[],direct_updates:false});
  },30_000);
});
