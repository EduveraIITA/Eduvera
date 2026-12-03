import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import * as Crypto from 'expo-crypto';
import type { AssistantInputRequest, AssistantInputSubmission } from '../../../../packages/contracts/src/assistant-input-request';
import { assistantInputAction, assistantInputMessages, assistantInputValidationRefused, retainAssistantInputSubmission } from '../../lib/assistant-input';
import { ASSISTANT_INPUT_A2UI_CATALOG, type CampusA2uiActionMessage } from '../../lib/campus-a2ui';
import { Notice } from '../../ui/components';
import { CampusA2uiSurface } from '../campus/CampusA2uiSurface';

export function AssistantInputForm({ request, disabled, complete }: {
  request: AssistantInputRequest;
  disabled: boolean;
  complete(request: AssistantInputRequest, submission?: AssistantInputSubmission): Promise<void>;
}) {
  const pending = useRef<AssistantInputSubmission | undefined>(undefined), flight = useRef(false), mounted = useRef(true);
  const [working, setWorking] = useState(false), [error, setError] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [expired, setExpired] = useState(() => Date.parse(request.expires_at) <= Date.now());
  const messages = useMemo(() => assistantInputMessages(request), [request]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    const expiresAt = Date.parse(request.expires_at), wait = expiresAt - Date.now();
    setExpired(wait <= 0);
    if (wait <= 0) return;
    const timer = setTimeout(() => setExpired(true), Math.min(wait, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [request.expires_at]);

  const finish = async (event: CampusA2uiActionMessage) => {
    if (disabled || expired || acknowledged || flight.current) return;
    const action = assistantInputAction(request, event);
    if (!action) return;
    if (action.kind === 'invalid') { setError('Check the required fields and enter valid values.'); return; }
    if (action.kind === 'submit') {
      const prepared = retainAssistantInputSubmission(request, action.values, Crypto.randomUUID, pending.current);
      if (!prepared) { setError('Refresh the conversation before trying these details again.'); return; }
      pending.current = prepared;
    }
    flight.current = true;
    setWorking(true);
    setError('');
    try {
      await complete(request, action.kind === 'submit' ? pending.current : undefined);
      if (mounted.current) setAcknowledged(true);
    } catch (cause) {
      if (action.kind === 'submit' && assistantInputValidationRefused(cause)) pending.current = undefined;
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'The Assistant input could not be confirmed.');
    } finally {
      flight.current = false;
      if (mounted.current) setWorking(false);
    }
  };

  return <View style={{ gap: 8 }}>
    <CampusA2uiSurface catalog={ASSISTANT_INPUT_A2UI_CATALOG} messages={messages} disabled={disabled || expired || working || acknowledged}
      editingDisabled={!!pending.current} onAction={event => { void finish(event); }}
      fallback={<Notice tone="warning" message="This request for details could not load." />} />
    {expired ? <Notice message="This request for details expired. Send a new message to continue." /> : null}
    {working ? <Notice message="Checking your input request…" /> : null}
    {acknowledged ? <Notice message="Waiting for the conversation to refresh." /> : null}
    {error ? <Notice tone="warning" message={error} /> : null}
  </View>;
}
