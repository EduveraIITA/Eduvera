import { sql, type RawBuilder } from "kysely";

/** Inheritance is a retained revision with null dates. Select the latest
 * revision before testing its dates so a reset cannot revive an old override. */
export function latestCampusTermDates(school: RawBuilder<unknown>, term: RawBuilder<unknown>, campus: RawBuilder<unknown>) {
  return sql`
    SELECT starts_on, ends_on FROM campus_term_window_revisions revision
    WHERE revision.school_id=${school} AND revision.term_id=${term} AND revision.campus_id=${campus}
    ORDER BY revision.revision DESC LIMIT 1`;
}
