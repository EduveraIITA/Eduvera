import { supportsWebPush, webPushEnabled, enableWebPush, disableWebPush } from "../lib/web-push-notifications";
import React from 'react';
import { Switch, Text, View } from 'react-native';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, captureApiContext } from '../lib/api';
import { useApi } from '../lib/query';
import { Disclosure } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';
import { parseNotificationPreferences, routineNotificationCategories, type RoutineNotificationCategory } from '../../../packages/contracts/src/notification-preferences';
import { isInternalHref } from '../lib/api-policy';
import { NOTIFICATION_CHROME_PATH } from '../lib/notification-trail';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { Button, Empty, ListGroup, Loading, Notice, Page, Row } from '../ui/components';

type Props = { href: string; onNavigate: (href: string) => void };
type Notification = { id: string; kind: string; title: string; body: string; link: string; metadata?: Record<string, unknown>;
  attention_eligible: boolean; read_at: string | null; created_at: string };
type NotificationPage = { results: Notification[]; unread_count: number; unread_update_count?: number; next_cursor: string | null };
const preferencePath = '/api/v1/notifications/preferences/';
const channelsPath = '/api/v1/notifications/channels/';
type NotificationChannels = { revision:number; in_app:{enabled:boolean}; email:{enabled:boolean;available:boolean;verified:boolean;provider_configured:boolean}; push:{available:boolean;public_key?:string} };
const preferenceLabel: Record<RoutineNotificationCategory, string> = {
  equipment_activity: 'Equipment loans and returns',
  accommodation_activity: 'Accommodation acceptances and moves',
  fee_activity: 'Fee account updates',
  dining_activity: 'Dining service updates',
  repair_activity: 'Verified repair completion',
  feedback_activity: 'Feedback campaign updates',
  announcement_activity: 'Informational announcements',
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function when(value: string) { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date); }

