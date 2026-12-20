import { z } from 'zod';
const uuid=z.uuid();
export const facilitiesCommand=z.object({command_id:uuid,expected_revision:z.number().int().nonnegative()});
export const facilitiesExternalGrant=facilitiesCommand.extend({person_id:uuid,expected_person_revision:z.number().int().positive(),
 starts_at:z.iso.datetime({offset:true}).optional(),ends_at:z.iso.datetime({offset:true}),instructions:z.string().trim().min(3).max(2000),
 shared_photo_ids:z.array(uuid).max(20).default([])}).strict().refine(value=>new Set(value.shared_photo_ids).size===value.shared_photo_ids.length,'Choose each shared photo once.');
export const facilitiesExternalEnd=facilitiesCommand.extend({note:z.string().trim().min(3).max(2000)}).strict();
export const facilitiesSettings=facilitiesCommand.extend({handler_person_id:uuid,offline_worker_person_id:uuid.nullable().optional(),verifier_mode:z.enum(['reporter','handler','named']),
 urgent_acceptance_reminder_minutes:z.number().int().min(5).max(1440).nullable().optional(),
 urgent_acceptance_escalation_minutes:z.number().int().min(5).max(1440).nullable().optional(),
 verifier_person_id:uuid.nullable().default(null),emergency_contact:z.string().trim().max(300).default('')}).strict()
 .refine(value=>(value.verifier_mode==='named')===(value.verifier_person_id!==null),'Choose a verifier only for named verification.');
export const facilitiesTrade=z.enum(['electrical','plumbing','hvac','it','carpentry','grounds','safety','other']);
export const facilitiesReport=facilitiesCommand.extend({trade:facilitiesTrade.optional(),expected_revision:z.literal(0),problem:z.string().trim().min(3).max(2000),
 space_id:uuid.nullable().default(null),holding_id:uuid.nullable().default(null),location_note:z.string().trim().max(300).default(''),
 reporter_person_id:uuid.optional(),urgent:z.boolean().default(false),asset_impact:z.enum(['not_working','degraded']).nullable().optional()}).strict()
 .refine(value=>Boolean(value.space_id||value.holding_id||value.location_note.length>=3),'Choose a place or resource, or describe the location.')
 .refine(value=>!value.asset_impact||Boolean(value.holding_id),'A shared asset status needs one exact mapped item.');
export const facilitiesIntakeRevision=z.number().int().positive();
export const sourceBoundFacilitiesReport=z.object({
 command_id:facilitiesReport.shape.command_id,expected_revision:facilitiesReport.shape.expected_revision,
 problem:facilitiesReport.shape.problem,space_id:z.null(),holding_id:z.null(),
 location_note:facilitiesReport.shape.location_note.unwrap().min(3),urgent:z.literal(false),asset_impact:z.null(),
 expected_intake_revision:facilitiesIntakeRevision,
}).strict();
export const facilitiesAction=facilitiesCommand.extend({action:z.enum(['accept','assign','update','complete','verify','reopen']),note:z.string().trim().max(2000).default(''),
 reopen_kind:z.enum(['further_work','record_amendment']).optional(),
 handler_person_id:uuid.optional(),verifier_person_id:uuid.optional(),coordinator_person_id:uuid.optional(),status:z.enum(['in_progress','waiting']).optional(),wait_reason:z.enum(['parts','contractor','approval','access','other']).nullable().default(null),
 expected_finish_at:z.iso.datetime({offset:true}).nullable().optional(),expected_work_timezone:z.string().min(1).max(80).optional()}).strict()
 .superRefine((value,context)=>{
  if(value.action==='assign'&&[value.handler_person_id,value.verifier_person_id,value.coordinator_person_id].filter(Boolean).length!==1)context.addIssue({code:'custom',message:'Choose exactly one next handler, verifier or coordinator.',path:['handler_person_id']});
  if(value.action!=='assign'&&value.handler_person_id)context.addIssue({code:'custom',message:'Handler changes need an explicit assignment.',path:['handler_person_id']});
  if(value.action!=='reopen'&&value.reopen_kind)context.addIssue({code:'custom',message:'Choose a reopening purpose only when reopening a repair.',path:['reopen_kind']});
  if(value.action!=='assign'&&value.verifier_person_id)context.addIssue({code:'custom',message:'Verifier changes need an explicit assignment.',path:['verifier_person_id']});
  if(value.action!=='assign'&&value.coordinator_person_id)context.addIssue({code:'custom',message:'Coordinator changes need an explicit assignment.',path:['coordinator_person_id']});
  if(value.action==='update'&&!value.status)context.addIssue({code:'custom',message:'Choose the current progress.',path:['status']});
  if(value.action!=='update'&&value.status)context.addIssue({code:'custom',message:'Progress belongs to an update.',path:['status']});
  if(value.status==='waiting'&&!value.wait_reason)context.addIssue({code:'custom',message:'Choose what is holding up the repair.',path:['wait_reason']});
  if(value.wait_reason&&value.status!=='waiting')context.addIssue({code:'custom',message:'A waiting reason needs waiting progress.',path:['wait_reason']});
  if(['assign','update','complete','reopen'].includes(value.action)&&value.note.length<3)context.addIssue({code:'custom',message:'Add a short explanation.',path:['note']});
  if(value.expected_work_timezone && (value.action!=='update'||!value.expected_finish_at))context.addIssue({code:'custom',message:'A reviewed time zone needs an expected finish estimate.',path:['expected_work_timezone']});
  if(value.action!=='update'&&value.expected_finish_at!==undefined)context.addIssue({code:'custom',message:'Change the expected date through a progress update.',path:['expected_finish_at']});
 });
export const facilitiesList=z.object({view:z.enum(['mine','all']).default('mine'),state:z.enum(['open','closed','all']).default('open'),search:z.string().trim().max(80).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),campus_id:uuid.optional()}).strict();
export const facilitiesOptions=z.object({search:z.string().trim().max(80).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),person_id:uuid.optional(),space_id:uuid.optional(),holding_id:uuid.optional(),repair_id:uuid.optional(),campus_id:uuid.optional()}).strict();
export const facilitiesHref=(id:string)=>`/areas/facilities?repair_id=${encodeURIComponent(id)}`;
export interface FacilitiesWorkRecord {id:string;repair_id:string;revision:number;title:string;urgent?:boolean;state:'review_needed'|'waiting_for_review'|'needs_reassignment'|'route_unavailable';href:string;created_at:string;due_at:string|null;message_id:string|null;owner:{user_id:string|null;label:string};action:'accept'|'work'|'verify'|'recover';stage?:'reported'|'accepted'|'in_progress'|'waiting'|'awaiting_verification'|'awaiting_technician'}
export interface FacilitiesVerifiedWorkRecord {
  repair_id: string;
  receipt_id: string;
  verified_at: string;
  verified_by: string;
  href: string;
}
