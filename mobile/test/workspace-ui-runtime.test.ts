import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { parseWorkspaceUiResult, type WorkspaceUiCommand } from '../../packages/contracts/src/workspace-ui-protocol';
import type { WorkspaceUiCatalog } from '../../packages/contracts/src/workspace-ui';
import { workspaceUiAttendanceProjectionHref, workspaceUiOpenMatchesHref } from '../../packages/contracts/src/workspace-ui-navigation';
import { workspaceUiInput, workspaceUiPress, workspaceUiSummary } from '../src/lib/workspace-ui-controls';
import { sameWorkspaceCapabilityState } from '../src/lib/workspace-ui-negotiation';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../src/lib/workspace-ui-runtime';

test('selector evidence omits display counts and internal metadata from rendered choices', () => {
  const choices = [{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs attention', count: 1, privateState: 'internal' }];
  const control = workspaceUiInput({ id: 'diary-filter', label: 'Diary filter', kind: 'select',
    value: 'all', choices, onChange: () => true });
  assert.deepEqual(control.choices, [{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs attention' }]);
  assert.ok(parseWorkspaceUiResult({ id: randomUUID(), status: 'applied', observation: {
    feature: 'messages.diary.self', href: '/areas/messages/diary', title: 'Diary', revision: randomUUID(), controls: [{
      id: control.id, label: control.label, kind: control.kind, enabled: true, value: control.value, choices: control.choices,
    }],
  } }));
});

const attendance = '/areas/attendance/registers';
const timetable = '/areas/timetable/schedule';
const campuses = '/more/account/campuses';
const date = '2026-11-27';
const feature = 'timetable.schedule';
const timetableCatalogue: WorkspaceUiCatalog = { revision: 'fixture', features: [{ feature_id: feature, href: timetable,
  definition: { id: 'timetable-assigned', revision: 1, variant: 'schedule', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
  label: 'Timetable', description: 'View timetable', navigation: 'managed', actions: ['open', 'inspect', 'act'],
  context: [{ key: 'date', kind: 'date', required: false }], controls: [{ control_id: 'date', label: 'Date', kind: 'date', action: 'set',
    definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } }],
  owning_read: null, authorization: { source: 'workspace_surface', scope_kinds: [], capability_keys: ['timetable.view'] } }] };
function harness() {
  let current = { eligible: true, scope: 'live:actor:school', href: attendance, key: 'attendance' };
  let surface: WorkspaceUiSurface | undefined;
  let arrive: (() => void) | undefined;
  const runtime = createWorkspaceUiController({
    current: () => current,
    sameHref: (left, right) => left === right,
    revision: randomUUID,
    wait: async () => { await Promise.resolve(); const transition = arrive; arrive = undefined; transition?.(); },
  });
  runtime.registerSurface(() => surface);
  function show(href: string, next = surface) {
    current = { ...current, href, key: href };
    surface = next;
    runtime.sync();
  }
  return { runtime, show,
    queue(fn: () => void) { arrive = fn; },
    changeScope(scope: string) { current = { ...current, scope }; runtime.sync(); },
    setSurface(next: WorkspaceUiSurface) { surface = next; },
  };
}

test('opens Timetable from Attendance and observes the actual date and row detail after route readiness', async () => {
  const app = harness(), { runtime } = app;
  const destinations: string[] = [];
  runtime.registerNavigator((href, _signal, commit) => {
    commit();
    destinations.push(href);
    const next = new URL(href, 'https://thatcampus.invalid');
    const selectedDate = next.searchParams.get('date') || date;
    const detail = next.searchParams.has('occurrence_id');
    const owner: WorkspaceUiSurface = {
      href, feature, title: 'Timetable', state: 'ready', controls: [
        workspaceUiInput({ id: 'date', label: 'Timetable date', kind: 'date', value: selectedDate,
          onChange: (value, { navigate }) => navigate(`${timetable}?date=${value}`) }),
        detail ? workspaceUiSummary({ id: 'schedule-item-detail', label: 'Chemistry', kind: 'dialog', summary: '10:00' })
          : workspaceUiPress({ id: 'schedule-item-1', label: 'Chemistry', kind: 'row', sourceKey: 'first-period',
            onPress: ({ navigate }) => navigate(`${timetable}?date=${selectedDate}&occurrence_id=first-period`) }),
      ],
    };
    app.queue(() => app.show(href, owner));
  });
  const lease = runtime.capture()!;
  const open = await runtime.execute({ id: randomUUID(), kind: 'open', href: timetable, feature }, lease);
  assert.equal(parseWorkspaceUiResult(open)?.observation?.controls[0]?.value, date);
  assert.ok(runtime.isCurrent(lease));
  const changeDate: WorkspaceUiCommand = { id: randomUUID(), kind: 'act', feature,
    observationRevision: open.observation!.revision, controlId: 'date', value: '2026-11-28' };
  const changed = await runtime.execute(changeDate, lease);
  assert.equal(changed.observation?.controls[0]?.value, '2026-11-28');
  assert.deepEqual(await runtime.execute(changeDate, lease), changed, 'a duplicate command preserves the original result');
  const row = await runtime.execute({ id: randomUUID(), kind: 'act', feature,
    observationRevision: changed.observation!.revision, controlId: 'schedule-item-1' }, lease);
  assert.equal(row.observation?.controls[1]?.kind, 'dialog');
  assert.equal(row.observation?.controls[1]?.enabled, false);
  assert.equal(row.observation?.href, `${timetable}?date=2026-11-28&occurrence_id=first-period`);
  assert.equal(destinations.length, 3);
});

test('rejects a row action when its underlying item replaced an otherwise identical row', async () => {
  const app = harness(), { runtime } = app;
  let pressed = false;
  const row = (sourceKey: string): WorkspaceUiSurface => ({
    href: timetable, feature, title: 'Timetable', state: 'ready',
    controls: [{ id: 'schedule-item-1', kind: 'row', label: 'Chemistry', enabled: true, sourceKey,
      run: () => { pressed = true; return true; } }],
  });
  runtime.registerNavigator(() => {});
  app.show(timetable, row('first'));
  const lease = runtime.capture()!;
  const inspected = await runtime.execute({ id: randomUUID(), kind: 'inspect', feature }, lease);
  assert.equal(Object.hasOwn(inspected.observation!.controls[0]!, 'sourceKey'), false);
  app.setSurface(row('replacement'));
  const action = await runtime.execute({ id: randomUUID(), kind: 'act', feature,
    observationRevision: inspected.observation!.revision, controlId: 'schedule-item-1' }, lease);
  assert.equal(action.status, 'stale');
  assert.equal(pressed, false);
});

test('v2 context projects an allowlisted date only while one authorized owner is focused', () => {
  const app = harness(), { runtime } = app, href = `${timetable}?date=${date}`, scope = 'a'.repeat(64);
  let admitted = true;
  const active: WorkspaceUiSurface = { href, feature, title: 'Private workspace title', state: 'ready',
    summary: 'Private row', controls: [workspaceUiInput({ id: 'date', label: 'Date', kind: 'date', value: date, onChange: () => true }),
      workspaceUiInput({ id: 'local-draft', label: 'Name', kind: 'text', sourceKey: 'private-id', value: 'Local sensitive draft', onChange: () => true })] };
  runtime.registerNavigator(() => {}, () => admitted, () => timetableCatalogue);
  app.show(href, active);
  const initial = runtime.activeCapability(scope)!;
  assert.deepEqual(initial.values, { date: { kind: 'calendar_day', date } });
  assert.equal(JSON.stringify(initial).includes('Private'), false);
  assert.equal(JSON.stringify(initial).includes('sensitive'), false);
  assert.equal(JSON.stringify(initial).includes('private-id'), false);
  assert.ok(sameWorkspaceCapabilityState(initial, runtime.activeCapability(scope)));
  app.setSurface({ ...active, controls: [{ ...active.controls[0]!, value: '2026-11-28' }] });
  assert.equal(sameWorkspaceCapabilityState(initial, runtime.activeCapability(scope)), false);
  const remove = runtime.registerSurface(() => active);
  assert.equal(runtime.activeCapability(scope), undefined);
  remove();
  admitted = false;
  assert.equal(runtime.activeCapability(scope), undefined);
});

test('inspects a manually opened Attendance queue and keeps Assistant date remounts in projection', async () => {
  const app = harness(), { runtime } = app;
  const feature = 'attendance.registers', projected = workspaceUiAttendanceProjectionHref(attendance);
  const catalogue: WorkspaceUiCatalog = { revision: 'fixture', features: [{ feature_id: feature, href: projected,
    definition: { id: 'attendance-registers', revision: 1, variant: 'date-and-queue', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    label: 'Attendance', description: 'View registers', navigation: 'managed', actions: ['open', 'inspect', 'act'],
    context: [{ key: 'projection_only', kind: 'bound', required: true }, { key: 'date', kind: 'date', required: false }],
    controls: [{ control_id: 'date', label: 'Date', kind: 'date', action: 'set',
      definition: { effect: 'navigation', input: 'workspace-ui.calendar-day.v1', exposure: 'selected_value' } }],
    owning_read: null, authorization: { source: 'workspace_surface', scope_kinds: [], capability_keys: ['attendance.view'] } }] };
  const source = (href: string, selected: string): WorkspaceUiSurface => ({ href, feature, title: 'Attendance registers', state: 'ready',
    controls: [workspaceUiInput({ id: 'date', label: 'Date', kind: 'date', value: selected,
      onChange: (next, { navigate }) => navigate(workspaceUiAttendanceProjectionHref(`${attendance}?date=${next}`)) })] });
  const destinations: string[] = [];
  runtime.registerNavigator((href, _signal, commit) => {
    destinations.push(href);
    commit();
    app.queue(() => app.show(href, source(href, new URLSearchParams(href.split('?')[1]).get('date') ?? date)));
  }, (feature, href) => workspaceUiOpenMatchesHref(feature, href, catalogue), () => catalogue);
  app.show(attendance, source(attendance, date));
  assert.deepEqual(runtime.activeCapability('a'.repeat(64))?.values, { date: { kind: 'calendar_day', date } });
  const lease = runtime.capture()!;
  const unsafe = await runtime.execute({ kind: 'open', id: randomUUID(), feature, href: attendance }, lease);
  assert.equal(unsafe.status, 'blocked');
  assert.deepEqual(destinations, []);
  const inspection = await runtime.execute({ kind: 'inspect', id: randomUUID(), feature }, lease);
  assert.equal(inspection.observation?.href, attendance);
  const nextDate = '2026-11-28';
  const changed = await runtime.execute({ kind: 'act', id: randomUUID(), feature, controlId: 'date', value: nextDate,
    observationRevision: inspection.observation!.revision }, lease);
  assert.equal(changed.status, 'applied');
  assert.equal(changed.observation?.controls[0]?.value, nextDate);
  assert.deepEqual(destinations, [`${attendance}?date=${nextDate}&projection_only=1`]);
});

test('an unmounted destination reports blocked, retires its navigation, and can still return the result', async () => {
  const app = harness(), { runtime } = app;
  let offer: AbortSignal | undefined;
  runtime.registerNavigator((_href, signal) => { offer = signal; });
  const lease = runtime.capture()!;
  const result = await runtime.execute({ id: randomUUID(), kind: 'open', feature, href: timetable }, lease);
  assert.equal(result.status, 'blocked');
  assert.equal(offer?.aborted, true);
  assert.equal(runtime.isCurrent(lease), true);
});

test('the client refuses a route that does not belong to the requested feature', async () => {
  const app = harness(), { runtime } = app;
  let navigated = false;
  runtime.registerNavigator(() => { navigated = true; });
  const lease = runtime.capture()!;
  const result = await runtime.execute({ id: randomUUID(), kind: 'open', feature, href: campuses }, lease);
  assert.equal(result.status, 'blocked');
  assert.equal(navigated, false);
});

test('takeover fences a queued route and a manual edit remains in the actual local draft', async () => {
  const app = harness(), { runtime } = app, accountFeature = 'account.campuses';
  let navigated = false, name = '';
  runtime.registerNavigator((href, signal, commit) => {
    app.queue(() => { if (!signal.aborted) { commit(); navigated = true; app.show(href); } });
  });
  const firstLease = runtime.capture()!;
  const opening = runtime.execute({ id: randomUUID(), kind: 'open', feature: accountFeature, href: campuses }, firstLease);
  runtime.takeOver();
  assert.equal((await opening).status, 'stopped');
  assert.equal(navigated, false);
  const form = (): WorkspaceUiSurface => ({
    href: campuses, feature: accountFeature, title: 'Your campuses', state: 'ready',
    controls: [workspaceUiInput({ id: 'campus-name', kind: 'text', label: 'Campus name', value: name,
      onChange: value => { name = value; app.queue(() => app.setSurface(form())); return true; } })],
  });
  app.show(campuses, form());
  const lease = runtime.capture()!;
  const inspected = await runtime.execute({ id: randomUUID(), kind: 'inspect', feature: accountFeature }, lease);
  const result = await runtime.execute({ id: randomUUID(), kind: 'act', feature: accountFeature,
    observationRevision: inspected.observation!.revision, controlId: 'campus-name', value: 'Test campus' }, lease);
  assert.equal(result.status, 'applied');
  assert.equal(result.observation?.controls[0]?.value, undefined);
  assert.equal(name, 'Test campus');
  runtime.takeOver();
  name = 'Manually edited';
  app.setSurface(form());
  const stopped = await runtime.execute({ id: randomUUID(), kind: 'act', feature: accountFeature,
    observationRevision: result.observation!.revision, controlId: 'campus-name', value: 'Another name' }, lease);
  assert.equal(stopped.status, 'stopped');
  assert.equal(name, 'Manually edited');
  const changedCampus = runtime.capture()!;
  app.changeScope('live:actor:another-school');
  assert.equal(changedCampus.signal.aborted, true);
});


test('a manual arrival at the same path cannot substitute for the guard-committed navigation ticket', async () => {
  const app = harness(), { runtime } = app;
  let commit: (() => void) | undefined;
  runtime.registerNavigator((href, _signal, admit) => {
    commit = admit;
    app.queue(() => app.show(href, { href, feature, title: 'Timetable', state: 'ready', controls: [] }));
  });
  const lease = runtime.capture()!;
  const outcome = await runtime.execute({ id: randomUUID(), kind: 'open', feature, href: timetable }, lease);
  assert.equal(outcome.status, 'stopped');
  commit?.();
  assert.equal(runtime.isCurrent(lease), false);
});

test('a same-path remount does not inherit an observation issued to a retired owner', async () => {
  const app = harness(), { runtime } = app;
  let presses = 0;
  const owner: WorkspaceUiSurface = {
    href: timetable, feature, title: 'Timetable', state: 'ready',
    controls: [workspaceUiPress({ id: 'next-day', label: 'Next day', onPress: () => { presses++; return true; } })],
  };
  const remove = runtime.registerSurface(() => owner);
  runtime.registerNavigator(() => {});
  app.show(timetable);
  const lease = runtime.capture()!;
  const inspected = await runtime.execute({ id: randomUUID(), kind: 'inspect', feature }, lease);
  assert.equal(inspected.status, 'applied');
  remove();
  runtime.registerSurface(() => owner);
  const result = await runtime.execute({ id: randomUUID(), kind: 'act', feature,
    observationRevision: inspected.observation!.revision, controlId: 'next-day' }, lease);
  assert.equal(result.status, 'stale');
  assert.equal(presses, 0);
});

test('a verified arrival at the selected date reports a partial result when its owning read fails', async () => {
  const app = harness(), { runtime } = app;
  const href = `${timetable}?date=${date}`;
  runtime.registerNavigator((target, _signal, commit) => {
    app.queue(() => {
      commit();
      app.show(target, { href: target, feature, title: 'Timetable', state: 'blocked', controls: [
        workspaceUiInput({ id: 'date', kind: 'date', label: 'Select date', value: date, onChange: () => false }),
      ] });
    });
  });
  const result = await runtime.execute({ id: randomUUID(), kind: 'open', feature, href }, runtime.capture()!);
  assert.equal(result.status, 'blocked');
  assert.match(result.error ?? '', /route opened for.*, but current data could not be verified/);
  assert.deepEqual(result.observation?.controls, [{ id: 'date', label: 'Selected date', kind: 'date', enabled: false, value: date }]);
});

test('duplicate owners fail closed and a hidden draft change invalidates old input authority', async () => {
  const app = harness(), { runtime } = app, account='account.campuses';
  let name='', edits=0;
  const owner=(): WorkspaceUiSurface => ({
    feature:account, href:campuses, title:'Your campuses', state:'ready',
    controls:[workspaceUiInput({ id:'campus-name', label:'Campus name', kind:'text', value:name,
      onChange(next) { edits++; name=next; return true; } })],
  });
  app.show(campuses, owner());
  const duplicate=runtime.registerSurface(owner);
  runtime.registerNavigator(() => {});
  const lease=runtime.capture()!;
  const ambiguous=await runtime.execute({ id:randomUUID(), kind:'inspect', feature:account }, lease);
  assert.equal(ambiguous.status, 'blocked');
  assert.match(ambiguous.error ?? '', /More than one mounted screen/);
  duplicate();
  const observed=await runtime.execute({ id:randomUUID(), kind:'inspect', feature:account }, lease);
  assert.equal(observed.observation?.controls[0]?.value, undefined);
  name='Private unsent draft';
  app.setSurface(owner());
  assert.equal((await runtime.execute({ id:randomUUID(), kind:'act', feature:account, controlId:'campus-name',
    value:'Different name', observationRevision:observed.observation!.revision }, lease)).status, 'stale');
  assert.equal(edits, 0);
});

test('a registered v2 arrival carries a fresh route owner and the next action claims its exact after-observation', async () => {
  const app = harness(), { runtime } = app, scope = '2'.repeat(64);
  runtime.registerNavigator((href, _signal, commit) => {
    const selected = new URLSearchParams(href.split('?')[1]).get('date') ?? date;
    app.queue(() => { commit(); app.show(href, { href, feature, title: 'Timetable', state: 'ready', controls: [
      workspaceUiInput({ id: 'date', label: 'Date', kind: 'date', value: selected,
        onChange: (next, { navigate }) => navigate(`${timetable}?date=${next}`) }),
    ] }); });
  }, (name, href) => workspaceUiOpenMatchesHref(name, href, timetableCatalogue), () => timetableCatalogue);
  const lease = runtime.capture()!;
  const opening = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'open', feature, href: timetable }, lease, scope)!;
  assert.equal(opening.source.owner.definition.id, 'workspace-shell');
  const opened = await opening.execute();
  assert.equal(opened.outcome.status, 'verified');
  assert.ok('after' in opened.outcome && opened.outcome.after);
  const after = opened.outcome.after;
  assert.equal(after.owner.definition.id, 'timetable-assigned');
  assert.notEqual(opening.source.owner.instance, after.owner.instance);
  assert.equal(after.revision, opened.workspace?.revision);
  const changing = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'act', feature,
    observationRevision: after.revision, controlId: 'date', value: '2026-11-28' }, lease, scope)!;
  assert.deepEqual(changing.source, { owner: after.owner, observationId: after.id, revision: after.revision, observedAt: after.observedAt });
  const changed = await changing.execute();
  assert.equal(changed.outcome.status, 'verified');
  assert.ok('after' in changed.outcome && changed.outcome.after);
  assert.notEqual(changed.outcome.after.owner.instance, after.owner.instance);
  assert.deepEqual(changed.outcome.after.values, { date: { kind: 'calendar_day', date: '2026-11-28' } });
  assert.strictEqual(await changing.execute(), changed);
});

test('v2 distinctly reports a selected date whose data failed to load', async () => {
  const app = harness(), { runtime } = app, href = `${timetable}?date=${date}`;
  runtime.registerNavigator((target, _signal, commit) => {
    app.queue(() => { commit(); app.show(target, { href: target, feature, title: 'Timetable', state: 'blocked', controls: [
      workspaceUiInput({ id: 'date', kind: 'date', label: 'Date', value: date, onChange: () => false }),
    ] }); });
  }, (name, target) => workspaceUiOpenMatchesHref(name, target, timetableCatalogue), () => timetableCatalogue);
  const open = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'open', feature, href }, runtime.capture()!, '2'.repeat(64));
  const result = await open?.execute();
  assert.equal(result?.outcome.status, 'partial');
  assert.ok('after' in result!.outcome && result!.outcome.after);
  assert.equal(result!.outcome.after.readiness, 'blocked');
  assert.deepEqual(result?.workspace?.controls, [{ id: 'date', label: 'Selected date', kind: 'date', enabled: false, value: date }]);
});

