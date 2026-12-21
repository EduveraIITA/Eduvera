import { executionEnvironmentStorage, executionNow } from "../campus-model-core/execution-time.runtime.js";
import { executionNamespaceForSchool } from "../campus-model-core/operational-realm.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { mkdir, writeFile, readEnvironmentStoredFile } from "../common/environment-files.js";
import { join } from 'node:path';
import { config } from '../config.js';
import { validateVisitorPhoto, type VisitorPhotoUpload } from './visitor-photo.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import type { GatePickupExitReceipt, GatePickupExitReview } from '../../../packages/contracts/src/wire/features/gate/pickup-exit.js';
import { z } from 'zod';
import type { AuthUser } from '../common/request.js';
import type { Database } from '../database/types.js';
import { DatabaseService } from '../database/database.service.js';
import { hasScopedSchoolPermission } from '../roles/authorization.js';
import { hashPassword } from '../auth/password.js';
import { SchoolEventService } from '../school/school-event.service.js';
import { correctVisitorMovement, findVisitorMovementCorrection, visitorCorrectionReferenceExists, type VisitorMovementReview } from './visitor-movement-correction.js';
import { reopenCorrectedOutingReturn, reviewOutingReturnCorrection } from '../departure-coordination/residential-outing-return-correction.js';
import { replaceCorrectedPickupPlan, restoreOutingBeforePickup } from '../departure-coordination/pickup-exit-correction.js';
import { assertNoUnreadyOutingPickup, assertOutingMovement, gateResidentialOuting, outingMovementHash, priorOutingMovement, recordOutingMovement } from '../departure-coordination/residential-outing-movement.js';
import { OBSERVATION_INGRESS_PORT, type ObservationIngressPort } from '../campus-model-core/observation-ingress.port.js';
import { assertGateTransition, assertPassUsable, gateTokenHash, gateVisitorHref, newGateToken, visitorApprovalHref } from './gate.rules.js';
type Db=DatabaseService|Transaction<Database>;

