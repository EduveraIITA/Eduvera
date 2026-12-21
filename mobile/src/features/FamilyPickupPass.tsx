import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import type { FamilyDeparture } from '../../../packages/contracts/src/wire/features/departure/api';
import { apiFetch } from '../lib/api';
import { readGateIssuedPass, type GateIssuedPass } from '../lib/gate-management';
import { useCampusTransportHealthy } from '../lib/query';
import { campusPassWasInvalidated, useCampusLiveSignal } from '../lib/campus-live-signals';
import { useOperationClock } from '../lib/use-operation-clock';
import { useSession } from '../auth/SessionProvider';
import { useOperationContext } from '../lib/use-operation-context';
import { Button, Notice, Section } from '../ui/components';
import { PrivateGateQr } from './gate/PrivateGateQr';

type ReadyPickup = NonNullable<FamilyDeparture['pickup_pass']>;

export function readyGuardianPickup(data: FamilyDeparture, schoolId: string): ReadyPickup | null {
  const plan = data.plan, pickup = data.pickup_pass;
  return data.student.school_id === schoolId && data.can_request && data.policy.enabled &&
    data.policy.enabled_modes.includes('guardian_pickup') && data.local_date === data.service_date &&
    !!plan && plan.service_date === data.service_date && plan.mode === 'guardian_pickup' && plan.state === 'ready' &&
    !!pickup && pickup.plan_id === plan.id && pickup.plan_revision === plan.revision ? pickup : null;
}

type Props = {
  schoolId: string; student: FamilyDeparture['student']; pickup: ReadyPickup; blocked: boolean;
  refresh(): Promise<FamilyDeparture | undefined>;
};

export function FamilyPickupPass({ schoolId, student, pickup, blocked, refresh }: Props) {
  const {scopeKey}=useSession();
  const source = `family-pickup:${student.id}:${pickup.plan_id}:${pickup.plan_revision}`;
  const capture = useOperationContext(source), clock = useOperationClock(source), focused = useIsFocused();
  const active = useRef(0), inFlight = useRef(false), refetch = useRef(refresh);
  refetch.current = refresh;
  const [pass, setPass] = useState<GateIssuedPass | null>(null);
  const expiresAtMonotonic = useRef(0);
  const transportHealthy = useCampusTransportHealthy();
  const [replacing, setReplacing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const hidePass = () => { active.current++; setPass(null); };
  useEffect(() => {
    if (!focused || blocked) hidePass();
  }, [focused,blocked,source]);
  useCampusLiveSignal(signal=>{
    if (!pass) return;
    if (signal.targets===null || (signal.invalidatedPassId && signal.invalidatedPassId===pass.pass_id)) { hidePass(); return; }
    // A change to an unrelated arrangement must not close the current QR.
    if (!signal.targets.includes('departure')) return;
    const generation=active.current;
    void refetch.current().then(current=>{
      if(generation===active.current && (!current || current.student.id!==student.id ||
        readyGuardianPickup(current,schoolId)?.plan_id!==pickup.plan_id ||
        current.pickup_pass?.plan_revision!==pickup.plan_revision)) hidePass();
    }).catch(()=>{if(generation===active.current)hidePass();});
  });
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state !== 'active') hidePass();
    });
    return () => { active.current++; subscription.remove(); };
  }, []);
  useEffect(() => {
    if (!pass || !focused || !foreground) return;
    let disposed = false;
    const refreshPass = async () => {
      try {
        const assertCurrent = capture(), now = await clock.read();
        assertCurrent();
        if (Date.parse(now) >= Date.parse(pass.expires_at)) { if (!disposed) hidePass(); return; }
        const current = await refetch.current(); assertCurrent();
        if (!current || current.student.id !== student.id || readyGuardianPickup(current, schoolId)?.plan_id !== pickup.plan_id ||
            current.pickup_pass?.plan_revision !== pickup.plan_revision) {
          if (!disposed) hidePass();
        }
      } catch { if (!disposed) hidePass(); }
    };
    const timer = transportHealthy && pass.pass_id ? undefined : setInterval(() => void refreshPass(), 10_000);
    const expiryTimer = setTimeout(hidePass, Math.max(0,expiresAtMonotonic.current-performance.now()));
    return () => { disposed = true; clearInterval(timer); clearTimeout(expiryTimer); };
  }, [pass, focused, foreground, capture, clock.read, student.id, schoolId, pickup.plan_id, pickup.plan_revision, transportHealthy]);

  async function showPass() {
    if (blocked || inFlight.current || !foreground || !focused) return;
    inFlight.current = true;
    const generation = ++active.current;
    setBusy(true); setError(''); setPass(null);
    try {
      const assertCurrent = capture(), now = await clock.read();
      assertCurrent();
      if (generation !== active.current) return;
      setReplacing(true);
      const value = await apiFetch<GateIssuedPass & {student_id:string;plan_id:string;plan_revision:number}>(
        `/api/v1/gate/schools/${encodeURIComponent(schoolId)}/family-pickup-pass/`,
        { method: 'POST', body: JSON.stringify({ student_id: student.id, plan_id: pickup.plan_id, expected_revision: pickup.plan_revision }) });
      assertCurrent();
      if (generation !== active.current) return;
      if (value.student_id !== student.id || value.plan_id !== pickup.plan_id || value.plan_revision !== pickup.plan_revision)
        throw new Error('The campus did not confirm this exact pickup.');
      const confirmed = readGateIssuedPass(value, 'pickup', `${student.first_name} ${student.last_name}`.trim(), now);
      expiresAtMonotonic.current = performance.now() + Math.min(15 * 60_000, Date.parse(confirmed.expires_at) - Date.parse(now));
      if(!campusPassWasInvalidated(scopeKey,confirmed.pass_id))setPass(confirmed);
    } catch (cause) {
      if (generation === active.current) setError(cause instanceof Error ? cause.message : 'The pickup QR could not be opened.');
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }

  return <Section title="Pickup pass">
    {pass && focused && foreground ? <>
      <PrivateGateQr pass={pass} />
      <Notice message={`Show this QR at the gate before ${new Date(pass.expires_at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}. Staff will verify your identity before recording the handover.`} />
      <Button title="Hide pickup QR" kind="secondary" onPress={hidePass} />
    </> : <>
      {error ? <Notice tone="warning" message={error} /> : null}
      <Notice message={replacing ? 'Opening another pickup QR replaces the previous one for this arrangement.' : 'Show a one-time QR when you arrive to collect this learner.'} />
      <Button title={replacing ? 'Replace pickup QR' : 'Show pickup QR'} kind="secondary" busy={busy} disabled={blocked || !foreground}
        onPress={() => void showPass()} />
    </>}
  </Section>;
}
