import { Controller, Get, Query, Req } from "@nestjs/common";
import { z } from "zod";
import type { AuthenticatedRequest } from "../common/request.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("api/v1/workspace")
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get()
  manifest(@Req() request: AuthenticatedRequest, @Query("projection_only") projectionOnly?: string,
    @Query("campus_id") rawCampus?: string, @Query("view") rawView?: string) {
    const view = z.enum(["agenda", "navigation"]).optional().parse(rawView);
    return this.workspace.manifest(
      request.authUser,
      request.executionEnvironment,
      request.executionEnvironmentView,
      { navigationOnly: projectionOnly === "1", ...(view === undefined ? {} : { includeAgenda: view === "agenda" }), ...(rawCampus === undefined ? {} : { campusId: z.uuid().parse(rawCampus) }) },
    );
  }
}
