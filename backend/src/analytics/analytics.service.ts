import { subjectAttendanceAttended } from "../attendance/subject-attendance-decision.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import { effectiveTeacherSchedule } from "../day-plans/schedule.js";
import type { AcademicTeachingPeriodReference } from "../../../packages/contracts/src/academic-calendar.js";
import { sameTeachingCalendar } from "../common/academic-teaching-periods.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type Kysely } from "kysely";
import type { Database } from "../database/types.js";
import { authorizeCampusPolicy, CAMPUS_INSIGHTS_VIEW } from "../roles/campus-policy-access.js";
import { z } from "zod";
import type { AuthUser } from "../common/request.js";
import { campusFilterOptions } from '../common/campus-filter.js';
import { campusClassIds, reportClassScope } from '../common/campus-report-scope.js';
import { DatabaseService } from "../database/database.service.js";
import { effectiveSchoolAccess } from "../roles/authorization.js";
import { assignedAdministratorAnalyticsPermissions, assignedAnalyticsAssessmentPermission, assignedAnalyticsClassPermission, type AssignedAnalyticsScope } from "./assigned-analytics-access.js";
import { SchoolService } from "../school/school.service.js";
import { addCounts, attendanceMetric, attendanceTrend, dateOffset, emptyCounts, round, type AttendanceCounts } from "./analytics-metrics.js";
import { institutionSnapshot, registerSubmission } from "./institution-metrics.js";
import { principalReportInput, analyticsDefinitions } from './agent-report-contracts.js';

const inputSchema = z.object({
  period: z.enum(["term", "30", "90"]).default("term"),
  student_id: z.uuid().optional(), class_id: z.uuid().optional(), campus_id: z.uuid().optional(),
  teaching_period_id: z.uuid().optional(),
});
const portalSchema = z.enum(["principal", "teacher", "parent", "student", "campus"]);
type Scope = { school: string; user: string; admin: boolean; family: boolean; student: string | null; term: string;
  from: string; to: string; today: string; timezone: string; classId: string | null; campusId: string | null; campusClasses: string[] | null; assignedAdministrator: boolean; exactTeachingPeriod?: boolean };
type Term = { id: string; name: string; starts_on: string; ends_on: string; attendance_threshold: string | number; calendar_id?: string | null; calendar_name?: string | null };
type ReportingPeriod = AcademicTeachingPeriodReference & { attendance_threshold: string | number };
type DailyRow = AttendanceCounts & { date: string; class_id: string; class_name: string };

@Injectable()
export class AnalyticsService {
  constructor(private readonly db: DatabaseService, private readonly school: SchoolService) {}

  async overview(user: AuthUser, schoolId: string, portalValue: string, query: unknown, reportStudent?:{id:string;name:string;class_id?:string}) {
    z.uuid().parse(schoolId);
    const portal = portalSchema.parse(portalValue), input = inputSchema.parse(query);
    if (input.teaching_period_id && (!["principal", "campus", "teacher"].includes(portal) || input.student_id || reportStudent)) {
      throw new BadRequestException("This teaching-period filter is available in institution and campus Insights, and assigned-work Insights.");
    }
    if (portal === "campus" && (input.student_id || reportStudent)) {
      throw new ForbiddenException("Campus insights contain aggregate records only.");
    }
    return this.withCampusScope(user, schoolId, portal, input.campus_id,
      db => this.readOverview(db, user, schoolId, portal, input, reportStudent));
  }

  async teachingPeriods(user: AuthUser, schoolId: string, portalValue: string, query: unknown) {
    z.uuid().parse(schoolId);
    const portal = z.enum(["principal", "campus", "teacher"]).parse(portalValue);
    const { campus_id } = z.strictObject({ campus_id: z.uuid().optional() }).parse(query);
    return this.withCampusScope(user, schoolId, portal, campus_id, async db => {
      const { context, campuses, campusId } = await this.readContext(db, user, schoolId, portal, campus_id);
      const classIds = await campusClassIds(db, schoolId, campusId, context.today);
      const assigned = portal === 'teacher' ? { school: schoolId, user: user.id, today: context.today, assignedAdministrator: context.membership_role === 'admin' } : undefined;
      const terms = await this.reportingPeriods(db, schoolId, context.today, classIds, undefined, assigned, true);
      const publicPeriods = terms.map(({ attendance_threshold, ...period }) => { void attendance_threshold; return period; });
      return { school_id: schoolId, portal, campus_id: campusId, campuses,
        teaching_periods: publicPeriods.filter(period => period.starts_on <= context.today),
        upcoming_teaching_periods: publicPeriods.filter(period => period.starts_on > context.today).sort((a, b) => a.starts_on.localeCompare(b.starts_on)) };
    });
  }

