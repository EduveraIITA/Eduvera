import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { useTheme } from '../../ui/theme';
import { useQueryClient } from '@tanstack/react-query';
import type { ProgressiveWorkspace } from '../../../../packages/contracts/src/onboarding';
import { useSession } from '../../auth/SessionProvider';
import { apiFetch, captureApiContext } from '../../lib/api';
import { useScreenExitGuard } from '../../ui/BackNavigation';
import { ControlButton } from '../../ui/DomainControls';
import { Button, Field, Notice, Section } from '../../ui/components';

export function WorkspaceNameEditor({ name, onSaved }: { name: string; onSaved?: () => void }) {
  const { colors } = useTheme();
  const session = useSession(), cache = useQueryClient();
  const [draft, setDraft] = useState(name), [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const running = useRef(false);
  useScreenExitGuard({ blocked: busy, dirty: opened && draft.trim() !== name });
  if (session.environment.mode !== 'live' || !session.schoolId || session.publicDemo) return null;
  async function save() {
    if (running.current) return;
    const value = draft.trim(), schoolId = session.schoolId;
    if (value.length < 2) return;
    running.current = true; setBusy(true); setError('');
    try {
      const context = captureApiContext();
      const accepted = await apiFetch<ProgressiveWorkspace>('/api/v1/onboarding/workspace-profile/', {
        method: 'PATCH', body: JSON.stringify({ display_name: value }),
      });
      context.assertCurrent();
      if (accepted.workspace?.id !== schoolId || accepted.workspace.display_name !== value) {
        throw new Error('The current institution name could not be confirmed. Refresh before editing again.');
      }
      setOpened(false);
      await cache.invalidateQueries({ queryKey: ['campus', session.scopeKey] });
      onSaved?.();
      void session.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The institution name could not be saved.');
    } finally {
      running.current = false; setBusy(false);
    }
  }
  return <Section title="Institution name">
    {opened ? <>
      <Field label="Institution name" value={draft} onChangeText={setDraft} maxLength={180} editable={!busy} autoComplete="organization" />
      <Button title="Save name" busy={busy} disabled={draft.trim().length < 2 || draft.trim() === name} onPress={() => void save()} />
      <ControlButton title="Cancel name change" disabled={busy} onPress={() => { setOpened(false); setError(''); }} />
    </> : <><Text style={{ color: colors.ink, fontSize: 16 }}>{name}</Text><ControlButton title="Edit institution name" onPress={() => { setDraft(name); setOpened(true); }} /></>}
    {error ? <Notice tone="warning" message={error} /> : null}
  </Section>;
}
