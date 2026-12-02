import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { AssistantBehaviorMode, AssistantExecutionPolicy, AssistantPolicyChange } from '../../packages/contracts/src/assistant-execution-policy';
import { createAssistantModeSession } from '../src/lib/assistant-mode-session';

const deferred = () => {
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  return { ready, finish };
};

function fixture(start: AssistantBehaviorMode = 'chat') {
  const threadId = randomUUID(), client = randomUUID(), view = randomUUID();
  const requests: AssistantPolicyChange[] = [], preferences: string[] = [];
  let nextReply: ReturnType<typeof deferred> | undefined;
  let server: AssistantExecutionPolicy = {
    version: '1', context_id: randomUUID(), revision: 0, mode: start, route: start === 'interactive' ? 'workspace' : 'api',
    effect_ceiling: start === 'read_only' ? 'observe' : 'authorized',
    client_id: client, view_session: null, generation: 0, grant: null,
  };
  const modes = createAssistantModeSession({ id: randomUUID, clientId: client, viewSession: view,
    prefer: mode => { preferences.push(mode); },
    async request(thread, init) {
      assert.equal(thread, threadId);
      if (!init) return server;
      const patch = JSON.parse(String(init.body)) as AssistantPolicyChange;
      assert.equal(patch.expected_revision, server.revision);
      requests.push(patch);
      const hold = nextReply;
      nextReply = undefined;
      if (hold) await hold.ready;
      server = { ...server, revision: server.revision + 1, mode: patch.mode, view_session: patch.view_session, generation: patch.generation,
        route: patch.mode === 'interactive' ? 'workspace' : 'api', effect_ceiling: patch.mode === 'read_only' ? 'observe' : 'authorized',
        grant: patch.mode === 'interactive' ? { id: randomUUID(), expires_at: new Date(Date.now() + 60_000).toISOString() } : null,
      };
      return server;
    },
  });
  return { threadId, requests, preferences, modes, holdNextReply() { return nextReply = deferred(); },
    enforceReadOnlyElsewhere() {
      server = { ...server, revision: server.revision + 1, mode: 'read_only', route: 'api', effect_ceiling: 'observe', view_session: null, grant: null };
    },
  };
}

test('compact activation unlocks exactly one confirmed workspace grant, never optimistic or expanded', async () => {
  const { modes, threadId, holdNextReply, requests } = fixture();
  await assert.rejects(modes.select({ mode: 'interactive', threadId, presentation: 'split' }), /mini/);
  assert.equal(requests.length, 0);
  const hold = holdNextReply();
  const selection = modes.select({ mode: 'interactive', threadId, presentation: 'compact' });
  assert.equal(modes.read().pending?.mode, 'interactive');
  assert.equal(modes.permitsInteractive(), false);
  hold.finish();
  await selection;
  const policy = modes.readReference(threadId, 'interactive');
  assert.ok(policy?.grant_id);
  assert.equal(modes.permitsInteractive(policy), true);
  assert.equal(modes.permitsInteractive({ ...policy, revision: policy.revision + 1 }), false);
  assert.equal(modes.readReference(randomUUID()), null);
});

test('expanding during an Interactive patch discards the late grant and acknowledges the queued revocation', async () => {
  const { modes, threadId, holdNextReply, requests } = fixture();
  const hold = holdNextReply();
  const selection = modes.select({ mode: 'interactive', threadId, presentation: 'compact' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 1);
  assert.equal(modes.leaveInteractive(), true);
  assert.equal(modes.read().pending?.revoking, true);
  assert.equal(modes.permitsInteractive(), false);
  hold.finish();
  assert.equal(await selection, null);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(request => request.mode), ['interactive', 'chat']);
  assert.equal(modes.read().policy?.mode, 'chat');
  assert.equal(modes.permitsInteractive(), false);
});

