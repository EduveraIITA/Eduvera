import { useEffect, useRef, useState } from 'react';
import { AppState, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from './SessionProvider';
import { Button, Field, Notice } from '../ui/components';
import { useTheme } from '../ui/theme';
import { getApiOrigin, setApiOrigin } from '../lib/api';
import { ApiError } from '../lib/api-client';
import { confirmPasswordReset, requestPasswordReset } from './account-ceremonies';
import { accountActionToken, confirmedPasswordReset, passwordResetInput, passwordResetRequestFeedback } from './account-recovery';
import { accountMailLinks } from './account-mail-link';
import { createPublicFormLease, type PublicFormState } from './public-form-operation';
import { safeAccountReturnTarget } from './account-return';
import { Glass } from '../ui/Glass';
import { Link, useIsFocused, useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { GoogleSignInButton } from './GoogleSignInButton';
import { CAMPUS_WEB_ORIGIN, SALES_DEMO_LOGIN_URL, SALES_DEMO_ORIGIN } from './sales-demo-origin';
import { salesDemoEntryOrigin } from './sales-demo-auth';
import { SalesPinFlow } from './SalesPinFlow';

type Mode = 'login' | 'register' | 'recovery' | 'reset';
export function LoginScreen({ resetToken, resetContinuation, initialMode = 'login' }: { resetToken?: string; resetContinuation?: string; initialMode?: Exclude<Mode, 'reset'> }) {
  const session = useSession(), { login, googleLogin, register, completeMfa, error: sessionError, logout } = session;
  const { colors, dark } = useTheme();
  const router = useRouter();
  const focused = useIsFocused(), pathname = usePathname(), params = useLocalSearchParams<{ next?: string; google_return?: string }>();
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : initialMode);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState(''), [recoveryUnknown, setRecoveryUnknown] = useState(false);
  const [resetDone, setResetDone] = useState(false);
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'warning' | 'danger'>('danger');
  const [serverOpen, setServerOpen] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [server, setServer] = useState(getApiOrigin());
  const [pinBusy, setPinBusy] = useState(false);
  const [manualDemo, setManualDemo] = useState<{ key: string; reason: 'manual' | 'unavailable' } | null>(null);
  const canOpenSalesDemo = Platform.OS === 'web' && getApiOrigin() === CAMPUS_WEB_ORIGIN
    && session.status === 'anonymous' && !sessionError && !busy && initialMode === 'login' && mode === 'login'
    && !challenge && !resetToken && !resetContinuation && !params.next && !params.google_return
    && (pathname === '/' || pathname === '/login');
  const signInServer = Platform.OS === 'web' ? undefined : session.signInServer;
  const salesDemo = signInServer?.selected === 'sales-demo' || getApiOrigin() === SALES_DEMO_ORIGIN;
  const hasReturnTarget = Boolean(params.next || params.google_return);
  const canSelectServer = Boolean(signInServer && session.status === 'anonymous' && !sessionError
    && initialMode === 'login' && mode === 'login' && !challenge && !resetToken && !resetContinuation && !hasReturnTarget
    && (pathname === '/' || pathname === '/login'));
  const salesEntryBlocked = salesDemo && (mode !== 'login' || Boolean(resetToken || resetContinuation) || hasReturnTarget);
  const pinEntryKey = JSON.stringify([getApiOrigin(), session.scopeKey, pathname, session.status]);
  const manualChoice = manualDemo?.key === pinEntryKey ? manualDemo.reason : null;
  const pinEligible = salesDemoEntryOrigin(getApiOrigin()) && session.status === 'anonymous' && !sessionError
    && initialMode === 'login' && mode === 'login' && !challenge && !resetToken && !resetContinuation && !hasReturnTarget
    && (pathname === '/' || pathname === '/login');
  const showPin = pinEligible && !manualChoice;
  useEffect(() => { setManualDemo(null); setPinBusy(false); }, [pinEntryKey]);
  const mounted = useRef(true), running = useRef(false);
  const presentation = useRef({ focused,mode,challenge,origin: getApiOrigin(),scope: session.scopeKey,pathname,next: params.next });
  presentation.current = { focused,mode,challenge,origin: getApiOrigin(),scope: session.scopeKey,pathname,next: params.next };
  const recoveryIdentity = JSON.stringify([getApiOrigin(),session.scopeKey,session.status,pathname,params.next,mode,resetToken,resetContinuation,identifier,password,confirmation]);
  const recoveryState = useRef<PublicFormState>({ identity: recoveryIdentity,mounted: true,focused,foreground: AppState.currentState === 'active' });
  recoveryState.current = { identity: recoveryIdentity,mounted: mounted.current,focused,foreground: AppState.currentState === 'active' };
  const recoveryLease = useRef(createPublicFormLease(recoveryState.current)); recoveryLease.current.update(recoveryState.current);
  useEffect(() => {
    mounted.current = true; recoveryState.current = { ...recoveryState.current,mounted: true }; recoveryLease.current.update(recoveryState.current);
    const listener = AppState.addEventListener('change', state => { recoveryState.current = { ...recoveryState.current,foreground: state === 'active' }; recoveryLease.current.update(recoveryState.current); });
    return () => { mounted.current = false; recoveryState.current = { ...recoveryState.current,mounted: false }; recoveryLease.current.update(recoveryState.current); listener.remove(); };
  },[]);
  useEffect(() => { setConfirmation(''); setPassword(''); setRecoveryUnknown(false); setResetDone(false); },[resetToken]);
  useEffect(() => { if (params.google_return === 'expired') { setMessage('This Google sign-in return expired or belongs to another attempt. Start sign-in again.'); router.setParams({ google_return: undefined }); } },[params.google_return,router]);
  const resetEmailRequested = mode === 'recovery' && messageTone === 'success' && !!message;
  const canSavePassword = !!resetToken && accountActionToken(resetToken) && !!password && !!confirmation;
  const title = resetDone ? 'Password updated' : resetEmailRequested ? 'Check your email' : challenge ? 'Verify your sign-in' : mode === 'register' ? 'Create your account' : mode === 'recovery' ? 'Reset your password' : mode === 'reset' ? 'Choose a new password' : salesDemo ? 'Sales demo account' : 'Welcome back';
  async function selectSignInServer(target: 'campus' | 'sales-demo') {
    if (!canSelectServer || !signInServer || target === signInServer.selected || running.current || pinBusy || !focused) return;
    running.current = true;
    setBusy(true); setIdentifier(''); setPassword(''); setConfirmation(''); setChallenge(null); setCode('');
    setRecoveryUnknown(false); setResetDone(false); setMessage(''); setMessageTone('danger'); setServerOpen(false);
    try {
      await signInServer.select(target);
      if (mounted.current) setServer(getApiOrigin());
    } catch (error) {
      if (mounted.current) setMessage(error instanceof Error ? error.message : 'Could not switch sign-in servers. Try again.');
    } finally { running.current = false; if (mounted.current) setBusy(false); }
  }
  async function submit() {
    if (running.current || !focused || salesEntryBlocked || recoveryUnknown && (mode === 'recovery' || mode === 'reset')) return; running.current = true;
    setMessage(''); setMessageTone('danger'); setBusy(true);
    let assertRecovery: (() => void) | undefined, recoverySent = false;
    const sourceIdentity = recoveryIdentity;
    try {
      if (challenge) await completeMfa(challenge, code.trim());
      else if (mode === 'register') await register(identifier, password);
      else if (mode === 'recovery') {
        assertRecovery = recoveryLease.current.capture();
        const response = await requestPasswordReset(identifier, { assertCurrent: assertRecovery }); assertRecovery();
        const feedback = passwordResetRequestFeedback(response); setMessageTone(feedback.tone); setMessage(feedback.message);
      } else if (mode === 'reset') {
        const input = passwordResetInput(resetToken ?? '',password,confirmation);
        assertRecovery = recoveryLease.current.capture();
        const result = await confirmPasswordReset(input.token,input.password,{ assertCurrent: assertRecovery,onDispatch: () => { recoverySent = true; } }); assertRecovery(); confirmedPasswordReset(result);
        if (resetContinuation) accountMailLinks.remove(resetContinuation);
        setResetDone(true); setPassword(''); setConfirmation('');
      } else setChallenge(await login(identifier, password));
    } catch (error) {
      if (recoverySent && recoveryState.current.identity === sourceIdentity && (!(error instanceof ApiError) || error.status >= 500 || error.status === 408)) setRecoveryUnknown(true);
      try { assertRecovery?.(); if (mounted.current) {
        const fields = error instanceof ApiError && error.details && typeof error.details === 'object' ? (error.details as { error?: { fields?: { password?: unknown } } }).error?.fields : undefined;
        const rules = Array.isArray(fields?.password) ? fields.password.filter((rule): rule is string => typeof rule === 'string') : [];
        setMessage([error instanceof Error ? error.message : 'We could not complete this request.', ...rules].join('\n'));
      } } catch { /* A departed account/form never receives a proof result. */ }
    }
    finally { running.current = false; if (mounted.current) setBusy(false); }
  }
  async function google(credential?: string) {
    if (running.current || !focused || salesDemo || challenge || !['login','register'].includes(mode)) return;
    running.current = true; setMessage(''); setMessageTone('danger'); setBusy(true);
    const source = { ...presentation.current };
    const assertCurrent = () => {
      const current = presentation.current;
      if (!mounted.current || !current.focused || current.origin !== source.origin || current.scope !== source.scope || current.pathname !== source.pathname || current.next !== source.next || current.mode !== source.mode || current.challenge !== source.challenge) throw new Error('Your sign-in screen changed. Start Google sign-in again.');
    };
    try {
      assertCurrent(); const result = await googleLogin(credential,{ returnHref: pathname,assertCurrent });
      if (mounted.current) setChallenge(result);
    } catch (cause) { if (mounted.current && presentation.current.focused) setMessage(cause instanceof Error ? cause.message : 'Google sign-in could not be confirmed. Start again.'); }
    finally { running.current = false; if (mounted.current) setBusy(false); }
  }
  function changeMode(next: Mode) { if (running.current || salesDemo && next !== 'login') return; setMode(next); setServerOpen(false); setPasswordVisible(false); setMessage(''); setPassword(''); setConfirmation(''); setRecoveryUnknown(false); setResetDone(false); setChallenge(null); setCode('');
    if (Platform.OS === 'web' && next !== 'reset') {
      const target = next === 'register' ? '/signup' : next === 'recovery' ? '/forgot-password' : '/login';
      const continuation = safeAccountReturnTarget(params.next);
      if (pathname !== target) router.replace((continuation ? target + '?next=' + encodeURIComponent(continuation) : target) as never);
    }
  }
  function leaveAccountForm() {
    if (mode === 'reset') signInAfterReset();
    else if (initialMode === 'recovery') {
      const continuation = safeAccountReturnTarget(params.next);
      router.replace((continuation ? '/login?next=' + encodeURIComponent(continuation) : '/login') as never);
    }
    else changeMode(mode === 'login' && !challenge ? 'register' : 'login');
  }
  function signInAfterReset() {
    if (running.current) return;
    const next = safeAccountReturnTarget(params.next);
    // Reset may have revoked a previously signed-in session. Start the owning
    // recheck before entering AuthEntryScreen; its loading/error states prevent
    // a stale local account from skipping the canonical sign-in boundary.
    void session.refresh().catch(() => {});
    router.replace((next ? `/login?next=${encodeURIComponent(next)}` : '/login') as never);
  }
  // This screen's outer safe area owns the system edges. Let the native scroll
  // view measure keyboard overlap in window coordinates; a KeyboardAvoidingView
  // inside the padded safe area otherwise misses that frame's top offset.
  return <SafeAreaView style={{ flex: 1, minHeight: 0, backgroundColor: colors.canvas }}>
    <ScrollView style={styles.viewport} keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} automaticallyAdjustContentInsets={false} contentInsetAdjustmentBehavior="never" contentContainerStyle={styles.scroll}>
      <View style={styles.form}>
        <Image source={dark ? require('../../assets/wordmark-dark.png') : require('../../assets/wordmark-light.png')} accessibilityLabel="ThatCampus" style={styles.wordmark} resizeMode="contain" />
        {salesEntryBlocked ? <>
          <Text accessibilityRole="header" aria-level={1} style={[styles.title, { color: colors.ink }]}>Use your ThatCampus account</Text>
          <Text style={[styles.description, { color: colors.muted }]}>Account links and registration are available on ThatCampus. {session.status === 'authenticated' ? 'Sign out of the sales demo to switch accounts.' : 'Return to sign-in and select ThatCampus.'}</Text>
          <Button title={session.status === 'authenticated' ? 'Return to your account' : 'Back to sign in'} onPress={() => router.replace('/login')} />
        </> : <>
        {!showPin ? <Text accessibilityRole="header" aria-level={1} style={[styles.title, { color: colors.ink }]}>{title}</Text> : null}
        {canOpenSalesDemo ? <View style={styles.serverChoice}>
          <Text style={[styles.serverLabel, { color: colors.ink }]}>Sign in to</Text>
          <View style={[styles.serverOptions, { backgroundColor: colors.row }]}>
            <View style={[styles.serverOption, { backgroundColor: dark ? colors.border : colors.surface }]}>
              <Text style={[styles.serverOptionLabel, { color: colors.link }]}>ThatCampus</Text>
            </View>
            <Link href={SALES_DEMO_LOGIN_URL} asChild>
              <Pressable accessibilityRole="link" style={styles.serverOption}>
                <Text style={[styles.serverOptionLabel, { color: colors.muted }]}>Sales demo</Text>
              </Pressable>
            </Link>
          </View>
        </View> : null}
        {canSelectServer && signInServer ? <View style={styles.serverChoice}>
          <Text style={[styles.serverLabel, { color: colors.ink }]}>Sign in to</Text>
          <View style={[styles.serverOptions, { backgroundColor: colors.row }]}>
            {([{ value: 'campus', label: 'ThatCampus' }, { value: 'sales-demo', label: 'Sales demo' }] as const).map(option => {
              const selected = option.value === signInServer.selected;
              return <Pressable key={option.value} accessibilityRole="button" accessibilityState={{ selected, disabled: busy || pinBusy }} disabled={busy || pinBusy} onPress={() => { void selectSignInServer(option.value); }} style={({ pressed }) => [styles.serverOption, { backgroundColor: selected ? (dark ? colors.border : colors.surface) : 'transparent', opacity: busy || pinBusy || pressed ? .65 : 1 }]}>
                <Text style={[styles.serverOptionLabel, { color: selected ? colors.link : colors.muted }]}>{option.label}</Text>
              </Pressable>;
            })}
          </View>
        </View> : null}
        {showPin ? <>
          <SalesPinFlow key={pinEntryKey} entryKey={pinEntryKey} focused={focused}
            unlock={session.unlockSalesDemo} enter={session.enterSalesDemo} onBusyChange={setPinBusy}
            onManual={() => { setIdentifier(''); setPassword(''); setManualDemo({ key: pinEntryKey, reason: 'manual' }); }}
            onUnavailable={() => setManualDemo({ key: pinEntryKey, reason: 'unavailable' })} />
          {message ? <Notice message={message} tone={messageTone} /> : null}
        </> : <>
        {salesDemo ? <Text style={[styles.serverHint, { color: colors.muted }]}>{challenge ? 'Sales demo account' : 'Use your assigned demo credentials.'}</Text> : null}
        {mode !== 'login' || challenge ? <Text style={[styles.description, { color: colors.muted }]}>{resetDone ? 'Previous sessions are signed out. Sign in with your new password.' : resetEmailRequested ? message : challenge ? 'Enter the code from your authenticator or a recovery code.' : mode === 'register' ? 'Start with what your campus needs today.' : mode === 'recovery' ? 'Enter your account email to receive a reset link.' : mode === 'reset' ? 'Choose a password for your ThatCampus account.' : ''}</Text> : null}
        {resetDone || resetEmailRequested ? null : challenge ? <Field label="Verification or recovery code" placeholder="Enter your code" value={code} onChangeText={setCode} textContentType="oneTimeCode" editable={!busy} /> : <>
          {mode !== 'reset' ? <Field key={`identifier-${signInServer?.selected ?? 'default'}`} label={mode === 'login' ? 'Email or username' : 'Email'} placeholder={mode === 'login' ? 'name@example.com' : 'name@example.com'} value={identifier} onChangeText={value => { if (!running.current) setIdentifier(value); }} keyboardType="email-address" textContentType={salesDemo ? 'none' : 'username'} autoComplete={salesDemo ? 'off' : 'username'} editable={!busy} /> : null}
          {mode !== 'recovery' ? <Field key={`password-${signInServer?.selected ?? 'default'}`} label={mode === 'reset' ? 'New password' : 'Password'} placeholder={mode === 'login' ? 'Enter password' : 'Choose a password'} value={password} onChangeText={value => { if (!running.current) setPassword(value); }} secureTextEntry={!passwordVisible} textContentType={salesDemo ? 'none' : mode === 'login' ? 'password' : 'newPassword'} autoComplete={salesDemo ? 'off' : mode === 'login' ? 'current-password' : 'new-password'} editable={!busy && !recoveryUnknown} maxLength={128} onSubmitEditing={() => { if (mode !== 'reset' && identifier && password) void submit(); }} /> : null}
          {mode !== 'recovery' ? <Pressable accessibilityRole="button" accessibilityLabel={passwordVisible ? 'Hide password' : 'Show password'} onPress={() => setPasswordVisible(value => !value)} style={styles.link}><Text style={{ color: colors.link }}>{passwordVisible ? 'Hide password' : 'Show password'}</Text></Pressable> : null}
          {mode === 'reset' ? <><Text style={{ color: colors.muted,fontSize: 14,lineHeight: 21 }}>Use at least 12 characters with upper- and lowercase letters, a number and a symbol. Resetting signs out previous sessions.</Text><Field label="Confirm password" placeholder="Re-enter your password" value={confirmation} onChangeText={setConfirmation} secureTextEntry textContentType="newPassword" autoComplete="new-password" maxLength={128} editable={!busy && !recoveryUnknown} onSubmitEditing={() => { if (canSavePassword) void submit(); }} /></> : null}
        </>}
        {sessionError ? <><Notice message={sessionError} tone="warning" /><Button title="Retry sign-out" kind="secondary" busy={busy} onPress={() => { setBusy(true); void logout().finally(() => setBusy(false)); }} /></> : null}
        {message && !resetEmailRequested ? <Notice message={message} tone={messageTone} /> : null}
        {recoveryUnknown ? <Notice tone="warning" message="The reset result is unconfirmed. This request has not been repeated. Try signing in with the new password, or request a fresh reset link." /> : null}
        {resetDone ? <Button title="Sign in" onPress={signInAfterReset} /> : resetEmailRequested ? <Button title="Use a different email" kind="secondary" disabled={busy} onPress={() => { setIdentifier(''); setMessage(''); }} /> : <Button title={challenge ? 'Verify and sign in' : mode === 'register' ? 'Create account' : mode === 'recovery' ? 'Send reset link' : mode === 'reset' ? 'Save new password' : 'Sign in'} onPress={() => { void submit(); }} busy={busy} disabled={recoveryUnknown || (challenge ? !code.trim() : mode === 'reset' ? !canSavePassword : !identifier.trim() || (mode !== 'recovery' && !password))} />}
        {mode === 'reset' && !resetDone ? <Pressable accessibilityRole="button" disabled={busy} style={styles.link} onPress={() => router.replace('/forgot-password')}><Text style={{ color: colors.link,fontSize: 15 }}>Request a new reset link</Text></Pressable> : null}
        {!salesDemo && !challenge && (mode === 'login' || mode === 'register') ? <GoogleSignInButton disabled={busy} onCredential={google} /> : null}
        {!salesDemo && mode === 'login' && !challenge ? <Pressable accessibilityRole="button" style={styles.link} onPress={() => changeMode('recovery')}><Text style={{ color: colors.link, fontSize: 15 }}>Forgot your password?</Text></Pressable> : null}
        {!salesDemo && !challenge && mode === 'login' ? <View style={[styles.entryAlternatives, { borderColor: colors.border }]}>
          <Pressable accessibilityRole="button" disabled={busy} style={styles.link} onPress={() => { if (!running.current) router.push('/join'); }}><Text style={[styles.linkText, { color: colors.link }]}>Join with an invitation</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={busy} style={styles.link} onPress={leaveAccountForm}><Text style={[styles.linkText, { color: colors.link }]}>Create an account</Text></Pressable>
        </View> : null}
        {(challenge || mode !== 'login') && !resetDone ? <Glass style={styles.switcher}><Pressable accessibilityRole="button" disabled={busy} style={styles.link} onPress={leaveAccountForm}><Text style={[styles.linkText, { color: colors.ink }]}>{mode === 'recovery' && session.status === 'authenticated' ? 'Back to ThatCampus' : 'Back to sign in'}</Text></Pressable></Glass> : null}
        {pinEligible && manualChoice === 'manual' ? <Pressable accessibilityRole="button" disabled={busy} style={styles.link}
          onPress={() => { setIdentifier(''); setPassword(''); setMessage(''); setManualDemo(null); }}><Text style={[styles.linkText, { color: colors.link }]}>Use sales PIN</Text></Pressable> : null}
        {__DEV__ && !signInServer ? <><Pressable accessibilityRole="button" disabled={busy} style={styles.link} onPress={() => setServerOpen(!serverOpen)}><Text style={{ color: colors.muted, fontSize: 13 }}>Development server</Text></Pressable>{serverOpen ? <><Field label="API server address" value={server} onChangeText={setServer} keyboardType="url" editable={!busy} /><Button title="Use this server" kind="secondary" disabled={busy} onPress={() => { try { setApiOrigin(server); setServerOpen(false); setMessageTone('success'); setMessage('Server address updated.'); } catch (error) { setMessageTone('danger'); setMessage(error instanceof Error ? error.message : 'Enter a valid server address.'); } }} /></> : null}</> : null}
        </>}
        {Platform.OS === 'web' && salesDemo && !challenge && !pinBusy && !busy ? <Link href={`${CAMPUS_WEB_ORIGIN}/login` as never} asChild>
          <Pressable accessibilityRole="link" style={styles.link}><Text style={[styles.linkText, { color: colors.muted }]}>Back to ThatCampus</Text></Pressable>
        </Link> : null}
        </>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({ viewport: { flex: 1, minHeight: 0 }, scroll: { flexGrow: 1, justifyContent: 'center', padding: 20, paddingVertical: 32 }, form: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 12 }, wordmark: { width: 224, height: 52, alignSelf: 'center' }, title: { fontSize: 32, lineHeight: 39, fontWeight: '700', letterSpacing: -0.8, marginTop: 8 }, description: { fontSize: 16, lineHeight: 24, marginBottom: 12 }, serverChoice: { gap: 8 }, serverLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600' }, serverOptions: { flexDirection: 'row', borderRadius: 16, padding: 4, gap: 4 }, serverOption: { flex: 1, minHeight: 44, borderRadius: 12, padding: 8, alignItems: 'center', justifyContent: 'center' }, serverOptionLabel: { fontSize: 15, lineHeight: 21, fontWeight: '600', textAlign: 'center' }, serverHint: { fontSize: 14, lineHeight: 20 }, link: { minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: 8 }, linkText: { fontSize: 15, lineHeight: 21, fontWeight: '600' }, entryAlternatives: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 }, switcher: { borderRadius: 24, padding: 8 } });
