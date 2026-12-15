import { UnprocessableEntityException } from '@nestjs/common';
import type { Kysely } from 'kysely';
import type { Database } from '../database/types.js';

export async function campusFilterOptions(
  db: Kysely<Database>,
  schoolId: string,
  campusId: string | undefined,
  allowed: boolean,
) {
  const campuses = allowed
    ? await db.selectFrom('institution_campuses').select(['id', 'name'])
      .where('school_id', '=', schoolId).where('status', '=', 'active')
      .orderBy('is_primary', 'desc').orderBy('name').orderBy('id').execute()
    : [];
  if (campusId && !campuses.some(campus => campus.id === campusId)) {
    throw new UnprocessableEntityException('Choose a current campus from this view.');
  }
  return campuses;
}
