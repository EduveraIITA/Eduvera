import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import {
  assignmentDraft, assignmentHandoverReceipt, assignmentPublication, assignmentReceipts, assignmentResponseCodeUnits, assignmentReview,
  assignmentReviewerHandover, offeringAssignmentDraft, offeringAssignmentReceipts,
} from '../learning/learning-assignment.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, ApiCommand, Capability, Portal } from './catalogue.js';
import { stableHash } from './stable-hash.js';

const staff: Portal[] = ['principal', 'teacher'];
const domain = 'diary';
const route = '/learning/assignments/';
const handoverRoute = `${route}review-handovers/`;
const id = z.uuid();
const revision = z.number().int().positive();
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const page = z.number().int().min(1).max(10000);
const title = assignmentDraft.shape.title;
const draftFields = assignmentDraft.pick({title:true,instructions:true,due_at:true,cutoff_at:true,submission_mode:true,max_attempts:true});
const contextTarget = z.strictObject({context:z.enum(['class','offering']),context_id:id});
const overviewTarget = contextTarget.extend({page:page.optional(),option_search:z.string().trim().min(1).max(160).optional()});
const assignmentTarget = contextTarget.extend({id});
const detailTarget = assignmentTarget.extend({page:page.optional()});
const learnerTarget = assignmentTarget.extend({learner_id:id});
const attemptTarget = learnerTarget.extend({attempt_number:revision.optional()});
const reviewBasisTarget = learnerTarget.extend({attempt_id:id});
const selections = z.strictObject({reviewer_id:id.optional(),term_id:id.optional(),subject_id:id.nullable().optional()});
const authoringForm = draftFields.extend(selections.shape).extend({reviewer_id:id});
const editForm = selections.extend({title:title.optional(),instructions:draftFields.shape.instructions.optional(),
  due_at:draftFields.shape.due_at.unwrap().optional(),cutoff_at:draftFields.shape.cutoff_at.unwrap().optional(),
  submission_mode:draftFields.shape.submission_mode.unwrap().optional(),max_attempts:draftFields.shape.max_attempts.unwrap().optional()})
  .refine(value=>Object.keys(value).length>0,'Choose a draft field to change.');
const createTool = contextTarget.extend({body:authoringForm});
const editTool = assignmentTarget.extend({body:editForm});
const reviewTool = reviewBasisTarget.extend({body:assignmentReview.pick({decision:true,feedback:true})});
const authoringLookup = contextTarget.extend(selections.shape);
const draftLookup = assignmentTarget.extend(selections.shape);

const choice = z.object({id,name:z.string().trim().min(1).max(180)});
const reviewer = choice.extend({subject_id:id.nullable()});
const contextOptions = z.object({
  context:contextTarget.shape.context,class_section:z.object({id,label:z.string().min(1).max(180)}).optional(),offering:choice.optional(),
  timezone:z.string(),can_create:z.boolean(),can_general:z.boolean(),
  terms:z.array(choice),subjects:z.array(choice),reviewers:z.array(reviewer),
});
const assignmentRow = z.object({
  id, school_id:id, context_kind:z.enum(['class_term','learning_offering']),class_section_id:id.nullable(),offering_id:id.nullable(),
  term_id:id.nullable(),subject_id:id.nullable(),reviewer_id:id,revision,state:z.enum(['draft','published']),title,
  due_at:assignmentDraft.shape.due_at,cutoff_at:assignmentDraft.shape.cutoff_at,
});
const draftRow = assignmentRow.extend(draftFields.shape);
const progress = z.object({items:z.array(z.object({id,name:z.string(),status:z.enum(['not_started','submitted','changes_requested','reviewed'])})).max(10),
  total:z.number().int().nonnegative(),submitted:z.number().int().nonnegative(),needs_review:z.number().int().nonnegative(),page,has_more:z.boolean()});
const detailResponse = z.object({item:draftRow,can_edit:z.boolean(),can_review:z.boolean(),timezone:z.string(),
  publication_preview:z.object({count:z.number().int().nonnegative(),audience_hash:hash}).nullable(),
  authoring_options:contextOptions.optional(),progress});
