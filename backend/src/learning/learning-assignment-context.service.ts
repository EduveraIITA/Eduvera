import { currentAccountEndpointsForAccounts } from "../campus-model-core/human-agent-account-projections.js";
import { primaryClassCampus } from "../common/class-campus-view.js";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { sql, type RawBuilder, type Transaction } from "kysely";
import type { AuthUser } from "../common/request.js";
import type { Database } from "../database/types.js";
import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { LearningAssignmentModelService } from "./learning-assignment-model.service.js";
import type { LearningAssignmentTable } from "./learning-assignment.tables.js";
import type { Selectable } from "kysely";

export type AssignmentSource = Selectable<LearningAssignmentTable>;

/** One exact teaching entitlement relation, used by commands and set-wise
 * assignment reads. The optional subject selector is only used by class-level
 * setup; review always selects the published assignment's subject. */
export function classAssignmentGrants(input:{school:RawBuilder<unknown>;user:RawBuilder<unknown>;person:RawBuilder<unknown>;classId:RawBuilder<unknown>;subject:RawBuilder<unknown>;today:RawBuilder<unknown>;allSubjects?:boolean}) {
  return sql<{source_id:string;revision:number;subject_id:string|null}>`SELECT binding.source_id,binding.revision,binding.subject_id
    FROM staff_role_bindings binding JOIN staff_profiles staff ON staff.user_id=binding.user_id AND staff.school_id=binding.school_id AND staff.status='active'
    WHERE binding.school_id=${input.school}::uuid AND binding.user_id=${input.user}::uuid AND staff.person_id=${input.person}::uuid
      AND binding.context_kind='class' AND binding.scope_id=${input.classId}::uuid AND binding.status='active' AND binding.role_active
      AND ${input.today}::date>=binding.starts_on AND (binding.ends_on IS NULL OR ${input.today}::date<=binding.ends_on)
      AND 'learning.assignments.manage'=ANY(binding.permissions)
      AND (${input.allSubjects??false} OR binding.subject_id IS NULL OR binding.subject_id=${input.subject}::uuid)
    ORDER BY binding.source_id`;
}

/** Typed class/term and canonical-person offering adapters. A title or portal never grants eligibility. */
@Injectable()
export class LearningAssignmentContextService {
  constructor(private readonly model: LearningAssignmentModelService) {}

  async account(tx: Transaction<Database>, user: AuthUser, projection = false) {
    if (!user.active_school_id || !user.is_active) throw new ForbiddenException("Choose an active campus account.");
    const school = await tx.selectFrom("schools").innerJoin("school_memberships as member", "member.school_id", "schools.id")
      .innerJoin("users as account", "account.id", "member.user_id").select(["schools.id", "schools.timezone"])
      .where("schools.id", "=", user.active_school_id).where("member.user_id", "=", user.id)
      .where("member.is_active", "=", true).where("account.is_active", "=", true).executeTakeFirst();
    if (!school) throw new ForbiddenException("Your campus access is no longer active.");
    const selected = executionEnvironmentStorage.getStore();
    if (selected && selected.institution_id !== school.id) throw new ForbiddenException("The selected world does not match this campus.");
    const actor = await this.model.acting(tx, user, school.id, projection);
    return { ...school, actor, today: new Intl.DateTimeFormat("en-CA", { timeZone: school.timezone }).format(executionNow()) };
  }

  async teacher(tx: Transaction<Database>, user: AuthUser, classId: string, subjectId?: string | null, projection = false) {
    const school = await this.account(tx, user, projection);
    const grants=(await classAssignmentGrants({school:sql`${school.id}`,user:sql`${user.id}`,person:sql`${school.actor.person_id}`,
      classId:sql`${classId}`,subject:sql`${subjectId??null}`,today:sql`${school.today}`,allSubjects:subjectId===undefined}).execute(tx)).rows;
    if (!grants.length) throw new ForbiddenException("Your current class assignment authority is unavailable. Ask your campus administrator to review it.");
    const section = await tx.selectFrom("class_sections").select(["id", "grade", "section", "cohort_kind", "academic_year"])
      .where("id", "=", classId).where("school_id", "=", school.id).executeTakeFirst();
    if (!section) throw new NotFoundException("This class is unavailable.");
    return { school, section, grants };
  }

