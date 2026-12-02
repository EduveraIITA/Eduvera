import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeWorkspaceManifest } from '../../packages/contracts/src/workspace-normalizer';
import { workspaceUiAttendanceOwnerMatchesHref, workspaceUiFeatureForRoute, workspaceUiManifestDestination, workspaceUiOpenMatchesHref } from '../../packages/contracts/src/workspace-ui-navigation';

const context = { actor_user_id: 'fixture-user', institution_id: 'fixture-school', environment: { kind: 'live' } };
const feature = {
  feature_id: 'timetable.schedule', label: 'My timetable', description: 'Assigned sessions', href: '/areas/timetable/schedule',
  context: [{ key: 'date', kind: 'date', required: false }], actions: ['open', 'inspect', 'act'],
  controls: [{ control_id: 'date', label: 'Date', kind: 'date', action: 'set' }],
  authorization: { source: 'workspace_surface', capability_keys: ['schedule.manage'], scope_kinds: ['institution'] },
  owning_read: { capability: 'scheduled_activities', scope: 'assigned' },
};
const manifest = {
  revision: 'fixture-workspace', generated_at: '2026-11-28', context,
  today: { now: [], next: [], attention: { total: 0, overdue: 0, due_soon: 0 } },
  work: { total: 0, items: [] }, areas: [], more: {},
  freshness: { state: 'current', as_of: '2026-11-28', source_revision: 'fixture-workspace' },
};
const catalog = { revision: 'fixture-ui', features: [feature] };

test('preserves a bounded Live UI catalogue alongside the workspace', () => {
  assert.deepEqual(normalizeWorkspaceManifest({ ...manifest, ui_features: catalog }).ui_features, { ...catalog, features: [{ ...feature, navigation: 'managed' }] });
  assert.equal(normalizeWorkspaceManifest(manifest).ui_features, undefined);
});

test('never exposes misleading, oversized, or contained UI capabilities', () => {
  for (const features of [[{ ...feature, href: '/more/account/campuses' }], [feature, feature],
    Array.from({ length: 513 }, () => feature), [{ ...feature, actions: [] }]]) {
    const normalized = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features } });
    assert.equal(normalized.ui_features, undefined);
    assert.equal(normalized.context.institution_id, context.institution_id);
  }
  const contained = { ...context, environment: { kind: 'simulation', namespace_id: 'fixture-run', virtual_now: '2026-11-28' } };
  assert.equal(normalizeWorkspaceManifest({ ...manifest, context: contained, ui_features: catalog }).ui_features, undefined);
  assert.equal(normalizeWorkspaceManifest({ ...manifest, context: { ...context, access_scope: 'assigned_work' }, ui_features: catalog }).ui_features, undefined);
});

test('dispatch requires an exact canonical contribution and preserves the bound context', () => {
  const route = { ...feature, feature_id: 'calendar.assigned', navigation: 'manifest', href: '/areas/calendar?surface=assigned',
    context: [{ key: 'surface', kind: 'bound', required: true }], actions: ['open'], controls: [], owning_read: null };
  const current = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [route] } }).ui_features;
  assert.ok(current);
  assert.equal(workspaceUiManifestDestination(current, route.feature_id, route.href)?.href, route.href);
  assert.equal(workspaceUiOpenMatchesHref(route.feature_id, route.href, current), true);
  assert.equal(workspaceUiOpenMatchesHref(route.feature_id, route.href), false);
  assert.equal(workspaceUiOpenMatchesHref(route.feature_id, '/areas/calendar?surface=manage', current), false);
  assert.equal(workspaceUiOpenMatchesHref(route.feature_id, `${route.href}&surface=assigned`, current), false);
  assert.equal(workspaceUiOpenMatchesHref('attendance.registers', '/areas/attendance/registers', current), false);
  assert.equal(normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [{ ...route, context: [] }] } }).ui_features, undefined);
});

test('relationship schedule requires the catalogue definition and exact learner on both navigation and remount', () => {
  const learner = '00000000-0000-4000-8000-000000000041';
  const href = `/areas/timetable/schedule?scope=dependent&student_id=${learner}`;
  const registered = { ...feature, feature_id: 'timetable.schedule.1234567890abcdef', href, navigation: 'managed',
    definition: { id: 'timetable-relationship', revision: 1, variant: 'dependent', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }, ...feature.context] };
  const current = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [registered] } }).ui_features;
  assert.ok(current);
  const dated = `${href}&date=2026-11-29`;
  assert.equal(workspaceUiOpenMatchesHref(registered.feature_id, dated, current), true);
  assert.equal(workspaceUiOpenMatchesHref(registered.feature_id, dated), false);
  assert.equal(workspaceUiOpenMatchesHref(registered.feature_id, dated.replace('0041', '0042'), current), false);
  assert.equal(workspaceUiFeatureForRoute(current, 'timetable-relationship', dated)?.feature_id, registered.feature_id);
  assert.equal(workspaceUiFeatureForRoute(current, 'timetable-relationship', dated + '&date=2026-12-01'), undefined);
  assert.equal(workspaceUiFeatureForRoute(current, 'timetable-relationship', dated + '&period_id=unregistered'), undefined);
});

