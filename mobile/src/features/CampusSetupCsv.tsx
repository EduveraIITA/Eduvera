import { useEffect, useState } from 'react';
import { campusResourceCategories, type InstitutionCampus, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { readSetupCsv, reviewSetupCsv, setupCsvColumns, setupCsvLimit, setupCsvPlaceLabeler, setupCsvTemplate, type SetupCsvKind, type SetupCsvRows } from '../lib/setup-csv';
import { shareLocalText } from '../lib/share-local-document';
import { campusPlaceTypeLabel } from '../lib/campus-place-label';
import { countLabel, resourceQuantityLabel } from '../lib/workspace-labels';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { ControlButton, Disclosure, Facts } from '../ui/DomainControls';
import { Button, Field, ListGroup, Notice, Row, Section, usePageScroll } from '../ui/components';
import { DomainPages, DomainText } from './ResourcesScreen';

type Props = {
  data: InstitutionSetup; locked: boolean; busy: boolean; retained: boolean; count?: number;
  capture(): () => void; onClose(): void; onSave(value: SetupCsvRows): void;
} & ({ kind: 'resource_types'; campus?: never; backHref?: never }
  | { kind: Exclude<SetupCsvKind, 'resource_types'>; campus: InstitutionCampus; backHref: string });

export function CampusSetupCsv({ kind, campus, data, locked, busy, retained, count, backHref, capture, onClose, onSave }: Props) {
  const [text, setText] = useState(''), [filename, setFilename] = useState(''), [fileAction, setFileAction] = useState<'pick' | 'template' | null>(null),
    [review, setReview] = useState<SetupCsvRows | null>(null), [page, setPage] = useState(1), [error, setError] = useState('');
  const isTypes = kind === 'resource_types';
  const isSpaces = kind === 'spaces';
  const scrollToTop = usePageScroll();
  useEffect(() => { if (isTypes) scrollToTop(); }, [isTypes, review, count, scrollToTop]);
  const scope = { label: isTypes ? 'Institution' : 'Campus', value: campus?.name ?? data.school.name };
  const countText = (length: number) => countLabel(length, isTypes ? 'resource type' : isSpaces ? 'place' : 'equipment row');
  const reviewPlace = review && campus ? setupCsvPlaceLabeler(review, data, campus.id) : (code: string) => code;
  const fileBusy = fileAction !== null;
  const dirty = !!text.trim() && !retained && count === undefined;
  useScreenExitGuard({ dirty, blocked: busy || fileBusy,
    title: 'Leave this import?', message: 'Your unsubmitted CSV will be discarded.' });

  function closeImport() {
    if (!dirty) return onClose();
    Alert.alert('Leave this import?', 'Your unsubmitted CSV will be discarded.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard CSV', style: 'destructive', onPress: onClose },
    ]);
  }

  async function pick() {
    setError(''); setFileAction('pick');
    try {
      const assertCurrent = capture(), file = await pickPrivateFile(['text/csv', 'text/plain', 'application/vnd.ms-excel'], setupCsvLimit);
      if (!file) return;
      try {
        assertCurrent();
        if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file.');
        const { bytes } = await readPrivateFile(file.uri, setupCsvLimit);
        assertCurrent();
        setText(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        setFilename(file.name);
      } finally { await removePrivateFile(file.uri).catch(() => {}); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The selected CSV could not be read.'); }
    finally { setFileAction(null); }
  }

  async function downloadTemplate() {
    setError(''); setFileAction('template');
    try {
      const template = setupCsvTemplate(kind);
      await shareLocalText(template.text, template.name, capture(), { mimeType: 'text/csv', dialogTitle: 'Save CSV template' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The CSV template could not be saved.');
    } finally {
      setFileAction(null);
    }
  }

  function prepare() {
    try {
      const value = readSetupCsv(kind, text);
      reviewSetupCsv(value, data, campus?.id);
      setReview(value); setPage(1); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review the CSV rows.'); }
  }

  function save() {
    if (!review) return;
    try { reviewSetupCsv(review, data, campus?.id); onSave(review); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The setup records changed. Review the CSV again.'); }
  }

  return <Section title={isTypes ? 'Import resource types' : isSpaces ? 'Import spaces' : 'Import equipment'}>
    {isTypes ? <ScreenBack title="Resource type" priority={10} onPress={closeImport} preservesDraft disabled={busy || fileBusy} />
      : <ScreenBack title="Campus setup" priority={10} preferFallback fallbackHref={backHref} disabled={busy || fileBusy} />}
    {error ? <Notice tone="warning" message={error} /> : null}
    {count !== undefined ? <>
      <Notice tone="success" message={`${countText(count)} imported into ${scope.value}.`} />
      <Button title={isTypes ? 'Back to resource type' : 'Back to campus setup'} onPress={onClose} />
    </> : review ? <>
      <Facts items={[scope, { label: 'Rows to add', value: String(review.rows.length) }]} />
      <ListGroup inset>{review.rows.slice((page - 1) * 10, page * 10).map((row, index) => {
        const details = 'unit_label' in row
          ? [row.code, row.category.replaceAll('_', ' '), row.tracking_mode === 'individual' ? 'Individual copies' : 'Pooled quantity', row.unit_label, row.is_active ? 'Active' : 'Inactive']
          : 'code' in row
          ? [campusPlaceTypeLabel(row.kind), row.code, row.parent_code ? reviewPlace(row.parent_code) : 'Top level', row.capacity ? `Capacity ${row.capacity}` : '']
          : [row.resource_type_code, row.place_code ? reviewPlace(row.place_code) : 'Campus inventory', resourceQuantityLabel(row.quantity, 'items'), row.asset_tag];
        return <Row key={(page - 1) * 10 + index} variant="plain" separator={index > 0}
          title={row.name} detail={details.filter(Boolean).join(' · ')} />;
      })}</ListGroup>
      <DomainPages page={page} onChange={setPage} hasMore={page * 10 < review.rows.length} disabled={busy} />
      <Button title="Import reviewed rows" busy={busy} disabled={locked} onPress={save} />
      <ControlButton title="Edit CSV" disabled={busy || retained} onPress={() => { setReview(null); setError(''); }} />
    </> : <>
      <Facts items={[scope]} />
      {isTypes ? <>
        <DomainText>Add up to 100 types to the institution’s catalogue. Each needs a name and a unique code.</DomainText>
        <Disclosure title="CSV columns and values">
          <DomainText>{setupCsvColumns[kind].join(', ')}</DomainText>
          <DomainText>Category accepts {campusResourceCategories.join(', ')}. Tracking accepts individual or pooled. Use true or false for is_active.</DomainText>
          <DomainText>Blank cells default to other, individual, items and active.</DomainText>
        </Disclosure>
      </> : <>
        <DomainText>{setupCsvColumns[kind].join(', ')}</DomainText>
        <DomainText>{isSpaces ? 'Use a new code for each place. A parent code can refer to this file or an existing place in this campus.'
          : 'Use existing resource type and place codes. Individually tracked items need quantity 1 and a unique asset tag.'}</DomainText>
      </>}
      <ControlButton title="Get CSV template" busy={fileAction === 'template'} disabled={fileBusy} onPress={() => void downloadTemplate()} />
      <ControlButton title="Choose CSV file" busy={fileAction === 'pick'} disabled={locked || fileBusy} onPress={() => void pick()} />
      {filename ? <DomainText>{filename}</DomainText> : null}
      <Field label="CSV rows" value={text} multiline maxLength={setupCsvLimit} editable={!locked && !fileBusy} onChangeText={value => { setText(value); setFilename(''); setError(''); }} />
      <Button title="Review CSV" disabled={locked || fileBusy || !text.trim()} onPress={prepare} />
    </>}
  </Section>;
}
