import { TARGET } from './release.mjs';

/** A deployment preflight for the independent roles of the same DT release.
 * This module inspects a provisioned topology, and never creates resources or
 * supplies permission to change the reviewed capacity. */
const roleSpecs = Object.freeze({
  api: { name: TARGET.service, pool: 4, broker: 0, minimum: 0, maxConcurrency: 16, minConcurrency: 16, resident: false, events: 'external' },
  stream: { name: 'thatcampus-dt-stream', pool: 2, broker: 1, minimum: 0, maxConcurrency: 64, minConcurrency: 28, resident: false, events: 'ok' },
  worker: { name: 'thatcampus-dt-worker', pool: 2, broker: 0, minimum: 1, maxConcurrency: 4, minConcurrency: 1, resident: false, events: 'publisher' },
  outbox: { name: 'thatcampus-dt-outbox', pool: 2, broker: 0, minimum: 0, maxConcurrency: 1, minConcurrency: 1, resident: false, events: 'publisher-request' },
});
const topic = `projects/${TARGET.project}/topics/thatcampus-dt-outbox-wake`;
const invoker = `dt-outbox-invoker@${TARGET.project}.iam.gserviceaccount.com`;
const runtime = `dt-runtime@${TARGET.project}.iam.gserviceaccount.com`;
const secretKey = (env, name) => env[name]?.valueFrom?.secretKeyRef;

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}
function expectedOrigin(service, name) {
  const value = service.status?.url;
  let url;
  try { url = new URL(value); } catch { throw new Error(`Missing HTTPS origin for ${name}.`); }
  requireCondition(url.origin === value && url.protocol === 'https:' && !url.username && !url.password
    && url.hostname.startsWith(`${name}-`) && url.hostname.endsWith('.run.app'), `Unexpected origin for ${name}.`);
  if (name === TARGET.service) {
    requireCondition(!/^thatcampus-dt-(stream|worker|outbox)-/.test(url.hostname), 'The API must not use an internal role origin.');
  }
  return value;
}

/** Include a full overlapping set of tagged candidate revisions. Cloud Run
 * revision tags can start additional instances outside the service-level cap;
 * old streaming requests can also survive a traffic switch. The supplied
 * budget is the maximum DT share after other database consumers and reserve. */
export function assessConnectionEnvelope(approvedDtConnections) {
  if (!Number.isSafeInteger(approvedDtConnections) || approvedDtConnections <= 0) throw new Error('An explicit reviewed DT connection budget is required.');
  const roles = Object.fromEntries(Object.entries(roleSpecs).map(([role, spec]) => [role, spec.pool + spec.broker]));
  const steady = Object.values(roles).reduce((sum, connections) => sum + connections, 0);
  const overlapping = 2 * steady;
  return { roles, steady, overlapping, approvedDtConnections, steadyFits: steady <= approvedDtConnections, overlappingFits: overlapping <= approvedDtConnections };
}

