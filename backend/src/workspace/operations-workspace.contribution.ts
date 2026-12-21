import { Injectable } from "@nestjs/common";
import { institutionLocalDate } from "../institution-activation/progressive-setup.contracts.js";
import { DepartureCoordinationService } from "../departure-coordination/departure-coordination.service.js";
import { ResidentialOutingsService } from "../departure-coordination/residential-outings.service.js";
import { AccommodationService } from "../facilities/accommodation/accommodation.service.js";
import { VisitSharingService } from "../gate/visit-sharing.service.js";
import { ResourceLoansService } from "../resource-loans/resource-loans.service.js";
import { RestrictedCareService } from "../restricted-care/restricted-care.service.js";
import { StaffLeaveWorkProjection } from "../staff-operations/staff-leave-work.projection.js";
import type { WorkspaceContributionContext, WorkspaceDomainContribution, WorkspaceRecord, WorkspaceWorkRecord } from "./workspace.contracts.js";

function searchHref(path: string, values: Record<string, string | number>) {
  return `${path}?${new URLSearchParams(Object.entries(values).map(([key,value]):[string,string]=>[key,String(value)])).toString()}`;
}

function dayAfter(day: string, count: number) {
  const value = new Date(`${day}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0,10);
}
function iso(value: Date | string) { return new Date(value).toISOString(); }
function stamp(value: string, zone: string) {
  return new Intl.DateTimeFormat("en",{timeZone:zone,day:"numeric",month:"short",hour:"numeric",minute:"2-digit"}).format(new Date(value));
}
function time(value: string, zone: string) {
  return new Intl.DateTimeFormat("en",{timeZone:zone,hour:"numeric",minute:"2-digit"}).format(new Date(value));
}
function dueUrgency(due: string, at: Date): WorkspaceWorkRecord["urgency"] {
  const remaining=Date.parse(due)-at.getTime();
  return remaining<0?"overdue":remaining<=2*60*60*1000?"due_soon":"normal";
}

const departureModes: Record<string,string> = {
  guardian_pickup:"Guardian pickup",authorized_collector:"Authorized pickup",independent_departure:"Independent departure",
  school_transport:"Campus transport",external_transport:"External transport",
};

type LoanReturn = Awaited<ReturnType<ResourceLoansService["returnObligations"]>>[number];

export function resourceReturnWork(loan:LoanReturn, context:WorkspaceContributionContext):WorkspaceWorkRecord {
  const zone=loan.due_timezone??context.timeZone,urgency=dueUrgency(loan.due_at,context.at);
  const mine=loan.direction==="needs_me";
  return {
    id:`resource-return:${loan.id}`,title:`Return ${loan.title}`,detail:[mine?loan.asset_tag:loan.borrower_name,
      `${loan.outstanding_count} outstanding`].filter(Boolean).join(" · "),
    kind:"task",direction:loan.direction,state:mine?"action_required":"waiting_for_review",urgency,
    status_label:urgency==="overdue"?"Return overdue":mine?"Return due":"Awaiting return",
    due_at:loan.due_at,due_label:`Due ${stamp(loan.due_at,zone)}`,created_at:loan.created_at,
    href:loan.href,action_label:mine?"View borrowed item":"View loan",source_label:"Resources",
    source:{domain:"resource_loans",kind:"resource_loan",id:loan.id,action:mine?"return":"await_return",revision:loan.revision},
    tone:urgency==="overdue"||urgency==="due_soon"?"attention":"neutral",
  };
}

type Movement = Awaited<ReturnType<DepartureCoordinationService["workspaceMovement"]>>;
type DepartureRequest = Movement["requests"][number];
export function departureChangeWork(request:DepartureRequest):WorkspaceWorkRecord {
  const waiting=Boolean(request.waiting);
  return {
    id:`departure-change:${request.id}`,title:"Departure change",detail:departureModes[request.requested_mode]??"Departure arrangement",
    subject_label:request.student_label,kind:"request",direction:waiting?"waiting":"needs_me",state:waiting?"waiting_for_review":"action_required",
    urgency:"normal",status_label:waiting?"Waiting for campus review":"Review requested",local_date:request.service_date,
    created_at:iso(request.created_at),due_at:null,
    href:waiting?searchHref("/areas/departure/plan",{scope:"dependent",student_id:request.student_id,date:request.service_date,request_id:request.id})
      :searchHref("/areas/departure/manage",{section:"requests",request:request.id}),
    action_label:waiting?"View request":"Review change",source_label:"In & out",
    source:{domain:"departure",kind:"departure_change",id:request.id,action:waiting?"await_decision":"decide",revision:request.revision},
  };
}

type Outing = Awaited<ReturnType<ResidentialOutingsService["workspaceObligations"]>>[number];
function outingWork(outing:Outing):WorkspaceWorkRecord|null {
  if(outing.state!=="submitted"&&!(outing.state==="away"&&outing.overdue)) return null;
  const review=outing.state==="submitted",waiting=outing.family&&review,
    urgent=outing.overdue;
  return {
    id:`residential-outing:${outing.id}`,title:review?"Residential outing request":"Residential return overdue",subject_label:outing.student_name,
    detail:review?`Pickup ${stamp(outing.pickup_from,outing.timezone)}`:`Expected return ${stamp(outing.return_by,outing.timezone)}`,
    kind:"request",direction:waiting?"waiting":"needs_me",state:waiting?"waiting_for_review":"action_required",
    urgency:urgent?"overdue":"normal",status_label:review?(waiting?"Waiting for review":"Review requested"):"Return overdue",
    href:outing.href,action_label:waiting?"View outing":review?"Review outing":"View outing",source_label:"Accommodation",
    source:{domain:"accommodation",kind:"residential_outing",id:outing.id,action:review?(waiting?"await_decision":"decide"):"review_return",revision:outing.revision},
    created_at:outing.created_at,due_at:urgent?outing.return_by:null,tone:urgent?"attention":"neutral",
  };
}

@Injectable()
export class OperationsWorkspaceContribution {
  constructor(private readonly resources:ResourceLoansService,private readonly visits:VisitSharingService,
    private readonly accommodation:AccommodationService,private readonly departure:DepartureCoordinationService,
    private readonly outings:ResidentialOutingsService,private readonly staff:StaffLeaveWorkProjection,private readonly care:RestrictedCareService) {}

  async load(context:WorkspaceContributionContext):Promise<WorkspaceDomainContribution> {
    const {user,snapshot,at,timeZone,localDate,campusId}=context;
    const school=snapshot.institution.id,through=dayAfter(localDate,6);
    const presence = await context.contributionPresence;
    const work:WorkspaceWorkRecord[]=[],now:WorkspaceRecord[]=[],next:WorkspaceRecord[]=[],completed:WorkspaceRecord[]=[],limitations:string[]=[];
    // A point in the past stays in Work if unresolved; the agenda contains
    // upcoming points and active scheduled intervals.
    const schedule=(record:WorkspaceRecord)=>{
      const day=record.local_date??(record.starts_at?institutionLocalDate(timeZone,new Date(record.starts_at)):localDate);
      if(day>through)return;
      const active=record.starts_at&&record.ends_at&&Date.parse(record.starts_at)<=at.getTime()&&Date.parse(record.ends_at)>at.getTime();
      if(active||!record.starts_at&&day===localDate) now.push({...record,local_date:day});
      else if((record.starts_at?Date.parse(record.starts_at)>=at.getTime():day>localDate))next.push({...record,local_date:day});
    };
    const point=(id:string,title:string,instant:string,zone:string,href:string,source:string,detail?:string,status?:string) => schedule({
      id,title,...(detail?{detail}:{}),...(status?{status_label:status}:{}),starts_at:instant,time_zone:zone,time_label:time(instant,zone),href,action_label:"Open details",source_label:source,
    });
    const read=async<T>(label:string,load:()=>Promise<T>,consume:(value:T)=>void)=>{
      try{consume(await load());return true;}catch{limitations.push(`${label} could not be refreshed.`);return false;}
    };

    // Visit participants can have assigned-work-only accounts. Their owner
    // resolves the exact still-active link before contributing any schedule.
    if (context.includeAgenda !== false && presence?.visitAgenda !== false) await read("Visits",()=>this.visits.workspaceSchedule(user,school,through,timeZone,campusId),items=>{
      for(const visit of items) {
        const zone=visit.schedule_timezone??timeZone;
        const starts_at=iso(visit.starts_at),ends_at=iso(visit.ends_at);
        schedule({id:`visit:${visit.id}`,title:visit.title,detail:visit.place_label,status_label:"Scheduled visit",
          starts_at,ends_at,time_zone:zone,time_label:`${time(starts_at,zone)}–${time(ends_at,zone)}`,
          href:visit.href,action_label:"Open visit",source_label:"In & out"});
      }
    });
    if(snapshot.access_scope==="assigned_work")return {work,now,next,limitations};
    if (presence?.resourceReturns !== false) await read("Resource returns",async()=>this.resources.returnObligations(user,school,campusId?{campus_id:campusId}:{},await context.resourceReturnFacts),items=>{
      work.push(...items.map(loan=>resourceReturnWork(loan,context)));
    });
    if (presence?.accommodationAgenda !== false) await read("Accommodation",async()=>{const facts=await context.accommodationFacts;return facts?this.accommodation.workspaceSchedule(user,school,through,timeZone,campusId,facts):this.accommodation.workspaceSchedule(user,school,through,timeZone,campusId)},items=>{
      for(const stay of items) {
        const zone=stay.room_timezone??timeZone,detail=stay.resident_label?`${stay.resident_label} · ${stay.room_label}`:stay.room_label;
        if(stay.move_in_recorded_at)completed.push({id:`stay:${stay.id}:move-in-completed`,title:"Move-in recorded",detail,
          starts_at:stay.move_in_recorded_at,source_label:"Accommodation",status_label:"Completed",tone:"success",
          href:stay.href,action_label:"Open stay"});
        if(!stay.actual_move_in_at)point(`stay:${stay.id}:arrival`,"Planned move-in",stay.planned_starts_at,zone,stay.href,"Accommodation",detail);
        point(`stay:${stay.id}:departure`,"Planned stay end",stay.planned_ends_at,zone,stay.href,"Accommodation",detail);
      }
    });
    if (presence?.residentialOutings !== false) await read("Residential outings",()=>this.outings.workspaceObligations(user,school,campusId),items=>{
      for(const outing of items) {
        const item=outingWork(outing);if(item)work.push(item);
        if(outing.state==="approved")schedule({
          id:`outing:${outing.id}:pickup`,title:"Residential outing pickup",detail:outing.student_name,starts_at:outing.pickup_from,ends_at:outing.pickup_until,
          time_zone:outing.timezone,time_label:`${time(outing.pickup_from,outing.timezone)}–${time(outing.pickup_until,outing.timezone)}`,
          status_label:"Approved",href:outing.href,action_label:"Open outing",source_label:"Accommodation",
        });
        if(outing.state==="approved"||outing.state==="away")point(`outing:${outing.id}:return`,"Expected return",outing.return_by,outing.timezone,outing.href,"Accommodation",outing.student_name);
      }
    });
    const movementLoaded = presence?.departureMovement === false || await read("Transport and departure",()=>this.departure.workspaceMovement(user,school,localDate,through,timeZone,campusId),movement=>{
      work.push(...movement.requests.map(departureChangeWork));
      for(const exception of movement.exceptions)work.push({
        id:`departure-exception:${exception.id}`,title:"Departure outcome unresolved",subject_label:exception.student_label,
        detail:departureModes[exception.mode]??"Departure arrangement",kind:"task",direction:"needs_me",state:"action_required",
        local_date:exception.service_date,urgency:exception.service_date<=localDate?"critical":"normal",
        status_label:"Reconciliation needed",href:searchHref("/areas/departure/manage",{section:"pickup",date:exception.service_date,student:exception.student_id,plan:exception.id}),
        action_label:"Resolve departure",source_label:"In & out",created_at:iso(exception.created_at),due_at:null,
        source:{domain:"departure",kind:"departure_plan",id:exception.id,action:"resolve_exception",revision:exception.revision},tone:"attention",
      });
      for(const trip of movement.familyTrips) {
        const starts=iso(trip.starts_at),title=trip.direction==="to_institution"?"Journey to campus":"Journey from campus";
        const href=searchHref("/areas/departure/plan",{scope:trip.relation,student_id:trip.student_id,date:trip.service_date,trip_id:trip.id});
        const detail=[trip.relation==="dependent"?trip.student_label:null,trip.route_name,trip.stop_time_known?trip.stop_name:"Route departure time"].filter(Boolean).join(" · ");
        if(trip.state==="in_progress"||trip.state==="boarding") now.push({
          id:`family-trip:${trip.id}:${trip.student_id}`,title,detail,status_label:trip.state==="in_progress"?"Journey underway":"Boarding",
          starts_at:starts,local_date:institutionLocalDate(timeZone,new Date(starts)),time_zone:trip.timezone,
          href,action_label:"Open journey",source_label:"Transport",
        });
        else point(`family-trip:${trip.id}:${trip.student_id}`,title,starts,trip.timezone,href,"Transport",detail,"Scheduled");
      }
      for(const plan of movement.plans) schedule({
        id:`departure-plan:${plan.id}`,title:departureModes[plan.mode]??"Departure arrangement",...(plan.relation==="dependent"?{detail:plan.student_label}:{}),
        status_label:plan.state==="change_pending"?"Change pending":plan.state==="ready"?"Ready":plan.state==="exception"?"Needs attention":"Planned",
        local_date:plan.service_date,time_zone:snapshot.institution.timezone,
        href:searchHref("/areas/departure/plan",{scope:plan.relation,student_id:plan.student_id,date:plan.service_date}),action_label:"View plan",source_label:"In & out",
      });
      for(const trip of movement.trips) {
        const href=trip.owns?`/areas/departure/operate/${trip.id}`:`/areas/departure/manage/journeys/${trip.id}`;
        const starts=iso(trip.starts_at),label=trip.direction==="to_institution"?"To campus":"From campus";
        if(trip.assignment==="declined"&&trip.manager&&!trip.overdue) {
          work.push({id:`transport-gap:${trip.id}`,title:trip.route_name,
            detail:`${label} · ${stamp(starts,trip.timezone)}`,kind:"task",direction:"needs_me",state:"needs_reassignment",
            urgency:dueUrgency(starts,at),due_at:starts,due_label:`Journey ${stamp(starts,trip.timezone)}`,
            status_label:"Collector declined duty",href:searchHref("/areas/departure/manage",{section:"roster",trip:trip.id}),
            action_label:"Reassign duty",source_label:"Transport",created_at:iso(trip.created_at),
            source:{domain:"departure",kind:"transport_trip",id:trip.id,action:"assign_collector",revision:trip.revision},tone:"attention"});
          continue;
        }
        const offer=trip.owns&&!trip.overdue&&trip.assignment==="pending"&&trip.state==="planned";
        const operate=trip.owns&&trip.assignment==="accepted"&&trip.controls_available;
        if(offer||operate||trip.overdue&&trip.manager)work.push({
          id:`transport-duty:${trip.id}`,title:trip.route_name,detail:`${label} · ${stamp(starts,trip.timezone)}`,kind:offer?"offer":"task",
          direction:"needs_me",state:"action_required",urgency:trip.overdue?"overdue":"normal",
          status_label:offer?"Duty offered":trip.overdue?"Journey needs reconciliation":"Journey controls available",
          href:trip.overdue?`/areas/departure/manage/journeys/${trip.id}`:href,
          action_label:offer?"Review journey duty":trip.overdue?"Review journey":"Operate journey",source_label:"Transport",created_at:iso(trip.created_at),
          occurs_at:starts,due_at:null,source:{domain:"departure",kind:"transport_trip",id:trip.id,action:offer?"respond":trip.overdue?"reconcile":"operate",revision:trip.revision},
          tone:trip.overdue?"attention":"neutral",
        });
        // A pending offer is a Work item. Confirmed assignments have schedule context.
        if(trip.assignment==="accepted"&&!trip.overdue) {
          if(trip.state==="boarding"||trip.state==="in_progress") now.push({
            id:`operator-trip:${trip.id}`,title:trip.route_name,detail:label,status_label:trip.state==="in_progress"?"Journey underway":"Boarding",
            starts_at:starts,time_zone:trip.timezone,local_date:institutionLocalDate(timeZone,new Date(starts)),href,action_label:"Open journey",source_label:"Transport",
          });
          else point(`operator-trip:${trip.id}`,trip.route_name,starts,trip.timezone,href,"Transport",label,"Scheduled");
        }
      }
      for(const swap of movement.swaps)work.push({
        id:`transport-swap-waiting:${swap.id}`,title:"Journey duty change",detail:`${swap.route_name} · ${swap.target_name}`,kind:"request",
        direction:"waiting",state:swap.window?"waiting_for_review":"review_window_ended",urgency:"normal",
        status_label:swap.window?(swap.status==="submitted"?"Waiting for colleague":"Waiting for campus review"):"Duty change window closed",
        href:searchHref("/areas/departure/operate",{swap:swap.id}),action_label:"View request",source_label:"Transport",created_at:iso(swap.created_at),due_at:null,
        source:{domain:"departure",kind:"transport_duty_swap",id:swap.id,action:"await_decision",revision:swap.revision},tone:swap.window?"neutral":"attention",
      });
      for(const pickup of movement.pickups) {
        if(pickup.disposition==="ready")continue;
        const prepared=pickup.disposition==="prepared",conflict=pickup.disposition==="conflict";
        // A prepared future pickup is already complete for the coordinator.
        // Ready checks can be acted on when actual collection is due.
        if(prepared&&Date.parse(pickup.pickup_from)>at.getTime())continue;
        work.push({
          id:`residential-pickup:${pickup.id}`,title:"Residential pickup",subject_label:pickup.student_name,detail:`Pickup ${stamp(pickup.pickup_from,pickup.timezone)}`,
          kind:"task",direction:"needs_me",state:"action_required",urgency:"normal",status_label:conflict?"Departure needs review":prepared?"Pickup checks needed":pickup.disposition==="link_existing"?"Link existing pickup":"Pickup plan needed",
          href:searchHref("/areas/departure/manage",{section:"pickup",residential_outing:pickup.id}),action_label:prepared||conflict?"Review pickup":"Prepare pickup",source_label:"In & out",
          due_at:null,occurs_at:pickup.pickup_from,source:{domain:"departure",kind:"residential_outing_preparation",id:pickup.id,action:prepared?"check":conflict?"review":"prepare",revision:pickup.revision},
        });
      }
    });
    if (presence?.careRecovery !== false) await read("Care assignment recovery",async()=>this.care.workspaceRecoveryCount(user,school,await context.careRecoveryCount),count=>{
      if(!count)return;
      work.push({id:`care-recovery:${school}`,title:"Care assignment recovery",detail:`${count} ${count===1?"case needs":"cases need"} a current owner`,
        kind:"task",direction:"needs_me",state:"needs_reassignment",urgency:"critical",status_label:"Reassignment needed",
        href:"/areas/care/concerns?section=team",action_label:"Open care team",source_label:"Student care",
        source:{domain:"restricted_care",kind:"care_recovery_queue",id:school,action:"review",revision:null},tone:"attention"});
    });
    if (context.includeAgenda !== false && presence?.staffLeaveAgenda !== false) await read("Staff leave",()=>this.staff.workspaceSchedule(user,school,localDate,through,at),items=>{
      for(const leave of items)schedule({
        id:`staff-leave:${leave.id}`,title:leave.policy_label,detail:[leave.portion==="full_day"?"Approved leave":leave.portion==="first_half"?"First half of day":"Second half of day",
          leave.starts_on===leave.ends_on?null:`Through ${new Intl.DateTimeFormat("en",{timeZone:"UTC",day:"numeric",month:"short"}).format(new Date(`${leave.ends_on}T00:00:00Z`))}`].filter(Boolean).join(" · "),
        local_date:leave.starts_on<localDate?localDate:leave.starts_on,time_zone:snapshot.institution.timezone,
        status_label:"Approved",href:searchHref("/areas/responsibilities/leave",{request:leave.id,request_revision:leave.revision}),action_label:"View leave",source_label:"Staff leave",
      });
    });
    const coveredLegacyKinds = movementLoaded ? ["departure_change", "transport_assignment", "collector_duty_gap", "departure_plan_exception"] : [];
    return {work,now,next,completed,limitations,coveredLegacyKinds};
  }
}
