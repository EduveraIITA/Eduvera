import { ConflictException } from "@nestjs/common";
import { sql, type Transaction } from "kysely";
import type { Database } from "../database/types.js";

type Scope = { schoolId: string; actorId: string; domain: "setup" | "loan" | "item" | "dining"; id: string };
type State = "committed" | "discarded";
type Tx = Transaction<Database>;

const auditTarget = (scope: Scope) => `retained_${scope.domain}_write`;

/** Both admission and discard hold this lock until their transaction finishes. */
export async function retainedWriteState(tx: Tx, scope: Scope): Promise<State | null> {
  const { schoolId, actorId, domain, id } = scope;
  await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`retained-write:${domain}:${schoolId}:${actorId}:${id}`},0))`.execute(tx);
  const row = await tx.selectFrom("institution_setup_audits").select("action")
    .where("school_id", "=", schoolId).where("actor_id", "=", actorId).where("target_id", "=", id)
    .where("target_type", "=", auditTarget(scope)).executeTakeFirst();
  if (row?.action === "retained_write.committed") return "committed";
  if (row?.action === "retained_write.discarded") return "discarded";
  return null;
}

export async function recordRetainedWrite(tx: Tx, scope: Scope, state: State) {
  await tx.insertInto("institution_setup_audits").values({
    school_id: scope.schoolId, actor_id: scope.actorId, target_id: scope.id,
    target_type: auditTarget(scope), action: `retained_write.${state}`, metadata: {},
  }).execute();
}

/** Keyed operations already keep their accepted result in the domain journal. */
export async function preventDiscardedWrite(tx: Tx, scope: Scope) {
  if (await retainedWriteState(tx, scope) === "discarded") {
    throw new ConflictException({ code: "retained_write_discarded", message: "This exact request was discarded. Review the current record before starting a new one." });
  }
}
