ALTER TABLE agent_actions ADD COLUMN dispatch_claimed_at timestamptz;

-- Earlier workers recorded executing before dispatch. Preserve the possibility
-- of an already issued request when reading or recovering those historical rows.
UPDATE agent_actions SET dispatch_claimed_at = created_at WHERE status = 'executing';

COMMENT ON COLUMN agent_actions.dispatch_claimed_at IS
  'Durable dispatch decision for the exact idempotency key. A Stop that wins this boundary prevents dispatch. After it, wait for the application receipt or verify an uncertain outcome.';
