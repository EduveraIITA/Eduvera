import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sceneDocumentSchema, scenePayloadHash } from '../../src/campus-scenes/campus-scenes.contracts.ts';
import { buildCampusLayout } from './campus-layout.mjs';

const origin = new URL(process.env.SALES_DEMO_ORIGIN).origin;
assert.equal(origin, 'https://thatcampus-sales-demo-367469594690.asia-south1.run.app');
const state = resolve(process.env.SALES_DEMO_STATE_DIR ?? '../.runtime/sales-demo-coaching');
const evidence = resolve(process.env.SALES_DEMO_EVIDENCE_DIR ?? '../artifacts/sales-demo-coaching');
const foundation = JSON.parse(await readFile(join(state, 'foundation.json'), 'utf8'));
const { schoolId, campusId } = foundation;
assert.equal(schoolId, '8f52dca3-0779-403b-aa98-ddd7fac2d47b');
assert.equal(campusId, '70785aab-53b4-4f57-b2c0-2c6271dd13bd');
const root = `/api/v1/schools/${schoolId}`;
const sceneRoot = `${root}/campus-scenes/${campusId}`;
const password = (await readFile(join(state, 'password'), 'utf8')).trim();
await mkdir(evidence, { recursive: true });
const receiptPath = join(evidence, 'virtual-campus-publication.json');
const documentPath = join(evidence, 'virtual-campus-layout.json');
const receipt = { origin, schoolId, campusId, startedAt: new Date().toISOString(), status: 'started', checks: [], commands: [] };
// Preserve the first command keys and exact proposal. A second run must be
// reconciled against the original receipt, never blindly replace a live scene.
await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
const persist = () => writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
const sessions = [];

