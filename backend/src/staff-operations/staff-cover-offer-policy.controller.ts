import { Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../common/request.js';
import { StaffCoverOfferPolicyService } from './staff-cover-offer-policy.service.js';

@Controller('api/v1/schools/:schoolId/staff/cover-offer-policy')
export class StaffCoverOfferPolicyController {
  constructor(private readonly policies: StaffCoverOfferPolicyService) {}
  @Get('/') workspace(@Req() request: AuthenticatedRequest, @Param('schoolId') schoolId: string) {
    return this.policies.workspace(request.authUser, z.uuid().parse(schoolId));
  }
  @Post('/') @HttpCode(200) approve(@Req() request: AuthenticatedRequest, @Param('schoolId') schoolId: string) {
    return this.policies.approve(request, z.uuid().parse(schoolId), request.body);
  }
}
