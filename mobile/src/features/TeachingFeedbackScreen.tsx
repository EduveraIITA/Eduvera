import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { academicCalendarChoiceLabel } from '../lib/academic-calendar-choice';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CheckIcon } from 'phosphor-react-native/src/icons/Check';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';
import { useIsFocused } from 'expo-router';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { Campaign, Rating, Summary, Workspace } from '../../../packages/contracts/src/wire/features/teacher-feedback/api';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { useMoreAction } from '../lib/use-more-action';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { feedbackRatingLabels, feedbackRatings, nativeFeedbackAccess, nativeFeedbackNextStep, nativeFeedbackParameterLimit, nativeFeedbackRatingsValid, nativeFeedbackReleasedParameters, nativeFeedbackResultsReleased, nativeFeedbackSortedParameters, validateNativeFeedbackCreation } from '../lib/teaching-feedback';
import { Alert } from '../ui/Alert';
import { ChoiceMenu, ControlButton, Facts, InfoDisclosure, SegmentedControl } from '../ui/DomainControls';
import { MotionModal, useReducedMotion } from '../ui/Motion';
import { TemporalField } from '../ui/TemporalField';
import { Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { useTheme } from '../ui/theme';
import { MoreToolBoundary, type MoreToolContext } from './more/MoreToolBoundary';

type Props = { href: string; onNavigate: (href: string) => void };
export function TeachingFeedbackScreen(props: Props) { return <MoreToolBoundary itemKey="feedback" title="Teaching feedback">{context => <FeedbackWorkspace {...props} {...context} />}</MoreToolBoundary>; }
function FeedbackWorkspace({ href, onNavigate, manifest, item, refreshAccess }: Props & MoreToolContext) {
  const { colors } = useTheme(), { environment } = useSession();
  const focused = useIsFocused(), access = nativeFeedbackAccess(item), params = new URLSearchParams(href.split('?')[1] ?? '');
  const requested = params.get('view'), relationship = params.has('student_id') || ['self', 'dependent'].includes(params.get('scope') ?? '');
  const view = requested === 'respond' && access.respond ? 'respond' : requested === 'coordinate' && access.coordinate ? 'coordinate' : relationship && access.respond ? 'respond' : access.coordinate ? 'coordinate' : 'respond';
  const { locale } = useInstitutionCalendarPreferences(manifest.context.institution_id);
  const timeZone = manifest.context.time_zone ?? undefined;
  const root = `/api/v1/schools/${encodeURIComponent(manifest.context.institution_id)}/teacher-feedback/`;
  const workspace = useApi<Workspace>(access.coordinate && view === 'coordinate' ? root : null), pending = useApi<{ campaigns: Campaign[] }>(access.respond && view === 'respond' ? `${root}pending/` : null);
  const targetCampaign = params.get('campaign') ?? '';
  const data = !workspace.isError ? workspace.data : undefined;
  const campaigns = [...(view === 'coordinate' ? data?.campaigns ?? [] : !pending.isError ? pending.data?.campaigns ?? [] : [])].sort((a, b) => Number(b.id === targetCampaign) - Number(a.id === targetCampaign));
  const [creating, setCreating] = useState(false), [selected, setSelected] = useState(params.get('campaign') ?? ''), [submitted, setSubmitted] = useState('');
  useEffect(() => { setSelected(targetCampaign); }, [targetCampaign]);
  const now = () => environment.mode === 'simulation' ? Date.parse(environment.virtual_clock?.now ?? '') : Date.now();
  const create = useMoreAction('feedback_create', plan => { if (!access.coordinate || !data) throw new Error('Current feedback coordination access is required.'); validateNativeFeedbackCreation(plan.body, data, now()); }, async record => { const result = await workspace.refetch({ throwOnError: true }); if (record.acceptedId && result.data?.campaigns.some(campaign => campaign.id === record.acceptedId)) { setCreating(false); setSelected(record.acceptedId); return true; } return false; });
  const close = useMoreAction('feedback_close', plan => { if (!access.coordinate || !data?.campaigns.some(campaign => campaign.id === plan.sourceId && !campaign.is_closed) || Object.keys(plan.body).length) throw new Error('This exact open request is no longer available to close.'); }, async record => { const result = await workspace.refetch({ throwOnError: true }); return result.data?.campaigns.some(campaign => campaign.id === record.sourceId && campaign.is_closed) === true; });
  const respond = useMoreAction('feedback_respond', plan => { const campaign = !pending.isError ? pending.data?.campaigns.find(campaign => campaign.id === plan.sourceId) : undefined; if (!access.respond || !campaign || !nativeFeedbackRatingsValid(campaign, plan.body.ratings) || Object.keys(plan.body).some(key => key !== 'ratings')) throw new Error('The exact current request and every rating must be confirmed before submitting.'); }, async record => { const result = await pending.refetch({ throwOnError: true }); const confirmed = record.phase === 'accepted' || result.data?.campaigns.some(campaign => campaign.id === record.sourceId && campaign.submitted); if (confirmed) setSubmitted(record.sourceId ?? ''); return Boolean(confirmed); });
  const setView = (next: string) => { const updated = new URLSearchParams(params); updated.set('view', next); onNavigate(`/more/feedback?${updated}`); };
  const refresh = () => { refreshAccess(); if (view === 'coordinate') void workspace.refetch(); else void pending.refetch(); };
  if (!access.coordinate && !access.respond) return <Page title="Teaching feedback"><Empty title="Teaching feedback is unavailable" message="Your current responsibilities and learner relationships do not contribute a feedback action." /></Page>;
  const query = view === 'coordinate' ? workspace : pending;
  return <Page title="Teaching feedback" refreshing={query.isRefetching} onRefresh={refresh}>
    {access.coordinate && access.respond ? <SegmentedControl label="Teaching feedback workspace" value={view} options={[{ value: 'coordinate', label: 'Coordinate' }, { value: 'respond', label: 'Respond' }]} onChange={setView} /> : null}
    <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{view === 'coordinate' ? 'Ask a class what is working, collect protected responses and review released group results.' : 'Your experience can help improve teaching. Only check-ins your current relationships allow you to answer are shown.'}</Text>
    {view === 'respond' && access.scopes.length ? <Text style={{ color: colors.muted, fontSize: 14 }}>{access.scopes.length === 1 ? access.scopes[0]?.kind === 'self' ? 'My learning' : access.scopes[0]?.label ?? 'Linked learner' : `${access.scopes.length} learner relationships`}</Text> : null}
    {view === 'coordinate' ? <ControlButton title="Ask for feedback" kind="primary" disabled={!data || create.locked} onPress={() => setCreating(true)} /> : null}
    {[...(view === 'coordinate' ? [create, close] : [respond])].map((action, index) => <View key={index}>{action.error ? <Notice tone="danger" message={action.error} /> : null}{action.pending ? <View style={{ gap: 4 }}><Notice tone={action.pending.phase === 'accepted' ? 'success' : 'warning'} message={action.pending.phase === 'accepted' ? 'This action was saved. Check the current request to finish refreshing.' : 'An earlier action is unconfirmed. Check its original request before repeating anything.'} /><ControlButton title="Check original result" busy={action.busy} onPress={() => { void action.check(); }} />{['feedback_close', 'feedback_respond'].includes(action.pending.kind) && action.pending.phase !== 'accepted' ? <ControlButton title="Retry unchanged action" disabled={action.busy} onPress={() => { void action.retry(); }} /> : null}{action.pending.kind === 'feedback_create' && action.pending.phase === 'unknown' ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Review the recent requests below before starting another. The unconfirmed request has not been sent again.</Text> : null}</View> : null}</View>)}
    {query.isPending ? <Loading /> : query.isError ? <Empty title="Feedback requests could not load" message={query.error.message} onRetry={() => void query.refetch()} /> : campaigns.length ? campaigns.map(campaign => view === 'coordinate' ? <View key={campaign.id} style={{ padding: 16, gap: 12, backgroundColor: colors.row, borderRadius: 24 }}>
      <Text accessibilityRole="header" aria-level={2} style={{ color: colors.ink, fontSize: 20, lineHeight: 27, fontWeight: '600' }}>{campaign.title}</Text><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{campaign.teacher_name?.trim() || 'Campus teacher'} · {campaign.class_label ?? `Class ${campaign.class_name}`} · {campaign.audience}</Text>
      <Text style={{ color: colors.muted, fontSize: 14 }}>{campaign.is_closed ? 'Closed' : 'Open'} · {campaign.response_count} responses · Closes {workspaceDateLabel(campaign.closes_at, { time: true, timeZone, locale })}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title={selected === campaign.id ? 'Hide results' : 'View results'} onPress={() => setSelected(selected === campaign.id ? '' : campaign.id)} />{!campaign.is_closed ? <ControlButton title="Close request" disabled={close.locked} onPress={() => Alert.alert('Close this request?', 'New responses will stop and this request cannot be reopened.', [{ text: 'Keep open', style: 'cancel' }, { text: 'Close request', style: 'destructive', onPress: () => { void close.run({ sourceId: campaign.id, body: {} }); } }])} /> : null}</View>
      {selected === campaign.id ? <FeedbackResults root={root} campaign={campaign} timeZone={timeZone} locale={locale} /> : null}
    </View> : <FeedbackResponse locale={locale} key={campaign.id} campaign={campaign} timeZone={timeZone} sent={submitted === campaign.id} locked={respond.locked} busy={respond.busy} focused={campaign.id === params.get('campaign')} onSubmit={ratings => { void respond.run({ sourceId: campaign.id, body: { ratings } }); }} />) : <Empty title={view === 'coordinate' ? 'No feedback requests yet' : "You're all caught up"} message={view === 'coordinate' ? 'Start with a few focused parameters. Learners or guardians can respond in under a minute.' : 'When a teaching check-in is available to you, it will appear here.'} />}
    {view === 'respond' && params.has('campaign') && pending.isSuccess && !campaigns.some(campaign => campaign.id === params.get('campaign')) ? <Notice tone="warning" message="This feedback request is no longer open for your current relationship." /> : null}
    <MotionModal visible={creating && focused && Boolean(data)} presentationStyle="pageSheet" animationType="slide" onRequestClose={() => { if (!create.busy) setCreating(false); }}><SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 16 }}>{data ? <CreateFeedback locale={locale} workspace={data} locked={create.locked} busy={create.busy} error={create.error} now={now()} timeZone={timeZone} onCancel={() => setCreating(false)} onSubmit={body => { void create.run({ body }); }} /> : null}{create.pending ? <ControlButton title="Check original result" busy={create.busy} onPress={() => { void create.check(); }} /> : null}</ScrollView></SafeAreaView></SafeAreaProvider></MotionModal>
  </Page>;
}

