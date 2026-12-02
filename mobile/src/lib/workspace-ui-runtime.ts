import { workspaceAssignmentResponse, workspaceReportReviewNote, workspaceReviewText, type WorkspaceUiCommand, type WorkspaceUiResult } from '../../../packages/contracts/src/workspace-ui-protocol';
import { workspaceUiAttendanceOwnerMatchesHref, workspaceUiManifestDestination, workspaceUiOpenMatchesHref } from '../../../packages/contracts/src/workspace-ui-navigation';
import type { WorkspaceUiCatalog, WorkspaceUiFeature } from '../../../packages/contracts/src/workspace-ui';
import { sameUiCapabilityOwner, type UiCapabilityOutcome, type UiCapabilitySnapshot, type UiCapabilitySource, type UiCapabilityContext, type UiDefinitionRef,
  type WorkspaceUiEffectAdmission, type WorkspaceUiEffectClaim, type WorkspaceUiReviewAdmission } from '../../../packages/contracts/src/workspace-ui-v2';

type Observation = NonNullable<WorkspaceUiResult['observation']>;
type Control = Observation['controls'][number];
type Projection = Omit<Observation, 'revision'>;
type Value = string | boolean | undefined;
type WorkspaceReviewSupport = boolean | UiCapabilityContext['reviewRequests'];
function reviewControlAvailable(feature: string, control: string, version?: WorkspaceReviewSupport) {
  if (feature === 'reports.remarks' && (control === 'release-review-note' || control === 'review-report-release')) {
    return version === '3' || version === '4' || version === '5';
  }
  if (feature.startsWith('messages.assignments.') && ['assignment-response','save-assignment-draft','review-submit-assignment'].includes(control)) {
    return version === '5';
  }
  return feature !== 'facilities.repairs' || control !== 'review-repair-report' || version === '4' || version === '5';
}
type Action = { signal: AbortSignal; callId: string; observationRevision: string; assertCurrent(): void; navigate(href: string): boolean };

type EffectDispatch = {
  admission: WorkspaceUiEffectAdmission;
  claim: WorkspaceUiEffectClaim;
  send(path: string, request: RequestInit): Promise<unknown>;
};
export type WorkspaceUiEffectAction = EffectDispatch & Pick<Action, 'signal' | 'assertCurrent'> & { recordOwningReceipt(): void };
type ReviewDispatch = {
  review: WorkspaceUiReviewAdmission;
  claim: WorkspaceUiEffectClaim;
  send(path: string, request: RequestInit): Promise<unknown>;
  dismiss(): Promise<void>;
};
export type WorkspaceUiReviewAction = ReviewDispatch & Pick<Action, 'signal' | 'assertCurrent'>;
type PresentWorkspaceUiReview = () => Promise<(() => void) | undefined>;

