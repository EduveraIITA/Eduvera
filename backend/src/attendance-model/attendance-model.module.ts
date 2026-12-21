import { z } from "zod";
import type { FastifyReply } from "fastify";
import { reportCsv, reportPdf, type TabularReport } from "../common/tabular-report.js";
import { Body, Controller, Delete, Get, HttpCode, Module, Param, Post, Query, Req, Res } from "@nestjs/common";
import { CampusModelCoreModule } from "../campus-model-core/campus-model-core.module.js";
import type { AuthenticatedRequest } from "../common/request.js";
import { SchoolModule } from "../school/school.module.js";
import { ResponsibilityAttendanceWorkspaceController } from "../attendance/responsibility-attendance-workspace.controller.js";
import { ResponsibilityAttendanceRepository } from "../attendance/responsibility-attendance.repository.js";
import { ResponsibilityAttendanceWorkspaceService } from "../attendance/responsibility-attendance-workspace.service.js";
import { ResponsibilityClassWorkspaceController } from "../attendance/responsibility-class-workspace.controller.js";
import { ResponsibilityClassWorkspaceService } from "../attendance/responsibility-class-workspace.service.js";
import { WorkspaceModule } from "../workspace/workspace.module.js";
import { AttendanceModelService } from "./attendance-model.service.js";
import { ActivityAttendanceKernelModule } from "../attendance/activity-attendance-kernel.module.js";

@Controller("api/v1/attendance-model")
class AttendanceModelController {
  constructor(private readonly attendance: AttendanceModelService) {}

  @Get("workspace")
  workspace(@Req() request: AuthenticatedRequest, @Query("date") date: string) {
    return this.attendance.workspace(request.authUser, date);
  }

  @Get("sessions/:sessionId")
  session(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.screen(request.authUser, sessionId);
  }

  @Get("sessions/:sessionId/export")
  async exportRegister(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string,
    @Query("format") rawFormat: string, @Res({ passthrough: true }) reply: FastifyReply) {
    const format = z.enum(["csv", "pdf"]).parse(rawFormat);
    const source = await this.attendance.screen(request.authUser, sessionId);
    const report: TabularReport = {
      title: `${source.class.name} · ${source.session.subject_name}`,
      subtitle: `${source.date} · ${source.register.state} · Saved session register`,
      columns: [{label:"Learner",width:180},{label:"Admission ID",width:100},{label:"Roll",width:55},{label:"Attendance",width:100},{label:"Notes",width:190}],
      rows: source.roster.map((person: { name:string; admission_number:string; roll_number:string|null; status:string|null; remarks:string }) =>
        [person.name, person.admission_number, person.roll_number, person.status?.replaceAll('_',' ') ?? 'Not recorded', person.remarks]),
      note: "This export contains saved observations only. Unmarked learners remain not recorded.",
    };
    reply.header("Cache-Control", "private, no-store").header("Content-Disposition", `attachment; filename="session-attendance-${source.date}.${format}"`);
    return format === "pdf" ? reply.type("application/pdf").send(await reportPdf(report)) : reply.type("text/csv; charset=utf-8").send(reportCsv(report));
  }

  @Get("sessions/:sessionId/history")
  history(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.history(request.authUser, sessionId);
  }

  @Post("sessions/:sessionId/submit")
  @HttpCode(200)
  submit(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.save(request.authUser, sessionId, request.body, request);
  }

  @Post("sessions/:sessionId/lock")
  @HttpCode(200)
  lock(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.setLock(request.authUser, sessionId, true, request.body, request);
  }

  @Delete("sessions/:sessionId/lock")
  @HttpCode(200)
  unlock(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.setLock(request.authUser, sessionId, false, request.body, request);
  }

  @Post("sessions/:sessionId/qr")
  issueQr(@Req() request: AuthenticatedRequest, @Param("sessionId") sessionId: string) {
    return this.attendance.issueQr(request.authUser, sessionId, request);
  }

  @Post("sessions/:sessionId/evidence/:evidenceId/decision")
  @HttpCode(200)
  decideEvidence(
    @Req() request: AuthenticatedRequest,
    @Param("sessionId") sessionId: string,
    @Param("evidenceId") evidenceId: string,
  ) {
    return this.attendance.decideEvidence(request.authUser, sessionId, evidenceId, request.body, request);
  }

  @Post("self-check-in")
  @HttpCode(200)
  selfCheckIn(@Req() request: AuthenticatedRequest, @Body("token") token: unknown) {
    return this.attendance.selfCheckIn(request.authUser, token, request);
  }
}

@Module({
  imports: [SchoolModule, CampusModelCoreModule, ActivityAttendanceKernelModule, WorkspaceModule],
  controllers: [AttendanceModelController, ResponsibilityAttendanceWorkspaceController, ResponsibilityClassWorkspaceController],
  providers: [AttendanceModelService, ResponsibilityAttendanceRepository, ResponsibilityAttendanceWorkspaceService, ResponsibilityClassWorkspaceService],
  exports: [AttendanceModelService],
})
export class AttendanceModelModule {}