export function inspectSplitTopology(services, { expectedImage, approvedDtConnections, edgeApiOrigin, edgeStreamOrigin }) {
  requireCondition(/^asia-south1-docker\.pkg\.dev\/eduera-511111\/thatcampus-dt\/app@sha256:[a-f0-9]{64}$/.test(expectedImage ?? ''), 'An immutable DT image is required.');
  const envelope = assessConnectionEnvelope(approvedDtConnections);
  requireCondition(envelope.overlappingFits, 'The reviewed database budget cannot cover the full revision overlap.');
  requireCondition(Array.isArray(services) && services.length === 4, 'All four independent roles must be present.');
  const origins = {};
  let sharedSecrets;
  for (const [role, limits] of Object.entries(roleSpecs)) {
    const service = services.find(value => value.metadata?.name === limits.name);
    requireCondition(service, `Missing independent ${role} service.`);
    const template = service.spec?.template;
    const spec = template?.spec;
    const scaling = service.metadata?.annotations ?? {};
    const annotations = template?.metadata?.annotations ?? {};
    requireCondition(spec?.serviceAccountName === runtime && spec.containers?.length === 1, `Unexpected ${role} runtime identity or container count.`);
    const container = spec.containers[0];
    requireCondition(container.image === expectedImage, `${role} does not serve the reviewed immutable image.`);
    const values = container.env ?? [];
    const env = Object.fromEntries(values.map(row => [row.name, row]));
    const value = name => env[name]?.value;
    requireCondition(Object.keys(env).length === values.length && value('CAMPUS_RUNTIME_ROLE') === role
      && value('DATABASE_POOL_MAX') === String(limits.pool) && value('NODE_ENV') === 'production'
      && value('DEPLOYMENT_ENVIRONMENT') === 'production' && value('PUBLIC_URL') === TARGET.origin
      && value('ALLOWED_ORIGINS') === TARGET.origin && value('SESSION_COOKIE_NAME') === TARGET.cookie
      && value('COOKIE_SECURE') === 'true', `Unexpected ${role} application or database binding.`);
    requireCondition(scaling['run.googleapis.com/maxScale'] === '1'
      && Number(scaling['run.googleapis.com/minScale'] ?? 0) === limits.minimum
      && annotations['autoscaling.knative.dev/maxScale'] === '1'
      && Number(annotations['autoscaling.knative.dev/minScale'] ?? 0) === 0
      && !scaling['run.googleapis.com/manualInstanceCount']
      && [undefined, 'automatic'].includes(scaling['run.googleapis.com/scalingMode'])
      && annotations['run.googleapis.com/cloudsql-instances'] === TARGET.sqlInstance,
    `Unexpected ${role} scaling or Cloud SQL binding.`);
    requireCondition((annotations['run.googleapis.com/cpu-throttling'] ?? 'true') === (role === 'worker' ? 'false' : 'true')
      && Number.isSafeInteger(spec.containerConcurrency)
      && spec.containerConcurrency >= limits.minConcurrency && spec.containerConcurrency <= limits.maxConcurrency,
    `Unexpected ${role} billing or request concurrency.`);
    if (role === 'stream') {
      const streamLimit = Number(value('SSE_MAX_CONNECTIONS'));
      requireCondition(Number.isSafeInteger(streamLimit) && streamLimit >= 24
        && streamLimit <= spec.containerConcurrency - 4 && value('SSE_MAX_CONNECTIONS_PER_SESSION') === '1',
      'The stream must reserve request capacity for readiness, telemetry and reconnects.');
    }
    requireCondition(value('CAMPUS_OUTBOX_RESIDENT') === String(limits.resident), `Unexpected resident publisher setting for ${role}.`);
    if (role === 'api' || role === 'worker') requireCondition(value('OUTBOX_WAKE_PUBSUB_TOPIC') === topic, `Missing managed wake topic for ${role}.`);
    else requireCondition(!env.OUTBOX_WAKE_PUBSUB_TOPIC, `${role} must not publish managed wakes.`);
    const secrets = Object.fromEntries([
      ['DATABASE_URL', 'thatcampus-dt-database-url'],
      ['EVENT_DATABASE_URL', 'thatcampus-dt-database-url'],
      ['COOKIE_SECRET', 'thatcampus-dt-cookie-secret'],
      ['CAMPUS_SIMULATION_DATABASE_URL', 'thatcampus-dt-simulation-database-url'],
    ].map(([name, secret]) => {
      const ref = secretKey(env, name);
      requireCondition(env[name]?.value === undefined && ref?.name === secret && /^[1-9][0-9]*$/.test(ref.key ?? ''), `Unexpected ${role} secret reference for ${name}.`);
      return [name, ref.key];
    }));
    requireCondition(secrets.DATABASE_URL === secrets.EVENT_DATABASE_URL, `${role} uses a different event database version.`);
    if (sharedSecrets) requireCondition(JSON.stringify(secrets) === JSON.stringify(sharedSecrets), 'Split roles do not share the same pinned database/session secret versions.');
    else sharedSecrets = secrets;
    const origin = expectedOrigin(service, limits.name);
    if (role === 'outbox') requireCondition(value('OUTBOX_WORKER_AUDIENCE') === origin && value('OUTBOX_WORKER_INVOKER_EMAIL') === invoker, 'Unexpected outbox identity binding.');
    origins[role] = origin;
  }
  requireCondition(services.every(service => service.status?.conditions?.some(condition => condition.type === 'Ready' && condition.status === 'True')), 'Every role must report Cloud Run Ready.');
  requireCondition(edgeApiOrigin === origins.api && edgeStreamOrigin === origins.stream, 'The public edge does not route API and events to their exact role origins.');
  return { origins, envelope, image: expectedImage };
}