function CreateFeedback({ workspace, locked, busy, error, now, timeZone, locale, onCancel, onSubmit }: { workspace: Workspace; locked: boolean; busy: boolean; error: string; now: number; timeZone?: string; locale?: string | null; onCancel: () => void; onSubmit: (body: Record<string, unknown>) => void }) {
  const { colors } = useTheme();
  const [title, setTitle] = useState('A quick check-in on teaching'), [teacher, setTeacher] = useState(''), [group, setGroup] = useState(''), [audience, setAudience] = useState('students'), [deadline, setDeadline] = useState(''), [parameters, setParameters] = useState(workspace.default_parameters.slice(0, 5)), [custom, setCustom] = useState('');
  const { user } = useSession();
  const choices = [...new Set([...workspace.default_parameters, ...parameters])];
  const teacherOptions = [
    ...workspace.teachers.map(teacher => ({
      value: teacher.id,
      label: teacher.name?.trim() || (teacher.id === user?.id ? user.email?.trim() : '') || 'Campus teacher',
    })),
    ...(workspace.offline_teachers ?? []).map(person => ({
      value: `person:${person.id}`, label: person.name,
    })),
  ].sort((a,b) => a.label.localeCompare(b.label));
  const teacherSubject = teacher.startsWith('person:') ? { teacher_person_id: teacher.slice(7) } : { teacher_user_id: teacher };
  const atParameterLimit = parameters.length >= nativeFeedbackParameterLimit;
  const customParameter = custom.trim();
  const canAddCustom = !locked && !atParameterLimit && customParameter.length >= 3 && !choices.some(value => value.toLocaleLowerCase() === customParameter.toLocaleLowerCase());
  function toggleParameter(parameter: string) {
    setParameters(current => {
      if (current.includes(parameter)) return current.filter(value => value !== parameter);
      if (current.length >= nativeFeedbackParameterLimit) return current;
      return [...current, parameter];
    });
  }
  function addCustomParameter() {
    if (!canAddCustom) return;
    setParameters(current => current.length >= nativeFeedbackParameterLimit || current.some(value => value.toLocaleLowerCase() === customParameter.toLocaleLowerCase()) ? current : [...current, customParameter]);
    setCustom('');
  }
  return <><Text accessibilityRole="header" aria-level={2} style={{ color: colors.ink, fontSize: 22, lineHeight: 29, fontWeight: '600' }}>Ask for quick feedback</Text><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Choose the teacher, class and the things you want to understand.</Text>
    <Field label="Title" value={title} onChangeText={setTitle} maxLength={120} editable={!locked} />
    <ChoiceMenu showLabel wrapSelectedLabel label="Teacher" value={teacher} options={teacherOptions} onChange={setTeacher} disabled={locked} />
    <ChoiceMenu showLabel wrapSelectedLabel label="Class" value={group} options={workspace.classes.map(group => ({ value: group.id, label: academicCalendarChoiceLabel({ ...group, name: group.name ?? [group.grade,group.section].filter(Boolean).join(' ') }) }))} onChange={setGroup} disabled={locked} />
    <ChoiceMenu showLabel label="Ask" value={audience} options={[{ value: 'students', label: 'Students' }, { value: 'parents', label: 'Parents / guardians' }]} onChange={setAudience} disabled={locked} />
    <TemporalField locale={locale} label="Closes on" rowLabel={timeZone ? `Closes on · ${timeZone}` : undefined} mode="datetime" precision="minute" timeZone={timeZone} resolveRepeatedTimes value={deadline} onChange={setDeadline} disabled={locked} minimumDate={new Date(now)} maximumDate={new Date(now + 90 * 86_400_000)} />
    {audience === 'parents' ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Choose observable topics such as communication and feedback on work. Parents can select Not sure for classroom topics.</Text> : null}
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <Text accessibilityRole="header" aria-level={3} style={{ color: colors.ink, fontSize: 16, fontWeight: '600' }}>Parameters</Text>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 14 }}>{parameters.length} of {nativeFeedbackParameterLimit} selected</Text>
      </View>
      <View>{choices.map((parameter, index) => {
        const checked = parameters.includes(parameter);
        const disabled = locked || atParameterLimit && !checked;
        return <Pressable key={parameter} accessibilityRole="checkbox" accessibilityLabel={parameter} aria-checked={checked} accessibilityState={{ checked, disabled }} disabled={disabled} onPress={() => toggleParameter(parameter)}
          style={({ pressed }) => ({ minHeight: 44, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 12,
            borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border, opacity: disabled ? .45 : pressed ? .65 : 1 })}>
          <Text style={{ flex: 1, color: colors.ink, fontSize: 16, lineHeight: 22 }}>{parameter}</Text>
          <View pointerEvents="none" style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 1, borderColor: checked ? colors.action : colors.muted, backgroundColor: checked ? colors.action : 'transparent', justifyContent: 'center', alignItems: 'center' }}>
            {checked ? <CheckIcon color={colors.onAction} size={16} weight="bold" /> : null}
          </View>
        </Pressable>;
      })}</View>
    </View>
    <Field label="Custom parameter" placeholder="e.g. Helpfulness of worked examples" value={custom} onChangeText={setCustom} maxLength={80} editable={!locked} />
    <ControlButton title="Add parameter" disabled={!canAddCustom} onPress={addCustomParameter} />
    <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Responses are confidential. Names are not shown in results. Ratings appear after closing, with at least 5 responses per parameter. Parameters cannot change after publishing.</Text>{error ? <Notice tone="danger" message={error} /> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title="Close" disabled={busy} onPress={onCancel} /><ControlButton title="Publish feedback request" kind="primary" busy={busy} disabled={locked || !deadline || !teacher || !group || !parameters.length} onPress={() => onSubmit({ title: title.trim(), ...teacherSubject, class_section_id: group, audience, parameters, closes_at: deadline })} /></View>
  </>;
}

