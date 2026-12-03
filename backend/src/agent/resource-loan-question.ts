import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import {
  resourceLoanQuestion, resourceLoanQuestionDetails, resourceLoanQuestionReceipt, resourceLoanQuestionRouteRevision, resourceLoanReply,
} from '../resource-loans/resource-loans.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability, Portal } from './catalogue.js';

const portals:Portal[]=['principal','teacher','parent','student'];
const target=z.strictObject({id:z.uuid()});
const questionSource=z.strictObject({
  id:z.uuid(),title:z.string().min(1).max(300),asset_tag:z.string().min(1).max(160),
  revision:z.number().int().positive(),issued_at:z.iso.datetime(),
  custodian:z.strictObject({id:z.uuid(),label:z.string().min(1).max(300)}),
  outstanding_count:z.number().int().nonnegative(),has_open_question:z.boolean(),
  delivery_revision:resourceLoanQuestionRouteRevision.nullable(),
});
const sourceName='resource_loan_question_source';
const toolSchema=z.strictObject({record_id:z.uuid(),...resourceLoanQuestionDetails.shape});
const reviewBody=z.strictObject({
  ...resourceLoanQuestionDetails.shape,
  item:z.string().min(1).max(300),asset_tag:z.string().min(1).max(160),custodian:z.string().min(1).max(300),
  expected_revision:z.number().int().positive(),
});
const reviewInput=target.extend({
  body:reviewBody,basis_id:z.uuid(),custodian_person_id:z.uuid(),delivery_revision:resourceLoanQuestionRouteRevision,
});
const href=(id:string,questionId?:string)=>`/areas/resources?${new URLSearchParams({
  view:'mine',loan_id:id,...(questionId ? {question_id:questionId} : {}),
}).toString()}`;
const threadSourceName='read_resource_loan_questions';
const questionTarget=target.extend({question_id:z.uuid()});
const questionSelection=target.extend({question_id:z.uuid().optional()});
const threadReply=z.object({id:z.uuid(),note:resourceLoanReply.shape.note,actor_label:z.string(),
  recorded_at:z.iso.datetime({offset:true}),action:z.enum(['replied','resolved'])});
const threadQuestion=z.object({id:z.uuid(),state:z.enum(['open','resolved']),kind:z.enum(['question','returned_claim']),
  note:resourceLoanReply.shape.note,revision:z.number().int().positive(),claimed_return_at:z.iso.datetime({offset:true}).nullable(),
  replies:z.array(threadReply)});
const threadSnapshot=z.object({id:z.uuid(),title:z.string(),asset_tag:z.string(),revision:z.number().int().positive(),
  borrower:z.object({label:z.string()}),custodian:z.object({label:z.string()}),
  can_reply:z.boolean(),can_resolve:z.boolean(),questions:z.array(threadQuestion).max(50)});
const threadFields=resourceLoanReply.pick({note:true});
const threadTool=questionTarget.extend(threadFields.shape);
const threadReview=questionTarget.extend({basis_id:z.uuid(),expected_revision:z.number().int().positive(),
  body:threadFields.extend({item:z.string(),asset_tag:z.string(),borrower:z.string(),custodian:z.string(),question:z.string()})});

function respondToQuestion(resolve:boolean): Capability {
  const name=resolve?'resolve_resource_loan_question':'reply_to_resource_loan_question';
  const title=resolve?'Resolve an open borrowing question':'Reply privately to an open borrowing question';
  return {
    name,title,domain:'resources',portals,kind:'write',schema:threadReview,toolSchema:threadTool,
    description:resolve
      ? 'Prepare the named custodian’s explicit resolution of one exact open borrowing question and their stated explanation. This does not record a return or change custody.'
      : 'Prepare the exact reply supplied by the borrower or named custodian for this private borrowing question. The question stays open.',
    contract:resolve ? reviewed('Closes the exact question with the named custodian’s note without recording a return.', 'Resolve borrowing question')
      : reviewed('Records the exact private reply and leaves the borrowing question open.', 'Send borrowing reply'),
    parseArguments:raw=>threadTool.parse(raw),
    recordArguments:input=>({id:input.id,question_id:input.question_id}),
    prepare:{
      read:threadSourceName,
      input:input=>({id:input.id,question_id:input.question_id}),
      bind(input,raw){
        const exact=threadTool.parse(input),source=threadSnapshot.parse(raw);
        const question=source.questions.find(item=>item.id===exact.question_id);
        if(source.id!==exact.id||question?.state!=='open'||!(resolve?source.can_resolve:source.can_reply)) {
          throw new ConflictException('The current account cannot perform this action on the exact open question.');
        }
        return {id:exact.id,question_id:exact.question_id,expected_revision:source.revision,
          body:{note:exact.note,item:source.title,asset_tag:source.asset_tag,borrower:source.borrower.label,
            custodian:source.custodian.label,question:question.note}};
      },
    },
    request(input,scope,actionId){
      const exact=threadReview.parse(input);
      return {method:'POST',path:`/schools/${scope.schoolId}/resources/loans/${exact.id}/questions/${exact.question_id}/${resolve?'resolve':'replies'}`,
        body:resourceLoanReply.parse({note:exact.body.note,expected_revision:exact.expected_revision,command_id:actionId})};
    },
    receiptProjection(raw,input){
      const exact=threadReview.parse(input),after=threadSnapshot.parse(raw);
      const question=after.questions.find(item=>item.id===exact.question_id),reply=question?.replies[0];
      if(after.id!==exact.id||after.revision!==exact.expected_revision+1||question?.state!==(resolve?'resolved':'open')||
        reply?.action!==(resolve?'resolved':'replied')||reply.note!==exact.body.note) {
        throw new Error('The loan receipt did not match the reviewed question and response.');
      }
      return {id:after.id,revision:after.revision,question_id:question.id,reply_id:reply.id,status:question.state};
    },
    screen:input=>href(input.id,input.question_id),
  };
}

