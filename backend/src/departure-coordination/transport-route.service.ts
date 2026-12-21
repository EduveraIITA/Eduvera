import {BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException} from "@nestjs/common";
import {sql} from "kysely";
import {z} from "zod";
import type {AuthUser} from "../common/request.js";
import {DatabaseService} from "../database/database.service.js";
import {DOMAIN_COMMAND_GATEWAY_PORT,type DomainCommandGatewayPort} from "../campus-model-core/domain-command-gateway.port.js";
import {DOMAIN_COMMAND_RECEIPT_READ_PORT,type DomainCommandReceiptReadPort} from "../campus-model-core/domain-command-receipt-read.port.js";
import {DOMAIN_EVENT_JOURNAL_PORT,type DomainEventJournalPort} from "../campus-model-core/domain-event-journal.port.js";
import {HUMAN_AGENT_IDENTITY_PORT,type HumanAgentIdentityPort} from "../campus-model-core/human-agent-identity.port.js";
import {executionNow} from "../campus-model-core/execution-time.runtime.js";
import {hasScopedSchoolPermission} from "../roles/authorization.js";
import {createHash} from "node:crypto";

/** An assigned stop or a direction with a dated trip is retained for history. */
export function mutableTransportStop(alias: string) {
  return sql<boolean>`NOT EXISTS (SELECT 1 FROM transport_student_assignments assignment
    WHERE assignment.school_id=${sql.ref(alias+'.school_id')} AND assignment.stop_id=${sql.ref(alias+'.id')})
    AND NOT EXISTS (SELECT 1 FROM transport_trips trip WHERE trip.school_id=${sql.ref(alias+'.school_id')}
      AND trip.route_id=${sql.ref(alias+'.route_id')} AND trip.direction=${sql.ref(alias+'.direction')})`;
}
const stopChange=z.discriminatedUnion('action',[
  z.strictObject({action:z.literal('rename'),id:z.uuid(),name:z.string().trim().min(2).max(120)}),
  z.strictObject({action:z.literal('remove'),id:z.uuid()})
]);
const routeChange=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("edit"),command_id:z.uuid(),expected_revision:z.number().int().positive(),name:z.string().trim().min(2).max(120),
    code:z.string().trim().min(2).max(32).transform(value=>value.toUpperCase()),service_kind:z.enum(["institution_managed","contracted"]),
    vehicle_label:z.string().trim().max(80),provider_name:z.string().trim().max(120),append_stops:z.array(z.object({name:z.string().trim().min(2).max(120),direction:z.enum(["to_institution","from_institution"])})).max(100).optional(),stop_changes:z.array(stopChange).max(500).refine(changes=>new Set(changes.map(change=>change.id)).size===changes.length).optional()}),
  z.strictObject({action:z.enum(["retire","restore"]),command_id:z.uuid(),expected_revision:z.number().int().positive()})
]);

