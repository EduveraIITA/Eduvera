import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { messageConversationsHref } from '../chat/chat-links.js';
import {
  cancelNoticeSchema, createNoticeSchema, noticePrioritySchema, noticeResponseModeSchema, noticeReviewOperation,
  publishNoticeSchema, updateNoticeSchema,
} from '../notices/notices.schemas.js';
import { observed, reviewed } from './capability-contract.js';
import type { AgentScope, Capability, Portal } from './catalogue.js';
import { stableHash } from './stable-hash.js';

const all: Portal[] = ['principal', 'teacher', 'parent', 'student'];
const staff: Portal[] = ['principal', 'teacher'];
const uuid = z.uuid();
const optionalCursor = z.string().max(2048).optional();
const messagesPath = (id?: string) => `/chat/conversations${id ? `/${id}` : ''}`;
const family = (scope: AgentScope) => scope.portal === 'parent' || scope.portal === 'student';
function learnerScope(scope: AgentScope) {
  if (!family(scope)) return {};
  if (!scope.studentId) throw new ForbiddenException('Choose a learner before opening the conversation.');
  return { student_id: scope.studentId };
}
function messageScreen(scope: AgentScope, conversationId?: string) {
  const student = family(scope) ? scope.studentId : null;
  return messageConversationsHref({ ...(conversationId ? { conversationId } : {}), studentId: student,
    relationshipScope: student ? scope.portal === 'parent' ? 'dependent' : 'self' : null });
}

const target = z.strictObject({ id: uuid });
const conversation = z.object({ id: uuid, school_id: uuid, context_student_id: uuid.nullable(), title: z.string(),
  kind: z.string(), group_type: z.string().nullable(), can_post: z.boolean(), unread_count: z.number().int().nonnegative(),
  last_message_at: z.iso.datetime({ offset: true }), member_count: z.number().int().nonnegative() });
type Conversation = z.infer<typeof conversation>;
function assertConversation(row: Pick<Conversation, 'id' | 'school_id' | 'context_student_id'>, scope: AgentScope, id?: unknown) {
  if (row.school_id !== scope.schoolId || id !== undefined && row.id !== id ||
    family(scope) && row.context_student_id !== null && row.context_student_id !== scope.studentId) {
    throw new ConflictException('The conversation did not match the current campus and learner.');
  }
}
const directory = z.object({ results: z.array(conversation).max(20), has_more: z.boolean(), next_cursor: z.string().max(2048).nullable() });
const message = z.object({ id: uuid, conversation_id: uuid, sender_name: z.string(),
  body: z.string().max(4000), message_type: z.string(), reply_to_id: uuid.nullable(), is_deleted: z.boolean(), is_mine: z.boolean(),
  created_at: z.iso.datetime({ offset: true }), updated_at: z.iso.datetime({ offset: true }),
  attachment: z.object({ original_name: z.string(), content_type: z.string(), size_bytes: z.number().int().nonnegative() }).nullable() });
const messagePage = z.object({ results: z.array(message).max(50), has_more: z.boolean(), next_cursor: z.string().max(2048).nullable() });
const recipientPage = z.object({ results: z.array(z.object({ id: uuid, name: z.string(), school_id: uuid,
  membership_role: z.enum(['admin', 'staff', 'student', 'guardian']), detail: z.string() })) });
