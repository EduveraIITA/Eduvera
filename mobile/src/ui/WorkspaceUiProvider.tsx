import { createContext, useContext, useEffect, useLayoutEffect, useRef, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { useIsFocused, usePathname, useRootNavigationState } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { useSession } from '../auth/SessionProvider';
import { useAssistantExecutionSession } from './AssistantExecutionProvider';
import { useAssistantPresentationState } from './assistant-presentation-context';
import { campusHrefForRoute, focusedCampusRoute, sameCampusHref, type CampusNavigationState } from '../lib/back-policy';
import { createWorkspaceUiController, type WorkspaceUiSurface } from '../lib/workspace-ui-runtime';
export type { WorkspaceUiControl, WorkspaceUiLease, WorkspaceUiSurface } from '../lib/workspace-ui-runtime';

type Controller = ReturnType<typeof createWorkspaceUiController>;
const inactive = createWorkspaceUiController({
  current: () => ({ eligible: false, scope: '', href: '', key: undefined }),
  sameHref: (left, right) => left === right,
  revision: () => '',
});
const Context = createContext<Controller>(inactive);

export function WorkspaceUiProvider({ children }: PropsWithChildren) {
  const session = useSession(), pathname = usePathname(), execution = useAssistantExecutionSession();
  const presentation = useAssistantPresentationState();
  const tree = useRootNavigationState() as CampusNavigationState | undefined;
  const route = focusedCampusRoute(tree);
  const href = route && tree ? campusHrefForRoute(tree, route.key) ?? pathname : pathname;
  const eligible = session.status === 'authenticated' && session.environment.mode === 'live' &&
    !session.environment.unavailable && !!session.schoolId && !session.publicDemo && presentation.active && presentation.mode === 'compact';
  const screen = { eligible, scope: session.scopeKey, href, key: route?.key };
  const latest = useRef(screen);
  latest.current = screen;
  const controller = useRef<Controller | undefined>(undefined);
  controller.current ??= createWorkspaceUiController({
    current: () => {
      const policy = execution.read().policy;
      return { ...latest.current, eligible: latest.current.eligible && execution.permitsInteractive() && AppState.currentState === 'active',
        generation: policy ? JSON.stringify([policy.context_id, policy.revision, policy.client_id, policy.view_session, policy.generation, policy.grant?.id]) : undefined };
    },
    onLeaseLost() { if (!execution.read().pending) execution.leaveInteractive(); },
    sameHref: sameCampusHref,
    revision: randomUUID,
  });
  const runtime = controller.current;
  useLayoutEffect(() => runtime.sync(), [runtime, eligible, session.scopeKey, href, route?.key]);
  useLayoutEffect(() => execution.subscribe(runtime.sync), [execution, runtime]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state !== 'active') runtime.takeOver(); });
    return () => { subscription.remove(); runtime.takeOver(); };
  }, [runtime]);
  const exposed = useRef<Controller | undefined>(undefined);
  exposed.current ??= { ...runtime, takeOver() { execution.leaveInteractive(); runtime.takeOver(); } };
  return <Context.Provider value={exposed.current}>{children}</Context.Provider>;
}

export function useWorkspaceUi() { return useContext(Context); }

export function useWorkspaceUiNavigator(
  navigate: Parameters<Controller['registerNavigator']>[0],
  admitsOpen: NonNullable<Parameters<Controller['registerNavigator']>[1]>,
  catalogue: NonNullable<Parameters<Controller['registerNavigator']>[2]>,
) {
  const { registerNavigator } = useWorkspaceUi(), latest = useRef({ admitsOpen, catalogue });
  latest.current = { admitsOpen, catalogue };
  useLayoutEffect(() => registerNavigator(navigate, (feature, href) => latest.current.admitsOpen(feature, href),
    () => latest.current.catalogue()), [registerNavigator, navigate]);
}

export function useWorkspaceUiSurface(surface: WorkspaceUiSurface | (() => WorkspaceUiSurface | undefined) | undefined) {
  const { registerSurface, refreshSurface } = useWorkspaceUi();
  const focused = useIsFocused();
  const latest = useRef<{ surface: typeof surface; focused: boolean }>({ surface: undefined, focused: false });
  useLayoutEffect(() => { latest.current = { surface, focused }; refreshSurface(); });
  useLayoutEffect(() => registerSurface(() => {
    const current = latest.current;
    if (!current.focused) return;
    return typeof current.surface === 'function' ? current.surface() : current.surface;
  }), [registerSurface]);
}
