import { institutionOperationalCategories } from "../requests/requests-ownership.js";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";
import type { WorkspaceCommunityProjectionInput } from "../campus-model-core/workspace-community-projection.js";
import { operationalDiscovery } from "../campus-model-core/workspace-operational-discovery.js";
import { executionRealtimeBinding, executionRealtimeCursor } from "../school/execution-realtime.js";
import { liveSessionExecutionEnvironment } from "../auth/session-execution-environment.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import type { WorkspaceReadAuthority } from "../campus-model-core/workspace-read-authority.js";
import { currentAccountEndpointsForAccounts } from "../campus-model-core/human-agent-account-projections.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import { sameTeachingCalendar } from "../common/academic-teaching-periods.js";
import { attendanceTaskPlaces } from "../attendance/attendance-work-place.js";
import { ForbiddenException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import type { ExecutionEnvironment } from "../campus-model-core/execution-environment.contracts.js";
import type { CampusOperatingDayOccurrence, TemporalContextPort } from "../campus-model-core/temporal-context.port.js";
import {
  RESPONSIBILITY_PROJECTION_PORT, type EffectiveResponsibilityRecord, type OwnedOperationalMessageRecord,
  type ResponsibilityProjectionPort,
} from "../campus-model-core/responsibility-projection.port.js";
import { workspaceReadSchoolAccess } from "../campus-model-core/workspace-read-authority.js";
import { workspaceMembershipAccess, workspaceMembershipSources, type WorkspaceMembershipAccess } from "../roles/authorization.js";
import { resolveActivityCampuses } from "../schedule-planning/activity-campus.js";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../common/request.js";
import type { Database } from "../database/types.js";
import type {
  LegacyAcademicOccurrence,
  OwnedMessageProjection,
  RelationshipAreaProjection,
  ResponsibilityAssignmentProjection,
  WorkspaceRepositorySnapshot,
  WorkspaceScopeKind,
} from "./workspace.contracts.js";

function iso(value: Date | string): string {
  return new Date(value).toISOString();
}

function scopeKind(kind: string): WorkspaceScopeKind {
  switch (kind) {
    case "institution": case "campus": case "department": case "class": case "offering": case "person": case "event": case "assessment":
    case "trip": case "space": case "resource": return kind;
    default: return "other";
  }
}

function assignment(row: EffectiveResponsibilityRecord): ResponsibilityAssignmentProjection {
  return {
    id: row.id,
    owner_agent_id: row.owner_agent_id,
    capability_key: row.capability_key,
    action_key: row.action_key,
    scope: { kind: scopeKind(row.scope_kind), id: row.scope_domain_id, label: row.scope_label },
    effective_from: iso(row.effective_from),
    effective_until: row.effective_until ? iso(row.effective_until) : null,
    effective_schedule: row.effective_schedule,
    authority_source_kind: row.authority_source_kind,
    authority_source_ref: row.authority_source_ref,
    fallback_agent_id: row.fallback_agent_id,
    source_domain: row.source_domain,
    source_record_id: row.source_record_id,
    source_revision: row.source_revision,
    revision: row.revision,
    projection_source: "canonical",
  };
}

@Injectable()
export class WorkspaceRepository {
  constructor(
    private readonly db: DatabaseService,
    @Inject(RESPONSIBILITY_PROJECTION_PORT) private readonly projection: ResponsibilityProjectionPort,
    @Optional() @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities?: HumanAgentIdentityPort,
  ) {}

  operationalDiscovery(user: AuthUser, snapshot: WorkspaceRepositorySnapshot, at: Date, community:WorkspaceCommunityProjectionInput|null=null, campusId?:string) {
    if (!snapshot.read_authority) return null;
    const staff = snapshot.access_scope!=="assigned_work" && snapshot.membership_roles.some(role=>role==="admin"||role==="staff");
    const oversight=staff && snapshot.membership_roles.includes("admin")
      ? institutionOperationalCategories({school_id:snapshot.institution.id,assignments:snapshot.assignments}) : null;
    const attendance = staff ? {date:institutionLocalDate(snapshot.institution.timezone,at),teacher:true,principal:oversight?.has("attendance")??false,...(snapshot.attendance_academic_mode?{mode:snapshot.attendance_academic_mode}:{})} : null;
    const events=staff?{teacher:true,principal:oversight?.has("events")??false}:null;
    return operationalDiscovery(this.db,user,snapshot.read_authority,at,community,campusId,attendance,events);
  }

  attendanceTaskPlaces(schoolId: string, messages: readonly { id: string; payload: unknown }[]) {
    return attendanceTaskPlaces(this.db, schoolId, messages);
  }

  async campusSchedule<T>(schoolId: string, campusId: string, rows: readonly T[],
    identity: (row: T) => Parameters<typeof resolveActivityCampuses>[2][number] & { retained_campus_id?: string | null }) {
    const sources = rows.map(identity);
    const campuses = await resolveActivityCampuses(this.db, schoolId,
      sources.filter(source => source.retained_campus_id === undefined));
    return rows.filter((_row, index) => {
      const source = sources[index]!;
      const located = source.retained_campus_id === undefined ? campuses.get(source.id) : source.retained_campus_id;
      return !located || located === campusId;
    });
  }

  async campusTimeZone(schoolId: string, campusId: string) {
    const campus = await this.db.selectFrom("institution_campuses").select("timezone")
      .where("school_id", "=", schoolId).where("id", "=", campusId).where("status", "=", "active").executeTakeFirst();
    return campus?.timezone;
  }

  async operatingDayWindow(date: string, timeZone: string, institutionZone: string) {
    return (await sql<{ starts_at: Date; ends_at: Date; legacy_dates: string[] }>`
      SELECT bounds.*,
        ARRAY(SELECT day::date::text FROM generate_series(
          (bounds.starts_at AT TIME ZONE ${institutionZone})::date::timestamp,
          ((bounds.ends_at - interval '1 microsecond') AT TIME ZONE ${institutionZone})::date::timestamp,
          interval '1 day') day) AS legacy_dates
      FROM (SELECT (${date}::date::timestamp AT TIME ZONE ${timeZone}) AS starts_at,
         ((${date}::date + 1)::timestamp AT TIME ZONE ${timeZone}) AS ends_at) bounds
    `.execute(this.db)).rows[0]!;
  }

  async legacyAcademicDay(snapshot: WorkspaceRepositorySnapshot, userId: string, date: string, at: Date, endsBefore?: Date) {
    return this.legacyAcademicDates(snapshot, userId, [date], at, endsBefore);
  }

  private async legacyAcademicDates(snapshot: WorkspaceRepositorySnapshot, userId: string, dates: readonly string[], at: Date, endsBefore?: Date) {
    const schoolId = snapshot.institution.id;
    const classes = [...new Set(snapshot.relationships.flatMap(item => item.class_section_id ? [item.class_section_id] : []))];
    // A founding director may also teach. An exact published teacher assignment,
    // canonical active actor and current teaching access determine the schedule,
    // not whether the account also happens to hold a separate staff membership.
    const canTeach = snapshot.acting_agent_id && snapshot.membership_roles.some(role => role === "staff" || role === "admin");
    const teacherAccess = canTeach ? await workspaceReadSchoolAccess(this.db, userId, schoolId, "timetable.view") : null;
    const teacherId = teacherAccess?.sources.length ? userId : null;
    if (!teacherId && !classes.length || !dates.length) return [];
    return (await sql<LegacyAcademicOccurrence>`
      SELECT period.id,concat('legacy:',period.id,':',source.date) AS occurrence_id,source.date::text AS occurrence_date,
        period.period_number,period.class_section_id AS class_domain_id,
        academic_class_label(section.cohort_kind,section.grade,section.section) AS class_label,
        subject.name AS subject_label,period.space_id AS space_domain_id,
        COALESCE(space.name,NULLIF(trim(period.room),'')) AS space_label,
        NULL::uuid AS responsible_agent_id,
        CASE WHEN teacher.id IS NOT NULL THEN concat_ws(' ',teacher.first_name,NULLIF(teacher.last_name,'')) END AS responsible_agent_label,
        period.title,period.slot_type,timing.starts_at,timing.ends_at,${snapshot.institution.timezone} AS time_zone,'timetable' AS source_domain,period.source_revision,
        period.id AS legacy_period_id,COALESCE(period.teacher_user_id=${teacherId}::uuid,false) AS viewer_teaches
      FROM unnest(${sql.val([...dates])}::date[]) AS source(date)
      CROSS JOIN LATERAL effective_school_schedule_v4(${schoolId}::uuid,source.date) period
      JOIN class_sections section ON section.id=period.class_section_id AND section.school_id=${schoolId}::uuid
      LEFT JOIN subjects subject ON subject.id=period.subject_id AND subject.school_id=section.school_id
      LEFT JOIN campus_spaces space ON space.id=period.space_id AND space.school_id=section.school_id
      LEFT JOIN users teacher ON teacher.id=period.teacher_user_id
      CROSS JOIN LATERAL (SELECT
        ((source.date+period.starts_at) AT TIME ZONE ${snapshot.institution.timezone}) AS starts_at,
        ((source.date+period.ends_at) AT TIME ZONE ${snapshot.institution.timezone}) AS ends_at
      ) timing
      WHERE period.source_kind='legacy_timetable' AND NOT period.cancelled AND period.slot_type<>'break'
        AND timing.ends_at>${at}::timestamptz
        ${endsBefore ? sql`AND timing.starts_at<${endsBefore}::timestamptz` : sql``}
        AND (period.teacher_user_id=${teacherId}::uuid OR period.class_section_id=ANY(${classes}::uuid[]))
      ORDER BY timing.starts_at,period.period_number,period.id
    `.execute(this.db)).rows;
  }

  /** The selected campus day and following seven civil days. Keep the Core's
   * single-day clock contract, but scope every read before its result bound and
   * batch compatibility periods (including institution/campus date overlaps). */
  async academicTimeline(snapshot: WorkspaceRepositorySnapshot, userId: string, localDate: string,
    operatingTimeZone: string, at: Date, temporal?: TemporalContextPort,
    read: <T>(operation: () => Promise<T>) => Promise<T> = operation => operation()) {
    const empty = { retainedDay: [] as CampusOperatingDayOccurrence[], legacyDay: [] as LegacyAcademicOccurrence[], limitations: [] as string[] };
    const schoolId = snapshot.institution.id;
    const classes = [...new Set(snapshot.relationships.flatMap(item => item.class_section_id ? [item.class_section_id] : []))];
    if (!snapshot.acting_agent_id && !classes.length) return empty;
    const windows = await read(async () => (await sql<{ date: string; starts_at: Date; ends_at: Date; legacy_dates: string[] }>`
      SELECT day::date::text AS date,bounds.*,
        ARRAY(SELECT source_day::date::text FROM generate_series(
          (bounds.starts_at AT TIME ZONE ${snapshot.institution.timezone})::date::timestamp,
          ((bounds.ends_at - interval '1 microsecond') AT TIME ZONE ${snapshot.institution.timezone})::date::timestamp,
          interval '1 day') source_day) AS legacy_dates
      FROM generate_series(${localDate}::date,${localDate}::date+7,interval '1 day') day
      CROSS JOIN LATERAL (SELECT day::date::timestamp AT TIME ZONE ${operatingTimeZone} AS starts_at,
         (day::date+1)::timestamp AT TIME ZONE ${operatingTimeZone} AS ends_at) bounds
      ORDER BY day
    `.execute(this.db)).rows);
    if (!windows.length) return empty;
    const legacyDates = [...new Set(windows.flatMap(window => window.legacy_dates))];
    const legacyDay = await read(() => this.legacyAcademicDates(snapshot, userId, legacyDates, at, windows.at(-1)!.ends_at));
    const retained = new Map<string, CampusOperatingDayOccurrence>();
    let bounded = false;
    if (temporal) {
      // Core explicitly limits one day to 500 rows. Batch even a large exact
      // family scope in groups of five classes, and disclose any retained bound.
      const classGroups: string[][] = [];
      for (let index = 0; index < classes.length; index += 5) classGroups.push(classes.slice(index, index + 5));
      const queries = windows.flatMap(window => {
        const query = { school_id: schoolId, date: window.date, recorded_as_of: at.toISOString(),
          overlap: { starts_at: window.starts_at.toISOString(), ends_at: window.ends_at.toISOString() } };
        const scopes = [...(snapshot.acting_agent_id ? [{ responsible_agent_id: snapshot.acting_agent_id }] : []),
          ...classGroups.map(class_section_ids => ({ class_section_ids }))];
        return scopes.map(scope => ({ ...query, ...scope }));
      });
      for (let index = 0; index < queries.length; index += 32) {
        const groups = await read(() => temporal.listOperatingDays(queries.slice(index, index + 32)));
        for (const rows of groups) {
          if (rows.length >= 500) bounded = true;
          for (const row of rows) if (new Date(row.ends_at).getTime() > at.getTime()) retained.set(`${row.occurrence_date}:${row.occurrence_id}`, row);
        }
      }

    }
    return { retainedDay: [...retained.values()], legacyDay,
      limitations: bounded ? ["The academic schedule reached its source limit. Open Timetable for the complete schedule."] : [] };
  }

  async load(input: {
    user_id: string;
    school_id: string;
    at: Date;
    execution_environment: ExecutionEnvironment | null;
  }): Promise<WorkspaceRepositorySnapshot> {
    // PostgreSQL can abort a snapshot while a concurrent account transition
    // holds the identity rows. The failed transaction is rolled back in full;
    // start a fresh snapshot with all identity and membership checks intact.
    for (let attempt = 0; ; attempt++) {
      try { return await this.loadSnapshot(input); }
      catch (cause) {
        const code = (cause as { code?: string } | null)?.code;
        if (code !== "40P01" && code !== "40001") throw cause;
        if (attempt >= 2) throw new ServiceUnavailableException("Campus information is temporarily busy. Please try again.");
      }
    }
  }

  private loadSnapshot(input: Parameters<WorkspaceRepository["load"]>[0]): Promise<WorkspaceRepositorySnapshot> {
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async (transaction) => {
      const row = (await sql<{
        id: string; name: string; code: string; timezone: string; delivery_sequence: string;
        attendance_academic_mode: NonNullable<WorkspaceRepositorySnapshot["attendance_academic_mode"]>;
        access: WorkspaceMembershipAccess; campuses: Array<{id:string;name:string}>;
      }>`SELECT school.id::text,school.name,school.code,school.timezone,
        COALESCE((SELECT attendance_academic_mode FROM institution_operating_rules WHERE school_id=school.id),'scheduled_session') AS attendance_academic_mode,
        (SELECT last_sequence::text FROM event_delivery_cursor WHERE singleton) AS delivery_sequence,
        (SELECT to_jsonb(access) FROM (${workspaceMembershipAccess(input.user_id,input.school_id,input.at)}) access) AS access,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id',campus.id,'name',campus.name) ORDER BY campus.is_primary DESC,campus.name,campus.id)
          FROM institution_campuses campus WHERE campus.school_id=school.id AND campus.status='active'
            AND EXISTS(SELECT 1 FROM school_memberships member WHERE member.school_id=school.id
              AND member.user_id=${input.user_id}::uuid AND member.is_active AND member.access_scope<>'assigned_work')),'[]'::jsonb) AS campuses
        FROM schools school WHERE school.id=${input.school_id}::uuid`.execute(transaction)).rows[0];
      const institution = row && { id: row.id, name: row.name, code: row.code, timezone: row.timezone };
      if (!institution) throw new NotFoundException("The selected institution is unavailable.");
      const memberships = row.access.memberships;
      if (!memberships.length) throw new ForbiddenException("You no longer have an active relationship with this institution.");
      const limited = memberships.every(item => item.access_scope === 'assigned_work');
      const campuses = limited ? [] : row.campuses;
      const model = await this.projection.loadEffectiveAgentWork(transaction, input);
      const readAuthority = this.identities && model.acting_identity && input.execution_environment?.kind === "live" && row.access.role
        ? Object.freeze({
            actor: Object.freeze({ ...model.acting_identity, effective_from: iso(model.acting_identity.effective_from),
              effective_until: model.acting_identity.effective_until ? iso(model.acting_identity.effective_until) : null }), namespace: model.environment_namespace_id,
            at: input.at.toISOString(), role: row.access.role, membershipKeys: Object.freeze(memberships.map(item => `${item.role}:${item.access_scope}`).sort()),
            sources: Object.freeze(workspaceMembershipSources(input.school_id,row.access).map(source => Object.freeze({ ...source }))),
          })
        : undefined;
      const messages = limited ? [] : await this.messages(transaction, input, model.messages);
      const relationships = limited ? [] : await this.relationships(transaction, input);

      // The watermark belongs to the initial repeatable-read snapshot. Every
      // later owner read starts after this committed lower bound. A client can
      // replay any changes published after it, including during composition.
      const sequence = Number(row.delivery_sequence);
      const readCursor = input.execution_environment && Number.isSafeInteger(sequence) && sequence >= 0
        ? executionRealtimeCursor(executionRealtimeBinding(input.execution_environment), sequence) : undefined;
      return {
        institution,
        attendance_academic_mode:row.attendance_academic_mode,
        ...(readCursor ? { read_cursor: readCursor } : {}),
        campuses,
        membership_roles: memberships.map((item) => item.role),
        access_scope: limited ? 'assigned_work' : 'campus',
        is_campus_admin: memberships.some(item => item.role === 'admin' && item.access_scope === 'campus'),
        realm_id: model.realm_id,
        environment_namespace_id: model.environment_namespace_id,
        acting_agent_id: model.acting_agent_id,
        ...(readAuthority ? { read_authority: readAuthority } : {}),
        owner_agent_ids: model.owner_agent_ids,
        assignments: limited ? [] : model.assignments.map(assignment),
        messages,
        relationships,
      };
    });
  }


  /** Before a composed live read is released, fence changes to the common
   * actor and authority facts. This is independent of each domain's own
   * exact-resource query. No projection privilege survives the request. */
  async assertReadAuthority(authority: WorkspaceReadAuthority) {
    const selected = executionEnvironmentStorage.getStore();
    if (!this.identities || selected?.kind !== "live" || selected.namespace_id !== authority.namespace)
      throw new ForbiddenException("The selected campus access could not be confirmed.");
    const school = authority.actor.school_id, user = authority.actor.user_id;
    const current = liveSessionExecutionEnvironment(school).environment;
    if (current?.kind !== "live") throw new ForbiddenException("The selected campus access could not be confirmed.");
    const at = current.clock.now();
    // One statement gives both authoritative relations the same PostgreSQL
    // MVCC snapshot. The Core endpoint selector has the same preferred current
    // account ordering as the command resolver without taking command locks.
    const fenced = await executionEnvironmentStorage.run(current, async () => (await sql<{
      namespace: string | null;
      identity: { agent_id: string; person_id: string; endpoint_id: string } | null;
      access: WorkspaceMembershipAccess;
    }>`SELECT current_setting('thatcampus.namespace_id',true) AS namespace,
      (SELECT to_jsonb(identity) FROM (${currentAccountEndpointsForAccounts(sql`${school}`,sql`${[user]}::uuid[]`,at)}) identity) AS identity,
      (SELECT to_jsonb(access) FROM (${workspaceMembershipAccess(user,school,at)}) access) AS access`.execute(this.db)).rows[0]!);
    const { identity, access } = fenced;
    if ((fenced.namespace && fenced.namespace !== authority.namespace) || !identity
      || identity.agent_id !== authority.actor.agent_id || identity.person_id !== authority.actor.person_id
      || identity.endpoint_id !== authority.actor.endpoint_id || access.role !== authority.role
      || JSON.stringify(workspaceMembershipSources(school,access)) !== JSON.stringify(authority.sources)
      || JSON.stringify(access.memberships.map(item => `${item.role}:${item.access_scope}`).sort()) !== JSON.stringify(authority.membershipKeys))
      throw new ForbiddenException("Your campus access changed while loading. Open the workspace again.");
  }

  private async messages(
    transaction: Transaction<Database>,
    input: { school_id: string },
    rows: readonly OwnedOperationalMessageRecord[],
  ): Promise<OwnedMessageProjection[]> {
    const payloadOf = (row: OwnedOperationalMessageRecord): Record<string, unknown> =>
      row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
        ? row.payload as Record<string, unknown> : {};
    const changeIds = [...new Set(rows.map((row) => payloadOf(row).duty_change_id)
      .filter((value): value is string => typeof value === "string"))];
    const changes = changeIds.length ? (await sql<{ id: string; requester_trip_id: string }>`SELECT id::text,requester_trip_id::text
      FROM transport_duty_swap_requests WHERE school_id=${input.school_id}::uuid
        AND id::text=ANY(${sql.val(changeIds)}::text[])`.execute(transaction)).rows : [];
    const trips = new Map(changes.map((change) => [change.id, change.requester_trip_id]));
    return rows.map((row) => ({
      ...row,
      payload: { ...payloadOf(row), ...(trips.has(String(payloadOf(row).duty_change_id))
        ? { requester_trip_id: trips.get(String(payloadOf(row).duty_change_id)) } : {}) },
      response_due_at: row.response_due_at ? iso(row.response_due_at) : null,
      expires_at: row.expires_at ? iso(row.expires_at) : null,
      queued_at: iso(row.queued_at),
      updated_at: iso(row.updated_at),
    }));
  }

  private async relationships(
    transaction: Transaction<Database>,
    input: { user_id: string; school_id: string; at: Date },
  ): Promise<RelationshipAreaProjection[]> {
    const rows = (await sql<{
      relationship: "self" | "dependent"; student_id: string; student_label: string;
      class_section_id: string | null; class_label: string | null; enrollment_revision: number | null;
    }>`WITH account_students AS (
        SELECT 'self'::text AS relationship,student.id,person.first_name,person.last_name
        FROM students student
        JOIN school_memberships membership ON membership.school_id=student.school_id
          AND membership.user_id=student.user_id AND membership.role='student' AND membership.is_active
        JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
        WHERE student.school_id=${input.school_id}::uuid AND student.user_id=${input.user_id}::uuid
        UNION
        SELECT 'dependent'::text,student.id,person.first_name,person.last_name
        FROM parents guardian
        JOIN guardian_school_profiles profile ON profile.guardian_id=guardian.id AND profile.school_id=${input.school_id}::uuid
        JOIN school_memberships membership ON membership.school_id=profile.school_id
          AND membership.user_id=guardian.user_id AND membership.role='guardian' AND membership.is_active
        JOIN guardian_relationships relationship ON relationship.guardian_id=guardian.id
        JOIN students student ON student.id=relationship.student_id AND student.school_id=profile.school_id
        JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
        WHERE guardian.user_id=${input.user_id}::uuid
      ), current_enrollment AS (
        SELECT DISTINCT ON(enrollment.student_id) enrollment.student_id,enrollment.class_section_id,
          enrollment.revision,academic_class_label(section.cohort_kind,section.grade,section.section) AS class_label
        FROM enrollments enrollment
        JOIN academic_terms term ON term.id=enrollment.term_id
        JOIN class_sections section ON section.id=enrollment.class_section_id
          AND section.school_id=${input.school_id}::uuid AND ${sameTeachingCalendar('section','term')}
        JOIN schools school ON school.id=section.school_id
        LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`section.id`,{instant:sql`${input.at}`})}) home ON true
        CROSS JOIN LATERAL (SELECT (${input.at}::timestamptz AT TIME ZONE COALESCE(home.timezone,school.timezone))::date AS today) clock
        WHERE enrollment.is_active AND clock.today BETWEEN GREATEST(enrollment.enrolled_on,term.starts_on) AND term.ends_on
          AND (enrollment.inactive_from IS NULL OR enrollment.inactive_from>clock.today)
        ORDER BY enrollment.student_id,enrollment.enrolled_on DESC,enrollment.id DESC
      )
      SELECT account.relationship,account.id::text AS student_id,
        btrim(account.first_name||' '||account.last_name) AS student_label,
        enrollment.class_section_id::text,enrollment.class_label,enrollment.revision AS enrollment_revision
      FROM account_students account
      LEFT JOIN current_enrollment enrollment ON enrollment.student_id=account.id
      ORDER BY account.relationship,student_label,account.id`.execute(transaction)).rows;
    return rows;
  }
}