async function call(session, endpoint, method = 'GET', body, expected = 200) {
  const started = Date.now();
  const response = await fetch(origin + endpoint, {
    method,
    headers: { ...(session ? { Authorization: `Bearer ${session.token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  receipt.checks.push({ role: session?.role ?? 'anonymous', endpoint, method, status: response.status, durationMs: Date.now() - started });
  await persist();
  if (response.status !== expected) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(`${method} ${endpoint}: ${response.status} ${failure.error?.detail ?? ''}`);
  }
  return response.status === 204 ? null : response.json();
}

async function login(role) {
  const identifier = role === 'owner' ? 'dc@thatcampus.com' : `dc_${role}`;
  const auth = await call(null, '/api/v1/auth/native/login/', 'POST', { identifier, password });
  assert.equal(auth.user.id, foundation.actorUserIds[role]);
  assert.equal(auth.token_type, 'Bearer');
  const session = { role, token: auth.access_token };
  sessions.push(session);
  const workspace = await call(session, '/api/v1/workspace');
  assert.equal(workspace.context.institution_id, schoolId);
  return session;
}

async function inventory(session, spaceId) {
  const items = [];
  let total;
  for (let page = 1; ; page += 1) {
    const params = new URLSearchParams({ tracking_mode: 'all', page: String(page), ...(spaceId ? { space_id: spaceId } : {}) });
    const result = await call(session, `${sceneRoot}/resources/?${params}`);
    total ??= result.total;
    assert.equal(result.total, total, 'Inventory changed during pagination.');
    assert.equal(result.page, page);
    items.push(...result.items);
    if (items.length >= total) break;
    assert.ok(result.items.length, 'Incomplete inventory page.');
  }
  assert.equal(items.length, total);
  assert.equal(new Set(items.map(item => item.id)).size, total);
  return items;
}

function sorted(values) { return [...values].sort(); }
function assertSameIds(actual, expected, label) { assert.deepEqual(sorted(actual), sorted(expected), label); }

try {
  const owner = await login('owner');
  const initial = await call(owner, `${sceneRoot}/workspace/`);
  assert.equal(initial.campus.id, campusId);
  assert.equal(initial.campus.code, 'AAROH-NGP');
  assert.equal(initial.scene, null, 'The live campus already has a layout. Review it before changing anything.');
  assertSameIds(initial.spaces.map(space => space.id), Object.values(foundation.places), 'Current exact campus place set');
  const holdings = await inventory(owner);
  const individual = holdings.filter(item => item.tracking_mode === 'individual');
  const pooled = holdings.filter(item => item.tracking_mode === 'pooled');
  const document = sceneDocumentSchema.parse(buildCampusLayout(initial.spaces, holdings));
  const bySpace = new Map(initial.spaces.map(space => [space.id, space]));
  const byHolding = new Map(individual.map(item => [item.id, item]));
  const linked = document.elements.filter(element => element.holding_id);
  assert.ok(document.elements.every(element => element.review_state === 'reviewed'));
  assertSameIds(linked.map(element => element.holding_id), individual.map(item => item.id), 'All individual holdings linked exactly once');
  const placeRefs = new Set(document.elements.flatMap(element => [element.space_id, element.floor_id].filter(Boolean)));
  assertSameIds(placeRefs, Object.values(foundation.places), 'All existing places and floors represented');
  for (const fixture of linked) {
    const holding = byHolding.get(fixture.holding_id);
    assert.equal(fixture.space_id, holding.space_id, `Incorrect resource location ${holding.name}`);
    const place = bySpace.get(holding.space_id);
    assert.equal(fixture.floor_id, place.kind === 'floor' ? place.id : place.parent_space_id);
  }
  receipt.inventory = { holdings: holdings.length, units: holdings.reduce((sum, item) => sum + item.quantity, 0), individual: individual.length, pooled: pooled.length };
  receipt.layout = { elements: document.elements.length, rooms: document.elements.filter(element => element.kind === 'room').length, places: placeRefs.size, linkedHoldings: linked.length, sha256: scenePayloadHash(document) };
  await writeFile(documentPath, JSON.stringify(document, null, 2) + '\n', { flag: 'wx' });
  // All geometry and exact bindings are validated against live records before
  // the ordinary draft and publication commands are sent.
  const draftCommand = { expected_revision: 0, idempotency_key: randomUUID(), document };
  receipt.commands.push({ action: 'save draft', expectedRevision: 0, idempotencyKey: draftCommand.idempotency_key });
  await persist();
  const draft = await call(owner, `${sceneRoot}/draft/`, 'PUT', draftCommand);
  assert.equal(draft.revision, 1);
  assert.equal(scenePayloadHash(draft.document), receipt.layout.sha256);
  receipt.commands.at(-1).revision = draft.revision;
  const readDraft = await call(owner, `${sceneRoot}/workspace/`);
  assert.equal(scenePayloadHash(readDraft.scene.draft), receipt.layout.sha256);
  const publishCommand = { expected_revision: draft.revision, idempotency_key: randomUUID() };
  receipt.commands.push({ action: 'publish', expectedRevision: draft.revision, idempotencyKey: publishCommand.idempotency_key });
  await persist();
  const published = await call(owner, `${sceneRoot}/publish/`, 'POST', publishCommand);
  assert.equal(published.version, 2);
  receipt.commands.at(-1).revision = published.version;
  receipt.publicationVersion = published.version;
  await persist();
  const saved = await call(owner, `${sceneRoot}/published/`);
  assert.equal(saved.scene.version, published.version);
  assert.deepEqual(saved.scene.document.elements, document.elements);
  assertSameIds(saved.places.map(place => place.id), initial.spaces.map(place => place.id), 'Published place directory');
  const rooms = document.elements.filter(element => element.kind === 'room');
  receipt.roomInventory = [];
  for (const room of rooms) {
    const items = await inventory(owner, room.space_id);
    const expected = holdings.filter(holding => holding.space_id === room.space_id);
    assertSameIds(items.map(item => item.id), expected.map(item => item.id), room.label);
    receipt.roomInventory.push({ room: room.label, id: room.space_id, holdings: items.length, units: items.reduce((sum, item) => sum + item.quantity, 0) });
  }
  const states = await call(owner, `${sceneRoot}/resource-states/`);
  assert.equal(states.publication.version, published.version);
  assertSameIds(states.items.map(item => item.holding_id), individual.map(item => item.id), 'Current published resource states');
  for (const item of states.items) assert.equal(item.space_id, byHolding.get(item.holding_id).space_id);
  const ownerProjection = await call(owner, `${root}/campus-view/operations?campus_id=${campusId}`);
  assertSameIds(ownerProjection.assets.map(item => item.holding_id), individual.map(item => item.id), 'Operational resource projection');
  receipt.operational = { assets: ownerProjection.assets.length, withOpenReports: ownerProjection.assets.filter(item => item.signal.open_reports > 0).map(item => ({ name: item.name, holdingId: item.holding_id, openReports: item.signal.open_reports, state: item.signal.state })), activities: ownerProjection.activities?.length ?? 0 };
  const member = await login('student');
  const memberScene = await call(member, `${sceneRoot}/published/`);
  assert.equal(memberScene.can_edit, false);
  assert.equal(memberScene.scene.version, published.version);
  assert.deepEqual(memberScene.scene.document.elements, document.elements);
  const memberStates = await call(member, `${sceneRoot}/resource-states/`);
  assertSameIds(memberStates.items.map(item => item.holding_id), individual.map(item => item.id), 'Member resource state projection');
  await call(member, `${sceneRoot}/workspace/`, 'GET', undefined, 403);
  await call(member, `${sceneRoot}/resources/`, 'GET', undefined, 403);
  await call(null, `${sceneRoot}/published/`, 'GET', undefined, 401);
  receipt.status = 'passed';
} catch (error) {
  receipt.status = 'failed';
  receipt.error = String(error.message ?? error).split('\n')[0];
  throw error;
} finally {
  for (const session of sessions) {
    try { await call(session, '/api/v1/auth/native/logout/', 'POST', undefined, 204); }
    catch { receipt.logoutIncomplete = true; }
  }
  receipt.finishedAt = new Date().toISOString();
  await persist();
  console.log(JSON.stringify({ status: receipt.status, layout: receipt.layout, inventory: receipt.inventory, publicationVersion: receipt.publicationVersion, checks: receipt.checks.length }));
}