function FeedbackResponse({ campaign, timeZone, locale, sent, locked, busy, focused, onSubmit }: { campaign: Campaign; timeZone?: string; locale?: string | null; sent: boolean; locked: boolean; busy: boolean; focused: boolean; onSubmit: (ratings: Record<string, Rating>) => void }) {
  const { colors } = useTheme(), [ratings, setRatings] = useState<Record<string, Rating>>({});
  return <View style={{ backgroundColor: colors.row, padding: 16, borderRadius: 24, gap: 12, borderWidth: focused ? 1 : 0, borderColor: colors.border }}><Text accessibilityRole="header" aria-level={2} style={{ color: colors.ink, fontSize: 20, lineHeight: 27, fontWeight: '600' }}>{campaign.submitted || sent ? 'Thank you for your feedback' : campaign.teacher_name?.trim() || 'Campus teacher'}</Text><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{campaign.title} · {campaign.class_label ?? `Class ${campaign.class_name}`}</Text>{campaign.submitted || sent ? <Notice tone="success" message="Your response has been recorded." /> : <>
    <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Low: needs improvement · Okay: meets expectations · High: doing well. Choose Not sure if you have not observed something.</Text>
    {campaign.parameters.map(parameter => <View key={parameter} style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 16, fontWeight: '600' }}>{parameter}</Text><SegmentedControl label={parameter} value={ratings[parameter] ?? ''} options={feedbackRatings.map(value => ({ value, label: feedbackRatingLabels[value] }))} disabled={locked} onChange={value => setRatings({ ...ratings, [parameter]: value as Rating })} /></View>)}
    <InfoDisclosure title="Privacy and your response"><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Your account prevents duplicate responses. Your name and individual answers are not shown to teachers or in coordination results; authorised system operators can access stored records. Only grouped results appear after closing with at least 5 responses.</Text></InfoDisclosure><Text style={{ color: colors.muted, fontSize: 14 }}>Closes {workspaceDateLabel(campaign.closes_at, { time: true, timeZone, locale })} · One submission per person.</Text><ControlButton title="Submit feedback" kind="primary" busy={busy} disabled={locked || !nativeFeedbackRatingsValid(campaign, ratings)} onPress={() => onSubmit(ratings)} />
  </>}</View>;
}

