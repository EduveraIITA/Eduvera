import { Controller,Get,Post,Param,Query,Req,HttpCode,ServiceUnavailableException,Optional } from '@nestjs/common';
import { z } from 'zod';
import type { AuthenticatedRequest } from '../common/request.js';
import { ResourceReservationsService } from './resource-reservations.service.js';
import { ResourceLoansService } from './resource-loans.service.js';
import { resourceLoanQuestion,resourceLoanQuestionReceipt } from './resource-loans.contracts.js';
@Controller('api/v1/schools/:schoolId/resources')
export class ResourceLoansController {
 constructor(private readonly resources:ResourceLoansService,@Optional() private readonly plans?:ResourceReservationsService) {}
 @Get('workspace') workspace(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Query() query:Record<string,string>){return this.resources.workspace(req.authUser,school,query);}
 @Get('options') options(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Query() query:Record<string,string>){return this.resources.options(req.authUser,school,query);}
 @Get('items/:id/plans') plansRead(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){return this.plans!.read(req.authUser,school,z.uuid().parse(id));}
 @Post('items/:id/plans') @HttpCode(200) plansRecord(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){return this.plans!.record(req.authUser,school,z.uuid().parse(id),req.body);}
 @Post('items') createItem(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string){return this.resources.createItem(req.authUser,school,req.body,req);}
 @Post('loans') issue(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string){return this.resources.issue(req.authUser,school,req.body);}
 @Get('loans/:id') async detail(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string,@Query('view') view?:string,
  @Query('question_preflight') questionPreflight?:string){
  const loanId=z.uuid().parse(id),projection=z.literal('1').optional().parse(questionPreflight);
  if (projection) {
   z.literal('mine').parse(view);
   return this.resources.questionPreflight(req.authUser,school,loanId);
  }
  return this.resources.detail(req.authUser,school,loanId,z.enum(['mine','loans']).optional().parse(view));
 }
 @Post('items/retained-writes/:key/discard') @HttpCode(200)
 discardItem(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Param('key') key: string) {
  return this.resources.discardItemWrite(req.authUser, school, z.uuid().parse(key));
 }
 @Post('loans/:id/retained-writes/:key/discard') @HttpCode(200)
 discardLoan(@Req() req: AuthenticatedRequest, @Param('schoolId') school: string, @Param('id') id: string, @Param('key') key: string) {
  return this.resources.discardLoanWrite(req.authUser, school, z.uuid().parse(id), z.uuid().parse(key));
 }
 @Get('loans/:id/confirmation') confirmation(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string,@Query('command_id') commandId:string){return this.resources.confirmation(req.authUser,school,z.uuid().parse(id),z.uuid().parse(commandId));}
 @Post('loans/:id/returns') @HttpCode(200) receive(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){return this.resources.recordReturn(req.authUser,school,z.uuid().parse(id),req.body);}
 @Post('loans/:id/due-date') @HttpCode(200) due(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){return this.resources.changeDue(req.authUser,school,z.uuid().parse(id),req.body);}
 @Get('loans/:id/custodians') custodians(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string,@Query() query:Record<string,string>){return this.resources.custodianOptions(req.authUser,school,z.uuid().parse(id),query);}
 @Post('loans/:id/responsibility') @HttpCode(200) responsibility(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){return this.resources.changeCustodian(req.authUser,school,z.uuid().parse(id),req.body);}
 @Post('loans/:id/questions') @HttpCode(200) async ask(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string){
  const loanId=z.uuid().parse(id);
  const input=resourceLoanQuestion.parse(req.body);
  const result=await this.resources.ask(req.authUser,school,loanId,input);
  if (!input.expected_question_route_revision) return result;
  const confirmed=await this.resources.confirmation(req.authUser,school,loanId,input.command_id).catch(()=>undefined);
  const receipt=confirmed?.state==='accepted' ? resourceLoanQuestionReceipt.safeParse(confirmed.result) : undefined;
  if (!receipt?.success || receipt.data.id!==loanId || receipt.data.revision!==input.expected_revision+1)
   throw new ServiceUnavailableException('The custodian question receipt could not be verified. Check the exact loan before trying again.');
  return receipt.data;
 }
 @Post('loans/:id/questions/:question/replies') @HttpCode(200) reply(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string,@Param('question') question:string){return this.resources.answer(req.authUser,school,z.uuid().parse(id),z.uuid().parse(question),req.body);}
 @Post('loans/:id/questions/:question/resolve') @HttpCode(200) resolve(@Req() req:AuthenticatedRequest,@Param('schoolId') school:string,@Param('id') id:string,@Param('question') question:string){return this.resources.answer(req.authUser,school,z.uuid().parse(id),z.uuid().parse(question),req.body,true);}
}