test('v2 text proof keeps drafts local and rejects a manual edit made while admission is pending', async () => {
  const app = harness(), { runtime } = app, scope = '2'.repeat(64), account = 'account.campuses';
  const catalogue: WorkspaceUiCatalog = { revision: 'fixture', features: [{ feature_id: account, href: campuses,
    definition: { id: 'campus-workspaces', revision: 1, variant: 'workspace-and-unsent-campus', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    label: 'Your campuses', description: 'View campuses', navigation: 'managed', actions: ['open', 'inspect', 'act'], context: [],
    controls: [{ control_id: 'campus-name', label: 'Campus name', kind: 'text', action: 'set',
      definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } }],
    owning_read: null, authorization: { source: 'current_account', scope_kinds: [], capability_keys: [] } }] };
  let name = 'Private manual draft', edits = 0;
  const form = (): WorkspaceUiSurface => ({ feature: account, href: campuses, title: 'Your campuses', state: 'ready', controls: [
    workspaceUiInput({ id: 'campus-name', kind: 'text', label: 'Campus name', value: name, onChange: value => {
      edits++; name = value; app.queue(() => app.setSurface(form())); return true;
    } }),
  ] });
  runtime.registerNavigator(() => {}, (name, target) => workspaceUiOpenMatchesHref(name, target, catalogue), () => catalogue);
  app.show(campuses, form());
  const lease = runtime.capture()!;
  const observed = await runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature: account }, lease, scope)!.execute();
  assert.equal(observed.outcome.status, 'verified');
  assert.equal(observed.workspace?.controls[0]?.value, undefined);
  const prepared = runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'act', feature: account,
    observationRevision: observed.workspace!.revision, controlId: 'campus-name', value: 'Assistant data' }, lease, scope)!;
  name = 'User edit wins';
  app.setSurface(form());
  const blocked = await prepared.execute();
  assert.equal(blocked.outcome.status, 'blocked_before_dispatch');
  assert.equal(edits, 0);
  assert.equal(name, 'User edit wins');
  const again = await runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature: account }, lease, scope)!.execute();
  const applied = await runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'act', feature: account,
    observationRevision: again.workspace!.revision, controlId: 'campus-name', value: 'Assistant data' }, lease, scope)!.execute();
  assert.ok('after' in applied.outcome && applied.outcome.after);
  assert.deepEqual(applied.outcome.after.values, { 'campus-name': { kind: 'matches_requested_value', matches: true } });
  assert.equal(JSON.stringify(applied).includes('Assistant data'), false);
  assert.equal(edits, 1);
});

