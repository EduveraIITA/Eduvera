import {createHash} from "node:crypto";
import {ConflictException,Inject,Injectable,UnprocessableEntityException} from "@nestjs/common";
import {sql} from "kysely";
import {z} from "zod";
import type {AuthUser} from "../common/request.js";
import {DatabaseService} from "../database/database.service.js";
import {DOMAIN_COMMAND_GATEWAY_PORT,type DomainCommandGatewayPort} from "../campus-model-core/domain-command-gateway.port.js";
import {DOMAIN_COMMAND_RECEIPT_READ_PORT,type DomainCommandReceiptReadPort} from "../campus-model-core/domain-command-receipt-read.port.js";
import {DOMAIN_EVENT_JOURNAL_PORT,type DomainEventJournalPort} from "../campus-model-core/domain-event-journal.port.js";
import {executionNow} from "../campus-model-core/execution-time.runtime.js";
import {FacilitiesService} from "./facilities.service.js";
import {FacilitiesAccess} from "./facilities.access.js";
import {facilitiesReport,facilitiesTrade} from "./facilities.contracts.js";
const command={id:z.uuid(),command_id:z.uuid(),expected_revision:z.number().int().nonnegative()};
const inputSchema=z.discriminatedUnion("action",[
 z.strictObject({...command,action:z.literal("route"),trade:facilitiesTrade,handler_person_id:z.uuid()}),
 z.strictObject({...command,action:z.literal("plan"),title:z.string().trim().min(3).max(120),instructions:z.string().trim().min(3).max(1000),holding_id:z.uuid().nullable(),space_id:z.uuid().nullable(),trade:facilitiesTrade.nullable(),interval_days:z.number().int().min(1).max(730),next_due_on:z.iso.date()}),
 z.strictObject({...command,action:z.literal("retire_plan")}),
 z.strictObject({...command,action:z.literal("generate"),repair_id:z.uuid()}),
 z.strictObject({...command,action:z.literal("cost"),description:z.string().trim().min(2).max(200),quantity:z.number().int().positive().max(100000),amount_minor:z.number().int().nonnegative().max(100000000),currency:z.string().regex(/^[A-Z]{3}$/),reference:z.string().trim().min(2).max(120)})
]);
@Injectable()
export class FacilitiesMaintenanceService {
 constructor(private readonly db:DatabaseService,private readonly access:FacilitiesAccess,private readonly facilities:FacilitiesService,
  @Inject(DOMAIN_COMMAND_GATEWAY_PORT)private readonly commands:DomainCommandGatewayPort,
  @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT)private readonly receipts:DomainCommandReceiptReadPort,
  @Inject(DOMAIN_EVENT_JOURNAL_PORT)private readonly journal:DomainEventJournalPort){}
 async read(user:AuthUser,school:string,repairId?:string) {
  return this.db.transaction().execute(async tx=>{
   if(repairId){
    const scope=await this.facilities.maintenanceCostAuthority(tx,user,school,repairId);
    return {can_record:scope.canRecord,costs:(await sql`SELECT id,description,quantity,amount_minor,currency,reference,recorded_at FROM facilities_repair_cost_records WHERE school_id=${school}::uuid AND repair_id=${repairId}::uuid ORDER BY recorded_at DESC,id LIMIT 100`.execute(tx)).rows};
   }
   await this.access.manager(tx,user,school);
   const timezone=(await tx.selectFrom("schools").select("timezone").where("id","=",school).executeTakeFirstOrThrow()).timezone;
   const today=new Intl.DateTimeFormat("en-CA",{timeZone:timezone}).format(executionNow());
   return {today,plans:(await sql`SELECT p.*,coalesce(h.name,s.name) AS location,r.state AS last_state FROM facilities_preventive_plans p
     LEFT JOIN campus_resource_holdings h ON h.school_id=p.school_id AND h.id=p.holding_id LEFT JOIN campus_spaces s ON s.school_id=p.school_id AND s.id=p.space_id
     LEFT JOIN facilities_repairs r ON r.school_id=p.school_id AND r.id=p.last_repair_id WHERE p.school_id=${school}::uuid ORDER BY active DESC,next_due_on,id LIMIT 100`.execute(tx)).rows,
     routes:(await sql`SELECT r.*,trim(concat_ws(' ',p.first_name,p.last_name)) AS handler FROM facilities_trade_routes r JOIN school_people p ON p.school_id=r.school_id AND p.id=r.handler_person_id WHERE r.school_id=${school}::uuid ORDER BY trade`.execute(tx)).rows};
  });
 }
 async record(user:AuthUser,school:string,repairId:string|null,raw:unknown) {
  const input=inputSchema.parse(raw),hash=createHash("sha256").update(JSON.stringify({repairId,input})).digest("hex");
  return this.db.transaction().execute(async tx=>{
   if((input.action==="cost")!==!!repairId)throw new UnprocessableEntityException("Choose the exact repair or maintenance setup action.");
   const actor=repairId?(await this.facilities.maintenanceCostAuthority(tx,user,school,repairId,true)).actor:await this.access.manager(tx,user,school),at=executionNow();
   await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'facilities-maintenance:'+school},0))`.execute(tx);
   const key=`facility-maintenance:${user.id}:${input.command_id}`,prior=await this.receipts.readDomainCommandReceipt(tx,{school_id:school,actor_user_id:user.id,source_domain:"facilities",handler_key:"facilities.maintenance",handler_version:1,idempotency_key:key});
   if(prior){
    if(prior.actor_agent_id!==actor.agent_id||prior.target.domain_id!==input.id||prior.safe_context.payload_hash!==hash||prior.state!=="completed"||prior.receipt.terminal_state!=="accepted")throw new ConflictException("This maintenance command has another retained outcome.");
    return prior.receipt.metadata;
   }
   const timezone=(await tx.selectFrom("schools").select("timezone").where("id","=",school).executeTakeFirstOrThrow()).timezone,
    today=new Intl.DateTimeFormat("en-CA",{timeZone:timezone}).format(at);
   const plan=input.action==="plan"||input.action==="retire_plan"||input.action==="generate"?(await sql<{id:string;revision:number;active:boolean;title:string;instructions:string;holding_id:string|null;space_id:string|null;trade:z.infer<typeof facilitiesTrade>|null;interval_days:number;next_due_on:string;last_repair_id:string|null}>`
      SELECT id,revision,active,title,instructions,holding_id,space_id,trade,interval_days,next_due_on::text,last_repair_id FROM facilities_preventive_plans WHERE school_id=${school}::uuid AND id=${input.id}::uuid FOR UPDATE`.execute(tx)).rows[0]:undefined;
   const route=input.action==="route"?(await sql<{id:string;revision:number}>`SELECT id,revision FROM facilities_trade_routes WHERE school_id=${school}::uuid AND trade=${input.trade} FOR UPDATE`.execute(tx)).rows[0]:undefined;
   const current=plan?.revision??route?.revision??0;
   if(current!==input.expected_revision||route&&route.id!==input.id||['generate','retire_plan'].includes(input.action)&&!plan)throw new ConflictException("Refresh the current maintenance record.");
   if(input.action==="plan"){
    if(Number(Boolean(input.space_id))+Number(Boolean(input.holding_id))!==1||input.next_due_on<today&&input.next_due_on!==plan?.next_due_on)throw new UnprocessableEntityException("Choose one current place or equipment copy and a valid due date.");
    if(input.holding_id&&!(await tx.selectFrom("campus_resource_holdings").select("id").where("school_id","=",school).where("id","=",input.holding_id).where("state","!=","retired").executeTakeFirst())||
      input.space_id&&!(await tx.selectFrom("campus_spaces").select("id").where("school_id","=",school).where("id","=",input.space_id).where("status","=","active").executeTakeFirst()))throw new UnprocessableEntityException("Choose current campus equipment or place.");
   }else if(input.action==="route"){
    const endpoint=await this.access.identities.resolvePersonAgent(tx,{school_id:school,person_id:input.handler_person_id,at:at.toISOString()});
    if(!endpoint.acting)throw new UnprocessableEntityException("Choose a handler with current campus app access.");
   }else if(input.action==="generate"){
    if(!plan?.active||plan.next_due_on>today)throw new ConflictException("This maintenance plan is not due.");
    if(plan.last_repair_id&&(await tx.selectFrom("facilities_repairs").select("state").where("school_id","=",school).where("id","=",plan.last_repair_id).executeTakeFirst())?.state!=="closed")
      throw new ConflictException("Complete the existing preventive repair before creating another.");
   }
   const revision=current+1,kind=input.action==="route"?"facilities_trade_route":input.action==="cost"?"facilities_cost_record":"facilities_preventive_plan";
   const target={kind,domain:"facilities",domain_id:input.id,label:"Maintenance record",lifecycle_state:"active" as const,source_revision:revision,metadata:{}};
   const prepared=await this.commands.prepareDomainCommand(tx,{school_id:school,actor_user_id:user.id,command_type:"facilities.maintenance."+input.action,handler_key:"facilities.maintenance",handler_version:1,source_domain:"facilities",target,current_revision:current,expected_revision:input.expected_revision,
    capability:repairId?"facilities.update":"facilities.manage",purpose:"facilities_maintenance",requested_at:at.toISOString(),correlation_id:input.command_id,causation_id:null,idempotency_key:key,operating_rule_version_ref:null,configuration_refs:[],
    authority_attestation:{evaluator_domain:"facilities",decision:"allowed",reason_codes:["current_facilities_responsibility"],authority_source_refs:[{school_id:school,person_id:actor.person_id,repair_id:repairId}],operating_rule_refs:[],valid_until:null},safe_context:{payload_hash:hash}});
   if(prepared.status!=="ready"||prepared.actor_agent_id!==actor.agent_id)throw new ConflictException("Refresh current Facilities responsibility.");
   if(input.action==="route")await sql`INSERT INTO facilities_trade_routes(id,school_id,trade,handler_person_id,revision) VALUES(${input.id}::uuid,${school}::uuid,${input.trade},${input.handler_person_id}::uuid,${revision})
     ON CONFLICT(school_id,trade) DO UPDATE SET handler_person_id=excluded.handler_person_id,revision=excluded.revision`.execute(tx);
   else if(input.action==="plan")await sql`INSERT INTO facilities_preventive_plans(id,school_id,title,instructions,holding_id,space_id,trade,interval_days,next_due_on,active,revision)
      VALUES(${input.id}::uuid,${school}::uuid,${input.title},${input.instructions},${input.holding_id}::uuid,${input.space_id}::uuid,${input.trade},${input.interval_days},${input.next_due_on}::date,true,${revision})
      ON CONFLICT(id) DO UPDATE SET title=excluded.title,instructions=excluded.instructions,holding_id=excluded.holding_id,space_id=excluded.space_id,trade=excluded.trade,interval_days=excluded.interval_days,next_due_on=excluded.next_due_on,active=true,revision=excluded.revision WHERE facilities_preventive_plans.school_id=excluded.school_id`.execute(tx);
   else if(input.action==="retire_plan")await sql`UPDATE facilities_preventive_plans SET active=false,revision=${revision} WHERE school_id=${school}::uuid AND id=${input.id}::uuid`.execute(tx);
   else if(input.action==="generate"&&plan){
    await this.facilities.applyReport(tx,user,school,facilitiesReport.parse({command_id:input.repair_id,expected_revision:0,problem:plan.title+' — '+plan.instructions,space_id:plan.space_id,holding_id:plan.holding_id,...(plan.trade?{trade:plan.trade}:{})}));
    await sql`INSERT INTO facilities_preventive_runs(school_id,plan_id,repair_id,due_on,created_at) VALUES(${school}::uuid,${plan.id}::uuid,${input.repair_id}::uuid,${plan.next_due_on}::date,${at})`.execute(tx);
    await sql`UPDATE facilities_preventive_plans SET next_due_on=next_due_on+${plan.interval_days}::integer,revision=${revision},last_repair_id=${input.repair_id}::uuid WHERE school_id=${school}::uuid AND id=${plan.id}::uuid`.execute(tx);
   }else if(input.action==="cost")await sql`INSERT INTO facilities_repair_cost_records(id,school_id,repair_id,description,quantity,amount_minor,currency,reference,recorded_by,recorded_at) VALUES(${input.id}::uuid,${school}::uuid,${repairId}::uuid,${input.description},${input.quantity},${input.amount_minor},${input.currency},${input.reference},${user.id}::uuid,${at})`.execute(tx);
   const payload={id:input.id,revision,action:input.action},event=await tx.insertInto("event_outbox").values({school_id:school,event_type:"facility_maintenance.changed",aggregate_type:kind,aggregate_id:input.id,audience_user_ids:[],payload,idempotency_key:`facility-maintenance-event:${input.command_id}`,notification_user_ids:[],notification_payload:null,created_at:at}).returning("id").executeTakeFirstOrThrow();
   await this.journal.recordAcceptedEvent(tx,{school_id:school,source_outbox_event_id:event.id,event_type:"facility_maintenance.changed",subject:target,context:null,actor_user_id:user.id,audience_user_ids:[],occurred_at:at.toISOString(),effective_from:at.toISOString(),effective_until:null,source_domain:"facilities",source_record_id:input.id,source_revision:revision,correlation_id:input.command_id,causation_event_id:null,idempotency_key:`facility-maintenance-core:${input.command_id}`,payload});
   const result={school_id:school,id:input.id,revision,command_id:input.command_id,action:input.action,...(input.action==="generate"?{repair_id:input.repair_id}:{}),...(repairId?{repair_id:repairId}:{})};
   await this.commands.completeDomainCommand(tx,{school_id:school,command_id:prepared.command_id,terminal_state:"accepted",code:"facilities_maintenance_recorded",explanation:"Recorded facilities maintenance evidence.",resulting_revision:revision,domain_event_id:event.id,metadata:result,completed_at:at.toISOString()});
   return result;
  });
 }
}
