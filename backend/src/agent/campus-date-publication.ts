import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { cancelCampusDateInput, correctCampusDateInput, publishCampusDateInput, validCampusDateWindow } from '../campus-dates/campus-dates.contracts.js';
import { observed, reviewed } from './capability-contract.js';
import type { Capability } from './catalogue.js';

const { title, description, starts_on, ends_on, category_label } = publishCampusDateInput.shape;
const { expected_revision, reason } = cancelCampusDateInput.shape;
const publicationFields = z.object({ title, description, starts_on, ends_on, category_label }).strict();
const publicationToolInput = publicationFields.extend({ ends_on: ends_on.optional() });
const authorityInput = z.object({ date: starts_on }).strict();
const authorityProjection = z.object({ from: starts_on, until: ends_on, can_manage: z.boolean() });
const campusDateRecord = publicationFields.extend({
  id: z.uuid(), school_id: z.uuid(), state: z.enum(['published','cancelled']), revision: z.number().int().positive(),
}).strip();
const basisCapability = 'campus_date_publication_basis';
const changeBasisCapability = 'campus_date_change_basis';
const changeProjection = z.object({ item: campusDateRecord, can_manage: z.boolean() });
const selectDate = z.object({ id: z.uuid() }).strict();
const correctionToolInput = z.object({
  record_id:z.uuid(), reason, title:title.optional(), description:description.unwrap().optional(),
  starts_on:starts_on.optional(), ends_on:ends_on.optional(), category_label:category_label.unwrap().optional(),
}).strict();
const cancellationToolInput = z.object({ record_id:z.uuid(), reason }).strict();
const correctionReviewBody = publicationFields.extend({ expected_revision, reason });
const cancellationReviewBody = z.object({ title, starts_on, ends_on, expected_revision, reason }).strict();

function calendarLink(date: string, id?: string) {
  const params = new URLSearchParams({ date });
  if (id) params.set('entry', `milestones:${id}`);
  return `/areas/calendar?${params.toString()}`;
}

function currentPublishedDate(data: unknown) {
  const { item, can_manage } = changeProjection.parse(data);
  if (!can_manage) throw new ForbiddenException('Your current campus access does not allow changing important dates.');
  if (item.state !== 'published') throw new ConflictException('This Calendar date has already been cancelled.');
  return item;
}

function matchesFields(current: z.infer<typeof publicationFields>, expected: z.infer<typeof publicationFields>) {
  return current.title === expected.title && current.description === expected.description &&
    current.category_label === expected.category_label && current.starts_on === expected.starts_on && current.ends_on === expected.ends_on;
}

