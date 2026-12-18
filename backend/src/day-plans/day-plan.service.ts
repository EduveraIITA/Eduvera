import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql, type Transaction } from "kysely";
import type { AuthenticatedRequest, AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import { TEMPORAL_CONTEXT_PORT, type TemporalContextPort } from "../campus-model-core/temporal-context.port.js";
import type { PublishedSchedulePeriodClock } from "../campus-model-core/contracts.js";
import {
  STAFF_COVERAGE_RECONCILIATION_PORT,
  type StaffCoverageReconciliationPort,
} from "../staff-operations/staff-coverage-reconciliation.service.js";
import { SchoolEventService } from "../school/school-event.service.js";
import { SchoolService } from "../school/school.service.js";
import {
  actionSchema,
  date as dateSchema,
  responseSchema,
  saveSchema,
  startSchema,
  uuid,
  samePeriod,
  comparable,
  type Plan,
  type PlanDb,
  type PlanPeriod,
} from "./contracts.js";
import {
  activeTeachers,
  audit,
  authorize,
  dayContext,
  getPlan,
  insertPeriods,
  periods,
  validatePeriodSpaces,
  validateScheduledStaffPeople,
} from "./repository.js";
import {
  dailyPlanClocks,
  effectiveSchedule,
  lockSchedule,
  scheduleConflicts,
} from "./schedule.js";
import {
  planDetail,
  planOptions,
  teacherDay,
  teacherSummary,
  adminSummary,
} from "./day-plan.queries.js";
import { dayPlanTermIssues } from "./campus-term-impact.js";
import { ActivityPlanningService, ActivityPlanRuleConflict } from "../schedule-planning/activity-planning.service.js";
import { campusTeachingClosureIssue } from "./operating-clocks.js";
import { planEvent } from "./events.js";
import { assertSpacesNotResidential } from "../common/campus-space-use.js";

interface DayPlanPublicationRefusal {
  day_plan_refusal: {
    message: string;
    code: 'day_plan_publication_refused';
    fields: { school_id: string; actor_user_id: string; plan_id: string; command_id: string; expected_revision: number; operation: 'publish'; conflicts?: unknown };
  };
}
function isDayPlanPublicationRefusal(value: unknown): value is DayPlanPublicationRefusal {
  return Boolean(value && typeof value === 'object' && 'day_plan_refusal' in value);
}

interface DayPlanProjectionRow {
  id:string; period_number:number; starts_at:string; ends_at:string; title:string;
  slot_type:"class"|"break"|"activity"; room:string; cancelled:boolean;
  subject_id:string|null; subject_name:string|null; subject_code:string|null;
  teacher_user_id:string|null; teacher_person_id:string|null; space_id:string|null; space_name:string|null; space_revision:number|null;
  operating_clock: PublishedSchedulePeriodClock | null;
}
const baselineHash = (rows: PlanPeriod[]) =>
  createHash("sha256")
    .update(
      JSON.stringify(
        [...rows]
          .sort((a, b) => a.period_number - b.period_number)
          .map(comparable),
      ),
    )
    .digest("hex");

@Injectable()
export class DayPlanService {
  constructor(
    private readonly db: DatabaseService,
    private readonly events: SchoolEventService,
    private readonly school: SchoolService,
    @Inject(STAFF_COVERAGE_RECONCILIATION_PORT) private readonly coverage: StaffCoverageReconciliationPort,
    private readonly activities: ActivityPlanningService,
    @Optional() @Inject(TEMPORAL_CONTEXT_PORT) private readonly temporal?: TemporalContextPort,
  ) {}
  options(user: AuthUser, schoolId: string, date: string) {
    return planOptions(
      this.db,
      user,
      uuid.parse(schoolId),
      dateSchema.parse(date),
    );
  }
  detail(user: AuthUser, id: string, schoolId: string) {
    return this.db
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute((db) => planDetail(db, user, schoolId, id));
  }
  teacher(user: AuthUser, schoolId: string, date: string) {
    return teacherDay(
      this.db,
      user,
      uuid.parse(schoolId),
      dateSchema.parse(date),
    );
  }
  teacherSummary(user: AuthUser, schoolId: string, start: string, end: string, campusId?: string) {
    const startDate = dateSchema.parse(start);
    const endDate = dateSchema.parse(end);
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    const days = Math.round((endMs - startMs) / 86_400_000) + 1;
    if (days < 1)
      throw new BadRequestException("End date must follow start date.");
    if (days > 370)
      throw new BadRequestException(
        "Teacher summary ranges are limited to 370 days.",
      );
    return teacherSummary(
      this.db,
      user,
      uuid.parse(schoolId),
      startDate,
      endDate,
      campusId === undefined ? undefined : uuid.parse(campusId),
    );
  }
  adminSummary(
    user: AuthUser,
    schoolId: string,
    start: string,
    end: string,
    classSectionId?: string,
  ) {
    const startDate = dateSchema.parse(start);
    const endDate = dateSchema.parse(end);
    const startMs = Date.parse(`${startDate}T00:00:00Z`);
    const endMs = Date.parse(`${endDate}T00:00:00Z`);
    const days = Math.round((endMs - startMs) / 86_400_000) + 1;
    if (days < 1)
      throw new BadRequestException("End date must follow start date.");
    if (days > 370)
      throw new BadRequestException("Timetable summary ranges are limited to 370 days.");
    return adminSummary(
      this.db,
      user,
      uuid.parse(schoolId),
      startDate,
      endDate,
      classSectionId ? uuid.parse(classSectionId) : undefined,
    );
  }
  private async command<T>(
    req: AuthenticatedRequest,
    input: { school_id: string; idempotency_key: string },
    identity: {action:string;id?:string;expected_revision?:number;[key:string]:unknown},
    role: "staff" | "admin",
    run: (db: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    const hash = createHash("sha256")
      .update(JSON.stringify(identity))
      .digest("hex");
    try {
      const outcome = await this.db.transaction().execute(async (db) => {
        await sql`SET LOCAL lock_timeout='5s'`.execute(db);
        await sql`SET LOCAL statement_timeout='20s'`.execute(db);
        await lockSchedule(db, input.school_id);
        await authorize(db, req.authUser, input.school_id, role, true);
        const previous = (
          await sql<{
            request_hash: string;
            result: T | DayPlanPublicationRefusal;
          }>`SELECT request_hash,result FROM day_plan_commands WHERE school_id=${input.school_id}::uuid AND actor_id=${req.authUser.id}::uuid AND command_key=${input.idempotency_key}::uuid`.execute(
            db,
          )
        ).rows[0];
        if (previous) {
          if (previous.request_hash !== hash)
            throw new ConflictException(
              "This retry key belongs to a different action.",
            );
          return previous.result;
        }
        let result: T | DayPlanPublicationRefusal;
        const publication = identity.action === 'publish' && identity.id && identity.expected_revision !== undefined;
        if (publication) await sql`SAVEPOINT day_plan_publication_effects`.execute(db);
        try {
          result = await run(db);
        } catch (error) {
          if (!publication || !(error instanceof ActivityPlanRuleConflict)) throw error;
          await sql`ROLLBACK TO SAVEPOINT day_plan_publication_effects`.execute(db);
          const detail = error.getResponse();
          result = { day_plan_refusal: { message: error.message, code: 'day_plan_publication_refused', fields: {
            school_id: input.school_id, actor_user_id: req.authUser.id, plan_id: identity.id!,
            command_id: input.idempotency_key, expected_revision: identity.expected_revision!, operation: 'publish',
            ...(typeof detail === 'object' && 'conflicts' in detail ? {conflicts:detail.conflicts} : {}),
          } } };
        }
        if (publication) await sql`RELEASE SAVEPOINT day_plan_publication_effects`.execute(db);
        await sql`INSERT INTO day_plan_commands(school_id,actor_id,command_key,request_hash,result) VALUES(${input.school_id}::uuid,${req.authUser.id}::uuid,${input.idempotency_key}::uuid,${hash},${JSON.stringify(result)}::jsonb)`.execute(
          db,
        );
        return result;
      });
      if (isDayPlanPublicationRefusal(outcome)) throw new ConflictException(outcome.day_plan_refusal);
      return outcome;
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        ["23505", "40001", "40P01", "55P03", "57014"].includes(
          String(error.code),
        )
      )
        throw new ConflictException(
          "The schedule changed or is busy. Reload the latest plan and retry.",
        );
      throw error;
    }
  }
  private ensureRevision(plan: Plan, revision: number) {
    if (plan.revision !== revision)
      throw new ConflictException(
        "This plan changed. Reload the latest revision before continuing.",
      );
  }
  private async projectPublishedPlan(
    db: Transaction<Database>,
    req: AuthenticatedRequest,
    plan: Plan,
    version: number,
    revision: number,
  ) {
    if (!this.temporal) return;
    const clock = await dayContext(db, plan.school_id, plan.date, plan.class_section_id, plan.planning_campus_id);
    const context = (await sql<{
      class_label:string; published_at:Date|string;
    }>`SELECT academic_class_label(section.cohort_kind,section.grade,section.section) AS class_label,
        plan_version.published_at
      FROM day_plans plan
      JOIN schools school ON school.id=plan.school_id
      JOIN class_sections section ON section.id=plan.class_section_id
      JOIN day_plan_versions plan_version ON plan_version.plan_id=plan.id AND plan_version.version=${version}
      WHERE plan.id=${plan.id}::uuid`.execute(db)).rows[0];
    if (!context) throw new ConflictException("The published daily plan could not be projected.");
    const rows = (await sql<DayPlanProjectionRow>`SELECT period.id,period.period_number,period.starts_at::text,
        period.ends_at::text,period.title,period.slot_type,period.room,period.cancelled,period.operating_clock,
        period.subject_id,subject.name AS subject_name,subject.code AS subject_code,
        membership.user_id AS teacher_user_id,period.teacher_person_id,space.id AS space_id,space.name AS space_name,
        space.revision AS space_revision
      FROM day_plan_periods period
      LEFT JOIN subjects subject ON subject.id=period.subject_id
      LEFT JOIN school_memberships membership ON membership.id=period.teacher_membership_id
      LEFT JOIN campus_spaces space ON space.id=period.space_id
      WHERE period.plan_id=${plan.id}::uuid AND period.version=${version}
      ORDER BY period.period_number`.execute(db)).rows;
    await this.temporal.recordPublishedDayPlan(db, {
      school_id: plan.school_id,
      actor_user_id: req.authUser.id,
      plan_id: plan.id,
      plan_version: version,
      plan_revision: revision,
      date: String(plan.date),
      timezone: clock.timezone,
      published_at: new Date(context.published_at).toISOString(),
      class_section: {
        kind: "class", domain: "academic_structure", domain_id: plan.class_section_id,
        label: context.class_label, lifecycle_state: "active", source_revision: 1, metadata: {},
      },
      periods: rows.map((row) => ({
        period_id: row.id, period_number: row.period_number, starts_at: row.starts_at,
        ends_at: row.ends_at, title: row.title, slot_type: row.slot_type, cancelled: row.cancelled,
        teacher_user_id: row.teacher_user_id,
        ...(row.operating_clock ? { operating_clock: row.operating_clock } : {}),
        ...(row.teacher_person_id ? { teacher_person_id: row.teacher_person_id } : {}),
        subject: row.subject_id ? {
          kind: "subject", domain: "academic_structure", domain_id: row.subject_id,
          label: row.subject_name ?? row.subject_code ?? row.title,
          lifecycle_state: "active" as const, source_revision: 1, metadata: { code: row.subject_code },
        } : null,
        space: row.space_id ? {
          kind: "space", domain: "campus_topology", domain_id: row.space_id,
          label: row.space_name ?? row.room, lifecycle_state: "active" as const,
          source_revision: row.space_revision ?? 1, metadata: {},
        } : null,
        room_snapshot: row.room,
      })),
      correlation_id: req.requestId,
    });
  }
  private async editableDay(
    db: PlanDb,
    plan: Pick<Plan, "school_id" | "date" | "class_section_id" | "planning_campus_id">,
    choosingCampus = false,
  ) {
    const context = await dayContext(db, plan.school_id, plan.date, plan.class_section_id, plan.planning_campus_id);
    if (plan.planning_campus_id && context.planning_campus_status !== "active")
      throw new BadRequestException("Choose an active campus in this institution for the one-day plan.");
    if (choosingCampus && context.class_campus_id && context.class_campus_id !== plan.planning_campus_id)
      throw new BadRequestException("This class has a different campus on the selected date.");
    if (plan.date < context.today) {
      const now = executionNow();
      const pending = (await effectiveSchedule(db, plan.school_id, plan.date))
        .some(period => period.class_section_id === plan.class_section_id && !period.cancelled && period.effective_ends_at > now);
      if (!pending) throw new BadRequestException("Past day plans are read-only.");
    }
    return context;
  }
  private async guardStarted(db: PlanDb, plan: Plan, rows: PlanPeriod[]) {
    const context = await this.editableDay(db, plan);
    const now = executionNow();
    const current = (
      await effectiveSchedule(db, plan.school_id, plan.date)
    ).filter((p) => p.class_section_id === plan.class_section_id);
    const clocks = await dailyPlanClocks(db, plan.school_id, plan.date, plan.class_section_id, rows, current, plan.planning_campus_id);
    for (const old of current) {
      if (old.effective_starts_at > now) continue;
      const next = rows.find((p) => p.period_number === old.period_number);
      if (!next || !samePeriod(old, next))
        throw new BadRequestException(
          "A period that has already started cannot be rewritten. Change an upcoming period instead.",
        );
    }
    for (const next of rows)
      if (
        clocks.has(next.period_number) && Date.parse(clocks.get(next.period_number)!.starts_at) <= now.getTime() &&
        !current.some((old) => samePeriod(old, next))
      )
        throw new BadRequestException(
          "New or changed periods must start in the future.",
        );
    return { clocks, current, context };
  }
  async start(req: AuthenticatedRequest, body: unknown) {
    const input = startSchema.strict().parse(body);
    return this.command(
      req,
      input,
      { action: "start", ...input },
      "admin",
      async (db) => {
        const previous = (
          await sql<Plan>`SELECT * FROM day_plans WHERE school_id=${input.school_id}::uuid AND class_section_id=${input.class_section_id}::uuid AND date=${input.date}::date FOR UPDATE`.execute(db)
        ).rows[0];
        const campusLocked = Boolean(previous?.draft_version || previous?.published_version);
        const planningCampusId = input.planning_campus_id ?? previous?.planning_campus_id ?? null;
        if (campusLocked && planningCampusId !== previous?.planning_campus_id)
          throw new ConflictException("This one-day plan already has an operating context for this date.");
        await this.editableDay(db, {
          school_id: input.school_id,
          date: input.date,
          class_section_id: input.class_section_id,
          planning_campus_id: planningCampusId,
        }, !campusLocked && input.planning_campus_id !== undefined);
        if (previous?.draft_version)
          return { id: previous.id, revision: previous.revision };
        const candidates = previous ? [{ term_id: previous.term_id }] : (
          await sql<{ term_id: string }>`SELECT term_id FROM academic_class_teaching_period_candidates(
            ${input.school_id}::uuid,${input.class_section_id}::uuid,${input.date}::date) LIMIT 2`.execute(db)
        ).rows;
        if (candidates.length > 1)
          throw new ConflictException("More than one teaching period covers this date. Choose the class’s planning term in Academic structure.");
        const section = candidates[0];
        if (!section)
          throw new BadRequestException("Choose a class with a teaching period covering this date.");
        const baseline = (
          await effectiveSchedule(db, input.school_id, input.date)
        ).filter((p) => p.class_section_id === input.class_section_id);
        const plan =
          previous ??
          (
            await sql<Plan>`INSERT INTO day_plans(school_id,class_section_id,term_id,date,owner_id,planning_campus_id) VALUES(${input.school_id}::uuid,${input.class_section_id}::uuid,${section.term_id}::uuid,${input.date}::date,${req.authUser.id}::uuid,${planningCampusId}::uuid) RETURNING *`.execute(
              db,
            )
          ).rows[0]!;
        const version = (
          await sql<{
            n: number;
          }>`SELECT COALESCE(max(version),0)+1 AS n FROM day_plan_versions WHERE plan_id=${plan.id}::uuid`.execute(
            db,
          )
        ).rows[0]!.n;
        const old = plan.published_version
          ? (
              await sql<{
                notice: string;
              }>`SELECT notice FROM day_plan_versions WHERE plan_id=${plan.id}::uuid AND version=${plan.published_version}`.execute(
                db,
              )
            ).rows[0]
          : null;
        await sql`INSERT INTO day_plan_versions(school_id,plan_id,version,state,notice,created_by,baseline_hash) VALUES(${plan.school_id}::uuid,${plan.id}::uuid,${version},'draft',${old?.notice ?? ""},${req.authUser.id}::uuid,${baselineHash(baseline)})`.execute(
          db,
        );
        await insertPeriods(db, plan, version, baseline);
        const revision = previous ? plan.revision + 1 : plan.revision;
        await sql`UPDATE day_plans SET draft_version=${version},revision=${revision},planning_campus_id=${planningCampusId}::uuid,updated_at=now() WHERE id=${plan.id}::uuid`.execute(
          db,
        );
        await audit(db, req, plan, "draft_created", { version, ...(planningCampusId ? { planning_campus_id: planningCampusId } : {}) });
        await planEvent(db, this.events, plan, revision, "draft");
        return { id: plan.id, revision };
      },
    );
  }
  save(req: AuthenticatedRequest, id: string, body: unknown) {
    const input = saveSchema.parse(body);
    uuid.parse(id);
    return this.command(
      req,
      input,
      { action: "save", id, ...input },
      "admin",
      async (db) => {
        const plan = await getPlan(db, input.school_id, id, true);
        this.ensureRevision(plan, input.expected_revision);
        if (!plan.draft_version)
          throw new ConflictException(
            "Create a new draft before editing this plan.",
          );
        // Older clients omit the person field. Preserve an existing appointment on
        // the same period unless they choose an account or change the period type.
        const previous = new Map((await periods(db, id, plan.draft_version)).map(row => [row.period_number, row]));
        const rows = input.periods.map(row => ({
          ...row,
          teacher_person_id: row.teacher_person_id === undefined && !row.teacher_user_id && row.slot_type === "class"
            ? previous.get(row.period_number)?.teacher_person_id ?? null : row.teacher_person_id ?? null,
        }));
        await this.guardStarted(db, plan, rows);
        await sql`DELETE FROM day_plan_periods WHERE plan_id=${id}::uuid AND version=${plan.draft_version}`.execute(
          db,
        );
        await insertPeriods(db, plan, plan.draft_version, rows);
        await sql`UPDATE day_plan_versions SET notice=${input.notice},reason=${input.reason} WHERE plan_id=${id}::uuid AND version=${plan.draft_version}`.execute(
          db,
        );
        await sql`UPDATE day_plans SET revision=revision+1,updated_at=now() WHERE id=${id}::uuid`.execute(
          db,
        );
        await audit(db, req, plan, "draft_saved", {
          version: plan.draft_version,
          revision: plan.revision + 1,
        });
        await planEvent(db, this.events, plan, plan.revision + 1, "draft");
        return { id, revision: plan.revision + 1 };
      },
    );
  }
  publish(req: AuthenticatedRequest, id: string, body: unknown) {
    const input = actionSchema.parse(body);
    uuid.parse(id);
    return this.command(
      req,
      input,
      { action: "publish", id, ...input },
      "admin",
      async (db) => {
        const plan = await getPlan(db, input.school_id, id, true);
        this.ensureRevision(plan, input.expected_revision);
        if (!plan.draft_version)
          throw new ConflictException("There is no draft to publish.");
        const rows = await periods(db, id, plan.draft_version);
        await validatePeriodSpaces(db, plan.school_id, rows);
        const places = (await sql<{space_id:string}>`SELECT DISTINCT space_id FROM day_plan_periods
          WHERE school_id=${plan.school_id}::uuid AND plan_id=${id}::uuid AND version=${plan.draft_version}
            AND NOT cancelled AND slot_type<>'break' AND space_id IS NOT NULL`.execute(db)).rows;
        await assertSpacesNotResidential(db,plan.school_id,places.map(place=>place.space_id));
        const { clocks, current: old, context } = await this.guardStarted(db, plan, rows);
        if (
          context.is_instructional === false &&
          rows.some((p) => !p.cancelled)
        )
          throw new BadRequestException(
            "The school calendar marks this as a non-instructional day. Active periods cannot be published.",
          );
        const closureIssue = await campusTeachingClosureIssue(db, plan.school_id, plan.date, rows, clocks);
        if (closureIssue) throw new BadRequestException(closureIssue);
        const version = (
          await sql<{
            reason: string;
            baseline_hash: string | null;
          }>`SELECT reason,baseline_hash FROM day_plan_versions WHERE plan_id=${id}::uuid AND version=${plan.draft_version}`.execute(
            db,
          )
        ).rows[0]!;
        if (!version.reason.trim())
          throw new BadRequestException(
            "Add a reason for this published change.",
          );
        await activeTeachers(
          db,
          plan.school_id,
          rows.flatMap((p) => (p.teacher_user_id ? [p.teacher_user_id] : [])),
          true,
        );
        await validateScheduledStaffPeople(db, plan.school_id, rows);
        const conflicts = await scheduleConflicts(
          db,
          plan.school_id,
          plan.date,
          plan.class_section_id,
          rows,
          clocks,
        );
        if (conflicts.length)
          throw new BadRequestException({
            message: "Resolve scheduling conflicts before publishing.",
            conflicts,
          });
        if (version.baseline_hash !== baselineHash(old))
          throw new ConflictException(
            "The underlying timetable changed after this draft was prepared. Discard the draft and prepare a fresh revision.",
          );
        const termIssues = await dayPlanTermIssues(db, plan, rows, old, clocks, true);
        if (termIssues.length) {
          const first = termIssues[0]!;
          const scope = first.campus_name ?? "the institution";
          throw new BadRequestException({ message: `Period ${first.period_number} falls outside the term dates for ${scope}.`, term_window_issues: termIssues });
        }
        const coverageReconciliationInput = {
          school_id: plan.school_id,
          from: String(plan.date),
          to: String(plan.date),
          class_section_id: plan.class_section_id,
          actor_user_id: req.authUser.id,
          correlation_id: req.requestId,
          cause: {
            kind: "day_plan_published",
            source_domain: "day_plan",
            source_record_id: plan.id,
            source_revision: plan.revision + 1,
          },
        };
        // Capture retained accepted cover against the still-current plan before
        // this publication supersedes it. The post-write phase below then
        // reconciles that projected decision against the new effective plan.
        const coveragePreparation =
          await this.coverage.prepareEffectiveCoverageProjection(
            db,
            coverageReconciliationInput,
          );
        const oldStored = plan.published_version
          ? await periods(db, id, plan.published_version)
          : [];
        const changedPeriodIds = new Set<string>();
        for (const row of rows) {
          const previous = old.find(
              (p) => p.period_number === row.period_number,
            ),
            stored = oldStored.find(
              (p) => p.period_number === row.period_number,
            );
          const unchanged = previous && samePeriod(previous, row);
          const binding = clocks.get(row.period_number);
          if (binding && row.slot_type !== "break" && (!unchanged ||
            previous.effective_starts_at.toISOString() !== binding.starts_at ||
            previous.effective_ends_at.toISOString() !== binding.ends_at)) {
            changedPeriodIds.add(row.id);
          }
          const status =
            row.cancelled || row.slot_type === "break" || row.teacher_person_id
              ? "not_required"
              : !row.teacher_user_id
                ? "unassigned"
                : unchanged
                  ? (stored?.coverage_status ?? "not_required")
                  : "pending";
          await sql`UPDATE day_plan_periods SET coverage_status=${status},response_note=${unchanged ? (stored?.response_note ?? "") : ""},response_source=${unchanged ? (stored?.response_source ?? null) : null},responded_by=${unchanged ? (stored?.responded_by ?? null) : null}::uuid,responded_at=${unchanged ? (stored?.responded_at ?? null) : null},received_at=${unchanged ? (stored?.received_at ?? null) : null},response_revision=${unchanged ? (stored?.response_revision ?? 0) : 0} WHERE id=${row.id}::uuid`.execute(
            db,
          );
          if (binding) await sql`UPDATE day_plan_periods SET operating_clock=${JSON.stringify(binding)}::jsonb WHERE id=${row.id}::uuid`.execute(db);
        }
        await sql`UPDATE day_plan_versions SET state='superseded' WHERE plan_id=${id}::uuid AND state='published'`.execute(
          db,
        );
        await sql`UPDATE day_plan_versions SET state='published',published_at=now(),published_revision=${plan.revision + 1} WHERE plan_id=${id}::uuid AND version=${plan.draft_version}`.execute(
          db,
        );
        await sql`UPDATE day_plans SET published_version=draft_version,draft_version=NULL,revision=revision+1,owner_id=${req.authUser.id}::uuid,updated_at=now() WHERE id=${id}::uuid`.execute(
          db,
        );
        await this.activities.validateDailyPlanPublication(db, plan.school_id, plan.date, plan.id, changedPeriodIds);
        const updated = {
          ...plan,
          published_version: plan.draft_version,
          owner_id: req.authUser.id,
        };
        const recorded = (
          await sql<{
            student_id: string;
          }>`SELECT e.student_id FROM enrollments e JOIN attendance_records ar ON ar.student_id=e.student_id AND ar.date=${plan.date}::date WHERE e.class_section_id=${plan.class_section_id}::uuid AND e.term_id=${plan.term_id}::uuid AND e.is_active AND e.enrolled_on<=${plan.date}::date`.execute(
            db,
          )
        ).rows.map((r) => r.student_id);
        await this.school.refreshSubjectAttendance(db, recorded);
        await this.projectPublishedPlan(db, req, plan, plan.draft_version, plan.revision + 1);
        const coverageReceipt = await this.coverage.reconcileEffectiveCoverage(
          db,
          coverageReconciliationInput,
        );
        await audit(db, req, plan, "published", {
          version: plan.draft_version,
          reason: version.reason,
          coverage_projection_preparation: coveragePreparation,
          coverage_reconciliation: coverageReceipt,
        });
        await planEvent(
          db,
          this.events,
          updated,
          plan.revision + 1,
          "published",
        );
        return { id, revision: plan.revision + 1, version: plan.draft_version };
      },
    );
  }
  discard(req: AuthenticatedRequest, id: string, body: unknown) {
    const input = actionSchema.parse(body);
    uuid.parse(id);
    return this.command(
      req,
      input,
      { action: "discard", id, ...input },
      "admin",
      async (db) => {
        const plan = await getPlan(db, input.school_id, id, true);
        this.ensureRevision(plan, input.expected_revision);
        if (!plan.draft_version)
          throw new ConflictException("There is no draft to discard.");
        await sql`UPDATE day_plan_versions SET state='discarded' WHERE plan_id=${id}::uuid AND version=${plan.draft_version}`.execute(
          db,
        );
        await sql`UPDATE day_plans SET draft_version=NULL,revision=revision+1,updated_at=now() WHERE id=${id}::uuid`.execute(
          db,
        );
        await audit(db, req, plan, "draft_discarded", {
          version: plan.draft_version,
        });
        await planEvent(db, this.events, plan, plan.revision + 1, "draft");
        return { id, revision: plan.revision + 1 };
      },
    );
  }
  respond(req: AuthenticatedRequest, id: string, body: unknown) {
    const input = responseSchema.parse(body);
    uuid.parse(id);
    const assisted = input.source !== "app";
    return this.command(
      req,
      input,
      { action: "respond", id, ...input },
      assisted ? "admin" : "staff",
      async (db) => {
        const reference = (
          await sql<{
            plan_id: string;
            version: number;
          }>`SELECT plan_id,version FROM day_plan_periods WHERE id=${id}::uuid AND school_id=${input.school_id}::uuid`.execute(
            db,
          )
        ).rows[0];
        if (!reference)
          throw new NotFoundException("Coverage assignment not found.");
        const plan = await getPlan(
          db,
          input.school_id,
          reference.plan_id,
          true,
        );
        if (plan.published_version !== reference.version)
          throw new ConflictException(
            "This assignment was superseded. Open the latest schedule.",
          );
        const row = (await periods(db, plan.id, reference.version)).find(
          (p) => p.id === id,
        )!;
        if (
          !row.teacher_user_id ||
          row.cancelled ||
          row.coverage_status === "not_required"
        )
          throw new ConflictException(
            "This period does not need a coverage response.",
          );
        if (!assisted && row.teacher_user_id !== req.authUser.id)
          throw new NotFoundException("This coverage assignment is not yours.");
        await activeTeachers(db, plan.school_id, [row.teacher_user_id], true);
        if (row.response_revision !== input.expected_revision)
          throw new ConflictException(
            "The coverage response changed. Reload before responding.",
          );
        const context = row.operating_clock ? null : await dayContext(db, plan.school_id, plan.date);
        const ended = row.operating_clock ? Date.parse(row.operating_clock.ends_at) <= executionNow().getTime()
          : context !== null && (plan.date < context.today || plan.date === context.today && row.ends_at.slice(0, 5) <= context.local_time);
        if (!assisted && ended)
          throw new ConflictException(
            "This assignment has ended. Ask the school office to record a historical response.",
          );
        const publication = (
          await sql<{
            published_at: Date;
            database_now: Date;
          }>`SELECT published_at, now() AS database_now FROM day_plan_versions WHERE plan_id=${plan.id}::uuid AND version=${reference.version}`.execute(
            db,
          )
        ).rows[0]!;
        const published = publication.published_at;
        // Use the database clock for server-received responses. Application and
        // database hosts can differ by a few milliseconds; using the app clock
        // here could make an immediate response appear to predate publication.
        const received = input.received_at
          ? new Date(input.received_at)
          : publication.database_now;
        const clockSkewToleranceMs = 5000;
        if (
          received.getTime() > executionNow().getTime() + clockSkewToleranceMs ||
          received.getTime() < published.getTime() - clockSkewToleranceMs
        )
          throw new BadRequestException(
            "The response time must be after publication and not in the future.",
          );
        await sql`UPDATE day_plan_periods SET coverage_status=${input.status},response_note=${input.note},response_source=${input.source},responded_by=${req.authUser.id}::uuid,responded_at=now(),received_at=${received},response_revision=response_revision+1 WHERE id=${id}::uuid`.execute(
          db,
        );
        await sql`UPDATE day_plans SET revision=revision+1,updated_at=now() WHERE id=${plan.id}::uuid`.execute(
          db,
        );
        await audit(db, req, plan, "coverage_responded", {
          period_id: id,
          version: reference.version,
          teacher_user_id: row.teacher_user_id,
          status: input.status,
          source: input.source,
          received_at: received.toISOString(),
          note: input.note,
        });
        await planEvent(
          db,
          this.events,
          plan,
          plan.revision + 1,
          "coverage",
          row.teacher_user_id,
        );
        return {
          id,
          status: input.status,
          response_revision: row.response_revision + 1,
        };
      },
    );
  }
}
