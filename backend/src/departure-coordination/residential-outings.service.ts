import { resolveWorkspaceReadActor, workspaceReadInstitutionPermission } from "../campus-model-core/workspace-read-authority.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { z } from 'zod';
import type { ResidentialOuting, ResidentialOutingFamily, ResidentialOutingReceipt, ResidentialOutingState } from '../../../packages/contracts/src/wire/features/departure/residential-outings.js';
import { executionEnvironmentStorage, executionNow } from '../campus-model-core/execution-time.runtime.js';
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from '../campus-model-core/human-agent-identity.port.js';
import type { AuthUser } from '../common/request.js';
import { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';
import { DepartureCoordinationService } from './departure-coordination.service.js';
import { hasScopedSchoolPermission, institutionSchoolPermission } from '../roles/authorization.js';

type Tx = Transaction<Database>;
const uuid = z.uuid();
const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const requestSchema = z.object({
  command_id: uuid, student_id: uuid, authority_id: uuid,
  pickup_from: instant, pickup_until: instant, return_by: instant,
  destination: z.string().trim().min(3).max(300), reason: z.string().trim().min(3).max(500),
}).strict();
const decisionSchema = z.object({
  command_id: uuid, expected_revision: z.number().int().positive(),
  decision: z.enum(['approve', 'decline', 'withdraw', 'cancel']),
  note: z.string().trim().min(3).max(500),
}).strict();
type Request = z.infer<typeof requestSchema>;
type Stay = { id: string; coordinator_person_id: string; planned_ends_at: Date };
type Source = {
  id: string; student_id: string; stay_id: string; authority_id: string; guardian_user_id: string;
  pickup_from: Date; pickup_until: Date; return_by: Date; state: ResidentialOutingState; revision: number;
};

function inputHash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

@Injectable()
export class ResidentialOutingsService {
  constructor(
    private readonly db: DatabaseService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities: HumanAgentIdentityPort,
    private readonly departure: DepartureCoordinationService,
  ) {}

  private scope(user: AuthUser, school: string) {
    uuid.parse(school);
    const environment = executionEnvironmentStorage.getStore();
    if (!user.is_active || user.active_school_id !== school || (environment && environment.institution_id !== school)) {
      throw new ForbiddenException('Choose the institution that owns this outing.');
    }
  }

  private async lock(tx: Tx, school: string) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`departure:${school}`},0))`.execute(tx);
  }

  private async guardian(tx: Tx, school: string, learner: string, actor: string) {
    const link = await sql`SELECT g.id FROM guardian_relationships g
      JOIN parents p ON p.id=g.guardian_id
      JOIN school_memberships m ON m.school_id=g.school_id AND m.user_id=p.user_id AND m.role='guardian' AND m.is_active
      JOIN users u ON u.id=p.user_id AND u.is_active
      WHERE g.school_id=${school}::uuid AND g.student_id=${learner}::uuid AND p.user_id=${actor}::uuid`.execute(tx);
    if (!link.rows.length) throw new ForbiddenException('This learner is unavailable to your account.');
  }

  private async occupiedStay(tx: Tx, school: string, learner: string) {
    const stays = await sql<Stay>`SELECT stay.id, stay.coordinator_person_id, stay.planned_ends_at
      FROM accommodation_stays stay
      JOIN students learner ON learner.school_id=stay.school_id AND learner.person_id=stay.resident_person_id
      WHERE stay.school_id=${school}::uuid AND learner.id=${learner}::uuid AND stay.state='accepted'
        AND stay.actual_move_in_at<=${executionNow()} AND stay.actual_move_out_at IS NULL
      LIMIT 2 FOR UPDATE OF stay`.execute(tx);
    if (stays.rows.length > 1) throw new ConflictException('The current residential stay needs review.');
    return stays.rows[0];
  }

  private async authorities(tx: Tx, school: string, learner: string, actor: string, start: string, until: string) {
    const result = await sql<{ id: string; label: string }>`SELECT a.id, trim(concat_ws(' ',person.first_name,person.last_name)) label
      FROM departure_collection_authorities a
      JOIN guardian_relationships g ON g.id=a.guardian_relationship_id AND g.school_id=a.school_id AND g.student_id=a.student_id
      JOIN parents p ON p.id=g.guardian_id
      JOIN school_memberships m ON m.school_id=a.school_id AND m.user_id=p.user_id AND m.role='guardian' AND m.is_active
      JOIN users u ON u.id=p.user_id AND u.is_active
      JOIN guardian_school_profiles gp ON gp.guardian_id=g.guardian_id AND gp.school_id=a.school_id
      JOIN school_people person ON person.id=gp.person_id AND person.school_id=a.school_id
      JOIN schools school ON school.id=a.school_id
      LEFT JOIN departure_policies policy ON policy.school_id=a.school_id
      WHERE a.school_id=${school}::uuid AND a.student_id=${learner}::uuid AND p.user_id=${actor}::uuid
        AND a.status='active' AND a.valid_from <= (${start}::timestamptz AT TIME ZONE school.timezone)::date
        AND COALESCE(a.valid_until,'infinity'::date) >= (${until}::timestamptz AT TIME ZONE school.timezone)::date
        AND COALESCE(policy.enabled,true) AND (policy.enabled_modes IS NULL OR 'guardian_pickup'=ANY(policy.enabled_modes))
      ORDER BY a.valid_from DESC, a.id LIMIT 20`.execute(tx);
    return result.rows;
  }

  private async tz(tx: Tx, school: string) {
    return (await tx.selectFrom('schools').select('timezone').where('id', '=', school).executeTakeFirstOrThrow()).timezone;
  }

  private async validateWindow(tx: Tx, school: string, stay: Stay, request: Request) {
    const from = Date.parse(request.pickup_from), until = Date.parse(request.pickup_until), due = Date.parse(request.return_by);
    if (until <= executionNow().getTime() || from >= until || until > due || due > new Date(stay.planned_ends_at).getTime()) {
      throw new BadRequestException('Enter an upcoming pickup window and a return time within the current stay.');
    }
    const { same_day } = (await sql<{ same_day: boolean }>`SELECT
      (${request.pickup_from}::timestamptz AT TIME ZONE timezone)::date =
      ((${request.pickup_until}::timestamptz - interval '1 millisecond') AT TIME ZONE timezone)::date same_day
      FROM schools WHERE id=${school}::uuid`.execute(tx)).rows[0]!;
    if (!same_day) throw new BadRequestException('Keep the pickup window on one campus date. The return can be on another day.');
  }

  private async coordinator(tx: Tx, user: AuthUser, school: string, lock = false, projection = false) {
    const access = await (projection ? workspaceReadInstitutionPermission : institutionSchoolPermission)(tx, user, school, 'accommodation.manage', lock);
    const endpoint = await (projection ? resolveWorkspaceReadActor(this.identities, tx, { school_id: school, user_id: user.id, at: executionNow().toISOString() }) : this.identities.resolveAccountEndpoint(tx, { school_id: school, user_id: user.id, at: executionNow().toISOString() }));
    if (!endpoint.acting || !endpoint.person_id) throw new ForbiddenException('Current residential staff identity is required.');
    return { personId: endpoint.person_id, administrator: access.role === 'admin' };
  }

  private async previous(tx: Tx, school: string, actor: string, command: string, hash: string) {
    const row = (await sql<ResidentialOutingReceipt & { actor_user_id: string; input_hash: string }>`
      SELECT outing_id id, state, revision, actor_user_id, input_hash FROM residential_outing_receipts
      WHERE school_id=${school}::uuid AND command_id=${command}::uuid`.execute(tx)).rows[0];
    if (!row) return null;
    if (row.actor_user_id !== actor || row.input_hash !== hash) throw new ConflictException('This command reference already belongs to another action.');
    return { id: row.id, state: row.state, revision: row.revision, command_id: command };
  }

  private async receipt(tx: Tx, school: string, actor: string, command: string, hash: string, result: ResidentialOutingReceipt) {
    await sql`INSERT INTO residential_outing_receipts
      (school_id,command_id,outing_id,actor_user_id,input_hash,revision,state,recorded_at)
      VALUES(${school}::uuid,${command}::uuid,${result.id}::uuid,${actor}::uuid,${hash},${result.revision},${result.state},${executionNow()})`.execute(tx);
    return { ...result, command_id: command };
  }

  private async read(tx: Tx, school: string, predicate: ReturnType<typeof sql>) {
    return (await sql<ResidentialOuting>`SELECT o.id, o.student_id, o.stay_id, o.authority_id,
      trim(concat_ws(' ',person.first_name,person.last_name)) student_name, school.timezone,
      o.pickup_from, o.pickup_until, o.return_by, o.destination, o.reason, o.state, o.revision,
      o.decision_note, o.departed_at, o.returned_at, o.pickup_plan_id,
      o.state='away' AND o.return_by<${executionNow()} overdue
      FROM residential_outings o JOIN accommodation_stays stay ON stay.id=o.stay_id AND stay.school_id=o.school_id
      JOIN students learner ON learner.id=o.student_id AND learner.school_id=o.school_id
      JOIN school_people person ON person.id=learner.person_id AND person.school_id=o.school_id
      JOIN schools school ON school.id=o.school_id
      WHERE o.school_id=${school}::uuid AND (${predicate})
      ORDER BY (o.state='away' AND o.return_by<${executionNow()}) DESC,
        (o.state IN ('submitted','approved','away')) DESC, o.pickup_from DESC, o.id LIMIT 40`.execute(tx)).rows;
  }

  async family(user: AuthUser, school: string, learner: string, proposedPickup?: string, outingId?: string): Promise<ResidentialOutingFamily> {
    this.scope(user, school);
    uuid.parse(learner);
    if (outingId !== undefined) uuid.parse(outingId);
    const start = proposedPickup ? instant.parse(proposedPickup) : executionNow().toISOString();
    return this.db.transaction().execute(async tx => {
      await this.guardian(tx, school, learner, user.id);
      const stay = await this.occupiedStay(tx, school, learner);
      const authorities = stay ? await this.authorities(tx, school, learner, user.id, start, start) : [];
      return {
        can_request: !!stay,
        timezone: await this.tz(tx, school),
        authorities,
        outings: await this.read(tx, school, sql`o.student_id=${learner}::uuid AND o.guardian_user_id=${user.id}::uuid
          ${outingId ? sql`AND o.id=${outingId}::uuid` : sql``}`),
      };
    });
  }

  async reviewQueue(user: AuthUser, school: string, outingId?: string) {
    this.scope(user, school);
    if (outingId !== undefined) uuid.parse(outingId);
    return this.db.transaction().execute(async tx => {
      const actor = await this.coordinator(tx, user, school);
      const canPrepare = await hasScopedSchoolPermission(tx, user.id, school, 'departure.manage', 'institution', school);
      const rows = await this.read(tx, school, sql`(stay.coordinator_person_id=${actor.personId}::uuid OR ${actor.administrator})
        ${outingId ? sql`AND o.id=${outingId}::uuid` : sql``}`);
      return rows.map(outing => ({
        ...outing,
        ...(canPrepare && outing.state === 'approved' ? {
          pickup_href: `/areas/departure/manage?section=pickup&residential_outing=${outing.id}`,
        } : {}),
      }));
    });
  }

  /** Active requests and plans, scoped to the actual requester or a staff
   * member permitted to decide. Work must not read a truncated history page. */
  async workspaceObligations(user: AuthUser, school: string, campusId?: string) {
    try {
      this.scope(user, school);
      return await this.db.transaction().execute(async tx => {
        const actor = await this.coordinator(tx,user,school,false,true).catch(error => {
          if (error instanceof ForbiddenException) return null;
          throw error;
        });
        const at=executionNow();
        const rows=(await sql<{ id:string;revision:number;student_id:string;student_name:string;guardian_user_id:string;
          coordinator_person_id:string;pickup_from:Date;pickup_until:Date;return_by:Date;state:'submitted'|'approved'|'away';
          timezone:string;created_at:Date;family_access:boolean }>`WITH visible AS (
          SELECT o.id,o.revision,o.student_id,trim(concat_ws(' ',person.first_name,person.last_name)) student_name,
            o.guardian_user_id,stay.coordinator_person_id,o.pickup_from,o.pickup_until,o.return_by,o.state,school.timezone,o.created_at,
            EXISTS(SELECT 1 FROM guardian_relationships g JOIN parents p ON p.id=g.guardian_id
              JOIN school_memberships m ON m.school_id=g.school_id AND m.user_id=p.user_id AND m.role='guardian' AND m.is_active
              JOIN users u ON u.id=p.user_id AND u.is_active WHERE g.school_id=o.school_id AND g.student_id=o.student_id AND p.user_id=${user.id}::uuid
                AND o.guardian_user_id=p.user_id) family_access
          FROM residential_outings o JOIN accommodation_stays stay ON stay.school_id=o.school_id AND stay.id=o.stay_id
            JOIN accommodation_rooms room ON room.school_id=stay.school_id AND room.id=stay.room_id
            JOIN campus_spaces space ON space.school_id=room.school_id AND space.id=room.space_id
            JOIN students learner ON learner.school_id=o.school_id AND learner.id=o.student_id
            JOIN school_people person ON person.school_id=learner.school_id AND person.id=learner.person_id
            JOIN schools school ON school.id=o.school_id
          WHERE o.school_id=${school}::uuid AND o.state IN('submitted','approved','away')
            AND (${campusId ?? null}::uuid IS NULL OR space.campus_id=${campusId ?? null}::uuid)
        ) SELECT * FROM visible WHERE family_access OR (${Boolean(actor)} AND guardian_user_id<>${user.id}::uuid
          AND (${actor?.administrator ?? false} OR coordinator_person_id=${actor?.personId ?? null}::uuid))
          ORDER BY pickup_from,id`.execute(tx)).rows;
        return rows.map(row=>({id:row.id,revision:row.revision,student_id:row.student_id,student_name:row.student_name,
          pickup_from:row.pickup_from.toISOString(),pickup_until:row.pickup_until.toISOString(),return_by:row.return_by.toISOString(),
          state:row.state,timezone:row.timezone,created_at:row.created_at.toISOString(),family:row.family_access,
          overdue:row.state==='away'&&row.return_by<at,
          href:row.family_access?`/areas/departure/plan?scope=dependent&student_id=${encodeURIComponent(row.student_id)}&outing=${encodeURIComponent(row.id)}`
            :`/areas/accommodation?outing=${encodeURIComponent(row.id)}`}));
      });
    } catch(error) { if(error instanceof ForbiddenException)return [];throw error; }
  }

  async request(user: AuthUser, school: string, body: unknown) {
    this.scope(user, school);
    const input = requestSchema.parse(body), hash = inputHash(['request', input]);
    return this.db.transaction().execute(async tx => {
      await this.lock(tx, school);
      await this.guardian(tx, school, input.student_id, user.id);
      const replay = await this.previous(tx, school, user.id, input.command_id, hash);
      if (replay) return replay;
      const stay = await this.occupiedStay(tx, school, input.student_id);
      if (!stay) throw new ConflictException('A current occupied residential stay is required.');
      await this.validateWindow(tx, school, stay, input);
      const authorities = await this.authorities(tx, school, input.student_id, user.id, input.pickup_from,
        new Date(Date.parse(input.pickup_until) - 1).toISOString());
      if (!authorities.some(item => item.id === input.authority_id)) throw new ForbiddenException('Current collection authority for this guardian and pickup date is required.');
      const overlap = (await sql`SELECT id FROM residential_outings
        WHERE school_id=${school}::uuid AND student_id=${input.student_id}::uuid
          AND state IN ('submitted','approved','away')
          AND (state='away' OR pickup_from < ${input.return_by}::timestamptz AND return_by > ${input.pickup_from}::timestamptz)
        LIMIT 1`.execute(tx)).rows.length;
      if (overlap) throw new ConflictException('An open outing overlaps the proposed dates.');
      const now = executionNow();
      const result = (await sql<ResidentialOutingReceipt>`INSERT INTO residential_outings
        (school_id,stay_id,student_id,authority_id,guardian_user_id,pickup_from,pickup_until,return_by,destination,reason,state,revision,created_at,updated_at)
        VALUES(${school}::uuid,${stay.id}::uuid,${input.student_id}::uuid,${input.authority_id}::uuid,${user.id}::uuid,
          ${input.pickup_from}::timestamptz,${input.pickup_until}::timestamptz,${input.return_by}::timestamptz,
          ${input.destination},${input.reason},'submitted',1,${now},${now})
        RETURNING id,revision,state`.execute(tx)).rows[0]!;
      return this.receipt(tx, school, user.id, input.command_id, hash, result);
    });
  }

  async decide(user: AuthUser, school: string, id: string, body: unknown) {
    this.scope(user, school);
    uuid.parse(id);
    const input = decisionSchema.parse(body), hash = inputHash(['decision', id, input]);
    return this.db.transaction().execute(async tx => {
      await this.lock(tx, school);
      const outing = (await sql<Source & { coordinator_person_id: string }>`SELECT o.*, stay.coordinator_person_id
        FROM residential_outings o JOIN accommodation_stays stay ON stay.id=o.stay_id AND stay.school_id=o.school_id
        WHERE o.school_id=${school}::uuid AND o.id=${id}::uuid FOR UPDATE OF o`.execute(tx)).rows[0];
      if (!outing) throw new NotFoundException('Outing is unavailable.');
      if (input.decision === 'withdraw') {
        await this.guardian(tx, school, outing.student_id, user.id);
        if (outing.guardian_user_id !== user.id) throw new ForbiddenException('Only the requesting guardian can withdraw this outing.');
      } else {
        const actor = await this.coordinator(tx, user, school, true);
        if (!actor.administrator && actor.personId !== outing.coordinator_person_id) {
          throw new ForbiddenException('The stay coordinator must review this outing.');
        }
        if (outing.guardian_user_id === user.id) throw new ForbiddenException('The requester cannot review their own outing.');
      }
      const replay = await this.previous(tx, school, user.id, input.command_id, hash);
      if (replay) return replay;
      if (outing.revision !== input.expected_revision) throw new ConflictException('The outing changed. Reload it before continuing.');
      const decisions = {
        approve: { from: 'submitted', to: 'approved' },
        decline: { from: 'submitted', to: 'declined' },
        withdraw: { from: 'submitted', to: 'withdrawn' },
        cancel: { from: 'approved', to: 'cancelled' },
      } as const;
      const decision = decisions[input.decision];
      if (outing.state !== decision.from) throw new ConflictException('That decision is unavailable for the current outing state.');
      if (input.decision === 'approve') {
        const stay = await this.occupiedStay(tx, school, outing.student_id);
        if (!stay || stay.id !== outing.stay_id || outing.return_by.getTime() > stay.planned_ends_at.getTime() ||
            outing.pickup_until.getTime() <= executionNow().getTime()) {
          throw new ConflictException('The original stay or pickup window is no longer current.');
        }
        const allowed = await this.authorities(tx, school, outing.student_id, outing.guardian_user_id,
          outing.pickup_from.toISOString(), new Date(outing.pickup_until.getTime() - 1).toISOString());
        if (!allowed.some(item => item.id === outing.authority_id)) throw new ForbiddenException('The collecting guardian is no longer authorized.');
      }
      const now = executionNow();
      const result = (await sql<ResidentialOutingReceipt>`UPDATE residential_outings
        SET state=${decision.to},revision=revision+1,decided_by=${user.id}::uuid,decision_note=${input.note},decided_at=${now},updated_at=${now}
        WHERE id=${id}::uuid AND school_id=${school}::uuid RETURNING id,revision,state`.execute(tx)).rows[0]!;
      if (input.decision === 'cancel') await this.departure.cancelDerivedResidentialPickup(tx,user,school,id);
      return this.receipt(tx, school, user.id, input.command_id, hash, result);
    });
  }
}