export const resourceLoanQuestionCapabilities:readonly Capability[] = [
  {
    name:sourceName,title:'Current borrowing question recipient',domain:'resources',
    description:'Rechecks the exact borrower, loan, revision and current custodian route.',
    portals,kind:'read',discoveryHidden:true,observationSafety:'verified_read',schema:target,
    contract:observed('Checks whether the named custodian can receive a private question on your loan.'),
    request:(input,scope)=>({method:'GET',path:`/schools/${scope.schoolId}/resources/loans/${input.id}`,query:{view:'mine',question_preflight:'1'}}),
    sourceProjection(raw,input){
      const source=questionSource.parse(raw);
      if (source.id!==input.id) throw new ConflictException('The borrowing question source changed.');
      return source;
    },
    screen:(input:{id:string})=>href(input.id),
  },
  {
    name:'ask_resource_loan_question',title:'Send a private borrowing question',domain:'resources',
    description:'Prepare a private question to the current custodian of your own existing loan. Use My borrowing to find the exact record. A returned_claim reports the physical return date and time actually supplied by the user. Ask if that time is missing. A claim does not record a return or change custody.',
    portals,kind:'write',schema:reviewInput,toolSchema,
    contract:reviewed('Sends the reviewed message to the named custodian’s work queue. A reported return is a claim only and does not settle custody.', 'Send question'),
    parseArguments(value){
      const {record_id,...provided}=toolSchema.parse(value);
      return {id:record_id,body:resourceLoanQuestionDetails.parse(provided)};
    },
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:sourceName,input:(args:{id:string})=>({id:args.id}),
      bind(args:{id:string;body:unknown},raw){
        const source=questionSource.parse(raw),provided=resourceLoanQuestionDetails.parse(args.body);
        if (source.id!==args.id) throw new ConflictException('The borrowing question source changed.');
        if (source.has_open_question) throw new ConflictException('Continue the existing question on this loan in Resources.');
        if (!source.delivery_revision) throw new ConflictException('The named custodian cannot currently receive a question.');
        if (provided.kind==='returned_claim' && (!source.outstanding_count ||
          Date.parse(provided.claimed_return_at!)<Date.parse(source.issued_at))) {
          throw new ConflictException('Only report a return on an outstanding loan with an observed time after issue.');
        }
        return {id:source.id,custodian_person_id:source.custodian.id,delivery_revision:source.delivery_revision,
          body:{...provided,item:source.title,asset_tag:source.asset_tag,custodian:source.custodian.label,expected_revision:source.revision}};
      },
    },
    request(input,scope,actionId){
      const exact=reviewInput.parse(input);
      const {kind,note,claimed_return_at,expected_revision}=exact.body;
      const body=resourceLoanQuestion.parse({kind,note,claimed_return_at,expected_revision,command_id:z.uuid().parse(actionId),
        expected_question_route_revision:exact.delivery_revision});
      return {method:'POST',path:`/schools/${scope.schoolId}/resources/loans/${exact.id}/questions`,body};
    },
    screen(input,_scope,result){
      const exact=reviewInput.parse(input),proof=resourceLoanQuestionReceipt.safeParse(result);
      return href(exact.id,proof.success && proof.data.id===exact.id && proof.data.revision===exact.body.expected_revision+1 &&
        proof.data.recipient_person_id===exact.custodian_person_id ? proof.data.question_id : undefined);
    },
  },
  {
    name:threadSourceName,title:'Read an exact borrowing question and its replies',domain:'resources',portals,
    description:'Read private questions and recent replies for one exact loan as its borrower or current named custodian. Resolve the loan using My borrowing or the managed loan queue. A reported return remains a claim.',
    kind:'read',schema:questionSelection,observationSafety:'verified_read',
    contract:observed('Reads the exact owner-authorized private borrowing thread without acknowledging or changing it.'),
    request:(input,scope)=>({method:'GET',path:`/schools/${scope.schoolId}/resources/loans/${questionSelection.parse(input).id}`,query:{view:'mine'}}),
    sourceProjection(raw,input){
      const {id,question_id}=questionSelection.parse(input),source=threadSnapshot.parse(raw);
      if(source.id!==id)throw new ConflictException('The returned borrowing thread does not match the selected loan.');
      const questions=question_id?source.questions.filter(item=>item.id===question_id):source.questions.slice(0,10);
      if(question_id&&!questions.length)throw new ConflictException('This borrowing question is unavailable.');
      return {...source,questions:questions.map(item=>({...item,replies:item.replies.slice(0,8)}))};
    },
    screen:input=>href(input.id,input.question_id),
  },
  respondToQuestion(false),
  respondToQuestion(true),
];
