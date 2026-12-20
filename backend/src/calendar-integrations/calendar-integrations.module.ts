import {Module} from '@nestjs/common';
import {AssessmentsModule} from '../assessments/assessments.module.js';
import {CampusDatesModule} from '../campus-dates/campus-dates.module.js';
import {CampusEventsModule} from '../campus-events/campus-events.module.js';
import {SchedulePlanningModule} from '../schedule-planning/schedule-planning.module.js';
import {CampusModelCoreModule} from '../campus-model-core/campus-model-core.module.js';
import {SchoolModule} from '../school/school.module.js';
import {CalendarIntegrationsController} from './calendar-integrations.controller.js';
import {CalendarIntegrationsService} from './calendar-integrations.service.js';

@Module({imports:[SchoolModule,AssessmentsModule,CampusEventsModule,CampusDatesModule,SchedulePlanningModule,CampusModelCoreModule],controllers:[CalendarIntegrationsController],providers:[CalendarIntegrationsService]})
export class CalendarIntegrationsModule{}