  async classToday(tx: Transaction<Database>, schoolId: string, classId: string | null) {
    const now = executionNow();
    const result = (await sql<{ date: string }>`
      SELECT (${now}::timestamptz AT TIME ZONE COALESCE(home.timezone,school.timezone))::date::text AS date
      FROM class_sections section JOIN schools school ON school.id=section.school_id
      LEFT JOIN LATERAL (${primaryClassCampus(sql`school.id`,sql`section.id`,{instant:sql`${now}`})}) home ON true
      WHERE school.id=${schoolId}::uuid AND section.id=${classId}::uuid`.execute(tx)).rows[0];
    if (!result) throw new NotFoundException("This class is unavailable.");
    return result.date;
  }

  classTeachingPeriods(tx: Transaction<Database>, schoolId: string, classId: string | null, date: string) {
    return tx.selectFrom("academic_terms as term").innerJoin("class_sections as section", join => join
      .onRef("section.school_id", "=", "term.school_id").onRef("section.academic_year", "=", "term.academic_year")
      .on(sql`section.calendar_id IS NOT DISTINCT FROM term.calendar_id`))
      .where("section.school_id", "=", schoolId).where("section.id", "=", classId)
      .where("term.period_kind", "=", "teaching").where("term.starts_on", "<=", date).where("term.ends_on", ">=", date);
  }

  async family(tx: Transaction<Database>, user: AuthUser, studentId: string, source?: AssignmentSource, writing = false) {
    if (source?.context_kind === "learning_offering") return this.offeringLearner(tx, user, studentId, source, writing);
    const school = await this.account(tx, user);
    const row = (await sql<{ id: string; person_id: string; user_id: string | null; name: string; self: boolean; guardian: boolean }>`SELECT student.id,student.person_id,student.user_id,
      concat_ws(' ',person.first_name,person.last_name) AS name,
      student.user_id=${user.id}::uuid AND student.person_id=${school.actor.person_id}::uuid AND EXISTS(SELECT 1 FROM school_memberships member WHERE member.school_id=student.school_id
        AND member.user_id=${user.id}::uuid AND member.is_active AND member.role='student') AS self,
      EXISTS(SELECT 1 FROM guardian_relationships relationship JOIN parents parent ON parent.id=relationship.guardian_id
        JOIN school_memberships member ON member.school_id=relationship.school_id AND member.user_id=parent.user_id AND member.is_active AND member.role='guardian'
        JOIN guardian_school_profiles guardian_profile ON guardian_profile.school_id=relationship.school_id AND guardian_profile.guardian_id=parent.id
        WHERE relationship.school_id=student.school_id AND relationship.student_id=student.id AND parent.user_id=${user.id}::uuid
          AND guardian_profile.person_id=${school.actor.person_id}::uuid) AS guardian
      FROM students student JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
      WHERE student.school_id=${school.id}::uuid AND student.id=${studentId}::uuid`.execute(tx)).rows[0];
    if (!row || !row.self && !row.guardian) throw new ForbiddenException("This learner is not available through your current relationship.");
    if (source) {
      if (source.state !== "published" || !await tx.selectFrom("learning_assignment_audience").select("student_id")
        .where("school_id", "=", school.id).where("assignment_id", "=", source.id).where("student_id", "=", studentId).executeTakeFirst())
        throw new NotFoundException("This assignment is not part of this learner's published work.");
      // Read historical submitted work through the frozen audience; new writes require current class/term entitlement.
      if (writing && (!row.self || !(await this.currentEnrollment(tx, source, studentId))))
        throw new ForbiddenException(row.self ? "Your current class enrollment no longer allows changes. Previously submitted work remains available." : "Only the learner can save or submit their work. Guardians have read-only access to submitted work.");
    }
    return { school, student: row };
  }