function recipientTool(group: boolean): Capability {
  return { name: group ? 'message_group_recipients' : 'message_recipients',
    title: group ? 'Eligible conversation group members' : 'Permitted recipients for a new school conversation',
    description: group ? 'Find people eligible for a conversation group under current school roles and scope. Ordinary direct-message rules differ.'
      : 'Find authorized people for a new direct conversation in the current campus and learner scope. Group membership has a separate lookup.',
    domain: 'messages', portals: group ? staff : all, kind: 'read', permission: group ? 'groups.create' : 'messages.view',
    schema: z.strictObject({ search: z.string().trim().min(1).max(120).optional() }), observationSafety: 'verified_read',
    contract: observed('Reads the current recipient directory within existing messaging policies.'),
    request: (_input,scope) => ({ method: 'GET', path: '/chat/recipients', query: { ...learnerScope(scope), purpose: group ? 'group' : 'direct' } }),
    sourceProjection(raw,input,scope) {
      const { results }=recipientPage.parse(raw);
      if (results.some(row=>row.school_id!==scope.schoolId)) throw new ConflictException('Recipient directory did not match the current campus.');
      const search=typeof input.search==='string' ? input.search.toLowerCase() : '';
      const matches=search ? results.filter(row=>`${row.name} ${row.detail}`.toLowerCase().includes(search)) : results;
      return { total: matches.length, results: matches.slice(0,40) };
    },
    screen: (_input,scope) => messageScreen(scope),
  };
}

const sendSource = 'assistant_message_send_source';
const deliveryRevision = z.string().regex(/^[a-f0-9]{64}$/u);
const sendTarget = target.extend({ reply_to_id: uuid.optional() });
const sendReview = z.object({ id: uuid, school_id: uuid, context_student_id: uuid.nullable(), title: z.string(),
  recipient_count: z.number().int().positive(), recipient_label: z.string(), delivery_revision: deliveryRevision,
  reply: z.object({ id: uuid, preview: z.string().max(160) }).optional() });
const sendFields = z.strictObject({ body: z.string().trim().min(1).max(4000), reply_to_id: uuid.optional() });
const sendTool = sendFields.extend({ record_id: uuid.describe('The exact conversation ID returned by conversation search.') });
const reviewedSend = target.extend({ basis_id: uuid, delivery_revision: deliveryRevision,
  body: sendFields.extend({ conversation: z.string(), recipient: z.string(), recipient_count: z.number().int().positive(),
    reply_excerpt: z.string().max(160).optional() }) });

const workKinds = z.enum(['request', 'task', 'offer']);
const workDirections = z.enum(['needs_me', 'waiting']);
const safeWorkPath = /^\/(?:areas\/(?:attendance|timetable|assessments|events|responsibilities|resources|facilities|dining|accommodation)(?:\/|$)|work\/(?:staff-leave)(?:\/|$))/u;
const workManifest = z.object({ context: z.object({ actor_user_id: uuid, institution_id: uuid, environment: z.object({ kind: z.literal('live') }) }),
  freshness: z.object({ state: z.literal('current') }), work: z.object({ items: z.array(z.object({ id: z.string(), href: z.string(),
    title: z.string(), kind: workKinds, direction: workDirections.optional(), urgency: z.string(), status_label: z.string().nullish(),
    due_at: z.string().nullish() })) }) });
const workSelection = z.strictObject({ direction: workDirections.default('needs_me'), kind: workKinds.optional(),
  page: z.number().int().min(1).max(100).default(1) });

const updateStatus=z.enum(['published','cancelled','draft']);
const updateSummary=z.object({id:uuid,title:z.string(),status:updateStatus,revision:z.number().int().positive(),
  student_id:uuid.nullish(),response_mode:noticeResponseModeSchema,priority:noticePrioritySchema,due_at:z.iso.datetime({offset:true}).nullable()});
const updateDetail=updateSummary.extend({body:z.string().max(4000),school_id:uuid,can_manage:z.boolean(),
  response_options:z.array(z.string()).max(6),recipient:z.object({student_id:uuid.nullable(),user_id:uuid,
    opened_at:z.iso.datetime({offset:true}).nullable(),responded_at:z.iso.datetime({offset:true}).nullable()}).optional()});
const updateSearch=z.strictObject({status:updateStatus.default('published'),search:z.string().trim().min(1).max(120).optional(),
  page:z.number().int().min(1).max(100).default(1)});
