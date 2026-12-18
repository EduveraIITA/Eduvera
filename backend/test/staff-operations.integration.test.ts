import { IsolatedAppHttp } from "./isolated-app-http.test-support.js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { Kysely, PostgresDialect } from "kysely";
import type { Database } from "../src/database/types.js";
import { SchoolEventService } from "../src/school/school-event.service.js";
import { hashPassword } from "../src/auth/password.js";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const isolated = process.env.TEST_DATABASE_ISOLATED === "true";
const suite = isolated ? describe : describe.skip;

suite("staff onboarding and leave against disposable PostgreSQL", () => {
  const pool = new Pool({ connectionString: requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 2 });
  const app = new IsolatedAppHttp();
  let base = "";
  const suffix = randomUUID();
  const password = "Str0ng!RiverPebbles2026";
  const adminEmail = `staff.admin.${suffix}@example.test`;
  const otherAdminEmail = `staff.other-admin.${suffix}@example.test`;
  const teacherEmail = `teacher.${suffix}@example.test`;
  const replacementEmail = `replacement.${suffix}@example.test`;
  const adminCookies = new Map<string, string>();
  const otherAdminCookies = new Map<string, string>();
  const teacherCookies = new Map<string, string>();
  const replacementCookies = new Map<string, string>();
  let schoolId: string;
  let adminId: string;
  let otherAdminId: string;
  let teacherId: string;
  let principalAgentId: string;
  let authorityRuleId: string;
  let authoritySourceId: string;
  let behaviourId: string;
  let sectionId: string;
  let profileId: string;
  let replacementProfileId: string;
  let policyId: string;
  let requestId: string;

  async function request(cookies: Map<string, string>, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
    const headers: Record<string, string> = { Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; ") };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (cookies.get("csrftoken")) headers["X-CSRFToken"] = cookies.get("csrftoken")!;
    const response = await fetch(`${base}/api/v1/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0]!; const at = pair.indexOf("="); cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: response.status, data: await response.json() as any };
  }
  const staffPath = (path: string) => `schools/${schoolId}/staff/${path}/`;
  const reviewRoutingPath = () => staffPath("leave-review-routing");
  async function confirmReviewRouting() {
    const workspace = await request(adminCookies, reviewRoutingPath());
    expect(workspace.status, JSON.stringify(workspace.data)).toBe(200);
    expect(workspace.data).toMatchObject({ state: "needs_configuration", can_configure: true });
    const input = { command_id: randomUUID(), expected: workspace.data.expected, confirmed: true };
    const confirmed = await request(adminCookies, reviewRoutingPath(), input);
    expect(confirmed.status).toBe(201);
    expect(confirmed.data).toEqual({ confirmed: true, replayed: false });
    const route = (await pool.query(`SELECT behaviour_version_id FROM campus_model_coordination_configurations
      WHERE school_id=$1 AND source_domain='staff_operations'
      ORDER BY effective_from DESC,source_revision DESC LIMIT 1`, [schoolId])).rows[0];
    behaviourId = route.behaviour_version_id;
    return input;
  }

  beforeAll(async () => {
    const admin = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Meera','Kapoor','admin') RETURNING id", [`admin.${suffix}`, adminEmail, await hashPassword(password)]);
    adminId=admin.rows[0].id;
    const otherAdmin = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Arun','Office','admin') RETURNING id", [`other-admin.${suffix}`, otherAdminEmail, await hashPassword(password)]);
    otherAdminId=otherAdmin.rows[0].id;
    const teacher = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Kavita','Mehta','staff') RETURNING id", [`teacher.${suffix}`, teacherEmail, await hashPassword(password)]);
    const replacement = await pool.query("INSERT INTO users(username,email,password_hash,first_name,last_name,role) VALUES($1,$2,$3,'Rohan','Sen','staff') RETURNING id", [`replacement.${suffix}`, replacementEmail, await hashPassword(password)]);
    teacherId = teacher.rows[0].id;
    const school = await pool.query("INSERT INTO schools(name,code) VALUES('Staff Test School',$1) RETURNING id", [`staff-${suffix.slice(0, 12)}`]);
    schoolId = school.rows[0].id;
    await pool.query("INSERT INTO school_memberships(user_id,school_id,role) VALUES($1,$5,'admin'),($2,$5,'staff'),($3,$5,'staff'),($4,$5,'admin')", [admin.rows[0].id, teacherId, replacement.rows[0].id, otherAdminId, schoolId]);

    // A later deadline case changes this institution from Kolkata to UTC. The
    // Principal's appointment predates both local calendar dates; the test must
    // not accidentally revoke authority during the midnight offset window.
    const authority = (await pool.query(`WITH person AS (
        INSERT INTO school_people(school_id,first_name,last_name,contact_email)
        VALUES($1,'Meera','Kapoor',$3) RETURNING id
      ), source AS (
        INSERT INTO institution_authority_sources(
          school_id,code,title,source_kind,reference,provision,evidence_reference,
          verification_state,effective_from,verified_by,verified_at,created_by
        ) VALUES($1,'staff_leave_test_authority','Staff leave test authority','appointment_order',
          'TEST-PRINCIPAL','Staff leave decisions','test:principal','verified',current_date-1,$2,now(),$2)
        RETURNING id
      ), office AS (
        INSERT INTO institution_governance_offices(
          school_id,code,title,purpose,authority_source_id,status,created_by
        ) SELECT $1,'principal','Principal','Decide staff leave requests.',source.id,'active',$2
          FROM source RETURNING id,authority_source_id
      ), appointment AS (
        INSERT INTO institution_governance_appointments(
          school_id,office_id,person_id,linked_user_id,appointment_kind,starts_on,status,
          authority_source_id,evidence_reference,created_by
        ) SELECT $1,office.id,person.id,$2,'appointed',current_date-1,'active',source.id,
          'test:principal',$2 FROM office,person,source RETURNING id,person_id
      ), decision_rule AS (
        INSERT INTO institution_decision_matter_rules(
          school_id,code,title,category,decision_summary,execution_summary,decision_mode,
          decision_office_id,authority_source_ids,conditions_summary,material_fields,
          status,effective_from,created_by
        ) SELECT $1,'staff_leave_decision','Staff leave decision','people',
          'The current Principal decides.','Staff Operations records the decision.',
          'individual',office.id,ARRAY[source.id]::uuid[],'Current officeholder only.',
          ARRAY['staff_profile','starts_on','ends_on']::text[],'confirmed',current_date-1,$2
          FROM office,source RETURNING id
      ) SELECT person.id AS person_id,source.id AS source_id,office.id AS office_id,
          appointment.id AS appointment_id,decision_rule.id AS rule_id
        FROM person,source,office,appointment,decision_rule`, [schoolId, adminId, adminEmail])).rows[0];
    const principalAgent = (await pool.query(`INSERT INTO campus_model_agents(
        school_id,agent_kind,person_id,label,status
      ) VALUES($1,'human',$2,'Meera Kapoor','active') RETURNING id`, [schoolId, authority.person_id])).rows[0];
    principalAgentId = principalAgent.id;
    authorityRuleId = authority.rule_id;
    authoritySourceId = authority.source_id;
    await pool.query(`INSERT INTO campus_model_agent_endpoints(
        school_id,agent_id,endpoint_kind,provider,user_id,status,effective_from,
        source_domain,source_record_id,source_revision,linked_by_user_id
      ) VALUES($1,$2,'account','thatcampus',$3,'active',now()-interval '1 minute',
        'governance',$4,1,$3)`, [schoolId, principalAgent.id, adminId, authority.appointment_id]);
    // This synthetic principal has an explicit accepted person/account binding,
    // so a normal-member label does not invalidate their canonical identity.
    // The separate governance appointment remains the decision-authority source.
    await pool.query(`INSERT INTO school_invitations(school_id,email,role,token_hash,created_by,
      expires_at,accepted_at,source,person_id,accepted_by_user_id)
      VALUES($1,$2,'member',$3,$4,now()+interval '1 day',now(),'school',$5,$4)`,
    [schoolId, adminEmail, randomUUID(), adminId, authority.person_id]);
    await pool.query("UPDATE school_people SET account_user_id=$2 WHERE school_id=$1 AND id=$3", [schoolId, adminId, authority.person_id]);
    const term = await pool.query("INSERT INTO academic_terms(school_id,academic_year,name,starts_on,ends_on,is_active) VALUES($1,'2030-31','Term 1','2030-04-01','2031-03-31',true) RETURNING id", [schoolId]);
    const section = await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2030-31','7','A') RETURNING id", [schoolId]); sectionId=section.rows[0].id;
    const subject = await pool.query("INSERT INTO subjects(school_id,code,name,short_name) VALUES($1,'MAT','Mathematics','Maths') RETURNING id", [schoolId]);
    await pool.query("INSERT INTO timetable_slots(class_section_id,term_id,subject_id,weekday,period_number,starts_at,ends_at,teacher_user_id) VALUES($1,$2,$3,1,1,'09:00','09:45',$4)", [section.rows[0].id, term.rows[0].id, subject.rows[0].id, teacherId]);
    await app.start(requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL));
    base = app.base;
    await request(adminCookies, "auth/csrf/");
    expect((await request(adminCookies, "auth/login/", { identifier: adminEmail, password })).status).toBe(200);
    await request(otherAdminCookies, "auth/csrf/");
    expect((await request(otherAdminCookies, "auth/login/", { identifier: otherAdminEmail, password })).status).toBe(200);
  });

  afterAll(async () => { await app.stop(); await pool.end(); });

  it("onboards an existing account only after exact-person invitation acceptance without creating another account", async () => {
    const created = await request(adminCookies, staffPath("profiles"), { first_name: "Kavita", last_name: "Mehta", email: teacherEmail, phone: "+91 9000000000", staff_code: "T-001", staff_kind: "teaching", designation: "Mathematics teacher", department: "Secondary", employment_type: "full_time", joined_on: "2030-04-01" });
    expect(created.status).toBe(201);
    expect(created.data.invitation).not.toBeNull();
    expect(created.data.profile.user_id).toBeNull();
    profileId = created.data.profile.id;
    const replacement = await request(adminCookies, staffPath("profiles"), { first_name: "Rohan", last_name: "Sen", email: replacementEmail, phone: "+91 9000000001", staff_code: "T-002", staff_kind: "teaching", designation: "Science teacher", department: "Secondary", employment_type: "full_time", joined_on: "2030-04-01" });
    expect(replacement.status).toBe(201);
    replacementProfileId = replacement.data.profile.id;
    await request(teacherCookies,'auth/csrf/');
    expect((await request(teacherCookies,'invitations/accept/',{token:created.data.invitation.token,email:teacherEmail,password,first_name:'Kavita',last_name:'Mehta'})).status).toBe(200);
    await request(replacementCookies,'auth/csrf/');
    expect((await request(replacementCookies,'invitations/accept/',{token:replacement.data.invitation.token,email:replacementEmail,password,first_name:'Rohan',last_name:'Sen'})).status).toBe(200);
    expect((await pool.query('SELECT user_id FROM staff_profiles WHERE id=$1',[profileId])).rows[0].user_id).toBe(teacherId);
    expect((await pool.query('SELECT count(*)::int n FROM users WHERE lower(email)=$1',[teacherEmail])).rows[0].n).toBe(1);
    const profileEvents = await pool.query(
      "SELECT aggregate_id,event_type,payload,notification_payload FROM event_outbox WHERE aggregate_id=ANY($1::uuid[]) AND event_type='staff.access.updated' ORDER BY created_at",
      [[profileId, replacementProfileId]],
    );
    expect(profileEvents.rows).toHaveLength(2);
    expect(profileEvents.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        aggregate_id: profileId,
        event_type: "staff.access.updated",
        notification_payload: null,
        payload: expect.objectContaining({ action: "profile_created", refresh: expect.arrayContaining(["staff-operations", "principal.home"]) }),
      }),
    ]));
    // Complete actual required onboarding through the normal owning API. The
    // exact accepted invitation links the Core endpoint only at activation.
    for(const id of [profileId,replacementProfileId]) {
      const items=(await pool.query('SELECT id FROM staff_onboarding_items WHERE staff_profile_id=$1 AND required AND completed_at IS NULL ORDER BY item_key',[id])).rows;
      for(const item of items) {
        const revision=(await pool.query('SELECT revision FROM staff_profiles WHERE id=$1',[id])).rows[0].revision;
        expect((await request(adminCookies,staffPath(`profiles/${id}/onboarding`),{item_id:item.id,completed:true,note:'Verified isolated fixture',expected_revision:revision},'PATCH')).status).toBe(200);
      }
    }
    const workspace = await request(adminCookies, staffPath("workspace"));
    expect(workspace.data.profiles).toContainEqual(expect.objectContaining({ id: profileId, onboarding_total: 5, onboarding_complete: 5 }));
  });

  it("configures school leave policy and enforces role boundaries", async () => {
    const policy = await request(adminCookies, staffPath("leave-policies"), { academic_year: "2030-31", code: "CASUAL", name: "Casual leave", annual_allowance: 12, carry_forward_limit: 0, requires_document_after_days: null, is_paid: true, is_statutory: false, is_active: true });
    expect(policy.status).toBe(201); policyId = policy.data.id;
    const policyEvent = (await pool.query("SELECT event_type,payload,notification_payload FROM event_outbox WHERE aggregate_id=$1", [policyId])).rows[0];
    expect(policyEvent).toMatchObject({
      event_type: "administration.updated",
      notification_payload: null,
      payload: { action: "leave_policy_created", refresh: ["staff-operations"] },
    });
    await request(teacherCookies, "auth/csrf/");
    expect((await request(teacherCookies, "auth/login/", { identifier: teacherEmail, password })).status).toBe(200);
    await request(replacementCookies, "auth/csrf/");
    expect((await request(replacementCookies, "auth/login/", { identifier: replacementEmail, password })).status).toBe(200);
    expect((await request(teacherCookies, staffPath("profiles"), { first_name: "No" })).status).toBe(403);
    const workspace = await request(teacherCookies, staffPath("workspace"));
    expect(workspace.status).toBe(200);
    expect(workspace.data).toMatchObject({ mode: "staff", profile: { id: profileId } });
  });

  it("keeps institution leave policies and class assignment choices visible alongside independent academic years", async () => {
    const calendar = (await pool.query("INSERT INTO academic_calendars(school_id,name) VALUES($1,'Independent faculty calendar') RETURNING id", [schoolId])).rows[0].id;
    await pool.query("INSERT INTO academic_terms(school_id,calendar_id,academic_year,name,starts_on,ends_on,is_active) VALUES($1,$2,'2031-32','Faculty term','2031-01-01','2032-01-01',true)", [schoolId, calendar]);
    const facultyClass = (await pool.query("INSERT INTO class_sections(school_id,calendar_id,academic_year,grade,section) VALUES($1,$2,'2031-32','7','A') RETURNING id", [schoolId, calendar])).rows[0].id;
    const other = await request(adminCookies, staffPath("leave-policies"), { academic_year: "2031-32", code: "CASUAL", name: "Casual leave", annual_allowance: 8, carry_forward_limit: 0, requires_document_after_days: null, is_paid: true, is_statutory: false, is_active: true });
    expect(other.status).toBe(201);
    const admin = await request(adminCookies, staffPath("workspace"));
    const staff = await request(teacherCookies, staffPath("workspace"));
    expect(admin.status).toBe(200); expect(staff.status).toBe(200);
    expect(admin.data.academic_year).toBe("2030-31");
    expect(admin.data.leave_policy_years).toEqual(expect.arrayContaining(["2030-31","2031-32"]));
    expect(admin.data.policies.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining([policyId,other.data.id]));
    expect(staff.data.balances).toEqual(expect.arrayContaining([expect.objectContaining({ policy_id:policyId,academic_year:"2030-31" }),expect.objectContaining({policy_id:other.data.id,academic_year:"2031-32"})]));
    expect(admin.data.references.classes).toEqual(expect.arrayContaining([expect.objectContaining({id: sectionId}),expect.objectContaining({id:facultyClass})]));
    expect(admin.data.references.classes.find((row:{id:string})=>row.id===sectionId).name).not.toEqual(admin.data.references.classes.find((row:{id:string})=>row.id===facultyClass).name);
  });

  it("enables review delivery only through the current holder and reconfirms changed authority without creating powers", async () => {
    const initial = await request(adminCookies, reviewRoutingPath());
    expect(initial.status).toBe(200);
    expect(initial.data).toMatchObject({ state: "needs_configuration", can_configure: true, reviewer: { user_id: adminId } });
    const untouchedAuthority = (await pool.query(`SELECT rule.id,rule.revision,rule.decision_office_id,
      appointment.id AS appointment_id,appointment.revision AS appointment_revision,appointment.person_id,
      source.id AS source_id,source.revision AS source_revision
      FROM institution_decision_matter_rules rule
      JOIN institution_governance_appointments appointment ON appointment.office_id=rule.decision_office_id
      JOIN institution_authority_sources source ON source.id=ANY(rule.authority_source_ids)
      WHERE rule.school_id=$1 AND rule.id=$2`, [schoolId, authorityRuleId])).rows;
    const material = { command_id: randomUUID(), expected: initial.data.expected, confirmed: true };
    expect((await request(otherAdminCookies, reviewRoutingPath(), material)).status).toBe(403);
    expect((await request(teacherCookies, reviewRoutingPath(), material)).status).toBe(403);
    expect((await request(adminCookies, reviewRoutingPath(), {
      ...material, expected: { ...material.expected, rule: { ...material.expected.rule, revision: material.expected.rule.revision + 1 } },
    })).status).toBe(409);
    expect((await pool.query("SELECT count(*)::int total FROM campus_model_coordination_configurations WHERE school_id=$1", [schoolId])).rows[0].total).toBe(0);

    const confirmed = await confirmReviewRouting();
    expect((await request(adminCookies, reviewRoutingPath(), confirmed)).data).toEqual({ confirmed: true, replayed: true });
    expect((await request(adminCookies, reviewRoutingPath(), {
      ...confirmed, expected: { ...confirmed.expected, person: { ...confirmed.expected.person, revision: confirmed.expected.person.revision + 1 } },
    })).status).toBe(409);
    expect((await request(adminCookies, reviewRoutingPath())).data).toMatchObject({ state: "ready", can_configure: false });
    expect((await pool.query(`SELECT rule.id,rule.revision,rule.decision_office_id,
      appointment.id AS appointment_id,appointment.revision AS appointment_revision,appointment.person_id,
      source.id AS source_id,source.revision AS source_revision
      FROM institution_decision_matter_rules rule
      JOIN institution_governance_appointments appointment ON appointment.office_id=rule.decision_office_id
      JOIN institution_authority_sources source ON source.id=ANY(rule.authority_source_ids)
      WHERE rule.school_id=$1 AND rule.id=$2`, [schoolId, authorityRuleId])).rows).toEqual(untouchedAuthority);
    const first = (await pool.query(`SELECT configuration.id,configuration.configuration_key,configuration.source_revision,
      configuration.snapshot,approval.state AS approval_state,activation.state AS activation_state,
      activation.causation_id,approval.id AS approval_id,subscription.response_due_after_seconds,
      subscription.expires_after_seconds,subscription.retry_after_seconds
      FROM campus_model_coordination_configurations configuration
      JOIN campus_model_commands approval ON approval.id=configuration.approval_command_id
      JOIN campus_model_commands activation ON activation.id=configuration.activation_command_id
      JOIN campus_model_event_subscriptions subscription ON subscription.id=configuration.subscription_id
      WHERE configuration.school_id=$1 AND configuration.behaviour_version_id=$2`, [schoolId, behaviourId])).rows[0];
    expect(first).toMatchObject({ configuration_key: "staff_leave_review", source_revision: 1,
      approval_state: "accepted", activation_state: "accepted", causation_id: first.approval_id,
      response_due_after_seconds: null, expires_after_seconds: null, retry_after_seconds: null,
      snapshot: { behaviour_configuration: { reviewer_user_id: adminId, authority_basis: confirmed.expected } } });

    // A changed evidence revision is not silently accepted just because the
    // same person remains the legitimate holder of this decision office.
    await pool.query("UPDATE institution_authority_sources SET reference=reference || ':reviewed' WHERE school_id=$1 AND id=$2", [schoolId, authoritySourceId]);
    expect((await request(adminCookies, reviewRoutingPath())).data).toMatchObject({ state: "needs_configuration", can_configure: true });
    expect((await request(adminCookies, reviewRoutingPath(), { ...confirmed, command_id: randomUUID() })).status).toBe(409);

    // Appointment authority, rather than an admin/staff membership label, makes
    // this holder eligible to confirm their own exact delivery route.
    await pool.query("UPDATE school_memberships SET role='member' WHERE school_id=$1 AND user_id=$2 AND role='admin'", [schoolId, adminId]);
    try {
      await confirmReviewRouting();
      expect((await request(adminCookies, reviewRoutingPath())).data).toMatchObject({ state: "ready", can_configure: false });
    } finally {
      await pool.query("UPDATE school_memberships SET role='admin' WHERE school_id=$1 AND user_id=$2 AND role='member'", [schoolId, adminId]);
    }
    expect((await pool.query(`SELECT revoked_at IS NOT NULL AS revoked FROM campus_model_agent_authorities
      WHERE school_id=$1 AND grant_source='approved_coordination_policy' AND grant_reference_id=$2`, [schoolId, first.id])).rows)
      .toEqual([{ revoked: true }]);
    expect((await pool.query(`SELECT configuration_key,source_revision FROM campus_model_coordination_configurations
      WHERE school_id=$1 AND source_domain='staff_operations' ORDER BY source_revision`, [schoolId])).rows)
      .toEqual([{ configuration_key: "staff_leave_review", source_revision: 1 }, { configuration_key: "staff_leave_review", source_revision: 2 }]);
  });

  it("projects the actual date and pending acceptance for each separately scheduled trip", async () => {
    const route = await pool.query(`INSERT INTO transport_routes(school_id,code,name,created_by,updated_by)
      VALUES($1,'SOUTH','South Bengaluru',$2,$2) RETURNING id`, [schoolId,adminId]);
    const tripIds: string[] = [];
    for (const date of ["2030-10-07", "2030-10-08"]) {
      const trip = await pool.query(`INSERT INTO transport_trips(school_id,route_id,service_date,direction,
        assigned_collector_user_id,scheduled_departure_time,collector_assignment_status,created_by)
        VALUES($1,$2,$3,'from_institution',$4,'15:30','pending',$5) RETURNING id`,
      [schoolId,route.rows[0].id,date,teacherId,adminId]);
      tripIds.push(trip.rows[0].id);
    }
    const workspace = await request(adminCookies, staffPath("workspace"));
    expect(workspace.status).toBe(200);
    const trips = workspace.data.role_assignments.filter((item: { source_id: string }) => tripIds.includes(item.source_id));
    expect(trips).toHaveLength(2);
    expect(trips.map((item: { source_id: string }) => item.source_id)).toEqual(expect.arrayContaining(tripIds));
    expect(trips.map((item: { trip_service_date: string }) => item.trip_service_date).sort()).toEqual(["2030-10-07","2030-10-08"]);
    for (const trip of trips) expect(trip).toMatchObject({
      scope_label: "South Bengaluru", trip_departure_time: "15:30:00",
      trip_direction: "from_institution", trip_state: "planned", trip_assignment_status: "pending", trip_is_backup: false,
    });
  });

  it("rolls back leave submission when the configured coordination route is unavailable", async () => {
    await pool.query("UPDATE campus_model_behaviour_versions SET status='retired',retired_at=now() WHERE id=$1", [behaviourId]);
    const commandId = randomUUID();
    const reason = `Route rollback ${commandId}`;
    try {
      const blocked = await request(teacherCookies, staffPath("leave-requests"), {
        policy_id: policyId,
        starts_on: "2030-04-10",
        ends_on: "2030-04-10",
        portion: "full_day",
        reason,
        handover_note: "This private note must roll back with the request.",
        command_id: commandId,
      });
      expect(blocked.status).toBe(409);
      expect((await pool.query("SELECT count(*)::int total FROM staff_leave_requests WHERE school_id=$1 AND reason=$2", [schoolId, reason])).rows[0].total).toBe(0);
      expect((await pool.query("SELECT count(*)::int total FROM staff_leave_commands WHERE school_id=$1 AND command_id=$2", [schoolId, commandId])).rows[0].total).toBe(0);
    } finally {
      await pool.query("UPDATE campus_model_behaviour_versions SET status='approved',retired_at=NULL WHERE id=$1", [behaviourId]);
    }
  });

  it("submits, exposes timetable impact, approves and updates the balance", async () => {
    const submitCommandId = randomUUID();
    const leaveInput = { policy_id: policyId, starts_on: "2030-04-08", ends_on: "2030-04-08", portion: "full_day", reason: "Family medical appointment", handover_note: "Period 1 needs cover", command_id: submitCommandId };
    const leave = await request(teacherCookies, staffPath("leave-requests"), leaveInput);
    expect(leave.status).toBe(201); requestId = leave.data.id;
    const replayedLeave = await request(teacherCookies, staffPath("leave-requests"), leaveInput);
    expect(replayedLeave.status).toBe(201);
    expect(replayedLeave.data).toMatchObject({ id: requestId, status: "submitted", revision: leave.data.revision });
    const sameCorrelationLeave = await request(replacementCookies, staffPath("leave-requests"), {
      ...leaveInput,
      starts_on: "2030-04-11",
      ends_on: "2030-04-11",
      reason: "Second requester using the same client command UUID",
      handover_note: "Private second requester handover",
    });
    expect(sameCorrelationLeave.status).toBe(201);
    expect(sameCorrelationLeave.data.id).not.toBe(requestId);
    expect((await request(teacherCookies, staffPath("leave-requests"), { ...leaveInput, reason: "A different family medical appointment" })).status).toBe(409);
    expect((await pool.query("SELECT count(*)::int total FROM staff_leave_commands WHERE school_id=$1 AND actor_id=$2 AND command_id=$3", [schoolId, teacherId, submitCommandId])).rows[0].total).toBe(1);
    expect((await pool.query("SELECT count(*)::int total FROM event_outbox WHERE aggregate_id=$1 AND event_type='staff.leave.submitted'", [requestId])).rows[0].total).toBe(1);
    const modelTrace = (await pool.query(`SELECT event.correlation_id,event.payload,message.payload AS message_payload,
        endpoint.user_id AS recipient_user_id
      FROM campus_model_events event
      JOIN campus_model_reactions reaction ON reaction.trigger_event_id=event.id
      JOIN campus_model_operational_messages message ON message.reaction_id=reaction.id
      JOIN campus_model_agent_endpoints endpoint ON endpoint.agent_id=message.recipient_agent_id
        AND endpoint.endpoint_kind='account' AND endpoint.provider='thatcampus'
        AND endpoint.status='active' AND endpoint.effective_from<=now()
        AND (endpoint.effective_until IS NULL OR endpoint.effective_until>now())
      WHERE event.school_id=$1 AND event.source_record_id=$2`, [schoolId, requestId])).rows[0];
    expect(modelTrace).toMatchObject({ correlation_id: submitCommandId, recipient_user_id: adminId });
    expect(JSON.stringify(modelTrace)).not.toMatch(/Family medical appointment|Period 1 needs cover|reason|handover/i);
    const otherAdminView = await request(otherAdminCookies, staffPath("workspace"));
    expect(otherAdminView.status).toBe(200);
    expect(otherAdminView.data.requests).not.toContainEqual(expect.objectContaining({ id: requestId }));
    const otherAdminRequests = await request(otherAdminCookies, "requests/?portal=principal");
    expect(otherAdminRequests.status).toBe(200);
    expect(otherAdminRequests.data.items).not.toContainEqual(expect.objectContaining({
      kind: "staff_leave_review",
      source_id: requestId,
    }));
    expect(JSON.stringify(otherAdminRequests.data)).not.toContain("Family medical appointment");
    expect((await request(otherAdminCookies, staffPath(`leave-requests/${requestId}/decision`), {
      decision: "approved", note: "Attempted by a technical administrator",
      expected_revision: leave.data.revision, command_id: randomUUID(),
    })).status).toBe(403);
    const adminView = await request(adminCookies, staffPath("workspace"));
    expect(adminView.data.requests).toContainEqual(expect.objectContaining({ id: requestId, status: "submitted", affected_periods: 1 }));
    const queued = adminView.data.requests.find((item: { id: string }) => item.id === requestId);
    const decisionCommandId = randomUUID();
    const decisionInput = { decision: "approved", note: "Cover arranged", expected_revision: queued.revision, command_id: decisionCommandId };
    await pool.query(`UPDATE campus_model_agent_authorities SET revoked_at=now(),revoked_by=$2
      WHERE school_id=$1 AND agent_id=$3 AND capability='staff_leave:decide' AND revoked_at IS NULL`,
    [schoolId, adminId, principalAgentId]);
    const blockedByRevocation = await request(adminCookies, staffPath(`leave-requests/${requestId}/decision`), {
      ...decisionInput,
      command_id: randomUUID(),
    });
    expect(blockedByRevocation.status).toBe(409);
    expect((await pool.query("SELECT status,revision FROM staff_leave_requests WHERE id=$1", [requestId])).rows[0])
      .toMatchObject({ status: "submitted", revision: leave.data.revision });
    await confirmReviewRouting();
    const approved = await request(adminCookies, staffPath(`leave-requests/${requestId}/decision`), decisionInput);
    expect(approved.status).toBe(201);
    expect(approved.data).toMatchObject({ status: "approved", affected_periods: 1 });
    const otherAdminAfterDecision = await request(otherAdminCookies, staffPath("workspace"));
    expect(otherAdminAfterDecision.data.requests).not.toContainEqual(expect.objectContaining({ id: requestId }));
    expect(otherAdminAfterDecision.data.coverage_tasks.find((item: { leave_request_id: string }) => item.leave_request_id === requestId))
      .toMatchObject({ leave_reason: null, handover_note: "" });
    const operationalMessage = (await pool.query(`SELECT message.state,outcome.state AS outcome_state,
        outcome.response FROM campus_model_operational_messages message
      JOIN campus_model_reactions reaction ON reaction.id=message.reaction_id
      JOIN campus_model_events event ON event.id=reaction.trigger_event_id
      LEFT JOIN campus_model_operational_message_outcomes outcome ON outcome.message_id=message.id
        AND outcome.state='responded'
      WHERE event.school_id=$1 AND event.source_record_id=$2`, [schoolId, requestId])).rows[0];
    expect(operationalMessage).toMatchObject({ state: "responded", outcome_state: "responded" });
    expect(operationalMessage.response).toMatchObject({ decision: "approved", resulting_revision: approved.data.revision });
    const replayedDecision = await request(adminCookies, staffPath(`leave-requests/${requestId}/decision`), decisionInput);
    expect(replayedDecision.status).toBe(201);
    expect(replayedDecision.data).toMatchObject({ id: requestId, status: "approved", affected_periods: 1, revision: approved.data.revision });
    expect((await request(adminCookies, staffPath(`leave-requests/${requestId}/decision`), { ...decisionInput, note: "Different decision details" })).status).toBe(409);
    const secondWithdrawal = await request(
      replacementCookies,
      staffPath(`leave-requests/${sameCorrelationLeave.data.id}/withdraw`),
      { expected_revision: sameCorrelationLeave.data.revision, command_id: randomUUID() },
    );
    expect(secondWithdrawal.data).toMatchObject({ id: sameCorrelationLeave.data.id, status: "withdrawn" });
    const teacherView = await request(teacherCookies, staffPath("workspace"));
    expect(teacherView.data.requests).toContainEqual(expect.objectContaining({ id: requestId, status: "approved" }));
    expect(Number(teacherView.data.balances.find((item: { policy_id: string }) => item.policy_id === policyId).used)).toBe(1);
    expect(teacherView.data.coverage_tasks).toContainEqual(expect.objectContaining({ leave_request_id: requestId, status: "open" }));
    expect((await request(teacherCookies, staffPath(`leave-requests/${requestId}/withdraw`), { expected_revision: approved.data.revision, command_id: randomUUID() })).status).toBe(409);

    const withdrawable = await request(teacherCookies, staffPath("leave-requests"), {
      policy_id: policyId, starts_on: "2030-04-09", ends_on: "2030-04-09", portion: "full_day",
      reason: "Family follow-up appointment", handover_note: "No scheduled class", command_id: randomUUID(),
    });
    expect(withdrawable.status).toBe(201);
    const withdrawCommandId = randomUUID();
    const withdrawInput = { expected_revision: withdrawable.data.revision, command_id: withdrawCommandId };
    await pool.query("UPDATE institution_decision_matter_rules SET status='retired' WHERE id=$1", [authorityRuleId]);
    let withdrawn: { status: number; data: any };
    try {
      withdrawn = await request(teacherCookies, staffPath(`leave-requests/${withdrawable.data.id}/withdraw`), withdrawInput);
    } finally {
      await pool.query("UPDATE institution_decision_matter_rules SET status='confirmed' WHERE id=$1", [authorityRuleId]);
    }
    expect(withdrawn.data).toMatchObject({ id: withdrawable.data.id, status: "withdrawn" });
    const cancelledMessage = (await pool.query(`SELECT message.state,outcome.state AS outcome_state,
        actor_endpoint.user_id AS actor_user_id
      FROM campus_model_operational_messages message
      JOIN campus_model_reactions reaction ON reaction.id=message.reaction_id
      JOIN campus_model_events event ON event.id=reaction.trigger_event_id
      LEFT JOIN campus_model_operational_message_outcomes outcome ON outcome.message_id=message.id
        AND outcome.state='cancelled'
      LEFT JOIN campus_model_agent_endpoints actor_endpoint ON actor_endpoint.agent_id=outcome.actor_agent_id
        AND actor_endpoint.endpoint_kind='account' AND actor_endpoint.provider='thatcampus'
      WHERE event.school_id=$1 AND event.source_record_id=$2`, [schoolId, withdrawable.data.id])).rows[0];
    expect(cancelledMessage).toMatchObject({
      state: "cancelled",
      outcome_state: "cancelled",
      actor_user_id: teacherId,
    });
    const replayedWithdrawal = await request(teacherCookies, staffPath(`leave-requests/${withdrawable.data.id}/withdraw`), withdrawInput);
    expect(replayedWithdrawal.data).toMatchObject({ id: withdrawable.data.id, status: "withdrawn", revision: withdrawn.data.revision });
    expect((await request(teacherCookies, staffPath(`leave-requests/${withdrawable.data.id}/withdraw`), { ...withdrawInput, expected_revision: withdrawn.data.revision })).status).toBe(409);
  });

  it("records the configured fallback decision without claiming classroom delivery", async () => {
    await pool.query("UPDATE schools SET timezone='UTC' WHERE id=$1",[schoolId]);
    const tomorrow=new Date(Date.now()+86_400_000);
    const dutyDate=tomorrow.toISOString().slice(0,10);
    const startsAt="00:01:00";
    const endsAt="00:45:00";
    const historical=(await pool.query(`INSERT INTO staff_coverage_tasks(
      school_id,leave_request_id,absent_staff_profile_id,duty_date,starts_at,ends_at,title,status
    ) VALUES($1,$2,$3,current_date-1,'09:00','09:45','Historical mathematics','open') RETURNING id`,
    [schoolId,requestId,profileId])).rows[0];
    const upcoming=(await pool.query(`INSERT INTO staff_coverage_tasks(
      school_id,leave_request_id,absent_staff_profile_id,duty_date,starts_at,ends_at,title,status
    ) VALUES($1,$2,$3,$4,$5,$6,'Upcoming mathematics','open') RETURNING id`,
    [schoolId,requestId,profileId,dutyDate,startsAt,endsAt])).rows[0];

    const saved=await request(adminCookies,staffPath("coverage-policy"),{
      enabled:true,deadline_minutes_before:1440,fallback_kind:"physical_activity",fallback_label:"Games period",
      supervisor_staff_profile_id:replacementProfileId,expected_revision:0,
    },"PATCH");
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({enabled:true,fallback_kind:"physical_activity",fallback_label:"Games period",revision:1});
    const policyEvent=(await pool.query("SELECT event_type,payload,notification_payload FROM event_outbox WHERE aggregate_id=$1 AND aggregate_type='staff_coverage_policy'",[schoolId])).rows[0];
    expect(policyEvent).toMatchObject({event_type:"administration.updated",notification_payload:null,payload:{action:"coverage_policy_updated",refresh:["staff-operations"]}});

    const workspace=await request(adminCookies,staffPath("workspace"));
    expect(workspace.data.coverage_policy).toMatchObject({enabled:true,deadline_minutes_before:1440,supervisor_staff_profile_id:replacementProfileId});
    expect(workspace.data.coverage_tasks).toContainEqual(expect.objectContaining({
      id:historical.id,status:"fallback_applied",fallback_kind:"physical_activity",fallback_label:"Games period",
      fallback_supervisor_staff_profile_id:replacementProfileId,
    }));
    expect(workspace.data.coverage_tasks).toContainEqual(expect.objectContaining({
      id:upcoming.id,status:"fallback_applied",fallback_kind:"physical_activity",fallback_label:"Games period",
      fallback_supervisor_staff_profile_id:replacementProfileId,
    }));
    const audits=await pool.query("SELECT task_id,action,automated FROM staff_coverage_task_audits WHERE task_id=ANY($1::uuid[])",[ [historical.id,upcoming.id] ]);
    expect(audits.rows).toEqual(expect.arrayContaining([
      {task_id:historical.id,action:"fallback_applied",automated:true},
      {task_id:upcoming.id,action:"fallback_applied",automated:true},
    ]));
    const decidedRequest=workspace.data.requests.find((item: {id:string})=>item.id===requestId);
    expect(decidedRequest).toMatchObject({coverage_open:1,coverage_fallback:2,coverage_fallback_labels:"Games period"});
  });

  it("offers scoped responsibilities and closes the leave coverage loop", async () => {
    const adminView = await request(adminCookies, staffPath("workspace"));
    const type = adminView.data.responsibility_types.find((item: { code: string }) => item.code === "school_duty");
    const assignment = await request(adminCookies, staffPath("responsibilities"), { responsibility_type_id: type.id, staff_profile_id: profileId, class_section_id: null, subject_id: null, event_id: null, scope_label: "Morning arrival gate", location: "Main gate", starts_on: "2030-04-10", ends_on: "2030-04-10", starts_at: "08:00", ends_at: "08:30", notes: "Coordinate arrival and escalate exceptions.", backup_staff_profile_id: null });
    expect(assignment.status).toBe(201);
    expect(assignment.data.status).toBe("offered");
    const teacherView = await request(teacherCookies, staffPath("workspace"));
    const offer = teacherView.data.assignments.find((item: { id: string }) => item.id === assignment.data.id);
    expect(offer).toMatchObject({ type_code: "school_duty", scope_label: "Morning arrival gate", status: "offered" });
    const accepted = await request(teacherCookies, staffPath(`responsibilities/${offer.id}/response`), { decision: "accepted", note: "Confirmed", expected_revision: offer.revision });
    expect(accepted.data.status).toBe("active");

    const task = adminView.data.coverage_tasks.find((item: { leave_request_id: string; status:string }) => item.leave_request_id === requestId && item.status === "open");
    const offered = await request(adminCookies, staffPath(`coverage-tasks/${task.id}/assign`), { replacement_staff_profile_id: replacementProfileId, note: "Please cover period 1.", expected_revision: task.revision });
    expect(offered.data.status).toBe("offered");
    const replacementView = await request(replacementCookies, staffPath("workspace"));
    const coverOffer = replacementView.data.coverage_tasks.find((item: { id: string }) => item.id === task.id);
    expect(coverOffer).toMatchObject({ status: "offered", title: "Mathematics" });
    const coverCommandId = randomUUID();
    const coverResponse = { decision: "accepted", note: "I have reviewed the handover.", expected_revision: coverOffer.revision, command_id: coverCommandId };
    const coverAccepted = await request(replacementCookies, staffPath(`coverage-tasks/${task.id}/response`), coverResponse);
    expect(coverAccepted.data.status).toBe("accepted");
    expect(coverAccepted.data.effective_substitution).toMatchObject({
      effective_timetable: true,
      source_kind: "legacy_timetable",
      original_teacher_user_id: teacherId,
      replacement_teacher_user_id: expect.any(String),
    });
    const replayedCover = await request(replacementCookies, staffPath(`coverage-tasks/${task.id}/response`), coverResponse);
    expect(replayedCover.status).toBe(201);
    expect(replayedCover.data).toEqual(coverAccepted.data);
    expect((await request(replacementCookies, staffPath(`coverage-tasks/${task.id}/response`), {
      ...coverResponse,
      note: "Different response details",
    })).status).toBe(409);
    const effective = (await pool.query(`SELECT teacher_user_id,coverage_status,coverage_record_id,
        coverage_task_id,coverage_task_revision,original_teacher_user_id,
        replacement_staff_profile_id,source_kind,source_record_id,source_revision
      FROM effective_school_schedule_v3($1,'2030-04-08')
      WHERE class_section_id=$2 AND period_number=1`, [schoolId,sectionId])).rows[0];
    expect(effective).toMatchObject({
      teacher_user_id: coverAccepted.data.effective_substitution.replacement_teacher_user_id,
      coverage_status: "accepted",
      coverage_record_id: coverAccepted.data.effective_substitution.id,
      coverage_task_id: task.id,
      coverage_task_revision: coverAccepted.data.revision,
      original_teacher_user_id: teacherId,
      replacement_staff_profile_id: replacementProfileId,
      source_kind: "legacy_timetable",
    });
    const evidence = (await pool.query(`SELECT command_id,decision,source_task_revision,
        resulting_task_revision,substitution_id,authority_receipt,schedule_provenance
      FROM staff_coverage_commands WHERE school_id=$1 AND target_task_id=$2`, [schoolId,task.id])).rows;
    expect(evidence).toHaveLength(1);
    expect(evidence[0]).toMatchObject({
      command_id: coverCommandId,
      decision: "accepted",
      source_task_revision: coverOffer.revision,
      resulting_task_revision: coverAccepted.data.revision,
      substitution_id: coverAccepted.data.effective_substitution.id,
      authority_receipt: {
        authority_kind: "exact_manual_coverage_task_recipient",
        recipient_user_id: coverAccepted.data.effective_substitution.replacement_teacher_user_id,
      },
      schedule_provenance: {
        effective_timetable: true,
        occurrence_key: coverAccepted.data.effective_substitution.occurrence_key,
      },
    });

    // Cancellation retains the first decision as history but must release the
    // planned occurrence for a new linked obligation. The database also owns
    // the invariant that only the offered replacement can accept that cover.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE staff_timetable_substitutions SET state='cancelled',superseded_at=now() WHERE id=$1",
        [coverAccepted.data.effective_substitution.id],
      );
      await client.query("UPDATE staff_coverage_tasks SET status='cancelled' WHERE id=$1", [task.id]);
      const linkedTask = (await client.query(`INSERT INTO staff_coverage_tasks(
          school_id,leave_request_id,absent_staff_profile_id,replacement_staff_profile_id,
          source_schedule_id,class_section_id,subject_id,duty_date,period_number,
          starts_at,ends_at,title,location,status,handover_note,assigned_by,
          offered_at,responded_at,response_note
        ) SELECT school_id,leave_request_id,absent_staff_profile_id,replacement_staff_profile_id,
          source_schedule_id,class_section_id,subject_id,duty_date,period_number,
          starts_at,ends_at,title,location,'accepted',handover_note,assigned_by,
          now(),now(),'Replacement decision after cancellation'
        FROM staff_coverage_tasks WHERE id=$1 RETURNING id,revision`, [task.id])).rows[0];
      expect(linkedTask.id).toEqual(expect.any(String));

      await client.query("SAVEPOINT wrong_accepting_actor");
      await expect(client.query(`INSERT INTO staff_timetable_substitutions(
          school_id,coverage_task_id,class_section_id,subject_id,duty_date,
          period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
          source_kind,source_record_id,source_revision,source_version,
          original_teacher_user_id,replacement_staff_profile_id,
          replacement_teacher_user_id,coverage_task_revision,accepted_by,accepted_at
        ) SELECT school_id,$2,class_section_id,subject_id,duty_date,
          period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
          source_kind,source_record_id,source_revision,source_version,
          original_teacher_user_id,replacement_staff_profile_id,
          replacement_teacher_user_id,$3,$4,now()
        FROM staff_timetable_substitutions WHERE id=$1`, [
        coverAccepted.data.effective_substitution.id,
        linkedTask.id,
        linkedTask.revision,
        adminId,
      ])).rejects.toThrow(/active offered staff account/i);
      await client.query("ROLLBACK TO SAVEPOINT wrong_accepting_actor");

      const linkedSubstitution = (await client.query(`INSERT INTO staff_timetable_substitutions(
          school_id,coverage_task_id,class_section_id,subject_id,duty_date,
          period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
          source_kind,source_record_id,source_revision,source_version,
          original_teacher_user_id,replacement_staff_profile_id,
          replacement_teacher_user_id,coverage_task_revision,accepted_by,accepted_at
        ) SELECT school_id,$2,class_section_id,subject_id,duty_date,
          period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
          source_kind,source_record_id,source_revision,source_version,
          original_teacher_user_id,replacement_staff_profile_id,
          replacement_teacher_user_id,$3,replacement_teacher_user_id,now()
        FROM staff_timetable_substitutions WHERE id=$1 RETURNING id`, [
        coverAccepted.data.effective_substitution.id,
        linkedTask.id,
        linkedTask.revision,
      ])).rows[0];
      expect(linkedSubstitution.id).toEqual(expect.any(String));
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("preserves accepted cover through a temporary closure and after task completion", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const accepted = (await client.query(`SELECT substitution.id AS substitution_id,
          substitution.coverage_task_id,substitution.duty_date::text,
          substitution.replacement_teacher_user_id
        FROM staff_timetable_substitutions substitution
        JOIN staff_coverage_tasks task ON task.id=substitution.coverage_task_id
          AND task.school_id=substitution.school_id
        WHERE substitution.school_id=$1 AND substitution.state='effective'
          AND task.status='accepted'
        ORDER BY substitution.created_at DESC LIMIT 1`, [schoolId])).rows[0];
      expect(accepted).toBeTruthy();

      await client.query(`INSERT INTO school_calendar_days(
          school_id,date,is_instructional,label
        ) VALUES($1,$2,false,'Temporary weather closure')`, [schoolId, accepted.duty_date]);
      expect((await client.query(
        "SELECT * FROM reconcile_staff_timetable_substitution_details($1,$2,$2,NULL)",
        [schoolId, accepted.duty_date],
      )).rows).toEqual([]);
      expect((await client.query(
        "SELECT state FROM staff_timetable_substitutions WHERE id=$1",
        [accepted.substitution_id],
      )).rows[0].state).toBe("effective");

      await client.query(
        "DELETE FROM school_calendar_days WHERE school_id=$1 AND date=$2",
        [schoolId, accepted.duty_date],
      );
      const restored = (await client.query(`SELECT teacher_user_id,coverage_status
        FROM effective_school_schedule_v3($1,$2)
        WHERE coverage_task_id=$3`, [
        schoolId, accepted.duty_date, accepted.coverage_task_id,
      ])).rows[0];
      expect(restored).toMatchObject({
        teacher_user_id: accepted.replacement_teacher_user_id,
        coverage_status: "accepted",
      });

      await client.query(
        "UPDATE staff_coverage_tasks SET status='completed' WHERE id=$1",
        [accepted.coverage_task_id],
      );
      await client.query(
        "UPDATE staff_profiles SET status='onboarding' WHERE id=$1",
        [replacementProfileId],
      );
      expect((await client.query(
        "SELECT * FROM reconcile_staff_timetable_substitution_details($1,$2,$2,NULL)",
        [schoolId, accepted.duty_date],
      )).rows).toEqual([]);
      expect((await client.query(
        "SELECT state FROM staff_timetable_substitutions WHERE id=$1",
        [accepted.substitution_id],
      )).rows[0].state).toBe("effective");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("retains elapsed accepted cover when the replacement later becomes inactive", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const acceptedTask = (await client.query(`SELECT task.*,request.policy_id,
          absent.user_id AS absent_user_id,replacement.user_id AS replacement_user_id,
          slot.weekday,slot.term_id,school.timezone
        FROM staff_coverage_tasks task
        JOIN staff_leave_requests request ON request.id=task.leave_request_id
        JOIN staff_profiles absent ON absent.id=task.absent_staff_profile_id
        JOIN staff_profiles replacement ON replacement.id=task.replacement_staff_profile_id
        JOIN timetable_slots slot ON slot.id=task.source_schedule_id
        JOIN schools school ON school.id=task.school_id
        WHERE task.school_id=$1 AND task.status='accepted' AND task.source_schedule_id IS NOT NULL
        ORDER BY task.created_at LIMIT 1`, [schoolId])).rows[0];
      const pastDate = (await client.query(`SELECT (
          (now() AT TIME ZONE $1)::date
          - ((((extract(isodow FROM now() AT TIME ZONE $1)::int-$2::int)+7)%7)+7)
        )::date AS duty_date`, [acceptedTask.timezone, acceptedTask.weekday])).rows[0].duty_date;
      // The fixture's academic term is intentionally future-dated. Extend it
      // only inside this rolled-back transaction so the same recurring source
      // row can represent an elapsed school date.
      await client.query(`UPDATE academic_terms
        SET starts_on=LEAST(starts_on,$2::date),ends_on=GREATEST(ends_on,$2::date)
        WHERE id=$1`, [acceptedTask.term_id, pastDate]);
      const planned = (await client.query(`SELECT * FROM planned_school_schedule_v2($1,$2)
        WHERE id=$3 AND class_section_id=$4 AND period_number=$5`, [
        schoolId, pastDate, acceptedTask.source_schedule_id,
        acceptedTask.class_section_id, acceptedTask.period_number,
      ])).rows[0];
      expect(planned.teacher_user_id).toBe(acceptedTask.absent_user_id);

      const historicalLeave = (await client.query(`INSERT INTO staff_leave_requests(
          school_id,staff_profile_id,policy_id,starts_on,ends_on,portion,
          requested_days,reason,handover_note,status,revision,submitted_at,
          decided_by,decided_at,decision_note
        ) VALUES($1,$2,$3,$4,$4,'full_day',1,'Historical cover validation',
          'Validate elapsed timetable truth','approved',2,now(),$5,now(),'Approved')
        RETURNING id`, [
        schoolId, acceptedTask.absent_staff_profile_id, acceptedTask.policy_id,
        pastDate, adminId,
      ])).rows[0];
      const historicalTask = (await client.query(`INSERT INTO staff_coverage_tasks(
          school_id,leave_request_id,absent_staff_profile_id,replacement_staff_profile_id,
          source_schedule_id,class_section_id,subject_id,duty_date,period_number,
          starts_at,ends_at,title,location,status,handover_note,assigned_by,
          offered_at,responded_at,response_note
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'accepted',
          'Historical cover validation',$14,now(),now(),'Accepted')
        RETURNING id,revision`, [
        schoolId, historicalLeave.id, acceptedTask.absent_staff_profile_id,
        replacementProfileId, planned.id, planned.class_section_id, planned.subject_id,
        pastDate, planned.period_number, planned.starts_at, planned.ends_at,
        planned.title, planned.room ?? "", adminId,
      ])).rows[0];
      await client.query(`INSERT INTO staff_coverage_task_audits(
          school_id,task_id,actor_id,action,from_status,to_status,note
        ) VALUES($1,$2,$3,'accepted','offered','accepted','Accepted')`, [
        schoolId, historicalTask.id, acceptedTask.replacement_user_id,
      ]);
      const historicalSubstitution = (await client.query(`INSERT INTO staff_timetable_substitutions(
          school_id,coverage_task_id,class_section_id,subject_id,duty_date,
          period_number,starts_at,ends_at,source_schedule_id,source_occurrence_key,
          source_kind,source_record_id,source_revision,source_version,
          original_teacher_user_id,replacement_staff_profile_id,
          replacement_teacher_user_id,coverage_task_revision,accepted_by,accepted_at
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
          $15,$16,$17,$18,$17,now()) RETURNING id`, [
        schoolId, historicalTask.id, planned.class_section_id, planned.subject_id,
        pastDate, planned.period_number, planned.starts_at, planned.ends_at,
        planned.id, planned.occurrence_key, planned.source_kind,
        planned.source_record_id, planned.source_revision, planned.source_version,
        acceptedTask.absent_user_id, replacementProfileId,
        acceptedTask.replacement_user_id, historicalTask.revision,
      ])).rows[0];

      await client.query("UPDATE staff_profiles SET status='inactive' WHERE id=$1", [replacementProfileId]);
      await client.query("UPDATE users SET is_active=false WHERE id=$1", [acceptedTask.replacement_user_id]);
      await client.query(`UPDATE school_memberships SET is_active=false
        WHERE school_id=$1 AND user_id=$2 AND role='staff'`, [
        schoolId, acceptedTask.replacement_user_id,
      ]);
      const historicalEffective = (await client.query(`SELECT teacher_user_id,
          coverage_status,coverage_record_id,coverage_task_id
        FROM effective_school_schedule_v3($1,$2)
        WHERE id=$3 AND class_section_id=$4 AND period_number=$5`, [
        schoolId, pastDate, planned.id, planned.class_section_id, planned.period_number,
      ])).rows[0];
      expect(historicalEffective).toMatchObject({
        teacher_user_id: acceptedTask.replacement_user_id,
        coverage_status: "accepted",
        coverage_record_id: historicalSubstitution.id,
        coverage_task_id: historicalTask.id,
      });
      const reconciled = await client.query(
        "SELECT * FROM reconcile_staff_timetable_substitution_details($1,$2,$2,$3)",
        [schoolId, pastDate, planned.class_section_id],
      );
      expect(reconciled.rows).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("withdraws offers when a linked profile leaves active service and preserves an exact revocation outcome", async () => {
    const adminView = await request(adminCookies, staffPath("workspace"));
    const type = adminView.data.responsibility_types.find((item: { code: string }) => item.code === "school_duty");
    const created = await request(adminCookies, staffPath("responsibilities"), {
      responsibility_type_id: type.id, staff_profile_id: profileId, class_section_id: null,
      subject_id: null, event_id: null, scope_label: "Temporary gate review", location: "North gate",
      starts_on: "2030-04-20", ends_on: "2030-04-20", starts_at: "08:00", ends_at: "08:30",
      notes: "Transition-state authorization test.", backup_staff_profile_id: null,
    });
    expect(created.status).toBe(201);
    const cover = (await pool.query(`INSERT INTO staff_coverage_tasks(
      school_id,leave_request_id,absent_staff_profile_id,replacement_staff_profile_id,
      duty_date,title,status,assigned_by,offered_at
    ) VALUES($1,$2,$3,$4,'2030-04-20','Transition cover','offered',$5,now()) RETURNING id,revision`,
    [schoolId,requestId,profileId,replacementProfileId,adminId])).rows[0];

    const replacementProfile = adminView.data.profiles.find(
      (profile: { id: string }) => profile.id === replacementProfileId,
    );
    const replacementOnboardingItem = adminView.data.onboarding_items.find(
      (item: { staff_profile_id: string; item_key:string; required:boolean; completed_at: string | null }) =>
        item.staff_profile_id === replacementProfileId && item.required && item.item_key!=='account_access' && item.completed_at !== null,
    );
    const eligibilityChanged = await request(
      adminCookies,
      staffPath(`profiles/${replacementProfileId}/onboarding`),
      {
        item_id: replacementOnboardingItem.id,
        completed: false,
        note: "Return to onboarding while eligibility is reviewed.",
        expected_revision: replacementProfile.revision,
      },
      "PATCH",
    );
    expect(eligibilityChanged.status).toBe(200);
    expect(eligibilityChanged.data).toMatchObject({
      status: "onboarding",
      coverage_reconciliation: {
        superseded_substitution_ids: [expect.any(String)],
        cancelled_task_ids: [expect.any(String)],
        reopened_task_ids: [expect.any(String)],
        model_event_ids: [expect.any(String)],
      },
    });
    const onboardingAudit = (await pool.query(`SELECT metadata
      FROM school_operations_audit
      WHERE school_id=$1 AND target_id=$2 AND action='staff.onboarding.updated'
      ORDER BY created_at DESC LIMIT 1`, [schoolId, replacementProfileId])).rows[0];
    expect(onboardingAudit.metadata).toMatchObject({
      previous_status: "active",
      status: "onboarding",
      correlation_id: expect.any(String),
      coverage_preparation: { model_event_ids: expect.any(Array) },
      coverage_reconciliation: {
        superseded_substitution_ids: eligibilityChanged.data.coverage_reconciliation.superseded_substitution_ids,
      },
    });
    await pool.query("UPDATE staff_profiles SET status='onboarding' WHERE id=$1",[profileId]);
    const teacherWorkspace = await request(teacherCookies, staffPath("workspace"));
    expect(teacherWorkspace.data.assignments.some((item:{id:string})=>item.id===created.data.id)).toBe(false);
    const replacementWorkspace = await request(replacementCookies, staffPath("workspace"));
    expect(replacementWorkspace.data.coverage_tasks.some((item:{id:string})=>item.id===cover.id)).toBe(false);
    const teacherRequests = await request(teacherCookies, "requests/?portal=teacher");
    expect(teacherRequests.data.items.some((item:{kind:string;source_id:string})=>item.kind==="responsibility_offer"&&item.source_id===created.data.id)).toBe(false);
    const replacementRequests = await request(replacementCookies, "requests/?portal=teacher");
    expect(replacementRequests.data.items.some((item:{kind:string;source_id:string})=>item.kind==="coverage_offer"&&item.source_id===cover.id)).toBe(false);
    expect((await request(teacherCookies, staffPath(`responsibilities/${created.data.id}/response`), { decision:"accepted", note:"Confirmed", expected_revision:created.data.revision })).status).toBe(404);
    expect((await request(replacementCookies, staffPath(`coverage-tasks/${cover.id}/response`), { decision:"accepted", note:"Confirmed cover", expected_revision:cover.revision, command_id:randomUUID() })).status).toBe(404);

    const revoked = await request(adminCookies, staffPath(`responsibilities/${created.data.id}/revoke`), { reason:"Profile moved back to onboarding.", expected_revision:created.data.revision });
    expect(revoked.status).toBe(201);
    const afterRevocation = await request(teacherCookies, staffPath("workspace"));
    expect(afterRevocation.data.assignments).toContainEqual(expect.objectContaining({ id:created.data.id, status:"revoked", revocation_reason:"Profile moved back to onboarding." }));
    const event = await pool.query("SELECT notification_payload FROM event_outbox WHERE aggregate_id=$1 AND event_type='staff.access.updated' ORDER BY created_at DESC LIMIT 1",[created.data.id]);
    expect(event.rows[0]?.notification_payload).toMatchObject({
      attention_source_kind:"responsibility_revocation", attention_source_revision:revoked.data.revision,
      staff_link:`/areas/responsibilities/mine?assignment=${created.data.id}&assignment_revision=${revoked.data.revision}`,
    });

    const futureEffective = (await pool.query(`SELECT teacher_user_id,coverage_status,
        coverage_record_id,coverage_task_id
      FROM effective_school_schedule_v3($1,'2030-04-08')
      WHERE class_section_id=$2 AND period_number=1`, [schoolId, sectionId])).rows[0];
    expect(futureEffective).toMatchObject({
      teacher_user_id: null,
      coverage_status: "unassigned",
      coverage_record_id: null,
      coverage_task_id: null,
    });
    const stale = (await pool.query(`SELECT *
      FROM reconcile_staff_timetable_substitution_details($1,'2030-04-08','2030-04-08',$2)`, [
      schoolId, sectionId,
    ])).rows;
    expect(stale).toEqual([]);
    expect((await pool.query(`SELECT state FROM staff_timetable_substitutions
      WHERE id=ANY($1::uuid[])`, [
      eligibilityChanged.data.coverage_reconciliation.superseded_substitution_ids,
    ])).rows.every((row) => row.state === "superseded")).toBe(true);

    await pool.query("UPDATE staff_profiles SET status='active' WHERE id IN ($1,$2)",[profileId,replacementProfileId]);
    await pool.query("UPDATE staff_coverage_tasks SET status='cancelled' WHERE id=$1",[cover.id]);
  });

  it("writes leave state transitions to audit and the outbox", async () => {
    const audit = await pool.query("SELECT action FROM staff_leave_request_audits WHERE request_id=$1 ORDER BY created_at", [requestId]);
    expect(audit.rows.map((row) => row.action)).toEqual(["submitted", "approved"]);
    const outbox = await pool.query("SELECT event_type,payload FROM event_outbox WHERE aggregate_id=$1 ORDER BY created_at", [requestId]);
    expect(outbox.rows.map((row) => row.event_type)).toEqual(expect.arrayContaining(["staff.leave.submitted", "staff.leave.approved"]));
    expect(outbox.rows.find((row) => row.event_type === "staff.leave.approved").payload).toMatchObject({ affected_periods: 1 });
  });

  it("creates a genuine custom role, grants scoped access and updates/revokes it", async () => {
    const workspace = await request(adminCookies, staffPath("workspace"));
    const base = workspace.data.access_roles.find((item: { code: string }) => item.code === "class_teacher");
    expect((await request(adminCookies,staffPath("work-types"),{})).status).toBe(410);
    const payload={name:"Primary class mentor",description:"Own daily coordination for one primary class.",context_kind:"class",template_id:base.id,permissions:["attendance.view","reports.comment"]};
    const created = await request(adminCookies, staffPath("access-roles"), payload);
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({ name: "Primary class mentor", source_kind: "institute", scope_kind: "class_section",permissions:["attendance.view","reports.comment"] });
    await expect(pool.query("UPDATE staff_responsibility_types SET capability_permissions=ARRAY['fees.manage']::text[] WHERE id=$1", [created.data.id])).rejects.toThrow(/unsupported actions/i);
    await expect(pool.query(`INSERT INTO staff_responsibility_types(
      school_id,code,name,category,scope_kind,workflow_family,source_kind,description,access_summary,capability_permissions
    ) VALUES($1,$2,'Unsafe type','academic','class_section','class_teacher','institute','Unsafe','Unsafe',ARRAY['fees.manage']::text[])`, [schoolId, `unsafe_${suffix.slice(0, 8)}`])).rejects.toThrow(/unsupported actions/i);
    const startsOn = new Date().toISOString().slice(0, 10);
    const endsOn = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    await pool.query("UPDATE staff_profiles SET status='active' WHERE id=$1",[profileId]);
    const assignmentInput={role_id:created.data.id,staff_profile_id:profileId,scope_id:sectionId,subject_id:null,starts_on:startsOn,ends_on:endsOn};
    const result = await request(adminCookies, staffPath("role-assignments"), assignmentInput);
    expect(result.status).toBe(201);
    expect(result.data.status).toBe("active");
    expect((await request(adminCookies,staffPath("role-assignments"),assignmentInput)).status).toBe(409);
    expect((await request(teacherCookies,staffPath("role-assignments"),assignmentInput)).status).toBe(403);
    const effective = await request(teacherCookies, `schools/${schoolId}/roles/effective/`);
    expect(effective.data.permissions).toEqual(expect.arrayContaining(["attendance.view", "reports.comment"]));
    expect(effective.data.permissions).not.toContain("attendance.record");
    const allowed=await pool.query("SELECT staff_has_resource_permission($1,$2,'reports.comment','class',$3) AS yes,staff_has_resource_permission($1,$2,'attendance.record','class',$3) AS no",[schoolId,teacherId,sectionId]);
    expect(allowed.rows[0]).toEqual({yes:true,no:false});
    const other=await pool.query("INSERT INTO class_sections(school_id,academic_year,grade,section) VALUES($1,'2030-31','8','B') RETURNING id",[schoolId]);
    expect((await pool.query("SELECT staff_has_resource_permission($1,$2,'reports.comment','class',$3) AS allowed",[schoolId,teacherId,other.rows[0].id])).rows[0].allowed).toBe(false);
    const changes={...payload,permissions:["attendance.record"],expected_revision:created.data.revision,expected_assignment_count:1};
    expect((await request(adminCookies,staffPath(`access-roles/${created.data.id}`),{...changes,expected_assignment_count:0},"PATCH")).status).toBe(409);
    const updated=await request(adminCookies,staffPath(`access-roles/${created.data.id}`),changes,"PATCH");
    expect(updated.status).toBe(200);
    expect(updated.data.permissions).toEqual(["attendance.record","attendance.view"]);
    expect((await request(adminCookies,staffPath(`access-roles/${created.data.id}`),changes,"PATCH")).status).toBe(409);
    const changed=await request(teacherCookies,`schools/${schoolId}/roles/effective/`);
    expect(changed.data.permissions).toContain("attendance.record");
    expect(changed.data.permissions).not.toContain("reports.comment");
    const ended = await request(adminCookies, staffPath(`responsibilities/${result.data.id}/revoke`), { reason: "Class ownership changed.", expected_revision: result.data.revision });
    expect(ended.status).toBe(201);
    const after = await request(teacherCookies, `schools/${schoolId}/roles/effective/`);
    expect(after.data.permissions).not.toContain("attendance.record");
    expect((await request(adminCookies,staffPath("access-roles"),{...payload,name:"Unsafe finance role",permissions:["fees.manage"]})).status).toBe(400);
    expect((await request(adminCookies,staffPath("access-roles"),{...payload,name:"Self reviewer",context_kind:"assessment",template_id:null,permissions:["assessments.mark","assessments.moderate"]})).status).toBe(400);
  });

  it("changes native assignment access without a second eligibility record and prevents stale edits or timetable resurrection",async()=>{
    const viewer=await request(adminCookies,staffPath("access-roles"),{name:"Register reviewer",context_kind:"class",permissions:["attendance.view"]});
    expect(viewer.status).toBe(201);
    const native=(await pool.query(`INSERT INTO class_section_staff_assignments(school_id,class_section_id,user_id,role,valid_from,assigned_by)
      VALUES($1,$2,$3,'class_teacher',campus_permission_date($1),$4) RETURNING id`,[schoolId,sectionId,teacherId,adminId])).rows[0];
    const workspace=await request(adminCookies,staffPath("workspace"));
    const binding=workspace.data.role_assignments.find((item:{source_id:string;source_kind:string})=>item.source_id===native.id && item.source_kind==="class_assignment");
    expect(binding).toMatchObject({scope_id:sectionId,context_kind:"class",revision:1});
    const input={source_kind:binding.source_kind,source_id:binding.source_id,user_id:teacherId,role_id:viewer.data.id,expected_role_id:binding.role_id,expected_revision:binding.revision};
    expect((await request(adminCookies,staffPath("role-assignments/change-role"),input)).status).toBe(201);
    expect((await request(adminCookies,staffPath("role-assignments/change-role"),input)).status).toBe(409);
    expect((await pool.query("SELECT staff_has_class_permission($1,$2,'attendance.view',$3) AS read,staff_has_class_permission($1,$2,'attendance.record',$3,'2030-04-08') AS write",[schoolId,teacherId,sectionId])).rows[0]).toEqual({read:true,write:false});
    expect((await request(adminCookies,staffPath("role-assignments/end-class"),{source_id:native.id,expected_revision:2,reason:"Class assignment ended."})).status).toBe(201);
    expect((await pool.query("SELECT staff_has_class_permission($1,$2,'attendance.record',$3,'2030-04-08') AS allowed",[schoolId,teacherId,sectionId])).rows[0].allowed).toBe(false);
    expect((await request(adminCookies,staffPath("role-assignments/end-class"),{source_id:native.id,expected_revision:2,reason:"Retry stale request."})).status).toBe(409);
    const foreignSchool=randomUUID();
    await pool.query("INSERT INTO schools(id,name,code) VALUES($1,'Other institution',$2)",[foreignSchool,`foreign-${suffix.slice(0,8)}`]);
    const foreignRole=(await pool.query("SELECT id FROM staff_responsibility_types WHERE school_id=$1 AND code='class_teacher'",[foreignSchool])).rows[0];
    expect((await request(adminCookies,staffPath("role-assignments"),{role_id:foreignRole.id,staff_profile_id:profileId,scope_id:sectionId,starts_on:new Date().toISOString().slice(0,10)})).status).toBe(400);
    expect((await pool.query("SELECT action FROM school_operations_audit WHERE target_id=$1",[native.id])).rows.map((r)=>r.action)).toEqual(expect.arrayContaining(["staff.assignment.role_changed","staff.assignment.ended"]));
  });

  it("exposes, saves and assigns gate access to an existing staff member with immediate revocation",async()=>{
    const workspace=await request(adminCookies,staffPath("workspace"));
    expect(workspace.data.role_options.contexts.find((item:{code:string})=>item.code==="institution").permissions).toContain("gate.manage");
    const preset=workspace.data.role_options.operational_presets.find((item:{code:string})=>item.code==="gate_security");
    expect(preset).toMatchObject({name:"Gate security",permissions:["gate.manage"],context_kind:"institution"});
    const gatePath=`gate/schools/${schoolId}/workspace/`;
    expect((await request(teacherCookies,gatePath)).status).toBe(403);
    const usersBefore=(await pool.query("SELECT count(*)::int total FROM users")).rows[0].total;
    const payload={name:"Gate desk operator",context_kind:preset.context_kind,permissions:preset.permissions};
    expect((await request(teacherCookies,staffPath("access-roles"),payload)).status).toBe(403);
    expect((await request(adminCookies,staffPath("access-roles"),{...payload,name:"Wrong gate scope",context_kind:"class"})).status).toBe(400);
    const role=await request(adminCookies,staffPath("access-roles"),payload);
    expect(role.status).toBe(201);
    expect(role.data.permissions).toEqual(["gate.manage"]);
    expect((await request(teacherCookies,gatePath)).status).toBe(403);
    await pool.query("UPDATE staff_profiles SET status='active' WHERE id=$1",[profileId]);
    const assignment=await request(adminCookies,staffPath("role-assignments"),{role_id:role.data.id,staff_profile_id:profileId,starts_on:new Date().toISOString().slice(0,10)});
    expect(assignment.status).toBe(201);
    expect((await request(teacherCookies,gatePath)).status).toBe(200);
    const effective=await request(teacherCookies,`schools/${schoolId}/roles/effective/`);
    expect(effective.data.permissions).toContain("gate.manage");
    expect(effective.data.permissions).not.toContain("departure.manage");
    expect((await pool.query("SELECT count(*)::int total FROM users")).rows[0].total).toBe(usersBefore);
    expect((await pool.query("SELECT action FROM school_operations_audit WHERE target_id=$1",[assignment.data.id])).rows).toContainEqual({action:"staff.role.assigned"});
    expect((await request(adminCookies,staffPath(`responsibilities/${assignment.data.id}/revoke`),{reason:"Gate cover completed.",expected_revision:assignment.data.revision})).status).toBe(201);
    expect((await request(teacherCookies,gatePath)).status).toBe(403);
  });

  it("validates the operational role starter permissions and scope using the ordinary role writer", async () => {
    const workspace = await request(adminCookies, staffPath("workspace"));
    expect(workspace.status).toBe(200);
    const presets = workspace.data.role_options.operational_presets as Array<{
      code: string; name: string; context_kind: string; permissions: string[];
    }>;
    expect(presets).toHaveLength(4);
    for (const preset of presets) {
      const body = { name: `Reviewed ${preset.name}`, context_kind: preset.context_kind, permissions: preset.permissions };
      const saved = await request(adminCookies, staffPath("access-roles"), body);
      expect(saved.status).toBe(201);
      expect(saved.data).toMatchObject({ context_kind: "institution", permissions: preset.permissions });
      expect((await request(adminCookies, staffPath("access-roles"), {
        ...body, name: `Wrong scope for ${preset.name}`, context_kind: "campus",
      })).status).toBe(400);
    }
    expect((await request(adminCookies, staffPath("access-roles"), {
      name: "Unreviewed care access", context_kind: "institution", permissions: ["safeguarding.review"],
    })).status).toBe(400);
  });

  it("checks replacement conflicts on both sides of campus midnight when offering and accepting cover", async () => {
    const replacement = (await pool.query("SELECT user_id FROM staff_profiles WHERE id=$1", [replacementProfileId])).rows[0].user_id;
    const slot = (await pool.query("SELECT term_id,subject_id FROM timetable_slots WHERE class_section_id=$1 LIMIT 1", [sectionId])).rows[0];
    const competing = (await pool.query(`INSERT INTO class_sections(school_id,academic_year,grade,section)
      VALUES($1,'2030-31','7','Cover QA') RETURNING id`, [schoolId])).rows[0].id;
    const membership = (await pool.query("SELECT id FROM school_memberships WHERE school_id=$1 AND user_id=$2 AND role='staff'", [schoolId,replacement])).rows[0].id;
    const localDate = "2030-10-06", nextDate = "2030-10-07";
    const version = (await pool.query(`INSERT INTO schedule_versions(school_id,term_id,class_section_id,starts_on,ends_on,created_by)
      VALUES($1,$2,$3,$4,$4,$5) RETURNING id`, [schoolId,slot.term_id,sectionId,localDate,adminId])).rows[0].id;
    const source = (await pool.query(`INSERT INTO schedule_periods(version_id,weekday,period_number,starts_at,ends_at,subject_id,teacher_user_id,title,slot_type,operating_clocks)
      VALUES($1,7,1,'22:00','23:00',$2,$3,'Honolulu lesson','class',$4) RETURNING id`, [version,slot.subject_id,teacherId,
      { [localDate]: { timezone:"Pacific/Honolulu",campus_id:null,starts_at:`${nextDate}T08:00:00Z`,ends_at:`${nextDate}T09:00:00Z` } }])).rows[0].id;
    await pool.query("UPDATE schedule_versions SET state='published',published_at=now() WHERE id=$1", [version]);
    const plan = (await pool.query(`INSERT INTO day_plans(school_id,class_section_id,term_id,date,owner_id)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, [schoolId,competing,slot.term_id,nextDate,adminId])).rows[0].id;
    const publishDaily = async (revision: number, from: string, until: string, startUtc: string, endUtc: string) => {
      await pool.query("UPDATE day_plan_versions SET state='superseded' WHERE plan_id=$1 AND state='published'", [plan]);
      await pool.query(`INSERT INTO day_plan_versions(school_id,plan_id,version,state,created_by,published_at,published_revision)
        VALUES($1,$2,$3,'published',$4,now(),$3)`, [schoolId,plan,revision,adminId]);
      await pool.query(`INSERT INTO day_plan_periods(school_id,plan_id,version,period_number,starts_at,ends_at,title,slot_type,subject_id,teacher_membership_id,operating_clock)
        VALUES($1,$2,$3,1,$4,$5,'Kathmandu lesson','class',$6,$7,$8)`, [schoolId,plan,revision,from,until,slot.subject_id,membership,
        { timezone:"Asia/Kathmandu",campus_id:null,starts_at:`${nextDate}T${startUtc}:00Z`,ends_at:`${nextDate}T${endUtc}:00Z` }]);
      await pool.query("UPDATE day_plans SET published_version=$2,revision=$2 WHERE id=$1", [plan,revision]);
    };
    await publishDaily(1, "14:15", "15:00", "08:30", "09:15");
    const leave = (await pool.query(`INSERT INTO staff_leave_requests(school_id,staff_profile_id,policy_id,starts_on,ends_on,portion,requested_days,reason,status)
      VALUES($1,$2,$3,$4,$4,'full_day',1,'Cross-campus cover fixture','approved') RETURNING id`, [schoolId,profileId,policyId,nextDate])).rows[0].id;
    const staffing = async () => (await pool.query(`SELECT teacher_user_id,coverage_status
      FROM effective_school_schedule_v4($1,$2) WHERE id=$3`, [schoolId,localDate,source])).rows[0];
    expect(await staffing()).toEqual({ teacher_user_id:null,coverage_status:"unassigned" });
    const task = (await pool.query(`INSERT INTO staff_coverage_tasks(school_id,leave_request_id,absent_staff_profile_id,source_schedule_id,
      class_section_id,subject_id,duty_date,period_number,starts_at,ends_at,title)
      VALUES($1,$2,$3,$4,$5,$6,$7,1,'22:00','23:00','Honolulu lesson') RETURNING id,revision`,
      [schoolId,leave,profileId,source,sectionId,slot.subject_id,localDate])).rows[0];
    const assignPath = staffPath(`coverage-tasks/${task.id}/assign`);
    const assign = { replacement_staff_profile_id: replacementProfileId, expected_revision: task.revision, note:"Reviewed the published lesson." };
    expect((await request(adminCookies, assignPath, assign)).status).toBe(409);
    await publishDaily(2, "14:45", "15:30", "09:00", "09:45");
    const replacementLeave = (await pool.query(`INSERT INTO staff_leave_requests
      (school_id,staff_profile_id,policy_id,starts_on,ends_on,portion,requested_days,reason,status)
      VALUES($1,$2,$3,$4,$4,'first_half',0.5,'Replacement leave fixture','approved') RETURNING id`,
      [schoolId,replacementProfileId,policyId,nextDate])).rows[0].id;
    const onLeave = await request(adminCookies, assignPath, assign);
    expect(onLeave.status).toBe(409);
    expect(JSON.stringify(onLeave.data)).toMatch(/approved leave/);
    await pool.query("UPDATE staff_leave_requests SET portion='second_half' WHERE id=$1", [replacementLeave]);
    const competingCover = (await pool.query(`INSERT INTO staff_coverage_tasks
      (school_id,leave_request_id,absent_staff_profile_id,replacement_staff_profile_id,duty_date,starts_at,ends_at,title,status)
      VALUES($1,$2,$3,$4,$5,'08:00','08:30','Existing cover duty','offered') RETURNING id`,
      [schoolId,leave,profileId,replacementProfileId,nextDate])).rows[0].id;
    expect((await request(adminCookies, assignPath, assign)).status).toBe(409);
    await pool.query("UPDATE staff_coverage_tasks SET status='cancelled' WHERE id=$1", [competingCover]);
    const replacementPerson = (await pool.query("SELECT person_id FROM staff_profiles WHERE id=$1", [replacementProfileId])).rows[0].person_id;
    const activityPath = `schools/${schoolId}/activities/plans`;
    const createActivity = async (day: string, recurrence: "once" | "weekly", startsAt = "14:00", endsAt = "14:30") => {
      const draft = await request(adminCookies, activityPath, {
        idempotency_key: randomUUID(), title: "Kathmandu operations briefing", purpose: "meeting",
        timezone: "Asia/Kathmandu", starts_on: day, ends_on: recurrence === "once" ? day : null,
        recurrence, weekdays: [1], starts_at: startsAt, ends_at: endsAt,
        person_ids: [replacementPerson], lead_person_id: replacementPerson,
        location_kind: "online", location_url: "https://meeting.example.test/operations",
      });
      expect(draft.status, JSON.stringify(draft.data)).toBe(201);
      return draft.data;
    };
    const publishActivity = (draft: { id: string; revision: number }) => request(adminCookies, `${activityPath}/${draft.id}/publish`, {
      idempotency_key: randomUUID(), expected_revision: draft.revision,
    });
    const cancelActivity = async (published: { id: string; revision: number }) => {
      const cancelled = await request(adminCookies, `${activityPath}/${published.id}/cancel`, {
        idempotency_key: randomUUID(), expected_revision: published.revision, reason: "The briefing was cancelled.",
      });
      expect(cancelled.status, JSON.stringify(cancelled.data)).toBe(200);
    };
    const weekly = await publishActivity(await createActivity("2027-01-04", "weekly"));
    expect(weekly.status, JSON.stringify(weekly.data)).toBe(200);
    const retained = await pool.query("SELECT count(*)::int AS n FROM schedule_activity_occurrences WHERE plan_version_id=$1 AND local_date=$2",
      [weekly.data.id,nextDate]);
    expect(retained.rows[0].n).toBe(0);
    const activityBusy = await request(adminCookies, assignPath, assign);
    expect(activityBusy.status, JSON.stringify(activityBusy.data)).toBe(409);
    expect(JSON.stringify(activityBusy.data)).toMatch(/activity/);
    await cancelActivity(weekly.data);
    const offered = await request(adminCookies, assignPath, assign);
    expect(offered.status, JSON.stringify(offered.data)).toBe(201);
    const replacementWork = await request(replacementCookies, staffPath("workspace"));
    expect(replacementWork.data.coverage_tasks).toContainEqual(expect.objectContaining({
      id: task.id, status: "offered", duty_date: localDate, time_zone: "Pacific/Honolulu",
    }));
    await pool.query(`WITH person AS (
      INSERT INTO school_people(school_id,first_name,last_name)
      VALUES($1,'Event','Learner') RETURNING id
    ), learner AS (
      INSERT INTO students(school_id,person_id,admission_number)
      SELECT $1,id,'EVENT-COVER-1' FROM person RETURNING id
    )
    INSERT INTO enrollments(student_id,class_section_id,term_id,roll_number,enrolled_on)
    SELECT id,$2,$3,1,'2030-04-01' FROM learner`, [schoolId,competing,slot.term_id]);
    const campus = (await pool.query(`INSERT INTO institution_campuses(school_id,name,code,timezone,created_by,updated_by)
      VALUES($1,'Honolulu venue','HNL','Pacific/Honolulu',$2,$2) RETURNING id`, [schoolId,adminId])).rows[0].id;
    const venue = (await pool.query(`INSERT INTO campus_spaces(school_id,campus_id,name,code,kind,created_by,updated_by)
      VALUES($1,$2,'Workshop room','EVENT','classroom',$3,$3) RETURNING id`, [schoolId,campus,adminId])).rows[0].id;
    const eventSurface = (manifest: { areas: Array<{ key: string; surfaces: Array<{ key: string; href: string }> }> }) =>
      manifest.areas.find(area => area.key === "events")?.surfaces.find(surface => surface.key === "manage");
    expect(eventSurface((await request(adminCookies, "workspace/")).data)?.href).toBe("/areas/events/manage");
    expect(eventSurface((await request(replacementCookies, "workspace/")).data)).toBeUndefined();
    const eventRoot = "campus-events";
    const eventDraft = async (begins: string, ends: string) => {
      const draft = await request(adminCookies, eventRoot, {
        school_id: schoolId, idempotency_key: randomUUID(), event_type: "workshop", title: "Branch staff workshop",
        starts_at: begins, ends_at: ends, space_id: venue, audience: { mode: "school" }, participation_requirement: "mandatory",
        requires_rsvp: false, requires_guardian_consent: false, payment_required: false,
        sessions: [{ title: "Workshop", session_type: "activity", starts_at: begins, ends_at: ends, use_event_space: true, attendance_mode: "none" }],
        staff: [{ user_id: replacement, role: "duty_staff" }],
      });
      expect(draft.status, JSON.stringify(draft.data)).toBe(200);
      return draft.data;
    };
    const publishEvent = (draft: { id: string; revision: number }) => request(adminCookies, `${eventRoot}/${draft.id}/publish`, {
      school_id: schoolId, idempotency_key: randomUUID(), expected_revision: draft.revision,
    });
    const overlapEvent = await publishEvent(await eventDraft(`${nextDate}T08:15:00Z`, `${nextDate}T08:45:00Z`));
    expect(overlapEvent.status, JSON.stringify(overlapEvent.data)).toBe(200);
    const pendingResponse = { decision: "accepted", note: "Reviewed the cover.", expected_revision: offered.data.revision, command_id: randomUUID() };
    const eventBlocked = await request(replacementCookies, staffPath(`coverage-tasks/${task.id}/response`), pendingResponse);
    expect(eventBlocked.status, JSON.stringify(eventBlocked.data)).toBe(409);
    expect(JSON.stringify(eventBlocked.data)).toMatch(/activity/);
    const eventFootprint = async () => (await pool.query(`SELECT occurrence.id,occurrence.timezone,occurrence.local_date::text,occurrence.state,
        duty.requirement,duty.attendance_expected
      FROM schedule_activity_occurrences occurrence
      JOIN schedule_activity_occurrence_people duty ON duty.occurrence_id=occurrence.id AND duty.person_id=$2
      WHERE occurrence.school_id=$1 AND occurrence.source='event' AND occurrence.context_ref=$3`,
      [schoolId,replacementPerson,overlapEvent.data.id])).rows;
    expect(await eventFootprint()).toEqual([expect.objectContaining({
      timezone: "Pacific/Honolulu", local_date: localDate, state: "expected", requirement: "required", attendance_expected: false,
    })]);
    // Reproduce the old publication projection in this disposable fixture. The
    // Event still has the duty assignment, but its retained schedule claim omitted it.
    const dutySnapshot = (await pool.query(`DELETE FROM schedule_activity_occurrence_people claim
      USING schedule_activity_occurrences occurrence WHERE occurrence.school_id=$1 AND occurrence.context_ref=$2
        AND claim.occurrence_id=occurrence.id AND claim.person_id=$3 RETURNING to_jsonb(claim) AS row`,
      [schoolId,overlapEvent.data.id,replacementPerson])).rows[0].row;
    expect(await eventFootprint()).toEqual([]);
    const legacyBlocked = await request(replacementCookies, staffPath(`coverage-tasks/${task.id}/response`), pendingResponse);
    expect(legacyBlocked.status, JSON.stringify(legacyBlocked.data)).toBe(409);
    expect(JSON.stringify(legacyBlocked.data)).toMatch(/activity/);
    const legacyActivityBlocked=await publishActivity(await createActivity(nextDate,"once"));
    expect(legacyActivityBlocked.status,JSON.stringify(legacyActivityBlocked.data)).toBe(409);
    expect(JSON.stringify(legacyActivityBlocked.data)).toMatch(/Branch staff workshop/);
    expect(await eventFootprint()).toEqual([]);
    await pool.query(`INSERT INTO schedule_activity_occurrence_people
      SELECT * FROM jsonb_populate_record(NULL::schedule_activity_occurrence_people,$1::jsonb)`, [JSON.stringify(dutySnapshot)]);
    await pool.query("UPDATE institution_campuses SET timezone='Asia/Kathmandu' WHERE school_id=$1 AND id=$2", [schoolId,campus]);
    const cancelledEvent = await request(adminCookies, `${eventRoot}/${overlapEvent.data.id}/cancel`, {
      school_id: schoolId, idempotency_key: randomUUID(), expected_revision: overlapEvent.data.revision,
      internal_reason: "The event moved to another date.", audience_notice: "The workshop is cancelled.",
    });
    expect(cancelledEvent.status, JSON.stringify(cancelledEvent.data)).toBe(200);
    expect(await eventFootprint()).toEqual([expect.objectContaining({
      timezone: "Pacific/Honolulu", local_date: localDate, state: "cancelled",
    })]);
    // Model an Event predating the schedule footprint entirely. Its published
    // session and exact duty assignment are the existing domain records.
    const legacyEvent=(await pool.query(`INSERT INTO campus_events(school_id,event_type,status,title,starts_at,ends_at,
      audience_mode,participation_requirement,created_by,published_by,published_at)
      VALUES($1,'workshop','draft','Legacy workshop',$2,$3,'school','mandatory',$4,$4,now()) RETURNING id,revision`,
      [schoolId,`${nextDate}T08:15:00Z`,`${nextDate}T08:45:00Z`,adminId])).rows[0];
    await pool.query(`INSERT INTO campus_event_sessions(school_id,event_id,title,session_type,starts_at,ends_at,attendance_mode)
      VALUES($1,$2,'Workshop','activity',$3,$4,'none')`,[schoolId,legacyEvent.id,`${nextDate}T08:15:00Z`,`${nextDate}T08:45:00Z`]);
    await pool.query(`INSERT INTO campus_event_staff(school_id,event_id,user_id,role) VALUES($1,$2,$3,'attendance_taker')`,
      [schoolId,legacyEvent.id,replacement]);
    await pool.query(`UPDATE campus_events SET status='published' WHERE school_id=$1 AND id=$2`,[schoolId,legacyEvent.id]);
    const preFootprintBlocked=await request(replacementCookies,staffPath(`coverage-tasks/${task.id}/response`),pendingResponse);
    expect(preFootprintBlocked.status,JSON.stringify(preFootprintBlocked.data)).toBe(409);
    expect(JSON.stringify(preFootprintBlocked.data)).toMatch(/activity/);
    const preFootprintActivityBlocked=await publishActivity(await createActivity(nextDate,"once"));
    expect(preFootprintActivityBlocked.status,JSON.stringify(preFootprintActivityBlocked.data)).toBe(409);
    expect(JSON.stringify(preFootprintActivityBlocked.data)).toMatch(/Legacy workshop/);
    expect((await pool.query(`SELECT count(*)::int AS n FROM schedule_activity_occurrences WHERE school_id=$1 AND context_ref=$2`,
      [schoolId,legacyEvent.id])).rows[0].n).toBe(0);
    const legacyCancelled=await request(adminCookies,`${eventRoot}/${legacyEvent.id}/cancel`,{
      school_id:schoolId,idempotency_key:randomUUID(),expected_revision:legacyEvent.revision,
      internal_reason:'The workshop will be rescheduled.',audience_notice:'The workshop is cancelled.',
    });
    expect(legacyCancelled.status,JSON.stringify(legacyCancelled.data)).toBe(200);
    await publishDaily(3, "14:00", "14:30", "08:15", "08:45");
    const respondPath = staffPath(`coverage-tasks/${task.id}/response`);
    const response = pendingResponse;
    expect((await request(replacementCookies, respondPath, response)).status).toBe(409);
    expect((await pool.query("SELECT count(*)::int AS n FROM staff_timetable_substitutions WHERE coverage_task_id=$1", [task.id])).rows[0].n).toBe(0);
    await publishDaily(4, "14:45", "15:30", "09:00", "09:45");
    const scheduledAfterOffer = await publishActivity(await createActivity(nextDate, "once"));
    expect(scheduledAfterOffer.status, JSON.stringify(scheduledAfterOffer.data)).toBe(200);
    expect((await request(replacementCookies, respondPath, response)).status).toBe(409);
    await cancelActivity(scheduledAfterOffer.data);
    const accepted = await request(replacementCookies, respondPath, response);
    expect(accepted.status, JSON.stringify(accepted.data)).toBe(201);
    expect(accepted.data.effective_substitution).toMatchObject({ source_record_id:version,source_schedule_id:source });
    expect(await staffing()).toEqual({ teacher_user_id:replacement,coverage_status:"accepted" });
    expect((await request(replacementCookies, respondPath, response)).data).toEqual(accepted.data);
    expect((await pool.query("SELECT count(*)::int AS n FROM staff_timetable_substitutions WHERE coverage_task_id=$1", [task.id])).rows[0].n).toBe(1);
    expect((await publishActivity(await createActivity(nextDate, "once"))).status).toBe(409);
    const operational = (await pool.query(`INSERT INTO staff_coverage_tasks
      (school_id,leave_request_id,absent_staff_profile_id,duty_date,starts_at,ends_at,title)
      VALUES($1,$2,$3,$4,'10:00','10:30','Front desk cover') RETURNING id,revision`,
      [schoolId,leave,profileId,nextDate])).rows[0];
    const operationalOffer = await request(adminCookies, staffPath(`coverage-tasks/${operational.id}/assign`),
      { ...assign, expected_revision:operational.revision });
    expect(operationalOffer.status, JSON.stringify(operationalOffer.data)).toBe(201);
    const operationalAcceptance = await request(replacementCookies, staffPath(`coverage-tasks/${operational.id}/response`),
      { ...response, expected_revision:operationalOffer.data.revision, command_id:randomUUID() });
    expect(operationalAcceptance.status, JSON.stringify(operationalAcceptance.data)).toBe(201);
    expect(operationalAcceptance.data.effective_substitution).toBeNull();
    const conflictsWithOperational = await publishActivity(await createActivity(nextDate, "once", "16:00", "16:30"));
    expect(conflictsWithOperational.status).toBe(409);
    expect(JSON.stringify(conflictsWithOperational.data)).toMatch(/accepted cover/);
    const blockedDraft = await eventDraft(`${nextDate}T10:15:00Z`, `${nextDate}T10:45:00Z`);
    const blockedCommand = { school_id: schoolId, idempotency_key: randomUUID(), expected_revision: blockedDraft.revision };
    const blockedPath = `${eventRoot}/${blockedDraft.id}/publish`;
    const blockedEvent = await request(adminCookies, blockedPath, blockedCommand);
    expect(blockedEvent.status, JSON.stringify(blockedEvent.data)).toBe(409);
    expect(blockedEvent.data.error).toMatchObject({
      code: "event_lifecycle_refused", detail: expect.stringContaining("accepted cover"),
      fields: { school_id: schoolId, actor_user_id: adminId, event_id: blockedDraft.id,
        command_id: blockedCommand.idempotency_key, expected_revision: blockedDraft.revision, operation: "publish" },
    });
    const replayedRefusal = await request(adminCookies, blockedPath, blockedCommand);
    expect(replayedRefusal.status).toBe(409);
    expect(replayedRefusal.data.error.fields).toEqual(blockedEvent.data.error.fields);
    expect(replayedRefusal.data.error.detail).toBe(blockedEvent.data.error.detail);
    const adjacentEvent = await publishEvent(await eventDraft(`${nextDate}T09:45:00Z`, `${nextDate}T10:00:00Z`));
    expect(adjacentEvent.status, JSON.stringify(adjacentEvent.data)).toBe(200);
    const weeklyConflict = await publishActivity(await createActivity("2027-01-04", "weekly", "16:00", "16:30"));
    expect(weeklyConflict.status).toBe(409);
    expect(JSON.stringify(weeklyConflict.data)).toMatch(/accepted cover/);
    expect((await publishActivity(await createActivity(nextDate, "once", "16:15", "16:45"))).status).toBe(200);
  });

  it("delivers a configured cover offer to the available staff account and records its exact response", async () => {
    const eligibleEmail = `automatic-cover.${suffix}@example.test`;
    const eligibleCookies = new Map<string, string>();
    const created = await request(adminCookies, staffPath("profiles"), {
      first_name:"Priya",last_name:"Shah",email:eligibleEmail,phone:"+91 9000000002",staff_code:"T-003",
      staff_kind:"teaching",designation:"Teacher",department:"Secondary",employment_type:"full_time",joined_on:"2030-04-01",
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const eligibleProfile = created.data.profile.id;
    await request(eligibleCookies, "auth/csrf/");
    expect((await request(eligibleCookies,"invitations/accept/",{token:created.data.invitation.token,email:eligibleEmail,password,first_name:"Priya",last_name:"Shah"})).status).toBe(200);
    const required = (await pool.query("SELECT id FROM staff_onboarding_items WHERE staff_profile_id=$1 AND required AND completed_at IS NULL ORDER BY item_key",[eligibleProfile])).rows;
    for (const item of required) {
      const profile = (await pool.query("SELECT revision FROM staff_profiles WHERE id=$1",[eligibleProfile])).rows[0];
      expect((await request(adminCookies,staffPath(`profiles/${eligibleProfile}/onboarding`),{ item_id:item.id,completed:true,note:"Verified for this isolated fixture.",expected_revision:profile.revision },"PATCH")).status).toBe(200);
    }
    expect((await request(eligibleCookies,"auth/login/",{ identifier:eligibleEmail,password })).status).toBe(200);
    const candidates = (await pool.query(`SELECT profile.id,profile.person_id,profile.user_id,agent.id AS agent_id
      FROM staff_profiles profile JOIN campus_model_agents agent ON agent.school_id=profile.school_id AND agent.person_id=profile.person_id
      WHERE profile.school_id=$1 AND profile.id=ANY($2::uuid[]) AND profile.status='active' AND agent.status='active'`,
      [schoolId,[replacementProfileId,eligibleProfile]])).rows;
    expect(candidates).toHaveLength(2);
    const busy = candidates.find(row=>row.id===replacementProfileId)!;
    const eligible = candidates.find(row=>row.id===eligibleProfile)!;
    const policyPath = staffPath("cover-offer-policy");
    const unconfigured = await request(adminCookies,policyPath);
    expect(unconfigured.status,JSON.stringify(unconfigured.data)).toBe(200);
    expect(unconfigured.data).toMatchObject({school_id:schoolId,policy:null,legacy_route:null,open_offers:{count:0}});
    expect(unconfigured.data.eligible_recipients).toEqual(expect.arrayContaining([
      expect.objectContaining({person_id:busy.person_id,user_id:busy.user_id}),
      expect.objectContaining({person_id:eligible.person_id,user_id:eligible.user_id}),
    ]));
    expect((await request(teacherCookies,policyPath)).status).toBe(403);
    const legacyBehaviour = (await pool.query(`INSERT INTO campus_model_behaviour_versions
      (school_id,behaviour_key,version,status,effective_from,configuration,configuration_schema_version,created_by_agent_id,approved_by_agent_id,approved_at)
      VALUES($1,'older_cover_rule',1,'approved',now()-interval '1 minute',$2::jsonb,1,$3,$3,now()) RETURNING id`, [schoolId,{
      workflow:"staff_coverage_offer_routing",candidate_strategy:"staff_code_ascending",candidate_pool:{staff_kind:"teaching",department_scope:"institution"},
      outcomes:{no_eligible_candidate:"manual_review",declined:"manual_review",expired:"manual_review"},manual_override:"allowed"
    },principalAgentId])).rows[0];
    await pool.query(`INSERT INTO campus_model_event_subscriptions(school_id,behaviour_version_id,subscription_key,source_domain,event_type,reaction_kind,message_kind,message_schema_version,
      recipient_selector,response_due_after_seconds,expires_after_seconds,max_attempts,priority)
      VALUES($1,$2,'older_cover_rule','staff_coverage','staff.coverage.opened','staff_coverage_offer','offer',1,$3::jsonb,3600,7200,1,3)`,[schoolId,legacyBehaviour.id,{
      mode:"explicit_authorized_agents",selector_key:"staff_coverage_offer_recipient",required_capability:"staff.coverage.respond",scope_mode:"institution",min_recipients:1,max_recipients:1
    }]);
    expect((await request(adminCookies,policyPath)).data).toMatchObject({policy:null,legacy_route:"active"});
    const approvalInput = { enabled:true,recipients:[busy,eligible].map(({person_id,user_id})=>({person_id,user_id})),
      candidate_strategy:"staff_code_ascending",staff_kind:"teaching",department_scope:"same_as_absent",response_due_minutes:60,expires_after_minutes:120,
      approval_note:"Review automatic cover for these two eligible colleagues.",expected_revision:0,expected_open_offer_token:unconfigured.data.open_offers.token,idempotency_key:randomUUID() };
    expect((await request(teacherCookies,policyPath,approvalInput)).status).toBe(403);
    expect((await request(adminCookies,policyPath,{...approvalInput,expected_open_offer_token:"a".repeat(64)})).status).toBe(412);
    expect((await request(adminCookies,policyPath,{...approvalInput,recipients:[{person_id:busy.person_id,user_id:eligible.user_id}]})).status).toBe(400);
    const approvedPolicy = await request(adminCookies,policyPath,approvalInput);
    expect(approvedPolicy.status,JSON.stringify(approvedPolicy.data)).toBe(200);
    expect(approvedPolicy.data).toMatchObject({school_id:schoolId,reopened_count:0,policy:{revision:1,enabled:true,approved_by_user_id:adminId}});
    expect((await request(adminCookies,policyPath,approvalInput)).data).toEqual(approvedPolicy.data);
    expect((await request(adminCookies,policyPath,{...approvalInput,approval_note:"Changed approval contents."})).status).toBe(409);
    const saved = await request(adminCookies,policyPath);
    expect(saved.status,JSON.stringify(saved.data)).toBe(200);
    expect(saved.data.policy).toEqual(approvedPolicy.data.policy);
    const behaviour = (await pool.query(`SELECT config.behaviour_version_id AS id,subscription.recipient_selector AS selector,
      (SELECT count(*)::int FROM campus_model_agent_authorities authority WHERE authority.grant_reference_id=config.id::text AND authority.revoked_at IS NULL) AS grants
      FROM campus_model_coordination_configurations config JOIN campus_model_event_subscriptions subscription ON subscription.id=config.subscription_id
      WHERE config.school_id=$1 AND config.source_domain='staff_coverage' AND config.configuration_key='cover_offer_policy' AND config.source_revision=1`,[schoolId])).rows[0];
    expect(behaviour.grants).toBe(2);
    expect((await pool.query(`SELECT status FROM campus_model_behaviour_versions WHERE id=$1`,[legacyBehaviour.id])).rows[0].status).toBe("retired");
    const selector = behaviour.selector;
    const reviewRouting = await request(adminCookies, reviewRoutingPath());
    expect(reviewRouting.status, JSON.stringify(reviewRouting.data)).toBe(200);
    if (reviewRouting.data.state === "needs_configuration") await confirmReviewRouting();
    const day = "2030-11-11";
    const activity = await request(adminCookies,`schools/${schoolId}/activities/plans`, {
      idempotency_key:randomUUID(),title:"Automatic selection availability fixture",purpose:"meeting",timezone:"Asia/Kathmandu",
      starts_on:day,ends_on:day,recurrence:"once",starts_at:"14:45",ends_at:"15:15",person_ids:[busy.person_id],
      location_kind:"online",location_url:"https://meeting.example.test/briefing",
    });
    expect(activity.status,JSON.stringify(activity.data)).toBe(201);
    expect((await request(adminCookies,`schools/${schoolId}/activities/plans/${activity.data.id}/publish`,{
      idempotency_key:randomUUID(),expected_revision:activity.data.revision,
    })).status).toBe(200);
    const leave = await request(teacherCookies,staffPath("leave-requests"),{
      policy_id:policyId,starts_on:day,ends_on:day,portion:"full_day",reason:"Approved automatic cover fixture",
      handover_note:"Please use the prepared class notes.",command_id:randomUUID(),
    });
    expect(leave.status,JSON.stringify(leave.data)).toBe(201);
    const approval = {decision:"approved",note:"Reviewed the exact cover requirement.",expected_revision:leave.data.revision,command_id:randomUUID()};
    const decided = await request(adminCookies,staffPath(`leave-requests/${leave.data.id}/decision`),approval);
    expect(decided.status,JSON.stringify(decided.data)).toBe(201);
    expect(decided.data.affected_periods).toBe(1);
    const rows = (await pool.query(`SELECT route.*,task.revision,task.status AS task_status
      FROM staff_coverage_tasks task JOIN staff_coverage_offer_routes route
      ON route.school_id=task.school_id AND route.coverage_task_id=task.id WHERE task.leave_request_id=$1`,[leave.data.id])).rows;
    expect(rows).toHaveLength(1);
    const route = rows[0];
    expect(route).toMatchObject({route_kind:"automatic",status:"offered",task_status:"offered",selected_user_id:eligible.user_id,offered_task_revision:route.revision});
    expect(route.eligibility_snapshot.considered_profile_ids).not.toContain(replacementProfileId);
    const href = `/areas/responsibilities/coverage?coverage=${route.coverage_task_id}&coverage_revision=${route.revision}`;
    const coverItems = (work: { data: { work: { items: Array<{ id: string; href: string }> } } }) =>
      work.data.work.items.filter(item => new URL(item.href, "https://fixture.example.test").searchParams.get("coverage") === route.coverage_task_id);
    const work = await request(eligibleCookies,"workspace/");
    expect(work.status,JSON.stringify(work.data)).toBe(200);
    expect(coverItems(work))
      .toEqual([expect.objectContaining({id:route.message_id,href})]);
    const busyWork = await request(replacementCookies,"workspace/");
    expect(busyWork.data.work.items.some((item: {id:string})=>item.id===route.message_id)).toBe(false);
    const notification = (await pool.query(`SELECT id,notification_payload,notification_user_ids FROM event_outbox
      WHERE school_id=$1 AND aggregate_id=$2 AND event_type='staff.coverage.offered'`,[schoolId,route.coverage_task_id])).rows[0];
    expect(notification).toMatchObject({notification_payload:{staff_link:href},notification_user_ids:[eligible.user_id]});
    const outboxDb = new Kysely<Database>({ dialect: new PostgresDialect({ pool: new Pool({
      connectionString: requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL), max: 1,
    }) }) });
    try {
      const publisher = new SchoolEventService(outboxDb as ConstructorParameters<typeof SchoolEventService>[0]);
      const exactPublisher = publisher as unknown as { workerId: string; publishClaimedEvents(ids: string[]): Promise<number> };
      const claim = await pool.query(`UPDATE event_outbox SET published_by=$2,claim_expires_at=clock_timestamp()+interval '30 seconds'
        WHERE id=$1 AND published_at IS NULL AND available_at<=now() AND claim_expires_at IS NULL`,[notification.id,exactPublisher.workerId]);
      expect(claim.rowCount).toBe(1);
      expect(await exactPublisher.publishClaimedEvents([notification.id])).toBe(1);
    } finally {
      await outboxDb.destroy();
    }
    const notifications = await request(eligibleCookies, "notifications/");
    expect(notifications.status, JSON.stringify(notifications.data)).toBe(200);
    expect(notifications.data.results).toContainEqual(expect.objectContaining({title:"Cover duty offered",link:href}));
    const busyNotifications = await request(replacementCookies, "notifications/");
    expect(busyNotifications.status, JSON.stringify(busyNotifications.data)).toBe(200);
    expect(busyNotifications.data.results.some((item: {link:string})=>item.link===href)).toBe(false);
    expect(coverItems(await request(eligibleCookies,"workspace/"))).toHaveLength(1);
    const respond = {decision:"accepted",note:"I can cover this lesson.",expected_revision:route.revision,command_id:randomUUID()};
    const responsePath = staffPath(`coverage-tasks/${route.coverage_task_id}/response`);
    expect((await request(replacementCookies,responsePath,respond)).status).toBe(404);
    expect((await request(eligibleCookies,responsePath,{...respond,expected_revision:route.source_task_revision})).status).toBe(409);
    const accepted = await request(eligibleCookies,responsePath,respond);
    expect(accepted.status,JSON.stringify(accepted.data)).toBe(201);
    expect((await request(eligibleCookies,responsePath,respond)).data).toEqual(accepted.data);
    const binding = (await pool.query(`SELECT route.status,message.state,(SELECT count(*)::int FROM staff_timetable_substitutions
      WHERE coverage_task_id=route.coverage_task_id) AS substitute_count
      FROM staff_coverage_offer_routes route JOIN campus_model_operational_messages message ON message.id=route.message_id
      WHERE route.id=$1`,[route.id])).rows[0];
    expect(binding).toEqual({status:"accepted",state:"responded",substitute_count:1});
    expect(coverItems(await request(eligibleCookies,"workspace/"))).toHaveLength(0);

    // Retain the first positive route. A new approved fixture version has a
    // short response window so the ordinary live HTTP workspace can reconcile it.
    await pool.query(`UPDATE campus_model_behaviour_versions SET status='retired',retired_at=now(),effective_until=now() WHERE id=$1`, [behaviour.id]);
    const short = (await pool.query(`INSERT INTO campus_model_behaviour_versions
      (school_id,behaviour_key,version,status,effective_from,configuration,configuration_schema_version,created_by_agent_id,approved_by_agent_id,approved_at)
      SELECT school_id,behaviour_key,2,'approved',now(),configuration,configuration_schema_version,created_by_agent_id,approved_by_agent_id,now()
      FROM campus_model_behaviour_versions WHERE id=$1 RETURNING id`, [behaviour.id])).rows[0];
    await pool.query(`INSERT INTO campus_model_event_subscriptions
      (school_id,behaviour_version_id,subscription_key,source_domain,event_type,reaction_kind,message_kind,message_schema_version,
        recipient_selector,response_due_after_seconds,expires_after_seconds,max_attempts,priority)
      VALUES($1,$2,'isolated_cover_offer','staff_coverage','staff.coverage.opened','staff_coverage_offer','offer',1,$3::jsonb,3,7,1,3)`, [schoolId,short.id,selector]);
    const missedLeave = await request(teacherCookies,staffPath("leave-requests"),{
      policy_id:policyId,starts_on:"2030-11-18",ends_on:"2030-11-18",portion:"full_day",reason:"Second automatic cover fixture",
      handover_note:"Please use the prepared class notes.",command_id:randomUUID(),
    });
    expect(missedLeave.status,JSON.stringify(missedLeave.data)).toBe(201);
    const missedDecision = await request(adminCookies,staffPath(`leave-requests/${missedLeave.data.id}/decision`),{
      decision:"approved",note:"Reviewed the exact second cover requirement.",expected_revision:missedLeave.data.revision,command_id:randomUUID(),
    });
    expect(missedDecision.status,JSON.stringify(missedDecision.data)).toBe(201);
    const missedRoute = (await pool.query(`SELECT route.* FROM staff_coverage_tasks task JOIN staff_coverage_offer_routes route
      ON route.school_id=task.school_id AND route.coverage_task_id=task.id WHERE task.leave_request_id=$1`,[missedLeave.data.id])).rows[0];
    expect(missedRoute).toMatchObject({status:"offered"});
    const offeredCookies = missedRoute.selected_user_id === eligible.user_id ? eligibleCookies : replacementCookies;
    const response = { decision:"accepted",note:"Late response",expected_revision:missedRoute.offered_task_revision,command_id:randomUUID() };
    const missedPath = staffPath(`coverage-tasks/${missedRoute.coverage_task_id}/response`);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, new Date(missedRoute.response_due_at).getTime()-Date.now()+100)));
    expect((await request(offeredCookies,missedPath,response)).status).toBe(409);
    const overdueWorkspace = await request(adminCookies,staffPath("workspace"));
    expect(overdueWorkspace.status,JSON.stringify(overdueWorkspace.data)).toBe(200);
    expect(overdueWorkspace.data.coverage_tasks).toContainEqual(expect.objectContaining({id:missedRoute.coverage_task_id,status:"offered",offer_response_overdue:true}));
    const overdueWork = await request(offeredCookies,"workspace/");
    expect(overdueWork.status,JSON.stringify(overdueWork.data)).toBe(200);
    expect(overdueWork.data.work.items).toContainEqual(expect.objectContaining({id:missedRoute.message_id,status_label:"Response deadline passed",action_label:"View status"}));
    await request(adminCookies,staffPath("workspace"));
    const overdue = (await pool.query(`SELECT count(*)::int AS count FROM event_outbox
      WHERE school_id=$1 AND aggregate_id=$2 AND event_type='staff.coverage.offer_overdue'`,[schoolId,missedRoute.coverage_task_id])).rows[0];
    expect(overdue.count).toBe(1);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, new Date(missedRoute.expires_at).getTime()-Date.now()+100)));
    const reopened = await request(adminCookies,staffPath("workspace"));
    expect(reopened.status,JSON.stringify(reopened.data)).toBe(200);
    expect(reopened.data.coverage_tasks).toContainEqual(expect.objectContaining({id:missedRoute.coverage_task_id,status:"open",offer_route_status:"expired"}));
    expect((await request(offeredCookies,missedPath,response)).status).toBe(409);
    await request(adminCookies,staffPath("workspace"));
    const expired = (await pool.query(`SELECT route.status,message.state,
      (SELECT count(*)::int FROM staff_timetable_substitutions WHERE coverage_task_id=route.coverage_task_id) AS substitutes,
      (SELECT count(*)::int FROM campus_model_operational_message_outcomes WHERE message_id=route.message_id AND state='expired') AS outcomes,
      (SELECT count(*)::int FROM event_outbox WHERE aggregate_id=route.coverage_task_id AND event_type='staff.coverage.offer_expired') AS events
      FROM staff_coverage_offer_routes route JOIN campus_model_operational_messages message ON message.id=route.message_id WHERE route.id=$1`,[missedRoute.id])).rows[0];
    expect(expired).toEqual({status:"expired",state:"expired",substitutes:0,outcomes:1,events:1});
    const reassignment = await request(adminCookies,staffPath(`coverage-tasks/${missedRoute.coverage_task_id}/assign`),{
      replacement_staff_profile_id:missedRoute.selected_staff_profile_id,note:"Reviewed after expiry",expected_revision:missedRoute.offered_task_revision+1,
    });
    expect(reassignment.status,JSON.stringify(reassignment.data)).toBe(201);
    const newResponse = {...response,expected_revision:reassignment.data.revision,command_id:randomUUID()};
    const recovered = await request(offeredCookies,missedPath,newResponse);
    expect(recovered.status,JSON.stringify(recovered.data)).toBe(201);
    expect((await request(offeredCookies,missedPath,newResponse)).data).toEqual(recovered.data);

    const replacementLeave = await request(teacherCookies,staffPath("leave-requests"),{
      policy_id:policyId,starts_on:"2030-11-25",ends_on:"2030-11-25",portion:"full_day",reason:"Third automatic cover fixture",
      handover_note:"Prepared notes.",command_id:randomUUID(),
    });
    expect(replacementLeave.status,JSON.stringify(replacementLeave.data)).toBe(201);
    expect((await request(adminCookies,staffPath(`leave-requests/${replacementLeave.data.id}/decision`),{
      decision:"approved",note:"Reviewed the third cover requirement.",expected_revision:replacementLeave.data.revision,command_id:randomUUID(),
    })).status).toBe(201);
    const originalOffer = (await pool.query(`SELECT route.* FROM staff_coverage_tasks task JOIN staff_coverage_offer_routes route
      ON route.school_id=task.school_id AND route.coverage_task_id=task.id WHERE task.leave_request_id=$1`,[replacementLeave.data.id])).rows[0];
    expect(originalOffer).toMatchObject({status:"offered"});
    const alternate = originalOffer.selected_user_id===eligible.user_id ? busy : eligible;
    const alternateCookies = alternate.id===eligible.id ? eligibleCookies : replacementCookies;
    const assigned = await request(adminCookies,staffPath(`coverage-tasks/${originalOffer.coverage_task_id}/assign`),{
      replacement_staff_profile_id:alternate.id,note:"Reviewed alternative colleague",expected_revision:originalOffer.offered_task_revision,
    });
    expect(assigned.status,JSON.stringify(assigned.data)).toBe(201);
    const cancelled = (await pool.query(`SELECT route.status,message.state FROM staff_coverage_offer_routes route
      JOIN campus_model_operational_messages message ON message.id=route.message_id WHERE route.id=$1`,[originalOffer.id])).rows[0];
    expect(cancelled).toEqual({status:"cancelled",state:"cancelled"});
    const alternateResponse = await request(alternateCookies,staffPath(`coverage-tasks/${originalOffer.coverage_task_id}/response`),{
      decision:"accepted",note:"Reviewed new offer.",expected_revision:assigned.data.revision,command_id:randomUUID(),
    });
    expect(alternateResponse.status,JSON.stringify(alternateResponse.data)).toBe(201);

    // Restore the usual reviewed rule after the bounded short-window expiry fixture.
    const refreshedPolicy = await request(adminCookies,policyPath);
    const reapproval = await request(adminCookies,policyPath,{...approvalInput,expected_revision:1,
      expected_open_offer_token:refreshedPolicy.data.open_offers.token,idempotency_key:randomUUID(),approval_note:"Confirm ordinary cover timing again."});
    expect(reapproval.status,JSON.stringify(reapproval.data)).toBe(200);
    const pendingLeave = await request(teacherCookies,staffPath("leave-requests"),{
      policy_id:policyId,starts_on:"2030-12-02",ends_on:"2030-12-02",portion:"full_day",reason:"Fourth automatic cover fixture",handover_note:"Prepared notes.",command_id:randomUUID(),
    });
    expect(pendingLeave.status,JSON.stringify(pendingLeave.data)).toBe(201);
    expect((await request(adminCookies,staffPath(`leave-requests/${pendingLeave.data.id}/decision`),{
      decision:"approved",note:"Reviewed the fourth cover requirement.",expected_revision:pendingLeave.data.revision,command_id:randomUUID(),
    })).status).toBe(201);
    const pending = (await pool.query(`SELECT route.* FROM staff_coverage_tasks task JOIN staff_coverage_offer_routes route
      ON route.school_id=task.school_id AND route.coverage_task_id=task.id WHERE task.leave_request_id=$1`,[pendingLeave.data.id])).rows[0];
    expect(pending).toMatchObject({status:"offered"});
    const disableInput = {...approvalInput,enabled:false,recipients:[],expected_revision:2,expected_open_offer_token:refreshedPolicy.data.open_offers.token,
      idempotency_key:randomUUID(),approval_note:"Return outstanding automatic cover to manual review."};
    expect((await request(adminCookies,policyPath,disableInput)).status).toBe(412);
    const beforeDisable = await request(adminCookies,policyPath);
    expect(beforeDisable.data.open_offers.count).toBe(1);
    const exactDisable = {...disableInput,expected_open_offer_token:beforeDisable.data.open_offers.token};
    const failureFunction = `test_cover_policy_${randomUUID().replaceAll("-", "")}`;
    await pool.query(`CREATE FUNCTION ${failureFunction}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.school_id='${schoolId}'::uuid AND NEW.event_type='staff.coverage.offer_policy.activated' THEN RAISE EXCEPTION 'isolated activation failure'; END IF;
      RETURN NEW; END $$`);
    await pool.query(`CREATE TRIGGER ${failureFunction} BEFORE INSERT ON event_outbox FOR EACH ROW EXECUTE FUNCTION ${failureFunction}()`);
    try {
      expect((await request(adminCookies,policyPath,exactDisable)).status).toBe(500);
      const unchanged = await request(adminCookies,policyPath);
      expect(unchanged.data.policy.revision).toBe(2);
      expect(unchanged.data.open_offers).toEqual(beforeDisable.data.open_offers);
      expect((await pool.query(`SELECT status FROM staff_coverage_offer_routes WHERE id=$1`,[pending.id])).rows[0].status).toBe("offered");
    } finally {
      await pool.query(`DROP TRIGGER ${failureFunction} ON event_outbox`);
      await pool.query(`DROP FUNCTION ${failureFunction}()`);
    }
    const disabled = await request(adminCookies,policyPath,exactDisable);
    expect(disabled.status,JSON.stringify(disabled.data)).toBe(200);
    expect(disabled.data).toMatchObject({reopened_count:1,policy:{revision:3,enabled:false,recipients:[]}});
    expect((await request(adminCookies,policyPath,exactDisable)).data).toEqual(disabled.data);
    const afterDisable = await request(adminCookies,policyPath);
    expect(afterDisable.data.policy).toEqual(disabled.data.policy);
    expect(afterDisable.data.open_offers.count).toBe(0);
    const revoked = (await pool.query(`SELECT route.status,message.state,task.status AS task_status,
      (SELECT count(*)::int FROM staff_timetable_substitutions WHERE coverage_task_id=task.id) AS substitutions
      FROM staff_coverage_offer_routes route JOIN campus_model_operational_messages message ON message.id=route.message_id
      JOIN staff_coverage_tasks task ON task.id=route.coverage_task_id WHERE route.id=$1`,[pending.id])).rows[0];
    expect(revoked).toEqual({status:"cancelled",state:"cancelled",task_status:"open",substitutions:0});
    const previousCookies = pending.selected_user_id===eligible.user_id ? eligibleCookies : replacementCookies;
    expect((await request(previousCookies,staffPath(`coverage-tasks/${pending.coverage_task_id}/response`),{
      decision:"accepted",note:"Old offer response",expected_revision:pending.offered_task_revision,command_id:randomUUID(),
    })).status).toBe(409);
    const disabledLeave = await request(teacherCookies,staffPath("leave-requests"),{
      policy_id:policyId,starts_on:"2030-12-09",ends_on:"2030-12-09",portion:"full_day",reason:"Manual cover after disable",handover_note:"Prepared notes.",command_id:randomUUID(),
    });
    expect(disabledLeave.status,JSON.stringify(disabledLeave.data)).toBe(201);
    expect((await request(adminCookies,staffPath(`leave-requests/${disabledLeave.data.id}/decision`),{
      decision:"approved",note:"Review manual cover requirement.",expected_revision:disabledLeave.data.revision,command_id:randomUUID(),
    })).status).toBe(201);
    const manual = (await pool.query(`SELECT task.id,task.revision,task.status,route.status AS route_status FROM staff_coverage_tasks task
      JOIN staff_coverage_offer_routes route ON route.school_id=task.school_id AND route.coverage_task_id=task.id WHERE task.leave_request_id=$1`,[disabledLeave.data.id])).rows[0];
    expect(manual).toMatchObject({status:"open",route_status:"configuration_missing"});
    expect((await request(adminCookies,staffPath(`coverage-tasks/${manual.id}/assign`),{
      replacement_staff_profile_id:eligible.id,note:"Authorized manual cover",expected_revision:manual.revision,
    })).status).toBe(201);
    expect((await pool.query(`SELECT count(*)::int AS count FROM campus_model_agent_authorities authority JOIN campus_model_coordination_configurations config
      ON config.id::text=authority.grant_reference_id WHERE config.school_id=$1 AND config.configuration_key='cover_offer_policy' AND authority.revoked_at IS NULL`,[schoolId])).rows[0].count).toBe(0);
  }, 45_000);

  it("publishes onboarding and balance changes only to affected staff projections", async () => {
    const workspace = await request(adminCookies, staffPath("workspace"));
    const profile = workspace.data.profiles.find((item: { id: string }) => item.id === profileId);
    const onboardingItem = workspace.data.onboarding_items.find((item: { staff_profile_id: string }) => item.staff_profile_id === profileId);
    const onboarding = await request(adminCookies, staffPath(`profiles/${profileId}/onboarding`), {
      item_id: onboardingItem.id,
      completed: true,
      note: "Checked in the test workflow.",
      expected_revision: profile.revision,
    }, "PATCH");
    expect(onboarding.status).toBe(200);
    const onboardingEvent = (await pool.query(
      "SELECT event_type,payload,notification_payload FROM event_outbox WHERE aggregate_id=$1 AND idempotency_key LIKE 'staff.onboarding_updated:%' ORDER BY created_at DESC LIMIT 1",
      [profileId],
    )).rows[0];
    expect(onboardingEvent).toMatchObject({
      event_type: "staff.access.updated",
      notification_payload: null,
      payload: { action: "onboarding_updated", refresh: expect.arrayContaining(["staff.access", "staff-operations", "teacher.home", "principal.home"]) },
    });

    const adjustment = await request(adminCookies, staffPath("balance-adjustments"), {
      staff_profile_id: profileId,
      policy_id: policyId,
      days: 1,
      reason: "Opening balance correction for test evidence.",
    });
    expect(adjustment.status).toBe(201);
    const balanceEvent = (await pool.query("SELECT event_type,payload,notification_payload,audience_user_ids FROM event_outbox WHERE aggregate_id=$1", [adjustment.data.id])).rows[0];
    expect(balanceEvent).toMatchObject({
      event_type: "administration.updated",
      notification_payload: null,
      payload: { action: "leave_balance_adjusted", staff_profile_id: profileId, policy_id: policyId, refresh: ["staff-operations"] },
    });
    expect(balanceEvent.audience_user_ids).toEqual(expect.arrayContaining([adminId, otherAdminId, teacherId]));
    await pool.query("UPDATE staff_profiles SET status='active' WHERE id=$1", [profileId]);
  });
});
