import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { campusResourceCategories, campusSpaceKinds, type InstitutionCampus, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import { pickPrivateFile, readPrivateFile, removePrivateFile } from '../lib/private-file';
import { equipmentCsvTagConflicts, equipmentCsvText, readSetupCsv, reviewSetupCsv, setupCsvColumns, setupCsvLimit, setupCsvPlaceLabeler, setupCsvTemplate, type SetupCsvKind, type SetupCsvRows } from '../lib/setup-csv';
import { shareLocalText } from '../lib/share-local-document';
import { campusPlaceTypeLabel } from '../lib/campus-place-label';
import { countLabel, resourceQuantityLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { Alert } from '../ui/Alert';
import { ControlButton, Disclosure } from '../ui/DomainControls';
import { Button, Field, ListGroup, Notice, Row, Section, usePageScroll } from '../ui/components';
import { useTheme } from '../ui/theme';
import { DomainPages, DomainText } from './DomainScreenSupport';

type Props = {
  data: InstitutionSetup; locked: boolean; busy: boolean; retained: boolean; count?: number;
  onRefreshEquipment?(): Promise<void>;
  onViewExisting?(ids: ReadonlySet<string>): void;
  capture(): () => void; onClose(): void; onSave(value: SetupCsvRows): void;
} & ({ kind: 'resource_types'; campus?: never; backHref?: never; returnToTypes?: boolean }
  | { kind: Exclude<SetupCsvKind, 'resource_types'>; campus: InstitutionCampus; backHref: string; returnToTypes?: never });

const destinations = { resource_types: 'Resource types', spaces: 'Places', equipment: 'Equipment' };
const exampleRows = {
  resource_types: 'Projector,AV-PROJ,display,individual,units,true',
  spaces: 'Science Block,SCI,building,,',
  equipment: 'Projector 1,AV-PROJ,,1,AV-01',
};

function CsvGuide({ kind }: { kind: SetupCsvKind }) {
  const { colors } = useTheme();
  return <Disclosure title="CSV format and example" informative>
    <DomainText>Include every column heading, even if you leave some cells blank.</DomainText>
    <Text selectable style={{ color: colors.ink, fontSize: 14, lineHeight: 21 }}>
      {setupCsvColumns[kind].join(',') + '\n' + exampleRows[kind]}
    </Text>
    {kind === 'resource_types' ? <>
      <DomainText>Each type needs a name and a unique code. Use individual or pooled for tracking_mode and true or false for is_active.</DomainText>
      <DomainText>Categories include {campusResourceCategories.join(', ')}. Blank optional cells use other, individual, items and true.</DomainText>
    </> : kind === 'spaces' ? <>
      <DomainText>Use a new code for each place. Its parent can be an existing place on this campus or another row in the file.</DomainText>
      <DomainText>Supported values for kind include {campusSpaceKinds.join(', ')}.</DomainText>
    </> : <>
      <DomainText>Use an active resource type code. Leave place_code blank for campus inventory or use a place on this campus.</DomainText>
      <DomainText>For individual items, use quantity 1 and a unique asset tag. For pooled items, enter the total and leave the tag blank.</DomainText>
    </>}
  </Disclosure>;
}

function parseForReview(kind: SetupCsvKind, text: string) {
  try { return readSetupCsv(kind, text); }
  catch (error) {
    // Recognize a valid file intended for another list without changing the user's import target.
    for (const other of Object.keys(destinations) as SetupCsvKind[]) {
      if (other === kind) continue;
      try { readSetupCsv(other, text); } catch { continue; }
      throw new Error(`This CSV belongs in ${destinations[other]}. Open that list and choose Import CSV.`);
    }
    throw error;
  }
}

function reviewDetail(row: SetupCsvRows['rows'][number], place: (code: string) => string, data: InstitutionSetup) {
  const line = (...values: (string | null)[]) => values.filter(Boolean).join(' · ');
  if ('unit_label' in row) return [
    line(row.code, workspaceStatusLabel(row.category)),
    line(row.tracking_mode === 'individual' ? 'Individual' : 'Pooled', row.unit_label, row.is_active ? 'Active' : 'Inactive'),
  ].join('\n');
  if ('code' in row) return [
    line(campusPlaceTypeLabel(row.kind), row.code, row.capacity ? `Capacity ${row.capacity}` : ''),
    row.parent_code ? place(row.parent_code) : 'Top level',
  ].join('\n');
  const type = data.resource_types.find(candidate => candidate.code === row.resource_type_code);
  return [
    line(row.resource_type_code, resourceQuantityLabel(row.quantity, type?.unit_label ?? 'items'), row.asset_tag),
    row.place_code ? place(row.place_code) : 'Campus inventory',
  ].join('\n');
}

export function CampusSetupCsv({ kind, campus, data, locked, busy, retained, count, backHref, returnToTypes, capture, onClose, onSave, onViewExisting, onRefreshEquipment }: Props) {
  const [text, setText] = useState(''), [filename, setFilename] = useState(''), [fileAction, setFileAction] = useState<'pick' | 'template' | 'refresh' | null>(null),
    [review, setReview] = useState<SetupCsvRows | null>(null), [page, setPage] = useState(1), [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [existingIds, setExistingIds] = useState<ReadonlySet<string>>();
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(() => new Set());
  const [tagEdit, setTagEdit] = useState<{ index: number; value: string }>();
  const { colors } = useTheme();
  const isTypes = kind === 'resource_types', isSpaces = kind === 'spaces';
  const genericName = isTypes && (!data.school.name.trim() || data.school.name === 'Your campus');
  const scope = campus?.name ?? (genericName ? 'the shared catalogue' : data.school.name);
  const destination = destinations[kind];
  const countText = (length: number) => countLabel(length, isTypes ? 'resource type' : isSpaces ? 'place' : 'equipment record');
  const conflicts = review?.kind === 'equipment' ? equipmentCsvTagConflicts(review.rows, data.holdings, skipped) : undefined;
  const rowsToSave = review ? review.rows.length - skipped.size : 0;
  const firstConflict = conflicts?.keys().next().value;
  const reviewPlace = review && campus ? setupCsvPlaceLabeler(review, data, campus.id) : (code: string) => code;
  const fileBusy = fileAction !== null;
  const disabled = locked || busy || retained || fileBusy;
  const dirty = !!text.trim() && !retained && count === undefined;
  const scrollToTop = usePageScroll();
  useEffect(() => { scrollToTop(); }, [kind, review, count, page, scrollToTop]);
  useScreenExitGuard({ dirty, blocked: busy || fileBusy,
    title: 'Leave this import?', message: 'Your unsubmitted CSV will be discarded.' });

  function closeImport() {
    if (!dirty) return onClose();
    Alert.alert('Leave this import?', 'Your unsubmitted CSV will be discarded.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Discard CSV', style: 'destructive', onPress: onClose },
    ]);
  }

  function validate(value: SetupCsvRows) {
    try { reviewSetupCsv(value, data, campus?.id); }
    catch (cause) {
      if (value.kind === 'resource_types') {
        const existing = new Map(data.resource_types.map(type => [type.code, type.id]));
        if (value.rows.every(row => existing.has(row.code))) {
          setExistingIds(new Set(value.rows.map(row => existing.get(row.code)!)));
          throw new Error('Every code in this CSV is already in Resource types. No types were added.');
        }
      }
      throw cause;
    }
  }

  function prepare(input: string, fromFile = false) {
    setExistingIds(undefined);
    try {
      const value = parseForReview(kind, input);
      if (value.kind !== 'equipment') validate(value);
      setSkipped(new Set()); setTagEdit(undefined);
      const first = value.kind === 'equipment' ? equipmentCsvTagConflicts(value.rows, data.holdings).keys().next().value : undefined;
      setReview(value); setPage(first === undefined ? 1 : Math.floor(first / 10) + 1); setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Review the CSV rows.');
      setEditing(!fromFile); scrollToTop();
    }
  }

  async function pick() {
    if (disabled) return;
    setFileAction('pick');
    try {
      const assertCurrent = capture(), file = await pickPrivateFile(['text/csv', 'text/plain', 'application/vnd.ms-excel'], setupCsvLimit);
      if (!file) return;
      try {
        assertCurrent();
        if (!/\.csv$/i.test(file.name)) throw new Error('Choose a .csv file.');
        const { bytes } = await readPrivateFile(file.uri, setupCsvLimit);
        assertCurrent();
        let csv: string;
        try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw new Error('Save this CSV as UTF-8 and choose it again.'); }
        setText(csv); setFilename(file.name); prepare(csv, true);
      } finally { await removePrivateFile(file.uri).catch(() => {}); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The selected CSV could not be read.'); }
    finally { setFileAction(null); }
  }

  async function downloadTemplate() {
    setFileAction('template');
    try {
      const template = setupCsvTemplate(kind);
      await shareLocalText(template.text, template.name, capture(), { mimeType: 'text/csv', dialogTitle: 'Save CSV template' });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The CSV template could not be saved.');
    } finally {
      setFileAction(null);
    }
  }

  function save() {
    if (!review || disabled || count !== undefined || !rowsToSave || conflicts?.size || tagEdit) return;
    const value = review.kind === 'equipment' ? { ...review, rows: review.rows.filter((_, index) => !skipped.has(index)) } : review;
    try { setExistingIds(undefined); validate(value); onSave(value); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'The setup records changed. Review the CSV again.'); scrollToTop(); }
  }

  function editCsv() {
    if (!review || disabled || tagEdit) return;
    if (review.kind === 'equipment') setText(equipmentCsvText(review.rows.filter((_, index) => !skipped.has(index))));
    setEditing(true); setReview(null); setError(''); setExistingIds(undefined);
  }

  function applyTag() {
    if (review?.kind !== 'equipment' || !tagEdit || disabled) return;
    const tag = tagEdit.value.trim();
    if (!tag || tag.length > 80) return;
    setReview({ ...review, rows: review.rows.map((row, index) => index === tagEdit.index ? { ...row, asset_tag: tag } : row) });
    setTagEdit(undefined); setError('');
  }

  async function refreshEquipment() {
    if (!onRefreshEquipment || disabled) return;
    setFileAction('refresh');
    try { await onRefreshEquipment(); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Equipment could not refresh. Try again.'); }
    finally { setFileAction(null); }
  }

  const title = count !== undefined ? 'Import complete' : `${review ? 'Review' : 'Import'} ${destination.toLowerCase()}`;
  return <Section title={title} pageTitle>
    {isTypes ? <ScreenBack title={returnToTypes ? destination : 'Add resource type'} priority={10} onPress={closeImport} preservesDraft disabled={busy || fileBusy} />
      : <ScreenBack title={destination} priority={10} preferFallback fallbackHref={backHref} disabled={busy || fileBusy} />}
    {count !== undefined ? <>
      <Notice tone="success" message={`${countText(count)} added to ${scope}.`} />
      {isTypes ? <DomainText>Find these in Resource types. Use Equipment to add physical items.</DomainText> : null}
      <Button title={isTypes && !returnToTypes ? 'Return to form' : `View ${destination.toLowerCase()}`} onPress={onClose} />
    </> : <>
      <DomainText>{genericName ? 'Shared across all campuses' : isTypes ? `${scope} · All campuses` : scope}</DomainText>
      {error ? <Notice tone="warning" message={error} /> : null}
      {existingIds && onViewExisting && filename && !editing ? <Button title="View existing types" disabled={disabled}
        onPress={() => onViewExisting(existingIds)} /> : null}
      {review ? <>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 }}>
          <Text style={{ color: colors.ink, fontSize: 16, fontWeight: '600', lineHeight: 22 }}>{countText(review.rows.length)}</Text>
          <ControlButton title="Edit CSV" disabled={disabled || !!tagEdit || !rowsToSave} onPress={editCsv} />
        </View>
        {filename ? <DomainText>{filename}</DomainText> : null}
        {conflicts?.size && firstConflict !== undefined ? <>
          <Notice tone="warning" message={`${countLabel(conflicts.size, 'row')} with a duplicate asset tag. Change the tags or skip those rows. Existing equipment stays unchanged.`} />
          {Math.floor(firstConflict / 10) + 1 !== page ? <ControlButton title="Go to first conflict" disabled={disabled || !!tagEdit}
            onPress={() => setPage(Math.floor(firstConflict / 10) + 1)} /> : null}
          <ControlButton title={`Skip ${countLabel(conflicts.size, 'conflicting row')}`} disabled={disabled || !!tagEdit}
            onPress={() => { setSkipped(new Set([...skipped, ...conflicts.keys()])); setError(''); }} />
        </> : null}
        {skipped.size ? <DomainText>{countLabel(skipped.size, 'row')} skipped · {countLabel(rowsToSave, 'row')} to import</DomainText> : null}
        <ListGroup inset borderless>
          {review.rows.slice((page - 1) * 10, page * 10).map((row, offset) => {
            const index = (page - 1) * 10 + offset;
            const conflict = conflicts?.get(index);
            const omitted = skipped.has(index);
            const editingTag = tagEdit?.index === index;
            const details = [reviewDetail(row, reviewPlace, data)];
            if (omitted) details.push('Skipped');
            else if (conflict?.existingName) details.push(`Already in equipment · ${conflict.existingName}`);
            else if (conflict?.earlierIndex !== undefined) details.push(`Same tag as item ${conflict.earlierIndex + 1} in this file`);
            return <View key={index}>
              <Row variant="plain" separator={offset > 0} title={row.name} detail={details.join('\n')} />
              {editingTag ? <>
                <Field label="New asset tag" placeholder="e.g. AV-042" value={tagEdit.value} maxLength={80}
                  autoCorrect={false} editable={!disabled} onChangeText={value => setTagEdit({ index, value })} />
                <ControlButton title="Apply tag" disabled={disabled || !tagEdit.value.trim()} onPress={applyTag} />
                <ControlButton title="Cancel tag edit" disabled={disabled} onPress={() => setTagEdit(undefined)} />
              </> : conflict ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <ControlButton title="Change tag" disabled={disabled || !!tagEdit} onPress={() => setTagEdit({ index, value: conflict.tag })} />
                <ControlButton title="Skip row" disabled={disabled || !!tagEdit} onPress={() => { setSkipped(new Set([...skipped, index])); setError(''); }} />
              </View> : omitted ? <ControlButton title="Restore row" disabled={disabled || !!tagEdit} onPress={() => {
                setSkipped(new Set([...skipped].filter(item => item !== index))); setError('');
              }} /> : null}
            </View>;
          })}
        </ListGroup>
        <DomainPages page={page} onChange={setPage} hasMore={page * 10 < review.rows.length} disabled={disabled || !!tagEdit} />
        <Button title={rowsToSave ? `Import ${countText(rowsToSave)}` : 'No rows to import'} busy={busy}
          disabled={disabled || !rowsToSave || !!conflicts?.size || !!tagEdit} onPress={save} />
        {review.kind === 'equipment' && onRefreshEquipment ? <ControlButton title="Refresh equipment" disabled={disabled || !!tagEdit}
          busy={fileAction === 'refresh'} onPress={() => void refreshEquipment()} /> : null}
      </> : <>
        <Text style={{ color: colors.ink, fontSize: 16, lineHeight: 23, marginBottom: 6 }}>
          {isTypes ? 'Add types to your catalogue. Add physical items separately in Equipment.'
            : isSpaces ? 'Add buildings, floors and rooms to this campus.' : 'Add items to this campus using existing resource type codes.'}
        </Text>
        <DomainText>UTF-8 CSV · Up to 100 rows · 64 KB</DomainText>
        <Button title={text ? 'Choose another file' : 'Choose CSV file'} kind={editing || (existingIds && onViewExisting) ? 'secondary' : 'primary'} busy={fileAction === 'pick'} disabled={disabled} onPress={() => void pick()} />
        {filename ? <DomainText>{filename}</DomainText> : null}
        {editing ? <>
          <Field label="CSV rows" placeholder={`${setupCsvColumns[kind].join(',')}\n${exampleRows[kind]}`} value={text} multiline style={{ minHeight: 144, maxHeight: 210 }}
            maxLength={setupCsvLimit} editable={!disabled} onChangeText={value => { setText(value); setFilename(''); setError(''); setExistingIds(undefined); }} />
          <Button title="Review CSV" disabled={disabled || !text.trim()} onPress={() => prepare(text)} />
        </> : <ControlButton title={text ? 'Edit CSV' : 'Paste CSV'} disabled={disabled} onPress={() => { setEditing(true); setError(''); setExistingIds(undefined); }} />}
        {editing || text ? <ControlButton title={text ? 'Clear CSV' : 'Cancel'} disabled={disabled} onPress={() => {
          setText(''); setFilename(''); setError(''); setExistingIds(undefined); setEditing(false);
        }} /> : null}
        <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 }}>
          <ControlButton alignStart title="Get CSV template" busy={fileAction === 'template'} disabled={fileBusy} onPress={() => void downloadTemplate()} />
          <CsvGuide kind={kind} />
        </View>
      </>}
    </>}
  </Section>;
}
