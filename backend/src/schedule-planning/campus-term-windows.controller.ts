import { Controller, Get, Param, Put, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../common/request.js';
import { DatabaseService } from '../database/database.service.js';
import { readCampusPolicyAccess } from '../roles/campus-policy-access.js';
import { uuid } from '../day-plans/contracts.js';
import { readCampusTermWindow, writeCampusTermWindow } from './campus-term-windows.js';

@Controller('api/v1/schools/:schoolId')
export class CampusTermWindowsController {
  constructor(private readonly db: DatabaseService) {}

  @Get("campus-policy-access")
  access(@Req() req: AuthenticatedRequest, @Param("schoolId") school: string) {
    return this.db.transaction().setIsolationLevel("repeatable read").execute(db =>
      readCampusPolicyAccess(db, req.authUser, uuid.parse(school)));
  }

  @Get("campus-term-windows/:termId/:campusId")
  get(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Param('termId') term: string, @Param('campusId') campus: string) {
    return this.db.transaction().setIsolationLevel('repeatable read').execute(db =>
      readCampusTermWindow(db, req, uuid.parse(school), uuid.parse(term), uuid.parse(campus)));
  }

  @Put("campus-term-windows/:termId/:campusId")
  put(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Param('termId') term: string, @Param('campusId') campus: string) {
    return writeCampusTermWindow(this.db, req, uuid.parse(school), uuid.parse(term), uuid.parse(campus), req.body);
  }
}
