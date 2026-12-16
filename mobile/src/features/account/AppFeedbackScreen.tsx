import { useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { Text } from 'react-native';
import { useSession } from '../../auth/SessionProvider';
import { apiFetch } from '../../lib/api';
import { ScreenBack, useScreenExitGuard } from '../../ui/BackNavigation';
import { Button, Field, Notice, Page } from '../../ui/components';
import { useTheme } from '../../ui/theme';

export function AppFeedbackScreen() {
  const session = useSession();
  const { colors } = useTheme();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'sent' | 'failed'>('idle');
  const attempt = useRef<string | null>(null);
  const dispatching = useRef(false);
  const available = session.status === 'authenticated' && session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo;
  useScreenExitGuard({ blocked: busy, dirty: available && !!message.trim(), draftSignature: message,
    title: 'Discard your feedback?', message: 'Your unsent text will be lost.' });

  async function send() {
    const text = message.trim();
    if (!available || !text || dispatching.current) return;
    dispatching.current = true;
    setBusy(true);
    setStatus('idle');
    try {
      attempt.current ??= randomUUID();
      await apiFetch<{ id: string }>('/api/v1/auth/profile/feedback/', {
        method: 'POST', body: JSON.stringify({ request_id: attempt.current, message: text }),
      });
      setStatus('sent');
      setMessage('');
      attempt.current = null;
    } catch {
      setStatus('failed');
    } finally {
      dispatching.current = false;
      setBusy(false);
    }
  }

  return <Page title="App feedback">
    <ScreenBack title="Profile" fallbackHref="/more/account" />
    {available ? <>
      <Text style={{ color: colors.muted, fontSize: 15, lineHeight: 22 }}>Tell the ThatCampus team what worked or what we could improve. Leave out passwords and private campus information.</Text>
      {status === 'sent' ? <Notice tone="success" message="Thanks. Your feedback was sent." /> : null}
      {status === 'failed' ? <Notice tone="danger" message="We couldn’t confirm your feedback was sent. Your text is still here. Please try again." /> : null}
      <Field label="Your feedback" placeholder="e.g. It would help if I could find my schedule faster." value={message} onChangeText={value => {
        if (dispatching.current) return;
        if (value.trim() !== message.trim()) attempt.current = null;
        setMessage(value);
        setStatus('idle');
      }} multiline autoCorrect autoCapitalize="sentences" maxLength={4000} editable={!busy} style={{ minHeight: 144 }} />
      <Button title="Send feedback" busy={busy} disabled={!message.trim()} onPress={() => void send()} />
    </> : <Notice message="App feedback is available from signed-in Live accounts." />}
  </Page>;
}
