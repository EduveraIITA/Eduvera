import { Controller, Delete, Get, Header, Patch, Post, Req, Param, Query, HttpCode } from '@nestjs/common';
import type { AuthenticatedRequest } from '../common/request.js';
import { AgentService } from './agent.service.js';
import { AgentMemoryService } from './long-term-memory.js';

@Controller('api/v1/agent')
export class AgentController {
  constructor(private readonly agent:AgentService,private readonly memory:AgentMemoryService) {}
  @Get('memories') memories(@Req() r:AuthenticatedRequest,@Query() q:unknown) { return this.memory.listForRequest(r,q); }
  @Delete('memories') clearMemories(@Req() r:AuthenticatedRequest) { return this.memory.clearForRequest(r); }
  @Delete('memories/:memoryId') removeMemory(@Req() r:AuthenticatedRequest,@Param('memoryId') memoryId:string) { return this.memory.removeForRequest(r,memoryId); }
  @Get('status') status(@Req() r:AuthenticatedRequest,@Query() q:unknown) { return this.agent.status(r,q); }
  @Get('threads') list(@Req() r:AuthenticatedRequest,@Query() q:unknown) { return this.agent.list(r,q); }
  @Post('threads') create(@Req() r:AuthenticatedRequest) { return this.agent.create(r); }
  @Get('threads/:id/execution-policy') @Header('Cache-Control','private, no-store')
  executionPolicy(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Query() q:unknown) { return this.agent.executionPolicy(r,id,q); }
  @Patch('threads/:id/execution-policy') @Header('Cache-Control','private, no-store')
  setExecutionPolicy(@Req() r:AuthenticatedRequest,@Param('id') id:string) { return this.agent.setExecutionPolicy(r,id); }
  @Get('threads/:id/ui-capabilities') @Header('Cache-Control','private, no-store')
  uiCapabilities(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Query() q:unknown) { return this.agent.uiCapabilities(r,id,q); }
  @Get('threads/:id') detail(@Req() r:AuthenticatedRequest,@Param('id') id:string) { return this.agent.detail(r,id); }
  @Get('threads/:id/runs/:runId/events') @Header('Cache-Control','private, no-store')
  runEvents(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.runEvents(r,id,runId); }
  @Post('threads/:id/runs/:runId/interior-selection') @HttpCode(200) @Header('Cache-Control','private, no-store')
  selectInteriorBuilding(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.selectInteriorBuilding(r,id,runId); }
  @Post('threads/:id/runs/:runId/ui-receipt') @HttpCode(200) @Header('Cache-Control','private, no-store')
  acknowledgeUiStep(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.acknowledgeUiStep(r,id,runId); }
  @Post('threads/:id/runs/:runId/workspace-ui-result') @HttpCode(200) @Header('Cache-Control','private, no-store')
  workspaceUiResult(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.acknowledgeWorkspaceUi(r,id,runId); }
  @Post('threads/:id/runs/:runId/workspace-ui-receipt') @HttpCode(200) @Header('Cache-Control','private, no-store')
  workspaceUiReceipt(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.acknowledgeWorkspaceUiReceipt(r,id,runId); }
  @Post('threads/:id/runs/:runId/workspace-ui-admit') @HttpCode(200) @Header('Cache-Control','private, no-store')
  admitWorkspaceUi(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.admitWorkspaceUi(r,id,runId); }
  @Post('threads/:id/runs/:runId/workspace-ui-stop') @HttpCode(200) @Header('Cache-Control','private, no-store')
  workspaceUiStop(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.stopWorkspaceUi(r,id,runId); }
  @Post('threads/:id/messages') @HttpCode(202) send(@Req() r:AuthenticatedRequest,@Param('id') id:string) { return this.agent.send(r,id); }
  @Post('threads/:id/runs/:runId/cancel') @HttpCode(200) cancel(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('runId') runId:string) { return this.agent.cancel(r,id,runId); }
  @Post('threads/:id/actions/:actionId') @HttpCode(200) decide(@Req() r:AuthenticatedRequest,@Param('id') id:string,@Param('actionId') actionId:string) { return this.agent.decide(r,id,actionId); }
}
