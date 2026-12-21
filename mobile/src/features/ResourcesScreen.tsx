import { Alert } from '../ui/Alert';
import * as Crypto from 'expo-crypto';
import { SetupCommandStatus,useSetupCommand } from './SetupCommand';
import { OperationsTimeField } from './OperationsTimeField';
import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { resourceReceiptDetail, resourceReceiptTitle } from '../lib/resource-history-presentation';
import { confirmsEquipmentDetails } from '../lib/equipment-details';
import { DiscardRetainedSetupWrite } from './DiscardRetainedSetupWrite';
import { resourceTagLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { ScreenBack, useCampusNavigation, useHeaderBack, useScreenExitGuard } from '../ui/BackNavigation';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { useRoute } from 'expo-router';
import { Text, View, type ScrollView } from 'react-native';
import { TemporalField } from '../ui/TemporalField';
import { RecordedZonedTimeField } from '../ui/ZonedTimeField';
import { useQueryClient } from '@tanstack/react-query';
import type { ResourceCondition, ResourceItem, ResourceLoanDetail, ResourceOptions, ResourcesPage, ResourceView } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import type { StayDetail, StayRecord } from '../../../packages/contracts/src/wire/features/accommodation/accommodationApi';
import type { InstitutionSetup } from '../../../packages/contracts/src/institution';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { apiFetch, captureApiContext, getApiOrigin } from '../lib/api';
import { useRecordedCommand } from '../lib/recorded-command';
import { useNativePendingAction } from '../lib/native-pending-action';
import { equipmentIcon } from '../lib/equipment-details';
import { setupCsvReceipt, setupCsvRefreshPath } from '../lib/setup-csv';
import { acceptedResourceItemBatch, confirmedResourceSetupChange, currentResourceReturns, resourceReceivableParts, resourceReturnBody } from '../lib/resources-policy';
import { useOperationClock } from '../lib/use-operation-clock';
import { useOperationContext } from '../lib/use-operation-context';
import { ResourceCatalogue } from './CampusInventory';
import { ResourceItemEditor, type ResourceTypeImportResult } from './ResourceCatalog';
import { ResourceCustodyEditor } from './ResourceCustody';
import { ResourceLoanStatus } from './ResourceLoanStatus';
import { resourceQuestionDetails, type ResourceQuestionDetails, type ResourceQuestionEditor } from './ResourceQuestionDraft';
import { NativePeopleCreate, NativePeopleBulkCreate } from './PeopleScreen';
import { resourceAcceptedRefresh } from '../lib/resource-operations';
import { resourceItemLocation, resourceStatusChange, resourceStatusChoices, resourceUuid, resourceViewChange, resourceViewChoices, validItemBrowse } from './resource-records';
import { Button, Empty, Field, ListGroup, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { useWorkspaceCampusView } from '../ui/WorkspaceCampusContext';
import { CampusFilter } from '../ui/CampusFilter';
import { ChoiceMenu, ControlButton, Disclosure, Facts, LabeledSwitch, SegmentedControl } from '../ui/DomainControls';
import { useTheme } from '../ui/theme';

import { CommandFeedback, DomainPages, DomainText, NativeTimeField, domainDate, domainHref, domainParams, type DomainScreenProps, type RecordedWrite } from './DomainScreenSupport';

function resourceDueLabel(value: string, zone?: string | null, locale?: string | null) {
  const date = domainDate(value, zone ?? undefined, locale);
  return zone ? `${date} · ${zone}` : date;
}
export function ResourcesScreen(props: DomainScreenProps) {
  const { schoolId, scopeKey } = useSession();
  return schoolId ? <ResourcesWorkspace key={scopeKey} {...props} schoolId={schoolId} /> : <Page title="Resources"><Empty title="Choose a campus" /></Page>;
}
function ResourcesWorkspace({ href, onNavigate, schoolId }: DomainScreenProps & { schoolId: string }) {
  const session = useSession(), { scopeKey } = session, client = useQueryClient();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [catalogueSaved, setCatalogueSaved] = useState(0), [loanSaved, setLoanSaved] = useState(0), [createdItem, setCreatedItem] = useState<{ id: string; label: string; quantity: number } | null>(null), [catalogueReadError, setCatalogueReadError] = useState('');
  const [resourceTypeImport, setResourceTypeImport] = useState<ResourceTypeImportResult>();
  const [completedHref, setCompletedHref] = useState(''), [transferredLoan, setTransferredLoan] = useState('');
  const { complete } = useCampusNavigation(href);
  const params = domainParams(href), loanId = params.get('loan_id'), issuing = params.get('action') === 'issue', adding = params.get('action') === 'item', setup = params.get('view') === 'setup';
  const stayId = issuing ? params.get('access_stay_id') : null;
  const stayPath = resourceUuid(stayId) ? `/api/v1/schools/${encodeURIComponent(schoolId)}/facilities/accommodation/stays/${stayId}` : null;
  const stay = useApi<StayDetail>(stayPath, { staleTime: 0 });
  const stayBackHref = stayPath ? accommodationStayHref(stayId!) : undefined;
  const selectedHolding = params.get('holding_id');
  const holdingId = params.get('view') === 'items' && !loanId && !issuing && !adding && resourceUuid(selectedHolding) ? selectedHolding : undefined;
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/resources`;
  const setupRoot = `/api/v1/schools/${encodeURIComponent(schoolId)}/institution-setup/`;
  const change = (values: Record<string, string | undefined>) => onNavigate(domainHref('/areas/resources', params, values));
  const refreshResources = () => client.invalidateQueries({ queryKey: ['campus', scopeKey], predicate: query => typeof query.queryKey[2] === 'string' && (query.queryKey[2].startsWith(root) || query.queryKey[2] === setupRoot), refetchType: 'none' });
  const catalogue = useNativePendingAction<InstitutionSetup>({captureOperation: useOperationContext(JSON.stringify([href, setupRoot])),  domain: 'resources', ownerHref: href, refreshPath: setupRoot,
    scope: { actorId: session.user!.id, schoolId, origin: getApiOrigin(), mode: session.environment.mode, namespaceId: session.environment.namespace_id ?? null },
    resolveRefreshPath: (value, action) => { if (action.source?.kind === 'setup_csv_import') return setupCsvRefreshPath(value, action);
      const row = confirmedResourceSetupChange(value, schoolId, action.method === 'PATCH' ? action.source?.sourceId : undefined); if (action.method === 'PATCH' && row.revision! <= action.source!.revision) throw new Error('The catalogue did not advance the reviewed source revision.');
      if (action.payload.kind === 'json' && !confirmsEquipmentDetails(row, JSON.parse(action.payload.body))) throw new Error('The catalogue did not confirm the submitted equipment details.');
      return setupRoot; },
    accepted: async (value, assertActive, action) => {
      assertActive();
      const imported = action.source?.kind === 'setup_csv_import' ? setupCsvReceipt(value, action) : null;
      const latest = imported ? await apiFetch<InstitutionSetup>(setupRoot) : value;
      assertActive();
      if (latest.school.id !== schoolId) throw new Error('The catalogue belongs to another institution.');
      if (imported) {
        await refreshResources();
        assertActive();
        client.setQueryData(['campus', scopeKey, setupRoot], latest);
        setResourceTypeImport({ commandId: action.clientId, count: imported.count, ids: imported.ids });
        return;
      }
      const options = await apiFetch<ResourceOptions>(`${root}/options`);
      assertActive();
      await refreshResources();
      assertActive();
      client.setQueryData(['campus', scopeKey, setupRoot], latest);
      client.setQueryData(['campus', scopeKey, `${root}/options`], options);
      setCatalogueSaved(current => current + 1);
    },
  });
  const write = useRecordedCommand({ captureOperation: useOperationContext(JSON.stringify([href, root])), scopeKey, domain: 'resources', root, acceptsItemResult: acceptedResourceItemBatch, onAccepted: async command => {
    const context = captureApiContext();
    if (command.kind === 'item') {
      const options = await apiFetch<ResourceOptions>(`${root}/options?${new URLSearchParams({ holding_id: command.sourceId })}`); context.assertCurrent();
      const first = options.holdings.find(item => item.id === command.sourceId); if (!first || !options.can_manage) throw new Error('The first accepted copy could not be refreshed. Keep this saved action and check again.');
      await refreshResources(); context.assertCurrent(); setCreatedItem({ id: first.id, label: `${first.name} · ${(resourceTagLabel(first.asset_tag) || first.campus_name)}`, quantity: Number(JSON.parse(command.body).quantity ?? 1) });
      if (!issuing) setCompletedHref(domainHref('/areas/resources', params, { action: undefined, loan_id: undefined, view: 'items', page: undefined, search: first.name, holding_id: first.id }));
    } else {
      const read = resourceAcceptedRefresh(command), path = `${root}/loans/${encodeURIComponent(command.sourceId)}`;
      if (read.transferred) {
        setTransferredLoan(command.sourceId); client.removeQueries({ queryKey: ['campus', scopeKey, path], exact: true });
        const current = await apiFetch<ResourcesPage>(read.path); context.assertCurrent();
        if (!Array.isArray(current.loans) || current.view !== 'loans') throw new Error('Responsibility was saved. The current loan queue could not be refreshed.');
        await refreshResources(); context.assertCurrent(); client.setQueryData(['campus', scopeKey, read.path], current); setLoanSaved(value => value + 1);
        setCompletedHref(domainHref('/areas/resources', params, { loan_id: undefined, action: undefined, view: 'loans', page: undefined })); return;
      }
      const current = await apiFetch<ResourceLoanDetail>(path); context.assertCurrent();
      if (current.id !== command.sourceId || !Number.isSafeInteger(current.revision) || current.revision < 1) throw new Error('The exact saved loan could not be refreshed.');
      await refreshResources(); context.assertCurrent(); client.setQueryData(['campus', scopeKey, path], current); setLoanSaved(value => value + 1);
      const source = command.path === `${root}/loans` ? JSON.parse(command.body).accommodation_source as { stay_id?: string } | undefined : undefined;
      if (resourceUuid(source?.stay_id)) {
        await client.invalidateQueries({ queryKey: ['campus', scopeKey], predicate: query =>
          typeof query.queryKey[2] === 'string' && query.queryKey[2].startsWith(`/api/v1/schools/${schoolId}/facilities/accommodation/stays/${source!.stay_id}`), refetchType: 'none' });
        context.assertCurrent();
        setCompletedHref(accommodationStayHref(source!.stay_id!));
      } else {
        setCompletedHref(domainHref('/areas/resources', params, { loan_id: command.sourceId, action: undefined, view: undefined, access_stay_id: undefined }));
      }
    }
  } });
  useEffect(() => { if (completedHref && !write.busy && !write.pending && !catalogue.busy) { setCompletedHref(''); complete(completedHref); } }, [completedHref, write.busy, write.pending, catalogue.busy, complete]);
  useScreenExitGuard({ blocked: write.busy || catalogue.busy });
  async function recoverCatalogue() { if (catalogue.resumeHref) { onNavigate(catalogue.resumeHref); return; } try { setCatalogueReadError(''); const context = captureApiContext(); await catalogue.recover(); context.assertCurrent(); await client.invalidateQueries({ queryKey: ['campus', scopeKey], predicate: query => typeof query.queryKey[2] === 'string' && (query.queryKey[2] === setupRoot || query.queryKey[2].startsWith(`${root}/options`)) }); context.assertCurrent(); } catch (cause) { setCatalogueReadError(cause instanceof Error ? cause.message : 'The current catalogue view could not be refreshed.'); } }
  const locked = write.locked || catalogue.locked, sharedWrite = { ...write, locked };
  const retainedCatalogue = catalogue.action?.payload.kind === 'json' ? JSON.parse(catalogue.action.payload.body) as { name?: string; code?: string; asset_tag?: string; expected_revision?: number } : null;
  const detailView = params.get('view') === 'mine' ? '?view=mine' : '';
  const detailPath = loanId && loanId !== transferredLoan && !issuing && !adding && !setup ? `${root}/loans/${encodeURIComponent(loanId)}${detailView}` : null;
  const detail = useApi<ResourceLoanDetail>(detailPath, { staleTime: 0 });
  const loanLoading = detail.isPending || detail.isFetching && !detail.error;
  const recordBack = domainHref('/areas/resources', params, { loan_id: undefined, holding_id: undefined, question_id: undefined, action: undefined });
  return <Page avoidDockOverlap={setup} header={setup && !issuing && !adding ? null : undefined} title={issuing ? 'Issue item' : adding ? 'Add an item' : setup ? 'Resource catalogue' : loanId ? (!detail.isError && detail.data?.id === loanId ? detail.data.title : 'Borrowing record') : holdingId ? 'Resource item' : 'Resources & borrowing'} refreshing={detail.isRefetching} onRefresh={loanId ? () => { void detail.refetch(); } : undefined} scrollRef={scroll}>
    <CommandFeedback write={write} />
    {catalogue.error ? <Notice tone="warning" message={catalogue.error} /> : null}{catalogueReadError ? <Notice tone="warning" message={catalogueReadError} /> : null}{catalogue.action ? <Section title="Retained catalogue action">{retainedCatalogue ? <Row title={retainedCatalogue.name ?? 'Catalogue record'} detail={`${catalogue.action.method === 'PATCH' ? 'Update' : 'Create'} · ${retainedCatalogue.code || resourceTagLabel(retainedCatalogue.asset_tag) || 'Exact selected item'}${retainedCatalogue.expected_revision ? ` · Reviewed revision ${retainedCatalogue.expected_revision}` : ''}`} /> : null}<Notice message={catalogue.canDiscardSetup ? 'Discard the retained request or refresh its saved record if it already completed.' : 'Inspect the current catalogue before continuing with this earlier save.'} /><DiscardRetainedSetupWrite writer={catalogue} /><Button title={catalogue.resumeHref ? 'Return to original catalogue action' : catalogue.action.phase === 'accepted' ? 'Refresh saved catalogue' : catalogue.action.source?.kind === 'setup_csv_import' ? 'Recover identical original request' : 'Inspect current catalogue'} busy={catalogue.busy} disabled={catalogue.blocked} onPress={() => { void recoverCatalogue(); }} /></Section> : null}
    {issuing || adding || setup || loanId || holdingId ? <ScreenBack title={stayBackHref ? 'Back to stay' : holdingId ? 'Resources' : 'Back to resources'} titleWhenReturningToFallback={!!holdingId} preferFallback={!!stayBackHref} disabled={write.busy || catalogue.busy} fallbackHref={stayBackHref ?? (issuing || adding || setup ? domainHref('/areas/resources', params, { action: undefined, loan_id: undefined, holding_id: undefined, question_id: undefined, view: undefined, access_stay_id: undefined }) : recordBack)} /> : null}
    {createdItem && !issuing && !adding ? <Section title="Copies added"><Row title={createdItem.label} detail={`${createdItem.quantity} separate ${createdItem.quantity === 1 ? 'copy' : 'copies'} accepted. The first copy can be selected for an issue.`} /><Button title="Issue the first copy" disabled={locked} onPress={() => change({ action: 'issue', holding_id: createdItem.id, loan_id: undefined, view: undefined })} /></Section> : null}
    {issuing ? stayPath && stay.isPending ? <Loading />
      : stayId !== null && (stay.isError || stay.data?.id !== stayId || stay.data.recovery_only || !stay.data.can_issue_access)
        ? <Empty title="Temporary access issue is unavailable" message="Return to the stay to review its access arrangement or link a saved loan." />
        : <ResourceIssue key={stayId ?? 'ordinary-issue'} href={href} root={root} setupRoot={setupRoot} write={sharedWrite} legacy={catalogue} saved={catalogueSaved} createdItem={createdItem} initialHoldingId={params.get('holding_id')} initialCampusId={params.get('campus_id') ?? ''} stay={stayId ? stay.data as StayRecord : undefined} stayPath={stayPath} />
      : adding ? <ResourceItemEditor root={root} setupRoot={setupRoot} write={sharedWrite} legacy={catalogue} saved={catalogueSaved} onCancel={() => change({ action: undefined })} />
      : setup ? <ResourceCatalogue setupRoot={setupRoot} write={catalogue} locked={locked} saved={catalogueSaved} resourceTypeImport={resourceTypeImport} />
      : loanId ? loanId !== transferredLoan && !detail.isPending && !detail.error && detail.data ? <ResourceLoan key={detail.data.id} root={root} loan={detail.data} write={sharedWrite} saved={loanSaved} href={href} />
        : <ResourceLoanPending loading={loanLoading} transferred={loanId === transferredLoan} error={detail.error?.message} onRetry={() => { void detail.refetch(); }} />
      : holdingId ? <ResourceItemDetail href={href} root={root} id={holdingId} locked={locked} onNavigate={onNavigate} />
      : <ResourceList href={href} root={root} params={params} onNavigate={onNavigate} write={sharedWrite} />}
  </Page>;
}
function accommodationStayHref(id: string) {
  return `/areas/accommodation?${new URLSearchParams({ stay_id: id })}`;
}
function ResourceLoanPending({ loading, transferred, error, onRetry }: {
  loading: boolean; transferred: boolean; error?: string; onRetry(): void;
}) {
  if (transferred) return <Notice message="Responsibility was saved. Current access controls the loan and its private questions; use the retained receipt above if its refreshed queue is still unavailable." />;
  return loading ? <Loading /> : <Empty title="This borrowing record could not be loaded" message={error} onRetry={onRetry} />;
}
function ResourceItemDetail({ href, root, id, locked, onNavigate }: DomainScreenProps & {
  root: string; id: string; locked: boolean;
}) {
  const query = useApi<ResourceOptions>(`${root}/options?${new URLSearchParams({ holding_id: id })}`, { staleTime: 0 });
  const matches = query.data?.can_manage === true && Array.isArray(query.data.holdings) ? query.data.holdings.filter(item => item?.id === id) : [];
  const item = matches.length === 1 && validItemBrowse(matches[0], id) ? matches[0] : undefined;
  const activeLoanHref = item?.active_loan_id ? domainHref('/areas/resources', domainParams(href), { holding_id: undefined, loan_id: item.active_loan_id }) : undefined;
  const issueHref = item?.available && item.tracking_mode === 'individual'
    ? domainHref('/areas/resources', domainParams(href), { action: 'issue', holding_id: id, loan_id: undefined, view: undefined, question_id: undefined }) : undefined;
  if (query.isPending) return <Loading />;
  if (!item || query.error) return <Empty title="This resource item could not be loaded" message={query.error?.message} onRetry={() => { void query.refetch(); }} />;
  const pooled = item.tracking_mode === 'pooled';
  const assetTag = resourceTagLabel(item.asset_tag);
  return <Section title={item.name}>
    <Facts items={[
      pooled ? { label: 'Catalogue status', value: workspaceStatusLabel(item.state) }
        : { label: 'Availability', value: item.available ? 'Available' : item.unavailable_reason ?? 'Unavailable' },
      ...(!pooled || assetTag ? [{ label: 'Asset tag', value: assetTag || 'No asset tag' }] : []),
      { label: 'Location', value: resourceItemLocation(item) },
      { label: 'Tracking', value: pooled ? 'Pooled stock' : 'Exact copy' },
      ...(pooled ? [{ label: 'Borrowing', value: 'Individual copies only' }] : []),
    ]} />
    <ControlButton title="Edit or retire equipment" disabled={locked} onPress={()=>onNavigate(`/more/setup/institution/campus?section=equipment&campus_id=${item.campus_id}&holding_id=${item.id}`)}/>
    {!pooled&&item.state!=='retired'?<ResourceItemPlans root={root} item={item} disabled={locked}/>:null}
    {activeLoanHref ? <ControlButton title="View active loan" disabled={locked} onPress={() => onNavigate(activeLoanHref)} /> : null}
    {issueHref ? <Button title="Issue this item" disabled={locked} onPress={() => onNavigate(issueHref)} /> : null}
  </Section>;
}
type ItemPlanData={reservations:Array<{id:string;borrower:string;purpose:string;starts_at:string;ends_at:string;active:boolean;revision:number}>;checks:Array<{id:string;condition:ResourceCondition;note:string;observed_at:string}>};
function ResourceItemPlans({root,item,disabled}:{root:string;item:ResourceItem;disabled:boolean}) {
  const school=useSession().schoolId!,writer=useSetupCommand(school,`resource-plans:${item.id}`),clock=useOperationClock(`resource-plans:${item.id}`),query=useApi<ItemPlanData>(`${root}/items/${item.id}/plans`);
  const [mode,setMode]=useState<'reserve'|'inspect'|null>(null),[search,setSearch]=useState(''),[borrower,setBorrower]=useState(''),[starts,setStarts]=useState(''),[ends,setEnds]=useState(''),[purpose,setPurpose]=useState(''),[condition,setCondition]=useState<ResourceCondition>('usable'),[note,setNote]=useState(''),[error,setError]=useState('');
  const people=useApi<ResourceOptions>(mode==='reserve'?`${root}/options?${new URLSearchParams({search,holding_id:item.id})}`:null),locked=disabled||writer.locked;
  const time=(value:string)=>resourceDueLabel(value,item.timezone);
  function startReserve(){const now=Date.parse(clock.now);if(Number.isFinite(now)){setStarts(new Date(now+15*60000).toISOString());setEnds(new Date(now+75*60000).toISOString());}setMode('reserve');}
  function send(action:'reserve'|'inspect'|'cancel',id=Crypto.randomUUID(),revision=0){
    setError('');
    if(action==='reserve'&&(!borrower||!purpose.trim()||Date.parse(ends)<=Date.parse(starts))){setError('Choose a borrower, purpose and valid interval.');return;}
    if(action==='inspect'&&note.trim().length<3){setError('Record the condition evidence.');return;}
    const body={action,id,expected_revision:revision,command_id:Crypto.randomUUID(),...(action==='reserve'?{borrower_person_id:borrower,starts_at:new Date(starts).toISOString(),ends_at:new Date(ends).toISOString(),purpose:purpose.trim()}:action==='inspect'?{condition,note:note.trim()}:{})};
    void writer.run({operation:'resourceItemPlan',resource:item.id,method:'POST',body}).then(result=>{if(result){setMode(null);setPurpose('');setNote('');void query.refetch();}});
  }
  return <Section title="Reservations and condition"><SetupCommandStatus writer={writer}/>
    {query.isPending?<Loading/>:query.isError?<Empty title="Resource plans unavailable" onRetry={()=>void query.refetch()}/>:<>
      {query.data?.reservations.map(value=><Row key={value.id} title={value.borrower} detail={`${value.purpose}\n${time(value.starts_at)} – ${time(value.ends_at)}`} status={!value.active?'Cancelled':Date.parse(value.ends_at)<=Date.parse(clock.now)?'Ended':'Reserved'}>
        {value.active&&Date.parse(value.ends_at)>Date.parse(clock.now)?<ControlButton title="Cancel reservation" disabled={locked} onPress={()=>Alert.alert('Cancel this reservation?','This releases the reserved interval.',[{text:'Keep reservation',style:'cancel'},{text:'Cancel reservation',onPress:()=>send('cancel',value.id,value.revision)}])}/>:null}</Row>)}
      {query.data?.checks.length?<Disclosure title="Condition history">{query.data.checks.map(value=><Row key={value.id} title={workspaceStatusLabel(value.condition)} detail={`${value.note} · ${time(value.observed_at)}`}/>)}</Disclosure>:null}
      <ControlButton title="Reserve this copy" disabled={locked} onPress={startReserve}/>
      <ControlButton title="Record condition check" disabled={locked||!!item.active_loan_id} onPress={()=>setMode('inspect')}/>
    </>}
    {mode==='reserve'?<><SearchField label="Find borrower" value={search} onChangeText={setSearch} placeholder="Name"/>
      <ChoiceMenu label="Borrower" value={borrower} options={[{value:'',label:'Choose person'},...(people.data?.people??[]).map(person=>({value:person.id,label:person.label}))]} onChange={setBorrower} disabled={locked}/>
      <OperationsTimeField label="Reserved from" now={clock.now} value={starts} onChange={setStarts} disabled={locked}/>
      <OperationsTimeField label="Reserved until" now={clock.now} value={ends} onChange={setEnds} disabled={locked}/>
      <Field label="Purpose" placeholder="e.g. Workshop" value={purpose} onChangeText={setPurpose} editable={!locked} maxLength={300}/>
      <Button title="Save reservation" disabled={locked||!borrower||purpose.trim().length<3||!starts||!ends} onPress={()=>send('reserve')}/></>:mode==='inspect'?<>
      <ChoiceMenu label="Observed condition" value={condition} options={[{value:'usable',label:'Usable'},{value:'damaged',label:'Damaged'},{value:'held',label:'Held for assessment'}]} onChange={v=>setCondition(v as ResourceCondition)} disabled={locked}/>
      <Field label="Inspection notes" placeholder="e.g. Screen and power cable checked" value={note} onChangeText={setNote} editable={!locked} maxLength={500}/>
      <Button title="Record condition" disabled={locked||note.trim().length<3} onPress={()=>send('inspect')}/></>:null}
    {mode?<ControlButton title="Close form" disabled={writer.busy} onPress={()=>setMode(null)}/>:null}{error?<Notice message={error} tone="danger"/>:null}
  </Section>;
}
function ResourceList({ root, params, onNavigate, write }: DomainScreenProps & {
  root: string; params: URLSearchParams; write: RecordedWrite;
}) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const requestedView = params.get('view');
  const view: ResourceView = requestedView === 'items' || requestedView === 'mine' ? requestedView : 'loans';
  const state = ['outstanding', 'overdue', 'returned', 'questions'].includes(params.get('state') ?? '') ? params.get('state')! : 'all';
  const page = Math.max(1, Number(params.get('page')) || 1), search = params.get('search') ?? '';
  const [draft, setDraft] = useState(search);
  const [searchTarget, setSearchTarget] = useState<string | null>(null);
  useEffect(() => { setDraft(search); }, [search]);
  const campus = useWorkspaceCampusView(params, 'resources');
  const campusId = campus.campusId ?? '';
  const list = useApi<ResourcesPage>(`${root}/workspace?${new URLSearchParams({ view, state, search, page: String(page), ...(campusId ? { campus_id: campusId } : {}) })}`, { staleTime: 0 });
  const to = (values: Record<string, string | undefined>) => domainHref('/areas/resources', params, values);
  const change = (values: Record<string, string | undefined>) => onNavigate(to(values));
  const data = list.data;
  const dirty = draft !== search && searchTarget === null;
  useScreenExitGuard({ dirty, blocked: write.busy, title: 'Leave the resource search?', message: 'Apply your search before leaving to keep it.', draftSignature: draft });
  useEffect(() => {
    if (searchTarget === null) return;
    setSearchTarget(null);
    onNavigate(searchTarget);
  }, [searchTarget, onNavigate]);
  const submitSearch = (value: string) => {
    const normalized = value.trim();
    setDraft(normalized);
    setSearchTarget(to({ search: normalized || undefined, page: undefined }));
  };
  if (list.isPending) return <Loading />;
  if (list.error || !data) return <>
    <Empty title="Resources could not be loaded" message={list.error?.message} onRetry={() => { void list.refetch(); }} />
    {campusId ? <ControlButton title="Show all campuses" disabled={write.locked} onPress={() => change({ ...campus.selectCampus(''), page: undefined })} /> : null}
  </>;
  return <>
    <CampusFilter campuses={data.campuses} value={campusId} disabled={write.locked} onChange={id => change({ ...campus.selectCampus(id), page: undefined })} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <View style={{ flex: 1, minWidth: 160 }}><DomainText>{data.totals.outstanding} out{data.totals.overdue ? ` · ${data.totals.overdue} overdue` : ''}{data.totals.questions ? ` · ${data.totals.questions} questions` : ''}</DomainText></View>
      {data.can_issue ? <ControlButton title="Issue item" kind="primary" disabled={write.locked} onPress={() => change({ action: 'issue', campus_id: campusId || undefined, campus_context: undefined })} /> : null}
    </View>
    {data.can_manage ? <SegmentedControl label="Resources views" value={data.view} options={resourceViewChoices} onChange={value => change(resourceViewChange(value))} /> : null}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 180 }}><SearchField variant="pill" label={data.view === 'items' ? 'Find equipment' : 'Find an item or borrower'} placeholder={data.view === 'items' ? 'Search items' : 'Search loans'} value={draft} onChangeText={setDraft} onSubmit={() => submitSearch(draft)} onClear={() => submitSearch('')} disabled={write.busy} /></View>
      {data.view !== 'items' ? <ChoiceMenu label="Loan status" value={state} options={resourceStatusChoices}
        onChange={value => change(resourceStatusChange(value))} /> : null}
    </View>
    {data.view === 'items' ? data.items.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{data.items.map((item, index) => {
      const pooled = item.tracking_mode === 'pooled';
      const label = resourceTagLabel(item.asset_tag) || (pooled ? 'Pooled stock' : 'No asset tag');
      const status = pooled ? `${workspaceStatusLabel(item.state)} · Inventory only` : item.available ? 'Available' : item.unavailable_reason ?? 'Unavailable';
      return <Row key={item.id} variant="plain" separator={index > 0} title={item.name} detail={label}
        icon={equipmentIcon(item.category, item.resource_type_name || item.name, item.icon_code)} onPress={() => change({ holding_id: item.id })}>
        <ResourceListSecondary label={resourceItemLocation(item)} />
        <ResourceListSecondary label={status} tone={pooled || item.state === 'retired' ? 'muted' : item.available ? 'positive' : 'warning'} />
      </Row>;
    })}</View></ListGroup> : <Empty title="No items found" message="Try another name, tag, serial number or location." />
      : data.loans.length ? <ListGroup><View style={{ paddingHorizontal: 16 }}>{data.loans.map((loan, index) => (
        <Row key={loan.id} variant="plain" separator={index > 0} title={loan.title} detail={`${[data.view === 'mine' ? loan.custodian.label : loan.borrower.label, resourceTagLabel(loan.asset_tag)].filter(Boolean).join(' · ')}\nDue ${resourceDueLabel(loan.due_at, loan.due_timezone, locale)}`}
          status={workspaceStatusLabel(loan.state)} icon="loans" statusTone={loan.state === 'overdue' ? 'warning' : loan.state === 'returned' ? 'positive' : 'muted'}
          onPress={() => change({ loan_id: loan.id })} />
      ))}</View></ListGroup> : <Empty title={search ? 'No matching loans' : 'No loans to show'} message="An issued item and its return record will appear here." />}
    <DomainPages page={data.pagination.page} hasMore={data.pagination.page * data.pagination.page_size < data.pagination.total} onChange={value => change({ page: String(value) })} />
    {data.can_issue || data.can_manage ? <Disclosure title="Resource actions"><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{data.can_issue ? <ControlButton title="Add an item" kind="secondary" disabled={write.locked} onPress={() => change({ action: 'item', loan_id: undefined })} /> : null}{data.can_manage ? <ControlButton title="Catalogue setup" kind="secondary" disabled={write.locked} onPress={() => change({ view: 'setup', action: undefined, loan_id: undefined })} /> : null}</View></Disclosure> : null}
  </>;
}
function ResourceIssue({ href, root, setupRoot, write, legacy, saved, createdItem, initialHoldingId, initialCampusId, stay, stayPath }: { href: string; root: string; setupRoot: string; write: RecordedWrite; legacy: ReturnType<typeof useNativePendingAction<InstitutionSetup>>; saved: number; createdItem: { id: string; label: string; quantity: number } | null; initialHoldingId: string | null; initialCampusId: string; stay?: StayRecord; stayPath: string | null }) {
  const clock = useOperationClock(`${root}/issue`), capture = useOperationContext(`${root}/issue`), now = clock.now;
  const [preparingIssue, setPreparingIssue] = useState(false), issueRef = useRef(false);
  const [search, setSearch] = useState(''), [submitted, setSubmitted] = useState(''), [page, setPage] = useState(1);
  const [campusId, setCampusId] = useState(initialCampusId);
  const [basis] = useState(stay);
  const [holding, setHolding] = useState<{ id: string; label: string } | null>(initialHoldingId ? { id: initialHoldingId, label: 'Selected copy' } : null), [chosenBorrower, setBorrower] = useState<{ id: string; label: string } | null>(null), [adding, setAdding] = useState(false);
  const borrower = basis?.resident ?? chosenBorrower;
  const [due, setDue] = useState(''), [purpose, setPurpose] = useState(basis ? 'Temporary accommodation access' : '');
  const [reviewed, setReviewed] = useState('');
  const originalDue = useRef('');
  const [components, setComponents] = useState<Array<{ label: string; quantity: string }>>([]), [error, setError] = useState('');
  const [addingPerson, setAddingPerson] = useState(false), [importingPeople, setImportingPeople] = useState(false);
  const invalidAccessory = components.findIndex(part => !part.label.trim() || !/^\d+$/.test(part.quantity) || Number(part.quantity) < 1 || Number(part.quantity) > 100);
  const accessoryError = invalidAccessory < 0 ? '' : `Give accessory ${invalidAccessory + 1} a name and a whole quantity from 1 to 100.`;
  useEffect(() => {
    if (!Number.isFinite(Date.parse(now)) || originalDue.current) return;
    originalDue.current = basis && Date.parse(basis.planned_ends_at) > Date.parse(now)
      ? basis.planned_ends_at : new Date(Date.parse(now) + 86400000).toISOString();
    setDue(originalDue.current);
  }, [now, basis]);
  useScreenExitGuard({ blocked: write.busy || legacy.busy || preparingIssue, dirty: !adding && !addingPerson && !importingPeople && !write.pending && (!!chosenBorrower || purpose.trim() !== (basis ? 'Temporary accommodation access' : '') || components.length > 0 || Boolean(reviewed) || Boolean(originalDue.current && due !== originalDue.current) || !!holding && holding.id !== initialHoldingId), onLeave: () => { setBorrower(null); setPurpose(''); setComponents([]); setReviewed(''); setHolding(null); } });
  const query = new URLSearchParams({ search: submitted, page: String(page), ...(holding ? { holding_id: holding.id } : {}), ...(borrower ? { person_id: borrower.id } : {}), ...(campusId ? { campus_id: campusId } : {}) });
  const options = useApi<ResourceOptions>(`${root}/options?${query}`);
  const lastCreated = useRef(createdItem?.id); useEffect(() => { if (createdItem && createdItem.id !== lastCreated.current) { lastCreated.current = createdItem.id; setHolding(createdItem); setReviewed(''); setAdding(false); } }, [createdItem]);
  if (options.isPending) return <Loading />;
  if (options.error || !options.data) return <>
    <Empty title="Issuing is unavailable" message={options.error?.message ?? 'The current issue options could not be loaded.'} onRetry={() => { void options.refetch(); }} />
    {campusId ? <ControlButton title="Show all campuses" disabled={write.locked} onPress={() => { setCampusId(''); setPage(1); }} /> : null}
  </>;
  if (!options.data.can_manage) return <Empty title="You can’t issue items" message="Ask someone responsible for resources to issue this item." />;
  const data = options.data;
  const selectedItem = data.holdings.find(value => value.id === holding?.id), selectedBorrower = data.people.find(value => value.id === borrower?.id);
  const itemZone = selectedItem?.timezone;
  const issueReview = JSON.stringify([selectedItem?.id, selectedItem?.revision, itemZone, selectedBorrower?.id, due]);
  const confirmed = reviewed === issueReview;
  const availableItems = data.holdings.filter(item => item.id !== holding?.id && item.available && item.tracking_mode === 'individual' && (!campusId || item.campus_id === campusId));
  const issue = async () => {
    if (write.locked || issueRef.current) return;
    setError('');
    if (!holding || !borrower || !confirmed || purpose.trim().length < 5) return;
    if (!selectedItem?.available || selectedItem.tracking_mode !== 'individual' || !selectedBorrower) { setError('Review the current available copy and active campus borrower before issuing.'); return; }
    if (!Number.isFinite(Date.parse(due))) { setError('Choose a valid due time.'); return; }
    if (accessoryError) { setError(accessoryError); return; }
    issueRef.current = true; setPreparingIssue(true);
    try {
      const assertCurrent = capture(), at = await clock.read(); assertCurrent();
      if (Date.parse(due) <= Date.parse(at)) throw new Error('Choose a due time after this issue.');
      if (itemZone) {
        const fresh = await options.refetch();
        assertCurrent();
        if (fresh.error) throw fresh.error;
        const current = fresh.data?.holdings.find(value => value.id === holding.id);
        if (!fresh.data?.can_manage || !current?.available || current.revision !== selectedItem.revision || current.timezone !== itemZone) {
          setReviewed('');
          throw new Error('The selected item changed. Review the item and its due time again.');
        }
      }
      if (basis && stayPath) {
        const current = await apiFetch<StayDetail>(stayPath); assertCurrent();
        if (current.id !== basis.id || current.revision !== basis.revision || current.recovery_only ||
            current.resident.id !== borrower.id || current.can_issue_access !== true)
          throw new Error('The stay changed. Return to Accommodation and review its current access arrangement.');
      }
      await write.run({ path: `${root}/loans`, body: { expected_revision: 0, holding_id: holding.id, borrower_person_id: borrower.id,
        ...(basis ? { accommodation_source: { stay_id: basis.id, revision: basis.revision } } : {}),
        ...(itemZone ? { expected_item_timezone: itemZone } : {}),
        due_at: due, custody_confirmed: true, custody_purpose: purpose.trim(), components: components.map(part => ({ label: part.label.trim(), quantity: Number(part.quantity) })) } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The issue could not be prepared.'); }
    finally { issueRef.current = false; setPreparingIssue(false); }
  };
  if (adding) return <><ScreenBack title="Back to issue" priority={10} onPress={() => setAdding(false)} /><ResourceItemEditor root={root} setupRoot={setupRoot} write={write} legacy={legacy} saved={saved} onCancel={() => setAdding(false)} /></>;
  if (importingPeople) return <><ScreenBack title="Back to issue" priority={10} onPress={() => setImportingPeople(false)} /><NativePeopleBulkCreate href={href} onDone={people => { if (people.length === 1) setBorrower(people[0]!); setReviewed(''); setImportingPeople(false); void options.refetch(); }} onClose={() => setImportingPeople(false)} /></>;
  if (addingPerson) return <><ScreenBack title="Back to issue" priority={10} onPress={() => setAddingPerson(false)} /><NativePeopleCreate href={href} onCreated={person => { setBorrower(person); setReviewed(''); setAddingPerson(false); }} onClose={() => setAddingPerson(false)} /></>;
  return <>
    {basis ? <Notice message="Choose the item you are handing to this resident. After saving, link the saved loan to the stay in Accommodation." /> : null}
    <Button title="Add an item without losing this issue" kind="secondary" disabled={write.locked} onPress={() => setAdding(true)} />
    <SearchField variant="pill" label="Find an item or campus person" placeholder="Equipment, location or person" value={search} disabled={write.locked} onChangeText={setSearch}
      submitLabel="Search choices" onSubmit={() => { setSubmitted(search.trim()); setPage(1); }} onClear={() => { setSubmitted(''); setPage(1); }} />
    <Section title="Item">
      <CampusFilter label="Item campus" campuses={data.campuses} value={campusId} disabled={write.locked} onChange={id => { setCampusId(id); setPage(1); }} />
      {holding ? <Row title={selectedItem ? [selectedItem.name, resourceTagLabel(selectedItem.asset_tag)].filter(Boolean).join(' · ') : holding.label} detail={selectedItem ? resourceItemLocation(selectedItem) : undefined} status={selectedItem?.available ? 'Selected copy' : selectedItem?.unavailable_reason ?? 'Current copy unavailable'} /> : <DomainText>Choose one available, individually tracked copy.</DomainText>}
      {!holding && availableItems.length === 0 ? <DomainText>No available items on this page. Try another search or add an item.</DomainText> : null}
      {availableItems.map(item => {
        const label = [item.name, resourceTagLabel(item.asset_tag), resourceItemLocation(item)].filter(Boolean).join(' · ');
        return <Button key={item.id} title={label} kind="secondary" disabled={write.locked} onPress={() => { setHolding({ id: item.id, label }); setReviewed(''); }} />;
      })}
    </Section>
    <Section title="Borrower">
      {borrower ? <Row title={borrower.label} status="Responsible for this item" /> : null}
      {!basis && data.can_add_people ? <><ControlButton title="Add or reuse a person" disabled={write.locked} onPress={() => setAddingPerson(true)} /><ControlButton title="Import people" disabled={write.locked} onPress={() => setImportingPeople(true)} /></> : null}
      {!basis ? data.people.map(person => <Button key={person.id} title={person.label} kind={borrower?.id === person.id ? 'primary' : 'secondary'} disabled={write.locked} onPress={() => setBorrower(person)} />) : null}
      <DomainPages page={page} hasMore={page * data.pagination.page_size < Math.max(data.pagination.people_total, data.pagination.holdings_total)} disabled={write.locked} onChange={setPage} />
    </Section>
    {selectedItem && originalDue.current && itemZone ? <RecordedZonedTimeField key={itemZone} label="Due back"
      initial={due} timezone={itemZone} clockLabel="Item campus time" onChange={setDue} disabled={write.locked || preparingIssue} grouped />
      : selectedItem && !itemZone ? <NativeTimeField label="Due back" precision="minute" value={due} onChange={setDue} disabled={write.locked || preparingIssue || !Number.isFinite(Date.parse(now))} minimumDate={Number.isFinite(Date.parse(now)) ? new Date(now) : undefined} /> : null}{clock.error ? <><Notice tone="warning" message={clock.error} /><ControlButton title="Refresh campus time" onPress={() => void clock.read().catch(cause => setError(String(cause)))} /></> : null}
    <Field label="Purpose" value={purpose} onChangeText={setPurpose} editable={!write.locked} placeholder="e.g. Lab demonstration" maxLength={500} />
    <Section title="Accessories · optional">
      {components.map((part, index) => <View key={index} style={{ gap: 8 }}>
        <Field label={`Accessory ${index + 1}`} placeholder="For example, power cable" value={part.label} editable={!write.locked && !preparingIssue} onChangeText={label => setComponents(previous => previous.map((value, at) => at === index ? { ...value, label } : value))} />
        <Field label={`Accessory ${index + 1} quantity`} keyboardType="number-pad" value={part.quantity} editable={!write.locked && !preparingIssue} onChangeText={quantity => setComponents(previous => previous.map((value, at) => at === index ? { ...value, quantity } : value))} />
        <ControlButton title={`Remove accessory ${index + 1}`} alignStart disabled={write.locked || preparingIssue} onPress={() => setComponents(previous => previous.filter((_value, at) => at !== index))} />
      </View>)}
      {accessoryError ? <DomainText>{accessoryError}</DomainText> : null}
      <ControlButton title="Add accessory" alignStart disabled={write.locked || preparingIssue || components.length >= 20} onPress={() => setComponents(previous => [...previous, { label: '', quantity: '1' }])} />
    </Section>
    <DomainText>Custodian · {data.actor.label}</DomainText>
    <LabeledSwitch label="I am issuing this item and taking responsibility for its return record." value={confirmed} onChange={value => setReviewed(value ? issueReview : '')} disabled={write.locked} />
    {error ? <Notice message={error} tone="danger" /> : null}
    <Button title="Issue item" busy={write.busy || preparingIssue} disabled={write.locked || preparingIssue || !due || !selectedItem?.available || !selectedBorrower || !confirmed || purpose.trim().length < 5 || !!accessoryError} onPress={() => void issue()} />
  </>;
}
type LoanAction = ResourceQuestionEditor | 'return' | 'correct' | 'due' | 'reply' | 'resolve' | 'custody';
type QuestionEditorState = { kind: ResourceQuestionEditor; revision: number; note: string; claimedAt: string; epoch: number };
type QuestionReview = { details: ResourceQuestionDetails; confirm(): void; cancel(): void };
const questionEditorKind = (action: LoanAction | null): action is ResourceQuestionEditor => action === 'question' || action === 'claim';

function ResourceListSecondary({ label, tone = 'muted' }: { label: string; tone?: 'muted' | 'positive' | 'warning' }) {
  const { colors } = useTheme();
  return <Text numberOfLines={tone === 'muted' ? 1 : undefined} accessibilityLabel={label}
    style={{ color: colors[tone], fontSize: 13, lineHeight: 19, fontWeight: tone === 'muted' ? '400' : '600' }}>{label}</Text>;
}

function ResourceLoan({ root, loan, write, saved, href }: { root: string; loan: ResourceLoanDetail; write: RecordedWrite; saved: number; href: string }) {
  const { locale } = useInstitutionCalendarPreferences(useSession().schoolId);
  const clock = useOperationClock(`${root}/loans/${loan.id}`);
  const route = useRoute(), back = useHeaderBack(route.key);
  const [action, setAction] = useState<LoanAction | null>(null), [questionId, setQuestionId] = useState(''), [supersedes, setSupersedes] = useState(''), [reviewedRevision, setReviewedRevision] = useState(loan.revision), [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState(''), [due, setDue] = useState(loan.due_at), [observed, setObserved] = useState('');
  const [parts, setParts] = useState<Record<string, { quantity: string; condition: ResourceCondition }>>({}), [confirmed, setConfirmed] = useState(false), [error, setError] = useState(''), [now, setNow] = useState('');
  const [questionReview, setQuestionReview] = useState<QuestionReview | null>(null), [questionBusy, setQuestionBusy] = useState(false);
  const editor = useRef<QuestionEditorState | null>(null), nextEditorEpoch = useRef(0);
  const reviewPending = useRef(false), cancelReview = useRef<(() => void) | undefined>(undefined), mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; cancelReview.current?.(); }; }, []);
  const out = loan.parts.filter(part => part.outstanding_quantity > 0), source = `${root}/loans/${encodeURIComponent(loan.id)}`;
  const captureOperation = useOperationContext(JSON.stringify([href, source]));
  const lastSaved = useRef(saved); useEffect(() => { if (lastSaved.current !== saved) { lastSaved.current = saved; editor.current = null; setAction(null); setNote(''); setConfirmed(false); setReviewedRevision(loan.revision); } }, [saved, loan.revision]);
  const changed = Boolean(action && reviewedRevision !== loan.revision), locked = write.locked || reviewing, returns = currentResourceReturns(loan);
  const formKind = questionEditorKind(action) ? action : null;
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const claimTimeLabel = `When did you return it? · ${deviceZone}`;
  const claimClock = action === 'claim' && Number.isFinite(Date.parse(now)) ? new Date(now) : undefined;
  const canQuestion = loan.can_question && Array.isArray(loan.questions) && !loan.questions.some(question => question.state === 'open');
  const formLocked = locked || !!questionReview || questionBusy;
  const details = formKind && (formKind === 'question' || out.length)
    ? resourceQuestionDetails(formKind, note, observed, now, loan.issued_at) : undefined;
  const latest = useRef({ loan, locked, canQuestion });
  latest.current = { loan, locked, canQuestion };
  const closeEditor = () => { editor.current = null; setAction(null); setNote(''); setParts({}); setConfirmed(false); setError(''); write.clearUnretainedError(); };
  useScreenExitGuard({ blocked: write.busy || reviewing || questionBusy, dirty: action !== 'custody' && !!action && (!!note.trim() || Object.keys(parts).length > 0 || confirmed || action === 'due' && due !== loan.due_at || action === 'claim' && !!observed),
    onLeave: () => { cancelReview.current?.(); closeEditor(); } });
  let receivable: ReturnType<typeof resourceReceivableParts> = [], missingReturn = '';
  try { if (action === 'return' || action === 'correct') receivable = resourceReceivableParts(loan, action === 'correct' ? supersedes : ''); } catch (cause) { missingReturn = cause instanceof Error ? cause.message : 'Choose the current return receipt.'; }
  const currentClock = clock.read;
  const choose = async (value: LoanAction | null, id = '') => {
    if (reviewPending.current) return;
    write.clearUnretainedError();
    editor.current = questionEditorKind(value) ? { kind: value, revision: loan.revision, note: '', claimedAt: '', epoch: ++nextEditorEpoch.current } : null;
    const activeEditor = editor.current;
    if (value === 'due') setDue(loan.due_at);
    setAction(value); setQuestionId(id); setSupersedes(''); setParts({}); setNote(''); setError(''); setConfirmed(false); setReviewedRevision(loan.revision);
    if (value === 'return' || value === 'correct' || value === 'claim') {
      setReviewing(true);
      try {
        const context = captureApiContext(), at = await currentClock(); context.assertCurrent();
        if (editor.current !== activeEditor) return;
        setNow(at); setObserved(value === 'claim' ? '' : at);
      } catch (cause) {
        if (editor.current !== activeEditor) return;
        setNow(''); setObserved('');
        setError(cause instanceof Error ? cause.message : 'The current campus time is unavailable.');
      } finally { setReviewing(false); }
    }
  };
  function editNote(value: string) {
    if (reviewPending.current) return;
    if (editor.current) {
      editor.current.note = value;
      editor.current.epoch = ++nextEditorEpoch.current;
    }
    setNote(value);
  }
  function editObserved(value: string) {
    if (reviewPending.current) return;
    if (editor.current) {
      editor.current.claimedAt = value;
      editor.current.epoch = ++nextEditorEpoch.current;
    }
    setObserved(value);
  }
  function openManualQuestionReview() {
    const draft = editor.current;
    if (!draft || !details || locked || changed || !canQuestion || reviewPending.current ||
        draft.kind !== formKind || draft.revision !== loan.revision || draft.note !== note ||
        draft.kind === 'claim' && draft.claimedAt !== observed) return;
    try {
      const assertOperation = captureOperation(), draftEpoch = draft.epoch;
      reviewPending.current = true;
      const settle = () => {
        reviewPending.current = false;
        cancelReview.current = undefined;
        if (mounted.current) { setQuestionReview(null); setQuestionBusy(false); }
      };
      let confirming = false;
      const confirm = async () => {
        if (!reviewPending.current || confirming) return;
        confirming = true;
        setQuestionBusy(true);
        setError('');
        try {
          assertOperation();
          const current = latest.current;
          if (!mounted.current || editor.current !== draft || draft.epoch !== draftEpoch ||
              current.locked || !current.canQuestion || current.loan.id !== loan.id ||
              current.loan.revision !== loan.revision || current.loan.custodian.id !== loan.custodian.id) {
            throw new Error('This loan or question changed. Your entries were kept.');
          }
          const { claimed_return_at, ...question } = details;
          await write.run({ sourceId: loan.id, path: `${source}/questions`, body: {
            ...question, expected_revision: loan.revision, ...(claimed_return_at ? { claimed_return_at } : {}),
          } });
        } catch (cause) {
          if (mounted.current) setError(cause instanceof Error ? cause.message : 'Check the saved question result.');
        } finally { settle(); }
      };
      cancelReview.current = settle;
      setQuestionReview({ details, confirm: () => void confirm(), cancel: () => { if (!confirming) settle(); } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'This question could not be reviewed.'); }
  }
  function chooseReturn(id: string) { const receipt = returns.find(value => value.id === id); setSupersedes(id); setParts(Object.fromEntries(receipt?.parts.map(part => [part.part_id, { quantity: String(part.quantity), condition: part.condition }]) ?? [])); setObserved(receipt?.observed_at ?? now); setConfirmed(false); setError(''); }
  const dueValid = Date.parse(due) > Date.parse(loan.issued_at) && Date.parse(due) !== Date.parse(loan.due_at);
  const submit = async () => {
    setError(''); if (!action || action !== 'due' && !confirmed || questionEditorKind(action)) return;
    if (changed) { setError('Review the changed loan before recording your retained entries.'); return; }
    const body: Record<string, unknown> = { expected_revision: reviewedRevision };
    let suffix = '';
    if (action === 'return' || action === 'correct') {
      setReviewing(true);
      try { const context = captureApiContext(), at = await currentClock(); context.assertCurrent(); setNow(at); Object.assign(body, resourceReturnBody(loan, { correction: action === 'correct', supersedes: action === 'correct' ? supersedes : '', observedAt: observed, reason: note, received: parts }, at)); suffix = 'returns'; }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'The return could not be reviewed.'); setReviewing(false); return; }
    } else if (action === 'due') { if (!dueValid || note.trim().length < 3) return; suffix = 'due-date'; Object.assign(body, { due_at: due, reason: note.trim() }); }
    else { if (note.trim().length < 3 || !questionId) return; suffix = `questions/${encodeURIComponent(questionId)}/${action === 'reply' ? 'replies' : 'resolve'}`; body.note = note.trim(); }
    try { await write.run({ sourceId: loan.id, path: `${source}/${suffix}`, body }); } finally { setReviewing(false); }
  };
  if (action === 'custody') return <ResourceCustodyEditor root={root} loan={loan} write={write} onClose={() => setAction(null)} />;
  return <>
    <Facts items={[
      { label: 'Status', value: <ResourceLoanStatus state={loan.state} /> }, { label: 'Due', value: resourceDueLabel(loan.due_at, loan.due_timezone, locale) },
      { label: 'Borrower', value: loan.borrower.label }, { label: 'Custodian', value: loan.custodian.label },
      { label: 'Issued', value: domainDate(loan.issued_at, undefined, locale) }, ...(loan.asset_tag ? [{ label: 'Asset tag', value: resourceTagLabel(loan.asset_tag) }] : []),
    ]} />
    <Section title={out.length ? 'Still out' : 'Return record'}>
      <ListGroup inset>{loan.parts.map((part, index) => <Row key={part.id} variant="plain" separator={index > 0}
        title={part.label} detail={`${part.quantity} issued`} status={part.outstanding_quantity ? `${part.outstanding_quantity} still out` : `Received · ${part.condition}`} />)}</ListGroup>
    </Section>
    {!action ? <>
      {loan.can_record_return && out.length ? <Button title="Record return" disabled={locked} onPress={() => { void choose('return'); }} /> : null}
      {loan.can_record_return || loan.can_change_due && out.length || loan.can_change_custodian || canQuestion ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {loan.can_record_return ? <ControlButton title="Correct return record" disabled={locked} onPress={() => { void choose('correct'); }} /> : null}
        {loan.can_change_due && out.length ? <ControlButton title="Change due date" disabled={locked} onPress={() => { void choose('due'); }} /> : null}
        {loan.can_change_custodian ? <ControlButton title={loan.custody_recovery ? 'Restore responsibility' : 'Change responsibility'} disabled={locked} onPress={() => { void choose('custody'); }} /> : null}
        {canQuestion ? <><ControlButton title="Question this record" disabled={locked} onPress={() => { void choose('question'); }} />
          {out.length ? <ControlButton title="I already returned this" disabled={locked} onPress={() => { void choose('claim'); }} /> : null}</> : null}
      </View> : null}
    </> : <Section title={questionReview ? 'Review private question' : { return: 'Record what you received', correct: 'Correct return record', due: 'Change due date', question: 'Question this record', claim: 'Report an earlier return', reply: 'Reply to question', resolve: 'Resolve question' }[action]}>
      {formKind ? <ScreenBack title={questionReview ? 'Back to question' : 'Back to loan'} priority={10} disabled={write.busy || reviewing || questionBusy} onPress={questionReview?.cancel ?? closeEditor} preservesDraft={questionReview ? true : undefined} /> : null}
      {changed ? <><Notice tone="warning" message="This loan changed. Your entries were kept. Review the current outstanding quantities and history before continuing." /><Button title="Review current loan with these entries" kind="secondary" disabled={formLocked} onPress={() => {
        if (editor.current) { editor.current.revision = loan.revision; editor.current.epoch = ++nextEditorEpoch.current; }
        setReviewedRevision(loan.revision); setConfirmed(false);
      }} /></> : null}
      {action === 'return' || action === 'correct' ? <>
        {action === 'correct' ? <Section title="Return being corrected"><Button title="Add a missed return" kind={!supersedes ? 'primary' : 'secondary'} disabled={locked} onPress={() => chooseReturn('')} />{returns.map(receipt => <Button key={receipt.id} title={`${domainDate(receipt.recorded_at, undefined, locale)} · ${receipt.actor_label}`} kind={supersedes === receipt.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => chooseReturn(receipt.id)} />)}{loan.history_has_more ? <Notice message="Only the recent receipt window is available here. Older exact returns need the owning complete record." /> : null}</Section> : null}
        <Notice message={supersedes ? 'Keep only what was actually received in this exact return. Unticking every part reopens that return. The original receipt stays in history.' : 'Select only what you actually received. Anything missing stays out.'} />
        {missingReturn ? <Notice tone="warning" message={missingReturn} /> : null}
        {receivable.map(part => <View key={part.id}><LabeledSwitch label={`${part.label} · up to ${part.receivable_quantity} in this return`} value={Boolean(parts[part.id])} disabled={locked} onChange={selected => setParts(previous => { const next = { ...previous }; if (selected) next[part.id] = { quantity: String(part.receivable_quantity), condition: 'usable' }; else delete next[part.id]; return next; })} />
          {parts[part.id] ? <><Field label="Quantity received" placeholder="e.g. 2" value={parts[part.id]!.quantity} keyboardType="number-pad" editable={!locked} onChangeText={quantity => setParts(previous => ({ ...previous, [part.id]: { ...previous[part.id]!, quantity } }))} /><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{(['usable', 'damaged', 'held'] as const).map(condition => <Button key={condition} title={condition === 'held' ? 'Needs checking' : condition === 'usable' ? 'Usable' : 'Damaged'} kind={parts[part.id]?.condition === condition ? 'primary' : 'secondary'} disabled={locked} onPress={() => setParts(previous => ({ ...previous, [part.id]: { ...previous[part.id]!, condition } }))} />)}</View></> : null}
        </View>)}
        {reviewing ? <Loading /> : <NativeTimeField label="Received on" value={observed} onChange={setObserved} disabled={locked || !Number.isFinite(Date.parse(now))} minimumDate={new Date(loan.issued_at)} maximumDate={Number.isFinite(Date.parse(now)) ? new Date(Math.max(Date.parse(now), Date.parse(loan.issued_at))) : undefined} />}
      </> : action === 'due' ? loan.due_timezone ? <RecordedZonedTimeField label="New due date" initial={due} timezone={loan.due_timezone}
        clockLabel="Item campus time" onChange={setDue} disabled={locked} grouped />
        : <NativeTimeField label="New due date" value={due} onChange={setDue} disabled={locked} /> : action === 'claim' ? <>
        <Notice message={`Your report goes to ${loan.custodian.label}, the custodian for this loan. The return still needs to be recorded.`} />
        {reviewing ? <Loading /> : <TemporalField label={claimTimeLabel} rowLabel={claimTimeLabel} mode="datetime" value={observed} onChange={editObserved} disabled={formLocked || !claimClock}
          timeZone={deviceZone} resolveRepeatedTimes minimumDate={new Date(loan.issued_at)} maximumDate={claimClock} initialDate={claimClock} />}
      </> : null}
      {action === 'question' && !questionReview ? <DomainText>Your question goes to {loan.custodian.label}, the custodian for this loan.</DomainText> : null}
      <Field label={action === 'due' ? 'Reason' : action === 'return' ? 'Return note · optional' : action === 'correct' ? 'Correction reason' : action === 'question' ? 'Your question' : action === 'claim' ? 'Return details' : 'Note'} value={note} onChangeText={value => editNote(value)} editable={!formLocked} placeholder={action === 'due' ? 'e.g. The class using the equipment was rescheduled' : action === 'return' ? 'e.g. Case returned with the camera' : action === 'correct' ? 'e.g. The returned cable was left off the earlier record' : action === 'question' ? 'For example, was the carrying case included in the return?' : action === 'claim' ? 'For example, I handed the equipment to the service desk' : undefined} multiline maxLength={1000} />
      {error ? <Notice message={error} tone="danger" /> : null}
      {formKind ? questionReview ? <>
        <Facts items={[{ label: 'Borrowing record', value: loan.title }, { label: 'Custodian', value: loan.custodian.label },
          ...(questionReview.details.claimed_return_at ? [{ label: 'Reported return', value: domainDate(questionReview.details.claimed_return_at, undefined, locale) }] : [])]} />
        <Notice message="This sends your private note to the named custodian." />
        <Button title="Send question" busy={questionBusy || write.busy} disabled={questionBusy || locked || changed} onPress={questionReview.confirm} />
        <Button title="Keep editing" kind="secondary" disabled={questionBusy || write.busy} onPress={questionReview.cancel} />
      </> : <Button title="Review question" busy={questionBusy} disabled={formLocked || changed || !canQuestion || !details} onPress={openManualQuestionReview} /> : <>
        {action === 'due' ? <DomainText>{!dueValid ? 'Choose a different due date and time after the item was issued.' : note.trim().length < 3 ? 'Enter a short reason for the change.' : 'The new due date will be recorded in the loan history.'}</DomainText> : <LabeledSwitch label={action === 'return' || action === 'correct' ? 'I checked these actual items and quantities.' : 'I reviewed this action.'} value={confirmed} onChange={setConfirmed} disabled={locked} />}
        <Button title={action === 'return' ? 'Record received' : action === 'correct' ? 'Save correction' : action === 'due' ? 'Save due date' : 'Save'} busy={write.busy || reviewing} disabled={locked || changed || Boolean(missingReturn) || action === 'due' && !dueValid || (action === 'return' || action === 'correct') && (!Number.isFinite(Date.parse(now)) || !Number.isFinite(Date.parse(observed))) || action !== 'due' && !confirmed || action !== 'return' && note.trim().length < 3} onPress={() => { void submit(); }} />
      </>}
      {!questionReview ? <Button title="Cancel" kind="secondary" disabled={formLocked || !!formKind && back.disabled} onPress={formKind ? back.onPress : closeEditor} /> : null}
    </Section>}
    {loan.questions.length ? <Section title="Private questions">{loan.questions.map(question => <View key={question.id} style={{ gap: 8 }}><Row title={question.kind === 'returned_claim' ? 'Reported return' : 'Record question'} detail={`${question.note}\n${question.reporter.label} · ${domainDate(question.created_at, undefined, locale)}`} status={question.state} />{question.replies.slice().reverse().map(reply => <Row key={reply.id} title={reply.note} detail={`${reply.actor_label} · ${domainDate(reply.recorded_at, undefined, locale)}`} status={reply.action} />)}{question.state === 'open' && !action ? <>{loan.can_reply ? <Button title="Reply" kind="secondary" disabled={write.locked} onPress={() => choose('reply', question.id)} /> : null}{loan.can_resolve ? <Button title="Resolve question" kind="secondary" disabled={write.locked} onPress={() => choose('resolve', question.id)} /> : null}</> : null}</View>)}</Section> : null}
    <Disclosure title="Loan history">{loan.history.map(receipt => <Row key={receipt.id} variant="plain" title={resourceReceiptTitle(receipt.action)} detail={resourceReceiptDetail(receipt, loan.parts, value => domainDate(value, undefined, locale), value => resourceDueLabel(value, loan.due_timezone, locale))} />)}{loan.history_has_more ? <DomainText>Earlier history is available through the complete campus record.</DomainText> : null}</Disclosure>
  </>;
}
