import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.js";
import { StaffLeaveAuthorityService } from "../governance/staff-leave-authority.service.js";

@Controller("api/v1/schools/:schoolId/staff/leave-authority")
export class StaffLeaveAuthorityController {
  constructor(private readonly authority: StaffLeaveAuthorityService) {}

  @Get("/")
  workspace(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string) {
    return this.authority.workspace(request.authUser, schoolId);
  }

  @Post("draft/")
  draft(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Body() body: unknown) {
    return this.authority.draft(request.authUser, schoolId, body);
  }

  @Post("confirm/")
  confirm(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Body() body: unknown) {
    return this.authority.confirm(request.authUser, schoolId, body);
  }
}
