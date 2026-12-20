import { Module } from '@nestjs/common';
import { CampusModelCoreModule } from '../campus-model-core/campus-model-core.module.js';
import { InstitutionSetupModule } from '../institution-setup/institution-setup.module.js';
import { ResourceReservationsService } from './resource-reservations.service.js';
import { ResourceLoansService } from './resource-loans.service.js';
import { ResourceLoansModel } from './resource-loans.model.js';
import { ResourceLoansAccess } from './resource-loans.access.js';
import { ResourceLoansController } from './resource-loans.controller.js';
import { SchoolModule } from '../school/school.module.js';
import { ResourceLoanDueNoticesService } from './resource-loan-due-notices.service.js';
@Module({imports:[CampusModelCoreModule,InstitutionSetupModule,SchoolModule],controllers:[ResourceLoansController],providers:[ResourceReservationsService,ResourceLoansService,ResourceLoansAccess,ResourceLoansModel,ResourceLoanDueNoticesService],exports:[ResourceLoansService]})
export class ResourceLoansModule {}
