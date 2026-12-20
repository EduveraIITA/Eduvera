import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { apiFetch } from '../lib/api';
import { ApiError, BrowserCookieUnavailableError } from '../lib/api-client';
import { Button, Field, Notice } from '../ui/components';
import { Icon } from '../ui/Icon';
import { useTheme } from '../ui/theme';
import { createPublicFormLease, type PublicFormState } from './public-form-operation';
import { salesPinInput, salesDemoRoleLabels, type SalesDemoAccount, type SalesDemoId, type SalesDemoOption, type SalesDemoSelection, type SalesDemoUnlock } from './sales-demo-auth';

interface SalesPinFlowProps {
  entryKey: string;
  focused: boolean;
  unlock: (pin: string, assertCurrent: () => void) => Promise<SalesDemoUnlock>;
  enter: (selection: SalesDemoSelection, assertCurrent: () => void) => Promise<void>;
  onManual: () => void;
  onUnavailable: () => void;
  onBusyChange: (value: boolean) => void;
}
const demoIcon: Record<SalesDemoId, string> = { coaching: 'learning', school: 'classes', engineering: 'building' };

function failure(cause: unknown, stage: 'pin' | 'account'): string {
  if (cause instanceof BrowserCookieUnavailableError) return 'Your browser is blocking or could not store the secure sign-in cookie. Allow cookies for this site, reload the page and try again.';
  if (cause instanceof ApiError) {
    const envelope = (cause.details as { error?: { code?: unknown; fields?: { attempts_remaining?: unknown; retry_after_seconds?: unknown } } } | undefined)?.error;
    if (cause.status === 429) {
      if (stage !== 'pin') return 'Too many attempts. Wait a little before trying again.';
      const seconds = envelope?.fields?.retry_after_seconds;
      if (envelope?.code === 'sales_pin_locked' && typeof seconds === 'number' && Number.isSafeInteger(seconds) && seconds > 0) {
        const minutes = Math.ceil(seconds / 60);
        return `Too many PIN attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
      }
      return 'Too many PIN attempts. Try again later.';
    }
    if (cause.status === 401 || cause.status === 403) {
      if (stage !== 'pin') return 'This demo selection is no longer available. Enter your PIN again.';
      const remaining = envelope?.fields?.attempts_remaining;
      if (cause.status === 401 && typeof remaining === 'number' && Number.isSafeInteger(remaining) && remaining > 0 && remaining <= 2) {
        return `The PIN did not match. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`;
      }
      return 'The PIN did not match. Try again.';
    }
    if (cause.status === 404) return 'PIN sign-in is currently unavailable. You can use an assigned account.';
  }
  return stage === 'pin' ? 'The demo could not be unlocked. Try again.' : 'The sign-in could not be confirmed. Enter your PIN again.';
}

export function SalesPinFlow({ entryKey, focused, unlock, enter, onManual, onUnavailable, onBusyChange }: SalesPinFlowProps) {
  const { colors } = useTheme();
  const [config, setConfig] = useState<'checking' | 'enabled' | 'unreachable'>('checking');
  const [pin, setPin] = useState('');
  const [demos, setDemos] = useState<SalesDemoOption[] | null>(null);
  const [selectedId, setSelectedId] = useState<SalesDemoId | null>(null);
  const [busy, setBusy] = useState<'unlock' | 'account' | null>(null);
  const [message, setMessage] = useState('');
  const grant = useRef<{ token: string; expiresAt: number } | null>(null);
  const attempt = useRef(0), running = useRef(false);
  const mounted = useRef(true), form = useRef<PublicFormState>({ identity: entryKey, mounted: true, focused, foreground: AppState.currentState === 'active' || AppState.currentState === null });
  form.current = { ...form.current, identity: entryKey, mounted: mounted.current, focused };
  const lease = useRef(createPublicFormLease(form.current)); lease.current.update(form.current);
  const unavailable = useRef(onUnavailable); unavailable.current = onUnavailable;

  function clear(message = '') {
    attempt.current++;
    running.current = false;
    grant.current = null;
    setPin(''); setDemos(null); setSelectedId(null); setBusy(null); setMessage(message);
  }
  useEffect(() => {
    mounted.current = true; form.current = { ...form.current, mounted: true }; lease.current.update(form.current);
    const subscription = AppState.addEventListener('change', state => {
      form.current = { ...form.current, foreground: state === 'active' }; lease.current.update(form.current);
      if (state !== 'active') clear();
    });
    return () => {
      mounted.current = false; form.current = { ...form.current, mounted: false }; lease.current.update(form.current);
      grant.current = null; attempt.current++; subscription.remove(); onBusyChange(false);
    };
  }, [onBusyChange]);
  useEffect(() => { if (!focused) clear(); }, [focused]);
  useEffect(() => { onBusyChange(busy !== null); }, [busy, onBusyChange]);

  useEffect(() => {
    let active = true;
    if (config !== 'checking') return;
    void apiFetch<{ enabled: boolean }>('/api/v1/auth/sales-demo-config/').then(response => {
      if (!active) return;
      if (response.enabled === true) setConfig('enabled');
      else if (response.enabled === false) unavailable.current();
      else setConfig('unreachable');
    }).catch(cause => {
      if (!active) return;
      if (cause instanceof ApiError && cause.status === 404) unavailable.current();
      else setConfig('unreachable');
    });
    return () => { active = false; };
  }, [config, entryKey]);

  useEffect(() => {
    const current = grant.current;
    if (!demos || !current) return;
    const timer = setTimeout(() => {
      if (grant.current === current) clear('Your PIN session expired. Enter it again.');
    }, Math.max(0, current.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [demos]);

  async function submitPin() {
    if (running.current || !/^[0-9]{4}$/.test(pin)) return;
    let assertCurrent: () => void;
    try { assertCurrent = lease.current.capture(); } catch { return; }
    const sent = pin, operation = ++attempt.current;
    running.current = true; setPin(''); setBusy('unlock'); setMessage('');
    try {
      const response = await unlock(sent, assertCurrent); assertCurrent();
      if (attempt.current !== operation) return;
      grant.current = { token: response.grant, expiresAt: Date.parse(response.expires_at) };
      setDemos(response.demos); setSelectedId(null);
    } catch (cause) {
      if (attempt.current === operation) {
        try { assertCurrent(); setMessage(failure(cause, 'pin')); } catch { /* A departed form cannot show a result. */ }
      }
    } finally {
      if (attempt.current === operation) { running.current = false; setBusy(null); }
    }
  }

  async function selectAccount(demo: SalesDemoOption, account: SalesDemoAccount) {
    if (running.current) return;
    const current = grant.current;
    if (!current || current.expiresAt <= Date.now()) { clear('Your PIN session expired. Enter it again.'); return; }
    let assertCurrent: () => void;
    try { assertCurrent = lease.current.capture(); } catch { return; }
    const operation = ++attempt.current;
    // Discard the grant when submitting the selected account. Never retain it
    // for an automatic retry after a lost or rejected sign-in response.
    grant.current = null;
    running.current = true; setBusy('account'); setMessage('');
    try {
      await enter({ grant: current.token, demo_id: demo.id, account_id: account.id }, assertCurrent);
    } catch (cause) {
      if (attempt.current === operation) {
        try { assertCurrent(); clear(failure(cause, 'account')); } catch { /* A departed form cannot show a result. */ }
      }
    } finally {
      if (attempt.current === operation) { running.current = false; setBusy(null); }
    }
  }

  const selected = demos?.find(demo => demo.id === selectedId);
  const manual = () => { clear(); onManual(); };
  const heading = selected ? 'Choose an account' : demos ? 'Choose a demo' : 'Sales demo';
  return <View style={styles.content}>
    <Text accessibilityRole="header" aria-level={1} style={[styles.title, { color: colors.ink }]}>{heading}</Text>
    {config === 'checking' ? <Button title="Checking demo access" kind="secondary" busy onPress={() => {}} /> :
      config === 'unreachable' ? <>
        <Notice tone="warning" message="PIN sign-in could not be loaded. Try again or use your assigned account." />
        <Button title="Try again" onPress={() => setConfig('checking')} />
      </> : selected ? <>
        <Pressable accessibilityRole="button" disabled={!!busy} onPress={() => setSelectedId(null)} style={styles.back}>
          <Icon name="back" size={18} /><Text style={[styles.linkText, { color: colors.link }]}>All demos</Text>
        </Pressable>
        <Text style={[styles.description, { color: colors.muted }]}>{selected.label}</Text>
        <View style={[styles.list, { backgroundColor: colors.row }]}>
          {selected.accounts.map((account, index) => {
            const roleLabel = salesDemoRoleLabels[account.role];
            const showRole = account.label.trim().toLowerCase() !== roleLabel.toLowerCase();
            return <Pressable key={account.id} accessibilityRole="button"
              accessibilityLabel={showRole ? `${account.label}, ${roleLabel}` : account.label} accessibilityState={{ disabled: !!busy, busy: busy === 'account' }}
              disabled={!!busy} onPress={() => { void selectAccount(selected, account); }}
              style={({ pressed }) => [styles.row, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, opacity: pressed || busy ? .65 : 1 }]}>
              <Icon name={account.role === 'student' ? 'classes' : account.role === 'staff' || account.role === 'admin' ? 'staff' : 'person'} size={25} />
              <View style={styles.rowText}><Text style={[styles.rowTitle, { color: colors.ink }]}>{account.label}</Text>
                {showRole ? <Text style={[styles.rowDetail, { color: colors.muted }]}>{roleLabel}</Text> : null}</View>
              <Icon name="chevron" size={18} muted />
            </Pressable>;
          })}
        </View>
        {busy === 'account' ? <Text accessibilityLiveRegion="polite" style={[styles.description, { color: colors.muted }]}>Signing in…</Text> : null}
      </> : demos ? <>
        <Text style={[styles.description, { color: colors.muted }]}>Choose the institution you want to demonstrate.</Text>
        <View style={styles.tiles}>{demos.map(demo => <Pressable key={demo.id} accessibilityRole="button"
          accessibilityLabel={demo.available ? demo.label : `${demo.label}, Coming soon`}
          accessibilityState={{ disabled: !demo.available }} disabled={!demo.available}
          onPress={() => { if (grant.current && grant.current.expiresAt > Date.now()) setSelectedId(demo.id); else clear('Your PIN session expired. Enter it again.'); }}
          style={({ pressed }) => [styles.tile, { backgroundColor: colors.row, opacity: pressed ? .7 : 1 }]}>
          <Icon name={demoIcon[demo.id]} size={32} muted={!demo.available} />
          <View style={styles.rowText}><Text style={[styles.rowTitle, { color: demo.available ? colors.ink : colors.muted }]}>{demo.label}</Text>
            {!demo.available ? <Text style={[styles.rowDetail, { color: colors.muted }]}>Coming soon</Text> : null}</View>
          {demo.available ? <Icon name="chevron" size={18} muted /> : null}
        </Pressable>)}</View>
      </> : <>
        <Text style={[styles.description, { color: colors.muted }]}>Enter your four-digit sales PIN.</Text>
        <Field label="Sales PIN" placeholder="••••" value={pin} onChangeText={value => { if (!running.current) setPin(salesPinInput(value)); }}
          secureTextEntry keyboardType="number-pad" inputMode="numeric" autoComplete="off" textContentType="none"
          maxLength={4} editable={!busy} style={styles.pinField} onSubmitEditing={() => { void submitPin(); }} />
        <Button title="Continue" busy={busy === 'unlock'} disabled={pin.length !== 4} onPress={() => { void submitPin(); }} />
      </>}
    {message ? <Notice tone="warning" message={message} /> : null}
    {demos ? <Pressable accessibilityRole="button" disabled={!!busy} onPress={() => clear()} style={styles.link}><Text style={[styles.linkText, { color: colors.link }]}>Start over</Text></Pressable> : null}
    <Pressable accessibilityRole="button" disabled={!!busy} onPress={manual} style={styles.link}>
      <Text style={[styles.linkText, { color: colors.muted }]}>Use account credentials</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  content: { gap: 12 },
  title: { fontSize: 32, lineHeight: 39, fontWeight: '700', letterSpacing: -0.8, marginTop: 8 },
  description: { fontSize: 16, lineHeight: 24 },
  pinField: { fontSize: 24, minHeight: 64, letterSpacing: 12, textAlign: 'center' },
  tiles: { gap: 10 },
  tile: { flexDirection: 'row', gap: 16, alignItems: 'center', minHeight: 76, padding: 16, borderRadius: 20 },
  list: { borderRadius: 20, overflow: 'hidden', paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 72, paddingVertical: 12 },
  rowText: { flex: 1, minWidth: 0, gap: 4 },
  rowTitle: { fontSize: 17, lineHeight: 23, fontWeight: '600' },
  rowDetail: { fontSize: 14, lineHeight: 20 },
  back: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, minHeight: 44 },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: 8 },
  linkText: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
});
