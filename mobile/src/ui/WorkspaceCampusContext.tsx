import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { committedWorkspaceCampus, workspaceCampusContextKey, workspaceCampusFollowsShared, workspaceCampusForView, type WorkspaceCampusChoice } from '../lib/workspace-campus-context';

type CampusContext = {
  campusId: string | undefined;
  resourceManagement: boolean;
  beginSelection(campusId: string): string | undefined;
};

const Context = createContext<CampusContext | null>(null);

export function WorkspaceCampusProvider({ href, campuses, resourceManagement, children }: {
  href: string;
  campuses: readonly WorkspaceCampusChoice[];
  resourceManagement: boolean;
  children: ReactNode;
}) {
  const [choice, setChoice] = useState<string>();
  const nextMarker = useRef(0);
  const pending = useRef<{ marker: string; campusId: string } | null>(null);
  // A selector request only becomes shared after the router has committed it.
  // A declined exit guard never replaces the selection outside that editor.
  useLayoutEffect(() => {
    if (!pending.current) return;
    const confirmed = committedWorkspaceCampus(href, pending.current, campuses);
    if (confirmed === undefined) return;
    pending.current = null;
    setChoice(confirmed);
  }, [href, campuses]);
  const beginSelection = useCallback((campusId: string) => {
    if (campusId && !campuses.some(campus => campus.id === campusId)) return undefined;
    const marker = String(++nextMarker.current);
    pending.current = { marker, campusId };
    return marker;
  }, [campuses]);
  const committed = pending.current ? committedWorkspaceCampus(href, pending.current, campuses) : undefined;
  const effectiveChoice = committed ?? choice;
  const usableChoice = effectiveChoice === '' || campuses.some(campus => campus.id === effectiveChoice) ? effectiveChoice : undefined;
  const value = useMemo(() => ({ campusId: usableChoice, resourceManagement, beginSelection }), [usableChoice, resourceManagement, beginSelection]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWorkspaceCampusView(params: URLSearchParams, inheritance: boolean | 'resources' = true) {
  const context = useContext(Context);
  const canInherit = inheritance === 'resources' ? context?.resourceManagement === true : inheritance;
  const campusId = workspaceCampusForView(params, context?.campusId, canInherit);
  const followsShared = canInherit && workspaceCampusFollowsShared(params);
  return {
    campusId,
    followsShared,
    selectCampus(id: string) {
      const scope = { campus_id: id || undefined, [workspaceCampusContextKey]: undefined as string | undefined };
      if (canInherit) scope[workspaceCampusContextKey] = context?.beginSelection(id);
      return scope;
    },
  };
}
