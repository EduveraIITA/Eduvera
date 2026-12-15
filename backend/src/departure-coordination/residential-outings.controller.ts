import { Body, Controller, Get, Header, Param, Post, Query, Req } from '@nestjs/common';
import type { AuthenticatedRequest } from '../common/request.js';
import { ResidentialOutingsService } from './residential-outings.service.js';

@Controller('api/v1/departure/schools/:schoolId/residential-outings')
export class ResidentialOutingsController {
  constructor(private readonly outings: ResidentialOutingsService) {}

  @Get('family/')
  @Header('Cache-Control', 'private, no-store')
  family(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string,
    @Query('student_id') learner: string, @Query('pickup_from') pickup?: string, @Query('outing_id') outing?: string) {
    return this.outings.family(req.authUser, school, learner, pickup, outing);
  }

  @Get('review/')
  @Header('Cache-Control', 'private, no-store')
  review(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Query('outing_id') outing?: string) {
    return this.outings.reviewQueue(req.authUser, school, outing);
  }

  @Post('family/')
  request(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Body() body: unknown) {
    return this.outings.request(req.authUser, school, body);
  }

  @Post(':outingId/decision/')
  decide(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string,
    @Param('outingId') outing: string, @Body() body: unknown) {
    return this.outings.decide(req.authUser, school, outing, body);
  }
}