const submittedAttempt = z.object({
  id, attempt_number:revision,body:z.string().max(assignmentResponseCodeUnits),submitted_at:z.iso.datetime({offset:true}),
  manifest_hash:hash,late:z.boolean(),files:z.array(z.object({original_name:z.string().max(255),size_bytes:z.number().int().nonnegative()})).max(3),
  review:assignmentReview.pick({decision:true,feedback:true}).strip().nullable(),
});
const reviewerResponse = z.object({
  item:assignmentRow,context:z.literal('reviewer'),learner:choice,state:z.enum(['not_started','submitted','changes_requested','reviewed']),
  can_review:z.boolean(),can_request_changes:z.boolean(),attempts:z.array(z.unknown()),
});
const saveBody = draftFields.extend({reviewer_id:id,term_id:id.nullable(),subject_id:id.nullable(),
  learning_context:z.string(),campus_timezone:z.string()});
const createReview = contextTarget.extend({id,body:saveBody,basis_id:id});
const editReview = createReview.extend({expected_revision:revision});
const publishReview = assignmentTarget.extend({
  expected_revision:revision,audience_hash:hash,basis_id:id,
  body:saveBody.extend({audience_count:z.number().int().positive()}),
});
const submissionReview = learnerTarget.extend({
  attempt_id:id,expected_revision:revision,basis_id:id,
  body:reviewTool.shape.body.extend({assignment_title:title,learner_name:choice.shape.name,attempt_number:revision}),
});
const handoverList = z.strictObject({page:page.optional()});
const handoverRead = z.strictObject({id,reviewer_id:id.optional()});
const handoverTool = z.strictObject({id,body:assignmentReviewerHandover.pick({reviewer_id:true,reason:true})});
const handoverApproval = handoverTool.extend({
  expected_revision:revision,preview_hash:hash,basis_id:id,
  body:handoverTool.shape.body.extend({assignment_title:title,previous_reviewer:choice.shape.name,
    pending_reviews:z.number().int().nonnegative(),requested_revisions:z.number().int().nonnegative()}),
});
const handoverSummary = z.object({id,title,revision,reviewer:choice.extend({current:z.boolean()}),
  pending_reviews:z.number().int().nonnegative(),requested_revisions:z.number().int().nonnegative()});
const handoverDetail = handoverSummary.extend({
  preview_hash:hash,reviewers:z.array(choice),
  history:z.array(z.object({id,source_revision:revision,reason:assignmentReviewerHandover.shape.reason,
    created_at:z.iso.datetime({offset:true}),previous_reviewer_id:id,reviewer_id:id})).max(20),
});

type ContextTarget = z.infer<typeof contextTarget>;
type AssignmentTarget = z.infer<typeof assignmentTarget>;
type Selection = z.infer<typeof selections>;
type Options = ReturnType<typeof projectOptions>;
type DraftRow = z.infer<typeof draftRow>;
type SaveBody = z.infer<typeof saveBody>;

