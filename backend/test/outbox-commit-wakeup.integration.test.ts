import { setTimeout as delay } from "node:timers/promises";
import { Kysely, PostgresDialect, type Transaction } from "kysely";
import { Client, Pool, types } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { DatabaseService } from "../src/database/database.service.js";
import type { Database } from "../src/database/types.js";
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
