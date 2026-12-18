import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import type { ScrollView } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import type { CampusDateFields, PublishedCampusDate, PublishedCampusDatesPage } from '../../../packages/contracts/src/wire/features/calendar/campusPublishedDates';
import { useSession } from '../auth/SessionProvider';
import { captureApiContext, getApiOrigin } from '../lib/api';
import { useApi } from '../lib/query';
import { useNativePendingAction } from '../lib/native-pending-action';
import { useOperationContext } from '../lib/use-operation-context';
import { calendarDateFields, calendarDateReason, calendarDateRefreshPath, calendarDateRoot, validCalendarDateRecord, type CalendarDateAction } from '../lib/calendar-date-policy';
import { nativeCalendarMonthRange } from '../lib/native-calendar';
import { nativeCalendarDateReturnHref, nativeCalendarLocation } from '../lib/calendar-route';
import { ScreenBack, useCampusNavigation, useScreenExitGuard } from '../ui/BackNavigation';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, Loading, Notice, Page, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Facts, InfoDisclosure } from '../ui/DomainControls';

type Props = { href: string; date: string; schoolId: string; onNavigate: (href: string) => void; };
type Detail = { item: PublishedCampusDate; can_manage: boolean };
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : 'The current date could not be confirmed.';
const returnHref = nativeCalendarDateReturnHref;
const categoryPresets = ['Holiday', 'Term date', 'Campus event', 'Deadline'];
const customCategory = '__custom__';
const campusDateCategory = 'Campus date';
type CalendarPublicationDraft = Parameters<typeof calendarDateFields>[0];
const fromDate = (item: PublishedCampusDate): CalendarPublicationDraft => ({ title: item.title, description: item.description,
  start: item.starts_on, end: item.ends_on === item.starts_on ? '' : item.ends_on, category: item.category_label });

function CalendarDateReview({ title, starts_on, ends_on, category_label, description, locale }: Pick<CampusDateFields, 'title' | 'starts_on' | 'ends_on' | 'category_label' | 'description'> & { locale: string | null }) {
  return <><Facts items={[{ label: 'Title', value: title }, { label: 'Dates', value: `${workspaceDateLabel(starts_on, { locale })}${ends_on && ends_on !== starts_on ? ` – ${workspaceDateLabel(ends_on, { locale })}` : ''}` },
    { label: 'Category', value: category_label || 'Campus date' }]} />
    {description ? <Section title="Description"><Notice message={description} /></Section> : null}</>;
}

