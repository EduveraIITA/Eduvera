import assert from 'node:assert/strict';
import test from 'node:test';
import { TARGET } from './release.mjs';
import { assessConnectionEnvelope, inspectSplitTopology, verifySplitRuntime } from './runtime-topology.mjs';

const sha = 'a'.repeat(40);
const image = `${TARGET.image}@sha256:${'b'.repeat(64)}`;
const names = { api: TARGET.service, stream: 'thatcampus-dt-stream', worker: 'thatcampus-dt-worker', outbox: 'thatcampus-dt-outbox' };
const pool = { api: 4, stream: 2, worker: 2, outbox: 2 };
const concurrency = { api: 16, stream: 32, worker: 1, outbox: 1 };
const origins = Object.fromEntries(Object.entries(names).map(([role, name]) => [role, `https://${name}-fixture.asia-south1.run.app`]));
const topic = `projects/${TARGET.project}/topics/thatcampus-dt-outbox-wake`;
const invoker = `dt-outbox-invoker@${TARGET.project}.iam.gserviceaccount.com`;
const secret = (name, secretName) => ({ name, valueFrom: { secretKeyRef: { name: secretName, key: '2' } } });
const options = { expectedImage: image, approvedDtConnections: 22, edgeApiOrigin: origins.api, edgeStreamOrigin: origins.stream };

function service(role) {
  return {
    metadata: {
      name: names[role],
      annotations: { 'run.googleapis.com/maxScale': '1', 'run.googleapis.com/minScale': role === 'worker' ? '1' : '0' },
    },
    spec: {
      template: {
        metadata: {
          annotations: { 'autoscaling.knative.dev/maxScale': '1', 'run.googleapis.com/cloudsql-instances': TARGET.sqlInstance,
            'run.googleapis.com/cpu-throttling': role === 'worker' ? 'false' : 'true' },
        },
        spec: {
          serviceAccountName: `dt-runtime@${TARGET.project}.iam.gserviceaccount.com`,
          containerConcurrency: concurrency[role],
          containers: [{
            image,
            env: [
              ...Object.entries({
                CAMPUS_RUNTIME_ROLE: role, DATABASE_POOL_MAX: String(pool[role]), NODE_ENV: 'production',
                DEPLOYMENT_ENVIRONMENT: 'production', PUBLIC_URL: TARGET.origin, ALLOWED_ORIGINS: TARGET.origin,
                SESSION_COOKIE_NAME: TARGET.cookie, COOKIE_SECURE: 'true', CAMPUS_OUTBOX_RESIDENT: 'false',
                ...(role === 'api' || role === 'worker' ? { OUTBOX_WAKE_PUBSUB_TOPIC: topic } : {}),
                ...(role === 'outbox' ? { OUTBOX_WORKER_AUDIENCE: origins.outbox, OUTBOX_WORKER_INVOKER_EMAIL: invoker } : {}),
                ...(role === 'stream' ? { SSE_MAX_CONNECTIONS: '28', SSE_MAX_CONNECTIONS_PER_SESSION: '1' } : {}),
              }).map(([name, value]) => ({ name, value })),
              secret('DATABASE_URL', 'thatcampus-dt-database-url'),
              secret('EVENT_DATABASE_URL', 'thatcampus-dt-database-url'),
              secret('COOKIE_SECRET', 'thatcampus-dt-cookie-secret'),
              secret('CAMPUS_SIMULATION_DATABASE_URL', 'thatcampus-dt-simulation-database-url'),
            ],
          }],
        },
      },
    },
    status: { url: origins[role], conditions: [{ type: 'Ready', status: 'True' }] },
  };
}

const services = () => Object.keys(names).map(service);
const envOf = resource => resource.spec.template.spec.containers[0].env;
test('database envelope includes tagged and draining revision overlap, not just steady state', () => {
  assert.deepEqual(assessConnectionEnvelope(22), {
    roles: { api: 4, stream: 3, worker: 2, outbox: 2 }, steady: 11, overlapping: 22,
    approvedDtConnections: 22, steadyFits: true, overlappingFits: true,
  });
  assert.equal(assessConnectionEnvelope(20).overlappingFits, false);
  assert.throws(() => assessConnectionEnvelope(undefined), /explicit reviewed/);
  assert.throws(() => inspectSplitTopology(services(), { ...options, approvedDtConnections: 20 }), /revision overlap/);
});

