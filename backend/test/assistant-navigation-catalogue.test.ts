import { describe, expect, it } from 'vitest';
import { assistantNavigationDestinations, findAssistantDestinations, type AssistantNavigationManifest } from '../src/agent/assistant-navigation-catalogue.js';

const sara = '00000000-0000-4000-8000-000000000001';
const alex = '00000000-0000-4000-8000-000000000002';
const existingRegister = '00000000-0000-4000-8000-000000000003';
const occurrence = '00000000-0000-4000-8000-000000000004';
const conversation = '00000000-0000-4000-8000-000000000005';

function manifest(): AssistantNavigationManifest {
  return {
    context: { environment: { kind: 'live' } },
    freshness: { state: 'current' },
    today: {
      now: [],
      next: [
        { title: 'Track practice', href: `/areas/attendance/registers?date=2026-12-03&register_id=${existingRegister}` },
        { title: 'Calendar publication editor', href: '/areas/calendar?calendar_action=publish' },
        { title: 'Gym practice', href: `/areas/attendance/registers?occurrence_id=${occurrence}` },
        { title: 'Learner work by person', href: `/areas/messages/assignments?scope=person&person_id=${alex}` },
        { title: 'Same selected learner', href: `/areas/people/records?student=${sara}` },
        { title: 'Other learner record', href: `/areas/people/records?student=${alex}` },
        { title: 'Conflicting learner selectors', href: `/areas/people/records?student_id=${sara}&learner_id=${alex}` },
      ],
    },
    work: {
      items: [
        { title: 'Admissions thread', href: `/areas/messages/conversations?conversation=${conversation}` },
        { title: 'Ended route', href: '/areas/reports/remarks', state: 'access_ended' },
        { title: 'Review assigned care case', href: `/areas/care/concerns?section=cases&case=${occurrence}&case_revision=3`, state: 'action_required' },
      ],
    },
    areas: [
      { key: 'calendar', label: 'Calendar', href: '/areas/calendar', surfaces: [] },
      { key: 'events', label: 'Events', href: '/areas/events', surfaces: [
        { key: 'calendar', label: 'Events calendar', href: '/areas/events/calendar' },
      ] },
      { key: 'attendance', label: 'Attendance', href: '/areas/attendance', surfaces: [
        { key: 'registers', label: 'Attendance registers', href: '/areas/attendance/registers' },
        { key: 'records:sara', label: 'Sara’s attendance records', href: `/areas/attendance/records?scope=dependent&student_id=${sara}` },
        { key: 'records:alex', label: 'Alex’s attendance records', href: `/areas/attendance/records?scope=dependent&student_id=${alex}` },
      ] },
    ],
    more: {
      groups: [{ items: [
        { key: 'account', label: 'Profile & appearance', href: '/more/account' },
        { key: 'security', label: 'Account security', href: '/more/account/security' },
      ] }],
      setup: [],
    },
  };
}

