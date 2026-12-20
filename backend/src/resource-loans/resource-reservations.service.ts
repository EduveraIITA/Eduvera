import {createHash} from "node:crypto";
import {ConflictException,Inject,Injectable,NotFoundException,UnprocessableEntityException} from "@nestjs/common";
import {sql,type Transaction} from "kysely";
import {z} from "zod";
import type {AuthUser} from "../common/request.js";
import {DatabaseService} from "../database/database.service.js";
import type {Database} from "../database/types.js";
import {DOMAIN_COMMAND_GATEWAY_PORT,type DomainCommandGatewayPort} from "../campus-model-core/domain-command-gateway.port.js";
import {DOMAIN_COMMAND_RECEIPT_READ_PORT,type DomainCommandReceiptReadPort} from "../campus-model-core/domain-command-receipt-read.port.js";
import {DOMAIN_EVENT_JOURNAL_PORT,type DomainEventJournalPort} from "../campus-model-core/domain-event-journal.port.js";
import {executionNow} from "../campus-model-core/execution-time.runtime.js";
import {ResourceLoansAccess} from "./resource-loans.access.js";
const change=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("reserve"),id:z.uuid(),command_id:z.uuid(),expected_revision:z.literal(0),borrower_person_id:z.uuid(),
    starts_at:z.iso.datetime({offset:true}),ends_at:z.iso.datetime({offset:true}),purpose:z.string().trim().min(3).max(300)}),
  z.strictObject({action:z.literal("cancel"),id:z.uuid(),command_id:z.uuid(),expected_revision:z.number().int().positive()}),
  z.strictObject({action:z.literal("inspect"),id:z.uuid(),command_id:z.uuid(),expected_revision:z.literal(0),condition:z.enum(["usable","damaged","held"]),note:z.string().trim().min(3).max(500)})
]);
export async function assertResourceReservation(tx:Transaction<Database>,schoolId:string,holdingId:string,borrowerId:string,starts:Date,ends:Date){
  if((await sql`SELECT 1 FROM resource_reservations WHERE school_id=${schoolId}::uuid AND holding_id=${holdingId}::uuid AND active
    AND borrower_person_id<>${borrowerId}::uuid AND tstzrange(starts_at,ends_at,'[)') && tstzrange(${starts}::timestamptz,${ends}::timestamptz,'[)') LIMIT 1`.execute(tx)).rows.length)
    throw new UnprocessableEntityException("This issue or extension overlaps another person's resource reservation.");
}
@Injectable()
export class ResourceReservationsService {
  constructor(private readonly db:DatabaseService,private readonly access:ResourceLoansAccess,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT)private readonly commands:DomainCommandGatewayPort,
    @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT)private readonly receipts:DomainCommandReceiptReadPort,
    @Inject(DOMAIN_EVENT_JOURNAL_PORT)private readonly journal:DomainEventJournalPort){}
  async read(user:AuthUser,schoolId:string,holdingId:string){
    return this.db.transaction().execute(async tx=>{
      await this.access.operator(tx,user,schoolId);
      if(!await tx.selectFrom("campus_resource_holdings").select("id").where("school_id","=",schoolId).where("id","=",holdingId).executeTakeFirst())throw new NotFoundException("Resource unavailable.");
      return {reservations:(await sql`SELECT r.*,trim(concat_ws(' ',p.first_name,p.last_name)) AS borrower FROM resource_reservations r
        JOIN school_people p ON p.school_id=r.school_id AND p.id=r.borrower_person_id WHERE r.school_id=${schoolId}::uuid AND r.holding_id=${holdingId}::uuid
        ORDER BY r.starts_at DESC,r.id LIMIT 50`.execute(tx)).rows,checks:(await sql`SELECT * FROM resource_condition_checks WHERE school_id=${schoolId}::uuid AND holding_id=${holdingId}::uuid
        ORDER BY observed_at DESC,check_order DESC LIMIT 25`.execute(tx)).rows};
    });
  }
  async record(user:AuthUser,schoolId:string,holdingId:string,raw:unknown){
    z.uuid().parse(holdingId);const input=change.parse(raw),hash=createHash("sha256").update(JSON.stringify({holdingId,input})).digest("hex");
    return this.db.transaction().execute(async tx=>{
      const actor=await this.access.operator(tx,user,schoolId),at=executionNow();
      const holding=await tx.selectFrom("campus_resource_holdings").selectAll().where("school_id","=",schoolId).where("id","=",holdingId).forUpdate().executeTakeFirst();
      if(!holding)throw new NotFoundException("Resource unavailable.");
      const key=`resource-plan:${user.id}:${input.command_id}`,prior=await this.receipts.readDomainCommandReceipt(tx,{school_id:schoolId,actor_user_id:user.id,source_domain:"resources",handler_key:"resources.item_plan",handler_version:1,idempotency_key:key});
      if(prior){
        if(prior.actor_agent_id!==actor.agent_id||prior.target.domain_id!==input.id||prior.safe_context.payload_hash!==hash||prior.state!=="completed"||prior.receipt.terminal_state!=="accepted")throw new ConflictException("This resource action has another retained outcome.");
        return prior.receipt.metadata;
      }
      const type=await tx.selectFrom("campus_resource_types").select("tracking_mode").where("school_id","=",schoolId).where("id","=",holding.resource_type_id).executeTakeFirstOrThrow();
      if(type.tracking_mode!=="individual")throw new UnprocessableEntityException("Choose an individually identified copy.");
      const current=(await sql<{id:string;active:boolean;revision:number}>`SELECT id,active,revision FROM resource_reservations WHERE school_id=${schoolId}::uuid AND holding_id=${holdingId}::uuid AND id=${input.id}::uuid`.execute(tx)).rows[0];
      if(input.action==="cancel"?(!current||!current.active||current.revision!==input.expected_revision):Boolean(current))throw new ConflictException("Refresh the exact reservation before changing it.");
      const loan=(await sql<{due_at:Date}>`SELECT l.due_at FROM resource_loans l JOIN resource_loan_status balance ON balance.school_id=l.school_id AND balance.id=l.id
        WHERE l.school_id=${schoolId}::uuid AND l.holding_id=${holdingId}::uuid AND balance.outstanding_count>0 LIMIT 1`.execute(tx)).rows[0];
      if(input.action==="inspect"&&(loan||holding.state==="retired"))throw new UnprocessableEntityException("Inspect a returned, non-retired copy.");
      if(input.action==="reserve"){
        const starts=new Date(input.starts_at),ends=new Date(input.ends_at);
        if(holding.state!=="available"||starts<at||ends<=starts)throw new UnprocessableEntityException("Choose an available catalogue copy and a future interval.");
        if(loan&&(loan.due_at<=at||loan.due_at>starts))throw new ConflictException("The current loan overlaps the requested reservation.");
        if(!(await tx.selectFrom("school_people").select("id").where("school_id","=",schoolId).where("id","=",input.borrower_person_id).where(sql<boolean>`retired_at IS NULL`).executeTakeFirst()))throw new UnprocessableEntityException("Choose a current campus person.");
        if((await sql`SELECT 1 FROM resource_reservations WHERE school_id=${schoolId}::uuid AND holding_id=${holdingId}::uuid AND active
          AND tstzrange(starts_at,ends_at,'[)') && tstzrange(${starts}::timestamptz,${ends}::timestamptz,'[)') LIMIT 1`.execute(tx)).rows.length)throw new ConflictException("The requested interval overlaps another reservation.");
      }
      const revision=input.expected_revision+1,kind=input.action==="inspect"?"resource_condition_check":"resource_reservation",
        eventType=input.action==="inspect"?"resource_item.condition_recorded":"resource_item.reservation_changed",
        target={kind,domain:"resources",domain_id:input.id,label:holding.name,lifecycle_state:input.action==="cancel"?"inactive" as const:"active" as const,source_revision:revision,metadata:{}};
      const prepared=await this.commands.prepareDomainCommand(tx,{school_id:schoolId,actor_user_id:user.id,command_type:"resources.item_plan."+input.action,handler_key:"resources.item_plan",handler_version:1,
        source_domain:"resources",target,current_revision:input.expected_revision,expected_revision:input.expected_revision,capability:"resources.manage",purpose:"resource_item_plan",
        requested_at:at.toISOString(),correlation_id:input.command_id,causation_id:null,idempotency_key:key,operating_rule_version_ref:null,configuration_refs:[],
        authority_attestation:{evaluator_domain:"resources",decision:"allowed",reason_codes:["current_resource_management"],authority_source_refs:[{permission:"resources.manage",scope_id:schoolId}],operating_rule_refs:[],valid_until:null},safe_context:{payload_hash:hash}});
      if(prepared.status!=="ready"||prepared.actor_agent_id!==actor.agent_id)throw new ConflictException("Refresh Resources authority.");
      if(input.action==="reserve")await sql`INSERT INTO resource_reservations(id,school_id,holding_id,borrower_person_id,starts_at,ends_at,purpose,active,revision,created_at,updated_at)
        VALUES(${input.id}::uuid,${schoolId}::uuid,${holdingId}::uuid,${input.borrower_person_id}::uuid,${input.starts_at}::timestamptz,${input.ends_at}::timestamptz,${input.purpose},true,1,${at},${at})`.execute(tx);
      else if(input.action==="cancel")await sql`UPDATE resource_reservations SET active=false,revision=${revision},updated_at=${at} WHERE school_id=${schoolId}::uuid AND id=${input.id}::uuid`.execute(tx);
      else await sql`INSERT INTO resource_condition_checks(id,school_id,holding_id,condition,note,observed_at,recorded_by) VALUES(${input.id}::uuid,${schoolId}::uuid,${holdingId}::uuid,${input.condition},${input.note},${at},${user.id}::uuid)`.execute(tx);
      const payload={id:input.id,holding_id:holdingId,revision,action:input.action};
      const event=await tx.insertInto("event_outbox").values({school_id:schoolId,event_type:eventType,aggregate_type:kind,aggregate_id:input.id,audience_user_ids:[],payload,
        idempotency_key:`resource-plan-event:${input.command_id}`,notification_user_ids:[],notification_payload:null,created_at:at}).returning("id").executeTakeFirstOrThrow();
      await this.journal.recordAcceptedEvent(tx,{school_id:schoolId,source_outbox_event_id:event.id,event_type:eventType,subject:target,context:null,actor_user_id:user.id,
        audience_user_ids:[],occurred_at:at.toISOString(),effective_from:at.toISOString(),effective_until:null,source_domain:"resources",source_record_id:input.id,source_revision:revision,
        correlation_id:input.command_id,causation_event_id:null,idempotency_key:`resource-plan-core:${input.command_id}`,payload});
      const result={school_id:schoolId,id:input.id,holding_id:holdingId,revision,command_id:input.command_id,action:input.action};
      await this.commands.completeDomainCommand(tx,{school_id:schoolId,command_id:prepared.command_id,terminal_state:"accepted",code:"resource_plan_recorded",explanation:"Recorded resource plan evidence.",resulting_revision:revision,domain_event_id:event.id,metadata:result,completed_at:at.toISOString()});
      return result;
    });
  }
}