export const campusDatePublicationCapabilities: readonly Capability[] = [
  {
    name: basisCapability, title: 'Campus Calendar publication access', domain: 'timetable',
    description: 'Checks the current institution’s authority to publish an informational campus date.',
    portals: ['principal', 'teacher'], permission: 'calendar.manage', kind: 'read', discoveryHidden: true,
    observationSafety: 'verified_read', schema: authorityInput,
    contract: observed('Checks current access to publish a date in the campus Calendar.'),
    request: (input, scope) => ({
      method: 'GET', path: `/schools/${scope.schoolId}/campus-dates`, query: { from: input.date, until: input.date, page: 1 },
    }),
    sourceProjection(raw, input) {
      const basis = authorityProjection.parse(raw);
      if (basis.from !== input.date || basis.until !== input.date) throw new ConflictException('Calendar returned a different publication date.');
      return basis;
    },
    screen: input => calendarLink(input.date),
  },
  {
    name: 'publish_campus_date', title: 'Publish important campus date', domain: 'timetable',
    description: 'Prepare a member-wide informational Calendar publication from the requested title, local date, optional end date, description and category. Ask for the title and start date if missing.',
    portals: ['principal', 'teacher'], permission: 'calendar.manage', kind: 'write',
    contract: reviewed('Publishes the reviewed informational date in Calendar for current campus members.', 'Publish important date'),
    schema: z.object({ body: publicationFields, basis_id: z.uuid() }).strict(),
    toolSchema: publicationToolInput,
    inputForm:{id:'campus-date.publication',revision:1,title:'Important date details',purpose:'task_details',fields:[
      {id:'title',label:'Title',kind:'text',required:true,min_length:2,max_length:160},
      {id:'starts_on',label:'Start date',kind:'date',required:true},
      {id:'ends_on',label:'End date',kind:'date',required:false},
      {id:'description',label:'Description',kind:'long_text',required:false,min_length:1,max_length:2400},
      {id:'category_label',label:'Category',kind:'text',required:false,min_length:2,max_length:80},
    ]},
    parseArguments(value) {
      const fields = publicationToolInput.parse(value);
      const body = publicationFields.parse({ ...fields, ends_on: fields.ends_on ?? fields.starts_on });
      if (!validCampusDateWindow(body)) throw new BadRequestException('Choose an inclusive date range of up to 367 days.');
      return { body };
    },
    recordArguments: () => [],
    prepare: {
      read: basisCapability,
      input: args => ({ date: args.body.starts_on }),
      bind(args, data) {
        const authority = authorityProjection.parse(data);
        if (!authority.can_manage) throw new ForbiddenException('Your current campus access does not allow publishing important dates.');
        return args;
      },
    },
    request: (input, scope, actionId) => ({
      method: 'POST', path: `/schools/${scope.schoolId}/campus-dates`,
      body: publishCampusDateInput.parse({ ...publicationFields.parse(input.body), idempotency_key: z.uuid().parse(actionId) }),
    }),
    screen(input, scope, result) {
      const expected = publicationFields.parse(input.body);
      const receipt = campusDateRecord.safeParse(result);
      const saved = receipt.success && receipt.data.school_id === scope.schoolId && receipt.data.state === 'published' &&
        receipt.data.revision === 1 && matchesFields(receipt.data,expected) ? receipt.data.id : undefined;
      return calendarLink(expected.starts_on,saved);
    },
  },
  {
    name:changeBasisCapability,title:'Current published Calendar date',domain:'timetable',
    description:'Checks the existing informational Calendar date and current authority to change it.',
    portals:['principal','teacher'],permission:'calendar.manage',kind:'read',discoveryHidden:true,
    observationSafety:'verified_read',schema:selectDate,
    contract:observed('Reads the exact Calendar publication and its current revision.'),
    request:(input,scope)=>({method:'GET',path:`/schools/${scope.schoolId}/campus-dates/${input.id}`}),
    sourceProjection(raw,input,scope) {
      const basis=changeProjection.parse(raw);
      if (basis.item.id!==input.id || basis.item.school_id!==scope.schoolId) throw new ConflictException('Calendar returned a different publication.');
      return basis;
    },
    screen:(input,_scope,result)=>{
      const source=changeProjection.safeParse(result);
      return source.success ? calendarLink(source.data.item.starts_on,input.id) : '/areas/calendar';
    },
  },
  {
    name:'correct_campus_date',title:'Correct important campus date',domain:'timetable',
    description:'Find the exact published date in Calendar, then prepare the requested correction. Supply only the fields the user wants changed and the reason they give.',
    portals:['principal','teacher'],permission:'calendar.manage',kind:'write',
    contract:reviewed('Updates the selected Calendar publication with the reviewed fields and records the correction reason.', 'Save date correction'),
    schema:selectDate.extend({body:correctionReviewBody,basis_id:z.uuid()}),
    toolSchema:correctionToolInput,
    parseArguments(value) {
      const {record_id,...body}=correctionToolInput.parse(value);
      return {id:record_id,body};
    },
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:changeBasisCapability,
      input:args=>({id:args.id}),
      bind(args,data) {
        const item=currentPublishedDate(data), changed=correctionToolInput.parse({record_id:args.id,...args.body});
        const start=changed.starts_on??item.starts_on;
        const end=changed.ends_on??(item.starts_on===item.ends_on ? start : item.ends_on);
        const fields=publicationFields.parse({
          title:changed.title??item.title,description:changed.description??item.description,category_label:changed.category_label??item.category_label,
          starts_on:start,ends_on:end,
        });
        if (matchesFields(item,fields)) throw new BadRequestException('Supply a field that changes this Calendar date.');
        return {id:item.id,body:{...fields,reason:changed.reason,expected_revision:item.revision}};
      },
    },
    request:(input,scope,actionId)=>({
      method:'POST',path:`/schools/${scope.schoolId}/campus-dates/${input.id}/correct`,
      body:correctCampusDateInput.parse({...correctionReviewBody.parse(input.body),idempotency_key:z.uuid().parse(actionId)}),
    }),
    screen(input,scope,result,basis) {
      const expected=correctionReviewBody.parse(input.body), receipt=campusDateRecord.safeParse(result);
      if (receipt.success && receipt.data.id===input.id && receipt.data.school_id===scope.schoolId && receipt.data.state==='published' &&
          receipt.data.revision===expected.expected_revision+1 && matchesFields(receipt.data,expected)) {
        return calendarLink(receipt.data.starts_on,receipt.data.id);
      }
      const current=changeProjection.safeParse(basis);
      return current.success && current.data.item.id===input.id && current.data.item.school_id===scope.schoolId
        ? calendarLink(current.data.item.starts_on,input.id) : calendarLink(expected.starts_on);
    },
  },
  {
    name:'cancel_campus_date',title:'Cancel important campus date',domain:'timetable',
    description:'Find the exact informational Calendar date and prepare its cancellation with the reason supplied by the user.',
    portals:['principal','teacher'],permission:'calendar.manage',kind:'write',
    contract:reviewed('Keeps this date visible in Calendar as cancelled and records the reviewed reason.', 'Cancel important date'),
    schema:selectDate.extend({body:cancellationReviewBody,basis_id:z.uuid()}),
    toolSchema:cancellationToolInput,
    parseArguments(value) {
      const {record_id,reason:providedReason}=cancellationToolInput.parse(value);
      return {id:record_id,body:{reason:providedReason}};
    },
    recordArguments:input=>({id:input.id}),
    prepare:{
      read:changeBasisCapability,
      input:args=>({id:args.id}),
      bind(args,data) {
        const item=currentPublishedDate(data), changed=cancellationToolInput.parse({record_id:args.id,...args.body});
        return {id:item.id,body:{title:item.title,starts_on:item.starts_on,ends_on:item.ends_on,
          expected_revision:item.revision,reason:changed.reason}};
      },
    },
    request(input,scope,actionId) {
      const body=cancellationReviewBody.parse(input.body);
      return {method:'POST',path:`/schools/${scope.schoolId}/campus-dates/${input.id}/cancel`,
        body:cancelCampusDateInput.parse({reason:body.reason,expected_revision:body.expected_revision,idempotency_key:z.uuid().parse(actionId)})};
    },
    screen:(input)=>calendarLink(cancellationReviewBody.parse(input.body).starts_on,input.id),
  },
];
