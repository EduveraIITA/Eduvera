import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { randomUUID } from 'expo-crypto';
import { apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { loadAssistantMode, saveAssistantMode } from '../lib/assistant-mode-preference';
import { createAssistantModeSession } from '../lib/assistant-mode-session';

const clientId = () => (clientIdentity ??= randomUUID());
let clientIdentity: string | undefined;
let preference: 'chat' | 'read_only' = 'chat';
let preferenceReady: Promise<void> | undefined;
const savePreference = (mode: 'chat' | 'read_only') => {
  preference = mode;
  // Serialize device-local preference writes so a slower old save cannot revert a downgrade.
  preferenceReady = (preferenceReady ?? Promise.resolve()).catch(() => {}).then(() =>
    saveAssistantMode(mode));
  return preferenceReady;
};

type Session = ReturnType<typeof createAssistantModeSession>;
const fallback = createAssistantModeSession({ request: async () => null, id: () => '', clientId: '', viewSession: '', prefer() {} });
const Context = createContext<{ session: Session; ready: boolean; error: string | null }>({ session: fallback, ready: false, error: null });
export function AssistantExecutionProvider({ children }: PropsWithChildren) {
  const [ready, setReady] = useState(false), [error, setError] = useState<string | null>(null);
  const session = useMemo(() => {
    const id = clientId(), origin = getApiOrigin();
    return createAssistantModeSession({ id: randomUUID, clientId: id, viewSession: randomUUID(),
      capture: () => captureApiContext().assertCurrent,
      prefer: mode => { if (mode !== preference) void savePreference(mode).catch(() => setError('The mode preference could not be saved to this device.')); },
      request(thread, init) {
        if (getApiOrigin() !== origin) throw new Error('The Assistant server changed. Open the conversation again.');
        return apiFetch(`/api/v1/agent/threads/${encodeURIComponent(thread)}/execution-policy${init ? '' : `?client_id=${encodeURIComponent(id)}`}`, init);
      },
    });
  }, []);
  useEffect(() => {
    let mounted = true;
    preferenceReady ??= loadAssistantMode().then(raw => { if (raw === 'read_only') preference = 'read_only'; });
    void preferenceReady.then(async () => {
      if (!mounted) return;
      if (preference === 'read_only') await session.select({ mode: 'read_only', threadId: '', presentation: 'compact' });
      if (mounted) setReady(true);
    }).catch(() => { if (mounted) setError('The saved Assistant mode could not be read. Reopen Assistant before sending.'); });
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') session.leaveInteractive(); });
    return () => { mounted = false; subscription.remove(); session.leaveInteractive(); };
  }, [session]);
  const state = useSyncExternalStore(session.subscribe, session.read, session.read);
  useEffect(() => {
    const expiry = state.policy?.grant?.expires_at;
    if (!expiry) return;
    const timer = setTimeout(() => session.leaveInteractive(), Math.max(0, Date.parse(expiry) - Date.now()));
    return () => clearTimeout(timer);
  }, [session, state.policy?.grant?.expires_at]);
  const value = useMemo(() => ({ session, ready, error }), [session, ready, error]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAssistantExecutionSession() { return useContext(Context).session; }
export function useAssistantExecution() {
  const context = useContext(Context);
  const state = useSyncExternalStore(context.session.subscribe, context.session.read, context.session.read);
  return { ...context, state };
}
