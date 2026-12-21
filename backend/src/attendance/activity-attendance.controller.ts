import { z } from "zod";
import type { FastifyReply } from "fastify";
import { reportCsv, reportPdf, type TabularReport } from "../common/tabular-report.js";
import { Controller, Get, HttpCode, Param, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { AuthenticatedRequest } from "../common/request.js";
import { ActivityAttendanceService } from "./activity-attendance.service.js";
import { ActivityAttendanceWorkspaceService } from "./activity-attendance-workspace.service.js";

@Controller("api/v1/schools/:schoolId/activities/registers")
export class ActivityAttendanceController {
  constructor(private readonly attendance: ActivityAttendanceService, private readonly workspace: ActivityAttendanceWorkspaceService) {}

  @Get()
  list(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Query() query: unknown) {
    return this.workspace.list(request.authUser, schoolId, query);
  }

  @Get("for-occurrence/:occurrenceId")
  forOccurrence(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("occurrenceId") id: string, @Query("view") view?: string) {
    return this.workspace.openOccurrence(request.authUser, schoolId, id, view === "recorded");
  }

  @Get("for-occurrence/:occurrenceId/first-marks")
  initialMarkPreview(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("occurrenceId") id: string, @Query() query: unknown) {
    return this.attendance.initialMarkPreview(request.authUser, schoolId, id, query);
  }

  @Post("for-occurrence/:occurrenceId/first-marks")
  @HttpCode(200)
  initialMarks(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("occurrenceId") id: string) {
    return this.attendance.initialMarks(request.authUser, schoolId, id, request.body, request);
  }

  @Get(":registerId")
  detail(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    return this.attendance.detail(request.authUser, schoolId, id);
  }

  @Get(":registerId/export")
  async exportRegister(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string,
    @Query("format") value: string, @Res({ passthrough: true }) reply: FastifyReply) {
    const format=z.enum(["csv","pdf"]).parse(value);
    const source=await this.attendance.detail(request.authUser,schoolId,id);
    const report: TabularReport={title: source.register.title, subtitle: `${source.register.starts_at} · ${source.register.state}`,
      columns:[{label:"Participant",width:200},{label:"Attendance",width:120},{label:"Notes",width:200}],
      rows:source.roster.map(person=>[person.name,person.status?.replaceAll('_',' ')??'Not recorded',person.remarks]),
      note:"Only saved attendance decisions are included. Unmarked participants remain not recorded."};
    reply.header("Cache-Control","private, no-store").header("Content-Disposition",`attachment; filename="activity-register.${format}"`);
    return format==='pdf'?reply.type('application/pdf').send(await reportPdf(report)):reply.type('text/csv; charset=utf-8').send(reportCsv(report));
  }

  @Get(":registerId/history")
  history(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string, @Query() query: unknown) {
    return this.attendance.history(request.authUser, schoolId, id, query);
  }

  @Put(":registerId/marks")
  marks(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    return this.attendance.marks(request.authUser, schoolId, id, request.body, request);
  }

  @Post(":registerId/submit")
  @HttpCode(200)
  submit(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    if (request.body && typeof request.body === "object" && "records" in request.body) {
      return this.attendance.submitRecords(request.authUser, schoolId, id, request.body, request);
    }
    return this.attendance.transition(request.authUser, schoolId, id, "submit", request.body, request);
  }

  @Post(":registerId/finalize")
  @HttpCode(200)
  finalize(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    return this.attendance.transition(request.authUser, schoolId, id, "finalize", request.body, request);
  }

  @Post(":registerId/reopen")
  @HttpCode(200)
  reopen(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    return this.attendance.transition(request.authUser, schoolId, id, "reopen", request.body, request);
  }

  @Post(":registerId/evidence")
  @HttpCode(200)
  evidence(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string) {
    return this.attendance.evidence(request.authUser, schoolId, id, request.body, request);
  }

  @Post(":registerId/evidence/:evidenceId/decision")
  @HttpCode(200)
  decideEvidence(@Req() request: AuthenticatedRequest, @Param("schoolId") schoolId: string, @Param("registerId") id: string, @Param("evidenceId") evidenceId: string) {
    return this.attendance.decideEvidence(request.authUser, schoolId, id, evidenceId, request.body, request);
  }
}
