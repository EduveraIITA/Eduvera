import { Controller, Get, Param, Query, Req, Header } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.js";
import { AnalyticsService } from "./analytics.service.js";

@Controller("api/v1/schools/:schoolId/analytics")
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}
  @Get('principal/report')
  @Header('Cache-Control','private, no-store')
  report(@Req() request:AuthenticatedRequest,@Param('schoolId') schoolId:string,@Query() query:Record<string,string>) {
    return this.analytics.principalReport(request.authUser,schoolId,query);
  }
  @Get(":portal/teaching-periods/")
  @Header('Cache-Control', 'private, no-store')
  teachingPeriods(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string,
    @Param("portal") portal: string, @Query() query: Record<string, string>) {
    return this.analytics.teachingPeriods(request.authUser, schoolId, portal, query);
  }

  // Each audience is authorized independently inside the read model.
  // No generic staff permission may widen a family or assigned-class scope.
  @Get(":portal/")
  @Header('Cache-Control','private, no-store')
  overview(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string,
    @Param("portal") portal: string, @Query() query: Record<string, string>) {
    return this.analytics.overview(request.authUser, schoolId, portal, query);
  }
}