function FeedbackResults({ root, campaign, timeZone, locale }: { root: string; campaign: Campaign; timeZone?: string; locale?: string | null }) {
  const query = useApi<Summary>(`${root}${encodeURIComponent(campaign.id)}/results/`), { colors } = useTheme();
  const [order, setOrder] = useState('question');
  const data = !query.isError && query.data?.campaign.id === campaign.id ? query.data : undefined;
  if (query.isPending) return <Loading label="Loading grouped results…" />;
  if (query.isError || !data) return <Empty title="Grouped results could not load" message={query.error?.message ?? 'The result did not match this exact request.'} onRetry={() => void query.refetch()} />;
  const released = nativeFeedbackResultsReleased(data), parameters = nativeFeedbackSortedParameters(nativeFeedbackReleasedParameters(data), order), visible = parameters.filter(parameter => parameter.counts), minimum = data.minimum_responses ?? 5;
  const counts = visible.reduce((total, parameter) => { for (const key of feedbackRatings) total[key] += parameter.counts![key]; return total; }, { low: 0, okay: 0, high: 0, na: 0 });
  const rated = counts.low + counts.okay + counts.high;
  return <View style={{ gap: 16 }}>{data.demo_preview ? <Notice tone="warning" message="Demo preview · results can appear after one response, even while open. This small sample is for demonstration only." /> : null}<Facts items={[{ label: 'Responses', value: String(data.response_count) }, { label: 'Strengths', value: released ? String(visible.filter(parameter => parameter.signal === 'strength').length) : 'Not released' }, { label: 'To discuss', value: released ? String(visible.filter(parameter => parameter.signal === 'review').length) : 'Not released' }]} />
    {released && rated ? <View style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 18, fontWeight: '600' }}>Rating mix</Text><FeedbackDistribution counts={counts} label="Overall released rating mix" /><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{rated} rated answers across released parameters. A person can answer several parameters; this is not a count of people. Not sure: {counts.na}.</Text></View> : null}
    {released ? <ChoiceMenu label="Sort parameters" value={order} options={[{ value: 'question', label: 'Question order' }, { value: 'low', label: 'Most Low first' }, { value: 'high', label: 'Most High first' }]} onChange={setOrder} /> : null}
    {!released ? <Notice message={`${!data.campaign.is_closed ? 'Collecting a clearer picture. Results unlock when this request closes.' : 'More responses needed.'} Each parameter needs ${minimum} Low, Okay or High ratings before it is shown.`} /> : parameters.map(parameter => <View key={parameter.parameter} style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 16, fontWeight: '600' }}>{parameter.parameter}</Text>{parameter.counts ? <><FeedbackDistribution counts={parameter.counts} label={parameter.parameter} /><Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{feedbackRatings.map(key => `${feedbackRatingLabels[key]} ${parameter.counts![key]}`).join(' · ')} · {parameter.rated} ratings</Text><Text style={{ color: colors.muted, fontSize: 14 }}>{parameter.signal === 'review' ? 'Discuss together' : parameter.signal === 'strength' ? 'Strength' : 'Mixed feedback'}</Text>{parameter.signal === 'review' ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{nativeFeedbackNextStep(parameter.parameter)}</Text> : parameter.signal === 'strength' ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Recognise what is working and ask the teacher which practices to continue.</Text> : null}</> : <Text style={{ color: colors.muted, fontSize: 14 }}>More ratings needed. This parameter remains protected.</Text>}</View>)}
    {released && data.campaign.is_closed && parameters.length > 0 && parameters.every(parameter => parameter.counts !== null) && data.history?.length ? <Section title="Comparable closed rounds"><FeedbackLineChart values={data.history.map(round => ({ label: workspaceDateLabel(round.closed_at, { timeZone, locale }), value: round.high_percent, x: Date.parse(round.closed_at) }))} label="High share in comparable closed rounds" maximum={100} />{data.history.length > 1 ? <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>High share changed {Math.round((data.history.at(-1)!.high_percent - data.history[0]!.high_percent) * 10) / 10} percentage points across these rounds. Different people can respond in each round; this does not establish cause or performance.</Text> : null}{data.history.map(round => <Row key={round.id} variant="plain" title={workspaceDateLabel(round.closed_at, { locale, timeZone })} detail={`${round.response_count} responses · ${round.rated_count} ratings · ${round.high_percent}% High`} />)}</Section> : null}
    {data.activity?.length ? <View style={{ gap: 8 }}><Text style={{ color: colors.ink, fontSize: 18, fontWeight: '600' }}>Response activity</Text><FeedbackLineChart values={data.activity.map((day, index) => ({ label: workspaceDateLabel(day.date, { locale }), value: data.activity!.slice(0, index + 1).reduce((sum, item) => sum + item.count, 0), x: Date.parse(day.date) }))} label="Cumulative submitted responses" /><InfoDisclosure title="Exact daily response counts">{data.activity.map(day => <Row key={day.date} variant="plain" title={day.date} detail={`${day.count} responses`} />)}</InfoDisclosure></View> : null}
    <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>Discussion signals start at 40% Low; strengths at 70% High. These support a conversation, not a performance verdict. Only grouped feedback is shown, with no respondent names or individual answers.</Text>
  </View>;
}

