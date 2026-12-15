import { sql } from 'kysely';

export function accountDisplayName(account: string, fallback: string, usernameFallback = false) {
  const given = sql.ref(`${account}.first_name`), family = sql.ref(`${account}.last_name`);
  const username = usernameFallback ? sql`NULLIF(btrim(${sql.ref(`${account}.username`)}),'')` : sql`NULL`;
  return sql<string>`COALESCE(NULLIF(btrim(concat_ws(' ',${given},${family})),''),${username},${fallback})`;
}
