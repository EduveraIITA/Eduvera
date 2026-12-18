import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { CampusEventsService } from '../src/campus-events/campus-events.service.js';
import { DatabaseService } from '../src/database/database.service.js';
import { createClassPracticeFixture } from './class-practice.test-support.js';
import { ownedParticipationTestServices } from './owned-participation.test-support.js';
import { institutionLocalDate } from "../src/institution-activation/progressive-setup.contracts.js";
import { requireIsolatedTestDatabaseUrl } from './test-database.js';

const isolated = process.env.TEST_DATABASE_ISOLATED === 'true';
if (isolated) requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!isolated)('assistant-safe Events projections', () => {
  it('browses published Events through the exact staff or learner without advancing event records', async () => {
    const db = new DatabaseService();
    try {
      const { schoolId, owner, teacher, otherTeacher, guardian, learner, secondLearner, events } = await createClassPracticeFixture(db);
      const model = ownedParticipationTestServices(db);
      const service = new CampusEventsService(db, events, model.bridge, model.authorities, model.core, model.footprints, model.planning);
      const startsAt = new Date(Date.now() + 86_400_000);
      const endsAt = new Date(startsAt.getTime() + 7_200_000);
      const event = (await sql<{ id: string; revision: number }>`
        INSERT INTO campus_events(school_id,event_type,status,title,description,venue,starts_at,ends_at,
          audience_mode,participation_requirement,requires_rsvp,requires_guardian_consent,payment_required,
          created_by,published_by,published_at)
        VALUES(${schoolId}::uuid,'workshop','published','Fixture event','','Room',${startsAt},${endsAt},
          'students','optional',true,false,false,${owner.id}::uuid,${owner.id}::uuid,now())
        RETURNING id,revision`.execute(db)).rows[0]!;
      await sql`INSERT INTO campus_event_participants(school_id,event_id,student_id,participation_requirement)
        VALUES (${schoolId}::uuid,${event.id}::uuid,${learner.id}::uuid,'optional'),
          (${schoolId}::uuid,${event.id}::uuid,${secondLearner.id}::uuid,'optional')`.execute(db);
      await sql`INSERT INTO campus_event_staff(school_id,event_id,user_id,role)
        VALUES (${schoolId}::uuid,${event.id}::uuid,${teacher.id}::uuid,'duty_staff')`.execute(db);

      const snapshot = async () => (await sql<{ state: unknown }>`SELECT jsonb_build_object(
        'event', (SELECT to_jsonb(row) FROM campus_events row WHERE row.id=${event.id}::uuid),
        'participants', (SELECT jsonb_agg(to_jsonb(row) ORDER BY row.student_id)
          FROM campus_event_participants row WHERE row.event_id=${event.id}::uuid),
        'commands', (SELECT count(*) FROM campus_event_commands WHERE school_id=${schoolId}::uuid),
        'notifications', (SELECT count(*) FROM notifications WHERE recipient_id IN
          (${owner.id}::uuid,${teacher.id}::uuid,${otherTeacher.id}::uuid,${guardian.id}::uuid,${learner.actor.id}::uuid,${secondLearner.actor.id}::uuid)),
        'invoices', (SELECT count(*) FROM fee_invoices WHERE school_id=${schoolId}::uuid)
      ) AS state`.execute(db)).rows[0]!.state;
      const before = await snapshot();
      const query = { school_id: schoolId, limit: '10', status: 'published', from: startsAt.toISOString(), to: endsAt.toISOString() };

      const coordination = await service.list(owner, query);
      expect(coordination.items).toMatchObject([{ id: event.id, revision: event.revision, status: 'published' }]);
      expect(coordination.next_cursor).toBeNull();
      expect(await service.list(teacher, query)).toMatchObject({ items: [{ id: event.id }] });
      expect(await service.list(otherTeacher, query)).toEqual({ items: [], next_cursor: null });
      await expect(service.detail(otherTeacher, event.id, schoolId)).rejects.toThrow('no longer accessible');

      for (const actor of [learner.actor, guardian]) {
        const selected = await service.list(actor, { ...query, student_id: learner.id });
        expect(selected.items).toMatchObject([{ id: event.id, viewer_participants: [{ student_id: learner.id }] }]);
        const detail = await service.detail(actor, event.id, schoolId, learner.id);
        expect(detail.id).toBe(event.id);
        expect(detail.viewer_participants.map(person => person.student_id)).toEqual([learner.id]);
        await expect(service.detail(actor, event.id, schoolId, secondLearner.id)).rejects.toThrow('no longer accessible');
      }
      const from = institutionLocalDate("Asia/Kolkata",new Date());
      const until = institutionLocalDate("Asia/Kolkata",endsAt);
      const timeline = (actor:typeof owner) => service.workspaceTimeline(actor,schoolId,from,until,"Asia/Kolkata");
      expect(await timeline(owner)).toMatchObject([{ event_id:event.id,viewer_role:"admin",student_id:null }]);
      expect(await timeline(teacher)).toMatchObject([{ event_id:event.id,viewer_role:"staff",student_id:null }]);
      expect(await timeline(otherTeacher)).toEqual([]);
      expect(await timeline(learner.actor)).toMatchObject([{ event_id:event.id,viewer_role:"student",student_id:learner.id,participation:"invited" }]);
      expect(await timeline(guardian)).toMatchObject([{ event_id:event.id,viewer_role:"guardian",student_id:learner.id,participation:"invited" }]);
      expect(await snapshot()).toEqual(before);

      // A session can include only some of an event's participants. Prepare a
      // separate draft before publication so the existing accepted definition
      // guard remains exercised and is never disabled for the fixture.
      const selective = (await sql<{id:string}>`
        INSERT INTO campus_events(school_id,event_type,status,title,description,venue,starts_at,ends_at,
          audience_mode,participation_requirement,requires_rsvp,requires_guardian_consent,payment_required,created_by)
        VALUES(${schoolId}::uuid,'workshop','draft','Selected workshop','','Room',${startsAt},${endsAt},
          'students','optional',true,false,false,${owner.id}::uuid) RETURNING id`.execute(db)).rows[0]!;
      const session = await db.insertInto("campus_event_sessions").values({
        school_id:schoolId,event_id:selective.id,title:"Selected learner workshop",session_type:"activity",
        starts_at:startsAt,ends_at:endsAt,attendance_mode:"none",venue:"Room",
      }).returning("id").executeTakeFirstOrThrow();
      await db.insertInto("campus_event_session_selected_students").values({
        school_id:schoolId,event_id:selective.id,session_id:session.id,student_id:secondLearner.id,
      }).execute();
      await sql`UPDATE campus_events SET status='published',published_by=${owner.id}::uuid,published_at=now() WHERE id=${selective.id}::uuid`.execute(db);
      await sql`INSERT INTO campus_event_participants(school_id,event_id,student_id,participation_requirement)
        VALUES (${schoolId}::uuid,${selective.id}::uuid,${learner.id}::uuid,'optional'),
          (${schoolId}::uuid,${selective.id}::uuid,${secondLearner.id}::uuid,'optional')`.execute(db);
      const selection = async (actor:typeof owner) => (await timeline(actor)).filter(row=>row.event_id===selective.id);
      expect(await selection(owner)).toMatchObject([{session_id:session.id}]);
      expect(await selection(guardian)).toEqual([]);
      expect(await selection(learner.actor)).toEqual([]);
      expect(await selection(secondLearner.actor)).toMatchObject([{session_id:session.id,student_id:secondLearner.id}]);
      await db.updateTable("campus_event_participants").set({rsvp_status:"declined",rsvp_at:new Date(),rsvp_by:secondLearner.actor.id}).where("school_id","=",schoolId)
        .where("event_id","=",selective.id).where("student_id","=",secondLearner.id).execute();
      expect(await selection(secondLearner.actor)).toEqual([]);
    } finally {
      await db.destroy();
    }
  });
});