test('the complete provisioned shape verifies and refuses missing roles, drift, identities and wrong edge routes', () => {
  assert.deepEqual(inspectSplitTopology(services(), options).origins, origins);
  assert.throws(() => inspectSplitTopology(services().slice(0, 3), options), /four independent/);
  assert.throws(() => inspectSplitTopology(services(), { ...options, edgeStreamOrigin: origins.api }), /public edge/);
  const corrupt = [
    value => { value[0].spec.template.spec.containerConcurrency = 24; },
    value => { value[1].spec.template.spec.containerConcurrency = 16; },
    value => { envOf(value[1]).find(row => row.name === 'SSE_MAX_CONNECTIONS').value = '32'; },
    value => { value[1].metadata.annotations['run.googleapis.com/maxScale'] = '5'; },
    value => { value[2].spec.template.metadata.annotations['run.googleapis.com/cpu-throttling'] = 'true'; },
    value => { value[3].metadata.annotations['run.googleapis.com/minScale'] = '1'; },
    value => { envOf(value[0]).find(row => row.name === 'DATABASE_POOL_MAX').value = '10'; },
    value => { envOf(value[1]).find(row => row.name === 'COOKIE_SECRET').valueFrom.secretKeyRef.key = '3'; },
    value => { envOf(value[2]).find(row => row.name === 'OUTBOX_WAKE_PUBSUB_TOPIC').value = 'arbitrary'; },
    value => { envOf(value[3]).find(row => row.name === 'OUTBOX_WORKER_INVOKER_EMAIL').value = 'other@example.com'; },
    value => { value[0].status.url = origins.stream; },
    value => { value[1].status.conditions[0].status = 'False'; },
  ];
  for (const change of corrupt) {
    const value = services();
    change(value);
    assert.throws(() => inspectSplitTopology(value, options));
  }
});

test('the role smoke checks require exact release, readiness and route isolation', async () => {
  const events = { api: 'external', stream: 'ok', worker: 'publisher', outbox: 'publisher-request' };
  const calls = [];
  const fetcher = async (url, init) => {
    const role = Object.keys(origins).find(key => origins[key] === url.origin);
    calls.push({ role, path: url.pathname, private: Boolean(init.headers?.Authorization) });
    if (url.pathname === '/api/v1/events/stream' && (role === 'stream' || url.origin === TARGET.origin)) return new Response(null, { status: 401 });
    if (url.origin === TARGET.origin && url.pathname === '/internal/outbox/drain') return new Response(null, { status: 404 });
    if ((role === 'worker' || role === 'outbox') && !init.headers?.Authorization) return new Response(null, { status: 403 });
    if (url.pathname === '/readyz') return Response.json({ status: 'ready', database: 'ok', events: events[role], runtime_role: role });
    if (url.pathname === '/releasez') return Response.json({ release_sha: sha, environment: 'production' });
    return new Response(null, { status: 404 });
  };
  const topology = inspectSplitTopology(services(), options);
  const verified = await verifySplitRuntime(topology, sha, fetcher, role => role === 'worker' || role === 'outbox' ? { Authorization: 'Bearer fixture' } : {});
  assert.equal(Object.keys(verified).length, 4);
  assert.equal(calls.length, 17);
  assert.equal(calls.filter(call => call.private).length, 6);
  await assert.rejects(verifySplitRuntime(topology, sha, async (url, init) => url.pathname === '/releasez'
    ? Response.json({ release_sha: 'c'.repeat(40), environment: 'production' }) : fetcher(url, init)), /different release/);
  await assert.rejects(verifySplitRuntime(topology, sha, async (url, init) => url.pathname === '/api/v1/events/stream'
    ? new Response(null, { status: 200 }) : fetcher(url, init)), /dedicated stream/);
});