function contextParams(target:ContextTarget) {
  return target.context==='class' ? {class_section_id:target.context_id} : {offering_id:target.context_id};
}
function screen(target:ContextTarget & {id?:string|undefined;learner_id?:string|undefined;page?:number|undefined}) {
  return `/areas/messages/assignments?${new URLSearchParams({scope:target.context,...contextParams(target),
    ...(target.id ? {assignment:target.id} : {}),...(target.learner_id ? {learner:target.learner_id} : {}),
    ...(target.page && target.page>1 ? {page:String(target.page)} : {}),
  }).toString()}`;
}
function detailPath(target:AssignmentTarget) { return `${route}${target.id}/`; }
function attemptPath(target:z.infer<typeof learnerTarget>) {
  return `${detailPath(target)}${target.context==='class'?'work':'people'}/${target.learner_id}/`;
}
function handoverScreen(input:{id?:string|undefined;page?:number|undefined}) {
  return `/areas/messages/assignments?${new URLSearchParams({scope:'review_handover',
    ...(input.id?{assignment:input.id}:{}),...(input.page&&input.page>1?{page:String(input.page)}:{})}).toString()}`;
}
function assertAssignment(item:z.infer<typeof assignmentRow>,target:ContextTarget & {id?:string},scope:AgentScope) {
  const classSource = target.context==='class';
  if (item.school_id!==scope.schoolId || target.id && item.id!==target.id ||
      (classSource ? item.context_kind!=='class_term'||item.class_section_id!==target.context_id
        : item.context_kind!=='learning_offering'||item.offering_id!==target.context_id)) {
    throw new ForbiddenException('The assignment is unavailable in this learning context.');
  }
}
function projectOptions(raw:unknown,target:ContextTarget, preferred:Selection={},search?:string) {
  const owner=contextOptions.parse(raw), group=owner.context==='class' && owner.class_section
    ? {id:owner.class_section.id,name:owner.class_section.label} : owner.offering;
  if (!group || owner.context!==target.context || group.id!==target.context_id) throw new ForbiddenException('The authorized learning context changed.');
  const query=search?.normalize('NFKC').toLocaleLowerCase('en-IN');
  const bounded=<T extends z.infer<typeof choice>>(items:T[],selected?:string|null) => {
    const matches=query ? items.filter(item=>item.name.normalize('NFKC').toLocaleLowerCase('en-IN').includes(query)) : items;
    const ordered=selected ? [...matches.filter(item=>item.id===selected),...matches.filter(item=>item.id!==selected)] : matches;
    return {items:ordered.slice(0,40),has_more:ordered.length>40};
  };
  return {group,timezone:owner.timezone,can_create:owner.can_create,can_general:owner.can_general,
    terms:bounded(owner.terms,preferred.term_id),subjects:bounded(owner.subjects,preferred.subject_id),reviewers:bounded(owner.reviewers,preferred.reviewer_id)};
}
function validateSourceChoices(options:Options, target:ContextTarget, selection:{reviewer_id:string;term_id:string|null;subject_id:string|null}) {
  if (!options.can_create) throw new ForbiddenException('Your current teaching appointment cannot save this assignment.');
  if (target.context==='class' && (!options.terms.items.some(item=>item.id===selection.term_id) ||
      (selection.subject_id ? !options.subjects.items.some(item=>item.id===selection.subject_id) : !options.can_general))) {
    throw new BadRequestException('Choose the current authorized class term and subject, or general class work if offered.');
  }
  if (target.context==='offering' && (selection.term_id || selection.subject_id)) {
    throw new BadRequestException('Choose the learning offering directly. Class term and subject choices do not apply.');
  }
  if (!options.reviewers.items.some(item=>item.id===selection.reviewer_id &&
      (!item.subject_id || item.subject_id===selection.subject_id))) {
    throw new BadRequestException('Choose a currently eligible reviewer for this assignment context.');
  }
}
function buildSaveBody(target:ContextTarget,options:Options,form:z.infer<typeof editForm>,current?:DraftRow):SaveBody {
  const term = options.terms.items.length===1 && !options.terms.has_more ? options.terms.items[0]!.id : null;
  const input={...current,...form,reviewer_id:form.reviewer_id??current?.reviewer_id,
    term_id:form.term_id??current?.term_id??term,
    subject_id:form.subject_id===undefined ? current?.subject_id??null : form.subject_id,
    learning_context:options.group.name,campus_timezone:options.timezone};
  const body=saveBody.strip().parse(input);
  validateSourceChoices(options,target,body);
  if (body.cutoff_at && body.due_at && Date.parse(body.cutoff_at)<Date.parse(body.due_at)) {
    throw new BadRequestException('The submission cutoff cannot precede the due time.');
  }
  return body;
}
function draftRequest(input:unknown,commandId:string|undefined,creating:boolean):ApiCommand {
  const command=id.parse(commandId), data=creating ? {...createReview.parse(input),expected_revision:0} : editReview.parse(input);
  if (creating && data.id!==data.context_id) throw new ConflictException('The new draft must retain its selected learning context.');
  const assignmentId=creating ? command : data.id;
  const common={...draftFields.strip().parse(data.body),assignment_id:assignmentId,reviewer_id:data.body.reviewer_id,
    expected_revision:data.expected_revision,command_id:command};
  const body=data.context==='class'
    ? assignmentDraft.parse({...common,class_section_id:data.context_id,term_id:data.body.term_id,subject_id:data.body.subject_id})
    : offeringAssignmentDraft.parse({...common,context_kind:'learning_offering',offering_id:data.context_id});
  return {method:creating?'POST':'PATCH',path:creating?route:detailPath({...data,id:assignmentId}),body};
}
function draftSnapshot(raw:unknown,target:z.infer<typeof draftLookup>,scope:AgentScope) {
  const result=detailResponse.parse(raw);
  assertAssignment(result.item,target,scope);
  const item={...result.item,reviewer_id:target.reviewer_id??result.item.reviewer_id,
    term_id:target.term_id??result.item.term_id,subject_id:target.subject_id===undefined?result.item.subject_id:target.subject_id};
  const selected=result.authoring_options ? projectOptions(result.authoring_options,target,{...item,term_id:item.term_id??undefined}) : null;
  const exactChoice=<T extends z.infer<typeof choice>>(options:{items:T[];has_more:boolean},value:string|null) =>
    ({items:options.items.filter(option=>option.id===value),has_more:false});
  const options=selected ? {...selected,reviewers:exactChoice(selected.reviewers,item.reviewer_id),
    terms:exactChoice(selected.terms,item.term_id),subjects:exactChoice(selected.subjects,item.subject_id)} : null;
  return {item,can_edit:result.can_edit,publication_preview:result.publication_preview,options};
}
function reviewerSource(raw:unknown,target:z.infer<typeof learnerTarget>,scope:AgentScope) {
  const result=reviewerResponse.parse(raw);
  assertAssignment(result.item,target,scope);
  if (result.learner.id!==target.learner_id) throw new ForbiddenException('The learner is unavailable in this assignment.');
  return result;
}
function readAttempt(raw:unknown,target:z.infer<typeof attemptTarget>,scope:AgentScope) {
  const result=reviewerSource(raw,target,scope);
  const latest = result.attempts.length ? submittedAttempt.parse(result.attempts[0]) : null;
  const selected = target.attempt_number===undefined ? latest : result.attempts.map(attempt=>z.object({attempt_number:revision}).parse(attempt).attempt_number)
    .indexOf(target.attempt_number);
  if (typeof selected==='number' && selected<0) throw new BadRequestException('That submitted attempt is unavailable.');
  const attempt = typeof selected==='number' ? submittedAttempt.parse(result.attempts[selected]) : selected;
  return {assignment:{id:result.item.id,title:result.item.title,revision:result.item.revision},learner:result.learner,
    state:result.state,can_review:result.can_review,can_request_changes:result.can_request_changes,
    latest:latest ? {id:latest.id,attempt_number:latest.attempt_number} : null,attempt};
}
const reviewEligibilityLookup = 'staff_assignment_review_basis';
const draftBasisLookup = 'staff_assignment_draft_basis';
const creationBasisLookup = 'staff_assignment_authoring_basis';
const exactHistory = (saved:unknown,current:unknown)=>stableHash(saved)===stableHash(current);
const selectionRefs = (input:Record<string,unknown>) => {
  const fields=z.object({context_id:id,id:id.optional(),body:selections.strip()}).parse(input);
  return [fields.context_id,fields.id,fields.body.term_id,fields.body.subject_id,fields.body.reviewer_id];
};
const draftReceipt = (raw:unknown,target:string,expected:number) => {
  const result=assignmentReceipts.saved.strip().parse(raw);
  if (result.id!==target || result.revision!==expected+1) throw new ConflictException('The app did not confirm the expected draft revision.');
  return result;
};

