import { useState } from 'react';
import type { InstitutionCampus, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { readSetupCsv, reviewSetupCsv, setupCsvColumns, setupCsvLimit, setupCsvPlaceLabeler, setupCsvTemplate, type SetupCsvKind, type SetupCsvRows } from '../lib/setup-csv';
import { shareLocalText } from '../lib/share-local-document';
import { campusPlaceTypeLabel } from '../lib/campus-place-label';
import { countLabel, resourceQuantityLabel } from '../lib/workspace-labels';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ControlButton, Facts } from '../ui/DomainControls';
import { Button, Field, ListGroup, Notice, Row, Section } from '../ui/components';
import { DomainPages, DomainText } from './ResourcesScreen';

type Props = {
  kind: SetupCsvKind; campus: InstitutionCampus; data: InstitutionSetup; locked: boolean;
  busy: boolean; retained: boolean; count?: number; backHref: string;
  capture(): () => void; onClose(): void; onSave(value: SetupCsvRows): void;
};

export function CampusSetupCsv({ kind, campus, data, locked, busy, retained, count, backHref, capture, onClose, onSave }: Props) {
  const [text, setText] = useState(''), [filename, setFilename] = useState(''), [fileAction, setFileAction] = useState<'pick' | 'template' | null>(null),
    [review, setReview] = useState<SetupCsvRows | null>(null), [page, setPage] = useState(1), [error, setError] = useState('');
  const isSpaces = kind === 'spaces';
  const countText = (length: number) => isSpaces ? countLabel(length, 'place') : countLabel(length, 'equipment row');
  const reviewPlace = review ? setupCsvPlaceLabeler(review, data, campus.id) : (code: string) => code;
  const fileBusy = fileAction !== null;
  useScreenExitGuard({ dirty: !!text.trim() && !retained && count === undefined, blocked: busy || fileBusy,
    title: 'Leave this import?', message: 'Your unsubmitted CSV will be discarded.' });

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
      reviewSetupCsv(value, data, campus.id);
      setReview(value); setPage(1); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review the CSV rows.'); }
  }

  function save() {
    if (!review) return;
    try { reviewSetupCsv(review, data, campus.id); onSave(review); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The setup records changed. Review the CSV again.'); }
  }

  return <Section title={isSpaces ? 'Import spaces' : 'Import equipment'}>
    <ScreenBack title="Campus setup" priority={10} preferFallback fallbackHref={backHref} disabled={busy || fileBusy} />
    {error ? <Notice tone="warning" message={error} /> : null}
    {count !== undefined ? <>
      <Notice tone="success" message={`${countText(count)} imported into ${campus.name}.`} />
      <Button title="Back to campus setup" onPress={onClose} />
    </> : review ? <>
      <Facts items={[{ label: 'Campus', value: campus.name }, { label: 'Rows to add', value: String(review.rows.length) }]} />
      <ListGroup inset>{review.rows.slice((page - 1) * 10, page * 10).map((row, index) => {
        const details = 'code' in row
          ? [campusPlaceTypeLabel(row.kind), row.code, row.parent_code ? reviewPlace(row.parent_code) : 'Top level', row.capacity ? `Capacity ${row.capacity}` : '']
          : [row.resource_type_code, row.place_code ? reviewPlace(row.place_code) : 'Campus inventory', resourceQuantityLabel(row.quantity, 'items'), row.asset_tag];
        return <Row key={(page - 1) * 10 + index} variant="plain" separator={index > 0}
          title={row.name} detail={details.filter(Boolean).join(' · ')} />;
      })}</ListGroup>
      <DomainPages page={page} onChange={setPage} hasMore={page * 10 < review.rows.length} disabled={busy} />
      <Button title="Import reviewed rows" busy={busy} disabled={locked} onPress={save} />
      <ControlButton title="Edit CSV" disabled={busy || retained} onPress={() => { setReview(null); setError(''); }} />
    </> : <>
      <Facts items={[{ label: 'Campus', value: campus.name }]} />
      <DomainText>{setupCsvColumns[kind].join(', ')}</DomainText>
      <DomainText>{isSpaces ? 'Use a new code for each place. A parent code can refer to this file or an existing place in this campus.'
        : 'Use existing resource type and place codes. Individually tracked items need quantity 1 and a unique asset tag.'}</DomainText>
      <ControlButton title="Get CSV template" busy={fileAction === 'template'} disabled={fileBusy} onPress={() => void downloadTemplate()} />
      <ControlButton title="Choose CSV file" busy={fileAction === 'pick'} disabled={locked || fileBusy} onPress={() => void pick()} />
      {filename ? <DomainText>{filename}</DomainText> : null}
      <Field label="CSV rows" value={text} multiline maxLength={setupCsvLimit} editable={!locked && !fileBusy} onChangeText={value => { setText(value); setFilename(''); setError(''); }} />
      <Button title="Review CSV" disabled={locked || fileBusy || !text.trim()} onPress={prepare} />
    </>}
  </Section>;
}