test('a v2 review requires negotiation and protects the admitted draft until human dispatch', async () => {
  const app = harness(), { runtime } = app, scope = '2'.repeat(64), account = 'account.campuses';
  const catalogue: WorkspaceUiCatalog = { revision: 'fixture', features: [{ feature_id: account, href: campuses,
    definition: { id: 'campus-workspaces', revision: 1, variant: 'workspace-and-unsent-campus', coverage: 'registered', observation: 'workspace-ui.observation.v1' },
    label: 'Your campuses', description: 'View campuses', navigation: 'managed', actions: ['open', 'inspect', 'act'], context: [],
    controls: [{ control_id: 'campus-name', label: 'Campus name', kind: 'text', action: 'set',
      definition: { effect: 'local_edit', input: 'workspace-ui.bounded-text.v1', exposure: 'local_only' } },
    { control_id: 'review-create-campus', label: 'Review campus creation', kind: 'button', action: 'press',
      definition: { effect: 'review_request', capability: 'create_campus_workspace', input: 'workspace-ui.no-input.v1', exposure: 'safe_summary' } }],
    owning_read: null, authorization: { source: 'current_account', scope_kinds: [], capability_keys: [] } }] };
  let name = 'North Campus', shown = 0, sent = 0;
  let confirm: (() => Promise<unknown>) | undefined;
  const form = (): WorkspaceUiSurface => ({ feature: account, href: campuses, title: 'Your campuses', state: 'ready', controls: [
    workspaceUiInput({ id: 'campus-name', label: 'Campus name', kind: 'text', value: name, enabled: false, onChange: () => false }),
    { id: 'review-create-campus', label: 'Review campus creation', kind: 'button', enabled: true,
      stageReview: action => async () => {
        shown++;
        confirm = () => action.send('/api/v1/onboarding/workspaces/', { method: 'POST' });
        return undefined;
      } },
  ] });
  runtime.registerNavigator(() => {}, (name, target) => workspaceUiOpenMatchesHref(name, target, catalogue), () => catalogue);
  app.show(campuses, form());
  const lease = runtime.capture()!;
  const inspect = (review = false) => runtime.prepareCapabilityStep({ id: randomUUID(), kind: 'inspect', feature: account }, lease, scope, undefined, review)!.execute();
  const reviewCommand = (observationRevision: string): WorkspaceUiCommand => ({ id: randomUUID(), kind: 'act', feature: account,
    observationRevision, controlId: 'review-create-campus' });
  const legacy = await inspect();
  assert.equal(legacy.workspace?.controls.some(control => control.id === 'review-create-campus'), false);
  assert.equal(runtime.prepareCapabilityStep(reviewCommand(legacy.workspace!.revision), lease, scope), undefined);
  const observed = await inspect(true);
  assert.equal(observed.workspace?.controls.some(control => control.id === 'review-create-campus' && control.enabled), true);
  const prepared = runtime.prepareCapabilityStep(reviewCommand(observed.workspace!.revision), lease, scope, undefined, true)!;
  assert.equal(prepared.effect, 'review_request');
  const staged = await prepared.execute(undefined, {
    review: { kind: 'campus_creation', actionId: randomUUID(), name, expiresAt: new Date(Date.now() + 60_000).toISOString() },
    claim: { thread_id: randomUUID(), run_id: randomUUID(), root_id: randomUUID(), call_id: randomUUID() },
    async send() { sent++; }, async dismiss() {},
  });
  assert.deepEqual(staged.outcome, { status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' });
  assert.equal(shown, 0);
  await staged.presentReview?.();
  await staged.presentReview?.();
  assert.ok(confirm);
  assert.equal(shown, 1);
  name = 'A different draft';
  app.setSurface(form());
  assert.throws(() => confirm?.(), /visible control changed/);
  assert.equal(sent, 0);
  runtime.takeOver();
  assert.throws(() => confirm?.(), /owner has changed/);
});

test('committed navigation waits for a slow authorized owner and measures readiness without sleeping', async context => {
  let now = 0;
  context.mock.method(Date, 'now', () => now);
  let current = { eligible: true, scope: 'live:actor:school', href: attendance, key: 'attendance' };
  let owner: WorkspaceUiSurface | undefined;
  const runtime = createWorkspaceUiController({
    current: () => current, sameHref: (a,b) => a === b, revision:randomUUID,
    wait: async () => {
      now += 8_000;
      if (owner) owner = { ...owner, state:'ready' };
    },
  });
  runtime.registerSurface(() => owner);
  runtime.registerNavigator((href,_signal,commit) => {
    commit();
    current = { ...current, href, key:'new timetable owner' };
    owner = { href, feature, title:'Timetable', state:'loading',
      controls:[workspaceUiSummary({ id:'schedule', label:'Schedule', kind:'table', summary:'Ready' })] };
  });
  const lease=runtime.capture()!;
  const result=await runtime.execute({id:randomUUID(),kind:'open',feature,href:timetable},lease);
  assert.equal(now,8_000);
  assert.equal(result.status,'applied');
  assert.equal(result.observation?.href,timetable);
});
