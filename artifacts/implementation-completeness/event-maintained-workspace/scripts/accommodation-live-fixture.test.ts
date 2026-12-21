// Copy this fixture to backend/test and run explicitly in the isolated database.
import { it } from 'vitest';
import { writeFile } from 'node:fs/promises';
import { Kysely,PostgresDialect } from 'kysely';
import { Pool,types } from 'pg';
import { hashPassword } from '../src/auth/password.js';
import type { Database } from '../src/database/types.js';
import type { DatabaseService } from '../src/database/database.service.js';
import { createLearningOfferingFixture } from './learning-offerings.test-support.js';
import { requireIsolatedTestDatabaseUrl } from './test-database.js';
it('create isolated live test participants', async()=>{
 if(process.env.TEST_DATABASE_ISOLATED!=='true')throw Error('Isolated fixture required');
 const source=requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);
 const password=process.env.SYNTHETIC_PASSWORD,output=process.env.SYNTHETIC_FIXTURE;
 if(!password||!output)throw Error('Synthetic fixture output and password required');
 types.setTypeParser(1082,x=>x);
 const db=new Kysely<Database>({dialect:new PostgresDialect({pool:new Pool({connectionString:source,max:3})})}) as DatabaseService;
 try {
  const f=await createLearningOfferingFixture(db);
  const ownerIdentity=await db.transaction().execute(tx=>f.core.resolveAccountEndpoint(tx,{school_id:f.schoolId,user_id:f.owner.id,at:new Date().toISOString()}));
  await db.updateTable('users').set({password_hash:await hashPassword(password)}).where('id','in',[f.owner.id,f.learner.actor.id,f.secondLearner.actor.id,f.instructor.actor.id]).execute();
  await writeFile(output,JSON.stringify({school:f.schoolId,owner:{email:f.owner.email,person:ownerIdentity.person_id},resident:{email:f.learner.actor.email,person:f.learner.id},replacement:{email:f.instructor.actor.email,person:f.instructor.id},other:{email:f.secondLearner.actor.email,person:f.secondLearner.id}}),{mode:0o600});
 } finally {await db.destroy();}
},60000);