function guardianPickupTokenHash(school: string, token: string) {
 const namespace = executionNamespaceForSchool(school, executionEnvironmentStorage.getStore());
 return gateTokenHash(token, `guardian-pickup:${namespace}`);
}
interface Person {id:string;name:string;avatar_url:string;admission_number:string;class_label:string;direction:string|null;plan_id:string|null;plan_revision:number|null;plan_state:string|null;mode:string|null;authority_id:string|null;collector_name:string|null;collector_photo:string|null}
interface GateStaff {id:string;name:string;avatar_url:string;staff_code:string;designation:string;department:string;direction:'in'|'out'|null;last_movement_at:Date|null;revision:number}
interface GateActivity {id:string;kind:'student'|'staff'|'visitor';person_id:string;name:string;avatar_url:string|null;detail:string;direction:'in'|'out';occurred_at:Date;state:string|null;corrected_at:Date|null;is_latest:boolean;outing_return:{id:string;revision:number}|null;visitor_revision:number|null;pickup_exit:GatePickupExitReview|null}
interface Pass {id:string;student_id:string;plan_id:string|null;plan_revision:number|null;guardian_bound:boolean;created_by:string;kind:'student'|'pickup';expires_at:Date;used_at:Date|null;revoked_at:Date|null}
interface VisitorRecord {id:string;visit_id?:string|null;school_id:string;name:string;phone:string;purpose:string;host_user_id:string|null;photo_key:string|null;photo_type:string|null;photo_hash:string|null;category:string;recorded_by:string;decided_by:string|null;state:string;revision:number;request_id:string|null;created_at:Date;expires_at:Date;decided_at:Date|null;checked_in_at:Date|null;checked_out_at:Date|null;decision_revision:number|null;host_name?:string;school_name?:string;decided_by_label?:string|null}
export interface VisitorApprovalWorkRecord {
 id:string;
 school_id:string;
 revision:number;
 created_at:string;
 host:{user_id:string;label:string;available:boolean};
}
const visitorWorkspaceQuerySchema=z.object({
 visitor_page:z.coerce.number().int().min(1).max(2_147_483_647).default(1),
 visitor_filter:z.enum(['all','active','pending','approved','inside','closed']).default('all'),
 visitor_id:z.uuid().optional(),
}).strict();
interface VisitorWorkspacePage {
 all:number;active:number;pending:number;approved:number;inside:number;closed:number;
 page:number;total:number;total_pages:number;visitors:VisitorRecord[];
}
function visitorDecision(v:VisitorRecord) {
 if(!v.host_user_id||!v.decided_at||!v.decided_by)return null;
 const revision=v.decision_revision;
 if(revision===null)return null;
 return {visitor_id:v.id,school_id:v.school_id,action:v.state==='denied'?'deny':'approve',revision};
}
function visitorView(v:VisitorRecord, at=executionNow()) {
 const expired = new Date(v.expires_at).getTime() <= at.getTime();
 const approval = v.host_user_id ? {
  state: v.state === 'pending' ? expired ? 'expired' : 'pending' : v.state === 'denied' ? 'denied' : 'approved',
  decided_at: v.decided_at,
  decided_by_label: v.decided_by_label ?? null,
 } : null;
 return {id:v.id,school_id:v.school_id,visit_id:v.visit_id??null,name:v.name,phone:v.phone,purpose:v.purpose,host_user_id:v.host_user_id,
  photo_url:v.photo_key?`/api/v1/gate/schools/${v.school_id}/visitors/${v.id}/photo/`:null,category:v.category,host_name:v.host_name,school_name:v.school_name,revision:v.revision,created_at:v.created_at,expires_at:v.expires_at,
  decided_at:v.decided_at,checked_in_at:v.checked_in_at,checked_out_at:v.checked_out_at,approval,
  state:['pending','approved'].includes(v.state)&&expired?'expired':v.state};
}
@Injectable()
export class GateService {
 constructor(
  private readonly db:DatabaseService,
  private readonly events:SchoolEventService,
  @Inject(OBSERVATION_INGRESS_PORT) private readonly observationIngress:ObservationIngressPort,
 ) {}
 private async access(user:AuthUser,school:string,db:Db=this.db) {
  z.uuid().parse(school);
  if(!await hasScopedSchoolPermission(db,user.id,school,'gate.manage','institution',school)) throw new ForbiddenException('Manage In & Out permission is required.');
 }
 private async admin(user:AuthUser,school:string,db:Db=this.db) {
  z.uuid().parse(school);
  const m=await db.selectFrom('school_memberships').select('id').where('school_id','=',school).where('user_id','=',user.id).where('role','=','admin').where('is_active','=',true).executeTakeFirst();
  if(!m) throw new ForbiddenException('School administrator access is required.');
 }
 private async lock(db:Db,school:string) {await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`departure:${school}`},0))`.execute(db);}
 private async audit(db:Db,user:AuthUser,school:string,action:string,id:string) {
  await db.insertInto('audit_events').values({actor_id:user.id,school_id:school,action:`gate.${action}`,target_type:'gate',target_id:id,request_id:randomUUID(),ip_hash:'',metadata:{}}).execute();
 }
 private async people(db:Db,school:string,q:string,id?:string) {
  return (await sql<Person>`SELECT s.id,concat(p.first_name,' ',p.last_name) name,
   COALESCE(NULLIF(s.avatar_url,''),p.avatar_url) avatar_url,s.admission_number,
   COALESCE(c.grade||' '||c.section,'') class_label,g.direction,
   dp.id plan_id,dp.revision plan_revision,dp.state plan_state,dp.mode,dp.authority_id,
   concat(cp.first_name,' ',cp.last_name) collector_name,cp.avatar_url collector_photo
   FROM students s JOIN school_people p ON p.id=s.person_id
   LEFT JOIN LATERAL (SELECT cs.grade,cs.section FROM enrollments e JOIN class_sections cs ON cs.id=e.class_section_id
     WHERE e.student_id=s.id AND e.is_active ORDER BY e.enrolled_on DESC LIMIT 1) c ON true
   LEFT JOIN LATERAL (SELECT direction FROM gate_events ge WHERE ge.student_id=s.id
     AND gate_movement_is_effective(ge.id,NULL,now()) ORDER BY occurred_at DESC,id DESC LIMIT 1) g ON true
   LEFT JOIN schools sc ON sc.id=s.school_id
   LEFT JOIN departure_plans dp ON dp.student_id=s.id AND dp.school_id=s.school_id AND dp.is_current AND dp.service_date=(now() AT TIME ZONE sc.timezone)::date
   LEFT JOIN departure_collection_authorities ca ON ca.id=dp.authority_id
   LEFT JOIN guardian_relationships gr ON gr.id=ca.guardian_relationship_id
   LEFT JOIN guardian_school_profiles gp ON gp.guardian_id=gr.guardian_id AND gp.school_id=s.school_id
   LEFT JOIN school_people cp ON cp.id=COALESCE(ca.collector_person_id,gp.person_id)
   WHERE s.school_id=${school}::uuid AND (${id??null}::uuid IS NULL OR s.id=${id??null}::uuid)
   AND (${q}='' OR concat(p.first_name,' ',p.last_name,' ',s.admission_number) ILIKE ${`%${q}%`})
   ORDER BY p.first_name,p.last_name LIMIT 30`.execute(db)).rows;
 }
 private async collectionCurrent(db:Db,school:string,person:Person) {
  if(person.mode==='independent_departure')return true;
  return Boolean((await sql<{allowed:boolean}>`SELECT EXISTS(SELECT 1 FROM departure_collection_authorities ca JOIN departure_plans dp ON dp.authority_id=ca.id WHERE dp.id=${person.plan_id}::uuid AND dp.school_id=${school}::uuid AND ca.school_id=dp.school_id AND ca.student_id=dp.student_id AND ca.status='active' AND ca.valid_from<=dp.service_date AND (ca.valid_until IS NULL OR ca.valid_until>=dp.service_date)) allowed`.execute(db)).rows[0]?.allowed);
 }
 async students(user:AuthUser,school:string,q:string) {
  await this.access(user,school);
  const term=z.string().trim().max(100).parse(q).toLowerCase();
  if(term.length<2&&!/^\d+$/.test(term))return [];
  // Match and cap the roster before looking up classes. The list does not need
  // gate history or pickup authority; those are fetched fresh on selection.
  const pattern=`%${term.replace(/[\\%_]/g,'\\$&')}%`;
  return (await sql<Pick<Person,'id'|'name'|'avatar_url'|'admission_number'|'class_label'|'plan_state'|'direction'>>`
   WITH matched_ids AS MATERIALIZED (
    SELECT s.id FROM school_people p
    JOIN students s ON s.person_id=p.id AND s.school_id=p.school_id
    WHERE p.school_id=${school}::uuid
     AND lower(p.first_name||' '||p.last_name) LIKE ${pattern} ESCAPE '\\'
    UNION
    SELECT s.id FROM students s WHERE s.school_id=${school}::uuid
     AND lower(s.admission_number) LIKE ${pattern} ESCAPE '\\'
    UNION
    SELECT e.student_id FROM enrollments e JOIN students s ON s.id=e.student_id
     JOIN class_sections c ON c.id=e.class_section_id AND c.school_id=s.school_id
     WHERE s.school_id=${school}::uuid AND e.is_active
      AND e.roll_number=${/^\d{1,6}$/.test(term)?Number(term):-1}
   ), matches AS MATERIALIZED (
    SELECT s.id,s.admission_number,COALESCE(NULLIF(s.avatar_url,''),p.avatar_url) avatar_url,
     p.first_name,p.last_name
    FROM students s JOIN school_people p ON p.id=s.person_id AND p.school_id=s.school_id
    JOIN matched_ids found ON found.id=s.id
    WHERE s.school_id=${school}::uuid
    ORDER BY p.first_name,p.last_name,s.id LIMIT 30
   )
   SELECT m.id,m.first_name||' '||m.last_name name,m.avatar_url,m.admission_number,
    COALESCE(c.grade||' '||c.section,'') class_label,c.roll_number,dp.state plan_state,g.direction
   FROM matches m
   JOIN schools sc ON sc.id=${school}::uuid
   LEFT JOIN departure_plans dp ON dp.student_id=m.id AND dp.school_id=sc.id AND dp.is_current
    AND dp.service_date=(now() AT TIME ZONE sc.timezone)::date
   LEFT JOIN LATERAL (
    SELECT cs.grade,cs.section,e.roll_number FROM enrollments e JOIN class_sections cs ON cs.id=e.class_section_id
    WHERE e.student_id=m.id AND e.is_active AND cs.school_id=${school}::uuid
    ORDER BY e.enrolled_on DESC,e.id DESC LIMIT 1
   ) c ON true
   LEFT JOIN LATERAL (SELECT ge.direction FROM gate_events ge WHERE ge.student_id=m.id
    AND gate_movement_is_effective(ge.id,NULL,now())
    ORDER BY ge.occurred_at DESC,ge.id DESC LIMIT 1) g ON true
   ORDER BY m.first_name,m.last_name,m.id`.execute(this.db)).rows;
 }
 async student(user:AuthUser,school:string,id:string) {
  await this.access(user,school);z.uuid().parse(id);
  const student=(await this.people(this.db,school,'',id))[0];
  if(!student)throw new NotFoundException('Student not found.');
  return { ...student, residential_outing: await this.db.transaction().execute(tx =>
    gateResidentialOuting(tx,school,id,student.plan_id,student.plan_revision)) };
 }
 async staff(user:AuthUser,school:string,q:string) {
  await this.access(user,school);
  const term=z.string().trim().max(100).parse(q).toLowerCase();
  if(term.length<2)return [];
  const pattern=`%${term.replace(/[\\%_]/g,'\\$&')}%`;
  return (await sql<GateStaff>`SELECT profile.id,concat(person.first_name,' ',person.last_name) name,person.avatar_url,
    profile.staff_code,profile.designation,profile.department,profile.revision,movement.direction,movement.occurred_at last_movement_at
   FROM staff_profiles profile JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
   LEFT JOIN LATERAL (SELECT event.direction,event.occurred_at FROM gate_staff_events event
     WHERE event.school_id=profile.school_id AND event.staff_profile_id=profile.id
     AND gate_movement_is_effective(NULL,event.id,now())
     ORDER BY event.occurred_at DESC,event.id DESC LIMIT 1) movement ON true
   WHERE profile.school_id=${school}::uuid AND profile.status='active'
    AND (lower(concat(person.first_name,' ',person.last_name)) LIKE ${pattern} ESCAPE '\\'
      OR lower(profile.staff_code) LIKE ${pattern} ESCAPE '\\' OR lower(person.contact_email) LIKE ${pattern} ESCAPE '\\')
   ORDER BY person.first_name,person.last_name LIMIT 30`.execute(this.db)).rows;
 }
 async staffProfile(user:AuthUser,school:string,id:string,db:Db=this.db) {
  z.uuid().parse(id);await this.access(user,school,db);
  const profile=(await sql<GateStaff>`SELECT profile.id,concat(person.first_name,' ',person.last_name) name,person.avatar_url,
    profile.staff_code,profile.designation,profile.department,profile.revision,movement.direction,movement.occurred_at last_movement_at
   FROM staff_profiles profile JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
   LEFT JOIN LATERAL (SELECT event.direction,event.occurred_at FROM gate_staff_events event
     WHERE event.school_id=profile.school_id AND event.staff_profile_id=profile.id
     AND gate_movement_is_effective(NULL,event.id,now())
     ORDER BY event.occurred_at DESC,event.id DESC LIMIT 1) movement ON true
   WHERE profile.school_id=${school}::uuid AND profile.id=${id}::uuid AND profile.status='active'`.execute(db)).rows[0];
  if(!profile)throw new NotFoundException('Active staff profile not found.');
  return profile;
 }
 async staffMovement(user:AuthUser,school:string,body:unknown) {
  const b=z.object({staff_profile_id:z.uuid(),direction:z.enum(['in','out']),command_id:z.uuid(),identity_verified:z.literal(true),gate:z.string().trim().min(1).max(80).default('Main gate')}).strict().parse(body);
  return this.db.transaction().execute(async tx=>{
   await this.lock(tx,school);await this.access(user,school,tx);
   const previous=await tx.selectFrom('gate_staff_events').select(['id','staff_profile_id','direction','recorded_by']).where('command_id','=',b.command_id).executeTakeFirst();
   if(previous){if(previous.staff_profile_id!==b.staff_profile_id||previous.direction!==b.direction||previous.recorded_by!==user.id)throw new ConflictException('Movement reference was already used.');return{id:previous.id,saved:true};}
   const current=await this.staffProfile(user,school,b.staff_profile_id,tx);
   assertGateTransition(current.direction??undefined,b.direction);
   const observedAt=executionNow();
   const row=await tx.insertInto('gate_staff_events').values({school_id:school,staff_profile_id:b.staff_profile_id,direction:b.direction,gate:b.gate,source:'gatekeeper',recorded_by:user.id,command_id:b.command_id,occurred_at:observedAt}).returning('id').executeTakeFirstOrThrow();
   await this.observationIngress.recordObservations(tx,[{
    school_id:school,captured_by:{kind:'human',user_id:user.id},kind:'movement.gate_observed',
    subject:{kind:'staff',domain:'people',domain_id:b.staff_profile_id,label:current.name,lifecycle_state:'active',source_revision:current.revision,metadata:{staff_code:current.staff_code}},context:null,
    source_type:'gate.staff_movement',source_ref:b.command_id,source_record_id:row.id,observed_at:observedAt.toISOString(),received_at:executionNow().toISOString(),
    evidence_refs:[`gate_staff_event:${row.id}`],payload:{direction:b.direction,gate:b.gate,capture_source:'gatekeeper',identity_verified:true,evidence_scope:'campus_boundary'},
    schema_version:1,state:'accepted',idempotency_key:`gate-staff-observation:${row.id}`,domain_event_id:null,
   }]);
   await this.audit(tx,user,school,`staff_${b.direction}`,row.id);
   return{id:row.id,saved:true};
  });
 }
 private async correctionAccess(user:AuthUser,school:string,tx:Db) {
  if(user.active_school_id&&user.active_school_id!==school) throw new ForbiddenException('Choose the current campus before correcting a movement.');
  await this.admin(user,school,tx);
  await this.access(user,school,tx);
 }
 private async correctionReceipt(tx:Db,user:AuthUser,school:string,id:string) {
  const row=await tx.selectFrom('gate_movement_corrections').selectAll()
   .where('school_id','=',school).where('id','=',id).where('actor_user_id','=',user.id).executeTakeFirst();
  if(!row) return null;
  const outing=(await sql<{id:string;revision:number;state:'away'|'approved'}>`SELECT outing_id id,revision,state
    FROM residential_outing_receipts WHERE school_id=${school}::uuid AND gate_correction_id=${id}::uuid`.execute(tx)).rows[0];
  const pickup:GatePickupExitReceipt|undefined=row.pickup_handover_id&&row.reviewed_plan_revision&&row.replacement_plan_id&&row.replacement_plan_state ? {
   handover_id:row.pickup_handover_id,plan_revision:row.reviewed_plan_revision,replacement_plan_id:row.replacement_plan_id,
   replacement_state:row.replacement_plan_state,outing:outing?{id:outing.id,revision:outing.revision}:null,
  } : undefined;
  return {id:row.id,movement_id:row.student_event_id??row.staff_event_id!,
   kind:row.student_event_id?'student' as const:'staff' as const,recorded_at:row.recorded_at,reason:row.reason,
   ...(outing?.state==='away'?{outing_return:outing}:{}),...(pickup?{pickup_exit:pickup}:{})};
 }
 async movementCorrectionConfirmation(user:AuthUser,school:string,id:string) {
  z.uuid().parse(id);
  return this.db.transaction().execute(async tx=>{
   await this.correctionAccess(user,school,tx);
   const result=await this.correctionReceipt(tx,user,school,id)??await findVisitorMovementCorrection(tx,school,user.id,id);
   return result?{state:'accepted',result}:{state:'not_found'};
  });
 }
 async correctMovement(user:AuthUser,school:string,body:unknown) {
  const input=z.object({command_id:z.uuid(),movement_id:z.uuid(),kind:z.enum(['student','staff','visitor']),
   reason:z.string().trim().min(3).max(500),
   outing_return:z.object({id:z.uuid(),expected_revision:z.number().int().positive()}).strict().optional(),
   visitor_movement:z.object({direction:z.enum(['in','out']),expected_revision:z.number().int().positive()}).strict().optional(),
   pickup_exit:z.object({handover_id:z.uuid(),plan_revision:z.number().int().positive(),
    outing:z.object({id:z.uuid(),revision:z.number().int().positive()}).strict().nullable()}).strict().optional(),
  }).strict().parse(body);
  if((input.kind==='visitor')!==Boolean(input.visitor_movement)) throw new BadRequestException('Review the exact visitor movement before continuing.');
  if(input.outing_return && input.kind!=='student') throw new BadRequestException('An outing return requires a student movement.');
  if(input.pickup_exit && (input.kind!=='student'||input.outing_return)) throw new BadRequestException('Review one exact pickup exit.');
  return this.db.transaction().execute(async tx=>{
   await this.lock(tx,school);
   await this.correctionAccess(user,school,tx);
   if(input.kind==='visitor') return this.correctVisitorRecord(tx,user,school,input,input.visitor_movement!);
   const replay=await this.correctionReceipt(tx,user,school,input.command_id);
   if(replay){
    if(replay.movement_id!==input.movement_id||replay.kind!==input.kind||replay.reason!==input.reason||
      replay.outing_return?.id!==input.outing_return?.id ||
      (replay.outing_return && replay.outing_return.revision!==Number(input.outing_return?.expected_revision)+1)||
      replay.pickup_exit?.handover_id!==input.pickup_exit?.handover_id||replay.pickup_exit?.plan_revision!==input.pickup_exit?.plan_revision||
      replay.pickup_exit?.outing?.id!==input.pickup_exit?.outing?.id||
      (replay.pickup_exit?.outing && replay.pickup_exit.outing.revision!==Number(input.pickup_exit?.outing?.revision)+1))
     throw new ConflictException('This reference belongs to a different gate correction.');
    return replay;
   }
   if(await tx.selectFrom('gate_movement_corrections').select('id').where('id','=',input.command_id).executeTakeFirst() ||
      await visitorCorrectionReferenceExists(tx,input.command_id))
    throw new ConflictException('This reference belongs to a different gate correction.');
   const source=input.kind==='student'
    ? await tx.selectFrom('gate_events as event').innerJoin('students as student','student.id','event.student_id')
      .select(['event.id','event.direction','event.command_id','event.occurred_at','event.student_id as person_id'])
      .where('student.school_id','=',school).where('event.id','=',input.movement_id).executeTakeFirst()
    : await tx.selectFrom('gate_staff_events').select(['id','direction','command_id','occurred_at','staff_profile_id as person_id'])
      .where('school_id','=',school).where('id','=',input.movement_id).executeTakeFirst();
   if(!source) throw new NotFoundException('This gate movement is unavailable.');
   if((input.kind==='student'&&source.direction==='out')!==Boolean(input.pickup_exit))
    throw new BadRequestException('Student exits require school review of the exact pickup handover.');
   const at=executionNow();
   const latest=input.kind==='student'
    ? await tx.selectFrom('gate_events').select('id').where('student_id','=',source.person_id)
      .where(sql<boolean>`gate_movement_is_effective(id,NULL,${at})`).orderBy('occurred_at','desc').orderBy('id','desc').executeTakeFirst()
    : await tx.selectFrom('gate_staff_events').select('id').where('school_id','=',school).where('staff_profile_id','=',source.person_id)
      .where(sql<boolean>`gate_movement_is_effective(NULL,id,${at})`).orderBy('occurred_at','desc').orderBy('id','desc').executeTakeFirst();
   if(latest?.id!==source.id || source.occurred_at>at)
    throw new BadRequestException('This movement is no longer the latest effective record. Review the current gate history.');
   if(input.pickup_exit && !await hasScopedSchoolPermission(tx,user.id,school,'departure.manage','institution',school))
    throw new ForbiddenException('Departure management permission is required to correct a pickup exit.');
   const replacement=input.pickup_exit
    ? await replaceCorrectedPickupPlan(tx,school,user.id,source.person_id,source.id,input.pickup_exit,at) : null;
   const outing=input.kind==='student'&&source.direction==='in'
    ? await reviewOutingReturnCorrection(tx,school,source.person_id,source.id,at,input.outing_return) : null;
   await tx.insertInto('gate_movement_corrections').values({
    id:input.command_id,school_id:school,student_event_id:input.kind==='student'?source.id:null,
    staff_event_id:input.kind==='staff'?source.id:null,actor_user_id:user.id,reason:input.reason,recorded_at:at,
    ...(input.pickup_exit&&replacement?{pickup_handover_id:input.pickup_exit.handover_id,reviewed_plan_revision:input.pickup_exit.plan_revision,
     replacement_plan_id:replacement.id,replacement_plan_state:replacement.state}:{}),
   }).execute();
   if(replacement) await restoreOutingBeforePickup(tx,school,user.id,input.command_id,source.id,replacement,input.reason,at);
   if(outing) await reopenCorrectedOutingReturn(tx,school,user.id,input.command_id,outing,source.id,input.reason,at);
   await this.observationIngress.transitionObservations(tx,{school_id:school,
    source_type:input.kind==='student'?'gate.movement':'gate.staff_movement',
    source_ref:source.command_id??source.id,source_record_id:source.id,state:'superseded'});
   await this.audit(tx,user,school,'movement_corrected',input.command_id);
   if(input.kind==='student') {
    const currentGuardians=await this.movementGuardians(tx,school,source.person_id);
    const outingGuardian=outing?.guardian_user_id??replacement?.outing?.guardian_user_id;
    const guardians=outingGuardian?currentGuardians.filter(actor=>actor===outingGuardian):currentGuardians;
    await this.events.enqueueUserEvent(tx,{schoolId:school,eventType:'departure.updated',aggregateType:'gate_event',
     aggregateId:source.id,audienceUserIds:guardians,idempotencyKey:`gate-correction:${input.command_id}`,
     payload:{student_id:source.person_id,action:'movement_corrected',...(outing||replacement?{refresh:['notifications','departure','attention']}: {})},notificationUserIds:guardians,
     notificationPayload:{kind:'general',title:outing?'Outing return corrected':replacement?'Pickup exit corrected':'Gate entry corrected',
      body:replacement?'The school corrected a recorded pickup. Check the current departure plan or contact your school.':outing?'The school corrected a recorded return. Review the current outing or contact the residential team.':'The school corrected an earlier gate entry. Check the current gate record or contact your school.',
      link:`/areas/departure/plan?scope=dependent&student_id=${source.person_id}${outing?`&outing=${outing.id}`:''}`,metadata:{school_id:school,student_id:source.person_id}}});
   }
   return (await this.correctionReceipt(tx,user,school,input.command_id))!;
  });
 }
 private async correctVisitorRecord(tx:Transaction<Database>,user:AuthUser,school:string,
  input:{command_id:string;movement_id:string;reason:string},review:VisitorMovementReview) {
  const replay=await findVisitorMovementCorrection(tx,school,user.id,input.command_id);
  if(replay){
   if(replay.movement_id!==input.movement_id||replay.reason!==input.reason||
      replay.visitor_movement.direction!==review.direction||replay.visitor_movement.revision!==review.expected_revision+1)
    throw new ConflictException('This reference belongs to a different gate correction.');
   return replay;
  }
  if(await visitorCorrectionReferenceExists(tx,input.command_id) ||
     await tx.selectFrom('gate_movement_corrections').select('id').where('id','=',input.command_id).executeTakeFirst())
   throw new ConflictException('This reference belongs to a different gate correction.');
  const corrected=await correctVisitorMovement(tx,school,user.id,input.movement_id,input.command_id,input.reason,review,executionNow());
  await this.observationIngress.transitionObservations(tx,{school_id:school,source_type:'gate.visitor_movement',
   source_ref:corrected.sourceRef,source_record_id:corrected.sourceRecordId,state:'superseded'});
  await this.audit(tx,user,school,'visitor_movement_corrected',input.command_id);
  const visitor=(await sql<VisitorRecord>`SELECT * FROM gate_visitors WHERE school_id=${school}::uuid AND id=${input.movement_id}::uuid`.execute(tx)).rows[0]!;
  await this.visitorChanged(tx,visitor,'corrected');
  return (await findVisitorMovementCorrection(tx,school,user.id,input.command_id))!;
 }
 private async movementGuardians(tx:Db,school:string,student:string) {
  return (await sql<{user_id:string}>`SELECT DISTINCT p.user_id FROM parents p JOIN guardian_relationships gr ON gr.guardian_id=p.id JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=gr.school_id AND m.role='guardian' AND m.is_active WHERE gr.student_id=${student}::uuid AND gr.school_id=${school}::uuid AND p.user_id IS NOT NULL`.execute(tx)).rows.map(g=>g.user_id);
 }
 async workspace(user:AuthUser,school:string,query:unknown={}) {
  await this.access(user,school);
  const selected=visitorWorkspaceQuerySchema.parse(query),pageSize=25;
  // One statement gives the page and truthful queue totals the same snapshot.
  // Open visits never age out; only closed history has a one-day horizon.
  const visitorPage=(await sql<VisitorWorkspacePage>`WITH candidates AS MATERIALIZED (
   SELECT v.*,u.first_name||' '||u.last_name host_name,
    CASE WHEN v.state IN ('pending','approved') AND v.expires_at<=now() THEN 'expired' ELSE v.state END display_state
   FROM gate_visitors v LEFT JOIN users u ON u.id=v.host_user_id
   WHERE v.school_id=${school}::uuid AND (v.state='inside'
    OR (v.state IN ('pending','approved') AND v.expires_at>now()) OR v.created_at>now()-interval '1 day')
  ), counts AS (
   SELECT count(*)::int "all",count(*) FILTER(WHERE display_state IN ('inside','approved','pending'))::int active,
    count(*) FILTER(WHERE display_state='pending')::int pending,count(*) FILTER(WHERE display_state='approved')::int approved,
    count(*) FILTER(WHERE display_state='inside')::int inside,count(*) FILTER(WHERE display_state IN ('out','denied','expired'))::int closed
   FROM candidates
  ), filtered AS MATERIALIZED (
   SELECT * FROM candidates WHERE ${selected.visitor_filter}='all'
    OR (${selected.visitor_filter}='active' AND display_state IN ('inside','approved','pending'))
    OR (${selected.visitor_filter}='closed' AND display_state IN ('out','denied','expired'))
    OR display_state=${selected.visitor_filter}
  ), totals AS (
   SELECT count(*)::int total,greatest(1,ceil(count(*)::numeric/${pageSize})::int) total_pages FROM filtered
  ), page AS (SELECT least(${selected.visitor_page},total_pages)::int page,total,total_pages FROM totals)
  SELECT counts.*,page.*,
   COALESCE((SELECT jsonb_agg(to_jsonb(visit)) FROM (
    SELECT * FROM filtered ORDER BY CASE display_state WHEN 'inside' THEN 0 WHEN 'approved' THEN 1 WHEN 'pending' THEN 2 ELSE 3 END,
     created_at DESC,id DESC LIMIT ${pageSize} OFFSET (SELECT (page-1)*${pageSize} FROM page)
   ) visit),'[]'::jsonb) visitors FROM counts CROSS JOIN page`.execute(this.db)).rows[0]!;
  const {all,active,pending,approved,inside,closed,page,total,total_pages,visitors}=visitorPage;
  const focusedVisitor=selected.visitor_id?(await sql<VisitorRecord>`SELECT v.*,u.first_name||' '||u.last_name host_name,
   decider.first_name||' '||decider.last_name decided_by_label
   FROM gate_visitors v LEFT JOIN users u ON u.id=v.host_user_id
   LEFT JOIN users decider ON decider.id=v.decided_by
   WHERE v.school_id=${school}::uuid AND v.id=${selected.visitor_id}::uuid`.execute(this.db)).rows[0]:undefined;
  const hosts=await this.db.selectFrom('school_memberships as m').innerJoin('users as u','u.id','m.user_id').select(['u.id','u.first_name','u.last_name']).distinct().where('m.school_id','=',school).where('m.is_active','=',true).where('u.is_active','=',true).where('m.role','in',['admin','staff']).execute();
  const office=await this.db.selectFrom('school_contacts').select(['name','phone']).where('school_id','=',school).where('phone','!=','').orderBy('priority').executeTakeFirst();
  const pickupAccess=await hasScopedSchoolPermission(this.db,user.id,school,'departure.manage','institution',school);
  const activity=(await sql<GateActivity>`WITH rows AS (
    SELECT 'student'::text kind,event.id::text id,student.id::text person_id,concat(person.first_name,' ',person.last_name) name,
      COALESCE(NULLIF(student.avatar_url,''),person.avatar_url) avatar_url,COALESCE(class.grade||' '||class.section,'Student') detail,
      event.direction,event.occurred_at,NULL::text state,correction.recorded_at corrected_at,
      CASE WHEN outing.id IS NOT NULL THEN jsonb_build_object('id',outing.id,'revision',outing.revision) END outing_return,
      NULL::int visitor_revision,
      CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('handover_id',handover.id,'plan_revision',plan.revision,'outing',
        CASE WHEN pickup_outing.id IS NOT NULL THEN jsonb_build_object('id',pickup_outing.id,'revision',pickup_outing.revision) END) END pickup_exit,
      NOT EXISTS(SELECT 1 FROM gate_events newer WHERE newer.student_id=event.student_id
        AND (newer.occurred_at,newer.id)>(event.occurred_at,event.id)
        AND gate_movement_is_effective(newer.id,NULL,now())) is_latest
    FROM gate_events event JOIN students student ON student.id=event.student_id
    JOIN school_people person ON person.id=student.person_id AND person.school_id=student.school_id
    LEFT JOIN gate_movement_corrections correction ON correction.school_id=student.school_id AND correction.student_event_id=event.id
    LEFT JOIN residential_outings outing ON outing.school_id=student.school_id AND outing.student_id=student.id
      AND outing.return_event_id=event.id AND outing.state='returned'
    LEFT JOIN departure_handovers handover ON ${pickupAccess} AND handover.school_id=student.school_id AND handover.gate_event_id=event.id
    LEFT JOIN departure_plans plan ON plan.school_id=handover.school_id AND plan.id=handover.plan_id AND plan.is_current AND plan.state='completed'
    LEFT JOIN residential_outings pickup_outing ON pickup_outing.school_id=student.school_id AND pickup_outing.student_id=student.id
      AND pickup_outing.exit_event_id=event.id AND pickup_outing.state='away'
    LEFT JOIN LATERAL (SELECT section.grade,section.section FROM enrollments enrollment JOIN class_sections section ON section.id=enrollment.class_section_id
      WHERE enrollment.student_id=student.id AND enrollment.is_active AND section.school_id=${school}::uuid
      ORDER BY enrollment.enrolled_on DESC,enrollment.id DESC LIMIT 1) class ON true
    WHERE student.school_id=${school}::uuid
    UNION ALL
    SELECT 'staff',event.id::text,profile.id::text,concat(person.first_name,' ',person.last_name),person.avatar_url,
      COALESCE(NULLIF(profile.designation,''),'Staff'),event.direction,event.occurred_at,NULL::text,correction.recorded_at,NULL::jsonb,NULL::int,NULL::jsonb,
      NOT EXISTS(SELECT 1 FROM gate_staff_events newer WHERE newer.school_id=event.school_id AND newer.staff_profile_id=event.staff_profile_id
        AND (newer.occurred_at,newer.id)>(event.occurred_at,event.id)
        AND gate_movement_is_effective(NULL,newer.id,now()))
    FROM gate_staff_events event JOIN staff_profiles profile ON profile.id=event.staff_profile_id AND profile.school_id=event.school_id
    JOIN school_people person ON person.id=profile.person_id AND person.school_id=profile.school_id
    LEFT JOIN gate_movement_corrections correction ON correction.school_id=event.school_id AND correction.staff_event_id=event.id
    WHERE event.school_id=${school}::uuid
    UNION ALL
    SELECT 'visitor',visitor.id::text,visitor.id::text,visitor.name,NULL::text,visitor.category,
      CASE WHEN visitor.checked_out_at IS NOT NULL THEN 'out' ELSE 'in' END,
      COALESCE(visitor.checked_out_at,visitor.checked_in_at),visitor.state,NULL::timestamptz,NULL::jsonb,
      visitor.revision,NULL::jsonb,visitor.state IN ('inside','out')
    FROM gate_visitors visitor WHERE visitor.school_id=${school}::uuid AND visitor.checked_in_at IS NOT NULL
    UNION ALL
    SELECT 'visitor',correction.id::text,visitor.id::text,visitor.name,NULL::text,visitor.category,correction.direction,
      correction.occurred_at,visitor.state,correction.recorded_at,NULL::jsonb,NULL::int,NULL::jsonb,false
    FROM gate_visitor_movement_corrections correction
    JOIN gate_visitors visitor ON visitor.school_id=correction.school_id AND visitor.id=correction.visitor_id
    WHERE correction.school_id=${school}::uuid
  ) SELECT * FROM rows ORDER BY occurred_at DESC,id DESC LIMIT 50`.execute(this.db)).rows;
  const scheduled_visits=(await sql<{id:string;title:string;starts_at:Date;ends_at:Date}>`SELECT v.id,v.title,v.starts_at,v.ends_at
    FROM gate_visit_arrangements v JOIN schools s ON s.id=v.school_id WHERE v.school_id=${school}::uuid AND v.state='confirmed'
      AND v.starts_at < ((((${executionNow()}::timestamptz AT TIME ZONE s.timezone)::date+1)::timestamp) AT TIME ZONE s.timezone)
      AND v.ends_at >= (((${executionNow()}::timestamptz AT TIME ZONE s.timezone)::date::timestamp) AT TIME ZONE s.timezone)
    ORDER BY v.starts_at,v.id LIMIT 100`.execute(this.db)).rows;
  return {office:office??null,scheduled_visits,visitors:visitors.map(visitor=>visitorView(visitor)),focused_visitor:focusedVisitor?visitorView(focusedVisitor):null,hosts:hosts.map(h=>({id:h.id,name:`${h.first_name} ${h.last_name}`.trim() || 'Campus host'})),pending,activity,
   visitor_counts:{all,active,pending,approved,inside,closed},
   visitor_pagination:{page,page_size:pageSize,total,total_pages,has_previous:page>1,has_next:page<total_pages,filter:selected.visitor_filter}};
 }
 async issuePass(user:AuthUser,school:string,body:unknown) {
  const b=z.object({student_id:z.uuid(),kind:z.enum(['student','pickup'])}).parse(body);
  return this.db.transaction().execute(async tx=>{
   await this.lock(tx,school);
   const student=await tx.selectFrom('students').select('id').where('school_id','=',school).where('id','=',b.student_id).executeTakeFirst();
   if(!student) throw new NotFoundException('Student not found.');
   const isAdmin=Boolean(await tx.selectFrom('school_memberships').select('id').where('user_id','=',user.id).where('school_id','=',school).where('role','=','admin').where('is_active','=',true).executeTakeFirst());
   if(!isAdmin) {
    const linked=(await sql<{allowed:boolean}>`SELECT EXISTS(SELECT 1 FROM guardian_relationships gr JOIN parents p ON p.id=gr.guardian_id JOIN school_memberships m ON m.user_id=p.user_id AND m.school_id=gr.school_id AND m.role='guardian' AND m.is_active WHERE gr.student_id=${b.student_id}::uuid AND gr.school_id=${school}::uuid AND p.user_id=${user.id}::uuid) allowed`.execute(tx)).rows[0]?.allowed;
    if(!linked) throw new ForbiddenException('Guardian access is required.');
   }
   const person=(await this.people(tx,school,'',b.student_id))[0]!;
   if(b.kind==='pickup' && (!person.plan_id || person.plan_state!=='ready' || !['guardian_pickup','authorized_collector','independent_departure'].includes(person.mode??''))) throw new ConflictException('School must approve the arrangement and mark the student ready first.');
   if(b.kind==='pickup'&&!await this.collectionCurrent(tx,school,person))throw new ForbiddenException('Pickup authority was revoked or has expired.');
   if(!isAdmin && b.kind==='pickup') {
    if(!person.plan_id||!person.plan_revision) throw new ForbiddenException('The school must issue this pass to the approved collecting person.');
    return this.replaceGuardianPickupPass(tx,user,school,{student_id:b.student_id,plan_id:person.plan_id,expected_revision:person.plan_revision});
   }
   const token=newGateToken(),expires=new Date(executionNow().getTime()+(b.kind==='student'?365*86400000:15*60000));
   const result=(await sql<{id:string}>`INSERT INTO gate_qr_passes(school_id,student_id,plan_id,plan_revision,token_hash,kind,expires_at,created_by) VALUES(${school}::uuid,${b.student_id}::uuid,${b.kind==='pickup'?person.plan_id:null}::uuid,${b.kind==='pickup'?person.plan_revision:null},${gateTokenHash(token)},${b.kind},${expires},${user.id}::uuid) RETURNING id`.execute(tx)).rows[0]!;
   await this.audit(tx,user,school,'pass_issued',result.id);
   return {qr:token,pass_id:result.id,expires_at:expires,kind:b.kind,name:person.name};
  });
 }
 async issueGuardianPickupPass(user:AuthUser,school:string,body:unknown) {
  const input=z.object({student_id:z.uuid(),plan_id:z.uuid(),expected_revision:z.number().int().positive()}).strict().parse(body);
  return this.db.transaction().execute(async tx=>{
   await this.lock(tx,school);
   return this.replaceGuardianPickupPass(tx,user,school,input);
  });
 }
 private async replaceGuardianPickupPass(tx:Transaction<Database>,user:AuthUser,school:string,
  input:{student_id:string;plan_id:string;expected_revision:number}) {
  if(!user.is_active||user.active_school_id!==school) throw new ForbiddenException('Choose the learner’s institution before opening a pickup pass.');
  const at=executionNow();
  if(!await this.guardianPickupCurrent(tx,school,input.student_id,input.plan_id,input.expected_revision,user.id,at))
   throw new ForbiddenException('A current school-approved collection by this guardian is required.');
  const person=(await this.people(tx,school,'',input.student_id))[0];
  if(!person) throw new NotFoundException('This pickup is unavailable.');
  const token=newGateToken(), expires=new Date(at.getTime()+15*60_000);
  await sql`UPDATE gate_qr_passes SET revoked_at=${at} WHERE school_id=${school}::uuid AND plan_id=${input.plan_id}::uuid
   AND created_by=${user.id}::uuid AND used_at IS NULL AND revoked_at IS NULL`.execute(tx);
  const pass=(await sql<{id:string}>`INSERT INTO gate_qr_passes(school_id,student_id,plan_id,plan_revision,guardian_bound,token_hash,kind,expires_at,created_by)
   VALUES(${school}::uuid,${input.student_id}::uuid,${input.plan_id}::uuid,${input.expected_revision},true,${guardianPickupTokenHash(school,token)},'pickup',${expires},${user.id}::uuid) RETURNING id`.execute(tx)).rows[0]!;
  await this.audit(tx,user,school,'guardian_pickup_pass_issued',pass.id);
  return {qr:token,pass_id:pass.id,expires_at:expires,kind:'pickup' as const,name:person.name.trim(),student_id:input.student_id,
   plan_id:input.plan_id,plan_revision:input.expected_revision};
 }
 private async guardianPickupCurrent(db:Db,school:string,student:string,plan:string,revision:number,guardian:string,at=executionNow()) {
  return (await sql<{allowed:boolean}>`SELECT guardian_pickup_pass_current(${school}::uuid,${student}::uuid,${plan}::uuid,
   ${revision}::int,${guardian}::uuid,${at}::timestamptz) AS allowed`.execute(db)).rows[0]?.allowed===true;
 }
 private async assertCurrentPickupPass(db:Db,school:string,student:Person,p:Pass) {
  if(student.plan_id!==p.plan_id || student.plan_state!=='ready' ||
    (p.plan_revision!==null && p.plan_revision!==student.plan_revision))
   throw new ConflictException('The pickup arrangement has changed. Contact the school office.');
  if(!await this.collectionCurrent(db,school,student) || (p.guardian_bound && (!p.plan_id || !p.plan_revision ||
    !await this.guardianPickupCurrent(db,school,student.id,p.plan_id,p.plan_revision,p.created_by))))
   throw new ForbiddenException('Pickup authority was revoked or has expired.');
 }
 private async pass(db:Db,school:string,token:string) {
  const p=(await sql<Pass>`SELECT * FROM gate_qr_passes WHERE school_id=${school}::uuid AND (
    (guardian_bound AND token_hash=${guardianPickupTokenHash(school,token)}) OR
    (NOT guardian_bound AND token_hash=${gateTokenHash(token)})) FOR UPDATE`.execute(db)).rows[0];
  if(!p) throw new NotFoundException('QR pass not found in this school.'); assertPassUsable(p); return p;
 }
 async scan(user:AuthUser,school:string,body:unknown) {
  await this.access(user,school); const b=z.object({qr:z.string().max(100)}).parse(body);
  return this.db.transaction().execute(async tx=>{
   const visitor=(await sql<VisitorRecord & {pass_expires_at:Date}>`SELECT v.*,u.first_name||' '||u.last_name host_name
    FROM gate_visitors v LEFT JOIN users u ON u.id=v.host_user_id WHERE v.school_id=${school}::uuid AND v.token_hash=${gateTokenHash(b.qr)}`.execute(tx)).rows[0];
   if(visitor){if(!['approved','inside'].includes(visitor.state)||new Date(visitor.pass_expires_at).getTime()<=executionNow().getTime()||(visitor.state==='approved'&&new Date(visitor.expires_at).getTime()<=executionNow().getTime())) throw new ConflictException('Visitor pass expired or was already used.');return {visitor:visitorView(visitor),kind:'visitor' as const};}
   const p=await this.pass(tx,school,b.qr); const student=(await this.people(tx,school,'',p.student_id))[0];
   if(!student) throw new NotFoundException('Student not found.');
   if(p.kind==='pickup') await this.assertCurrentPickupPass(tx,school,student,p);
   const outing=await gateResidentialOuting(tx,school,student.id,student.plan_id,student.plan_revision);
   if(p.kind==='pickup' && outing?.state!=='approved') await assertNoUnreadyOutingPickup(tx,school,student.id,p.plan_id);
   return {student:{...student,residential_outing:outing},kind:p.kind};});
 }
 async movement(user:AuthUser,school:string,body:unknown) {
  const b=z.object({student_id:z.uuid(),direction:z.enum(['in','out']),qr:z.string().max(100).optional(),command_id:z.uuid(),identity_verified:z.literal(true),gate:z.string().trim().min(1).max(80).default('Main gate'),residential_outing:z.object({id:z.uuid(),expected_revision:z.number().int().positive()}).strict().optional()}).parse(body);
  return this.db.transaction().execute(async tx=>{
   await this.lock(tx,school); await this.access(user,school,tx);
   const previous=await tx.selectFrom('gate_events').select(['id','student_id','direction','recorded_by']).where('command_id','=',b.command_id).executeTakeFirst();
   const outingHash=outingMovementHash(b);
   if(previous){
    if(previous.student_id!==b.student_id || previous.direction!==b.direction || previous.recorded_by!==user.id)
     throw new ConflictException('Movement reference was already used.');
    const outing=await priorOutingMovement(tx,school,user.id,b.command_id,outingHash,!!b.residential_outing);
    return {id:previous.id,saved:true,...(outing?{residential_outing:outing}:{})};
   }
   const person=(await this.people(tx,school,'',b.student_id))[0]; if(!person) throw new NotFoundException('Student not found.');
   const p=b.qr?await this.pass(tx,school,b.qr):null;
   if(p && p.student_id!==b.student_id) throw new BadRequestException('QR does not match this student.');
   assertGateTransition(person.direction??undefined,b.direction);
   const currentOuting=await gateResidentialOuting(tx,school,b.student_id,person.plan_id,person.plan_revision,true);
   const outing=assertOutingMovement(currentOuting,b.direction,b.residential_outing);
   if(p?.kind==='pickup' && b.direction!=='out') throw new BadRequestException('Pickup QR is for exit only.');
   const movementId=randomUUID();
   let observedAt:Date;
   if(b.direction==='out') {
    if(!outing) await assertNoUnreadyOutingPickup(tx,school,b.student_id,person.plan_id);
    if(!p || p.kind!=='pickup' || person.plan_id!==p.plan_id || person.plan_state!=='ready') throw new ConflictException('A current approved pickup QR is required for exit.');
    await this.assertCurrentPickupPass(tx,school,person,p);
    const plan=await tx.selectFrom('departure_plans').selectAll().where('school_id','=',school).where('id','=',p.plan_id!).where('is_current','=',true).forUpdate().executeTakeFirstOrThrow();
    if(!['guardian_pickup','authorized_collector','independent_departure'].includes(plan.mode)) throw new BadRequestException('Use the school transport workflow for this departure.');
    let snapshot:Record<string,unknown>={};
    if(plan.mode!=='independent_departure') {
     const a=await tx.selectFrom('departure_collection_authorities').selectAll().where('id','=',plan.authority_id!).where('school_id','=',school).where('student_id','=',b.student_id).where('status','=','active').where('valid_from','<=',plan.service_date).where(eb=>eb.or([eb('valid_until','is',null),eb('valid_until','>=',plan.service_date)])).executeTakeFirst();
     if(!a) throw new ForbiddenException('Pickup authority was revoked or has expired.');snapshot={authority_id:a.id,revision:a.revision};
    }
    observedAt=executionNow();
    await tx.insertInto('departure_handovers').values({school_id:school,plan_id:plan.id,student_id:b.student_id,outcome:plan.mode==='independent_departure'?'departed_independently':'handed_over',authority_id:plan.authority_id,authority_snapshot:snapshot,evidence_method:'in_person_verification',note:'QR checked and identity verified at gate',occurred_at:observedAt,recorded_by:user.id,gate_event_id:movementId}).execute();
    await tx.updateTable('departure_plans').set({state:'completed',revision:plan.revision+1,updated_at:observedAt}).where('id','=',plan.id).execute();
    await sql`UPDATE gate_qr_passes SET used_at=now() WHERE id=${p.id}::uuid`.execute(tx);
   } else {
    observedAt=executionNow();
   }
   const row=await tx.insertInto('gate_events').values({id:movementId,student_id:b.student_id,direction:b.direction,gate:b.gate,source:'gatekeeper',device_reference:'',occurred_at:observedAt,recorded_by:user.id,command_id:b.command_id}).returning('id').executeTakeFirstOrThrow();
   const outingReceipt=outing?await recordOutingMovement(tx,school,user.id,b.command_id,outingHash,outing,row.id,observedAt):undefined;
   const student=await tx.selectFrom('students as student')
    .innerJoin('school_people as person','person.id','student.person_id')
    .select(['student.id','student.admission_number','person.first_name','person.last_name','person.revision'])
    .where('student.school_id','=',school).where('student.id','=',b.student_id).executeTakeFirstOrThrow();
   await this.observationIngress.recordObservations(tx,[{
    school_id:school,
    captured_by:{kind:'human',user_id:user.id},
    kind:'movement.gate_observed',
    subject:{kind:'student',domain:'people',domain_id:student.id,label:`${student.first_name} ${student.last_name}`.trim()||student.admission_number,lifecycle_state:'active',source_revision:student.revision,metadata:{admission_number:student.admission_number}},
    context:null,
    source_type:'gate.movement',
    source_ref:b.command_id,
    source_record_id:row.id,
    observed_at:observedAt.toISOString(),
    received_at:executionNow().toISOString(),
    evidence_refs:[`gate_event:${row.id}`],
    payload:{direction:b.direction,gate:b.gate,capture_source:'gatekeeper',identity_verified:true,evidence_scope:'campus_boundary'},
    schema_version:1,
    state:'accepted',
    idempotency_key:`gate-observation:${row.id}`,
    domain_event_id:null,
   }]);
   await this.audit(tx,user,school,b.direction,row.id);
   const guardians=await this.movementGuardians(tx,school,b.student_id);
   await this.events.enqueueUserEvent(tx,{schoolId:school,eventType:'departure.updated',aggregateType:'gate_event',aggregateId:row.id,audienceUserIds:guardians,idempotencyKey:`gate:${row.id}`,payload:{student_id:b.student_id,direction:b.direction},notificationUserIds:guardians,notificationPayload:{kind:'general',title:b.direction==='in'?'Student entered school':'Student left school',body:`${person.name} ${b.direction==='in'?'entered':'left'} through ${b.gate}.`,link:`/areas/departure/plan?scope=dependent&student_id=${b.student_id}`,metadata:{school_id:school,student_id:b.student_id}}});
   return {id:row.id,saved:true,...(outingReceipt?{residential_outing:outingReceipt}:{})};
  });
 }
 async approvals(user:AuthUser) {
  const at=executionNow();
  const rows=(await sql<VisitorRecord>`SELECT v.*,s.name school_name,u.first_name||' '||u.last_name host_name
   FROM gate_visitors v JOIN schools s ON s.id=v.school_id JOIN users u ON u.id=v.host_user_id AND u.is_active
   WHERE v.host_user_id=${user.id}::uuid AND v.state='pending' AND v.expires_at>${at}
    AND (${user.active_school_id??null}::uuid IS NULL OR v.school_id=${user.active_school_id??null}::uuid)
    AND EXISTS(SELECT 1 FROM school_memberships m WHERE m.school_id=v.school_id AND m.user_id=${user.id}::uuid AND m.is_active AND m.role IN ('staff','admin'))
   ORDER BY v.created_at,v.id LIMIT 30`.execute(this.db)).rows;
  return rows.map(visitor=>visitorView(visitor,at));
 }
 async visitorApproval(user:AuthUser,school:string,id:string) {
  z.uuid().parse(school);z.uuid().parse(id);
  const unavailable = () => new NotFoundException('This visitor approval is unavailable.');
  if(user.active_school_id&&user.active_school_id!==school)throw unavailable();
  const row=(await sql<VisitorRecord>`SELECT v.*,host.first_name||' '||host.last_name host_name,
   decider.first_name||' '||decider.last_name decided_by_label
   FROM gate_visitors v JOIN users host ON host.id=v.host_user_id
   LEFT JOIN users decider ON decider.id=v.decided_by
   WHERE v.school_id=${school}::uuid AND v.id=${id}::uuid AND EXISTS(
    SELECT 1 FROM school_memberships member JOIN users actor ON actor.id=member.user_id AND actor.is_active
    WHERE member.school_id=v.school_id AND member.user_id=${user.id}::uuid AND member.is_active
     AND (member.role='admin' OR (member.role='staff' AND v.host_user_id=actor.id))
   )`.execute(this.db)).rows[0];
  if(!row)throw unavailable();
  const visitor=visitorView(row);
  return {visitor,can_decide:visitor.state==='pending'};
 }
 async approvalWork(user:AuthUser,school:string):Promise<{needs_me:VisitorApprovalWorkRecord[];waiting:VisitorApprovalWorkRecord[]}> {
  z.uuid().parse(school);
  const needs_me:VisitorApprovalWorkRecord[]=[],waiting:VisitorApprovalWorkRecord[]=[];
  if(user.active_school_id&&user.active_school_id!==school)return {needs_me,waiting};
  const at=executionNow();
  const desk=await hasScopedSchoolPermission(this.db,user.id,school,'gate.manage','institution',school);
  const rows=(await sql<{id:string;revision:number;created_at:Date;host_user_id:string;host_name:string;host_available:boolean;recorded_by:string}>`
   SELECT v.id,v.revision,v.created_at,v.recorded_by,host.id host_user_id,host.first_name||' '||host.last_name host_name,
    host.is_active AND EXISTS(SELECT 1 FROM school_memberships m
     WHERE m.user_id=host.id AND m.school_id=v.school_id AND m.is_active AND m.role IN ('staff','admin')) host_available
   FROM gate_visitors v JOIN users host ON host.id=v.host_user_id
   WHERE v.school_id=${school}::uuid AND v.state='pending' AND v.expires_at>${at}
     AND (v.host_user_id=${user.id}::uuid OR (${desk} AND v.recorded_by=${user.id}::uuid))
   ORDER BY v.created_at,v.id`.execute(this.db)).rows;
  for(const row of rows) {
   const item={id:row.id,school_id:school,revision:row.revision,created_at:new Date(row.created_at).toISOString(),
    host:{user_id:row.host_user_id,label:row.host_name,available:row.host_available}};
   if(row.host_user_id===user.id&&row.host_available)needs_me.push(item);
   else if(desk&&row.recorded_by===user.id)waiting.push(item);
  }
  return {needs_me,waiting};
 }
 private async visitorChanged(tx:Db,v:VisitorRecord,action:string) {
  const audience=(await sql<{user_id:string}>`SELECT DISTINCT m.user_id FROM school_memberships m
   JOIN users u ON u.id=m.user_id AND u.is_active
   WHERE m.school_id=${v.school_id}::uuid AND m.is_active AND m.role IN ('staff','admin')
    AND (m.user_id=${v.host_user_id}::uuid OR m.role='admin'
      OR staff_has_resource_permission(m.school_id,m.user_id,'gate.manage','institution',m.school_id))`.execute(tx)).rows.map(row=>row.user_id);
  const requested=action==='requested';
  const labels:Record<string,string>={requested:'Visitor approval requested',approve:'Visitor approved',deny:'Visitor declined',in:'Visitor checked in',out:'Visitor checked out',corrected:'Visitor movement corrected'};
  await this.events.enqueueUserEvent(tx,{schoolId:v.school_id,eventType:'gate.visitor.updated',aggregateType:'gate_visitor',aggregateId:v.id,
   audienceUserIds:audience,payload:{visitor_id:v.id,revision:v.revision,action,refresh:['gate','notifications']},
   idempotencyKey:`gate-visitor:${v.id}:${v.revision}`,notificationUserIds:requested&&v.host_user_id?[v.host_user_id]:['approve','deny'].includes(action)?[v.recorded_by]:v.host_user_id?[v.host_user_id]:[],
   notificationPayload:{kind:'general',title:labels[action],body:requested?`${v.name} is waiting at the gate. ${v.purpose}`:`${v.name} · ${labels[action]}`,
    link:requested
      ? visitorApprovalHref(v.school_id,v.id)
      : ['approve','deny'].includes(action)
        ? gateVisitorHref(v.id)
        : `/areas/in-out/operate?section=records&visitor=${encodeURIComponent(v.id)}`,
    metadata:{school_id:v.school_id,visitor_id:v.id}}});
 }
 private async recordVisitorMovementObservation(tx:Transaction<Database>,v:VisitorRecord,direction:'in'|'out',actorUserId:string) {
  const observedAt=direction==='in'?v.checked_in_at:v.checked_out_at;
  if(!observedAt) throw new ConflictException(`Visitor ${direction==='in'?'entry':'exit'} time was not recorded.`);
  await this.observationIngress.recordObservations(tx,[{
   school_id:v.school_id,
   captured_by:{kind:'human',user_id:actorUserId},
   kind:'movement.gate_observed',
   subject:{kind:'visitor',domain:'gate',domain_id:v.id,label:v.name,lifecycle_state:'active',source_revision:v.revision,metadata:{category:v.category,movement_state:direction==='in'?'inside':'departed'}},
   context:null,
   source_type:'gate.visitor_movement',
   source_ref:v.request_id??v.id,
   source_record_id:`${v.id}:${v.revision}`,
   observed_at:observedAt.toISOString(),
   received_at:executionNow().toISOString(),
   evidence_refs:[`gate_visitor:${v.id}:${v.revision}`],
   payload:{direction,gate:'Main gate',capture_source:'gatekeeper',identity_verified:true,evidence_scope:'campus_boundary',person_scope:'provisional_visitor'},
   schema_version:1,
   state:'accepted',
   idempotency_key:`gate-visitor-observation:${v.id}:${v.revision}:${direction}`,
   domain_event_id:null,
  }]);
 }
 async visitor(user:AuthUser,school:string,body:unknown,upload?:VisitorPhotoUpload) {
  await this.access(user,school);
  const b=z.object({name:z.string().trim().min(2).max(150),phone:z.string().trim().min(6).max(32),purpose:z.string().trim().max(300).optional().default(''),host_user_id:z.preprocess(v=>v===''||v===undefined?null:v,z.uuid().nullable()),category:z.enum(['parent','vendor','delivery','guest']).default('guest'),visit_id:z.preprocess(v=>v===''||v===undefined?null:v,z.uuid().nullable()),request_id:z.uuid().optional()}).parse(body);
  const photo=validateVisitorPhoto(upload);
  const requestId=b.request_id??randomUUID();
  return this.db.transaction().execute(async tx=>{await this.access(user,school,tx);
   await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`visitor:${school}:${requestId}`},0))`.execute(tx);
   const existing=(await sql<VisitorRecord>`SELECT * FROM gate_visitors WHERE school_id=${school}::uuid AND request_id=${requestId}::uuid`.execute(tx)).rows[0];
   if(existing){if(existing.recorded_by!==user.id||existing.name!==b.name||existing.phone!==b.phone||existing.purpose!==b.purpose||existing.host_user_id!==b.host_user_id||existing.category!==b.category||(existing.visit_id??null)!==b.visit_id||existing.photo_hash!==(photo?.hash??null))throw new ConflictException('Request reference already used. Review the visitor list before starting a new request.');return visitorView(existing);}
   if(b.visit_id&&!await tx.selectFrom('gate_visit_arrangements').select('id').where('school_id','=',school).where('id','=',b.visit_id).where('state','=','confirmed').forShare().executeTakeFirst())
    throw new BadRequestException('Choose a current arranged visit for this institution.');
   const host=b.host_user_id?await tx.selectFrom('school_memberships as m').innerJoin('users as u','u.id','m.user_id').select(['u.first_name','u.last_name']).where('m.user_id','=',b.host_user_id).where('m.school_id','=',school).where('m.role','in',['staff','admin']).where('m.is_active','=',true).where('u.is_active','=',true).executeTakeFirst():null;
   if(b.host_user_id&&!host) throw new BadRequestException('Select an active host in this school.');
   const photoKey=photo?randomUUID():null;
   if(photoKey&&upload){
    const directory=join(config().uploadDir,'gate-visitors',school);
    await mkdir(directory,{recursive:true});
    await writeFile(join(directory,photoKey),upload.data,{flag:'wx',mode:0o640});
   }
   const v=(await sql<VisitorRecord>`INSERT INTO gate_visitors(school_id,name,phone,purpose,host_user_id,recorded_by,request_id,category,visit_id,photo_key,photo_type,photo_hash,state,checked_in_at)
    VALUES(${school}::uuid,${b.name},${b.phone},${b.purpose},${b.host_user_id}::uuid,${user.id}::uuid,${requestId}::uuid,${b.category},${b.visit_id}::uuid,${photoKey}::uuid,${photo?.type??null},${photo?.hash??null},${host?'pending':'inside'},${host?null:executionNow()}) RETURNING *`.execute(tx)).rows[0]!;
   if(!host) await this.recordVisitorMovementObservation(tx,v,'in',user.id);
   await this.audit(tx,user,school,host?'visitor_registered':'visitor_direct_entry',v.id);
   await this.visitorChanged(tx,v,host?'requested':'in');
   return visitorView({...v,host_name:host?`${host.first_name} ${host.last_name}`:''});});
 }
 async visitorPhoto(user:AuthUser,school:string,id:string) {
  z.uuid().parse(school);z.uuid().parse(id);
  const v=(await sql<VisitorRecord>`SELECT * FROM gate_visitors WHERE school_id=${school}::uuid AND id=${id}::uuid`.execute(this.db)).rows[0];
  if(!v||!v.photo_key)throw new NotFoundException('Visitor photo not found.');
  const member=await this.db.selectFrom('school_memberships as m').innerJoin('users as u','u.id','m.user_id').select('m.role').where('m.school_id','=',school).where('m.user_id','=',user.id).where('m.is_active','=',true).where('u.is_active','=',true).where('m.role','in',['staff','admin']).executeTakeFirst();
  if(!member||(user.active_school_id&&user.active_school_id!==school))throw new ForbiddenException('Visitor photo access is not available.');
  if(member.role!=='admin'&&v.host_user_id!==user.id)await this.access(user,school);
  const file=await readEnvironmentStoredFile(join(config().uploadDir,'gate-visitors',school,v.photo_key),v.photo_type!,'visitor-photo');
  return {...file,type:file.content_type};
 }
 async visitorAction(user:AuthUser,school:string,id:string,action:string,body:unknown={}) {
  z.uuid().parse(school);z.uuid().parse(id);z.enum(['approve','deny','in','out']).parse(action);
  const b=z.object({expected_revision:z.number().int().positive().optional()}).parse(body??{});
  return this.db.transaction().execute(async tx=>{
   const v=(await sql<VisitorRecord>`SELECT v.*,u.first_name||' '||u.last_name host_name FROM gate_visitors v
    LEFT JOIN users u ON u.id=v.host_user_id WHERE v.school_id=${school}::uuid AND v.id=${id}::uuid FOR UPDATE OF v`.execute(tx)).rows[0];if(!v) throw new NotFoundException('Visitor not found.');
   const decision=['approve','deny'].includes(action);
   const state=({approve:'approved',deny:'denied',in:'inside',out:'out'} as Record<string,string>)[action]!;
   if(decision){
    const member=await tx.selectFrom('school_memberships as m').innerJoin('users as u','u.id','m.user_id').select('m.role').where('m.school_id','=',school).where('m.user_id','=',user.id).where('m.is_active','=',true).where('u.is_active','=',true).where('m.role','in',['staff','admin']).executeTakeFirst();
    if(!member||(member.role!=='admin'&&v.host_user_id!==user.id)||(user.active_school_id&&user.active_school_id!==school))throw new ForbiddenException('Only the requested host or a school administrator can decide this request.');
    const retained=visitorDecision(v);
    if(b.expected_revision!==undefined&&retained?.action===action&&v.decided_by===user.id&&retained.revision===b.expected_revision+1)
     return {saved:true,visitor:visitorView(v),decision:retained};
   }else await this.access(user,school,tx);
   if(b.expected_revision!==undefined&&b.expected_revision!==v.revision)throw new ConflictException('Visitor request changed. Refresh and review the current status.');
   if((decision||action==='in')&&new Date(v.expires_at).getTime()<=executionNow().getTime())throw new ConflictException('Visitor request expired. Ask the gate desk for a new request.');
   if(v.state!==(decision?'pending':action==='in'?'approved':'inside'))throw new ConflictException(decision?'Visitor decision already recorded.':'Visitor is not ready for this movement.');
   const updated=(await sql<VisitorRecord>`UPDATE gate_visitors SET state=${state},revision=revision+1,
    decided_by=CASE WHEN ${decision} THEN ${user.id}::uuid ELSE decided_by END,
    decided_at=CASE WHEN ${decision} THEN now() ELSE decided_at END,
    checked_in_at=CASE WHEN ${action}='in' THEN now() ELSE checked_in_at END,
    checked_out_at=CASE WHEN ${action}='out' THEN now() ELSE checked_out_at END
    WHERE id=${id}::uuid AND school_id=${school}::uuid RETURNING *`.execute(tx)).rows[0]!;
   if(action==='in'||action==='out')await this.recordVisitorMovementObservation(tx,updated,action,user.id);
   await this.audit(tx,user,school,`visitor_${action}`,id);await this.visitorChanged(tx,updated,action);
   return {saved:true,visitor:visitorView({...updated,host_name:v.host_name??''}),...(decision?{decision:visitorDecision(updated)}:{})};
  });
 }
 async visitorPass(user:AuthUser,school:string,id:string) {
  z.uuid().parse(id);await this.admin(user,school);
  return this.db.transaction().execute(async tx=>{
   await this.admin(user,school,tx);
   const v=(await sql<{name:string;state:string;expires_at:Date}>`SELECT name,state,expires_at FROM gate_visitors WHERE id=${id}::uuid AND school_id=${school}::uuid FOR UPDATE`.execute(tx)).rows[0];
   if(!v || !['approved','inside'].includes(v.state)) throw new ConflictException('Approve the visitor before issuing a QR pass.');
   if(new Date(v.expires_at).getTime()<=executionNow().getTime())throw new ConflictException('Visitor request expired.');
   const token=newGateToken(),expires=new Date(Math.min(new Date(v.expires_at).getTime(),executionNow().getTime()+8*3600000));
   const generation=randomUUID();
   await sql`UPDATE gate_visitors SET token_hash=${gateTokenHash(token)},pass_expires_at=${expires},pass_generation=${generation}::uuid,pass_issued_by=${user.id}::uuid WHERE id=${id}::uuid`.execute(tx);
   await this.audit(tx,user,school,'visitor_pass_issued',id);
   return {qr:token,pass_id:generation,expires_at:expires,kind:'visitor',name:v.name};
  });
 }
 async gatekeeper(user:AuthUser,school:string,body:unknown) {
  await this.admin(user,school);const b=z.object({name:z.string().trim().min(2).max(100),username:z.string().regex(/^[a-z0-9._-]{4,60}$/)}).parse(body);
  const password=`E!7a${randomBytes(18).toString('base64url')}`,hash=await hashPassword(password);
  return this.db.transaction().execute(async tx=>{
   await this.admin(user,school,tx);
   if(await tx.selectFrom('users').select('id').where('username','=',b.username).executeTakeFirst()) throw new ConflictException('This username already exists.');
   const account=await tx.insertInto('users').values({username:b.username,email:`${b.username}.${randomUUID()}@accounts.eduera.invalid`,password_hash:hash,first_name:b.name,last_name:'',role:'staff',is_active:true,email_verified_at:executionNow()}).returning('id').executeTakeFirstOrThrow();
   await tx.insertInto('school_memberships').values({user_id:account.id,school_id:school,role:'staff',is_active:true}).execute();
   const person=await tx.insertInto('school_people').values({school_id:school,first_name:b.name,last_name:''}).returning('id').executeTakeFirstOrThrow();
   const profile=await tx.insertInto('staff_profiles').values({school_id:school,person_id:person.id,user_id:account.id,staff_code:`GATE-${randomBytes(4).toString('hex')}`,staff_kind:'non_teaching',designation:'Gatekeeper',department:'Security',employment_type:'full_time',joined_on:executionNow().toISOString().slice(0,10),status:'active',created_by:user.id,updated_by:user.id}).returning('id').executeTakeFirstOrThrow();
   const role=(await sql<{id:string}>`INSERT INTO staff_responsibility_types(school_id,code,name,category,scope_kind,description,access_summary,requires_acceptance,capability_permissions,context_kind,source_kind,workflow_family) VALUES(${school}::uuid,'gatekeeper','Gatekeeper','operations','school','School gate entry and exit','Manage In & Out',false,ARRAY['gate.manage'],'institution','system','gatekeeper') ON CONFLICT(school_id,code) DO NOTHING RETURNING id`.execute(tx)).rows[0] ?? (await sql<{id:string}>`SELECT id FROM staff_responsibility_types WHERE school_id=${school}::uuid AND code='gatekeeper'`.execute(tx)).rows[0]!;
   await sql`INSERT INTO staff_responsibility_assignments(school_id,responsibility_type_id,staff_profile_id,scope_label,starts_on,status,assigned_by) VALUES(${school}::uuid,${role.id}::uuid,${profile.id}::uuid,'School gate',current_date,'active',${user.id}::uuid)`.execute(tx);
   await this.audit(tx,user,school,'gatekeeper_created',account.id);return {id:account.id,username:b.username,password};
  });
 }
}
