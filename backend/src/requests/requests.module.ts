import { Module } from "@nestjs/common";
import { RestrictedCareModule } from "../restricted-care/restricted-care.module.js";
import { GovernanceModule } from "../governance/governance.module.js";
import { RequestsController } from "./requests.controller.js";
import { RequestsService } from "./requests.service.js";
import { FinanceArrangementsModule } from "../operations/finance-arrangements.module.js";

@Module({ imports: [GovernanceModule, FinanceArrangementsModule, RestrictedCareModule], controllers: [RequestsController], providers: [RequestsService], exports: [RequestsService] })
export class RequestsModule {}
