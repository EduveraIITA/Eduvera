import { sameTeachingCalendar } from "../common/academic-teaching-periods.js";
import { sql, type Kysely } from "kysely";
import type { Database } from "../database/types.js";
import { reportClassScope } from "../common/campus-report-scope.js";
import { round } from "./analytics-metrics.js";

type InstitutionScope = { school: string; term: string; today: string; from: string; to: string; classId: string | null; timezone?: string; campusId?: string | null; campusClasses?: string[] | null; exactTeachingPeriod?: boolean };

/** Aggregate read models. Callers must supply a current authorized scope. */
export async function institutionSnapshot(db: Kysely<Database>, scope: InstitutionScope) {
  const { school, term, today, to } = scope;
  const [classResult, staffResult] = await Promise.all([
    sql<{ id: string; name: string; students: number }>`
      SELECT c.id,(CASE WHEN c.grade IS NOT NULL THEN academic_class_label(c.cohort_kind,c.grade,c.section) END) AS name,count(s.id)::int AS students
      FROM class_sections c JOIN academic_terms t ON ${sameTeachingCalendar("c","t")}
      LEFT JOIN enrollments e ON e.class_section_id=c.id AND e.term_id=t.id AND e.enrolled_on<=${to}::date
        AND (e.is_active OR (${!!scope.exactTeachingPeriod} AND e.inactive_from>${to}::date))
      LEFT JOIN students s ON s.id=e.student_id AND s.school_id=c.school_id
      WHERE c.school_id=${school}::uuid AND t.id=${term}::uuid
        AND ${reportClassScope(sql.ref("c.id"), scope.campusClasses ?? null)}
      GROUP BY c.id,c.grade,c.section ORDER BY c.grade,c.section`.execute(db),
    sql<{ teaching: number; non_teaching: number }>`
      SELECT count(*) FILTER(WHERE staff_kind='teaching')::int AS teaching,
        count(*) FILTER(WHERE staff_kind='non_teaching')::int AS non_teaching
      FROM staff_profiles staff WHERE school_id=${school}::uuid AND status='active'
        AND (${scope.campusId ?? null}::uuid IS NULL OR EXISTS (
          SELECT 1 FROM staff_campus_assignments placement
          WHERE placement.school_id=staff.school_id AND placement.staff_profile_id=staff.id AND placement.is_primary
            AND placement.campus_id=${scope.campusId ?? null}::uuid AND placement.effective_from<=${today}::date
            AND (placement.effective_until IS NULL OR placement.effective_until>=${today}::date)
        ))
        AND (joined_on<=${today}::date OR (joined_on IS NULL AND (created_at AT TIME ZONE ${scope.timezone ?? "UTC"})::date<=${today}::date))`.execute(db),
  ]);
  const classes = classResult.rows.sort((a,b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const students = classes.reduce((sum, row) => sum+row.students, 0);
  const populated = classes.filter(row => row.students>0).length;
  const staff = staffResult.rows[0]!;
  return { as_of: today, enrollment_as_of: to, students, configured_classes: classes.length, populated_classes: populated,
    average_class_size: populated ? round(students/populated) : null,
    teaching_staff: staff.teaching, non_teaching_staff: staff.non_teaching,
    students_per_teacher: staff.teaching ? round(students/staff.teaching) : null, classes };
}

export async function registerSubmission(db: Kysely<Database>, scope: InstitutionScope) {
  const { school, term, from, to, classId } = scope;
  const result = await sql<{ id: string; name: string; expected: number; submitted: number; locked: number; latest_unsubmitted: string | null }>`
    WITH roster AS MATERIALIZED (
      SELECT c.id,(CASE WHEN c.grade IS NOT NULL THEN academic_class_label(c.cohort_kind,c.grade,c.section) END) AS name,min(e.enrolled_on) AS first_enrollment
      FROM class_sections c JOIN academic_terms t ON t.id=${term}::uuid AND ${sameTeachingCalendar("c","t")}
      JOIN enrollments e ON e.class_section_id=c.id AND e.term_id=t.id
      JOIN students s ON s.id=e.student_id AND s.school_id=c.school_id
      WHERE c.school_id=${school}::uuid AND e.enrolled_on<=${to}::date
        AND (e.is_active OR (${!!scope.exactTeachingPeriod} AND e.inactive_from>${from}::date))
        AND ${reportClassScope(sql.ref("c.id"), scope.campusClasses ?? null, classId)}
      GROUP BY c.id,c.grade,c.section
    ), dates AS (
      SELECT ${from}::date+offset_day AS date FROM generate_series(0,${to}::date-${from}::date) offset_day
    ), expected AS MATERIALIZED (
      SELECT DISTINCT roster.id,dates.date
      -- Register expectation depends only on the published class occurrence, not
      -- on the effective replacement teacher. The planned owner already applies
      -- date overrides, institutional and campus closures, and cancellations.
      FROM dates CROSS JOIN LATERAL planned_school_schedule_v2(${school}::uuid,dates.date) slot
      JOIN roster ON roster.id=slot.class_section_id AND roster.first_enrollment<=dates.date
      WHERE slot.term_id=${term}::uuid AND NOT slot.cancelled AND slot.slot_type IN ('class','activity')
        AND slot.weekday=EXTRACT(ISODOW FROM dates.date)::int
        ${scope.exactTeachingPeriod ? sql`AND EXISTS (
          SELECT 1 FROM enrollments enrolled
          WHERE enrolled.class_section_id=roster.id AND enrolled.term_id=${term}::uuid
            AND enrolled.enrolled_on<=dates.date AND (enrolled.is_active OR enrolled.inactive_from>dates.date)
        )` : sql``}
    ) SELECT roster.id,roster.name,count(expected.date)::int AS expected,
      count(*) FILTER(WHERE reg.state='submitted')::int AS submitted,
      count(*) FILTER(WHERE reg.state='locked')::int AS locked,
      max(expected.date) FILTER(WHERE reg.state IS NULL OR reg.state='draft')::text AS latest_unsubmitted
    FROM roster LEFT JOIN expected ON expected.id=roster.id
    LEFT JOIN attendance_registers reg ON reg.school_id=${school}::uuid AND reg.term_id=${term}::uuid
      AND reg.class_section_id=expected.id AND reg.date=expected.date
    GROUP BY roster.id,roster.name ORDER BY roster.name`.execute(db);
  const classes = result.rows.map(row => ({ ...row, outstanding: row.expected-row.submitted-row.locked,
    percentage: row.expected ? round((row.submitted+row.locked)*100/row.expected) : null }))
    .sort((a,b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const total = classes.reduce((sum, row) => ({ expected: sum.expected+row.expected, submitted: sum.submitted+row.submitted,
    locked: sum.locked+row.locked, outstanding: sum.outstanding+row.outstanding }), { expected: 0, submitted: 0, locked: 0, outstanding: 0 });
  return { ...total, percentage: total.expected ? round((total.submitted+total.locked)*100/total.expected) : null,
    unscheduled_classes: classes.filter(row => row.expected===0).length, classes };
}