export type WorkspaceUiControl = Control & {
  sourceKey?: string;
  acceptsDestination?: (href: string, value: Value) => boolean;
  run?: (value: Value, action: Action) => boolean;
  runEffect?: (value: Value, action: WorkspaceUiEffectAction) => Promise<boolean>;
  stageReview?: (action: WorkspaceUiReviewAction) => PresentWorkspaceUiReview | undefined;
  verify?: (next: Projection, value: Value) => boolean;
};
export type WorkspaceUiSurface = {
  feature: string;
  href: string;
  title: string;
  state: 'ready' | 'loading' | 'blocked';
  controls: readonly WorkspaceUiControl[];
  summary?: string;
};
type Screen = { eligible: boolean; scope: string; href: string; key: string | undefined; generation?: string | number };
type Navigator = (href: string, signal: AbortSignal, commit: () => void) => void;
type OpenAdmission = (feature: string, href: string) => boolean;
type SurfaceReader = () => WorkspaceUiSurface | undefined;
type SurfaceMatch = { owner: WorkspaceUiSurface; read: SurfaceReader };
type Snapshot = { observation: Observation; signature: string; owner: SurfaceReader; capability?: UiCapabilitySnapshot };
type MountedIdentity = { key: string; href: string; instance: string };
type SurfaceRegistration = { epoch: number; mounted?: MountedIdentity };
type ExecutionTrace = {
  scope: string; studentId?: string; phase: UiCapabilityOutcome['execution'];
  effect?: EffectDispatch;
  reviewRequests?: WorkspaceReviewSupport;
  review?: ReviewDispatch;
  presentReview?: PresentWorkspaceUiReview;
  observation?: { snapshot: UiCapabilitySnapshot; workspace: Observation };
};
type WorkspaceUiStepEvidence = { outcome: UiCapabilityOutcome; workspace?: Observation; presentReview?: PresentWorkspaceUiReview };
export type PreparedWorkspaceUiStep = { source: UiCapabilitySource; effect?: 'monitored_effect' | 'review_request'; execute(effect?: EffectDispatch, review?: ReviewDispatch): Promise<WorkspaceUiStepEvidence> };
const shellDefinition: UiDefinitionRef = { id: 'workspace-shell', revision: 1, variant: 'focused-route' };
type NavigationTicket = {
  href: string;
  commandId: string;
  expiresAt: number;
  controller: AbortController;
  committed: boolean;
  destinationKey?: string;
};
export type WorkspaceUiLease = { readonly signal: AbortSignal };
type Lease = WorkspaceUiLease & {
  controller: AbortController;
  screen: Screen;
  navigation?: NavigationTicket;
  snapshot?: Snapshot;
  replies: Map<string, { command: string; result: Promise<WorkspaceUiResult> }>;
  running: boolean;
};

function choicesValid(control: Control, value: Value) {
  switch (control.kind) {
    case 'button': case 'row': return value === undefined;
    case 'checkbox': return typeof value === 'boolean';
    case 'select': return typeof value === 'string' && !!control.choices?.some(choice => choice.value === value);
    case 'date': return typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
      && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
    case 'text': return typeof value === 'string' && value.length <= 180;
    default: return false;
  }
}

// Match the normal owning query window, while waking immediately on a
// registration, readiness change, or revocation.
const WORKSPACE_OWNER_DEADLINE_MS = 30_000;

