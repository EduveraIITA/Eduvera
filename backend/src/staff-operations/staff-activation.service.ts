import { BadRequestException, ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import type { AuthUser } from "../common/request.js";
import { DatabaseService } from "../database/database.service.js";
import { AccessRolesService, roleAssignmentInput } from "../roles/access-roles.service.js";
import { StaffOperationsService } from "./staff-operations.service.js";

const setupInput = z.strictObject({
  command_id: z.uuid(),
  expected_revision: z.number().int().positive(),
  completed_check_ids: z.array(z.uuid()).min(1).max(5),
  assignment: roleAssignmentInput.omit({ staff_profile_id: true }).extend({ expected_role_revision: z.number().int().positive() }),
});

@Injectable()
export class StaffActivationService {
  constructor(private readonly db: DatabaseService, private readonly staff: StaffOperationsService, private readonly roles: AccessRolesService) {}

  async activateWithRole(user: AuthUser, schoolId: string, profileId: string, body: unknown) {
    z.uuid().parse(profileId);
    const input = setupInput.parse(body);
    const namespace = executionEnvironmentStorage.getStore()?.namespace_id ?? `live:${schoolId}`;
    const checkIds = [...new Set(input.completed_check_ids)].sort();
    if (checkIds.length !== input.completed_check_ids.length) throw new BadRequestException("Review each employment check once.");
    const hash = createHash("sha256").update(JSON.stringify({ action: "staff_activation_with_role", namespace, profileId, ...input })).digest("hex");

    return this.db.transaction().execute(async db => {
      // Role assignments already lock role configuration before profile rows.
      // Employment changes acquire the schedule lock before the same rows.
      await this.staff.authorizeStaffSetup(db, user, schoolId);
      await this.roles.lockAssignmentScope(db, user, schoolId);
      await this.staff.lockOnboardingScope(db, schoolId);
      const retained = (await sql<{ request_hash: string; result: unknown }>`SELECT request_hash,result
        FROM people_participation_commands WHERE school_id=${schoolId}::uuid AND actor_id=${user.id}::uuid AND idempotency_key=${input.command_id}::uuid`.execute(db)).rows[0];
      if (retained) {
        if (retained.request_hash !== hash) throw new ConflictException("This action key belongs to different staff setup details.");
        return retained.result;
      }
      try {
        const profile = await db.selectFrom("staff_profiles").select(["id", "status", "revision"])
          .where("school_id", "=", schoolId).where("id", "=", profileId).forUpdate().executeTakeFirst();
        if (!profile) throw new NotFoundException("Work Profile not found.");
        if (profile.status !== "onboarding" || profile.revision !== input.expected_revision) {
          throw new ConflictException("The Work Profile changed. Review its current status and employment checks.");
        }
        const checks = await db.selectFrom("staff_onboarding_items").select(["id", "item_key", "note"])
          .where("school_id", "=", schoolId).where("staff_profile_id", "=", profileId)
          .where("required", "=", true).where("completed_at", "is", null).orderBy("id").execute();
        if (checks.length !== checkIds.length || checks.some((item, index) => item.id !== checkIds[index])) {
          throw new ConflictException("The required employment checks changed. Review all current checks before activation.");
        }
        const activated = await this.staff.updateOnboardingIn(db, user, schoolId, profileId, {
          expected_revision: input.expected_revision,
          items: checks.map(item => ({ item_id: item.id, completed: true, note: item.note })),
        });
        if (activated.status !== "active") throw new ConflictException("This Work Profile still needs an employment or app access check.");
        const assignment = await this.roles.assignIn(db, user, schoolId, { ...input.assignment, staff_profile_id: profileId });
        const result = {
          command_id: input.command_id, namespace_id: namespace, school_id: schoolId, staff_profile_id: profileId,
          profile_revision: activated.revision, status: activated.status, completed_check_ids: checkIds,
          assignment: {
            id: assignment.id, staff_profile_id: assignment.staff_profile_id,
            responsibility_type_id: assignment.responsibility_type_id, role_revision: assignment.role_revision,
            class_section_id: assignment.class_section_id, campus_id: assignment.campus_id,
            building_id: assignment.building_id, department_id: assignment.department_id,
            ...(assignment.department_staff_fingerprint ? { department_staff_fingerprint: assignment.department_staff_fingerprint } : {}),
            subject_id: assignment.subject_id, starts_on: assignment.starts_on, ends_on: assignment.ends_on,
            status: assignment.status, revision: assignment.revision,
          },
        };
        await sql`INSERT INTO people_participation_commands(school_id,actor_id,idempotency_key,request_hash,result)
          VALUES(${schoolId}::uuid,${user.id}::uuid,${input.command_id}::uuid,${hash},${JSON.stringify(result)}::jsonb)`.execute(db);
        return result;
      } catch (error) {
        // Exact receipt absence under the write locks and a domain refusal prove
        // that this transaction cannot have committed either half of the action.
        if (error instanceof ConflictException || error instanceof BadRequestException || error instanceof NotFoundException) {
          throw new UnprocessableEntityException({
            code: "staff.activation_role_rolled_back",
            message: error.message,
            fields: { command_id: input.command_id, staff_profile_id: profileId },
          });
        }
        throw error;
      }
    });
  }
}