export function NotificationsScreen(props: Props) {
  const { scopeKey } = useSession();
  return <NotificationList key={scopeKey} {...props} />;
}
function NotificationList({ onNavigate }: Props) {
  const { scopeKey, status, environment } = useSession();
  const { colors } = useTheme();
  const client = useQueryClient();
  const marking = React.useRef(false);
  const saving = React.useRef(false);
  const [preferencesOpen, setPreferencesOpen] = React.useState(false);
  const [preferencesBusy, setPreferencesBusy] = React.useState(false);
  const [preferenceError, setPreferenceError] = React.useState('');
  const preferences = useApi<unknown>(preferencesOpen ? preferencePath : null);
  const channels = useApi<NotificationChannels>(preferencesOpen ? channelsPath : null);
  const currentChannels = channels.data && Number.isSafeInteger(channels.data.revision) &&
    typeof channels.data.email?.enabled === 'boolean' && typeof channels.data.email.available === 'boolean'
    && typeof channels.data.email.verified === 'boolean' && typeof channels.data.email.provider_configured === 'boolean'
    && channels.data.in_app?.enabled === true && typeof channels.data.push?.available === 'boolean'
    ? channels.data : undefined;
  const [channelBusy,setChannelBusy]=React.useState(false);
  const [channelError,setChannelError]=React.useState('');
  const [pushEnabled,setPushEnabled]=React.useState(false);
  React.useEffect(()=>{ if(preferencesOpen)void webPushEnabled().then(setPushEnabled).catch(()=>setPushEnabled(false)); },[preferencesOpen]);
  async function savePush(enabled:boolean) {
    if(channelBusy||!currentChannels||environment.mode==='simulation')return;
    setChannelBusy(true);setChannelError('');
    try{
      if(enabled){if(!currentChannels.push.public_key)throw new Error('Push delivery is unavailable.');await enableWebPush(currentChannels.push.public_key);}
      else await disableWebPush();
      setPushEnabled(await webPushEnabled());
    }catch(cause){setChannelError(cause instanceof Error?cause.message:'Device delivery could not be confirmed.');}
    finally{setChannelBusy(false);}
  }
  let confirmed: ReturnType<typeof parseNotificationPreferences> | undefined;
  if (!preferences.isError && preferences.data) {
    try { confirmed = parseNotificationPreferences(preferences.data); } catch { /* An invalid response cannot enable changes. */ }
  }
  const [markingRead, setMarkingRead] = React.useState(false), [markError, setMarkError] = React.useState('');
  const readOnlyPreferences = confirmed?.editable === false;
  const refreshReadState = () => Promise.all([
    client.invalidateQueries({ queryKey: ['campus', scopeKey, 'notifications'] }),
    client.invalidateQueries({ queryKey: ['campus', scopeKey, NOTIFICATION_CHROME_PATH] }),
  ]);
  async function savePreference(category: RoutineNotificationCategory, visible: boolean) {
    if (saving.current || marking.current || !confirmed || readOnlyPreferences || environment.unavailable) return;
    saving.current = true;
    setPreferencesBusy(true);
    setPreferenceError('');
    const expected = routineNotificationCategories.filter(option =>
      option === category ? !visible : confirmed.muted_categories.includes(option));
    let context: ReturnType<typeof captureApiContext> | undefined;
    try {
      context = captureApiContext();
      const result = parseNotificationPreferences(await apiFetch(preferencePath, {
        method: 'PATCH',
        body: JSON.stringify({ expected_revision: confirmed.revision, muted_categories: expected }),
      }));
      context.assertCurrent();
      if (JSON.stringify(result.muted_categories) !== JSON.stringify(expected)) throw new Error('Preference mismatch.');
      await client.cancelQueries({ queryKey: ['campus', scopeKey, preferencePath] });
      context.assertCurrent();
      client.setQueryData(['campus', scopeKey, preferencePath], result);
      void channels.refetch();
      // Start from page one so filtered keyset pages and unread counts agree.
      await Promise.all([
        client.resetQueries({ queryKey: ['campus', scopeKey, 'notifications'], exact: true }),
        client.invalidateQueries({ queryKey: ['campus', scopeKey, NOTIFICATION_CHROME_PATH] }),
      ]);
    } catch {
      try { context?.assertCurrent(); } catch { return; }
      setPreferenceError('The change could not be confirmed. Check the current preferences and try again.');
      // A lost response can still have committed. Reconcile with reads only.
      if (context) await Promise.all([preferences.refetch(), refreshReadState()]);
    } finally {
      saving.current = false;
      setPreferencesBusy(false);
    }
  }
  async function saveEmail(enabled:boolean) {
    if(channelBusy||saving.current||!currentChannels||channels.isError||readOnlyPreferences)return;
    setChannelBusy(true);setChannelError('');
    try{
      const context=captureApiContext();
      const changed=await apiFetch<NotificationChannels>(channelsPath+'email/',{method:'PATCH',
        body:JSON.stringify({expected_revision:currentChannels.revision,enabled})});
      context.assertCurrent();
      if(changed.email.enabled!==enabled)throw new Error('Email delivery was not confirmed.');
      await Promise.all([channels.refetch(),preferences.refetch()]);
    }catch(cause){setChannelError(cause instanceof Error?cause.message:'Email delivery could not be updated.');}
    finally{setChannelBusy(false);}
  }
  async function markInformational() {
    if (marking.current || saving.current) return;
    marking.current = true; setMarkingRead(true); setMarkError('');
    try {
      const context = captureApiContext();
      await apiFetch('/api/v1/notifications/read-informational/', { method: 'POST', body: '{}' });
      context.assertCurrent();
      await refreshReadState();
    } catch {
      setMarkError('Read status could not be refreshed. Try again.');
    } finally {
      marking.current = false; setMarkingRead(false);
    }
  }
  const query = useInfiniteQuery({
    queryKey: ['campus', scopeKey, 'notifications'], initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => apiFetch<NotificationPage>(`/api/v1/notifications/?${new URLSearchParams({ limit: '50', ...(pageParam ? { cursor: pageParam } : {}) })}`, { signal }),
    getNextPageParam: page => page.next_cursor ?? undefined,
    enabled: status === 'authenticated' && !environment.unavailable, retry: false, staleTime: 15_000, refetchOnMount: 'always',
  });
  function open(item: Notification) {
    if (!isInternalHref(item.link)) return;
    const destination = new URL(item.link, 'https://thatcampus.invalid');
    const studentId = item.metadata?.student_id;
    if (typeof studentId === 'string' && uuid.test(studentId) && !destination.searchParams.has('student_id')) destination.searchParams.set('student_id', studentId);
    if (item.attention_eligible) {
      // Only the exact owning screen may acknowledge action-required attention.
      destination.searchParams.set('attention_notification_id', item.id);
    }
    onNavigate(`${destination.pathname}${destination.search}${destination.hash}`);
    if (item.attention_eligible || item.read_at) return;
    // Opening the source is the primary action. A failed informational
    // acknowledgement leaves the item unread and never prevents navigation.
    try {
      const context = captureApiContext();
      void apiFetch(`/api/v1/notifications/${encodeURIComponent(item.id)}/read/`, { method: 'POST', body: '{}' }).then(() => {
        context.assertCurrent();
        return refreshReadState();
      }).catch(() => {});
    } catch { /* The selected account changed before acknowledgement. */ }
  }
  const retained = canRetainScopedRead(query.data, query.error);
  const items = retained ? query.data?.pages.flatMap(page => page.results) ?? [] : [];
  const firstPage = retained ? query.data?.pages[0] : undefined;
  const unread = firstPage?.unread_count;
  const hasUnreadUpdates = typeof firstPage?.unread_update_count === 'number'
    ? firstPage.unread_update_count > 0
    : items.some(item => !item.read_at && !item.attention_eligible);
  const loadEarlier = () => {
    if (!query.hasNextPage || query.isFetchingNextPage || query.isRefetching) return false;
    void query.fetchNextPage({ cancelRefetch: false });
    return true;
  };
  return <Page title="Notifications" subtitle={unread ? `${unread} unread` : undefined} refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    {!environment.unavailable && status === 'authenticated' ? <Disclosure title="Notification preferences"
      expanded={preferencesOpen} onExpandedChange={value => { if (!saving.current) setPreferencesOpen(value); }}>
      {preferencesOpen ? <>
        <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Choose which routine updates appear in your bell. Safety alerts, required acknowledgements and assigned work stay available.</Text>
        {readOnlyPreferences ? <Notice message="Preferences in this finished Simulation are read-only." /> : null}
        {preferences.isPending ? <Loading /> : !confirmed ? <Empty title="Preferences could not load" onRetry={() => void preferences.refetch()} />
          : routineNotificationCategories.map(category => <View key={category} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, minWidth: 0, alignSelf: 'stretch' }}>
            <Text style={{ color: colors.ink, flex: 1, minWidth: 0, flexShrink: 1, fontSize: 16, lineHeight: 24 }}>{preferenceLabel[category]}</Text>
            <Switch style={{ flexShrink: 0 }} accessibilityLabel={preferenceLabel[category]} value={!confirmed.muted_categories.includes(category)}
              disabled={readOnlyPreferences || channelBusy || preferencesBusy || markingRead || preferences.isFetching}
              onValueChange={visible => void savePreference(category,visible)} />
          </View>)}
        {preferenceError ? <Notice tone="warning" message={preferenceError} /> : null}
        <Text accessibilityRole="header" style={{color:colors.ink,fontSize:16,fontWeight:'700',marginTop:10}}>Delivery channels</Text>
        <Text style={{color:colors.muted,fontSize:14}}>In-app notifications are always available.</Text>
        {channels.isPending ? <Loading /> : channels.isError || !currentChannels ? <Empty title="Delivery channels could not load" onRetry={()=>void channels.refetch()} /> :
          <View style={{gap:6}}>
            <View style={{flexDirection:'row',alignItems:'center',gap:12,minHeight:48}}>
              <View style={{flex:1,gap:4}}>
                <Text style={{color:colors.ink,fontSize:16}}>Email notifications</Text>
                <Text style={{color:colors.muted,fontSize:13}}>{currentChannels.email.available ? 'A private sign-in reminder for each new update.' :
                  currentChannels.email.provider_configured ? 'Verify your account email to enable delivery.' : 'Email delivery is not configured for this service.'}</Text>
              </View>
              <Switch accessibilityLabel="Email notifications" value={currentChannels.email.enabled}
                disabled={readOnlyPreferences||channelBusy||preferencesBusy||!currentChannels.email.enabled&&!currentChannels.email.available}
                onValueChange={value=>void saveEmail(value)} />
            </View>
            <View style={{flexDirection:'row',alignItems:'center',gap:12,minHeight:48}}>
              <View style={{flex:1,gap:4}}>
                <Text style={{color:colors.ink,fontSize:16}}>Device push notifications</Text>
                <Text style={{color:colors.muted,fontSize:13}}>{!currentChannels.push.available?'Push delivery is not configured for this service.':supportsWebPush()?'Receive updates on this device.':'Install the web app on a supported device to enable push.'}</Text>
              </View>
              <Switch accessibilityLabel="Device push notifications" value={pushEnabled}
                disabled={readOnlyPreferences||channelBusy||preferencesBusy||!supportsWebPush()||!pushEnabled&&!currentChannels.push.available}
                onValueChange={value=>void savePush(value)} />
            </View>
          </View>}
        {channelError?<Notice tone="warning" message={channelError}/>:null}
      </> : null}
    </Disclosure> : null}
    {retained && !environment.unavailable && hasUnreadUpdates
      ? <Button title="Mark updates as read" kind="secondary" busy={markingRead} disabled={preferencesBusy} onPress={() => void markInformational()} /> : null}
    {markError ? <Notice tone="warning" message={markError} /> : null}
    {environment.unavailable ? <Empty title="Simulation is unavailable" message="Recover the selected world or return to Live before opening notifications." />
      : query.isPending ? <Loading /> : query.isError && !retained ? <Empty title="Notifications could not load" message={query.error.message} onRetry={() => void query.refetch()} />
        : !items.length ? <Empty title="You’re all caught up" message="New messages and updates about your campus work will appear here." />
          : <ListGroup inset>{items.map((item, index) => <Row key={item.id} variant="plain" separator={index > 0} title={item.title} detail={[item.body, when(item.created_at)].filter(Boolean).join('\n')}
            attentionUnread={!item.read_at} status={item.read_at ? undefined : item.attention_eligible ? 'Needs attention' : !isInternalHref(item.link) ? 'Unread' : undefined} icon={item.kind === 'attendance' ? 'attendance' : item.kind === 'leave' ? 'calendar' : 'notifications'}
            onPress={isInternalHref(item.link) ? () => open(item) : undefined} />)}</ListGroup>}
    {retained && query.hasNextPage ? <Button title={query.isFetchNextPageError ? 'Retry earlier updates' : 'Earlier updates'} kind="secondary" busy={query.isFetchingNextPage} onPress={() => { loadEarlier(); }} /> : null}
    {retained && query.isFetchNextPageError ? <Notice tone="danger" message="Earlier updates could not load. Your current list is still available." /> : null}
    {retained && query.isRefetchError ? <Notice tone="warning" message="The latest updates could not load. Showing your last confirmed list." /> : null}
  </Page>;
}