  private async currentEnrollment(tx: Transaction<Database>, source: AssignmentSource, studentId: string) {
    const today = await this.classToday(tx, source.school_id, source.class_section_id);
    return tx.selectFrom("enrollments").innerJoin("academic_terms", "academic_terms.id", "enrollments.term_id")
      .select("enrollments.id").where("enrollments.student_id", "=", studentId).where("enrollments.class_section_id", "=", source.class_section_id)
      .where("enrollments.term_id", "=", source.term_id).where("enrollments.is_active", "=", true).where("enrollments.enrolled_on", "<=", today)
      .where(eb => eb.or([eb("enrollments.inactive_from", "is", null), eb("enrollments.inactive_from", ">", today)]))
      .where("academic_terms.starts_on", "<=", today).where("academic_terms.ends_on", ">=", today).executeTakeFirst();
  }

  /** Current named reviewer availability for the exact published assignments.
   * The batch uses the canonical account endpoint relation and the same
   * teaching grant predicate as the command authorizer. No grant is cached
   * across requests, assignments, school or selected execution world. */
  async workspaceReviewers(tx:Transaction<Database>,schoolId:string,assignmentIds:readonly string[],today:string,at:Date) {
    if(!assignmentIds.length)return new Set<string>();
    const grants=classAssignmentGrants({school:sql`source.school_id`,user:sql`source.reviewer_id`,person:sql`endpoint.person_id`,
      classId:sql`source.class_section_id`,subject:sql`source.subject_id`,today:sql`${today}`});
    const rows=(await sql<{id:string}>`WITH sources AS MATERIALIZED (
      SELECT id,school_id,reviewer_id,reviewer_person_id,context_kind,offering_id,class_section_id,subject_id
      FROM learning_assignments WHERE school_id=${schoolId}::uuid AND id=ANY(${assignmentIds}::uuid[]) AND state='published'
    ), endpoints AS MATERIALIZED (
      ${currentAccountEndpointsForAccounts(sql`${schoolId}`,sql`ARRAY(SELECT DISTINCT reviewer_id FROM sources)`,at)}
    ) SELECT source.id FROM sources source JOIN endpoints endpoint ON endpoint.user_id=source.reviewer_id
      WHERE CASE WHEN source.context_kind='learning_offering' THEN source.reviewer_person_id=endpoint.person_id AND
        learning_offering_person_can_teach(source.school_id,source.offering_id,source.reviewer_id,endpoint.person_id,'review',${at}::timestamptz)
      ELSE EXISTS(SELECT 1 FROM class_sections section WHERE section.id=source.class_section_id AND section.school_id=source.school_id)
        AND EXISTS(${grants}) END`.execute(tx)).rows;
    return new Set(rows.map(row=>row.id));
  }

  async reviewer(tx: Transaction<Database>, user: AuthUser, source: AssignmentSource, projection = false) {
    if (source.context_kind === "learning_offering") {
      const access = await this.offeringTeacher(tx, user, source.offering_id!, "review", projection);
      if (source.state !== "published" || source.reviewer_id !== user.id || source.reviewer_person_id !== access.school.actor.person_id)
        throw new ForbiddenException("Only the assignment's currently appointed reviewer can open submitted work.");
      return access;
    }
    const access = await this.teacher(tx, user, source.class_section_id!, source.subject_id, projection);
    if (source.state !== "published" || source.reviewer_id !== user.id) throw new ForbiddenException("Only this assignment's currently authorized reviewer can open submitted work.");
    return access;
  }

  async instructor(tx: Transaction<Database>, user: AuthUser, source: AssignmentSource) {
    if (source.context_kind !== "learning_offering") return this.teacher(tx, user, source.class_section_id!, source.subject_id);
    const access = await this.offeringTeacher(tx, user, source.offering_id!, "publish");
    if (source.author_id === user.id && source.author_person_id !== access.school.actor.person_id) throw new ForbiddenException("The assignment author person link changed.");
    return access;
  }

