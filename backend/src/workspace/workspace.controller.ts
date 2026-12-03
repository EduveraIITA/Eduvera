import { Controller, Get, Query, Req } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("api/v1/workspace")
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get()
  manifest(@Req() request: AuthenticatedRequest, @Query("projection_only") projectionOnly?: string) {
    return this.workspace.manifest(
      request.authUser,
      request.executionEnvironment,
      request.executionEnvironmentView,
      { navigationOnly: projectionOnly === "1" },
    );
  }
}