/** Current route metadata and retirement retain the existing transport route and stop identities. */
@Injectable()
export class TransportRouteService {
  constructor(private readonly db:DatabaseService,
    @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities:HumanAgentIdentityPort,
    @Inject(DOMAIN_COMMAND_GATEWAY_PORT) private readonly commands:DomainCommandGatewayPort,
    @Inject(DOMAIN_COMMAND_RECEIPT_READ_PORT) private readonly receipts:DomainCommandReceiptReadPort,
    @Inject(DOMAIN_EVENT_JOURNAL_PORT) private readonly journal:DomainEventJournalPort){}
  async change(user:AuthUser,schoolId:string,id:string,raw:unknown) {
    z.uuid().parse(schoolId);z.uuid().parse(id);const input=routeChange.parse(raw),hash=createHash("sha256").update(JSON.stringify({id,input})).digest("hex");
    return this.db.transaction().execute(async tx=>{
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'departure:'+schoolId},0))`.execute(tx);
      if(!user.is_active||user.active_school_id!==schoolId||!await hasScopedSchoolPermission(tx,user.id,schoolId,"departure.manage","institution",schoolId))
        throw new ForbiddenException("Current departure management access is required.");
      const at=executionNow(),actor=await this.identities.resolveAccountEndpoint(tx,{school_id:schoolId,user_id:user.id,at:at.toISOString()});
      if(!actor.acting)throw new ForbiddenException("Your current campus account link is unavailable.");
      const key=`transport-route:${user.id}:${input.command_id}`;
      const prior=await this.receipts.readDomainCommandReceipt(tx,{school_id:schoolId,actor_user_id:user.id,source_domain:"departure_transport",handler_key:"transport.route",handler_version:1,idempotency_key:key});
      if(prior){
        if(prior.actor_agent_id!==actor.agent_id||prior.target.domain_id!==id||prior.safe_context.payload_hash!==hash||prior.state!=="completed"||prior.receipt.terminal_state!=="accepted")
          throw new ConflictException("This route command has another retained outcome.");
        return prior.receipt.metadata;
      }
      const route=await tx.selectFrom("transport_routes").selectAll().where("school_id","=",schoolId).where("id","=",id).forUpdate().executeTakeFirst();
      if(!route)throw new NotFoundException("Route unavailable.");
      if(route.revision!==input.expected_revision)throw new ConflictException("The route changed. Refresh and review.");
      if(input.action==="retire"){
        const trips=await tx.selectFrom("transport_trips").select("id").where("school_id","=",schoolId).where("route_id","=",id).where("state","in",["planned","boarding","in_progress"]).executeTakeFirst();
        if(trips)throw new ConflictException("Close or cancel the existing dated trips before retiring this route.");
      }
      if(input.action==="edit"&&await tx.selectFrom("transport_routes").select("id").where("school_id","=",schoolId).where("code","=",input.code).where("id","!=",id).executeTakeFirst())
        throw new BadRequestException("This route code is already used.");
      const revision=route.revision+1,status=input.action==="retire"?"inactive":input.action==="restore"?"active":route.status;
      const target={kind:"transport_route",domain:"departure_transport",domain_id:id,label:input.action==="edit"?input.name:route.name,lifecycle_state:status==="active"?"active" as const:"retired" as const,source_revision:revision,metadata:{}};
      const prepared=await this.commands.prepareDomainCommand(tx,{school_id:schoolId,actor_user_id:user.id,command_type:"transport.route."+input.action,handler_key:"transport.route",handler_version:1,
        source_domain:"departure_transport",target,current_revision:route.revision,expected_revision:input.expected_revision,capability:"departure.manage",purpose:"transport_route_change",
        requested_at:at.toISOString(),correlation_id:input.command_id,causation_id:null,idempotency_key:key,operating_rule_version_ref:null,configuration_refs:[],
        authority_attestation:{evaluator_domain:"departure_transport",decision:"allowed",reason_codes:["current_departure_management"],authority_source_refs:[{permission:"departure.manage",scope_id:schoolId}],operating_rule_refs:[],valid_until:null},safe_context:{payload_hash:hash}});
      if(prepared.status!=="ready"||prepared.actor_agent_id!==actor.agent_id)throw new ConflictException("Refresh your departure access.");
      let endedAssignments:string[]=[], endedPatterns:string[]=[];
      if(input.action==="retire"){
        const assignments=await tx.updateTable("transport_student_assignments").set({status:"ended",valid_until:sql<string>`greatest(valid_from,least(coalesce(valid_until,'infinity'::date),(${at}::timestamptz AT TIME ZONE (SELECT timezone FROM schools WHERE id=${schoolId}::uuid))::date-1))`})
          .where("school_id","=",schoolId).where("route_id","=",id).where("status","=","active").returning("id").execute();
        const patterns=await tx.updateTable("transport_service_patterns").set({status:"inactive",revision:sql<number>`revision+1`,updated_by:user.id,updated_at:at})
          .where("school_id","=",schoolId).where("route_id","=",id).where("status","=","active").returning("id").execute();
        endedAssignments=assignments.map(row=>row.id);endedPatterns=patterns.map(row=>row.id);
      }
      const changedStops: Array<{ id:string; previous_name:string; name:string|null }> = [];
      if (input.action === 'edit' && input.stop_changes?.length) {
        const ids = input.stop_changes.map(change=>change.id);
        const stops = (await sql<{id:string; name:string; editable:boolean}>`SELECT stop.id,stop.name,${mutableTransportStop('stop')} AS editable
          FROM transport_stops stop WHERE stop.school_id=${schoolId}::uuid AND stop.route_id=${id}::uuid AND stop.id=ANY(${ids}::uuid[]) FOR UPDATE`.execute(tx)).rows;
        if (stops.length !== ids.length || stops.some(stop=>!stop.editable)) throw new ConflictException('Only unused stops can be edited or removed. Stops in assignments or dated trips retain their history.');
        for (const change of input.stop_changes) {
          const previous = stops.find(stop=>stop.id===change.id)!;
          if (change.action === 'remove') await tx.deleteFrom('transport_stops').where('school_id','=',schoolId).where('route_id','=',id).where('id','=',change.id).execute();
          else await tx.updateTable('transport_stops').set({name:change.name}).where('school_id','=',schoolId).where('route_id','=',id).where('id','=',change.id).execute();
          changedStops.push({id:change.id,previous_name:previous.name,name:change.action==='rename'?change.name:null});
        }
      }
      let addedStops:string[]=[];
      if(input.action==="edit"&&input.append_stops?.length){
        const existing=await tx.selectFrom("transport_stops").select(["direction","sequence"]).where("school_id","=",schoolId).where("route_id","=",id).execute();
        const sequences={to_institution:0,from_institution:0};
        for(const stop of existing)sequences[stop.direction]=Math.max(sequences[stop.direction],stop.sequence);
        const rows=input.append_stops.map(stop=>({...stop,school_id:schoolId,route_id:id,sequence:++sequences[stop.direction],planned_time:null,latitude:null,longitude:null}));
        if(rows.some(stop=>stop.sequence>500))throw new BadRequestException("A route can contain up to 500 stops in each direction.");
        addedStops=(await tx.insertInto("transport_stops").values(rows).returning("id").execute()).map(stop=>stop.id);
      }
      const saved=await tx.updateTable("transport_routes").set({revision,status,updated_by:user.id,updated_at:at,
        ...(input.action==="edit"?{name:input.name,code:input.code,service_kind:input.service_kind,vehicle_label:input.vehicle_label,provider_name:input.provider_name}:{})}).where("id","=",id).where("school_id","=",schoolId).returningAll().executeTakeFirstOrThrow();
      const payload={route_id:id,revision,action:input.action,refresh:["departure","workspace"]};
      await tx.insertInto("event_outbox").values({school_id:schoolId,event_type:"transport.updated",aggregate_type:"transport_route",aggregate_id:id,
        audience_user_ids:[],notification_user_ids:[],notification_payload:null,payload,idempotency_key:`transport-route-refresh:${input.command_id}`,created_at:at}).execute();
      const event=await tx.insertInto("event_outbox").values({school_id:schoolId,event_type:"transport.route.changed",aggregate_type:"transport_route",aggregate_id:id,
        audience_user_ids:[],notification_user_ids:[],notification_payload:null,payload,idempotency_key:`transport-route-event:${input.command_id}`,created_at:at}).returning("id").executeTakeFirstOrThrow();
      await this.journal.recordAcceptedEvent(tx,{school_id:schoolId,source_outbox_event_id:event.id,event_type:"transport.route.changed",subject:target,context:null,
        actor_user_id:user.id,audience_user_ids:[],occurred_at:at.toISOString(),effective_from:at.toISOString(),effective_until:null,source_domain:"departure_transport",source_record_id:id,source_revision:revision,
        correlation_id:input.command_id,causation_event_id:null,idempotency_key:`transport-route-core:${input.command_id}`,payload:{route_id:id,revision,action:input.action,previous:{name:route.name,code:route.code,status:route.status},current:{name:saved.name,code:saved.code,status:saved.status},ended_assignment_ids:endedAssignments,ended_pattern_ids:endedPatterns,added_stop_ids:addedStops,stop_changes:changedStops}});
      const result={...saved,created_at:saved.created_at.toISOString(),updated_at:saved.updated_at.toISOString(),command_id:input.command_id,added_stop_ids:addedStops,stop_changes:changedStops,ended_assignment_ids:endedAssignments,ended_pattern_ids:endedPatterns};
      await this.commands.completeDomainCommand(tx,{school_id:schoolId,command_id:prepared.command_id,terminal_state:"accepted",code:"transport_route_changed",explanation:"Updated the current transport route.",resulting_revision:revision,domain_event_id:event.id,metadata:result,completed_at:at.toISOString()});
      return result;
    });
  }
}