/** All probes are read-only. For privately invokable worker/outbox services
 * the caller provides role-specific authenticated fetch headers; tokens never
 * appear in the receipt. */
export async function verifySplitRuntime({ origins }, sha, fetcher, authorizationHeaders = () => ({})) {
  requireCondition(/^[a-f0-9]{40}$/.test(sha ?? ''), 'A full release SHA is required.');
  const result = {};
  for (const [role, limits] of Object.entries(roleSpecs)) {
    const headers = await authorizationHeaders(role);
    const request = async path => fetcher(new URL(path, origins[role]), { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (role === 'worker' || role === 'outbox') {
      const anonymous = await fetcher(new URL('/readyz', origins[role]), { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      requireCondition([401, 403].includes(anonymous.status), `${role} readiness is publicly accessible.`);
    }
    const response = await request('/readyz');
    requireCondition(response.status === 200, `${role} readiness failed.`);
    const ready = await response.json();
    requireCondition(ready.status === 'ready' && ready.database === 'ok' && ready.events === limits.events
      && ready.runtime_role === role, `${role} returned the wrong readiness role.`);
    const marker = await request('/releasez');
    requireCondition(marker.status === 200, `${role} release marker failed.`);
    const release = await marker.json();
    requireCondition(release.release_sha === sha && release.environment === 'production', `${role} is serving a different release.`);
    if (role === 'api') {
      requireCondition((await request('/api/v1/events/stream')).status === 404, 'The API accepted a dedicated stream request.');
    } else {
      requireCondition((await request('/api/v1/workspace')).status === 404, `${role} accepted an ordinary workspace request.`);
      if (role === 'stream') requireCondition((await request('/api/v1/events/stream')).status === 401, 'The dedicated stream did not enforce sign-in.');
    }
    result[role] = { ready: true, releaseSha: sha };
  }
  const publicStream = await fetcher(new URL('/api/v1/events/stream', TARGET.origin), { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  requireCondition(publicStream.status === 401, 'The public edge did not reach the authenticated stream role.');
  const publicWake = await fetcher(new URL('/internal/outbox/drain', TARGET.origin), { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  requireCondition(publicWake.status === 404, 'The public edge exposed the internal wake route.');
  return result;
}

/** The committed outbox is durable, but the nonresident publisher requires
 * both its managed wake subscription and an independent reconciliation job. */
export function inspectManagedWake(subscription, scheduler, outboxOrigin) {
  const drain = new URL('/internal/outbox/drain', outboxOrigin).href;
  requireCondition(subscription?.name === `projects/${TARGET.project}/subscriptions/thatcampus-dt-outbox-push`
    && subscription.topic === topic && subscription.state === 'ACTIVE'
    && subscription.pushConfig?.pushEndpoint === drain && subscription.pushConfig?.oidcToken?.serviceAccountEmail === invoker
    && subscription.pushConfig?.oidcToken?.audience === outboxOrigin
    && !subscription.filter && Number.isSafeInteger(subscription.ackDeadlineSeconds)
    && subscription.ackDeadlineSeconds >= 60 && subscription.ackDeadlineSeconds <= 600,
  'The active managed outbox push subscription must target the exact authenticated worker.');
  requireCondition(scheduler?.name === `projects/${TARGET.project}/locations/${TARGET.region}/jobs/thatcampus-dt-outbox-reconcile`
    && scheduler.state === 'ENABLED' && scheduler.schedule === '* * * * *'
    && scheduler.httpTarget?.uri === drain && scheduler.httpTarget?.httpMethod === 'POST'
    && scheduler.httpTarget?.oidcToken?.serviceAccountEmail === invoker
    && scheduler.httpTarget?.oidcToken?.audience === outboxOrigin
    && /^[0-9]+s$/.test(scheduler.attemptDeadline ?? '')
    && Number(scheduler.attemptDeadline.slice(0, -1)) >= 60,
  'The enabled minute reconciliation job must target the exact authenticated worker.');
  return { subscription: subscription.name, scheduler: scheduler.name, intervalSeconds: 60 };
}