test('relationship Diary opens the authorized list and registers the exact selected detail', () => {
  const learner = '00000000-0000-4000-8000-000000000041', item = '00000000-0000-4000-8000-000000000043';
  const href = `/areas/messages/diary?scope=dependent&student_id=${learner}`;
  const diary = { ...feature, feature_id: 'messages.diary.1234567890abcdef', href, navigation: 'managed',
    definition: { id: 'diary-relationship', revision: 1, variant: 'dependent', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }, ...feature.context] };
  const current = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [diary] } }).ui_features;
  assert.ok(current);
  const dated = `${href}&date=2026-11-29`, detail = `${dated}&filter=homework&diary_item=${item}`;
  assert.equal(workspaceUiOpenMatchesHref(diary.feature_id, dated, current), true);
  assert.equal(workspaceUiOpenMatchesHref(diary.feature_id, detail, current), false);
  assert.equal(workspaceUiFeatureForRoute(current, 'diary-relationship', detail)?.feature_id, diary.feature_id);
  for (const switched of [detail.replace(learner, item), detail.replace('dependent', 'self'), `${detail}&diary_item=${item}`, `${detail}&class_section_id=${item}`]) {
    assert.equal(workspaceUiFeatureForRoute(current, 'diary-relationship', switched), undefined);
  }
});

test('Attendance is observed on a manual queue and navigated only with its fixed projection selector', () => {
  const route = '/areas/attendance/registers';
  const href = `${route}?projection_only=1`;
  const attendance = { ...feature, feature_id: 'attendance.registers', href, navigation: 'managed',
    definition: { id: 'attendance-registers', revision: 1, variant: 'date-and-queue', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    context: [{ key: 'projection_only', kind: 'bound', required: true }, ...feature.context] };
  const current = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [attendance] } }).ui_features;
  assert.ok(current);
  assert.equal(workspaceUiOpenMatchesHref(attendance.feature_id, href, current), true);
  assert.equal(workspaceUiOpenMatchesHref(attendance.feature_id, `${href}&date=2026-11-29`, current), true);
  assert.equal(workspaceUiOpenMatchesHref(attendance.feature_id, `${route}?date=2026-11-29`, current), false);
  assert.equal(workspaceUiOpenMatchesHref(attendance.feature_id, `${href}&page=3`, current), false);
  assert.equal(workspaceUiAttendanceOwnerMatchesHref(`${route}?page=3&search=field+trip&date=2026-11-29`), true);
  assert.equal(workspaceUiAttendanceOwnerMatchesHref(`${href}&page=3`), true);
  for (const destination of [`${route}?projection_only=0`, `${href}&projection_only=1`, `${href}&search=%0D`, `${href}&register_id=unverified`]) {
    assert.equal(workspaceUiAttendanceOwnerMatchesHref(destination), false);
  }
  const unsafeLegacy = { ...attendance, feature_id: 'attendance.coordination', href: '/areas/attendance/coordination',
    navigation: 'manifest' as const, actions: ['open'] as const, controls: [], owning_read: null, context: [] };
  const legacy = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [{ ...unsafeLegacy, definition: undefined }] } }).ui_features;
  assert.ok(legacy);
  assert.equal(workspaceUiOpenMatchesHref(unsafeLegacy.feature_id, unsafeLegacy.href, legacy), false);
});

