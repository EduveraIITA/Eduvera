import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, PreconditionFailedException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import { z } from "zod";
import type { AcademicProgrammeCatalogue, AcademicProgrammeReceipt } from "../../../packages/contracts/src/wire/features/learning/programmeApi.js";
import { executionNow } from "../campus-model-core/execution-time.runtime.js";
import type { Database } from "../database/types.js";
import { canonicalPresentationLocale, presentationFormatLocale, scopedInstitutionTerminology, retainedInstitutionTerminology } from "../common/institution-presentation.contracts.js";
import { namedAcademicCalendarOptions, validateNamedCalendarDefault } from "../common/academic-teaching-periods.js";
import { academicCalendarDefaultChange, calendarDefaultsOn, calendarDefaultWrite } from "../common/academic-calendar-default.js";

const inputSchema = z.object({
  request_id: z.uuid(),
  expected_revision: z.number().int().nonnegative(),
  code: z.string().trim().toUpperCase().min(2).max(80),
  name: z.string().trim().min(2).max(120),
  award: z.string().trim().max(100),
  department_id: z.uuid().nullable(),
  terminology: scopedInstitutionTerminology.optional(),
  format_locale: presentationFormatLocale.nullable().optional(),
  default_calendar_id: z.uuid().nullable().optional(),
  calendar_default_change: academicCalendarDefaultChange,
}).strict();

async function programmeRows(tx: Transaction<Database>, schoolId: string, now = executionNow()) {
  const result = await sql<AcademicProgrammeCatalogue["programmes"][number] & {
    default_calendar_id: string | null; next_calendar_id: string | null; calendar_change_on: string | null; calendar_change_at: Date | null;
  }>`
    SELECT programme.school_id,programme.id,programme.code,programme.name,programme.award,
      programme.revision,programme.department_id,programme.terminology,programme.format_locale,
      programme.default_calendar_id,programme.next_calendar_id,programme.calendar_change_on::text,
      programme.calendar_change_at,department.name AS department_name
    FROM academic_programmes programme
    LEFT JOIN organization_nodes department ON department.id=programme.department_id AND department.school_id=programme.school_id
    WHERE programme.school_id=${schoolId}::uuid ORDER BY programme.name,programme.id`.execute(tx);
  return result.rows.map(programme => calendarDefaultsOn(programme, now));
}

export async function readAcademicProgrammes(tx: Transaction<Database>, schoolId: string, includeIntake: boolean): Promise<AcademicProgrammeCatalogue> {
  const now = executionNow();
  const programmes = await programmeRows(tx, schoolId, now);
  const departments = (await sql<{ id: string; name: string }>`SELECT id,name FROM organization_nodes
    WHERE school_id=${schoolId}::uuid AND kind='department' ORDER BY name,id`.execute(tx)).rows;
  return { school_id: schoolId, programmes, departments, named_calendars: await namedAcademicCalendarOptions(tx, schoolId),
    supports_scheduled_calendar_defaults: true,
    supports_programme_terminology: true, supports_programme_format_locale: true,
    ...(includeIntake ? { intake_references: await intakeReferences(tx, schoolId, now) } : {}) };
}

async function intakeReferences(tx: Transaction<Database>, schoolId: string, now: Date): Promise<NonNullable<AcademicProgrammeCatalogue['intake_references']>> {
  const campuses = await tx.selectFrom('institution_campuses')
    .select(['id','name','default_calendar_id','next_calendar_id','calendar_change_on','calendar_change_at'])
    .where('school_id','=',schoolId).where('status','=','active').orderBy('name').orderBy('id').execute();
  const periods = await tx.selectFrom('academic_terms as period').innerJoin('academic_calendars as calendar', join => join
    .onRef('period.calendar_id','=','calendar.id').onRef('period.school_id','=','calendar.school_id'))
    .select(['period.id','period.name','period.academic_year','period.starts_on','period.ends_on',
      'period.revision','calendar.id as calendar_id','calendar.name as calendar_name'])
    .where('period.school_id','=',schoolId).where('period.period_kind','=','intake').where('period.is_active','=',true)
    .orderBy('period.starts_on','desc').orderBy('period.id').execute();
  return { campuses: campuses.map(campus => ({ id:campus.id, name:campus.name,
    default_calendar_id:calendarDefaultsOn(campus,now).default_calendar_id })), periods };
}