function updateScope(scope:AgentScope) {
  return scope.portal==='parent' ? { scope:'dependent', ...learnerScope(scope) } : { scope:'responsibility' };
}
function updateHref(scope:AgentScope, id?:string) {
  const values=new URLSearchParams(updateScope(scope));
  if (id) values.set('notice_id',id);
  return `/areas/messages/updates?${values.toString()}`;
}
const updateReferences=z.object({school_id:uuid,classes:z.array(z.object({id:uuid,name:z.string()})),
  offerings:z.array(z.object({id:uuid,name:z.string()})).optional(),
  audience_kinds:z.array(z.enum(['school_staff','school_guardians','class_guardians','school_learners','class_learners','school_offering_learners','offering_learners']))});
const draftFields=z.strictObject({ title:createNoticeSchema.shape.title,body:createNoticeSchema.shape.body,
  response_mode:createNoticeSchema.shape.response_mode,response_options:createNoticeSchema.shape.response_options,
  priority:createNoticeSchema.shape.priority,due_at:createNoticeSchema.shape.due_at,audiences:createNoticeSchema.shape.audiences });
const draftInput=z.strictObject({basis_id:uuid,body:draftFields.extend({audience_labels:z.array(z.string()).min(1).max(10)})});
const draftReceipt=z.object({id:uuid,revision:z.number().int().positive(),status:z.literal('draft')});
const noticeRevision=z.number().int().positive();
const audienceLabels=z.array(z.string()).min(1).max(10);
const actionReviewName='update_action_review_source';
const reviewSourceTarget=target.extend({operation:noticeReviewOperation});
const reviewSource=updateDetail.extend({operation:noticeReviewOperation,audiences:draftFields.shape.audiences,
  audience_labels:audienceLabels,publication:z.object({audience_hash:deliveryRevision,
    recipient_count:z.number().int().nonnegative(),app_count:z.number().int().nonnegative()}).nullable(),
  edit_references:updateReferences.optional(),can_manage:z.literal(true)});
const draftEditTool=draftFields.partial().extend({record_id:uuid,
  response_options:draftFields.shape.response_options.removeDefault().optional(),
  priority:draftFields.shape.priority.removeDefault().optional()});
const noticeReviewTarget=target.extend({basis_id:uuid});
const noticeEditReview=noticeReviewTarget.extend({body:draftFields.extend({expected_revision:noticeRevision,
  previous_title:z.string(),audience_labels:audienceLabels})});
const noticePublishReview=noticeReviewTarget.extend({audience_hash:deliveryRevision,
  body:draftFields.omit({audiences:true}).extend({expected_revision:noticeRevision,audience:audienceLabels,
    recipient_records:z.number().int().positive(),in_app_deliveries:z.number().int().nonnegative(),paper_followups:z.number().int().nonnegative()})});
const cancelFields=z.strictObject({reason:cancelNoticeSchema.shape.reason});
const noticeCancelReview=noticeReviewTarget.extend({body:cancelFields.extend({expected_revision:noticeRevision,
  update:z.string(),audience:audienceLabels})});

function audienceNames(audiences:z.infer<typeof draftFields>['audiences'], source:z.infer<typeof updateReferences>) {
  return audiences.map(audience=>{
    if (!source.audience_kinds.includes(audience.kind)) throw new ForbiddenException('This Update audience is outside your current assignment.');
    if (audience.kind==='school_staff') return 'School staff';
    if (audience.kind==='school_guardians') return 'School guardians';
    if (audience.kind==='school_learners') return 'School learners';
    if (audience.kind==='school_offering_learners') return 'All course learners';
    if (audience.kind==='offering_learners') {
      const course=source.offerings?.find(row=>row.id===audience.offering_id);
      if (!course) throw new ForbiddenException('Choose an authorized course audience.');
      return `${course.name} learners`;
    }
    const group=source.classes.find(row=>row.id===audience.class_section_id);
    if (!group) throw new ForbiddenException('Choose an authorized class audience.');
    return `${group.name} ${audience.kind === 'class_learners' ? 'learners' : 'guardians'}`;
  });
}

