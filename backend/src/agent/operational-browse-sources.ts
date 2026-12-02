import { ConflictException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';

const pageNumber = z.number().int().positive();
const total = z.number().int().nonnegative();
const revision = z.number().int().positive();
const timestamp = z.iso.datetime({ offset:true });
const uuid = z.uuid();
const cleanText = (max:number) => z.string().transform(value=>value.replace(/[\p{Cc}]/gu,' ').trim().slice(0,max));

const resourceLoan = z.object({ id:uuid,state:z.enum(['outstanding','overdue','returned','held']),revision,
  outstanding_count:total,question_count:total,due_at:timestamp });
const selfLoan = resourceLoan.extend({ title:cleanText(150) });
const resourceItem = z.object({ id:uuid, state:z.string(), revision, available:z.boolean(),
  tracking_mode:z.enum(['individual','pooled']),active_loan_id:uuid.nullable() });

export function projectResourceBrowse(raw:unknown,input:Record<string,unknown>,selfAnswer:boolean) {
  if (input.id) {
    const loan=resourceLoan.parse(raw);
    if (loan.id!==input.id) throw new ConflictException('The visible borrowing record could not be rechecked.');
    return loan;
  }
  if (input.holding_id) {
    const { holdings }=z.object({ can_manage:z.literal(true),holdings:z.array(resourceItem).max(26) }).parse(raw);
    const exact=holdings.find(item=>item.id===input.holding_id);
    if (!exact) throw new ConflictException('The visible resource could not be rechecked.');
    const { active_loan_id,...item }=exact;
    return { ...item,has_active_loan:!!active_loan_id };
  }
  const view=selfAnswer?'mine':input.view;
  const workspace=z.object({ view:z.enum(['loans','items','mine']),can_manage:z.boolean(),
    loans:z.array(selfAnswer?selfLoan:resourceLoan).max(10),items:z.array(z.unknown()).max(10),
    pagination:z.object({ page:pageNumber,page_size:pageNumber,total }) }).parse(raw);
  if (workspace.view!==view || workspace.pagination.page!==(input.page??1) || view!=='mine'&&!workspace.can_manage) {
    throw new ForbiddenException('This Resources view is unavailable.');
  }
  if (selfAnswer) return { loans:workspace.loans,pagination:workspace.pagination };
  return { view:workspace.view,pagination:workspace.pagination,count:view==='items'?workspace.items.length:workspace.loans.length };
}

const service = z.object({ id:uuid,revision,active:z.boolean() });
const session = z.object({ id:uuid,revision,state:z.string(),published_at:timestamp,route_unavailable:z.literal(false),
  weekly_series_id:uuid.nullable(),weekly_date:z.iso.date().nullable() });
const page = z.object({ page:pageNumber,has_more:z.boolean() });
const menu = z.object({ local_date:z.iso.date(), service_name:cleanText(120),label:cleanText(150),menu_text:cleanText(600),
  state:z.string(),starts_at:timestamp,ends_at:timestamp,availability_only:z.literal(true) });
const preflightPublishedSession = (raw:unknown, id?: unknown) => {
  const result=session.safeParse(raw);
  if (!result.success || id && result.data.id!==id) throw new ForbiddenException('This published dining session is unavailable.');
  const { id:sessionId,revision,state }=result.data;
  return { id:sessionId,revision,state };
};

export function projectDiningBrowse(raw:unknown,input:Record<string,unknown>,answerMenus:boolean) {
  if (answerMenus || input.surface==='availability') {
    const { items,...metadata }=z.object({ items:z.array(answerMenus?menu:z.unknown()).max(20),
      page:pageNumber,total,total_pages:total,from:z.iso.date(),until:z.iso.date(),timezone:z.string().max(100) }).parse(raw);
    if (metadata.from!==metadata.until || input.date && metadata.from!==input.date || metadata.page!==(input.page??1)) {
      throw new ConflictException('The selected dining date could not be rechecked.');
    }
    return { ...metadata,count:items.length,...(answerMenus?{items}:{}) };
  }
  if (input.surface==='services') {
    const current=z.object({ view:z.literal('services'), date:z.iso.date(), services:z.array(z.unknown()).max(10),pagination:page }).parse(raw);
    if (input.date && current.date!==input.date || current.pagination.page!==(input.page??1)) throw new ConflictException('This dining page changed.');
    return { date:current.date,pagination:current.pagination,count:current.services.length };
  }
  if (input.surface==='service') {
    const current=service.extend({ sessions:z.array(z.unknown()).max(10),sessions_pagination:page }).parse(raw);
    if (current.id!==input.id || current.sessions_pagination.page!==(input.page??1)) throw new ConflictException('This dining service changed.');
    const { id,revision,active,sessions_pagination }=current;
    return { id,revision,active,pagination:sessions_pagination,visible_published_sessions:current.sessions.filter(value=>session.safeParse(value).success).length };
  }
  if (input.surface==='session') return preflightPublishedSession(raw,input.id);
  const current=z.discriminatedUnion('origin',[
    z.object({origin:z.literal('plan_date'),series_id:uuid,local_date:z.iso.date(),plan_revision:revision,state:z.enum(['planned','cancelled'])}),
    z.object({origin:z.literal('session'),session}),
  ]).safeParse(raw);
  if (current.success) {
    const { data }=current;
    if (data.origin==='session' && data.session.weekly_series_id===input.id && data.session.weekly_date===input.date) {
      return { ...preflightPublishedSession(data.session),date:data.session.weekly_date };
    }
    if (data.origin==='plan_date' && data.series_id===input.id && data.local_date===input.date) {
      return { date:data.local_date,revision:data.plan_revision,state:data.state };
    }
  }
  throw new ConflictException('The visible dining date could not be rechecked.');
}
