import { BadRequestException, Controller, Get, GoneException, Param, Patch, Post, Query, Req } from "@nestjs/common";
import { AccessRolesService } from "../roles/access-roles.service.js";
import type { AuthenticatedRequest } from "../common/request.js";
import { StaffActivationService } from "./staff-activation.service.js";
import { StaffOperationsService } from "./staff-operations.service.js";

@Controller("api/v1/schools/:schoolId/staff")
export class StaffOperationsController {
  constructor(private readonly staff: StaffOperationsService, private readonly accessRoles: AccessRolesService, private readonly activation: StaffActivationService) {}

  @Post("access-roles/")
  createRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.accessRoles.save(req.authUser, schoolId, req.body);
  }

  @Patch("access-roles/:roleId/")
  updateRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("roleId") roleId: string) {
    return this.accessRoles.save(req.authUser, schoolId, req.body, roleId);
  }

  @Post("profiles/:profileId/activation-role/")
  activateWithRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("profileId") profileId: string) {
    return this.activation.activateWithRole(req.authUser, schoolId, profileId, req.body);
  }

  @Post("role-assignments/")
  assignRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.accessRoles.assign(req.authUser, schoolId, req.body);
  }

  @Post("role-assignments/change-role/")
  changeRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.accessRoles.changeAssignmentRole(req.authUser, schoolId, req.body);
  }

  @Post("role-assignments/end-class/")
  endClassRole(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.accessRoles.endClassAssignment(req.authUser,schoolId,req.body);
  }

  @Get("workspace/")
  workspace(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Query("request_id") requestId?: string,
    @Query("projection_only") projectionOnly?: unknown) {
    if (projectionOnly !== undefined && projectionOnly !== "1") throw new BadRequestException("projection_only must be 1 when supplied.");
    return this.staff.workspace(req.authUser, schoolId, requestId, { projectionOnly: projectionOnly === "1" });
  }

  @Get("profiles/intake/:commandId/")
  intakeReceipt(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("commandId") commandId: string) {
    return this.staff.intakeReceipt(req.authUser, schoolId, commandId);
  }

  @Get("profiles/intake-batches/:commandId/")
  profileBatchReceipt(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("commandId") commandId: string) {
    return this.staff.profileBatchReceipt(req.authUser, schoolId, commandId);
  }

  @Post("profiles/intake-batches/")
  createProfileBatch(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.createProfileBatch(req.authUser, schoolId, req.body);
  }

  @Post("profiles/")
  createProfile(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.createProfile(req.authUser, schoolId, req.body);
  }

  @Post("work-types/")
  createWorkType(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    void req; void schoolId;
    throw new GoneException("Work types have been replaced by Roles & access. Refresh the app.");
  }

  @Patch("work-types/:workTypeId/")
  updateWorkType(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("workTypeId") workTypeId: string) {
    void req; void schoolId; void workTypeId;
    throw new GoneException("Work types have been replaced by Roles & access. Refresh the app.");
  }

  @Patch("profiles/:profileId/onboarding/")
  updateOnboarding(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("profileId") profileId: string) {
    return this.staff.updateOnboarding(req.authUser, schoolId, profileId, req.body);
  }

  @Post("leave-policies/")
  createPolicy(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.savePolicy(req.authUser, schoolId, req.body);
  }

  @Patch("leave-policies/:policyId/")
  updatePolicy(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("policyId") policyId: string) {
    return this.staff.savePolicy(req.authUser, schoolId, req.body, policyId);
  }

  @Post("balance-adjustments/")
  adjustBalance(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.adjustBalance(req.authUser, schoolId, req.body);
  }

  @Post("responsibilities/")
  createResponsibility(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.createResponsibility(req.authUser, schoolId, req.body);
  }

  @Post("responsibilities/:assignmentId/response/")
  respondResponsibility(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("assignmentId") assignmentId: string) {
    return this.staff.respondResponsibility(req.authUser, schoolId, assignmentId, req.body);
  }

  @Post("responsibilities/:assignmentId/revoke/")
  revokeResponsibility(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("assignmentId") assignmentId: string) {
    return this.staff.revokeResponsibility(req.authUser, schoolId, assignmentId, req.body);
  }

  @Post("coverage-tasks/:taskId/assign/")
  assignCoverage(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("taskId") taskId: string) {
    return this.staff.assignCoverage(req.authUser, schoolId, taskId, req.body);
  }

  @Post("coverage-tasks/:taskId/response/")
  respondCoverage(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("taskId") taskId: string) {
    return this.staff.respondCoverage(req.authUser, schoolId, taskId, req.body);
  }

  @Patch("coverage-policy/")
  saveCoveragePolicy(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.saveCoveragePolicy(req.authUser, schoolId, req.body);
  }

  @Post("leave-requests/")
  requestLeave(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.requestLeave(req.authUser, schoolId, req.body);
  }

  @Post("leave-impact/")
  leaveImpact(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.staff.leaveImpact(req.authUser, schoolId, req.body);
  }

  @Post("leave-requests/:requestId/decision/")
  decideLeave(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("requestId") requestId: string) {
    return this.staff.decideLeave(req.authUser, schoolId, requestId, req.body);
  }

  @Post("leave-requests/:requestId/withdraw/")
  withdrawLeave(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("requestId") requestId: string) {
    return this.staff.withdrawLeave(req.authUser, schoolId, requestId, req.body);
  }

  @Post("leave-requests/:requestId/reroute/")
  rerouteLeave(@Req() req: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("requestId") requestId: string) {
    return this.staff.rerouteLeave(req.authUser, schoolId, requestId, req.body);
  }
}
