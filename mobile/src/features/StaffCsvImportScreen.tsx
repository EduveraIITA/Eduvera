import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { InstitutionSetup } from '../../../packages/contracts/src/institution';
import { diningInput } from '../../../packages/contracts/src/dining-time';
import { staffCsvColumns, staffCsvLimits, type StaffCsvReceipt } from '../../../packages/contracts/src/staff-csv';
import { useSession } from '../auth/SessionProvider';
import { apiFetch, getApiOrigin } from '../lib/api';
import { useNativePendingAction } from '../lib/native-pending-action';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { useApi } from '../lib/query';
import { shareLocalText } from '../lib/share-local-document';
import { readStaffCsv, staffCsvCommands, staffCsvReceipt, staffCsvReview, type StaffCsvNameCheck, type StaffCsvReviewRow } from '../lib/staff-csv';
import { useOperationClock } from '../lib/use-operation-clock';
import { useOperationContext } from '../lib/use-operation-context';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Facts, InfoDisclosure } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { Button, Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { DomainPages } from './DomainScreenSupport';

const directory = '/more/setup/responsibilities';
export const staffCsvHref = `${directory}?section=import`;
const template = `${staffCsvColumns.join(',')}\r\nAsha,Example,STAFF-01,Teacher,teaching,full_time\r\nRohan,Example,STAFF-02,"Facilities coordinator, evening",non_teaching,part_time\r\n`;
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The staff import could not be prepared.';

export function StaffCsvImportScreen({ href, schoolId, readPaused, occupiedCodes, onNavigate }: {
  href: string; schoolId: string; readPaused?: boolean | undefined; occupiedCodes: readonly string[]; onNavigate(href: string): void;
}) {
  const { user, scopeKey, environment } = useSession();
  const capture = useOperationContext(href), clock = useOperationClock(href), queryClient = useQueryClient();
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}`;
  const endpoint = `${root}/staff/profiles/intake-batches/`;
  const setup = useApi<InstitutionSetup>(`${root}/institution-setup/`);
  const [text, setText] = useState(''), [fileName, setFileName] = useState(''), [campusId, setCampusId] = useState(''), [date, setDate] = useState('');
  const [review, setReview] = useState<{ campusId: string; campusName: string; date: string; rows: StaffCsvReviewRow[] } | null>(null);
  const [page, setPage] = useState(1), [notice, setNotice] = useState(''), [receipt, setReceipt] = useState<StaffCsvReceipt | null>(null);
  const [working, setWorking] = useState(false);
  const writer = useNativePendingAction({
    captureOperation: capture,
    scope: { actorId: user!.id, schoolId, mode: environment.mode, namespaceId: environment.namespace_id ?? null, origin: getApiOrigin() },
    domain: 'people', ownerHref: href, refreshPath: `${root}/staff/workspace/`,
    resolveRefreshPath: (value, action) => {
      staffCsvReceipt(value, action);
      return `${endpoint}${action.clientId}/`;
    },
    accepted: async (value, assertCurrent, action) => {
      const verified = staffCsvReceipt(value, action);
      await queryClient.invalidateQueries({ queryKey: ['campus', scopeKey] });
      assertCurrent();
      setReceipt(verified); setText(''); setReview(null); setPage(1);
    },
  });
  const locked = working || writer.locked || readPaused || setup.isError;
  const campuses = setup.data?.campuses.filter(item => item.status === 'active') ?? [];
  const campus = campuses.find(item => item.id === (campusId || (campuses.length === 1 ? campuses[0]?.id : '')));
  const effectiveDate = date || (campus && clock.now ? diningInput(clock.now, campus.timezone).slice(0, 10) : '');
  const selected = review?.rows.filter(row => row.decision && row.decision !== 'skip').length ?? 0;
  const ready = !!review && !review.rows.some(row => !row.decision) && selected > 0;
  useScreenExitGuard({ dirty: !!text.trim() && !writer.action && !receipt, blocked: writer.busy || working,
    title: 'Leave staff import?', message: 'Your unsubmitted CSV will be discarded.' });

  async function runLocal(operation: (assertCurrent: () => void) => Promise<void>) {
    setNotice(''); setWorking(true);
    try { await operation(capture()); }
    catch (error) { setNotice(errorMessage(error)); }
    finally { setWorking(false); }
  }

  async function chooseFile(assertCurrent: () => void) {
    const file = await pickPrivateFile(['text/csv','text/plain','application/vnd.ms-excel'], staffCsvLimits.bytes);
    if (!file) return;
    try {
      assertCurrent();
      if (!/\.csv$/i.test(file.name)) throw new Error('Choose a UTF-8 .csv file.');
      const value = await readPrivateFile(file.uri, staffCsvLimits.bytes);
      assertCurrent();
      setText(new TextDecoder('utf-8', { fatal: true }).decode(value.bytes));
      setFileName(file.name);
    } finally { await removePrivateFile(file.uri).catch(() => {}); }
  }

  async function reviewCsv(assertCurrent: () => void) {
    if (!campus || !effectiveDate) return;
    const rows = readStaffCsv(text);
    const names = rows.map(row => ({ row_id: String(row.row_number), name: row.name }));
    const checked = await apiFetch<{ results: StaffCsvNameCheck[] }>(`${root}/people/participants/name-check`, {
      method: 'POST', body: JSON.stringify({ names }),
    });
    assertCurrent();
    setReview({ campusId: campus.id, campusName: campus.name, date: effectiveDate,
      rows: staffCsvReview(rows, checked.results, occupiedCodes) });
    setPage(1);
  }

  async function save() {
    if (locked || !ready || !review) return;
    try {
      setNotice('');
      if (!campuses.some(item => item.id === review.campusId)) throw new Error('The selected campus changed. Review the file again.');
      await writer.run({ endpoint, serverKey: 'idempotency_key', body: {
        campus_placement: { campus_id: review.campusId, effective_from: review.date },
        rows: staffCsvCommands(review.rows),
      } });
    } catch (error) { setNotice(errorMessage(error)); }
  }

  const rowsPerPage = 8;
  return <Page title="Import staff" avoidDockOverlap>
    <ScreenBack title="Back to staff directory" preferFallback fallbackHref={directory} disabled={writer.busy || working} />
    {notice || writer.error ? <Notice tone="warning" message={notice || writer.error} /> : null}
    {writer.action ? <Section title="Recover staff import">
      {writer.resumeHref ? <Button title="Open retained People action" onPress={() => onNavigate(writer.resumeHref!)} /> :
        <Button title="Confirm staff import" disabled={!!readPaused} busy={writer.busy} onPress={() => void writer.recover()} />}
    </Section> : receipt ? <Section title="Staff imported">
      <Notice tone="success" message={`${receipt.profiles.length} ${receipt.profiles.length === 1 ? 'Work Profile' : 'Work Profiles'} added to onboarding.`} />
      {receipt.profiles.slice((page - 1) * rowsPerPage, page * rowsPerPage).map(item =>
        <Row key={item.profile_id} title={item.staff_code} detail={`CSV row ${item.row_number}`} attentionHref={`${directory}/${item.profile_id}`} onPress={() => onNavigate(`${directory}/${item.profile_id}`)} />)}
      <DomainPages page={page} hasMore={page * rowsPerPage < receipt.profiles.length} onChange={setPage} />
      <Button title="Back to staff directory" onPress={() => onNavigate(directory)} />
    </Section> : review ? <Section title="Review staff import">
      <Facts items={[{ label: 'Primary campus', value: review.campusName }, { label: 'Effective from', value: review.date },
        { label: 'Selected rows', value: `${selected} of ${review.rows.length}` }]} />
      {review.rows.slice((page - 1) * rowsPerPage, page * rowsPerPage).map(({ values, check, decision, repeated }) => {
        const conflict = !!check.total || repeated;
        return <Section key={values.row_number} title={values.name}>
          <Row title={values.designation} detail={values.staff_code} />
          {conflict ? <Notice message={check.truncated ? 'Other people share this name. Only the first five matches are shown.' :
            repeated ? 'This name repeats in the CSV. Choose an identity for this row.' : 'A campus person already has this name. Check identity before continuing.'} /> : null}
          <ChoiceMenu label={`Person for row ${values.row_number}`} value={decision} disabled={!!locked} options={[
            { value: '', label: 'Choose an identity' },
            ...check.matches.map(match => ({ value: `person:${match.id}`, label: `Use ${match.label} · ${match.affiliations.join(', ') || 'Campus person'}` })),
            { value: conflict ? 'distinct' : 'create', label: conflict ? 'Create a different person with this name' : 'Create new person' },
            { value: 'skip', label: 'Skip this row' },
          ]} onChange={value => setReview(current => current && { ...current, rows: current.rows.map(row =>
            row.values.row_number === values.row_number ? { ...row, decision: value } : row) })} />
        </Section>;
      })}
      <DomainPages page={page} hasMore={page * rowsPerPage < review.rows.length} onChange={setPage} disabled={!!locked} />
      <Notice message="All selected rows save together. Staff start in onboarding. Activation, roles and invitations are separate." />
      <Button title="Import reviewed staff" disabled={!!locked || !ready} busy={writer.busy} onPress={() => void save()} />
      <ControlButton title="Edit CSV or campus" disabled={!!locked} onPress={() => { setReview(null); setNotice(''); }} />
    </Section> : <Section title="Staff CSV">
      <ControlButton title="Get CSV template" disabled={working} onPress={() => void runLocal(assertCurrent =>
        shareLocalText(template, 'staff-intake-template.csv', assertCurrent, { mimeType: 'text/csv', dialogTitle: 'Save staff CSV template' }))} />
      <ControlButton title="Choose CSV file" disabled={!!locked} busy={working} onPress={() => void runLocal(chooseFile)} />
      <Field label="Or paste staff CSV" value={text} editable={!locked} multiline autoCorrect={false} autoCapitalize="none"
        onChangeText={value => { setText(value); setFileName(''); setNotice(''); }} />
      {fileName ? <Notice message={fileName} /> : null}
      <InfoDisclosure title="CSV columns and limits">
        <Notice message={`${staffCsvColumns.join(', ')}. Use teaching or non_teaching. Employment is full_time, part_time, contract or blank. Up to 40 rows and 64 KiB.`} />
      </InfoDisclosure>
      {setup.isPending ? <Loading /> : setup.isError ? <Empty title="Could not load campus choices" onRetry={() => void setup.refetch()} /> : <>
        <ChoiceMenu showLabel label="Primary campus" value={campus?.id ?? ''} disabled={!!locked} options={[
          { value: '', label: 'Choose a campus' }, ...campuses.map(item => ({ value: item.id, label: item.name })),
        ]} onChange={value => { setCampusId(value); setDate(''); }} />
        {campus ? <TemporalField label="Effective from" mode="date" value={effectiveDate} disabled={!!locked} onChange={setDate} /> : null}
        {!campuses.length ? <Notice message="Create an active campus in Campus Setup before importing staff." /> : null}
      </>}
      <Button title="Review staff CSV" disabled={!!locked || !text.trim() || !campus || !effectiveDate} onPress={() => void runLocal(reviewCsv)} />
    </Section>}
  </Page>;
}