/** Native publication editor for informational dates; other sources retain their own writer. */
export function CalendarDateEditor(props: Props) {
  const q = nativeCalendarLocation(props.href).params, action = q.get('calendar_action'), id = q.get('calendar_date_id');
  if (q.getAll('calendar_action').length !== 1 || q.getAll('calendar_date_id').length > 1 || !['publish', 'correct', 'cancel'].includes(action ?? '') || action !== 'publish' && (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) || action === 'publish' && q.has('calendar_date_id')) return <Page title="Important date"><ScreenBack title="Back to Calendar" preferFallback fallbackHref={returnHref(props.href)} /><Empty title="This date action is incomplete" /></Page>;
  return <DateEditor key={`${action}:${id ?? 'new'}`} {...props} action={action as CalendarDateAction} id={id ?? undefined} />;
}
function DateEditor({ href, date, schoolId, onNavigate, action, id }: Props & { action: CalendarDateAction; id?: string }) {
  const { complete } = useCampusNavigation(href);
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const { user, environment, scopeKey } = useSession(), cache = useQueryClient(), root = calendarDateRoot(schoolId), range = nativeCalendarMonthRange(date);
  const listPath = `${root}?${new URLSearchParams({ ...range, page: '1' })}`;
  const authority = useApi<PublishedCampusDatesPage>(action === 'publish' ? listPath : null), detail = useApi<Detail>(id ? `${root}/${encodeURIComponent(id)}` : null, { staleTime: 0 });
  const current = !detail.isError && validCalendarDateRecord(detail.data?.item, schoolId, id) ? detail.data!.item : undefined;
  const canManage = action === 'publish' ? authority.isSuccess && !authority.isError && authority.data?.can_manage === true && authority.data.from === range.from && authority.data.until === range.until : !!current && detail.data?.can_manage === true && current.state === 'published';
  const [draft, setDraft] = useState<CalendarPublicationDraft>({ title: '', description: '', start: date, end: '', category: '' });
  const { title, description, start, end, category } = draft;
  const customLabel = category && category !== campusDateCategory && !categoryPresets.includes(category);
  const [source, setSource] = useState<PublishedCampusDate | undefined>(), [reason, setReason] = useState('');
  const [editingCustomCategory, setEditingCustomCategory] = useState(false), [review, setReview] = useState(false), [error, setError] = useState(''), [saved, setSaved] = useState<PublishedCampusDate | null>(null);
  const [reviewError, setReviewError] = useState('');
  const restored = useRef(false), scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const captureOperation = useOperationContext(JSON.stringify([href, scopeKey, schoolId, id ?? schoolId]));
  const accept = async (item: PublishedCampusDate, assertCurrent: () => void) => {
    await cache.invalidateQueries({ queryKey: ['campus', scopeKey], refetchType: 'none' });
    assertCurrent();
    setSaved(item);
  };
  const write = useNativePendingAction<Detail>({ scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() }, domain: 'calendar', ownerHref: href, refreshPath: id ? `${root}/${encodeURIComponent(id)}` : listPath, resolveRefreshPath: calendarDateRefreshPath, captureOperation,
    accepted: async (value, assertCurrent, retained) => { const savedId = retained.refreshPath.slice(root.length + 1); if (!validCalendarDateRecord(value?.item, schoolId, savedId)) throw new Error('The refreshed campus date did not match the accepted source.'); await accept(value.item, assertCurrent); } });
  useEffect(() => { if (!write.ready || restored.current) return; restored.current = true;
    if (write.action?.ownerHref === href && write.action.payload.kind === 'json') { try { const body = JSON.parse(write.action.payload.body); setDraft({ title: typeof body.title === 'string' ? body.title : '', description: typeof body.description === 'string' ? body.description : '', start: typeof body.starts_on === 'string' ? body.starts_on : date, end: typeof body.ends_on === 'string' ? body.ends_on : '', category: typeof body.category_label === 'string' ? body.category_label : '' }); setReason(typeof body.reason === 'string' ? body.reason : ''); setReview(true); } catch { /* The journal reports invalid retained storage. */ } }
  }, [write.ready, write.action, href, date]);
  useEffect(() => {
    if (current && detail.isFetchedAfterMount && !detail.isFetching && !source && !write.action) {
      setSource(current);
      setDraft(fromDate(current));
    }
  }, [current, detail.isFetchedAfterMount, detail.isFetching, source, write.action]);
  useEffect(() => { if (saved && !write.action && !write.busy) complete(returnHref(href, saved)); }, [saved, write.action, write.busy, href, complete]);
  const dirty = title !== (source?.title ?? '') || description !== (source?.description ?? '') || start !== (source?.starts_on ?? date) || end !== (source && source.ends_on !== source.starts_on ? source.ends_on : '') || category !== (source?.category_label ?? '') || !!reason;
  const stale = !!source && !!current && current.revision !== source.revision, busy = write.busy;
  const disabled = write.locked || !canManage || action !== 'publish' && !source || stale || !!environment.unavailable;
  useScreenExitGuard({ dirty: dirty && !write.action && !saved, blocked: busy, title: 'Leave this important date?', message: 'Only accepted publications and corrections remain saved.' });
  const updateDraft = (change: Partial<CalendarPublicationDraft>) => { setDraft(current => ({ ...current, ...change })); setReviewError(''); };
  const prepare = () => { try { if (disabled) return; if (action !== 'cancel') calendarDateFields(draft, source); if (action !== 'publish') calendarDateReason(reason); setReviewError(''); setError(''); setReview(true); } catch (cause) { setReviewError(errorText(cause)); } };
  const send = () => { try { if (disabled || action !== 'publish' && !source) return; const fields = action === 'cancel' ? {} : calendarDateFields(draft, source); const body = { ...fields, ...(action === 'publish' ? {} : { expected_revision: source!.revision, reason: calendarDateReason(reason) }) }; setError(''); void write.run({ endpoint: action === 'publish' ? root : `${root}/${source!.id}/${action}`, body, serverKey: 'idempotency_key', source: { kind: 'campus_date', sourceId: source?.id ?? schoolId, revision: source?.revision ?? 0 } }); } catch (cause) { setError(errorText(cause)); } };
  const reload = async () => { try { const context = captureApiContext(), result = await detail.refetch({ throwOnError: true }); context.assertCurrent(); if (!validCalendarDateRecord(result.data?.item, schoolId, id)) throw new Error('The current date is unavailable.'); setSource(result.data.item); setDraft(fromDate(result.data.item)); setReason(''); setReviewError(''); setReview(false); } catch (cause) { setError(errorText(cause)); } };
  const page = <Page scrollRef={scroll} title={action === 'publish' ? 'Add important date' : action === 'correct' ? 'Correct important date' : 'Cancel important date'}><ScreenBack title="Back to Calendar" preferFallback disabled={busy} fallbackHref={returnHref(href)} /><Notice message="Published campus information only. Sessions, enrollment, attendance, individual deadlines and payments keep their own records." />
    {write.resumeHref ? <Button title="Return to retained Calendar action" kind="secondary" onPress={() => onNavigate(write.resumeHref!)} /> : null}{write.error || error ? <Notice tone="danger" message={write.error || error} /> : null}{write.action && !write.resumeHref ? <Button title={write.action.phase === 'accepted' ? 'Refresh saved date' : 'Retry identical date action'} busy={write.busy} onPress={() => void write.recover()} /> : null}
    {action === 'publish' ? authority.isPending ? <Loading /> : authority.isError ? <Empty title="Publishing access could not load" message={authority.error.message} onRetry={() => void authority.refetch()} /> : null : detail.isPending ? <Loading /> : detail.isError || !current ? <Empty title="This exact date is unavailable" message={detail.error?.message} onRetry={() => void detail.refetch()} /> : null}
    {!canManage && !(action === 'publish' ? authority.isPending : detail.isPending) ? <Notice tone="warning" message="Publishing or correction is unavailable with the current source and access." /> : null}
    {stale && !write.action ? <><Notice tone="warning" message="This publication changed. Your local details remain until you review the current saved date." /><Button title="Load current date" kind="secondary" onPress={() => void reload()} /></> : null}
    {write.action ? <Notice message="The exact original request and key are securely retained. An accepted action refreshes its source without publishing again." /> : review ? <><CalendarDateReview locale={locale} title={action === 'cancel' ? source?.title ?? title : title} starts_on={start} ends_on={end} category_label={category} description={description} />{reason ? <Section title={action === 'cancel' ? 'Cancellation reason' : 'Correction reason'}><Notice message={reason} /></Section> : null}{action === 'cancel' ? <Notice tone="warning" message="The date remains visible as Cancelled with this reason." /> : null}<Button title={action === 'publish' ? 'Publish important date' : action === 'correct' ? 'Save correction' : 'Confirm cancellation'} kind={action === 'cancel' ? 'danger' : 'primary'} disabled={disabled} busy={write.busy} onPress={send} /><ControlButton title="Keep editing" disabled={write.locked} onPress={() => setReview(false)} /></> : <>
      {action !== 'cancel' ? <>
        <Field label="Title" value={title} placeholder="e.g. Library closed for maintenance" onChangeText={value => updateDraft({ title: value })} maxLength={160} editable={!disabled} />
        <TemporalField locale={locale} label="Starts on" mode="date" value={start} onChange={value => updateDraft({ start: value })} disabled={disabled} />
        <TemporalField locale={locale} label="Ends on · optional" mode="date" value={end} onChange={value => updateDraft({ end: value })} disabled={disabled} minimumDate={new Date(start + 'T00:00:00')} />
        {end ? <ControlButton title="Use one day" disabled={disabled} onPress={() => updateDraft({ end: '' })} /> : null}
        <Field label="Description · optional" value={description} placeholder="e.g. Normal hours resume the following day" onChangeText={value => updateDraft({ description: value })} maxLength={4000} multiline editable={!disabled} />
        <ChoiceMenu label="Category" showLabel value={editingCustomCategory || customLabel ? customCategory : category === campusDateCategory ? '' : category}
          options={[{ value: '', label: campusDateCategory }, ...categoryPresets.map(value => ({ value, label: value })), { value: customCategory, label: 'Custom category' }]}
          disabled={disabled} onChange={value => {
            setEditingCustomCategory(value === customCategory);
            if (value !== customCategory) updateDraft({ category: value });
            else if (category === campusDateCategory || categoryPresets.includes(category)) updateDraft({ category: '' });
          }} />
        {editingCustomCategory || customLabel ? <Field label="Category label" value={category} placeholder="e.g. Registration"
          onChangeText={value => updateDraft({ category: value })} maxLength={80} editable={!disabled} /> : null}
      </> : source ? <Facts items={[{ label: 'Title', value: source.title }, { label: 'Dates', value: `${workspaceDateLabel(source.starts_on, { locale })} – ${workspaceDateLabel(source.ends_on, { locale })}` }]} /> : null}
      {action !== 'publish' ? <Field label={action === 'cancel' ? 'Cancellation reason' : 'Correction reason'} value={reason} onChangeText={value => { setReason(value); setReviewError(''); }} maxLength={1000} multiline editable={!disabled} /> : null}
      {reviewError ? <Notice tone="danger" message={reviewError} /> : null}
      <Button title="Review important date" disabled={disabled} onPress={prepare} />
    </>}
    <InfoDisclosure title="Publication history"><Notice message="Corrections retain the original academic-period reference and provenance. Earlier accepted revisions remain in the owning history." /></InfoDisclosure>
  </Page>;
  return page;
}
