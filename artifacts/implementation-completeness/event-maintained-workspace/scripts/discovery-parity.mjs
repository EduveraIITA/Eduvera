import assert from 'node:assert/strict';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './dist/app.module.js';
import { DatabaseService } from './dist/database/database.service.js';
import { FinanceArrangementsReadService } from './dist/operations/finance-arrangements.read.js';
import { VisitSharingService } from './dist/gate/visit-sharing.service.js';
import { RestrictedCareService } from './dist/restricted-care/restricted-care.service.js';
import { DepartureCoordinationService } from './dist/departure-coordination/departure-coordination.service.js';
import { LearningAssignmentsService } from './dist/learning/learning-assignments.service.js';
import { AssessmentsService } from './dist/assessments/assessments.service.js';
import { StaffLeaveWorkProjection } from './dist/staff-operations/staff-leave-work.projection.js';
import { AcademicWorkspaceContribution } from './dist/workspace/academic-workspace.contribution.js';
import { OperationsWorkspaceContribution } from './dist/workspace/operations-workspace.contribution.js';
import { CommunityWorkspaceContribution } from './dist/workspace/community-workspace.contribution.js';
import { ResourceLoansService } from './dist/resource-loans/resource-loans.service.js';
import { FacilitiesService } from './dist/facilities/facilities.service.js';
import { institutionLocalDate } from './dist/institution-activation/progressive-setup.contracts.js';
import { RequestsService } from './dist/requests/requests.service.js';
import { WorkspaceRepository } from './dist/workspace/workspace.repository.js';
import { liveSessionExecutionEnvironment } from './dist/auth/session-execution-environment.js';
import { executionEnvironmentStorage } from './dist/campus-model-core/execution-time.runtime.js';
import { effectiveSchoolAccess } from './dist/roles/authorization.js';
import { runWorkspaceReadAuthority } from './dist/campus-model-core/workspace-read-authority.js';