  private withCampusScope<T>(user: AuthUser, schoolId: string, portal: z.infer<typeof portalSchema>,
    campusId: string | undefined, read: (db: Kysely<Database>) => Promise<T>) {
    if (portal !== "campus") return read(this.db);
    if (!campusId) throw new BadRequestException("Choose one campus before opening its insights.");
    return this.db.transaction().setIsolationLevel("repeatable read").execute(async db => {
      await authorizeCampusPolicy(db, user, schoolId, campusId, CAMPUS_INSIGHTS_VIEW);
      return read(db);
    });
  }

  private async readContext(db: Kysely<Database>, user: AuthUser, schoolId: string,
    portal: z.infer<typeof portalSchema>, requestedCampus?: string) {
    if (user.active_school_id && user.active_school_id !== schoolId) throw new ForbiddenException("Select this institution before opening Analytics.");
    const role = { principal: "admin", teacher: "staff", parent: "guardian", student: "student", campus: "staff" }[portal];
    const campusView = portal === "campus";
    const now = executionNow();
    const membership = await sql<{ timezone: string; today: string; membership_role: string }>`
      SELECT school.timezone,(${now}::timestamptz AT TIME ZONE school.timezone)::date::text AS today,member.role AS membership_role
      FROM school_memberships member JOIN schools school ON school.id=member.school_id
      JOIN users account ON account.id=member.user_id AND account.is_active
      WHERE member.user_id=${user.id}::uuid AND member.school_id=${schoolId}::uuid
        AND ${portal === 'teacher' || campusView ? sql`member.role IN ('admin','staff')` : sql`member.role=${role}`} AND member.is_active
      ORDER BY (member.role='staff') DESC LIMIT 1`.execute(db);
    const context = membership.rows[0];
    if (!context) throw new ForbiddenException("Active access to this view is required.");
    const campuses = campusView
      ? await db.selectFrom("institution_campuses").select(["id", "name"]).where("school_id", "=", schoolId)
        .where("id", "=", requestedCampus!).where("status", "=", "active").execute()
      : await campusFilterOptions(db, schoolId, requestedCampus, portal === 'principal');
    if (campusView && campuses.length !== 1) throw new ForbiddenException("This campus insights view is unavailable.");
    const campusId = requestedCampus ?? null;
    if (campusId) {
      const site = await db.selectFrom('institution_campuses').select('timezone').where('school_id','=',schoolId)
        .where('id','=',campusId).where('status','=','active').executeTakeFirstOrThrow();
      context.timezone=site.timezone;
      context.today=new Intl.DateTimeFormat('en-CA',{timeZone:site.timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
    }
    return { context, campuses, campusId };
  }

  private async reportingPeriods(db: Kysely<Database>, schoolId: string, today: string, campusClasses: string[] | null, selectedId?: string, assigned?: AssignedAnalyticsScope, includeUpcoming = false) {
    return (await sql<ReportingPeriod>`
      SELECT term.id,term.name,term.academic_year,term.starts_on::text,term.ends_on::text,
        term.attendance_threshold,term.calendar_id,calendar.name AS calendar_name
      FROM academic_terms term LEFT JOIN academic_calendars calendar
        ON calendar.school_id=term.school_id AND calendar.id=term.calendar_id
      WHERE term.school_id=${schoolId}::uuid AND term.period_kind='teaching'
        AND term.is_active ${includeUpcoming ? sql`` : sql`AND term.starts_on<=${today}::date`}
        ${selectedId ? sql`AND term.id=${selectedId}::uuid` : sql``}
        ${campusClasses === null && !assigned ? sql`` : sql`AND EXISTS (
          SELECT 1 FROM class_sections section WHERE ${sameTeachingCalendar("section", "term")}
            AND ${reportClassScope(sql.ref("section.id"), campusClasses)}
            ${assigned ? sql`AND (${assignedAnalyticsClassPermission(assigned, sql`section.id`, today)} OR EXISTS (
              SELECT 1 FROM assessments a JOIN assessment_cycles cycle ON cycle.id=a.cycle_id
              WHERE a.school_id=section.school_id AND a.class_section_id=section.id AND cycle.term_id=term.id
                AND ${assignedAnalyticsAssessmentPermission(assigned, sql`a.id`)}))` : sql``})`}
      ORDER BY (term.calendar_id IS NULL) DESC,term.starts_on DESC,term.name,term.id`.execute(db)).rows;
  }

  private async readOverview(db: Kysely<Database>, user: AuthUser, schoolId: string, portal: z.infer<typeof portalSchema>,
    input: z.infer<typeof inputSchema>, reportStudent?: { id: string; name: string; class_id?: string }) {
    const { context, campuses, campusId } = await this.readContext(db, user, schoolId, portal, input.campus_id);
    const campusView = portal === "campus";
    const campusClasses = await campusClassIds(db, schoolId, campusId, context.today);
    if(reportStudent && portal!=='principal')throw new ForbiddenException('Principal access is required.');
    const family = portal === "parent" || portal === "student";
    if (family && input.class_id || portal==='teacher' && input.student_id) throw new BadRequestException("This filter is not available in this view.");
    if(portal==='principal'&&input.student_id) {
      reportStudent=(await sql<{id:string;name:string}>`SELECT s.id,p.first_name||' '||p.last_name AS name FROM students s
        JOIN school_people p ON p.id=s.person_id AND p.school_id=s.school_id WHERE s.id=${input.student_id}::uuid AND s.school_id=${schoolId}::uuid`.execute(db)).rows[0];
      if(!reportStudent)throw new NotFoundException('Student not available in this institution.');
    }
    const selectedClassId = input.class_id ?? reportStudent?.class_id ?? null;
    const assigned = portal === 'teacher' ? { school: schoolId, user: user.id, today: context.today, assignedAdministrator: context.membership_role === 'admin' } : undefined;
    let student = null;
    let term: Term | undefined;
    const assignedPeriods = assigned && !input.teaching_period_id && !selectedClassId
      ? await this.reportingPeriods(db, schoolId, context.today, campusClasses, undefined, assigned) : [];
    if (family) {
      // Explicit persona check: a staff/guardian dual-role account cannot use a
      // family URL to retrieve records via its broader staff relationship.
      const learner = await this.school.studentForUser(user, input.student_id);
      const allowed = await sql<{ ok: boolean }>`SELECT EXISTS (
        SELECT 1 FROM students s WHERE s.id=${learner.id}::uuid AND s.school_id=${schoolId}::uuid
          AND ((${portal}='student' AND s.user_id=${user.id}::uuid) OR (${portal}='parent' AND EXISTS (
            SELECT 1 FROM guardian_relationships gr JOIN parents p ON p.id=gr.guardian_id
            WHERE gr.school_id=s.school_id AND gr.student_id=s.id AND p.user_id=${user.id}::uuid)))
      ) AS ok`.execute(db);
      if (!allowed.rows[0]?.ok) throw new ForbiddenException("This learner is not available in your family view.");
      const enrollment = await this.school.enrollment(learner.id);
      context.today = enrollment.class_date;
      context.timezone = enrollment.class_timezone;
      student = await this.school.studentDto(learner, enrollment);
      term = { id: enrollment.term_id, name: enrollment.term_name, starts_on: enrollment.starts_on,
        ends_on: enrollment.ends_on, attendance_threshold: enrollment.attendance_threshold };
    } else if (input.teaching_period_id) {
      [term] = await this.reportingPeriods(db, schoolId, context.today, campusClasses, input.teaching_period_id, assigned);
      if (!term) throw new NotFoundException("This teaching period is unavailable in the selected Insights view.");
    } else if (selectedClassId) {
      const periods = (await sql<Term & { configured: boolean }>`
        SELECT t.id,t.name,t.starts_on::text,t.ends_on::text,t.attendance_threshold,t.calendar_id,
          calendar.name AS calendar_name,(c.planning_term_id IS NOT DISTINCT FROM t.id) AS configured
        FROM class_sections c JOIN academic_terms t ON ${sameTeachingCalendar("c", "t")}
        LEFT JOIN academic_calendars calendar ON calendar.school_id=t.school_id AND calendar.id=t.calendar_id
        WHERE c.school_id=${schoolId}::uuid AND c.id=${selectedClassId}::uuid AND t.is_active
          AND ${context.today}::date BETWEEN t.starts_on AND t.ends_on
          AND ${reportClassScope(sql.ref("c.id"), campusClasses)}
        ORDER BY configured DESC,t.starts_on DESC,t.id LIMIT 2`.execute(db)).rows;
      if (periods.length === 1 || periods[0]?.configured) term = periods[0];
      if (!term && periods.length > 1 && (portal === "principal" || campusView)) {
        throw new BadRequestException("This class has overlapping teaching periods. Review its teaching-period assignment.");
      }
      if (!term) throw new ForbiddenException("This class is not available in your Analytics view.");
    } else if (assignedPeriods.length) {
      if (assignedPeriods.length === 1 || assignedPeriods[0]?.calendar_id === null) term = assignedPeriods[0];
      else if (assignedPeriods.length > 1) throw new BadRequestException("Choose a teaching period for your assigned work.");
    } else if (campusId && campusClasses?.length !== 0) {
      const periods = await this.reportingPeriods(db,schoolId,context.today,campusClasses);
      if (periods.length === 1) term=periods[0];
      else if (periods.length > 1) throw new BadRequestException("Choose a teaching period for this campus.");
    } else {
      const periods = (await sql<Term>`SELECT t.id,t.name,t.starts_on::text,t.ends_on::text,t.attendance_threshold,t.calendar_id,
          calendar.name AS calendar_name
        FROM academic_terms t LEFT JOIN academic_calendars calendar ON calendar.school_id=t.school_id AND calendar.id=t.calendar_id
        WHERE t.school_id=${schoolId}::uuid AND t.period_kind='teaching' AND t.is_active AND t.starts_on<=${context.today}::date
          ${campusId ? sql`AND t.calendar_id IS NULL` : sql``}
        ORDER BY (t.calendar_id IS NULL) DESC,(${context.today}::date BETWEEN t.starts_on AND t.ends_on) DESC,t.starts_on DESC,t.id LIMIT 2`.execute(db)).rows;
      if (periods.length === 1 || periods[0]?.calendar_id === null) term = periods[0];
      else if (periods.length > 1) throw new BadRequestException("Choose a class to open its teaching calendar.");
    }
    if (!term) throw new NotFoundException("Set up an active academic term to view Analytics.");
    // A term can be longer than a year; this read model deliberately caps its
    // reporting window, labels it explicitly and never includes future records.
    const to = [term.ends_on, context.today].sort()[0]!;
    const from = [term.starts_on, dateOffset(to, -(input.period === "term" ? 365 : Number(input.period) - 1))].sort().at(-1)!;
    const scope: Scope = { school: schoolId, user: user.id, admin: portal === "principal" || campusView, family,
      student: student?.id ?? reportStudent?.id ?? null, term: term.id, from, to, today: context.today, timezone: context.timezone, classId: selectedClassId, campusId, campusClasses, exactTeachingPeriod: !!input.teaching_period_id, assignedAdministrator: portal === 'teacher' && context.membership_role === 'admin' };
    const assignedPermissions = scope.assignedAdministrator ? await assignedAdministratorAnalyticsPermissions(db, scope) : null;
    const permissions = family || campusView || assignedPermissions ? null : await effectiveSchoolAccess(db, user.id, schoolId);
    const permits = (permission: string) => family || campusView || (assignedPermissions ? assignedPermissions.has(permission) : permissions?.sources.some(source => source.permission === permission));
    const classRows = family ? [] : (await sql<{ id: string; name: string; in_term: boolean }>`
      SELECT DISTINCT c.id,
        academic_class_label(c.cohort_kind,c.grade,c.section) || COALESCE(' · '||calendar.name,'') AS name,
        EXISTS(SELECT 1 FROM academic_terms selected
          WHERE selected.id=${term.id}::uuid AND ${sameTeachingCalendar("c", "selected")}) AS in_term
      FROM class_sections c JOIN academic_terms t ON ${sameTeachingCalendar("c", "t")}
      LEFT JOIN academic_calendars calendar ON calendar.school_id=c.school_id AND calendar.id=c.calendar_id
      WHERE c.school_id=${schoolId}::uuid AND (t.id=${term.id}::uuid OR (t.is_active AND ${context.today}::date BETWEEN t.starts_on AND t.ends_on))
        AND ${reportClassScope(sql.ref("c.id"), campusClasses)}
        ${input.teaching_period_id ? sql`AND t.id=${term.id}::uuid` : sql``}
        AND (${scope.admin} OR ${assignedAnalyticsClassPermission(scope, sql`c.id`, context.today)}
          OR EXISTS(SELECT 1 FROM assessments a JOIN assessment_cycles cycle ON cycle.id=a.cycle_id
            WHERE a.school_id=c.school_id AND a.class_section_id=c.id AND cycle.term_id=t.id
              AND ${assignedAnalyticsAssessmentPermission(scope, sql`a.id`)}))
      ORDER BY name,c.id`.execute(db)).rows;
    const classes = classRows.map(({ id,name })=>({ id,name }));
    if (selectedClassId && !classRows.some(item => item.id === selectedClassId && item.in_term)) throw new ForbiddenException("This class is not available in your Analytics view.");
    if (campusClasses && reportStudent) {
      const belongs = await db.selectFrom('enrollments').select('id').where('student_id', '=', reportStudent.id)
        .where(reportClassScope(sql.ref('class_section_id'), campusClasses))
        .where('term_id', '=', term.id).where('is_active', '=', true).executeTakeFirst();
      if (!belongs) throw new ForbiddenException('This learner is not available in the selected campus view.');
    }
    const [attendance, assessments, institution, registers] = await Promise.all([
      permits("attendance.view") ? this.attendance(db, scope, input.period === "term", classRows.filter(item=>item.in_term)) : null,
      permits("assessments.view") ? this.assessments(db, scope) : null,
      scope.admin && !scope.classId && !scope.student ? institutionSnapshot(db, scope) : null,
      scope.admin && !scope.student && permits("attendance.view") ? registerSubmission(db, scope) : null,
    ]);
    return { portal, ...(campusView || input.teaching_period_id ? { school_id: schoolId } : {}), generated_at: executionNow().toISOString(), timezone: context.timezone, student, selected_student:reportStudent??null, term: { ...term, attendance_threshold: Number(term.attendance_threshold) },
      range: { period: input.period, from, to, capped: input.period === "term" && from > term.starts_on },
      scope_label: reportStudent?.name ?? (family ? student?.user.display_name ?? "Learner" : selectedClassId ? classes.find(item => item.id === selectedClassId)!.name
        : (portal === "principal" || campusView) ? campuses.find(campus => campus.id === campusId)?.name ?? (input.teaching_period_id || classRows.some(row=>!row.in_term) ? term.calendar_name ?? "Institution calendar" : "All classes") : "Your assigned work"),
      selected_class_id: input.class_id ?? null, campus_id: campusId, campuses, classes, attendance, assessments, institution, registers };
  }

  /** Bounded principal read model: no SQL, arbitrary fields or school scope from the model. */
  async principalReport(user:AuthUser,schoolId:string,query:unknown) {
    z.uuid().parse(schoolId);
    const input=principalReportInput.parse(query);
    const member=(await sql<{today:string}>`SELECT (now() AT TIME ZONE school.timezone)::date::text AS today
      FROM school_memberships m JOIN schools school ON school.id=m.school_id JOIN users u ON u.id=m.user_id
      WHERE m.user_id=${user.id}::uuid AND m.school_id=${schoolId}::uuid AND m.role='admin' AND m.is_active AND u.is_active LIMIT 1`.execute(this.db)).rows[0];
    if(!member||(user.active_school_id&&user.active_school_id!==schoolId))throw new ForbiddenException('Active principal access to this institution is required.');
    const classes=(await sql<{id:string;name:string;base_name:string}>`SELECT DISTINCT c.id,academic_class_label(c.cohort_kind,c.grade,c.section) AS base_name,
        academic_class_label(c.cohort_kind,c.grade,c.section) || COALESCE(' · '||calendar.name,'') AS name
      FROM class_sections c JOIN academic_terms t ON ${sameTeachingCalendar("c","t")}
      LEFT JOIN academic_calendars calendar ON calendar.school_id=c.school_id AND calendar.id=c.calendar_id
      WHERE c.school_id=${schoolId}::uuid AND t.is_active AND ${member.today}::date BETWEEN t.starts_on AND t.ends_on ORDER BY name,c.id`.execute(this.db)).rows;
    const normalize=(value:string)=>value.toLowerCase().replace(/^class\s*/,'').replace(/\s/g,'');
    const matchedClasses=input.class_name?classes.filter(c=>c.id===input.class_name||normalize(c.name)===normalize(input.class_name!)||normalize(c.base_name)===normalize(input.class_name!)):[];
    if(input.class_name&&matchedClasses.length!==1)return {status:'choose_class' as const,matches:matchedClasses,message:'Choose one exact class from the current academic year. No report was generated.'};
    const classId=matchedClasses[0]?.id;
    let selected:{id:string;name:string;class_id:string;class_name:string;admission_number:string}|undefined;
    if(input.student) {
      const matches=(await sql<NonNullable<typeof selected>>`SELECT DISTINCT s.id,p.first_name||' '||p.last_name AS name,s.admission_number,c.id AS class_id,academic_class_label(c.cohort_kind,c.grade,c.section) AS class_name
        FROM students s JOIN school_people p ON p.id=s.person_id AND p.school_id=s.school_id
        JOIN enrollments e ON e.student_id=s.id AND e.is_active
        JOIN class_sections c ON c.id=e.class_section_id AND c.school_id=s.school_id
        JOIN academic_terms t ON t.id=e.term_id AND ${sameTeachingCalendar("c","t")}
        WHERE s.school_id=${schoolId}::uuid AND t.is_active AND ${member.today}::date BETWEEN t.starts_on AND t.ends_on AND e.enrolled_on<=${member.today}::date
          AND (${classId??null}::uuid IS NULL OR c.id=${classId??null}::uuid)
          AND (s.id::text=${input.student} OR lower(s.admission_number)=lower(${input.student})
            OR position(lower(${input.student}) in lower(p.first_name||' '||p.last_name))>0)
        ORDER BY name,s.id,c.id LIMIT 11`.execute(this.db)).rows;
      if(matches.length!==1)return {status:'choose_student' as const,matches:matches.slice(0,10),has_more:matches.length>10,message:'Choose a unique student by name and class or admission number. No individual analytics were disclosed.'};
      selected=matches[0]!;
    }
    const report=await this.overview(user,schoolId,'principal',{period:input.period,...(classId?{class_id:classId}:{})},selected);
    const page=<T>(rows:T[])=>({items:rows.slice(input.offset,input.offset+input.limit),total:rows.length,offset:input.offset,limit:input.limit,has_more:input.offset+input.limit<rows.length});
    const attendance=report.attendance?{...attendanceMetric(report.attendance),trend:report.attendance.trend,
      comparison:input.group_by==='class'?page(report.attendance.classes):page(report.attendance.subjects)}:null;
    const results=report.assessments?{overall:report.assessments.overall,comparison:page(input.group_by==='class'?report.assessments.classes:report.assessments.subjects),pipeline:report.assessments.pipeline}:null;
    return {status:'ready' as const,generated_at:report.generated_at,scope:report.scope_label,student:selected??null,class_id:classId??selected?.class_id??null,
      range:report.range,term:report.term.name,group_by:input.group_by,definitions:analyticsDefinitions,
      ...(input.topic!=='results'?{attendance}:{}),...(input.topic!=='attendance'?{results}:{}),
      ...(!selected&&input.topic==='summary'?{institution:report.institution,registers:report.registers}:{}),
      limitations:['Only recorded attendance and latest published scores are evidence. No causal, diagnostic or intervention-effect claim is supported.','Compare separate class/school reports using the same period; learner records alone cannot establish a school average.']};
  }

  private async attendance(db: Kysely<Database>, scope: Scope, monthly: boolean, classes: Array<{ id: string; name: string }>) {
    const { school, from, to, today, student, admin, family, classId } = scope;
    const result = await sql<DailyRow>`WITH scoped AS MATERIALIZED (
      SELECT ar.date,ar.class_section_id,ar.status,academic_class_label(c.cohort_kind,c.grade,c.section) AS class_name
      FROM attendance_records ar JOIN students s ON s.id=ar.student_id AND s.school_id=${school}::uuid
      JOIN class_sections c ON c.id=ar.class_section_id AND c.school_id=s.school_id
      JOIN academic_terms period ON period.id=${scope.term}::uuid AND ${sameTeachingCalendar("c","period")}
      WHERE ar.date BETWEEN ${from}::date AND ${to}::date
        AND EXISTS (SELECT 1 FROM enrollments e WHERE e.student_id=ar.student_id AND e.class_section_id=c.id AND e.term_id=period.id
          AND e.enrolled_on<=ar.date AND (e.is_active OR ar.date<e.inactive_from))
        AND (${student}::uuid IS NULL OR ar.student_id=${student}::uuid)
        AND ${reportClassScope(sql.ref("c.id"), scope.campusClasses, classId)}
    ), candidate_dates AS MATERIALIZED (
      SELECT DISTINCT date,class_section_id FROM scoped
    ), allowed_dates AS MATERIALIZED (
      SELECT date,class_section_id FROM candidate_dates
      WHERE ${family} OR ${admin} OR (
        ${assignedAnalyticsClassPermission(scope, sql`class_section_id`, today)}
        AND ${assignedAnalyticsClassPermission(scope, sql`class_section_id`, sql`date`)})
    ) SELECT ar.date::text AS date,ar.class_section_id AS class_id,ar.class_name,
      count(*) FILTER(WHERE status='present')::int AS present,
      count(*) FILTER(WHERE status='late')::int AS late,
      count(*) FILTER(WHERE status='half_day')::int AS half_day,
      count(*) FILTER(WHERE status='absent')::int AS absent,
      count(*) FILTER(WHERE status='excused')::int AS excused
      FROM scoped ar JOIN allowed_dates allowed USING(date,class_section_id)
      GROUP BY ar.date,ar.class_section_id,ar.class_name ORDER BY ar.date,ar.class_name`.execute(db);
    const classNames = new Map(classes.map(item => [item.id,item.name]));
    const counts = emptyCounts(), comparisons = new Map<string, { id: string; name: string; counts: AttendanceCounts }>();
    // Only attendance-authorized classes can appear in this comparison, even
    // when someone also has an assessment-only assignment in another class.
    for (const row of result.rows) {
      addCounts(counts, row);
      if (!comparisons.has(row.class_id)) comparisons.set(row.class_id, { id: row.class_id, name: classNames.get(row.class_id) ?? row.class_name, counts: emptyCounts() });
      addCounts(comparisons.get(row.class_id)!.counts, row);
    }
    if (admin&&!student) for (const cls of classes.filter(item => !classId || item.id === classId)) {
      if (!comparisons.has(cls.id)) comparisons.set(cls.id, { ...cls, counts: emptyCounts() });
    }
    return { ...attendanceMetric(counts), trend: attendanceTrend(result.rows, from, to, monthly), subjects: await this.subjectAttendance(db, scope),
      classes: family ? [] : [...comparisons.values()].map(item => ({ id: item.id, name: item.name, ...attendanceMetric(item.counts) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) };
  }

  private async subjectAttendance(db: Kysely<Database>, scope: Scope) {
    const { school, from, to, today, student, admin, family, classId, term } = scope;
    // The same recorded-day + effective-lesson projection used by
    // SchoolService.refreshSubjectAttendance, bounded to the requested period.
    // This is not a claim that every individual lesson was directly marked.
    const result = await sql<{ id: string; name: string; held: number; attended: number; excused: number }>`
      WITH scoped AS MATERIALIZED (
        SELECT ar.* FROM attendance_records ar
        JOIN students s ON s.id=ar.student_id AND s.school_id=${school}::uuid
        JOIN enrollments e ON e.student_id=s.id AND e.class_section_id=ar.class_section_id
          AND e.term_id=${term}::uuid AND (e.is_active OR ar.date<e.inactive_from) AND ar.date>=e.enrolled_on
        WHERE ar.date BETWEEN ${from}::date AND ${to}::date
          AND (${student}::uuid IS NULL OR ar.student_id=${student}::uuid)
          AND ${reportClassScope(sql.ref("ar.class_section_id"), scope.campusClasses, classId)}
      ), candidate_dates AS MATERIALIZED (
        SELECT DISTINCT date,class_section_id FROM scoped
      ), allowed_dates AS MATERIALIZED (
        SELECT date,class_section_id FROM candidate_dates WHERE ${family} OR ${admin} OR (
          ${assignedAnalyticsClassPermission(scope, sql`class_section_id`, today)}
          AND ${assignedAnalyticsClassPermission(scope, sql`class_section_id`, sql`date`)})
      ), recorded_dates AS (SELECT DISTINCT date FROM allowed_dates), lessons AS MATERIALIZED (
        SELECT slot.*,days.date,
          row_number() OVER (PARTITION BY slot.class_section_id,slot.term_id,days.date ORDER BY slot.period_number,slot.starts_at,slot.id)::int AS instructional_index,
          count(*) OVER (PARTITION BY slot.class_section_id,slot.term_id,days.date)::int AS instructional_count
        FROM recorded_dates days CROSS JOIN LATERAL (${effectiveTeacherSchedule(school,sql`days.date`)}) slot
        WHERE slot.term_id=${term}::uuid AND slot.slot_type='class' AND slot.subject_id IS NOT NULL AND NOT slot.cancelled
      ) SELECT s.id,s.name,count(*)::int AS held,
        count(*) FILTER(WHERE ${subjectAttendanceAttended('ar','lesson',sql`school.timezone`,sql`COALESCE(home.timezone,school.timezone)`)})::int AS attended,
        count(*) FILTER(WHERE ar.status='excused')::int AS excused
      FROM scoped ar JOIN allowed_dates allowed USING(date,class_section_id)
      JOIN lessons lesson ON lesson.class_section_id=ar.class_section_id AND lesson.date=ar.date
      JOIN schools school ON school.id=${school}::uuid
      LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`ar.class_section_id`,{date:sql`ar.date`})}) home ON true
      JOIN subjects s ON s.id=lesson.subject_id AND s.school_id=${school}::uuid
      GROUP BY s.id,s.name ORDER BY s.name`.execute(db);
    return result.rows.map(row => ({ ...row, counted: row.held-row.excused,
      percentage: row.held>row.excused ? round(row.attended*100/(row.held-row.excused)) : null }));
  }

  private async assessments(db: Kysely<Database>, scope: Scope) {
    const { school, admin, family, student, term, from, to, timezone, classId } = scope;
    // Latest immutable release, not mutable marks during a correction. Only
    // aggregate scores leave this service; no roster or private feedback leaks.
    const aggregates = await sql<{ kind: "subject" | "class" | "overall"; id: string | null; name: string | null; scored: number; other: number; average: string | null; assessments: number; distribution: number[] }>`
      WITH authorized AS MATERIALIZED (
        SELECT a.* FROM assessments a JOIN assessment_cycles cycle ON cycle.id=a.cycle_id AND cycle.school_id=a.school_id
        WHERE a.school_id=${school}::uuid AND cycle.term_id=${term}::uuid
          AND (a.scheduled_at AT TIME ZONE ${timezone})::date BETWEEN ${from}::date AND ${to}::date
          AND ${reportClassScope(sql.ref("a.class_section_id"), scope.campusClasses, classId)}
          AND (${family} OR ${admin} OR ${assignedAnalyticsAssessmentPermission(scope, sql`a.id`)})
      ), latest AS MATERIALIZED (
        SELECT DISTINCT ON(p.assessment_id) p.id,p.assessment_id
        FROM assessment_publications p JOIN authorized a ON a.id=p.assessment_id
        WHERE p.school_id=${school}::uuid AND p.published_at<=now()
        ORDER BY p.assessment_id,p.sequence DESC
      ) SELECT CASE WHEN GROUPING(s.id)=0 THEN 'subject' WHEN GROUPING(c.id)=0 THEN 'class' ELSE 'overall' END AS kind,
        CASE WHEN GROUPING(s.id)=0 THEN s.id ELSE c.id END AS id,
        CASE WHEN GROUPING(s.id)=0 THEN s.name WHEN GROUPING(c.id)=0 THEN academic_class_label(c.cohort_kind,c.grade,c.section) ELSE NULL END AS name,
        count(*) FILTER(WHERE r.outcome='scored')::int AS scored,
        count(*) FILTER(WHERE r.outcome<>'scored')::int AS other,
        avg(r.marks*100.0/a.maximum_marks) FILTER(WHERE r.outcome='scored') AS average,
        ARRAY[
          count(*) FILTER(WHERE r.outcome='scored' AND r.marks*100.0/a.maximum_marks<20),
          count(*) FILTER(WHERE r.outcome='scored' AND r.marks*100.0/a.maximum_marks>=20 AND r.marks*100.0/a.maximum_marks<40),
          count(*) FILTER(WHERE r.outcome='scored' AND r.marks*100.0/a.maximum_marks>=40 AND r.marks*100.0/a.maximum_marks<60),
          count(*) FILTER(WHERE r.outcome='scored' AND r.marks*100.0/a.maximum_marks>=60 AND r.marks*100.0/a.maximum_marks<80),
          count(*) FILTER(WHERE r.outcome='scored' AND r.marks*100.0/a.maximum_marks>=80)
        ]::int[] AS distribution,
        count(DISTINCT a.id)::int AS assessments
      FROM latest p JOIN authorized a ON a.id=p.assessment_id
      JOIN subjects s ON s.id=a.subject_id AND s.school_id=a.school_id
      JOIN class_sections c ON c.id=a.class_section_id AND c.school_id=a.school_id
      JOIN assessment_publication_results r ON r.publication_id=p.id AND r.school_id=a.school_id AND r.assessment_id=a.id
      WHERE (${student}::uuid IS NULL OR r.student_id=${student}::uuid)
      GROUP BY GROUPING SETS ((s.id,s.name),(c.id,c.cohort_kind,c.grade,c.section),()) ORDER BY name NULLS LAST`.execute(db);
    const pipeline = family||student ? [] : (await sql<{ status: string; count: number }>`SELECT a.status,count(*)::int AS count
      FROM assessments a JOIN assessment_cycles cycle ON cycle.id=a.cycle_id AND cycle.school_id=a.school_id
      WHERE a.school_id=${school}::uuid AND cycle.term_id=${term}::uuid
        AND (COALESCE(a.scheduled_at,a.created_at) AT TIME ZONE ${timezone})::date BETWEEN ${from}::date AND ${to}::date
        AND ${reportClassScope(sql.ref("a.class_section_id"), scope.campusClasses, classId)}
        AND (${admin} OR ${assignedAnalyticsAssessmentPermission(scope, sql`a.id`)})
      GROUP BY a.status ORDER BY a.status`.execute(db)).rows;
    const metric = (item: typeof aggregates.rows[number]) => ({ scored: item.scored, other: item.other, assessments: item.assessments,
      average: item.average === null ? null : round(Number(item.average)) });
    const comparison = (kind: string) => aggregates.rows.filter(item => item.kind===kind).map(item => ({ id: item.id!, name: item.name!, ...metric(item) }));
    const overall = aggregates.rows.find(item => item.kind==='overall')!;
    return { overall: { ...metric(overall), distribution: overall.distribution }, subjects: comparison('subject'),
      classes: family ? [] : comparison('class'), pipeline };
  }
}