export async function academicProgrammeOptions(tx: Transaction<Database>, schoolId: string) {
  return (await programmeRows(tx, schoolId)).map(({ id, code, name, award, department_name, terminology, format_locale, default_calendar_id }) => ({
    id, code, name, award, department_name, default_calendar_id, terminology: retainedInstitutionTerminology(terminology), format_locale: canonicalPresentationLocale(format_locale),
  }));
}

export async function saveAcademicProgramme(tx: Transaction<Database>, schoolId: string, id: string, actor: string, timezone: string, body: unknown) {
  const input = inputSchema.parse(body);
  const { request_id, expected_revision, ...fields } = input;
  const hash = createHash("sha256").update(JSON.stringify({ id, expected_revision, ...fields })).digest("hex");
  // Organization uses the same lock before changing department identity.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`organization:${schoolId}`},0))`.execute(tx);
  const prior = await tx.selectFrom("academic_programme_commands").select(["request_hash", "result"])
    .where("school_id", "=", schoolId).where("actor_id", "=", actor).where("request_id", "=", request_id).executeTakeFirst();
  if (prior) {
    if (prior.request_hash !== hash) throw new ConflictException("This save key already belongs to a different programme change.");
    return prior.result;
  }
  const before = await tx.selectFrom("academic_programmes").select(["code", "name", "award", "department_id", "revision", "terminology", "format_locale", "default_calendar_id",
    "next_calendar_id", "calendar_change_on", "calendar_change_at"])
    .where("school_id", "=", schoolId).where("id", "=", id).forUpdate().executeTakeFirst();
  if ((before?.revision ?? 0) !== expected_revision) throw new PreconditionFailedException("The programme changed. Reload its current details before saving.");
  if (before && before.code !== fields.code) throw new BadRequestException("The programme code stays fixed for courses and reports.");
  await validateNamedCalendarDefault(tx, schoolId, fields.default_calendar_id);
  await validateNamedCalendarDefault(tx, schoolId, fields.calendar_default_change?.calendar_id);
  if (fields.department_id && !(await sql`SELECT id FROM organization_nodes WHERE school_id=${schoolId}::uuid
    AND id=${fields.department_id}::uuid AND kind='department' FOR SHARE`.execute(tx)).rows.length) {
    throw new BadRequestException("Choose a department from this institution.");
  }
  if (!before && await tx.selectFrom("academic_programmes").select("id").where("school_id", "=", schoolId).where("code", "=", fields.code).executeTakeFirst()) {
    throw new BadRequestException("A programme already uses this code.");
  }
  const { default_calendar_id, calendar_default_change, ...values } = fields;
  const now = executionNow();
  const calendar = await calendarDefaultWrite(tx, before, timezone, default_calendar_id, calendar_default_change, now);
  const update = { ...values, ...calendar, revision: expected_revision + 1, updated_by: actor, updated_at: now };
  const saved = before ? await tx.updateTable("academic_programmes").set(update).where("school_id", "=", schoolId).where("id", "=", id)
    .returningAll().executeTakeFirstOrThrow() : await tx.insertInto("academic_programmes").values({ school_id: schoolId, id, ...update })
      .returningAll().executeTakeFirstOrThrow();
  const effective = calendarDefaultsOn(saved, now);
  const result: AcademicProgrammeReceipt = { school_id: schoolId, id, request_id, ...values, revision: update.revision,
    terminology: retainedInstitutionTerminology(saved.terminology), format_locale: canonicalPresentationLocale(saved.format_locale),
    default_calendar_id: effective.default_calendar_id, calendar_default_change: effective.calendar_default_change };
  await tx.insertInto("academic_programme_commands").values({ school_id: schoolId, actor_id: actor, request_id,
    request_hash: hash, result }).execute();
  await tx.insertInto("audit_events").values({ school_id: schoolId, actor_id: actor, action: "academic_programme.saved",
    target_type: "academic_programme", target_id: id, request_id, ip_hash: null,
    metadata: { before: before ?? null, after: result, calendar_change_at: saved.calendar_change_at } }).execute();
  return result;
}
