import { useEffect, useRef } from 'react';
import { useSession } from '../auth/SessionProvider';

export type CampusLiveSignal = { targets: readonly string[] | null; invalidatedPassId?: string };
const listeners = new Map<string, Set<(signal: CampusLiveSignal) => void>>();
const invalidatedPasses=new Map<string,Set<string>>();

export function campusPassWasInvalidated(scope:string,passId:string|undefined):boolean {
  return !!passId && invalidatedPasses.get(scope)?.has(passId)===true;
}

export function publishCampusLiveSignal(scope: string, signal: CampusLiveSignal) {
  if(signal.invalidatedPassId){
    const ids=invalidatedPasses.get(scope)??new Set<string>();
    ids.add(signal.invalidatedPassId);
    // Only neutral generation IDs are retained for the request/response race.
    if(ids.size>512)ids.delete(ids.values().next().value!);
    invalidatedPasses.set(scope,ids);
  }
  listeners.get(scope)?.forEach(listener => listener(signal));
}

/** Imperative operations such as a pending checkout and a private QR use
 * the same authorized event hints as cached owner queries. */
export function clearCampusLiveScope(scope:string) { invalidatedPasses.delete(scope); }

export function useCampusLiveSignal(handler: (signal: CampusLiveSignal) => void) {
  const { scopeKey } = useSession();
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const callback = (signal: CampusLiveSignal) => latest.current(signal);
    const current = listeners.get(scopeKey) ?? new Set();
    listeners.set(scopeKey, current);
    current.add(callback);
    return () => {
      current.delete(callback);
      if (!current.size) listeners.delete(scopeKey);
    };
  }, [scopeKey]);
}
