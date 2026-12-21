import { resolveWorkspaceReadActor, workspaceReadInstitutionPermission } from "../campus-model-core/workspace-read-authority.js";
import { ForbiddenException,Inject,Injectable } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { HUMAN_AGENT_IDENTITY_PORT,type HumanAgentIdentityPort } from '../campus-model-core/human-agent-identity.port.js';
import { executionNow,executionEnvironmentStorage } from '../campus-model-core/execution-time.runtime.js';
import { institutionSchoolPermission } from '../roles/authorization.js';
import type { AuthUser } from '../common/request.js';
import type { Database } from '../database/types.js';
@Injectable()
export class ResourceLoansAccess {
 constructor(@Inject(HUMAN_AGENT_IDENTITY_PORT) readonly identities:HumanAgentIdentityPort) {}
 async campus(tx:Transaction<Database>,user:AuthUser,schoolId:string, projection = false) {
  if(!user.is_active||user.active_school_id!==schoolId||executionEnvironmentStorage.getStore()?.institution_id&&executionEnvironmentStorage.getStore()!.institution_id!==schoolId)
   throw new ForbiddenException('Choose this campus and its current world before opening Resources.');
  const actor=await (projection ? resolveWorkspaceReadActor(this.identities, tx, {school_id:schoolId,user_id:user.id,at:executionNow().toISOString()}) : this.identities.resolveAccountEndpoint(tx, {school_id:schoolId,user_id:user.id,at:executionNow().toISOString()}));
  if(!actor.acting)throw new ForbiddenException('Current canonical campus app access is required.');
  return actor;
 }
 async manages(tx:Transaction<Database>,user:AuthUser,schoolId:string, projection = false) {
  try {await (projection ? workspaceReadInstitutionPermission : institutionSchoolPermission)(tx,user,schoolId,'resources.manage',true);return true;}
  catch(error){if(error instanceof ForbiddenException)return false;throw error;}
 }
 async operator(tx:Transaction<Database>,user:AuthUser,schoolId:string,custodianPersonId?:string) {
  const actor=await this.campus(tx,user,schoolId);
  await institutionSchoolPermission(tx,user,schoolId,'resources.manage',true);
  if(custodianPersonId&&actor.person_id!==custodianPersonId)throw new ForbiddenException('Only this loan’s current named custodian can record its physical receipt or change its terms.');
  return actor;
 }
}
