import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { requireIsolatedTestDatabaseUrl } from "./test-database.js";

const enabled = process.env.TEST_DATABASE_ISOLATED === "true";
const pool = new Pool({
  connectionString: enabled ? requireIsolatedTestDatabaseUrl(process.env.DATABASE_URL) : "postgresql://invalid.invalid/calendar_identity_test",
  max: 1,
});
const migration = await readFile(new URL("../migrations/353_academic_calendar_identity.sql", import.meta.url), "utf8");
afterAll(() => pool.end());

describe.runIf(enabled)("Scoped calendar identity upgrade", () => {
  it("preserves legacy IDs, year spelling, revisions and references while separating equal period names", async () => {
    const db = await pool.connect();
    const schema = `calendar_upgrade_${randomUUID().replaceAll("-", "")}`;
    const [school, otherSchool, term, section, calendar, foreignCalendar] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;
    try {
      await db.query("BEGIN");
      await db.query(`CREATE SCHEMA "${schema}"; SET LOCAL search_path="${schema}",public;
        CREATE TABLE schools(id uuid PRIMARY KEY);
        CREATE TABLE academic_terms(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), school_id uuid NOT NULL REFERENCES schools,
          academic_year text NOT NULL, name text NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL, revision integer NOT NULL DEFAULT 1,
          UNIQUE(school_id,academic_year,name));
        CREATE TABLE class_sections(id uuid PRIMARY KEY, school_id uuid NOT NULL REFERENCES schools,
          academic_year text NOT NULL, grade text NOT NULL, section text NOT NULL, planning_term_id uuid REFERENCES academic_terms,
          UNIQUE(school_id,academic_year,grade,section));
        CREATE TABLE issued_reports(term_id uuid REFERENCES academic_terms, section_id uuid REFERENCES class_sections, label text NOT NULL);`);
      await db.query("INSERT INTO schools VALUES ($1),($2)", [school, otherSchool]);
      await db.query("INSERT INTO academic_terms VALUES ($1,$2,'2027–28','Semester 1','2027-08-01','2027-12-01',7)", [term, school]);
      await db.query("INSERT INTO class_sections VALUES ($1,$2,'2027–28','Year 8','B',$3)", [section, school, term]);
      await db.query("INSERT INTO issued_reports VALUES ($1,$2,'Original issued title')", [term, section]);
      await db.query(migration.replace("SET search_path=public", `SET search_path="${schema}",public`));

      expect((await db.query("SELECT id,academic_year,revision,calendar_id,period_kind FROM academic_terms")).rows)
        .toEqual([{ id: term, academic_year: "2027–28", revision: 7, calendar_id: null, period_kind: "teaching" }]);
      expect((await db.query("SELECT term_id,section_id,label FROM issued_reports")).rows)
        .toEqual([{ term_id: term, section_id: section, label: "Original issued title" }]);
      await db.query("INSERT INTO academic_calendars(school_id,id,name) VALUES ($1,$2,'Faculty'),($3,$4,'Foreign faculty')",
        [school, calendar, otherSchool, foreignCalendar]);
      const insert = (scope: string | null, purpose = "teaching") => db.query(`INSERT INTO academic_terms
        (school_id,academic_year,name,starts_on,ends_on,calendar_id,period_kind)
        VALUES ($1,'2027–28','Semester 1','2027-09-01','2027-12-25',$2,$3)`, [school, scope, purpose]);
      await insert(calendar);
      await insert(calendar, "grading");
      const candidates = await db.query("SELECT term_id FROM academic_class_teaching_period_candidates($1,$2,'2027-09-11')", [school, section]);
      expect(candidates.rows).toEqual([{ term_id: term }]);
      for (const [scope, constraint] of [[null, "academic_terms_school_id_academic_year_name_key"],
        [calendar, "academic_terms_scoped_period_name_key"], [foreignCalendar, "academic_terms_calendar_fk"]] as const) {
        await db.query("SAVEPOINT invalid_calendar_term");
        await expect(insert(scope)).rejects.toMatchObject({ constraint });
        await db.query("ROLLBACK TO SAVEPOINT invalid_calendar_term");
        await db.query("RELEASE SAVEPOINT invalid_calendar_term");
      }
      expect((await db.query("SELECT count(*)::int AS count FROM academic_terms")).rows[0]).toEqual({ count: 3 });
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  });
});
