import assert from 'node:assert/strict';
import test from 'node:test';
import { campusEventCursor, consumeCampusEventStream, type CampusEventFrame } from '../src/lib/campus-event-stream';
import { createCampusApiClient, type CampusFetch } from '../src/lib/api-client';

const encoder = new TextEncoder();
const frame = 'id: v2-9\r\nevent: facilities.updated\r\ndata: {"title":"Café",\r\ndata: "refresh":["facilities","workspace"]}\r\n\r\n';
function streamOf(parts: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({ start(controller) { parts.forEach(part => controller.enqueue(part)); controller.close(); } });
}

for (const chunkSize of [1, 3, 17, 1024]) test(`stream parser preserves UTF-8, CRLF and multiline JSON with ${chunkSize}-byte chunks`, async () => {
  const bytes = encoder.encode(`retry: 3000\n\n: heartbeat\r\n\r\n${frame}event: stream.ready\ndata: {"namespace_id":"live:campus"}\n\n`);
  const parts: Uint8Array[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkSize) parts.push(bytes.slice(offset, offset + chunkSize));
  const frames: CampusEventFrame[] = [];
  let activities = 0;
  await consumeCampusEventStream(streamOf(parts), () => {}, value => frames.push(value), () => activities++);
  assert.equal(activities, parts.length);
  assert.deepEqual(frames, [
    { event: 'facilities.updated', cursor: 'v2-9', data: { title: 'Café', refresh: ['facilities', 'workspace'] } },
    { event: 'stream.ready', cursor: undefined, data: { namespace_id: 'live:campus' } },
  ]);
});

test('partial event is withheld for replay and malformed or oversize input is rejected', async () => {
  const frames: CampusEventFrame[] = [];
  await consumeCampusEventStream(streamOf([encoder.encode('id: v2-1\nevent: campus.updated\ndata: {"ok":true}')]), () => {}, item => frames.push(item), () => {});
  assert.equal(frames.length, 0);
  for (const text of ['id: forged\nevent: campus.updated\ndata: {}\n\n', 'event: campus.updated\ndata: broken\n\n', `event: campus.updated\ndata: ${'x'.repeat(270000)}\n\n`]) {
    await assert.rejects(consumeCampusEventStream(streamOf([encoder.encode(text)]), () => {}, item => frames.push(item), () => {}));
  }
  assert.equal(frames.length, 0);
  assert.equal(campusEventCursor('v3-abcdefghijklmnop-2'), true);
  assert.equal(campusEventCursor('v2-1\r\nAuthorization: test'), false);
});

function clientFixture(fetcher: CampusFetch) {
  const client = createCampusApiClient({ origin: 'https://campus.example', fetcher });
  client.bindApiSession('native-credential', 'live:campus');
  return client;
}

test('native stream uses private current credential, scope, exact route and retained cursor', async () => {
  const client = clientFixture(async (url, init) => {
    assert.equal(url, 'https://campus.example/api/v1/events/stream/');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer native-credential');
    assert.equal(new Headers(init.headers).get('x-thatcampus-execution-environment'), 'live:campus');
    assert.equal(new Headers(init.headers).get('last-event-id'), 'v2-8');
    return new Response(frame, { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  const events: CampusEventFrame[] = [];
  await client.readCampusEvents('v2-8', new AbortController().signal, event => events.push(event));
  assert.equal(events[0]?.cursor, 'v2-9');
});

test('browser stream uses only same-origin cookies and never a Bearer token', async () => {
  const client = createCampusApiClient({ origin: 'https://campus.example', cookieSession: { readCsrfToken: () => null }, fetcher: async (_url, init) => {
    assert.equal(init.credentials, 'same-origin');
    assert.equal(new Headers(init.headers).get('authorization'), null);
    assert.equal(new Headers(init.headers).get('x-thatcampus-execution-environment'), 'live:campus');
    return new Response(frame, { headers: { 'content-type': 'text/event-stream' } });
  } });
  await assert.rejects(client.readCampusEvents(undefined, new AbortController().signal, () => {}));
  client.bindCookieSession('live:campus');
  await client.readCampusEvents(undefined, new AbortController().signal, () => {});
});

test('rebind aborts active stream and prevents delivery of an old campus frame', async () => {
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  let transportSignal: AbortSignal | null | undefined;
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const body = new ReadableStream<Uint8Array>({ start(controller) { streamController = controller; }, pull() { started(); } });
  const client = clientFixture(async (_url, init) => {
    transportSignal = init.signal;
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  });
  const received: CampusEventFrame[] = [];
  const request = client.readCampusEvents(undefined, new AbortController().signal, item => received.push(item));
  await ready;
  client.bindApiSession('replacement', 'live:other');
  assert.equal(transportSignal?.aborted, true);
  streamController.enqueue(encoder.encode(frame));
  await assert.rejects(request, /context changed/);
  assert.deepEqual(received, []);
});

test('server expiry/environment control uses the current session callback and blocks later frames', async () => {
  for (const eventName of ['session.expired', 'environment.changed']) {
    const client = clientFixture(async () => new Response(`event: ${eventName}\ndata: {}\n\n${frame}`, { headers: { 'content-type': 'text/event-stream' } }));
    let expired = 0, changed = 0, delivered = 0, peerInvalidated = 0;
    client.setApiCallbacks(() => expired++, () => changed++);
    await assert.rejects(client.readCampusEvents(undefined, new AbortController().signal, () => delivered++, () => peerInvalidated++));
    assert.deepEqual([expired, changed, delivered, peerInvalidated], eventName === 'session.expired' ? [1, 0, 0, 1] : [0, 1, 0, 1]);
  }
});

test('stream refuses HTML and ordinary JSON, and handles current 401 refusal', async () => {
  for (const contentType of ['text/html', 'application/json']) {
    const client = clientFixture(async () => new Response('{}', { headers: { 'content-type': contentType } }));
    await assert.rejects(client.readCampusEvents(undefined, new AbortController().signal, () => {}), /did not return a campus event stream/);
  }
  const client = clientFixture(async () => new Response('{"detail":"Expired"}', { status: 401, headers: { 'content-type': 'application/json' } }));
  let expired = 0;
  client.setApiCallbacks(() => expired++, () => {});
  await assert.rejects(client.readCampusEvents(undefined, new AbortController().signal, () => {}), /Expired/);
  assert.equal(expired, 1);
});
