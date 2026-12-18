import { sql, type Transaction } from 'kysely';
import type { ResidentialOutingPickupItem } from '../../../packages/contracts/src/wire/features/departure/residential-outings.js';
import { executionNow } from '../campus-model-core/execution-time.runtime.js';
import type { DatabaseService } from '../database/database.service.js';
import type { Database } from '../database/types.js';

type Db = DatabaseService | Transaction<Database>;
type PickupSource = Omit<ResidentialOutingPickupItem, 'disposition' | 'pickup_from' | 'pickup_until' | 'plan'> & {
  authority_id: string;
  pickup_plan_id: string | null;
  pickup_from: Date;
  pickup_until: Date;
  plan: { id: string; revision: number; state: string; mode: string; authority_id: string | null } | null;
  other_outing: boolean;
};

export async function residentialPickupSources(db: Db, school: string, id?: string, lock = false, options: { uncapped?: boolean; campusId?: string } = {}) {
  const now = executionNow();
  return (await sql<PickupSource>`
    SELECT outing.id,outing.revision,outing.student_id,outing.authority_id,outing.pickup_plan_id,
      outing.pickup_from,outing.pickup_until,school.timezone,
      (outing.pickup_from AT TIME ZONE school.timezone)::date::text service_date,
      trim(concat_ws(' ',student_person.first_name,student_person.last_name)) student_name,
      trim(concat_ws(' ',collector_person.first_name,collector_person.last_name)) collector_name,
      CASE WHEN plan.id IS NOT NULL THEN jsonb_build_object('id',plan.id,'revision',plan.revision,'state',plan.state,
        'mode',plan.mode,'authority_id',plan.authority_id) END plan,
      EXISTS(SELECT FROM residential_outings other WHERE other.school_id=outing.school_id AND other.id<>outing.id
        AND other.pickup_plan_id=plan.id AND other.state IN ('approved','away')) other_outing
    FROM residential_outings outing
    JOIN accommodation_stays stay ON stay.school_id=outing.school_id AND stay.id=outing.stay_id
    JOIN schools school ON school.id=outing.school_id
    JOIN students student ON student.school_id=outing.school_id AND student.id=outing.student_id
    JOIN school_people student_person ON student_person.school_id=student.school_id AND student_person.id=student.person_id
    JOIN departure_collection_authorities authority ON authority.school_id=outing.school_id AND authority.id=outing.authority_id
      AND authority.student_id=outing.student_id
    JOIN guardian_relationships relationship ON relationship.school_id=outing.school_id AND relationship.student_id=outing.student_id
      AND relationship.id=authority.guardian_relationship_id
    JOIN parents parent ON parent.id=relationship.guardian_id AND parent.user_id=outing.guardian_user_id
    JOIN users collector ON collector.id=parent.user_id AND collector.is_active
    JOIN guardian_school_profiles profile ON profile.school_id=outing.school_id AND profile.guardian_id=parent.id
    JOIN school_people collector_person ON collector_person.school_id=outing.school_id AND collector_person.id=profile.person_id
    LEFT JOIN departure_policies policy ON policy.school_id=outing.school_id
    LEFT JOIN departure_plans plan ON plan.school_id=outing.school_id AND plan.student_id=outing.student_id AND plan.is_current
      AND plan.service_date=(outing.pickup_from AT TIME ZONE school.timezone)::date
    WHERE outing.school_id=${school}::uuid AND outing.state='approved' AND outing.pickup_until>${now}
      AND stay.state='accepted' AND stay.actual_move_in_at<=${now} AND stay.actual_move_out_at IS NULL
      AND outing.return_by<=stay.planned_ends_at AND authority.status='active'
      AND authority.valid_from<=(outing.pickup_from AT TIME ZONE school.timezone)::date
      AND COALESCE(authority.valid_until,'infinity'::date)>=(outing.pickup_from AT TIME ZONE school.timezone)::date
      AND COALESCE(policy.enabled,true) AND (policy.enabled_modes IS NULL OR 'guardian_pickup'=ANY(policy.enabled_modes))
      AND EXISTS (SELECT FROM school_memberships member WHERE member.school_id=outing.school_id AND member.user_id=collector.id
        AND member.role='guardian' AND member.is_active)
      ${id ? sql`AND outing.id=${id}::uuid` : sql``}
      ${options.campusId ? sql`AND EXISTS(SELECT 1 FROM accommodation_rooms room JOIN campus_spaces space ON space.school_id=room.school_id AND space.id=room.space_id
        WHERE room.school_id=stay.school_id AND room.id=stay.room_id AND space.campus_id=${options.campusId}::uuid)` : sql``}
    ORDER BY (outing.pickup_plan_id IS NULL) DESC,outing.pickup_from,outing.id ${options.uncapped ? sql`` : sql`LIMIT ${id ? 1 : 60}`}
    ${lock ? sql`FOR UPDATE OF outing,stay` : sql``}
  `.execute(db)).rows;
}

export function residentialPickupItem(source: PickupSource): ResidentialOutingPickupItem {
  const { plan } = source;
  const compatible = plan?.mode === 'guardian_pickup' && plan.authority_id === source.authority_id &&
    (plan.state === 'planned' || plan.state === 'ready') && !source.other_outing;
  let disposition: ResidentialOutingPickupItem['disposition'] = 'conflict';
  if (!plan && !source.pickup_plan_id) disposition = 'prepare';
  else if (compatible && plan) {
    if (!source.pickup_plan_id) disposition = 'link_existing';
    else if (source.pickup_plan_id === plan.id) disposition = plan.state === 'ready' ? 'ready' : 'prepared';
  }
  return {
    id:source.id,revision:source.revision,student_id:source.student_id,student_name:source.student_name,
    collector_name:source.collector_name,service_date:source.service_date,timezone:source.timezone,
    pickup_from:source.pickup_from.toISOString(),pickup_until:source.pickup_until.toISOString(),disposition,
    plan:plan && disposition !== 'conflict' ? {id:plan.id,revision:plan.revision} : null,
  };
}