function FeedbackDistribution({ counts, label }: { counts: Record<Rating, number>; label: string }) {
  const { colors } = useTheme(), reduced = useReducedMotion();
  const entry = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => { if (reduced) entry.setValue(1); else Animated.timing(entry, { toValue: 1, duration: 220, useNativeDriver: Platform.OS !== 'web' }).start(); }, [entry, reduced]);
  const total = counts.low + counts.okay + counts.high;
  return <Animated.View accessibilityRole="image" accessibilityLabel={`${label}: ${(['high', 'okay', 'low'] as const).map(key => `${Math.round(counts[key] / total * 100)}% ${feedbackRatingLabels[key]}`).join(', ')}, from ${total} rated answers. Not sure ${counts.na}, excluded from percentages.`} style={{ opacity: entry, flexDirection: 'row', height: 14, borderRadius: 7, overflow: 'hidden' }}>{(['high', 'okay', 'low'] as const).filter(key => counts[key] > 0).map(key => <View key={key} style={{ flex: counts[key], backgroundColor: key === 'high' ? colors.positive : key === 'okay' ? colors.warning : colors.danger }} />)}</Animated.View>;
}
function FeedbackLineChart({ values, label, maximum }: { values: Array<{ label: string; value: number; x: number }>; label: string; maximum?: number }) {
  const { colors } = useTheme(), reduced = useReducedMotion();
  const entry = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => { if (reduced) entry.setValue(1); else Animated.timing(entry, { toValue: 1, duration: 220, useNativeDriver: Platform.OS !== 'web' }).start(); }, [entry, reduced]);
  const points = values.filter(point => Number.isFinite(point.value) && Number.isFinite(point.x));
  if (!points.length) return null;
  const first = points[0]!, last = points.at(-1)!, max = maximum ?? Math.max(1, ...points.map(point => point.value));
  const positions = points.map(point => ({ x: 12 + (last.x === first.x ? .5 : (point.x - first.x) / (last.x - first.x)) * 256, y: 102 - point.value / max * 90 }));
  const line = positions.map(point => `${point.x},${point.y}`).join(' ');
  return <Animated.View accessible accessibilityRole="image" accessibilityLabel={`${label}. ${points.length} observations from ${first.label} to ${last.label}; latest value ${last.value}. Vertical scale zero to ${max}. Exact values are listed below.`} style={{ opacity: entry }}><Svg width="100%" height={120} viewBox="0 0 280 120"><Line x1={12} y1={102} x2={268} y2={102} stroke={colors.border} strokeWidth={1} /><Polyline points={line} fill="none" stroke={colors.link} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />{positions.map((point, index) => <Circle key={index} cx={point.x} cy={point.y} r={3} fill={colors.link} />)}</Svg><Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>{first.label} — {last.label} · Scale 0–{max}</Text></Animated.View>;
}
