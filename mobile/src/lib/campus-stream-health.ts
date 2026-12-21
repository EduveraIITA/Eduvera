/** Per-session transport health. The lease expires even if a browser's
 * elected stream-owning tab exits without sending a final message. Server
 * proof is renewed by its bounded delivery-health heartbeat. */
const leaseMs = 45_000;
type Subscription = { healthy: boolean; timer?: ReturnType<typeof setTimeout>; listeners: Set<() => void> };
const states = new Map<string, Subscription>();

function state(scope: string) {
  let current = states.get(scope);
  if (!current) {
    current = { healthy: false, listeners: new Set() };
    states.set(scope, current);
  }
  return current;
}
export function campusStreamHealthy(scope: string): boolean {
  return states.get(scope)?.healthy ?? false;
}
export function subscribeCampusStreamHealth(scope: string, listener: () => void): () => void {
  const current = state(scope);
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
    if (!current.listeners.size && !current.timer) states.delete(scope);
  };
}
export function setCampusStreamHealthy(scope: string, healthy: boolean) {
  if (!healthy && !states.has(scope)) return;
  const current = state(scope);
  if (current.timer) clearTimeout(current.timer);
  current.timer = healthy ? setTimeout(() => setCampusStreamHealthy(scope, false), leaseMs) : undefined;
  if (current.healthy !== healthy) {
    current.healthy = healthy;
    current.listeners.forEach(listener => listener());
  }
  if (!current.listeners.size && !current.timer) states.delete(scope);
}