  async setup(tx: Transaction<Database>, user: AuthUser) {
    const school = await this.account(tx, user);
    const admin = await tx.selectFrom("school_memberships").select("id").where("school_id", "=", school.id)
      .where("user_id", "=", user.id).where("role", "=", "admin").where("is_active", "=", true).forShare().executeTakeFirst();
    if (!admin) throw new ForbiddenException("Current campus setup authority is required to appoint teaching responsibility.");
    return school;
  }

  async offeringTeacher(tx: Transaction<Database>, user: AuthUser, offeringId: string, action: "publish" | "review", projection = false) {
    const school = await this.account(tx, user, projection);
    const offering = await tx.selectFrom("learning_offerings").selectAll().where("school_id", "=", school.id).where("id", "=", offeringId).forShare().executeTakeFirst();
    if (!offering || offering.state !== "active") throw new NotFoundException("This learning offering is unavailable.");
    const grants = await tx.selectFrom("learning_offering_teaching_assignments").select(["id as source_id", "revision"])
      .where("school_id", "=", school.id).where("offering_id", "=", offeringId).where("person_id", "=", school.actor.person_id)
      .where(action === "publish" ? "can_publish" : "can_review", "=", true).where("starts_on", "<=", school.today)
      .where(eb => eb.or([eb("ends_on", "is", null), eb("ends_on", ">", school.today)])).forShare().execute();
    if (!grants.length) throw new ForbiddenException("Your current teaching appointment is unavailable for this offering.");
    return { school, offering, grants: grants.map(grant => ({ ...grant, subject_id: null })) };
  }

  async personSelf(tx: Transaction<Database>, user: AuthUser, personId: string) {
    const school = await this.account(tx, user);
    if (school.actor.person_id !== personId) throw new ForbiddenException("Open your own learning context.");
    const person = await tx.selectFrom("school_people").select(["id", "first_name", "last_name"]).where("school_id", "=", school.id).where("id", "=", personId).executeTakeFirst();
    if (!person) throw new NotFoundException("Learner unavailable.");
    return { school, student: { id: person.id, person_id: person.id, user_id: user.id, name: `${person.first_name} ${person.last_name}`.trim(), self: true, guardian: false } };
  }

  private async offeringLearner(tx: Transaction<Database>, user: AuthUser, personId: string, source: AssignmentSource, writing: boolean) {
    const access = await this.personSelf(tx, user, personId);
    const audience = await tx.selectFrom("learning_assignment_audience").select(["offering_enrollment_id", "learner_id"])
      .where("school_id", "=", source.school_id).where("assignment_id", "=", source.id).where("person_id", "=", personId).executeTakeFirst();
    if (source.state !== "published" || !audience) throw new NotFoundException("This assignment is not part of your published work.");
    if (writing) {
      // Match setup's offering -> registration lock order. Publication and writes
      // linearize before an exact registration end, without restoring old rights.
      const offering = await tx.selectFrom("learning_offerings").select("state").where("school_id", "=", source.school_id).where("id", "=", source.offering_id!).forShare().executeTakeFirst();
      if (offering?.state !== "active") throw new ForbiddenException("This learning group no longer permits changes. Submitted history remains available.");
      const registration = await tx.selectFrom("learning_offering_enrollments").select("id").where("id", "=", audience.offering_enrollment_id!)
        .where("school_id", "=", source.school_id).where("offering_id", "=", source.offering_id!).where("person_id", "=", personId)
        .where("starts_on", "<=", access.school.today).where(eb => eb.or([eb("ends_on", "is", null), eb("ends_on", ">", access.school.today)])).forShare().executeTakeFirst();
      if (!registration) throw new ForbiddenException("The original offering enrollment no longer permits changes. Submitted history remains available; rejoining does not reopen this assignment.");
    }
    return access;
  }

  async source(tx: Transaction<Database>, user: AuthUser, id: string, lock: boolean | "share" = false) {
    const school = await this.account(tx, user);
    let query = tx.selectFrom("learning_assignments").selectAll().where("school_id", "=", school.id).where("id", "=", id);
    if (lock === "share") query = query.forShare();
    else if (lock) query = query.forUpdate();
    const source = await query.executeTakeFirst();
    if (!source) throw new NotFoundException("Assignment unavailable.");
    return source;
  }
}