test('losing the original mini view during activation never publishes its grant and restores Read-only', async () => {
  const { modes, threadId, holdNextReply, requests } = fixture('read_only');
  await modes.select({ mode: 'read_only', threadId, presentation: 'fullscreen' });
  const hold = holdNextReply();
  let viewCurrent = true;
  const activation = modes.select({ mode: 'interactive', threadId, presentation: 'compact', assertView() {
    if (!viewCurrent) throw new Error('Original mini view changed.');
  } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.at(-1)?.mode, 'interactive');
  viewCurrent = false;
  assert.equal(modes.permitsInteractive(), false);
  hold.finish();
  await assert.rejects(activation, /Original mini view changed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(request => request.mode), ['read_only', 'interactive', 'read_only']);
  assert.equal(modes.readReference(threadId, 'read_only')?.revision, 3);
  assert.equal(modes.permitsInteractive(), false);
});

test('an empty conversation awaits thread creation before Interactive can become effective', async () => {
  const { modes, threadId, requests } = fixture();
  await modes.select({ mode: 'interactive', threadId: '', presentation: 'compact' });
  assert.equal(modes.read().pending?.mode, 'interactive');
  assert.equal(modes.permitsInteractive(), false);
  assert.equal(modes.leaveInteractive(), true);
  assert.equal(modes.read().wanted, 'chat');
  assert.equal(modes.read().pending, null);
  assert.deepEqual(requests, []);
  await modes.select({ mode: 'interactive', threadId, presentation: 'compact' });
  assert.equal(modes.permitsInteractive(), true);
});

test('automatic hydration preserves a server Read-only restriction, and explicit Chat can leave it', async () => {
  const { modes, threadId, requests, preferences } = fixture('read_only');
  await modes.select({ mode: 'chat', threadId, presentation: 'fullscreen', automatic: true });
  assert.equal(requests[0]?.mode, 'read_only');
  assert.equal(preferences.at(-1), 'read_only');
  assert.equal(modes.read().wanted, 'read_only');
  assert.equal(modes.leaveInteractive(), false);
  assert.equal(modes.permitsInteractive(), false);
  await modes.select({ mode: 'chat', threadId, presentation: 'split' });
  assert.equal(requests[1]?.mode, 'chat');
  assert.equal(modes.read().policy?.mode, 'chat');
  assert.equal(modes.readReference(threadId)?.grant_id, undefined);
});

test('an automatic Interactive stop preserves a newer Read-only selection from another client', async () => {
  const { modes, threadId, requests, preferences, enforceReadOnlyElsewhere } = fixture();
  await modes.select({ mode: 'interactive', threadId, presentation: 'compact' });
  assert.equal(modes.permitsInteractive(), true);
  enforceReadOnlyElsewhere();
  assert.equal(modes.leaveInteractive(), true);
  assert.equal(modes.permitsInteractive(), false);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests.map(request => request.mode), ['interactive', 'read_only']);
  assert.deepEqual(preferences, ['read_only']);
  assert.equal(modes.read().policy?.mode, 'read_only');
});

test('a saved Interactive mode needs a new compact selection, while malformed server negotiation stays locked', async () => {
  const restored = fixture('interactive');
  assert.equal(restored.modes.permitsInteractive(), false);
  await restored.modes.select({ mode: 'chat', threadId: restored.threadId, presentation: 'compact', automatic: true });
  assert.equal(restored.modes.permitsInteractive(), false);
  const broken = createAssistantModeSession({ request: async () => ({ ready: true }), id: randomUUID, clientId: randomUUID(), viewSession: randomUUID(), prefer() {} });
  await assert.rejects(broken.select({ mode: 'read_only', threadId: randomUUID(), presentation: 'compact' }), /could not be verified/);
  assert.equal(broken.read().wanted, 'read_only');
  assert.equal(broken.permitsInteractive(), false);
});

test('failed Interactive activation retains the earlier local Read-only preference', async () => {
  const preferences: string[] = [];
  const modes = createAssistantModeSession({ request: async () => ({ ready: true }),
    id: randomUUID, clientId: randomUUID(), viewSession: randomUUID(), prefer: mode => preferences.push(mode) });
  await modes.select({ mode: 'read_only', threadId: '', presentation: 'compact' });
  await assert.rejects(modes.select({ mode: 'interactive', threadId: randomUUID(), presentation: 'compact' }), /could not be verified/);
  assert.equal(modes.read().wanted, 'read_only');
  assert.equal(preferences.at(-1), 'read_only');
  assert.equal(modes.permitsInteractive(), false);
});