export const assignmentParityCapabilities:Capability[] = [
  {
    name:'read_assignment_authoring',title:'Available assignment drafts and authoring choices',domain,portals:staff,kind:'read',
    description:'Find assigned class or learning offering drafts, current terms, subjects, and eligible human reviewers. Find a named context through find_tools with its label. Use option_search by name when choices exceed the displayed limit.',
    schema:overviewTarget,observationSafety:'verified_read',contract:observed('Reads the signed-in instructor’s exact learning context and current authoring options.'),
    request:input=>{const target=overviewTarget.parse(input);return {method:'GET',path:route,query:{...contextParams(target),page:target.page??1}};},
    sourceProjection(raw,input,scope) {
      const target=overviewTarget.parse(input), listed=z.object({items:z.array(assignmentRow).max(10),page,has_more:z.boolean()}).parse(raw);
      const options=projectOptions(raw,target,{},target.option_search);
      const items=listed.items.map(item=>{
        assertAssignment(item,target,scope);
        return {id:item.id,title:item.title,state:item.state,revision:item.revision,due_at:item.due_at};
      });
      return {...options,...listed,items};
    },
    screen,
  },
  {
    name:creationBasisLookup,title:'Current assignment creation options',domain,portals:staff,kind:'read',discoveryHidden:true,
    description:'Checks current authoring choices for one exact class or offering.',
    schema:authoringLookup,contract:observed('Checks current authorization and options without saving instructions.'),observationSafety:'verified_read',
    request:input=>({method:'GET',path:route,query:contextParams(authoringLookup.parse(input))}),
    sourceProjection: (raw,input)=>{const target=authoringLookup.parse(input);return projectOptions(raw,target,target);},screen,
  },
  {
    name:'read_staff_assignment',title:'Exact staff assignment and learner progress',domain,portals:staff,kind:'read',
    description:'Read one current assignment you authored or are assigned to review. Includes instructions and one page of submitted/status information if published. Use an exact assignment ID from its authorized class or offering.',
    schema:detailTarget,observationSafety:'verified_read',contract:observed('Reads one assignment and its current eligible learner progress.'),
    request:input=>{const target=detailTarget.parse(input);return {method:'GET',path:detailPath(target),query:{page:target.page??1}};},
    sourceProjection(raw,input,scope) {
      const target=detailTarget.parse(input),result=detailResponse.parse(raw);
      assertAssignment(result.item,target,scope);
      const item=draftRow.omit({school_id:true}).parse(result.item);
      return {item,progress:result.progress,can_edit:result.can_edit,can_review:result.can_review,
        publication_audience_count:result.publication_preview?.count??null,timezone:result.timezone};
    },
    historySourceMatches:exactHistory,screen,
  },
  {
    name:draftBasisLookup,title:'Exact saved assignment draft and current publication preview',domain,portals:staff,kind:'read',discoveryHidden:true,
    description:'Checks the exact version, current authoring choices and owning audience preview.',
    schema:draftLookup,observationSafety:'verified_read',contract:observed('Checks one exact assignment before a requested change.'),
    request:input=>({method:'GET',path:detailPath(draftLookup.parse(input)),query:{authoring:1}}),
    sourceProjection:(raw,input,scope)=>draftSnapshot(raw,draftLookup.parse(input),scope),screen,
  },
  {
    name:'create_staff_assignment',title:'Save a new private assignment draft',domain,portals:staff,kind:'write',
    description:'Prepare reviewed instructions for one exact class or learning offering. Resolve its ID and the eligible named reviewer first. Supply exact title and instructions. For a class choose its authorized subject or explicitly use general work. The review saves a draft only, without publishing to learners.',
    schema:createReview,toolSchema:createTool,parseArguments:input=>createTool.parse(input),recordArguments:selectionRefs,
    contract:reviewed('Saves new private assignment instructions for the exact learning context and named reviewer.','Save assignment draft'),
    prepare:{read:creationBasisLookup,input:args=>({...contextTarget.strip().parse(args),...selections.strip().parse(args.body)}),
      bind:(args,options:Options)=>({...contextTarget.strip().parse(args),id:args.context_id,body:buildSaveBody(args,options,args.body)})},
    request:(input,_scope,commandId)=>draftRequest(input,commandId,true),
    receiptProjection:(raw,_input,_scope,actionId)=>draftReceipt(raw,actionId,0),
    screen:(input,_scope,result)=>screen({...input,id:assignmentReceipts.saved.strip().safeParse(result).data?.id}),
  },
  {
    name:'edit_staff_assignment',title:'Edit existing unpublished assignment instructions',domain,portals:staff,kind:'write',
    description:'Prepare changes to your exact current saved draft. Supply only changed fields; the app retains its other instructions, options and context. Published instructions cannot be edited through this action.',
    schema:editReview,toolSchema:editTool,parseArguments:input=>editTool.parse(input),recordArguments:selectionRefs,
    contract:reviewed('Saves the exact reviewed replacement instructions and submission options on the existing private draft.','Save assignment changes'),
    prepare:{read:draftBasisLookup,input:args=>({...assignmentTarget.strip().parse(args),...selections.strip().parse(args.body)}),
      bind:(args,basis:ReturnType<typeof draftSnapshot>)=>{
        if (!basis.can_edit || !basis.options) throw new ConflictException('Only the author can change an unpublished assignment draft.');
        return {...assignmentTarget.strip().parse(args),expected_revision:basis.item.revision,
          body:buildSaveBody(args,basis.options,args.body,basis.item)};
      }},
    request:(input,_scope,commandId)=>draftRequest(input,commandId,false),
    receiptProjection:(raw,input)=>{
      const {id,expected_revision}=editReview.parse(input);
      return draftReceipt(raw,id,expected_revision);
    },
    screen,
  },
  {
    name:'publish_staff_assignment',title:'Publish a saved assignment to its current learners',domain,portals:staff,kind:'write',
    description:'Prepare publication of your exact saved assignment draft. Shows the saved instructions, named reviewer, submission rules and the current audience count. Publication freezes instructions and audience; it needs a separate confirmation after saving.',
    schema:publishReview,toolSchema:assignmentTarget,parseArguments:input=>assignmentTarget.parse(input),
    contract:reviewed('Publishes these exact saved instructions to the reviewed current audience with the named reviewer.','Publish assignment'),
    prepare:{read:draftBasisLookup,input:args=>assignmentTarget.parse(args),bind:(args,basis:ReturnType<typeof draftSnapshot>)=>{
      const {item,options,publication_preview:preview}=basis;
      if (!basis.can_edit || !options || !preview?.count || preview.count>(args.context==='class'?1000:100)) {
        throw new ConflictException('This draft does not have an eligible publication audience and current author.');
      }
      return {...assignmentTarget.parse(args),expected_revision:item.revision,audience_hash:preview.audience_hash,
        body:{...buildSaveBody(args,options,{},item),audience_count:preview.count}};
    }},
    request:(input,_scope,commandId)=>{
      const target=publishReview.parse(input);
      return {method:'POST',path:`${detailPath(target)}publish/`,body:assignmentPublication.parse({
        command_id:commandId,expected_revision:target.expected_revision,audience_hash:target.audience_hash,
      })};
    },
    receiptProjection:(raw,input)=>{
      const target=publishReview.parse(input),result=assignmentReceipts.published.strip().parse(raw);
      if (result.id!==target.id||result.revision!==target.expected_revision+1||result.audience_count!==target.body.audience_count) {
        throw new ConflictException('The app did not confirm publication to the reviewed audience.');
      }
      return result;
    },
    screen,
  },
  {
    name:'read_assignment_attempt',title:'Read an exact learner’s submitted assignment attempt',domain,portals:staff,kind:'read',
    description:'Only the current assigned reviewer can read one learner’s exact submitted attempt and any decision. Use the learner from assignment progress, and supply an attempt number for older attempts. Private learner drafts and attachment bytes are unavailable.',
    schema:attemptTarget,observationSafety:'verified_read',contract:observed('Reads submitted work and its recorded review through current assignment reviewer access.'),
    request:input=>({method:'GET',path:attemptPath(attemptTarget.parse(input))}),
    sourceProjection:(raw,input,scope)=>readAttempt(raw,attemptTarget.parse(input),scope),
    modelProjection(data:ReturnType<typeof readAttempt>) {
      if (!data.attempt || data.attempt.body.length<=3000) return data;
      const {body,...attempt}=data.attempt;
      return {...data,attempt:{...attempt,response_excerpt:body.slice(0,3000),response_characters:body.length,
        note:'This is an excerpt. Open the source to read the complete response.'}};
    },
    historySourceMatches:exactHistory,screen,
  },
  {
    name:reviewEligibilityLookup,title:'Current review eligibility for an exact submitted attempt',domain,portals:staff,kind:'read',discoveryHidden:true,
    description:'Confirms the learner, latest submitted attempt and current reviewer eligibility without exposing response content.',
    schema:reviewBasisTarget,observationSafety:'verified_read',contract:observed('Checks the exact submitted attempt and review route without changing it.'),
    request:input=>({method:'GET',path:attemptPath(reviewBasisTarget.parse(input))}),
    sourceProjection(raw,input,scope) {
      const target=reviewBasisTarget.parse(input),result=reviewerSource(raw,target,scope);
      const attemptId=z.object({id});
      const exact=result.attempts.find(attempt=>attemptId.parse(attempt).id===target.attempt_id);
      if (!exact) throw new ConflictException('This submitted attempt is unavailable.');
      const attempt=submittedAttempt.parse(exact),latest=attemptId.parse(result.attempts[0]);
      return {assignment:{id:result.item.id,title:result.item.title,revision:result.item.revision},learner:result.learner,
        can_review:result.can_review,can_request_changes:result.can_request_changes,is_latest:latest.id===attempt.id,
        attempt:{id:attempt.id,attempt_number:attempt.attempt_number,manifest_hash:attempt.manifest_hash}};
    },
    screen,
  },
  {
    name:'review_assignment_attempt',title:'Record specified assignment feedback or request changes',domain,portals:staff,kind:'write',
    description:'The assigned reviewer may send the exact feedback they specify and either mark the latest attempt reviewed or request changes. Read that learner’s exact submitted attempt first. Do not choose a judgment or invent feedback on the reviewer’s behalf. This action does not record a grade.',
    schema:submissionReview,toolSchema:reviewTool,parseArguments:input=>reviewTool.parse(input),
    recordArguments:input=>{const target=reviewTool.parse(input);return [target.id,target.context_id,target.learner_id,target.attempt_id];},
    contract:reviewed('Records the exact reviewer feedback against the selected submitted attempt. Requesting changes can open a learner task.','Send assignment feedback'),
    prepare:{read:reviewEligibilityLookup,input:args=>reviewBasisTarget.strip().parse(args),bind:(args,basis:{
      assignment:{title:string};learner:{name:string};can_review:boolean;can_request_changes:boolean;is_latest:boolean;attempt:{id:string;attempt_number:number};
    })=>{
      if (!basis.is_latest || basis.attempt.id!==args.attempt_id || !basis.can_review ||
          args.body.decision==='request_changes'&&!basis.can_request_changes) {
        throw new ConflictException('This exact attempt is no longer eligible for the requested review.');
      }
      return {...learnerTarget.strip().parse(args),attempt_id:basis.attempt.id,expected_revision:basis.attempt.attempt_number,
        body:{...args.body,assignment_title:basis.assignment.title,learner_name:basis.learner.name,attempt_number:basis.attempt.attempt_number}};
    }},
    request:(input,_scope,commandId)=>{
      const target=submissionReview.parse(input);
      return {method:'POST',path:`${attemptPath(target)}review/`,body:assignmentReview.parse({
        ...reviewTool.shape.body.strip().parse(target.body),command_id:commandId,review_id:commandId,
        attempt_id:target.attempt_id,expected_revision:target.expected_revision,
      })};
    },
    receiptProjection:(raw,input)=>{
      const target=submissionReview.parse(input);
      const result=target.context==='class' ? assignmentReceipts.reviewed.strip().parse(raw) : offeringAssignmentReceipts.reviewed.strip().parse(raw);
      if (result.id!==target.id||('student_id' in result?result.student_id:result.person_id)!==target.learner_id||
          result.attempt_id!==target.attempt_id||result.decision!==target.body.decision) {
        throw new ConflictException('The app did not confirm the reviewed assignment attempt and decision.');
      }
      return result;
    },
    screen,
  },
  {
    name:'list_assignment_review_handovers',title:'Published assignments available for reviewer handover',domain,portals:['principal'],kind:'read',
    description:'List published assignments and reviewer status for authorized campus setup. Shows pending counts only. No private work, attempt text or feedback is exposed.',
    schema:handoverList,observationSafety:'verified_read',contract:observed('Reads current assignment review responsibility and pending counts.'),
    request:input=>({method:'GET',path:handoverRoute,query:{page:handoverList.parse(input).page??1}}),
    sourceProjection:raw=>z.object({items:z.array(handoverSummary).max(10),page,has_more:z.boolean()}).parse(raw),
    screen:handoverScreen,
  },
  {
    name:'read_assignment_review_handover',title:'Exact reviewer handover and eligible successors',domain,portals:['principal'],kind:'read',
    description:'Read the exact published assignment, current review responsibility and eligible replacement reviewers. This setup view contains no submitted work or private drafts.',
    schema:handoverRead,observationSafety:'verified_read',contract:observed('Reads the exact setup-owned reviewer handover and current candidates.'),
    request:input=>({method:'GET',path:`${handoverRoute}${handoverRead.parse(input).id}/`}),
    sourceProjection(raw,input) {
      const target=handoverRead.parse(input),source=handoverDetail.parse(raw);
      if (source.id!==target.id) throw new ForbiddenException('The published assignment is unavailable.');
      const candidates=target.reviewer_id?source.reviewers.filter(item=>item.id===target.reviewer_id):source.reviewers;
      return {...source,reviewers:candidates.slice(0,40),reviewers_truncated:candidates.length>40};
    },
    modelProjection(input:z.infer<typeof handoverDetail>) {
      return {...input,preview_hash:undefined};
    },
    screen:handoverScreen,
  },
  {
    name:'transfer_assignment_review',title:'Transfer assignment review to a currently eligible reviewer',domain,portals:['principal'],kind:'write',
    description:'Prepare the setup owner’s exact published assignment handover. Use the candidate named by the user and the reason they give. Only an already eligible reviewer can receive this assignment’s submitted history and pending tasks. This action grants no new teaching authority.',
    schema:handoverApproval,toolSchema:handoverTool,parseArguments:input=>handoverTool.parse(input),
    recordArguments:input=>{const target=handoverTool.parse(input);return [target.id,target.body.reviewer_id];},
    contract:reviewed('Transfers this assignment’s existing review responsibility and pending work to the exact already eligible reviewer.','Confirm reviewer handover'),
    prepare:{read:'read_assignment_review_handover',input:args=>({id:args.id,reviewer_id:args.body.reviewer_id}),
      bind:(args,source:z.infer<typeof handoverDetail>)=>{
        if (source.id!==args.id || !source.reviewers.some(item=>item.id===args.body.reviewer_id)) {
          throw new BadRequestException('Choose an eligible successor for this exact assignment.');
        }
        return {id:source.id,expected_revision:source.revision,preview_hash:source.preview_hash,body:{
          ...args.body,assignment_title:source.title,previous_reviewer:source.reviewer.name,
          pending_reviews:source.pending_reviews,requested_revisions:source.requested_revisions,
        }};
      }},
    request:(input,_scope,commandId)=>{
      const target=handoverApproval.parse(input);
      return {method:'POST',path:`${handoverRoute}${target.id}/`,body:assignmentReviewerHandover.parse({
        ...handoverTool.shape.body.strip().parse(target.body),expected_revision:target.expected_revision,
        preview_hash:target.preview_hash,command_id:commandId,
      })};
    },
    receiptProjection:(raw,input,_scope,actionId)=>{
      const target=handoverApproval.parse(input),result=assignmentHandoverReceipt.strip().parse(raw);
      if (result.id!==target.id||result.handover_id!==actionId||result.revision!==target.expected_revision+1||
          result.reviewer_id!==target.body.reviewer_id||result.reviews_reissued!==target.body.pending_reviews) {
        throw new ConflictException('The app did not confirm the exact reviewer and expected assignment handover.');
      }
      return result;
    },
    screen:handoverScreen,
  },
];
