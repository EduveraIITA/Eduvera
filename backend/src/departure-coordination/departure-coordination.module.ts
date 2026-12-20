import { Module } from "@nestjs/common";
import { DepartureCoordinationController } from "./departure-coordination.controller.js";
import { TransportRouteService } from "./transport-route.service.js";
import { DepartureCoordinationService } from "./departure-coordination.service.js";
import { SchoolModule } from "../school/school.module.js";
import { TransportRetentionService } from "./transport-retention.service.js";
import { CampusModelCoreModule } from "../campus-model-core/campus-model-core.module.js";
import { GovernanceModule } from "../governance/governance.module.js";
import { TransportDutyModelBridgeService } from "./transport-duty-model-bridge.service.js";

import { ResidentialOutingsController } from "./residential-outings.controller.js";
import { ResidentialOutingReturnNoticesService } from "./residential-outing-return-notices.service.js";
import { ResidentialOutingsService } from "./residential-outings.service.js";

@Module({
  imports:[SchoolModule,CampusModelCoreModule,GovernanceModule],
  controllers: [DepartureCoordinationController,ResidentialOutingsController],
  providers: [TransportRouteService,DepartureCoordinationService,TransportRetentionService,TransportDutyModelBridgeService,ResidentialOutingsService,ResidentialOutingReturnNoticesService],
  exports: [DepartureCoordinationService,TransportRetentionService,ResidentialOutingsService],
})
export class DepartureCoordinationModule {}