if (!process.env.DATABASE_URL?.includes('thatcampus_event_projection_test_')) throw new Error('Use the explicitly isolated synthetic fixture.');
const app = await NestFactory.createApplicationContext(AppModule,{logger:false});
try {
  const db=app.get(DatabaseService), repository=app.get(WorkspaceRepository), requests=app.get(RequestsService);
  for (const username of ['dc_admin','dc_teacher','dc_ops','dc_counsellor','dc_reception','dc_parent','dc_student']) {
    const school = await db.selectFrom('schools').select('id').where('name','=','Aaroh Learning Centre').executeTakeFirstOrThrow();
    const user = await db.selectFrom('users').select(['id','username','email','first_name','last_name','role','is_active']).where('username','=',username).executeTakeFirstOrThrow();
    const actor={...user,active_school_id:school.id};
    const {environment: live}=liveSessionExecutionEnvironment(school.id);
    const at = new Date();
    const environment = {...live, clock:{now:()=>new Date(at), nowIso:()=>at.toISOString()}};
    await executionEnvironmentStorage.run(environment,async()=>{
      const snapshot=await repository.load({user_id:user.id,school_id:school.id,at,execution_environment:environment});
      assert.ok(snapshot.read_authority);
      const access=await effectiveSchoolAccess(db,user.id,school.id);
      assert.equal(snapshot.read_authority.role,access.role);
      assert.deepEqual(snapshot.read_authority.sources,access.sources);
      await runWorkspaceReadAuthority(snapshot.read_authority,async()=>{
        const localDate=institutionLocalDate(snapshot.institution.timezone,at);
        const through=new Date(Date.parse(localDate+"T00:00:00Z")+7*86400000).toISOString().slice(0,10);
        const includeManagement=Boolean(snapshot.acting_agent_id&&snapshot.membership_roles.includes("admin")) || snapshot.assignments.some(assignment=>
          assignment.scope.kind==="institution"&&assignment.scope.id===school.id&&assignment.action_key==="messages.send");
        const discovery=await repository.operationalDiscovery(actor,snapshot,at,{localDate,through,timeZone:snapshot.institution.timezone,includeAgenda:true,includeManagement});

        assert.ok(discovery?.legacySources);
        assert.deepEqual(discovery.finance,await app.get(FinanceArrangementsReadService).discovery(actor,school.id));
        assert.deepEqual(discovery.visits,await app.get(VisitSharingService).discovery(actor,school.id));
        assert.deepEqual(discovery.care,await app.get(RestrictedCareService).discovery(actor,school.id));
        assert.deepEqual(discovery.departure,await app.get(DepartureCoordinationService).discovery(actor,school.id));
        assert.deepEqual(discovery.assessment, await app.get(AssessmentsService).discovery(actor, school.id));
        const learning = app.get(LearningAssignmentsService), staffLeave = app.get(StaffLeaveWorkProjection);
        assert.deepEqual(await learning.readiness(actor, discovery.assignments), await learning.readiness(actor));
        assert.deepEqual(await staffLeave.discovery(actor, school.id, at, discovery.staff), await staffLeave.discovery(actor, school.id, at));

        const contributionContext = {user:actor, snapshot, at, localDate:institutionLocalDate(snapshot.institution.timezone, at), timeZone:snapshot.institution.timezone, includeAgenda:true};
        for (const owner of [app.get(AcademicWorkspaceContribution), app.get(OperationsWorkspaceContribution), app.get(CommunityWorkspaceContribution)]) {
          const direct = await runWorkspaceReadAuthority(undefined,()=>owner.load(contributionContext));
          const gated = await owner.load({...contributionContext, contributionPresence:Promise.resolve(discovery.contributionSources),
            resourceReturnFacts:Promise.resolve(discovery.resourceReturnFacts),careRecoveryCount:Promise.resolve(discovery.careRecoveryCount),accommodationFacts:Promise.resolve(discovery.accommodationFacts),communityProjection:Promise.resolve(discovery.community)});
          assert.deepEqual(gated, direct);
        }
        const facilities=app.get(FacilitiesService), resources=app.get(ResourceLoansService), care=app.get(RestrictedCareService);
        assert.deepEqual(await care.ownerWork(actor,school.id,discovery.careOwnerWork),await care.ownerWork(actor,school.id));
        assert.equal(await care.workspaceRecoveryCount(actor,school.id,discovery.careRecoveryCount),await care.workspaceRecoveryCount(actor,school.id));
        assert.deepEqual(await facilities.recentVerifiedWork(actor,school.id,{},discovery.recentRepairFacts),await facilities.recentVerifiedWork(actor,school.id));
        assert.deepEqual(await facilities.work(actor,school.id,{},discovery.repairFacts),await facilities.work(actor,school.id));
        assert.deepEqual(await resources.returnObligations(actor,school.id,{},discovery.resourceReturnFacts),await resources.returnObligations(actor,school.id));
        if (!discovery.workSources.facilities)
          assert.deepEqual(await facilities.work(actor, school.id), {needs_me:[],waiting:[]});
        const context={school_id:school.id,environment_namespace_id:snapshot.environment_namespace_id,
          recorded_at:at.toISOString(),school_name:snapshot.institution.name,timezone:snapshot.institution.timezone,
          membership_roles:snapshot.membership_roles,relationships:snapshot.relationships,assignments:snapshot.assignments,
          coveredKinds:new Set(['notice_response','notice_exception','assessment_work','assessment_moderation','assessment_publish','report_card_review','teacher_feedback','departure_change','transport_assignment','collector_duty_gap','departure_plan_exception','fee_review'])};
        const raw=await requests.workspaceItems(actor,context);
        const grouped=await requests.workspaceItems(actor,{...context,sourcePresence:discovery.legacySources,pendingPolicies:discovery.community?.pendingPolicies,attendanceFacts:discovery.attendanceFacts,careOwnerWork:discovery.careOwnerWork,eventFacts:discovery.eventFacts});
        assert.deepEqual(grouped,raw);
        console.log(JSON.stringify({role:username,items:raw.length,negativeSources:Object.values(discovery.legacySources).filter(value=>!value).length,parity:true}));
      });
      await repository.assertReadAuthority(snapshot.read_authority);
    });
  }
} finally { await app.close(); }
