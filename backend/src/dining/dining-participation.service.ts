import {createHash} from "node:crypto";
import {ConflictException,ForbiddenException,Inject,Injectable,UnprocessableEntityException} from "@nestjs/common";
import {sql} from "kysely";
import {z} from "zod";
import type {AuthUser} from "../common/request.js";
import {DatabaseService} from "../database/database.service.js";
import {DOMAIN_COMMAND_GATEWAY_PORT,type DomainCommandGatewayPort} from "../campus-model-core/domain-command-gateway.port.js";
import {DOMAIN_COMMAND_RECEIPT_READ_PORT,type DomainCommandReceiptReadPort} from "../campus-model-core/domain-command-receipt-read.port.js";
import {DOMAIN_EVENT_JOURNAL_PORT,type DomainEventJournalPort} from "../campus-model-core/domain-event-journal.port.js";
import {executionNow} from "../campus-model-core/execution-time.runtime.js";
import {DiningAccess} from "./dining.access.js";
import {DiningService} from "./dining.service.js";
const command={id:z.uuid(),command_id:z.uuid(),expected_revision:z.number().int().nonnegative()};
const inputSchema=z.discriminatedUnion("action",[
 z.strictObject({...command,action:z.literal("menu"),items:z.array(z.strictObject({name:z.string().trim().min(1).max(120),course:z.string().trim().max(80),dietary:z.string().trim().max(160),allergens:z.string().trim().max(240)})).max(50)}),
 z.strictObject({...command,action:z.literal("plan"),name:z.string().trim().min(2).max(120),group_id:z.uuid().nullable(),meal_label:z.string().trim().max(100),valid_from:z.iso.date(),valid_until:z.iso.date().nullable()}),
 z.strictObject({...command,action:z.literal("retire_plan")}),
 z.strictObject({...command,action:z.literal("dietary"),person_id:z.uuid(),dietary:z.string().trim().max(500),allergens:z.string().trim().max(500)}),
 z.strictObject({...command,action:z.enum(["serve","retract"]),person_id:z.uuid()})
]);
/** Meal eligibility and named observations remain attached to the existing service/session. */
@Injectable()
export class DiningParticipationService {
 constructor(private readonly db:DatabaseService,private readonly access:DiningAccess,private readonly dining:DiningService,
  @Inject(DOMAIN_COMMAND_GATEWAY_PORT)private readonly commands:DomainCommandGatewayPort,
  @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT)private readonly receipts:DomainCommandReceiptReadPort,
  @Inject(DOMAIN_EVENT_JOURNAL_PORT)private readonly journal:DomainEventJournalPort){}
 async read(user:AuthUser,school:string,kind:"service"|"session",id:string,search="",personId?:string){
  return this.db.transaction().execute(async tx=>{
   const actor=await this.access.campus(tx,user,school),manager=await this.access.manages(tx,user,school),
    session=kind==="session"?await this.dining.sessionRow(tx,school,id):null,service=await this.dining.serviceRow(tx,school,session?.service_id??id);
   const coordinator=actor.person_id===(session?.coordinator_person_id??service.coordinator_person_id),operator=session?.operator_person_id===actor.person_id;
   if(session&&!session.published_at&&!coordinator&&!operator)throw new ForbiddenException("This menu belongs to its current dining responsibility.");
   const menu=session?(await sql<{revision:number;items:unknown}>`SELECT revision,items FROM dining_session_menus WHERE school_id=${school}::uuid AND session_id=${id}::uuid ORDER BY revision DESC LIMIT 1`.execute(tx)).rows[0]??null:null;
   const authorized=manager||coordinator||operator;
   const actions=session?await this.dining.sessionActions(tx,session,actor.person_id,manager):[];
   const plans=manager||coordinator?(await sql`SELECT p.*,g.name AS group_name FROM dining_meal_plans p LEFT JOIN participation_groups g ON g.id=p.group_id AND g.school_id=p.school_id WHERE p.school_id=${school}::uuid AND p.service_id=${service.id}::uuid ORDER BY p.active DESC,p.name LIMIT 100`.execute(tx)).rows:[];
   const groups=manager?(await sql`SELECT id,name AS label FROM participation_groups WHERE school_id=${school}::uuid AND is_active ORDER BY name,id LIMIT 100`.execute(tx)).rows:[];
   const people=authorized?(await sql`SELECT id,trim(concat_ws(' ',first_name,last_name)) AS label FROM school_people WHERE school_id=${school}::uuid AND retired_at IS NULL
      AND (${search}='' OR strpos(lower(trim(concat_ws(' ',first_name,last_name))),lower(${search.slice(0,100)}))>0) ORDER BY label,id LIMIT 30`.execute(tx)).rows:[];
   const dietary=authorized&&personId?(await sql`SELECT person_id,revision,dietary,allergens FROM dining_dietary_records WHERE school_id=${school}::uuid AND service_id=${service.id}::uuid AND person_id=${z.uuid().parse(personId)}::uuid ORDER BY revision DESC LIMIT 1`.execute(tx)).rows[0]??null:null;
   const attendance=session&&authorized?(await sql`SELECT a.id,a.person_id,a.revision,a.active,a.served_at,trim(concat_ws(' ',p.first_name,p.last_name)) AS label
      FROM dining_service_attendance a JOIN school_people p ON p.school_id=a.school_id AND p.id=a.person_id WHERE a.school_id=${school}::uuid AND a.session_id=${session.id}::uuid ORDER BY served_at DESC,id LIMIT 100`.execute(tx)).rows:[];
   const selected_attendance=session&&authorized&&personId?(await sql`SELECT id,person_id,revision,active,served_at FROM dining_service_attendance WHERE school_id=${school}::uuid AND session_id=${session.id}::uuid AND person_id=${personId}::uuid`.execute(tx)).rows[0]??null:null;
   const served_count=session?(await sql<{total:number}>`SELECT count(*)::int AS total FROM dining_service_attendance WHERE school_id=${school}::uuid AND session_id=${session.id}::uuid AND active`.execute(tx)).rows[0]!.total:0;
   return {menu,plans,groups,people,dietary,attendance,selected_attendance,served_count,can_manage:manager,can_menu:coordinator&&session?.menu_mode==="native"&&(actions.includes("save")||actions.includes("publish_changes")),can_serve:operator&&session?.operations_mode==="native"&&actions.includes("count")};
  });
 }
 async record(user:AuthUser,school:string,kind:"service"|"session",sourceId:string,raw:unknown){
  const input=inputSchema.parse(raw),hash=createHash("sha256").update(JSON.stringify({kind,sourceId,input})).digest("hex");
  return this.db.transaction().execute(async tx=>{
   await this.dining.lock(tx,school);
   const actor=await this.access.campus(tx,user,school),manager=await this.access.manages(tx,user,school),at=executionNow(),session=kind==="session"?await this.dining.sessionRow(tx,school,sourceId,true):null,service=await this.dining.serviceRow(tx,school,session?.service_id??sourceId,true);
   const actions=session?await this.dining.sessionActions(tx,session,actor.person_id,manager):[];
   if(input.action==="menu"?(!session||session.menu_mode!=="native"||actor.person_id!==session.coordinator_person_id):
     input.action==="serve"||input.action==="retract"?(!session||actor.person_id!==session.operator_person_id||session.operations_mode!=="native"):!manager||kind!=="service")
     throw new ForbiddenException("Current exact Dining responsibility is required.");
   const key=`dining-participation:${user.id}:${input.command_id}`,prior=await this.receipts.readDomainCommandReceipt(tx,{school_id:school,actor_user_id:user.id,source_domain:"dining",handler_key:"dining.participation",handler_version:1,idempotency_key:key});
   if(prior){
    if(prior.actor_agent_id!==actor.agent_id||prior.target.domain_id!==input.id||prior.safe_context.payload_hash!==hash||prior.state!=="completed"||prior.receipt.terminal_state!=="accepted")throw new ConflictException("This dining action belongs to another retained outcome.");
    return prior.receipt.metadata;
   }
   if(input.action==="menu"&&!(actions.includes("save")||actions.includes("publish_changes")))throw new ConflictException("This menu cannot be revised now.");
   if((input.action==="serve"||input.action==="retract")&&!actions.includes("count"))throw new ConflictException("Open this service before recording or correcting named attendance.");
   if("person_id" in input&&!(await sql`SELECT 1 FROM school_people WHERE school_id=${school}::uuid AND id=${input.person_id}::uuid AND retired_at IS NULL`.execute(tx)).rows.length)throw new UnprocessableEntityException("Choose a current campus person.");
   let current=0,entityKind:string;
   if(input.action==="menu"){
    entityKind="dining_session_menu";current=(await sql<{revision:number}>`SELECT coalesce(max(revision),0)::int revision FROM dining_session_menus WHERE school_id=${school}::uuid AND session_id=${sourceId}::uuid`.execute(tx)).rows[0]!.revision;
   }else if(input.action==="plan"||input.action==="retire_plan"){
    entityKind="dining_meal_plan";current=(await sql<{revision:number}>`SELECT revision FROM dining_meal_plans WHERE school_id=${school}::uuid AND service_id=${sourceId}::uuid AND id=${input.id}::uuid`.execute(tx)).rows[0]?.revision??0;
    if(input.action==="plan"&&(input.valid_until&&input.valid_until<input.valid_from||input.group_id&&!(await sql`SELECT 1 FROM participation_groups WHERE school_id=${school}::uuid AND id=${input.group_id}::uuid AND is_active`.execute(tx)).rows.length))throw new UnprocessableEntityException("Choose a current group and valid meal dates.");
    if(input.action==="retire_plan"&&!current)throw new ConflictException("Meal plan unavailable.");
   }else if(input.action==="dietary"){
    entityKind="dining_dietary_record";current=(await sql<{revision:number}>`SELECT coalesce(max(revision),0)::int revision FROM dining_dietary_records WHERE school_id=${school}::uuid AND service_id=${sourceId}::uuid AND person_id=${input.person_id}::uuid`.execute(tx)).rows[0]!.revision;
   }else{
    entityKind="dining_service_attendance";
    const previous=(await sql<{id:string;revision:number;active:boolean}>`SELECT id,revision,active FROM dining_service_attendance WHERE school_id=${school}::uuid AND session_id=${sourceId}::uuid AND person_id=${input.person_id}::uuid`.execute(tx)).rows[0];
    if(previous&&(previous.id!==input.id||previous.active===(input.action==="serve"))||!previous&&input.action==="retract")throw new ConflictException("Review the current named service attendance.");
    current=previous?.revision??0;
    if(input.action==="serve"){
     const eligible=(await sql<{eligible:boolean}>`WITH day AS(SELECT (s.starts_at AT TIME ZONE coalesce(s.serving_timezone,c.timezone))::date AS value,s.label FROM dining_sessions s JOIN schools c ON c.id=s.school_id WHERE s.id=${sourceId}::uuid AND s.school_id=${school}::uuid),
       configured AS(SELECT p.* FROM dining_meal_plans p WHERE p.school_id=${school}::uuid AND p.service_id=${service.id}::uuid AND p.active)
       SELECT NOT EXISTS(SELECT 1 FROM configured) OR EXISTS(SELECT 1 FROM configured p CROSS JOIN day WHERE day.value BETWEEN p.valid_from AND coalesce(p.valid_until,'infinity'::date)
         AND (p.meal_label='' OR lower(p.meal_label)=lower(day.label)) AND (p.group_id IS NULL OR EXISTS(SELECT 1 FROM participation_group_members m JOIN participation_groups g ON g.id=m.group_id AND g.school_id=m.school_id AND g.is_active
           WHERE m.school_id=p.school_id AND m.group_id=p.group_id AND m.person_id=${input.person_id}::uuid AND m.starts_on<=day.value AND (m.ends_on IS NULL OR m.ends_on>=day.value)))) AS eligible`.execute(tx)).rows[0]?.eligible;
     if(!eligible)throw new UnprocessableEntityException("This person has no current meal eligibility for this service.");
    }
   }
   if(current!==input.expected_revision)throw new ConflictException("This dining record changed. Refresh and review.");
   const revision=current+1,target={kind:entityKind,domain:"dining",domain_id:input.id,label:"Dining participation",lifecycle_state:"active" as const,source_revision:revision,metadata:{}};
   const prepared=await this.commands.prepareDomainCommand(tx,{school_id:school,actor_user_id:user.id,command_type:"dining.participation."+input.action,handler_key:"dining.participation",handler_version:1,source_domain:"dining",
    target,current_revision:current,expected_revision:input.expected_revision,capability:"dining.manage",purpose:"dining_participation",requested_at:at.toISOString(),correlation_id:input.command_id,causation_id:null,idempotency_key:key,operating_rule_version_ref:null,configuration_refs:[],
    authority_attestation:{evaluator_domain:"dining",decision:"allowed",reason_codes:["current_dining_responsibility"],authority_source_refs:[{school_id:school,person_id:actor.person_id,service_id:service.id,session_id:session?.id??null}],operating_rule_refs:[],valid_until:null},safe_context:{payload_hash:hash}});
   if(prepared.status!=="ready"||prepared.actor_agent_id!==actor.agent_id)throw new ConflictException("Refresh Dining responsibility.");
   if(input.action==="menu")await sql`INSERT INTO dining_session_menus(id,school_id,session_id,revision,items,recorded_by,recorded_at) VALUES(${input.id}::uuid,${school}::uuid,${sourceId}::uuid,${revision},${JSON.stringify(input.items)}::jsonb,${user.id}::uuid,${at})`.execute(tx);
   else if(input.action==="plan")await sql`INSERT INTO dining_meal_plans(id,school_id,service_id,name,group_id,meal_label,valid_from,valid_until,active,revision)
       VALUES(${input.id}::uuid,${school}::uuid,${sourceId}::uuid,${input.name},${input.group_id}::uuid,${input.meal_label},${input.valid_from}::date,${input.valid_until}::date,true,${revision})
       ON CONFLICT(id) DO UPDATE SET name=excluded.name,group_id=excluded.group_id,meal_label=excluded.meal_label,valid_from=excluded.valid_from,valid_until=excluded.valid_until,active=true,revision=excluded.revision
       WHERE dining_meal_plans.school_id=excluded.school_id AND dining_meal_plans.service_id=excluded.service_id`.execute(tx);
   else if(input.action==="retire_plan")await sql`UPDATE dining_meal_plans SET active=false,revision=${revision} WHERE school_id=${school}::uuid AND service_id=${sourceId}::uuid AND id=${input.id}::uuid`.execute(tx);
   else if(input.action==="dietary")await sql`INSERT INTO dining_dietary_records(id,school_id,service_id,person_id,revision,dietary,allergens,recorded_by,recorded_at) VALUES(${input.id}::uuid,${school}::uuid,${sourceId}::uuid,${input.person_id}::uuid,${revision},${input.dietary},${input.allergens},${user.id}::uuid,${at})`.execute(tx);
   else if(current===0)await sql`INSERT INTO dining_service_attendance(id,school_id,session_id,person_id,served_at,recorded_by,active,revision) VALUES(${input.id}::uuid,${school}::uuid,${sourceId}::uuid,${input.person_id}::uuid,${at},${user.id}::uuid,true,1)`.execute(tx);
   else await sql`UPDATE dining_service_attendance SET active=${input.action==="serve"},revision=${revision},served_at=CASE WHEN ${input.action==="serve"} THEN ${at} ELSE served_at END WHERE school_id=${school}::uuid AND session_id=${sourceId}::uuid AND id=${input.id}::uuid`.execute(tx);
   const payload={id:input.id,revision,action:input.action,source_id:sourceId};
   const event=await tx.insertInto("event_outbox").values({school_id:school,event_type:"dining_participation.changed",aggregate_type:entityKind,aggregate_id:input.id,audience_user_ids:[],payload,idempotency_key:`dining-participation-event:${input.command_id}`,notification_user_ids:[],notification_payload:null,created_at:at}).returning("id").executeTakeFirstOrThrow();
   await this.journal.recordAcceptedEvent(tx,{school_id:school,source_outbox_event_id:event.id,event_type:"dining_participation.changed",subject:target,context:null,actor_user_id:user.id,audience_user_ids:[],occurred_at:at.toISOString(),effective_from:at.toISOString(),effective_until:null,source_domain:"dining",source_record_id:input.id,source_revision:revision,correlation_id:input.command_id,causation_event_id:null,idempotency_key:`dining-participation-core:${input.command_id}`,payload});
   const result={school_id:school,id:input.id,source_id:sourceId,revision,command_id:input.command_id,action:input.action};
   await this.commands.completeDomainCommand(tx,{school_id:school,command_id:prepared.command_id,terminal_state:"accepted",code:"dining_participation_recorded",explanation:"Recorded dining participation evidence.",resulting_revision:revision,domain_event_id:event.id,metadata:result,completed_at:at.toISOString()});
   return result;
  });
 }
}
