import { ConflictException } from '@nestjs/common';
import { z } from 'zod';
import type { AgentScope } from './catalogue.js';

const nullableId = z.uuid().nullish();
const trip = z.object({ id: z.uuid(), school_id: z.uuid().optional(), route_name: z.string(), state: z.string(),
  revision: z.number().int().positive(), service_date: z.iso.date(), direction: z.string(), scheduled_departure_time: z.string(),
  route_id: z.uuid().optional(), collector_name: z.string().nullish(), assigned_collector_user_id: z.uuid().optional(),
  roster_count: z.number().int().nonnegative().optional(), boarded_count: z.number().int().nonnegative().optional(),
  dropped_count: z.number().int().nonnegative().optional(), stop_name: z.string().optional(), rider_state: z.string().optional(),
});
const person = z.object({ id: z.uuid(), name: z.string() });
const swap = z.object({ id: z.uuid(), school_id: z.uuid(), status: z.string(), revision: z.number().int().positive(),
  requester_trip_id: z.uuid(), target_trip_id: nullableId, requester_name: z.string(), target_name: z.string() });
const familyView = z.object({ student: z.object({ id: z.uuid(), school_id: z.uuid(), first_name: z.string(), last_name: z.string() }),
  service_date: z.iso.date(), can_request: z.boolean(),
  plan: z.object({ id: z.uuid(), revision: z.number().int().positive(), mode: z.string(), state: z.string(), trip_id: nullableId }).nullable(),
  journeys: z.array(trip),
  requests: z.array(z.object({ id: z.uuid(), revision: z.number().int().positive(), service_date: z.iso.date(),
    requested_mode: z.string(), status: z.string() })),
});
const staffView = z.object({ trips: z.array(trip),
  colleagues: z.array(person.extend({ school_id: z.uuid() })),
  swap_candidates: z.array(z.object({ id: z.uuid(), school_id: z.uuid(), service_date: z.iso.date(), scheduled_departure_time: z.string(),
    route_name: z.string(), collector_name: z.string(), assigned_collector_user_id: z.uuid() })), swaps: z.array(swap),
});
const managementView = z.object({ school: z.object({ id: z.uuid(), name: z.string() }),
  routes: z.array(z.object({ id: z.uuid(), name: z.string(), code: z.string(), stops: z.array(z.object({ id: z.uuid(),
    name: z.string(), direction: z.string(), sequence: z.number().int(), planned_time: z.string().nullable() })) })),
  trips: z.array(trip), collectors: z.array(person), students: z.array(person.extend({ admission_number: z.string() })),
  patterns: z.array(z.object({ id: z.uuid(), route_id: z.uuid(), label: z.string(), status: z.string(), direction: z.string(),
    weekdays: z.array(z.number().int()), departure_time: z.string() })), swaps: z.array(swap),
  plans: z.array(z.object({ id: z.uuid(), student_id: z.uuid(), student_name: z.string(), service_date: z.iso.date(),
    revision: z.number().int().positive(), state: z.string(), mode: z.string() })),
});

export function projectFamilyDeparture(raw: unknown, _input: unknown, scope: AgentScope) {
  const data = familyView.parse(raw);
  if (data.student.school_id !== scope.schoolId || data.student.id !== scope.studentId) {
    throw new ConflictException('The journey does not belong to the learner selected in this conversation.');
  }
  return data;
}

export function projectAssignedDeparture(raw: unknown, _input: unknown, scope: AgentScope) {
  const data = staffView.parse(raw);
  return { trips: data.trips.filter(trip => trip.school_id === scope.schoolId && trip.assigned_collector_user_id === scope.userId),
    colleagues: data.colleagues.filter(person => person.school_id === scope.schoolId),
    swap_candidates: data.swap_candidates.filter(trip => trip.school_id === scope.schoolId),
    swaps: data.swaps.filter(swap => swap.school_id === scope.schoolId) };
}

export function projectManagedDeparture(raw: unknown, _input: unknown, scope: AgentScope) {
  const data = managementView.parse(raw);
  if (data.school.id !== scope.schoolId || data.trips.some(trip => trip.school_id !== scope.schoolId)) {
    throw new ConflictException('The departure workspace did not match the selected campus.');
  }
  return data;
}

export function projectManagedTrip(raw: unknown, input: Record<string, unknown>, scope: AgentScope) {
  const data = z.object({ trip, roster: z.array(z.object({ student_id: z.uuid(), student_name: z.string(), state: z.string(),
    stop_name: z.string(), planned_time: z.string().nullable() })) }).parse(raw);
  if (data.trip.id !== input.id || data.trip.school_id !== scope.schoolId) throw new ConflictException('The trip did not match the selected campus journey.');
  return data;
}
