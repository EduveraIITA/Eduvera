import { Controller, Get, Req } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.js";
import { WORKSPACE_UI_ACADEMIC_STAFF_HEADER, WORKSPACE_UI_ASSIGNMENTS_HEADER, WORKSPACE_UI_ASSIGNMENT_WORK_HEADER, WORKSPACE_UI_DECLARED_ROUTES_HEADER, WORKSPACE_UI_DINING_RESOURCES_HEADER } from "./workspace-ui-discovery.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("api/v1/workspace")
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get()
  manifest(@Req() request: AuthenticatedRequest) {
    return this.workspace.manifest(
      request.authUser,
      request.executionEnvironment,
      request.executionEnvironmentView,
      request.publicDemo === true,
      request.headers?.[WORKSPACE_UI_ACADEMIC_STAFF_HEADER] === '1',
      request.headers?.[WORKSPACE_UI_DECLARED_ROUTES_HEADER] === '1',
      request.headers?.[WORKSPACE_UI_DINING_RESOURCES_HEADER] === '1',
      request.headers?.[WORKSPACE_UI_ASSIGNMENTS_HEADER] === '1',
      request.headers?.[WORKSPACE_UI_ASSIGNMENT_WORK_HEADER] === '1',
    );
  }
}
