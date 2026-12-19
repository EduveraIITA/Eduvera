import { Module } from "@nestjs/common";
import { StaffCoverOfferPolicyService } from "./staff-cover-offer-policy.service.js";
import { StaffCoverOfferPolicyController } from "./staff-cover-offer-policy.controller.js";
import { CampusModelCoreModule } from "../campus-model-core/campus-model-core.module.js";
import { InstitutionSetupModule } from "../institution-setup/institution-setup.module.js";
import { GovernanceModule } from "../governance/governance.module.js";
import { StaffActivationService } from "./staff-activation.service.js";
import { StaffOperationsController } from "./staff-operations.controller.js";
import { StaffLeaveModelBridgeService } from "./staff-leave-model-bridge.service.js";
import { StaffOperationsService } from "./staff-operations.service.js";
import { AccessRolesService } from "../roles/access-roles.service.js";
import { StaffCoverageReconciliationModule } from "./staff-coverage-reconciliation.module.js";
import { StaffLeaveWorkProjection } from "./staff-leave-work.projection.js";
import { StaffLeaveReviewRoutingService } from "./staff-leave-review-routing.service.js";
import { StaffLeaveAuthorityController } from "./staff-leave-authority.controller.js";
import { StaffLeaveReviewRoutingController } from "./staff-leave-review-routing.controller.js";

@Module({
  imports: [CampusModelCoreModule, GovernanceModule, StaffCoverageReconciliationModule, InstitutionSetupModule],
  controllers: [StaffOperationsController, StaffLeaveAuthorityController, StaffLeaveReviewRoutingController, StaffCoverOfferPolicyController],
  providers: [StaffActivationService, StaffOperationsService, StaffLeaveModelBridgeService, StaffLeaveWorkProjection, StaffLeaveReviewRoutingService, AccessRolesService, StaffCoverOfferPolicyService],
  exports: [StaffOperationsService, StaffLeaveWorkProjection],
})
export class StaffOperationsModule {}