function workspaceHref(href: string) {
  return /^\/(?:areas|more)\/[a-z0-9/-]+(?:\?[^#]+)?$/i.test(href) &&
    !href.includes('//') && !/[\\\u0000-\u0020\u007f]/.test(href);
}

export function createWorkspaceUiController({
  current, sameHref, revision, onLeaseLost, wait,
}: {
  current(): Screen;
  sameHref(a: string, b: string): boolean;
  revision(): string;
  onLeaseLost?(): void;
  wait?(milliseconds: number, signal: AbortSignal): Promise<void>;
}) {
  const surfaces = new Map<SurfaceReader, SurfaceRegistration>();
  let focusedShell: SurfaceRegistration | undefined;
  let registrationEpoch = 0;
  const changeListeners = new Set<() => void>();
  const refreshSurface = () => { for (const listener of changeListeners) listener(); };
  function waitForChange(milliseconds: number, signal: AbortSignal) {
    if (wait) return wait(milliseconds, signal);
    return new Promise<void>(resolve => {
      const settled = () => {
        clearTimeout(timer);
        changeListeners.delete(settled);
        signal.removeEventListener('abort', settled);
        resolve();
      };
      const timer = setTimeout(settled, milliseconds);
      changeListeners.add(settled);
      signal.addEventListener('abort', settled, { once: true });
      if (signal.aborted) settled();
    });
  }
  let navigator: Navigator | undefined;
  let admitsOpen: OpenAdmission | undefined;
  let readCatalog: (() => WorkspaceUiCatalog | undefined) | undefined;
  let active: Lease | undefined;
  const takeOver = () => { active?.navigation?.controller.abort(); active?.controller.abort(); active = undefined; };
  const currentLease = (lease: WorkspaceUiLease): lease is Lease => {
    const screen = current();
    if (active !== lease || lease.signal.aborted || !screen.eligible || active.screen.scope !== screen.scope
      || active.screen.generation !== screen.generation) return false;
    const ticket = active.navigation;
    if (ticket?.committed && screen.key && sameHref(screen.href, ticket.href)) {
      ticket.destinationKey ??= screen.key;
      return ticket.destinationKey === screen.key;
    }
    return !ticket?.destinationKey && screen.key === active.screen.key && sameHref(screen.href, active.screen.href);
  };
  const sync = () => {
    if (active && !currentLease(active)) { takeOver(); onLeaseLost?.(); }
    refreshSurface();
  };
  const available = () => !!navigator && !!current().key && current().eligible;
  const capture = (): WorkspaceUiLease | undefined => {
    if (!available()) return;
    takeOver();
    const controller = new AbortController();
    active = { controller, signal: controller.signal, screen: current(), replies: new Map(), running: false };
    return active;
  };
  function surface(feature: string) {
    const screen = current();
    const matches = [...surfaces.keys()].flatMap(read => {
      const owner = read();
      return owner?.feature === feature && sameHref(owner.href, screen.href) ? [{ owner, read }] : [];
    });
    return { match: matches.length === 1 ? matches[0] : undefined, ambiguous: matches.length > 1 };
  }
  function authorizedSurface(match: SurfaceMatch, studentId?: string) {
    const catalog = readCatalog?.();
    const feature = catalog?.features.find(entry => entry.feature_id === match.owner.feature);
    if (!feature || !admitsOpen?.(feature.feature_id, feature.href)) return;
    if (feature.navigation === 'manifest') return workspaceUiManifestDestination(catalog, feature.feature_id, match.owner.href);
    if (feature.navigation !== 'managed' || feature.definition?.coverage !== 'registered' || !feature.actions.includes('inspect')) return;
    if (feature.feature_id === 'attendance.registers' && !workspaceUiAttendanceOwnerMatchesHref(match.owner.href)) return;
    const [path, query] = match.owner.href.split('?'), [canonicalPath, canonicalQuery] = feature.href.split('?');
    const params = new URLSearchParams(query), fixed = new URLSearchParams(canonicalQuery);
    if (path !== canonicalPath || [...fixed].some(([name, value]) =>
      !(feature.feature_id === 'attendance.registers' && name === 'projection_only' && !params.has(name)) &&
      (params.getAll(name).length !== 1 || params.get(name) !== value))) return;
    const selectedStudent = params.get('student_id');
    const boundStudent = fixed.get('student_id');
    if (selectedStudent !== boundStudent || selectedStudent !== null &&
        (feature.definition.variant === 'dependent' || studentId) && selectedStudent !== studentId) return;
    return feature;
  }
  function identity(registration: SurfaceRegistration, scope: string, definition: UiDefinitionRef) {
    const screen = current();
    if (!screen.key) return;
    const { mounted } = registration;
    const bound = mounted?.key === screen.key && sameHref(mounted.href, screen.href)
      ? mounted : (registration.mounted = { key: screen.key, href: screen.href, instance: revision() });
    return { definition: { id: definition.id, revision: definition.revision, variant: definition.variant },
      instance: bound.instance, scope, registrationEpoch: registration.epoch };
  }
  function shellIdentity(scope: string) {
    focusedShell ??= { epoch: ++registrationEpoch };
    return identity(focusedShell, scope, shellDefinition);
  }
  const declaredControl = (feature: WorkspaceUiFeature, control: Pick<Control, 'id'> & Partial<Pick<Control, 'kind'>>) => feature.controls.find(declared => {
    if (control.kind && declared.kind !== control.kind) return false;
    if (!declared.numbered_max) return declared.control_id === control.id;
    const prefix = `${declared.control_id}-`, position = control.id.slice(prefix.length);
    return control.id.startsWith(prefix) && /^[1-9]\d?$/u.test(position) && Number(position) <= declared.numbered_max;
  });
  const monitoredControl = (control: ReturnType<typeof declaredControl>) =>
    control?.definition?.effect === 'monitored_effect' && !!control.definition.capability;
  const reviewedControl = (control: ReturnType<typeof declaredControl>) =>
    control?.definition?.effect === 'review_request' && !!control.definition.capability;
  function mountSnapshot(match: SurfaceMatch, scope: string, studentId?: string, observation?: Observation, command?: WorkspaceUiCommand): UiCapabilitySnapshot | undefined {
    const feature = authorizedSurface(match, studentId), registration = surfaces.get(match.read);
    if (!feature || !registration) return;
    const owner = feature.navigation === 'manifest' ? shellIdentity(scope) : feature.definition && identity(registration, scope, feature.definition);
    if (!owner) return;
    const { state, controls } = match.owner;
    const dates = (state === 'ready' ? controls : observation?.controls ?? []).filter(control => control.id === 'date' && control.kind === 'date' &&
      declaredControl(feature, control)?.definition?.exposure === 'selected_value');
    const date = dates.length === 1 ? dates[0]?.value : undefined;
    const requested = command?.kind === 'act' && command.value !== undefined ? controls.find(control => control.id === command.controlId) : undefined;
    const values: UiCapabilitySnapshot['values'] = {};
    if (typeof date === 'string' && choicesValid(dates[0]!, date)) values.date = { kind: 'calendar_day', date };
    if (requested && command?.kind === 'act' && declaredControl(feature, requested)?.definition?.exposure === 'local_only') {
      values[requested.id] = { kind: 'matches_requested_value', matches: requested.value === command.value };
    }
    return { id: revision(), revision: observation?.revision ?? revision(), observedAt: new Date().toISOString(), readiness: state, owner, values };
  }
  function activeCapability(scope: string, studentId?: string): UiCapabilitySnapshot | undefined {
    const screen = current();
    if (!screen.eligible || !screen.key) return;
    const matches = [...surfaces.keys()].flatMap(read => {
      const owner = read();
      if (!owner || !sameHref(owner.href, screen.href)) return [];
      const match = { owner, read };
      return authorizedSurface(match, studentId)?.navigation === 'managed' ? [match] : [];
    });
    return matches.length === 1 ? mountSnapshot(matches[0]!, scope, studentId) : undefined;
  }
  function project(surface: WorkspaceUiSurface, feature?: WorkspaceUiFeature, reviewRequests?: WorkspaceReviewSupport) {
    const ids = new Set<string>();
    const controls: Control[] = [];
    for (const { run, runEffect, stageReview, verify, sourceKey, acceptsDestination, ...control } of surface.controls.slice(0, 32)) {
      if (!reviewControlAvailable(surface.feature,control.id,reviewRequests)) continue;
      const declared = feature && declaredControl(feature, control);
      const effect = monitoredControl(declared);
      const review = reviewRequests && reviewedControl(declared);
      if (runEffect && !effect && !run) continue;
      if (stageReview && !review) continue;
      if (ids.has(control.id)) return;
      ids.add(control.id);
      const { value, ...projectable } = control;
      controls.push({ ...projectable, enabled: control.enabled && (!!run || !!(runEffect && effect) || !!(stageReview && review)), ...(control.kind !== 'text' && value !== undefined ? { value } : {}) });
    }
    return { feature: surface.feature, href: surface.href, title: surface.title, controls, ...(surface.summary ? { summary: surface.summary } : {}) };
  }
  const signatureOf = (projected: Projection, owner: WorkspaceUiSurface) => {
    const projectedIds = new Set(projected.controls.map(control => control.id));
    return JSON.stringify([projected, owner.controls.slice(0, 32).filter(control => projectedIds.has(control.id))
      .map(control => [control.sourceKey ?? null, control.kind === 'text' ? control.value : null])]);
  };
  function recordCapabilityObservation(trace: ExecutionTrace, match: SurfaceMatch, command: WorkspaceUiCommand, observation: Observation) {
    const feature = authorizedSurface(match, trace.studentId);
    const snapshot = mountSnapshot(match, trace.scope, trace.studentId, observation, command);
    if (!feature || !snapshot) return;
    const controls = observation.controls.flatMap(control => {
      const declared = declaredControl(feature, control);
      if (!declared || !declared.definition) return [];
      if (declared.definition.exposure === 'local_only') {
        return [{ id: control.id, kind: control.kind, label: declared.label, enabled: control.enabled }];
      }
      return [control];
    });
    const [path, query] = observation.href.split('?'), params = new URLSearchParams(query);
    const privateFilter = params.has('search');
    params.delete('search');
    const href = privateFilter ? `${path}${params.size ? `?${params.toString()}` : ''}` : observation.href;
    const workspace: Observation = { feature: observation.feature, href, title: observation.title, revision: observation.revision,
      controls: privateFilter ? controls.map(({ id, kind, label, enabled, value, choices }) => ({ id, kind, label, enabled,
        ...(kind === 'date' && value !== undefined ? { value } : {}), ...(choices ? { choices } : {}) })) : controls,
      ...(!privateFilter && observation.summary ? { summary: observation.summary } : {}) };
    trace.phase = 'finished';
    trace.observation = { snapshot, workspace };
    return snapshot;
  }
  const blocked = (id: string, error: string): WorkspaceUiResult => ({ id, status: 'blocked', error });
  const stopped = (id: string): WorkspaceUiResult => ({ id, status: 'stopped' });
  async function perform(command: WorkspaceUiCommand, lease: Lease, trace?: ExecutionTrace): Promise<WorkspaceUiResult> {
    const id = command.id;
    const navigate = (href: string) => {
      if (!workspaceHref(href) || !navigator || !currentLease(lease) || lease.navigation) return false;
      if (sameHref(current().href, href)) return true;
      const ticket: NavigationTicket = { href, commandId: id, expiresAt: Date.now() + WORKSPACE_OWNER_DEADLINE_MS, controller: new AbortController(), committed: false };
      lease.navigation = ticket;
      if (trace) trace.phase = 'started';
      navigator(href, ticket.controller.signal, () => {
        if (lease.navigation === ticket && ticket.commandId === id && Date.now() < ticket.expiresAt && currentLease(lease) && !ticket.controller.signal.aborted) {
          ticket.committed = true;
          refreshSurface();
        }
      });
      return true;
    };
    const observe = async (accept: (projected: Projection, signature: string, owner: WorkspaceUiSurface) => boolean = () => true): Promise<WorkspaceUiResult> => {
      const deadline = Date.now() + WORKSPACE_OWNER_DEADLINE_MS;
      for (let attempt = 0; (!wait || attempt < WORKSPACE_OWNER_DEADLINE_MS / 100) && currentLease(lease); attempt++) {
        const ticket = lease.navigation;
        if (!ticket || ticket.committed && ticket.destinationKey && sameHref(current().href, ticket.href)) {
          const { match, ambiguous } = surface(command.feature);
          if (ambiguous) return blocked(id, 'More than one mounted screen owns this control.');
          const owner = match?.owner;
          if (owner?.state === 'blocked') {
            const selected = ticket ? new URLSearchParams(ticket.href.split('?')[1]).get('date') : null;
            const date = owner.controls.find(control => control.kind === 'date' && control.id === 'date');
            if (selected && date?.value === selected && choicesValid(date, selected)) {
              const observation: Observation = { feature: owner.feature, href: owner.href, title: owner.title, revision: revision(),
                controls: [{ id: 'date', label: 'Selected date', kind: 'date', enabled: false, value: selected }] };
              if (trace && match) recordCapabilityObservation(trace, match, command, observation);
              return { ...blocked(id, `The route opened for ${selected}, but current data could not be verified.`),
                observation };
            }
            return blocked(id, 'This screen is unavailable with current access or data.');
          }
          const projected = owner?.state === 'ready' && match ? project(owner, trace && authorizedSurface(match, trace.studentId), trace?.reviewRequests) : undefined;
          if (projected && owner && match) {
            const signature = signatureOf(projected, owner);
            if (accept(projected, signature, owner)) {
              const observation = { ...projected, revision: revision() };
              const capability = trace ? recordCapabilityObservation(trace, match, command, observation) : undefined;
              if (trace && !capability) return blocked(id, 'The current screen authority could not be verified.');
              lease.snapshot = { signature, observation, owner: match.read, capability };
              lease.screen = current();
              return { id, status: 'applied', observation };
            }
          }
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await waitForChange(wait ? Math.min(100, remaining) : remaining, lease.signal);
      }
      return currentLease(lease) ? blocked(id, 'The screen or control change could not be confirmed.') : stopped(id);
    };

    if (command.kind === 'open') {
      lease.snapshot = undefined;
      if (!(admitsOpen ?? workspaceUiOpenMatchesHref)(command.feature, command.href) || !navigate(command.href)) {
        return blocked(id, 'This workspace destination could not be opened.');
      }
      return observe();
    }
    if (command.kind === 'inspect') return observe();

    const observed = lease.snapshot, { match, ambiguous } = surface(command.feature), owner = match?.owner;
    if (ambiguous) return blocked(id, 'More than one mounted screen owns this control.');
    const authorized = trace && match ? authorizedSurface(match, trace.studentId) : undefined;
    const projected = owner?.state === 'ready' ? project(owner, authorized, trace?.reviewRequests) : undefined;
    if (!observed || observed.observation.feature !== command.feature || observed.observation.revision !== command.observationRevision ||
        !projected || !owner || observed.owner !== match?.read || observed.signature !== signatureOf(projected, owner)) {
      lease.snapshot = undefined;
      return { id, status: 'stale', error: 'The visible controls changed. Inspect the screen again.' };
    }
    const control = owner?.controls.find(candidate => candidate.id === command.controlId);
    let valid = control && choicesValid(control,command.value);
    if (control && command.feature === 'reports.remarks' && control.id === 'release-review-note' &&
        (trace?.reviewRequests === '3' || trace?.reviewRequests === '4' || trace?.reviewRequests === '5')) valid = workspaceReportReviewNote(command.value);
    if (control && (trace?.reviewRequests === '4' || trace?.reviewRequests === '5') && command.feature === 'facilities.repairs' &&
        (control.id === 'repair-location' || control.id === 'repair-problem')) {
      valid = workspaceReviewText(command.value,control.id === 'repair-location' ? 300 : 2000);
    }
    if (control?.id === 'assignment-response' && trace?.reviewRequests === '5' && command.feature.startsWith('messages.assignments.')) {
      valid = workspaceAssignmentResponse(command.value);
    }
    if (!control?.enabled || !valid) return blocked(id, 'This control is unavailable or does not accept that value.');
    const declared = authorized && declaredControl(authorized, control);
    const monitored = monitoredControl(declared);
    const reviewed = reviewedControl(declared);
    if (trace && (!authorized?.actions.includes('act') || !declared?.action || !declared.definition ||
        !['navigation', 'local_edit', 'monitored_effect', 'review_request'].includes(declared.definition.effect))) {
      return blocked(id, 'This control is unavailable in the current workspace capability.');
    }
    const assertSource = () => {
      if (!currentLease(lease) || lease.navigation?.committed || surface(command.feature).match?.read !== observed.owner) {
        throw new Error('The app control owner has changed.');
      }
    };
    const assertUnchanged = () => {
      assertSource();
      const latest = surface(command.feature).match;
      const latestFeature = latest && authorizedSurface(latest, trace?.studentId);
      const latestProjection = latest?.owner.state === 'ready' && latestFeature && project(latest.owner, latestFeature, trace?.reviewRequests);
      if (!latest || !latestProjection || signatureOf(latestProjection, latest.owner) !== observed.signature) {
        throw new Error('The visible control changed before dispatch.');
      }
    };
    if (reviewed && trace?.reviewRequests && trace.review && control.stageReview) {
      assertUnchanged();
      const review = trace.review;
      let dispatched = false;
      const present = control.stageReview({
        ...review, signal: lease.signal, assertCurrent: assertSource,
        send(path, request) {
          assertUnchanged();
          if (dispatched) throw new Error('This decision has already been submitted.');
          dispatched = true;
          return review.send(path, request);
        },
      });
      if (!present) return blocked(id, 'The current workspace state no longer matches the review.');
      lease.snapshot = undefined;
      let presentation: ReturnType<PresentWorkspaceUiReview> | undefined;
      trace.presentReview = () => presentation ??= (async () => { assertUnchanged(); return present(); })();
      return { id, status: 'blocked' };
    }
    if (reviewed || (declared?.definition?.effect === 'monitored_effect' ? !monitored || !trace?.effect || !control.runEffect || !control.verify : !control.run)) {
      return blocked(id, 'The current app action binding is unavailable.');
    }
    if (command.value !== undefined && control.value === command.value) return observe();
    lease.snapshot = undefined;
    const assertCurrent = () => {
      if (!lease.running) {
        throw new Error('The app control owner has changed.');
      }
      assertSource();
    };
    assertCurrent();
    const navigateFromOwner = (href: string) => {
      assertCurrent();
      const sameOwnerPath = href.split('?')[0] === owner.href.split('?')[0];
      const admitted = control.acceptsDestination ? control.acceptsDestination(href, command.value) : sameOwnerPath;
      return admitted && navigate(href);
    };
    let applied: boolean;
    if (monitored && trace?.effect && control.runEffect) {
      const effect = trace.effect;
      applied = await control.runEffect(command.value, {
        ...effect, signal: lease.signal, assertCurrent,
        recordOwningReceipt() {
          if (trace.phase !== 'started') throw new Error('A receipt requires an already-dispatched request.');
          trace.phase = 'finished';
        },
        send(path, request) {
          assertCurrent();
          assertUnchanged();
          if (trace.phase !== 'not_started') throw new Error('The app action has already been dispatched.');
          trace.phase = 'started';
          return effect.send(path, request);
        },
      });
      if (trace.phase !== 'finished') applied = false;
    } else {
      if (trace) trace.phase = 'started';
      applied = control.run!(command.value, { signal: lease.signal, callId: id, observationRevision: observed.observation.revision,
        assertCurrent, navigate: navigateFromOwner });
      if (trace && !lease.navigation) trace.phase = 'finished';
    }
    if (!applied) {
      return blocked(id, 'The screen could not apply that change.');
    }
    return observe((next, signature, mounted) => {
      if (control.verify) return control.verify(next, command.value);
      if (command.value !== undefined) return mounted.controls.some(item => item.id === control.id && item.value === command.value);
      return !!lease.navigation?.committed || signature !== observed.signature;
    });
  }
  function execute(command: WorkspaceUiCommand, handle: WorkspaceUiLease, trace?: ExecutionTrace): Promise<WorkspaceUiResult> {
    if (!currentLease(handle)) return Promise.resolve(stopped(command.id));
    const lease = handle, encoded = JSON.stringify(command);
    const previous = lease.replies.get(command.id);
    if (previous) return previous.command === encoded ? previous.result : Promise.resolve(blocked(command.id, 'This command does not match its original request.'));
    if (lease.running || lease.replies.size >= 24) return Promise.resolve(blocked(command.id, 'This workspace task cannot accept another step.'));
    lease.running = true;
    const result = perform(command, lease, trace).catch(() =>
      currentLease(lease) ? blocked(command.id, 'The screen could not apply that change.') : stopped(command.id))
      .then(outcome => {
        lease.running = false;
        const ticket = lease.navigation;
        if (currentLease(lease) && ticket?.committed && ticket.destinationKey && sameHref(current().href, ticket.href)) lease.screen = current();
        // A route prompt can still be open after a timeout or cancelled action.
        if (outcome.status !== 'applied') ticket?.controller.abort();
        lease.navigation = undefined;
        return outcome;
      });
    lease.replies.set(command.id, { command: encoded, result });
    return result;
  }
  function prepareCapabilityStep(command: WorkspaceUiCommand, lease: WorkspaceUiLease, scope: string, studentId?: string, reviewRequests: WorkspaceReviewSupport = false): PreparedWorkspaceUiStep | undefined {
    if (!currentLease(lease) || lease.running || lease.replies.has(command.id)) return;
    const { match } = surface(command.feature);
    if (command.kind === 'open' && !admitsOpen?.(command.feature, command.href)) return;
    const currentOwner = () => {
      if (command.kind === 'open') return activeCapability(scope, studentId)?.owner ?? shellIdentity(scope);
      const subject = surface(command.feature).match;
      return subject && mountSnapshot(subject, scope, studentId)?.owner;
    };
    const basis = command.kind === 'act' ? lease.snapshot?.capability
      : command.kind === 'inspect' ? match && mountSnapshot(match, scope, studentId)
      : activeCapability(scope, studentId);
    const owner = basis?.owner ?? (command.kind === 'open' ? shellIdentity(scope) : undefined);
    if (!owner || command.kind === 'act' && basis?.revision !== command.observationRevision) return;
    const source = { owner, observationId: basis?.id ?? revision(), revision: basis?.revision ?? revision(),
      observedAt: basis?.observedAt ?? new Date().toISOString() };
    const feature = match && authorizedSurface(match, studentId);
    const declared = command.kind === 'act' && feature ? declaredControl(feature, { id: command.controlId }) : undefined;
    const reviewed = reviewedControl(declared);
    if (reviewed && !reviewRequests || command.kind === 'act' && !reviewControlAvailable(command.feature,command.controlId,reviewRequests)) return;
    const effect = reviewed ? 'review_request' : monitoredControl(declared) ? 'monitored_effect' : undefined;
    let result: Promise<WorkspaceUiStepEvidence> | undefined;
    return { source, ...(effect ? { effect } : {}), execute: (dispatch, review) => result ??= (async () => {
      if (!currentLease(lease)) return { outcome: { status: 'stopped', execution: 'not_started', verification: 'inconclusive' } };
      const mounted = currentOwner();
      if (!mounted || !sameUiCapabilityOwner(mounted, source.owner)) {
        return { outcome: { status: 'blocked_before_dispatch', execution: 'not_started', verification: 'inconclusive' } };
      }
      const trace: ExecutionTrace = { scope, studentId, phase: 'not_started', reviewRequests,
        ...(effect === 'monitored_effect' && dispatch ? { effect: dispatch } : {}),
        ...(effect === 'review_request' && review ? { review } : {}) };
      const outcome = await execute(command, lease, trace);
      if (trace.presentReview && currentLease(lease)) return {
        outcome: { status: 'awaiting_input', execution: 'not_started', verification: 'inconclusive' }, presentReview: trace.presentReview,
      };
      const evidence = trace.observation;
      if (outcome.status === 'applied' && evidence && !Object.values(evidence.snapshot.values).some(value =>
        value.kind === 'matches_requested_value' && !value.matches)) {
        return { outcome: { status: 'verified', execution: 'finished', verification: 'passed', after: evidence.snapshot }, workspace: evidence.workspace };
      }
      if (outcome.status === 'blocked' && evidence) return { outcome: { status: 'partial', execution: 'finished', verification: 'inconclusive', after: evidence.snapshot }, workspace: evidence.workspace };
      if (outcome.status === 'stopped') return { outcome: { status: 'stopped', execution: trace.phase, verification: 'inconclusive' } };
      if (trace.phase === 'not_started') return { outcome: { status: 'blocked_before_dispatch', execution: trace.phase, verification: 'inconclusive' } };
      return { outcome: { status: 'uncertain', execution: trace.phase, verification: 'inconclusive' } };
    })() };
  }
  return {
    available, capture, execute, prepareCapabilityStep, isCurrent: currentLease, sync, takeOver, refreshSurface, activeCapability,
    ready: (feature: string) => surface(feature).match?.owner.state === 'ready',
    registerNavigator(next: Navigator, admit?: OpenAdmission, catalogue?: () => WorkspaceUiCatalog | undefined) {
      navigator = next;
      admitsOpen = admit;
      readCatalog = catalogue;
      return () => {
        if (navigator === next) { navigator = undefined; admitsOpen = undefined; readCatalog = undefined; takeOver(); }
      };
    },
    registerSurface(read: () => WorkspaceUiSurface | undefined) {
      surfaces.set(read, { epoch: ++registrationEpoch });
      refreshSurface();
      return () => { surfaces.delete(read); refreshSurface(); };
    },
  };
}
