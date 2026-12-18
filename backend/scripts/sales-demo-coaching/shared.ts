/** Ordinary authenticated HTTP client for the isolated sales-demo seed. */
export interface DemoApi {
  json<T = any>(path: string, method?: string, body?: unknown): Promise<T>;
  request(path: string, method?: string, body?: unknown): Promise<Response>;
}

export const demoLogins = {
  owner: 'dc@thatcampus.com',
  admin: 'dc_admin@thatcampus.com',
  teacher: 'dc_teacher@thatcampus.com',
  student: 'dc_student@thatcampus.com',
  parent: 'dc_parent@thatcampus.com',
  reception: 'dc_reception@thatcampus.com',
  ops: 'dc_ops@thatcampus.com',
  counsellor: 'dc_counsellor@thatcampus.com',
} as const;

export type DemoRole = keyof typeof demoLogins;
export interface DemoLearner { studentId: string; personId: string; name: string; guardianId?: string; guardianPersonId?: string; guardianRelationshipId?: string; }
export interface DemoBatch { id: string; name: string; roomId: string; learners: DemoLearner[]; }
export interface DemoStaff { name: string; staffId: string; personId: string; userId?: string; designation: string; }
export interface DemoContext {
  schoolId: string;
  campusId: string;
  termId: string;
  batches: DemoBatch[];
  staff: DemoStaff[];
  places: Record<string, string>;
  subjects: Record<string, string>;
  actors: Record<DemoRole, DemoApi>;
  actorUserIds: Record<DemoRole, string>;
  /** The explicit fixture clock is available only in the disposable seed process. */
  advanceClock?: (iso: string) => Promise<void>;
}