describe('Assistant navigation destinations', () => {
  it('discovers shell, owner-contributed surfaces, and parent-authorized settings', () => {
    const available = assistantNavigationDestinations(manifest());
    expect(available.some(item => item.href.includes('calendar_action'))).toBe(false);
    for (const [query, href] of [
      ['the Home tab', '/today?projection_only=1'],
      ['Calendar', '/areas/calendar'],
      ['Attendance Registers', '/areas/attendance/registers?projection_only=1'],
      ['Appearance', '/more/account/appearance?projection_only=1'],
      ['Account security', '/more/account/security?projection_only=1'],
      ['Notifications', '/more/notifications?projection_only=1'],
    ]) {
      expect(findAssistantDestinations(available, query!)).toMatchObject({ kind: 'match', destination: { href } });
    }
    expect(findAssistantDestinations(available, 'operating rules')).toEqual({ kind: 'unavailable' });
    const source = manifest();
    const withInstitution = { ...source, more: { ...source.more, setup: [{ key: 'institution', label: 'Institution setup', href: '/more/setup/institution' }] } };
    expect(findAssistantDestinations(assistantNavigationDestinations(withInstitution), 'operating rules'))
      .toMatchObject({ kind: 'match', destination: { href: '/more/setup/institution/operating-rules?projection_only=1' } });
  });

  it('uses passive projections for write-on-open screens and omits unsafe deep links', () => {
    const source = manifest();
    const available = assistantNavigationDestinations({ ...source, today: { ...source.today, next: [
      { title: 'Tomorrow’s timetable', href: '/areas/timetable/schedule?scope=assigned&date=2026-12-04' },
      { title: 'Attendance follow-up', href: '/areas/attendance/coordination' },
      { title: 'Review leave request', href: `/work/staff-leave?request=${conversation}` },
      { title: 'Mock assessment', href: `/areas/assessments/manage?assessment=${occurrence}` },
      { title: 'Publish a new map', href: '/more/virtual-campus?edit=1' },
      { title: 'Compose a campus update', href: '/areas/messages/updates/new' },
      { title: 'Unread policy update', href: `/more/policies?attention_notification_id=${conversation}` },
      { title: 'Teaching sessions', href: '/areas/timetable/session' },
    ] } });
    for (const [query, href] of [
      ['Tomorrow’s timetable', '/areas/timetable/schedule?date=2026-12-04&projection_only=1&scope=assigned'],
      ['Attendance follow-up', '/areas/attendance/coordination?projection_only=1'],
      ['Review leave request', `/work/staff-leave?projection_only=1&request=${conversation}`],
      ['Mock assessment', `/areas/assessments/manage?assessment=${occurrence}&projection_only=1`],
      ['Teaching sessions', '/areas/timetable/session?projection_only=1'],
    ]) expect(findAssistantDestinations(available, query!)).toMatchObject({ kind: 'match', destination: { href } });
    for (const query of ['Publish a new map', 'Compose a campus update', 'Unread policy update']) {
      expect(findAssistantDestinations(available, query)).toEqual({ kind: 'unavailable' });
    }
  });

  it('retains exact manifest records and filters automatic writes, ended work and other learners', () => {
    const available = assistantNavigationDestinations(manifest(), { portal: 'parent', studentId: sara });
    expect(findAssistantDestinations(available, 'Track practice')).toMatchObject({ kind: 'match', destination: { href: expect.stringContaining(existingRegister) } });
    expect(findAssistantDestinations(available, 'Sara’s attendance records')).toMatchObject({ kind: 'match', destination: { href: expect.stringContaining(sara) } });
    expect(findAssistantDestinations(available, 'Admissions thread')).toMatchObject({ kind: 'match', destination: {
      href: `/areas/messages/conversations?conversation=${conversation}&projection_only=1`,
    } });
    expect(findAssistantDestinations(available, 'Same selected learner')).toMatchObject({ kind: 'match' });
    for (const query of ['Gym practice', 'Ended route', 'Review assigned care case', 'Alex’s attendance records', 'Learner work by person', 'Other learner record', 'Conflicting learner selectors']) {
      expect(findAssistantDestinations(available, query)).toEqual({ kind: 'unavailable' });
    }
  });

  it('requires a choice for multiple exact destinations and never turns a fuzzy match into navigation', () => {
    const source = manifest();
    const ambiguous = {
      ...source, areas: [...source.areas, { key: 'published-dates', label: 'Calendar', href: '/areas/events/calendar?scope=assigned',
        capabilities: [], scopes: [], surfaces: [] }],
    };
    expect(findAssistantDestinations(assistantNavigationDestinations(ambiguous), 'Calendar'))
      .toMatchObject({ kind: 'choices', destinations: [expect.anything(), expect.anything()] });
    expect(findAssistantDestinations(assistantNavigationDestinations(source), 'appearance settings'))
      .not.toMatchObject({ kind: 'match' });
  });

  it('rejects stale and Simulation catalogues, and keeps exact IDs stable across query order', () => {
    const source = manifest();
    expect(assistantNavigationDestinations({ ...source, freshness: { ...source.freshness, state: 'stale' } })).toEqual([]);
    expect(assistantNavigationDestinations({ ...source, context: { environment: { kind: 'simulation' } } })).toEqual([]);
    const first = assistantNavigationDestinations(source).find(item => item.label === 'Track practice')?.id;
    const second = assistantNavigationDestinations({ ...source, today: { ...source.today, next: [
      { title: 'Track practice', href: `/areas/attendance/registers?register_id=${existingRegister}&date=2026-12-03` },
    ] } }).find(item => item.label === 'Track practice')?.id;
    expect(first).toMatch(/^nav_[0-9a-f]{20}$/u);
    expect(first).toBe(second);
  });
});
