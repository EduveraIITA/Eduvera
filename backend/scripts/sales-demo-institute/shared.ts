import type { DemoApi } from '../sales-demo-coaching/shared.js';
export type { DemoApi };

export const institutionName = 'Meridian Institute of Engineering & Technology';
export const academicYear = '2026-27';
export const semesterStart = '2026-07-20';
export const semesterEnd = '2027-01-16';
export const campusSpecs = [
  { key: 'TN', name: 'Meridian · Coimbatore', code: 'MIET-TN', city: 'Coimbatore', state: 'Tamil Nadu', subdivision: 'IN-TN', primary: true },
  { key: 'JK', name: 'Meridian · Srinagar', code: 'MIET-JK', city: 'Srinagar', state: 'Jammu and Kashmir', subdivision: 'IN-JK', primary: false },
  { key: 'UP', name: 'Meridian · Lucknow', code: 'MIET-UP', city: 'Lucknow', state: 'Uttar Pradesh', subdivision: 'IN-UP', primary: false },
] as const;
export type CampusKey = typeof campusSpecs[number]['key'];
export const programmeSpecs = [
  { key: 'CSE', name: 'Computer Science and Engineering', award: 'B.Tech' },
  { key: 'ECE', name: 'Electronics and Communication Engineering', award: 'B.Tech' },
  { key: 'ME', name: 'Mechanical Engineering', award: 'B.Tech' },
] as const;
export type ProgrammeKey = typeof programmeSpecs[number]['key'];
export const showcaseLogins = {
  owner: 'di@thatcampus.com', admin: 'di_admin@thatcampus.com', teacher: 'di_teacher@thatcampus.com',
  student: 'di_student@thatcampus.com', reception: 'di_reception@thatcampus.com', ops: 'di_ops@thatcampus.com',
  counsellor: 'di_counsellor@thatcampus.com', accounts: 'di_accounts@thatcampus.com', warden: 'di_warden@thatcampus.com',
  jk_admin: 'di_jk_admin@thatcampus.com', jk_teacher: 'di_jk_teacher@thatcampus.com', jk_student: 'di_jk_student@thatcampus.com', jk_ops: 'di_jk_ops@thatcampus.com',
  up_admin: 'di_up_admin@thatcampus.com', up_teacher: 'di_up_teacher@thatcampus.com', up_student: 'di_up_student@thatcampus.com', up_ops: 'di_up_ops@thatcampus.com',
} as const;
export const showcaseRoles = Object.keys(showcaseLogins) as Array<keyof typeof showcaseLogins>;
/** Ordinary staff accounts required for active instructor appointments. Keep
 * these outside the sales PIN account picker, which has 17 designated roles. */
export const demoLogins = {
  ...showcaseLogins,
  tn_faculty01: 'di_tn_faculty01@thatcampus.com', tn_faculty02: 'di_tn_faculty02@thatcampus.com',
  tn_faculty03: 'di_tn_faculty03@thatcampus.com', tn_faculty04: 'di_tn_faculty04@thatcampus.com',
  tn_faculty05: 'di_tn_faculty05@thatcampus.com', tn_faculty06: 'di_tn_faculty06@thatcampus.com',
  tn_faculty07: 'di_tn_faculty07@thatcampus.com', tn_faculty08: 'di_tn_faculty08@thatcampus.com',
  jk_faculty01: 'di_jk_faculty01@thatcampus.com', jk_faculty02: 'di_jk_faculty02@thatcampus.com',
  jk_faculty03: 'di_jk_faculty03@thatcampus.com', jk_faculty04: 'di_jk_faculty04@thatcampus.com',
  jk_faculty05: 'di_jk_faculty05@thatcampus.com', jk_faculty06: 'di_jk_faculty06@thatcampus.com',
  jk_faculty07: 'di_jk_faculty07@thatcampus.com', jk_faculty08: 'di_jk_faculty08@thatcampus.com',
  up_faculty01: 'di_up_faculty01@thatcampus.com', up_faculty02: 'di_up_faculty02@thatcampus.com',
  up_faculty03: 'di_up_faculty03@thatcampus.com', up_faculty04: 'di_up_faculty04@thatcampus.com',
  up_faculty05: 'di_up_faculty05@thatcampus.com', up_faculty06: 'di_up_faculty06@thatcampus.com',
  up_faculty07: 'di_up_faculty07@thatcampus.com', up_faculty08: 'di_up_faculty08@thatcampus.com',
} as const;
export type DemoRole = keyof typeof demoLogins;
export interface InstituteLearner { personId: string; name: string; studentId?: string; userId?: string; }
export interface InstituteIntake { programme: ProgrammeKey; stage: number; intakeYear: number; name: string; learners: InstituteLearner[]; id: string; intakeWindowId?: string; }
export interface InstituteStaff { name: string; staffId: string; personId: string; userId?: string; designation: string; department: string; teaching: boolean; programme?: ProgrammeKey; role?: DemoRole; }
export interface InstituteCampus {
  key: CampusKey; id: string; name: string; calendarId: string; termId: string; places: Record<string, string>;
  staff: InstituteStaff[]; intakes: InstituteIntake[];
}
export interface InstituteContext {
  schoolId: string; campuses: InstituteCampus[]; programmeIds: Record<ProgrammeKey, string>;
  actors: Record<DemoRole, DemoApi>; actorUserIds: Record<DemoRole, string>;
  advanceClock?: (iso: string) => Promise<void>;
}
export const campusRole = (key: CampusKey, role: 'admin' | 'teacher' | 'student' | 'ops'): DemoRole => key === 'TN' ? role : `${key.toLowerCase()}_${role}` as DemoRole;
export function requirePlace(campus: InstituteCampus, code: string): string {
  const id = campus.places[code];
  if (!id) throw new Error(`${campus.key} has no place ${code}`);
  return id;
}
export function requireCampus(ctx: InstituteContext, key: CampusKey): InstituteCampus {
  const campus = ctx.campuses.find(item => item.key === key);
  if (!campus) throw new Error(`Missing ${key} campus`);
  return campus;
}
