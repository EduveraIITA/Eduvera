import { setTimeout as delay } from "node:timers/promises";
import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Client, Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { OutboxCommitWake } from "../src/database/outbox-commit-wake.js";
import { ExecutionDataPlaneRegistry } from "../src/database/execution-data-plane.js";
import { ExecutionRoutingPostgresDialect } from "../src/database/execution-routing-postgres.dialect.js";
import type { AuthUser } from "../src/common/request.js";
import { publishCampusDateInput } from "../src/campus-dates/campus-dates.contracts.js";
import { activityOccurrenceId } from "../src/schedule-planning/activity-occurrence.engine.js";
import { createCampusDatesFixture } from "./campus-dates.test-support.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled=process.env.TEST_DATABASE_ISOLATED==="true";
const source=enabled?requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL):"postgresql://invalid.invalid/outbox_wake_test";
types.setTypeParser(1082,value=>value);
const db=new Kysely<Database>({dialect:new PostgresDialect({pool:new Pool({connectionString:source,max:3})})}) as DatabaseService;
afterAll(()=>db.destroy());

describe.runIf(enabled)("Transactional outbox wake",()=>{
  it.runIf(process.env.CAMPUS_RUNTIME_ROLE === "outbox")("retains accepted events while idle and drains only on a bounded request",async()=>{
    const f=await createCampusDatesFixture(db),{kernel}=f.services(db);
    const events=new SchoolEventService(db,kernel,kernel,f.scope);
    const scans=async()=>Number((await events.prometheusMetrics()).match(/omnischool_live_outbox_claim_scans_total (\d+)/)?.[1]);
    events.onApplicationBootstrap();
    try {
      const date=await f.run(()=>f.service.publish(f.owner,f.schoolId,f.input({title:"Request-woken fictional date"})));
      const row=()=>db.selectFrom("event_outbox").select(["id","published_at","delivery_sequence"]).where("school_id","=",f.schoolId)
        .where("aggregate_id","=",date.id).where("event_type","=","campus_dates.published").executeTakeFirstOrThrow();
      expect((await row()).published_at).toBeNull();
      expect(await scans()).toBe(0);
      await delay(1600);
      expect(await scans()).toBe(0);
      expect((await row()).published_at).toBeNull();
      const first=events.drainLiveOutbox();
      await expect(events.drainLiveOutbox()).rejects.toThrow("already active");
      const result=await first;
      expect(result.moreReady).toBe(false);
      expect(result.scans).toBeGreaterThan(0);
      const published=await row();expect(published.published_at).not.toBeNull();expect(published.delivery_sequence).not.toBeNull();
      const after=await scans();await delay(1600);expect(await scans()).toBe(after);
      await events.drainLiveOutbox();expect(await row()).toEqual(published);
    } finally {await events.beforeApplicationShutdown();}
  });
  it("publishes the managed wake only after accepted Live commit and pool release, including savepoint rollback",async()=>{
    const fixture=await createCampusDatesFixture(db);
    const pool=new Pool({connectionString:source,max:1,options:"-c thatcampus.request_wake_enabled=on -c client_min_messages=notice"});
    let wakes=0;
    const signal=new OutboxCommitWake(()=>{expect(pool.idleCount).toBe(1);wakes++;return Promise.resolve();});
    pool.on("release",(_error,client)=>signal.detach(client));
    const routed=new Kysely<Database>({dialect:new ExecutionRoutingPostgresDialect({pool:{connect:async()=>{
      const client=await pool.connect();signal.attach(client);return client;
    },end:()=>pool.end()}},fixture.scope,new ExecutionDataPlaneRegistry(),signal)}) as DatabaseService;
    const owner=fixture.service as unknown as {changeIn(tx:Transaction<Database>,user:AuthUser,school:string,action:"published",id:string,input:ReturnType<typeof publishCampusDateInput.parse>):Promise<unknown>};
    const input=(title:string)=>publishCampusDateInput.parse(fixture.input({title}));
    const sourceId=(body:ReturnType<typeof input>)=>activityOccurrenceId(fixture.schoolId,"campus_date",fixture.owner.id,body.idempotency_key);
    const publish=(tx:Transaction<Database>,body:ReturnType<typeof input>)=>owner.changeIn(tx,fixture.owner,fixture.schoolId,"published",sourceId(body),body);
    try {
      await sql`SELECT 1`.execute(routed);
      expect(wakes).toBe(0);
      const rolledBack=input("Managed rolled back date");
      await expect(fixture.run(()=>routed.transaction().execute(async tx=>{
        await publish(tx,rolledBack);expect(wakes).toBe(0);throw Error("Synthetic rollback");
      }))).rejects.toThrow("Synthetic rollback");
      expect(wakes).toBe(0);
      await fixture.run(async()=>{
        const tx=await routed.startTransaction().execute();
        const nested=await tx.savepoint("before_source").execute();
        await publish(nested,input("Managed savepoint rollback"));
        await nested.rollbackToSavepoint("before_source").execute();
        await nested.releaseSavepoint("before_source").execute();
        await tx.commit().execute();
      });
      expect(wakes).toBe(0);
      const first=input("Managed committed date one"),second=input("Managed committed date two");
      await fixture.run(()=>routed.transaction().execute(async tx=>{
        await publish(tx,first);await publish(tx,second);expect(wakes).toBe(0);
      }));
      expect(wakes).toBe(1);
      await fixture.run(async()=>{
        const tx=await routed.startTransaction().execute();
        await publish(tx,input("Managed accepted before savepoint"));
        const nested=await tx.savepoint("after_source").execute();
        await publish(nested,input("Managed later rolled back date"));
        await nested.rollbackToSavepoint("after_source").execute();
        await nested.releaseSavepoint("after_source").execute();
        await tx.commit().execute();
      });
      expect(wakes).toBe(2);
      await fixture.run(()=>routed.transaction().execute(async tx=>{
        await publish(tx,input("Managed aborted date"));
        try {await sql`SELECT 1/0`.execute(tx);} catch { /* PostgreSQL has aborted the whole transaction. */ }
      }));
      expect(wakes).toBe(2);
      await sql`SELECT 1`.execute(routed);expect(wakes).toBe(2);
      const committed=await db.selectFrom("event_outbox").select("aggregate_id").where("school_id","=",fixture.schoolId)
        .where("aggregate_id","in",[sourceId(first),sourceId(second)]).where("event_type","=","campus_dates.published").execute();
      expect(committed).toHaveLength(2);
    } finally {await routed.destroy();}
  });
  it("wakes only after the accepted source commit, coalesces a batch and never sends a rolled-back event wake",async()=>{
    const fixture=await createCampusDatesFixture(db);
    const listener=new Client({connectionString:source});
    const notifications:string[]=[];
    listener.on("notification",notice=>{if(notice.channel==="thatcampus_outbox_pending_v1")notifications.push(notice.payload??"");});
    await listener.connect();
    try {
      await listener.query("LISTEN thatcampus_outbox_pending_v1");
      const owner=fixture.service as unknown as {changeIn(tx:Transaction<Database>,user:AuthUser,school:string,action:"published",id:string,input:ReturnType<typeof publishCampusDateInput.parse>):Promise<unknown>};
      const input=(title:string)=>publishCampusDateInput.parse(fixture.input({title}));
      const sourceId=(body:ReturnType<typeof input>)=>activityOccurrenceId(fixture.schoolId,"campus_date",fixture.owner.id,body.idempotency_key);
      const publish=(tx:Transaction<Database>,body:ReturnType<typeof input>)=>owner.changeIn(tx,fixture.owner,fixture.schoolId,"published",sourceId(body),body);
      const rolledBack=input("Fictional rolled back date");
      await expect(fixture.run(()=>db.transaction().execute(async tx=>{
        await publish(tx,rolledBack);
        await delay(80);
        expect(notifications).toEqual([]);
        throw new Error("Synthetic rollback");
      }))).rejects.toThrow("Synthetic rollback");
      await delay(80);
      expect(notifications).toEqual([]);
      expect(await db.selectFrom("campus_dates").select("id").where("id","=",sourceId(rolledBack)).executeTakeFirst()).toBeUndefined();
      const first=input("Fictional committed date one"),second=input("Fictional committed date two");
      await fixture.run(()=>db.transaction().execute(async tx=>{
        await publish(tx,first);await publish(tx,second);
        await delay(80);
        expect(notifications).toEqual([]);
      }));
      const before=Date.now();
      while(!notifications.length&&Date.now()-before<2000)await delay(20);
      expect(notifications).toEqual([""]);
      const events=await db.selectFrom("event_outbox").select(["aggregate_id","event_type"])
        .where("school_id","=",fixture.schoolId).where("aggregate_id","in",[sourceId(first),sourceId(second)])
        .where("event_type","=","campus_dates.published").execute();
      expect(events).toHaveLength(2);
    }finally {await listener.end();}
  });
});