function updateReceipt(raw:unknown,input:Record<string,unknown>,state:z.infer<typeof updateStatus>) {
  const action=z.object({id:uuid,basis_id:uuid,body:z.object({expected_revision:noticeRevision})}).parse(input);
  const result=z.object({id:uuid,revision:noticeRevision,status:updateStatus}).parse(raw);
  if (result.id!==action.id || result.revision!==action.body.expected_revision+1 || result.status!==state) {
    throw new ConflictException('The Updates owner did not confirm the exact reviewed action.');
  }
  return result;
}

export const communicationsParityCapabilities: readonly Capability[] = [
  {
    name: 'conversations', title: 'My conversation directory', domain: 'messages', portals: all, kind: 'read',
    description: 'Find messages and current conversation IDs by title or participant name. This does not open or mark anything read. Use conversation messages to see the actual text.',
    permission: 'messages.view', observationSafety: 'verified_read', contract: observed('Reads the current scoped conversation directory without marking messages read.'),
    schema: z.strictObject({ q: z.string().trim().max(120).optional(), cursor: optionalCursor }),
    request: (input,scope) => ({ method: 'GET', path: messagesPath(), query: { pagination: 'cursor', q: input.q, cursor: input.cursor, ...learnerScope(scope) } }),
    sourceProjection(raw,_input,scope) {
      const page=directory.parse(raw);
      page.results.forEach(row=>assertConversation(row,scope));
      return page;
    },
    screen: (_input,scope) => messageScreen(scope),
  },
  {
    name: 'conversation_details', title: 'Current conversation details', domain: 'messages', portals: all, kind: 'read',
    description: 'Check the exact conversation and whether you can post. Find its identifier in your conversation directory.',
    permission: 'messages.view', observationSafety: 'verified_read', contract: observed('Reads the selected conversation and current posting access.'),
    schema: target,
    request: (input,scope) => ({ method: 'GET', path: messagesPath(input.id), query: learnerScope(scope) }),
    sourceProjection(raw,input,scope) {
      const source=conversation.parse(raw);
      assertConversation(source,scope,input.id);
      return source;
    },
    screen: (input,scope) => messageScreen(scope,input.id),
  },
  {
    name: 'conversation_messages', title: 'Read the conversation messages', domain: 'messages', portals: all, kind: 'read',
    description: 'Read one permitted conversation in the selected learner context. Pass next_cursor unchanged for older messages. Reading never marks anything read or downloads attachments.',
    permission: 'messages.view', observationSafety: 'verified_read', contract: observed('Reads one conversation page under current membership and selected learner access.'),
    schema: target.extend({ cursor: optionalCursor }),
    request: (input,scope) => ({ method: 'GET', path: `${messagesPath(input.id)}/messages`, query: { cursor: input.cursor, ...learnerScope(scope) } }),
    sourceProjection(raw,input) {
      const page=messagePage.parse(raw);
      if (page.results.some(row=>row.conversation_id!==input.id)) throw new ConflictException('The messages did not match the selected conversation.');
      return page;
    },
    historySourceMatches(saved,current) {
      const old=messagePage.safeParse(saved), fresh=messagePage.safeParse(current);
      if (!old.success || !fresh.success) return false;
      const messages=new Map(fresh.data.results.map(row=>[row.id,stableHash(row)]));
      return old.data.results.every(row=>messages.get(row.id)===stableHash(row));
    },
    screen: (input,scope) => messageScreen(scope,input.id),
  },
  recipientTool(false), recipientTool(true),
  {
    name: 'message_policy', title: 'Current school messaging rules', domain: 'messages', portals: all, kind: 'read',
    description: 'Check current campus messaging hours, direct-message and group-reply rules, and attachment policy. This does not change any settings.',
    permission: 'messages.view', observationSafety: 'verified_read', contract: observed('Reads the institution’s current messaging rules.'), schema: z.strictObject({}),
    request: () => ({ method: 'GET', path: '/chat/policy' }),
    sourceProjection(raw,_input,scope) {
      const rules=z.object({ school_id: uuid, timezone: z.string(), revision: z.number().int().nonnegative(),
        student_teacher_direct_enabled: z.boolean(), guardian_teacher_direct_enabled: z.boolean(), student_group_replies: z.boolean(),
        guardian_group_replies: z.boolean(), attachments_enabled: z.boolean(), enforce_communication_hours: z.boolean(),
        communication_start: z.string(), communication_end: z.string(), retention_days: z.number().int().positive() }).parse(raw);
      if (rules.school_id!==scope.schoolId) throw new ConflictException('Messaging rules did not match the current campus.');
      return rules;
    },
    screen: (_input,scope) => messageScreen(scope),
  },
  {
    name: sendSource, title: 'Current exact message recipients and reply', domain: 'messages', portals: all, kind: 'read',
    description: 'Rechecks the selected conversation, current recipients, and reply source before a reviewed send.',
    permission: 'messages.send', schema: sendTarget, discoveryHidden: true, observationSafety: 'verified_read',
    contract: observed('Checks the exact current recipients and optional reply without posting anything.'),
    request: (input,scope) => ({ method: 'GET', path: messagesPath(input.id),
      query: { ...learnerScope(scope), for_send: '1', reply_to_id: input.reply_to_id } }),
    sourceProjection(raw,input,scope) {
      const source=sendReview.parse(raw);
      assertConversation(source,scope,input.id);
      if (source.reply?.id!==input.reply_to_id) throw new ConflictException('The reply source changed.');
      return source;
    },
    historySourceMatches: (saved,current) => stableHash(saved)===stableHash(current),
    screen: (input,scope) => messageScreen(scope,input.id),
  },
  {
    name: 'send_message', title: 'Send a reviewed text message', domain: 'messages', portals: all, kind: 'write', permission: 'messages.send',
    description: 'Prepare an exact text message to an authorized conversation. Find the conversation first. For a reply, use the exact message from that conversation. The user reviews the destination and exact text before posting.',
    schema: reviewedSend, toolSchema: sendTool,
    contract: reviewed('Sends the exact reviewed text to the current recipients of this conversation.', 'Send message'),
    parseArguments(value) {
      const { record_id, ...provided }=sendTool.parse(value);
      return {id:record_id,body:sendFields.parse(provided)};
    },
    recordArguments: input => ({id:input.id,reply_to_id:(input.body as {reply_to_id?:string})?.reply_to_id}),
    prepare: {
      read: sendSource,
      input: (input:{id:string;body:z.infer<typeof sendFields>}) => ({id:input.id,reply_to_id:input.body.reply_to_id}),
      bind(input:{id:string;body:z.infer<typeof sendFields>},raw) {
        const source=sendReview.parse(raw);
        if (source.id!==input.id || source.reply?.id!==input.body.reply_to_id) throw new ConflictException('The message destination changed.');
        return {id:source.id,delivery_revision:source.delivery_revision,body:{ ...input.body,
          conversation:source.title,recipient:source.recipient_label,recipient_count:source.recipient_count,
          ...(source.reply ? {reply_excerpt:source.reply.preview} : {}) }};
      },
    },
    request(input,_scope,actionId) {
      const exact=reviewedSend.parse(input);
      return {method:'POST',path:`${messagesPath(exact.id)}/messages`,body:{body:exact.body.body,reply_to_id:exact.body.reply_to_id,
        expected_delivery_revision:exact.delivery_revision,client_id:uuid.parse(actionId)}};
    },
    screen: (input,scope) => messageScreen(scope,input.id),
  },
  {
    name: 'my_work_queue', title: 'My current work queue', domain: 'work', portals: staff, kind: 'read',
    description: 'List current requests, tasks or offers in the staff Work view, including items waiting for someone else. The result is a partial queue covering supported workspaces. It cannot resolve work or view restricted case details.',
    schema: workSelection, observationSafety: 'verified_read', contract: observed('Projects safe entries from the current Work queue without opening or changing work.'),
    request: () => ({ method: 'GET', path: '/workspace', query: { projection_only:'1' } }),
    sourceProjection(raw,input,scope) {
      const {context,work}=workManifest.parse(raw);
      if (context.institution_id!==scope.schoolId || context.actor_user_id!==scope.userId) throw new ConflictException('Work did not match the current actor and campus.');
      const selected=workSelection.parse(input);
      const items=work.items.filter(item=>(item.direction??'needs_me')===selected.direction && (!selected.kind || item.kind===selected.kind));
      const safe=items.filter(item=>safeWorkPath.test(item.href.split('?')[0] ?? ''));
      return { coverage: 'partial', direction: selected.direction, page: selected.page, total_supported: safe.length,
        has_more: safe.length>selected.page*20, results: safe.slice((selected.page-1)*20,selected.page*20)
          .map(({id,title,kind,urgency,status_label,due_at})=>({ id,title,kind,urgency,status_label,due_at })) };
    },
    historySourceMatches: (saved,current) => stableHash(saved)===stableHash(current),
    screen: () => '/work',
  },
  {
    name:'school_updates',title:'Authorized campus updates',domain:'messages',portals:[...staff,'parent'],kind:'read',
    description:'Find published and cancelled campus updates in the current staff responsibility or selected child. Staff can also search saved drafts. Open an exact update through update_details for its full content.',
    schema:updateSearch,permission:'messages.view',observationSafety:'verified_read',contract:observed('Reads authorized updates without marking them opened or responding.'),
    request(input,scope) {
      if (scope.portal==='parent' && input.status==='draft') throw new ForbiddenException('The selected learner cannot view drafts.');
      return {method:'GET',path:'/notices',query:{...updateScope(scope),school_id:scope.schoolId,status:input.status}};
    },
    sourceProjection(raw,input,scope) {
      const current=z.object({ school_id:uuid,student_id:uuid.nullable(),results:z.array(updateSummary) }).parse(raw);
      if (current.school_id!==scope.schoolId || current.student_id!==scope.studentId) throw new ConflictException('These updates did not match the current campus and learner.');
      const search=updateSearch.parse(input),term=search.search?.toLowerCase();
      const rows=term ? current.results.filter(row=>row.title.toLowerCase().includes(term)) : current.results;
      return { total:rows.length,has_more:rows.length>search.page*20,results:rows.slice((search.page-1)*20,search.page*20) };
    },
    historySourceMatches:(saved,current)=>stableHash(saved)===stableHash(current),
    screen:(_input,scope)=>updateHref(scope),
  },
  {
    name:'update_details',title:'View an exact campus update',domain:'messages',portals:[...staff,'parent'],kind:'read',
    description:'Read the title, exact text, status and response deadline of the authorized Update selected from the current list. Use an owning app handoff for acknowledgement or response.',
    schema:target,permission:'messages.view',observationSafety:'verified_read',contract:observed('Reads the selected update without acknowledging it or changing read status.'),
    request:(input,scope)=>({method:'GET',path:`/notices/${input.id}`,query:updateScope(scope)}),
    sourceProjection(raw,input,scope) {
      const source=updateDetail.parse(raw);
      if (source.id!==input.id || source.school_id!==scope.schoolId || scope.portal==='parent' &&
        (source.can_manage || source.recipient?.student_id!==scope.studentId || source.recipient?.user_id!==scope.userId)) {
        throw new ConflictException('This update did not match the current campus and learner.');
      }
      return source;
    },
    historySourceMatches:(saved,current)=>stableHash(saved)===stableHash(current),
    screen:(input,scope)=>updateHref(scope,input.id),
  },
  {
    name:'update_audiences',title:'Allowed audiences for a campus update',domain:'messages',portals:staff,kind:'read',
    description:'List your permitted class and school audience groups for drafting an update. This checks role and responsibility and does not create a draft.',
    schema:z.strictObject({}),permission:'messages.send',observationSafety:'verified_read',contract:observed('Reads exact currently eligible audience classes and categories.'),
    request:(_input,scope)=>({method:'GET',path:'/notices/references',query:{scope:'responsibility',school_id:scope.schoolId}}),
    sourceProjection(raw,_input,scope) {
      const source=updateReferences.parse(raw);
      if (source.school_id!==scope.schoolId) throw new ConflictException('Update audiences did not match the current campus.');
      return source;
    },
    screen:(_input,scope)=>updateHref(scope),
  },
  {
    name:'create_update_draft',title:'Save a reviewed campus update draft',domain:'messages',portals:staff,kind:'write',permission:'messages.send',
    description:'Prepare a draft with the exact text and authorized audience provided for this task. Find allowed class audiences first. Save only after review. Publishing and notifying recipients require a separate exact publication review.',
    schema:draftInput,toolSchema:draftFields,contract:reviewed('Saves the reviewed text and audience as a draft. It does not publish or notify anyone.','Save update draft'),
    parseArguments(value){return {body:draftFields.parse(value)};},
    recordArguments:()=>({}),
    prepare:{
      read:'update_audiences',input:()=>({}),
      bind(input:{body:z.infer<typeof draftFields>},raw) {
        const labels=audienceNames(input.body.audiences,updateReferences.parse(raw));
        return {body:{...input.body,audience_labels:labels}};
      },
    },
    request(input,scope,actionId) {
      const exact=draftInput.parse(input);
      const content=draftFields.strip().parse(exact.body);
      return {method:'POST',path:'/notices',body:createNoticeSchema.parse({...content,school_id:scope.schoolId,idempotency_key:uuid.parse(actionId)})};
    },
    screen:(_input,scope,result)=>{
      const receipt=draftReceipt.safeParse(result);
      return updateHref(scope,receipt.success ? receipt.data.id : undefined);
    },
  },
  {
    name:actionReviewName,title:'Exact Update management and audience source',domain:'messages',portals:staff,kind:'read',permission:'messages.send',
    discoveryHidden:true,schema:reviewSourceTarget,observationSafety:'verified_read',
    description:'Read the app-owned Update management basis without changing delivery or open state.',
    contract:observed('Reads an exact authorized Update and its reviewed operation’s source.'),
    request(input) {
      const {id,operation}=reviewSourceTarget.parse(input);
      return {method:'GET',path:`/notices/${id}/action-review`,query:{operation}};
    },
    sourceProjection(raw,input,scope) {
      const source=reviewSource.parse(raw);
      if (source.school_id!==scope.schoolId || source.id!==input.id || source.operation!==input.operation) {
        throw new ConflictException('The Update review did not match the selected campus and record.');
      }
      return source;
    },
    screen:(input,scope)=>updateHref(scope,input.id),
  },
  {
    name:'edit_update_draft',title:'Edit an exact campus Update draft',domain:'messages',portals:staff,kind:'write',permission:'messages.send',
    description:'Prepare corrections to the exact saved campus Update draft. Set only the supplied fields. Use authorized audience IDs if the audience changes. Saving a draft never notifies anyone.',
    schema:noticeEditReview,toolSchema:draftEditTool,contract:reviewed('Updates the exact draft and preserves untouched fields. The draft stays unpublished.','Save reviewed draft'),
    parseArguments(value) { const {record_id:id,...body}=draftEditTool.parse(value); return {id,body}; },
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:actionReviewName,input:input=>({id:input.id,operation:'edit'}),
      bind(input:{id:string;body:Omit<z.infer<typeof draftEditTool>,'record_id'>},raw) {
        const source=reviewSource.parse(raw);
        if (source.status!=='draft') throw new ConflictException('Only a draft Update can be edited.');
        const refs=updateReferences.parse(source.edit_references);
        const previous=draftFields.strip().parse(source);
        const next=draftFields.parse({...previous,...input.body});
        if (stableHash(previous)===stableHash(next)) throw new BadRequestException('The supplied fields do not change this draft.');
        return {id:source.id,body:{...next,expected_revision:source.revision,previous_title:source.title,
          audience_labels:audienceNames(next.audiences,refs)}};
      },
    },
    request(input,_scope,actionId) {
      const exact=noticeEditReview.parse(input);
      return {method:'PATCH',path:`/notices/${exact.id}`,body:updateNoticeSchema.parse({...draftFields.strip().parse(exact.body),
        expected_revision:exact.body.expected_revision,idempotency_key:uuid.parse(actionId)})};
    },
    receiptProjection:(raw,input)=>updateReceipt(raw,input,'draft'),
    screen:(input,scope)=>updateHref(scope,input.id),
  },
  {
    name:'publish_update',title:'Publish a saved campus Update to its exact audience',domain:'messages',portals:staff,kind:'write',permission:'messages.send',
    description:'Prepare publication of an exact saved Update draft only on the user’s publication request. Review the exact text, response settings and resolved audience. Publishing creates app notifications and queues paper follow-up when needed.',
    schema:noticePublishReview,toolSchema:z.strictObject({record_id:uuid}),
    contract:reviewed('Publishes this exact saved draft to the reviewed audience and starts its existing delivery workflow.','Publish reviewed Update'),
    parseArguments:value=>({id:z.strictObject({record_id:uuid}).parse(value).record_id}),
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:actionReviewName,input:input=>({id:input.id,operation:'publish'}),
      bind(_input,raw) {
        const source=reviewSource.parse(raw);
        const audience=source.publication;
        if (source.status!=='draft') throw new ConflictException('Only a draft Update can be published.');
        if (!audience?.recipient_count) throw new BadRequestException('The selected audience currently has no recipients.');
        const display=draftFields.omit({audiences:true}).strip().parse(source);
        return {id:source.id,audience_hash:audience.audience_hash,body:{...display,expected_revision:source.revision,audience:source.audience_labels,
          recipient_records:audience.recipient_count,in_app_deliveries:audience.app_count,paper_followups:audience.recipient_count-audience.app_count}};
      },
    },
    request(input,_scope,actionId) {
      const exact=noticePublishReview.parse(input);
      return {method:'POST',path:`/notices/${exact.id}/publish`,body:publishNoticeSchema.parse({expected_revision:exact.body.expected_revision,
        expected_audience_hash:exact.audience_hash,idempotency_key:uuid.parse(actionId)})};
    },
    receiptProjection(raw,input) {
      const result=updateReceipt(raw,input,'published');
      const published=z.object({recipient_count:z.number().int().positive()}).parse(raw);
      if (published.recipient_count!==noticePublishReview.parse(input).body.recipient_records) throw new ConflictException('The published audience receipt did not match the review.');
      return {...result,...published};
    },
    screen:(input,scope)=>updateHref(scope,input.id),
  },
  {
    name:'cancel_published_update',title:'Cancel an exact published campus Update',domain:'messages',portals:staff,kind:'write',permission:'messages.send',
    description:'Prepare cancellation only of the exact saved published Update using the user’s actual reason. The owner retains responses and delivery evidence and sends its ordinary cancellation notices.',
    schema:noticeCancelReview,toolSchema:cancelFields.extend({record_id:uuid}),
    contract:reviewed('Cancels this exact published Update and its queued deliveries, retains evidence and notifies its eligible app recipients.','Cancel published Update'),
    parseArguments(value) { const {record_id:id,...body}=cancelFields.extend({record_id:uuid}).parse(value); return {id,body}; },
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:actionReviewName,input:input=>({id:input.id,operation:'cancel'}),
      bind(input:{id:string;body:z.infer<typeof cancelFields>},raw) {
        const source=reviewSource.parse(raw);
        if (source.status!=='published') throw new ConflictException('Only a published Update can be cancelled.');
        return {id:source.id,body:{...input.body,expected_revision:source.revision,update:source.title,audience:source.audience_labels}};
      },
    },
    request(input,_scope,actionId) {
      const exact=noticeCancelReview.parse(input);
      return {method:'POST',path:`/notices/${exact.id}/cancel`,body:cancelNoticeSchema.parse({expected_revision:exact.body.expected_revision,
        reason:exact.body.reason,idempotency_key:uuid.parse(actionId)})};
    },
    receiptProjection:(raw,input)=>updateReceipt(raw,input,'cancelled'),
    screen:(input,scope)=>updateHref(scope,input.id),
  },
];