test('new managed owners preserve exact assessment and staff routes and do not dispatch ordinary staff pages', () => {
  const learner = '00000000-0000-4000-8000-000000000041';
  const assessmentId = '00000000-0000-4000-8000-000000000043';
  const publication = '00000000-0000-4000-8000-000000000044';
  const assessment = { ...feature, feature_id: 'assessments.manage', href: '/areas/assessments/manage', navigation: 'managed',
    definition: { id: 'assessment-staff-browse', revision: 1, variant: 'manage', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    context: [] };
  const results = { ...assessment, feature_id: 'assessments.results.1234567890abcdef',
    href: `/areas/assessments/results?scope=dependent&student_id=${learner}`,
    definition: { ...assessment.definition, id: 'assessment-family-browse', variant: 'dependent' },
    context: [{ key: 'scope', kind: 'bound', required: true }, { key: 'student_id', kind: 'bound', required: true }] };
  const staff = { ...assessment, feature_id: 'responsibilities.leave', href: '/areas/responsibilities/leave?projection_only=1&view=review',
    definition: { ...assessment.definition, id: 'staff-leave-review', variant: 'review-queue' },
    context: [{ key: 'projection_only', kind: 'bound', required: true }, { key: 'view', kind: 'bound', required: true }] };
  const ordinaryStaff = { ...staff, feature_id: 'more.responsibilities', href: '/areas/responsibilities/mine', navigation: 'manifest',
    definition: undefined, actions: ['open'], context: [], controls: [], owning_read: null };
  const current = normalizeWorkspaceManifest({ ...manifest, ui_features: { ...catalog, features: [assessment, results, staff, ordinaryStaff] } }).ui_features;
  assert.ok(current);
  const detail = `${assessment.href}?assessment=${assessmentId}&projection_only=1`;
  assert.equal(workspaceUiOpenMatchesHref(assessment.feature_id, detail, current), false);
  assert.equal(workspaceUiFeatureForRoute(current, 'assessment-staff-browse', detail)?.feature_id, assessment.feature_id);
  assert.equal(workspaceUiFeatureForRoute(current, 'assessment-staff-browse', detail.replace('&projection_only=1', '')), undefined);
  const result = `${results.href}&assessment_id=${assessmentId}&publication_id=${publication}`;
  assert.equal(workspaceUiFeatureForRoute(current, 'assessment-family-browse', result)?.feature_id, results.feature_id);
  assert.equal(workspaceUiFeatureForRoute(current, 'assessment-family-browse', result.replace(learner, publication)), undefined);
  assert.equal(workspaceUiFeatureForRoute(current, 'assessment-family-browse', result.replace(`&publication_id=${publication}`, '')), undefined);
  assert.equal(workspaceUiOpenMatchesHref(staff.feature_id, staff.href, current), true);
  assert.equal(workspaceUiOpenMatchesHref(staff.feature_id, staff.href.replace('projection_only=1&', ''), current), false);
  assert.equal(workspaceUiManifestDestination(current, ordinaryStaff.feature_id, ordinaryStaff.href), undefined);
});


test('declared owner selectors allow exact views without accepting arbitrary navigation arguments', () => {
  const learner = '00000000-0000-4000-8000-000000000041';
  const eventId = '00000000-0000-4000-8000-000000000042';
  const href = `/areas/events/calendar?scope=dependent&student_id=${learner}`;
  const event = { ...feature, feature_id:'events.calendar.1234567890abcdef', href, navigation:'managed',
    context:[{ key:'scope',kind:'bound',required:true },{ key:'student_id',kind:'bound',required:true }],
    definition:{ id:'event-browse',revision:1,variant:'dependent',coverage:'registered',observation:'workspace-ui.observation.v1' },
    owner_route:{ version:1,selectors:[
      { key:'status',format:'choice',choices:['published','cancelled'] },{ key:'cursor',format:'uuid' },
      { key:'event_id',format:'uuid' },{ key:'from',format:'instant' },
    ],exclusive:[['event_id','cursor']] },
  };
  const normalize = (candidate: unknown) => normalizeWorkspaceManifest({ ...manifest, ui_features:{ ...catalog,features:[candidate] } }).ui_features;
  const current = normalize(event);
  assert.ok(current);
  assert.equal(workspaceUiOpenMatchesHref(event.feature_id,href,current),true);
  assert.equal(workspaceUiOpenMatchesHref(event.feature_id,`${href}&status=published`,current),false);
  const detail = `${href}&event_id=${eventId}&status=published`;
  assert.equal(workspaceUiFeatureForRoute(current,'event-browse',detail)?.feature_id,event.feature_id);
  for (const invalid of [
    `${detail}&cursor=${eventId}`, `${detail}&attention_notification_id=${eventId}`, detail.replace('dependent','self'),
    detail.replace('published','draft'), detail.replace(learner,eventId), `${detail}&event_id=${eventId}`,
    `${detail}&from=2026-02-30T12%3A00%3A00.000Z`,
  ]) assert.equal(workspaceUiFeatureForRoute(current,'event-browse',invalid),undefined);
  assert.equal(normalize({ ...event, owner_route:{...event.owner_route,version:2} }),undefined);
  assert.equal(normalize({ ...event, owner_route:{...event.owner_route,selectors:[{key:'student_id',format:'uuid'}]} }),undefined);
});
