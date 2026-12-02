import { ForbiddenException } from '@nestjs/common';
import type { Transaction } from 'kysely';
import { z } from 'zod';
import {
 ASSISTANT_EXECUTION_POLICY_HEADER,assertAssistantRunPolicy,assistantRunPolicy,matchesOriginalInteractiveClient,readAssistantPolicyHeader,
} from '../agent/assistant-execution-policy.js';
import { stableHash } from '../agent/gateway.js';
import { UI_CAPABILITY_PROTOCOL_HEADER,UI_REPAIR_REVIEW_HEADER,UI_REPORT_REVIEW_HEADER } from '../agent/workspace-ui-capability-context.js';
import { WorkspaceUiJournal,type WorkspaceFacilitiesReportReviewInput,type WorkspaceFacilitiesReportReviewOutcome } from '../agent/workspace-ui-journal.js';
import { WORKSPACE_UI_BINDING_HEADER } from '../agent/workspace-ui-tools.js';
import { executionEnvironmentStorage } from '../campus-model-core/execution-time.runtime.js';
import type { AuthenticatedRequest } from '../common/request.js';
import type { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';
import { facilitiesWorkspaceReportInput } from './facilities.contracts.js';

const reviewBody=facilitiesWorkspaceReportInput.extend({
 workspace_review:z.object({thread_id:z.uuid(),run_id:z.uuid(),root_id:z.uuid(),call_id:z.uuid()}).strict(),
});

export function hasFacilitiesWorkspaceReport(body:unknown):boolean {
 return !!body&&typeof body==='object'&&Object.hasOwn(body,'workspace_review');
}

export async function resolveFacilitiesWorkspaceReport(db:DatabaseService,request:AuthenticatedRequest,school:string) {
 const {workspace_review:referenceInput,...input}=reviewBody.parse(request.body) satisfies WorkspaceFacilitiesReportReviewInput&{workspace_review:unknown};
 const {authUser,sessionHash}=request;
 const namespaceId=request.executionEnvironmentView?.namespace_id??request.executionEnvironment?.namespace_id
  ??(authUser.active_school_id?`live:${authUser.active_school_id}`:'live:global');
 const binding=z.uuid().safeParse(request.headers[WORKSPACE_UI_BINDING_HEADER]);
 const policy=readAssistantPolicyHeader(request.headers[ASSISTANT_EXECUTION_POLICY_HEADER]);
 const runtime=executionEnvironmentStorage.getStore();
 if(authUser.active_school_id!==school||namespaceId!==`live:${school}`||!sessionHash||!binding.success||!policy?.grant_id||
   request.headers[UI_CAPABILITY_PROTOCOL_HEADER]!=='2'||request.headers[UI_REPAIR_REVIEW_HEADER]!=='1'||
   request.headers[UI_REPORT_REVIEW_HEADER]!=='1'||request.internalAgentDelegation||
   request.hostedCampusSimulator||request.publicDemo||request.executionEnvironmentView?.mode==='simulation'||
   request.executionEnvironment?.kind==='simulation'||runtime&&(runtime.kind==='simulation'||runtime.namespace_id!==namespaceId)) {
  throw new ForbiddenException('The original Live Interactive review is required to send this repair report.');
 }
 const {thread_id,run_id,root_id,call_id}=referenceInput;
 const original=await assistantRunPolicy(db,run_id);
 const host=request.host??request.headers.host??request.hostname;
 const origin=host&&request.protocol?`${request.protocol}://${host}`:host;
 const scope={threadId:thread_id,actorId:authUser.id,institutionId:school,childId:original?.scope.childId??null,
  namespaceId,sessionHash,...(origin?{origin}:{})};
 if(!matchesOriginalInteractiveClient(original,scope,policy)) {
  throw new ForbiddenException('This repair review belongs to a different Assistant session or campus.');
 }
 // A family thread may help with the signed-in person's own report. Its
 // admitted learner scope is still bound to the review and never the reporter.
 const exactScope={thread_id,actor_user_id:authUser.id,school_id:school,student_id:scope.childId};
 const journal=new WorkspaceUiJournal(db),reference={rootId:root_id,binding:stableHash([sessionHash,binding.data])};
 const retained=await journal.workspaceFacilitiesReportReviewAdmission(reference,run_id,call_id,exactScope,input);
 if(!retained.outcome)await assertAssistantRunPolicy(db,run_id,'workspace_effect',{scope,reference:policy});
 return {
  input,outcome:retained.outcome,
  async consume(tx:Transaction<Database>,report:(assertCurrent:()=>Promise<unknown>)=>Promise<WorkspaceFacilitiesReportReviewOutcome>){
   await assertAssistantRunPolicy(tx,run_id,'workspace_effect',{scope,reference:policy,lock:true});
   return journal.consumeFacilitiesReportReview(tx,reference,run_id,call_id,exactScope,input,
    ()=>report(()=>assertAssistantRunPolicy(tx,run_id,'workspace_effect',{scope,reference:policy})));
  },
 };
}
