import { useState, type ReactNode } from 'react';
import type { AcademicCalendarRecord, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { classMatrixDuplicates, classMatrixValues, type ClassMatrixValues } from '../lib/class-matrix';
import type { AcademicCatalogue } from '../lib/people-academic-catalogue';
import { countLabel } from '../lib/workspace-labels';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Facts } from '../ui/DomainControls';
import { Button, Field, Notice, Page, Section } from '../ui/components';

type Props = {
  data: AcademicCatalogue;
  calendar?: AcademicCalendarRecord;
  campusSetup?: InstitutionSetup;
  pending: ReactNode;
  locked: boolean;
  busy: boolean;
  retained: boolean;
  saved: { count: number; placed: boolean } | null;
  backHref: string;
  onClose(): void;
  onSave(values: ClassMatrixValues): void;
};

const split = (value: string) => value.split(/[,\n]/).map(label => label.trim()).filter(Boolean);

export function AcademicClassMatrix({ data, calendar, campusSetup, pending, locked, busy, retained, saved, backHref, onClose, onSave }: Props) {
  const [year, setYear] = useState(''), [grades, setGrades] = useState(''), [sections, setSections] = useState(''),
    [board, setBoard] = useState(''), [campusId, setCampusId] = useState(''), [review, setReview] = useState<ClassMatrixValues | null>(null),
    [error, setError] = useState('');
  const campuses = campusSetup?.campuses.filter(campus => campus.status === 'active') ?? [];
  const selectedCampus = campuses.find(campus => campus.id === (campusId || (campuses.length === 1 ? campuses[0]?.id : '')));
  const duplicate = review ? classMatrixDuplicates(review, (calendar ? data.named_academics?.classes ?? [] : data.classes).filter(row => 'grade' in row)) : [];
  const campusChanged = !!review?.campus_id && review.campus_id !== selectedCampus?.id;
  const dirty = !!(year || grades || sections || board || campusId);
  useScreenExitGuard({ blocked: busy, dirty: dirty && !retained && !saved,
    title: 'Leave class batch?', message: 'Your unsubmitted grades and sections will be discarded.' });

  function prepare() {
    try {
      if (campusId && !selectedCampus) throw new Error('Choose a current campus before reviewing.');
      setReview(classMatrixValues(year, split(grades), split(sections), board, selectedCampus?.id, calendar?.id));
      setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review the grades and sections.'); }
  }

  return <Page title="Add classes in bulk" avoidDockOverlap>
    <ScreenBack title="Classes" preferFallback fallbackHref={backHref} disabled={busy} />
    {pending}
    {saved ? <Section title={`${countLabel(saved.count, 'class', 'classes')} created`}>
      <Notice tone="success" message={saved.placed ? 'The new classes appear under their campus in Campus Setup.' : 'The new classes appear in Academic Structure.'} />
      <Button title="Back to classes" onPress={onClose} />
    </Section> : review ? <Section title={`Review ${countLabel(review.grades.length * review.sections.length, 'class', 'classes')}`}>
      <Facts items={[
        { label: 'Academic calendar', value: calendar?.name ?? 'Institution calendar' },
        { label: 'Academic year', value: review.academic_year },
        { label: 'Grades', value: review.grades.join(', ') },
        { label: 'Sections per grade', value: review.sections.join(', ') },
        ...(selectedCampus ? [{ label: 'Campus', value: selectedCampus.name }] : []),
        ...(review.board ? [{ label: 'Board', value: review.board }] : []),
      ]} />
      {campusChanged ? <Notice tone="warning" message="The campus changed. Edit the batch and choose a current campus." /> : null}
      {duplicate.length ? <Notice tone="warning" message={`Already in this academic year: ${duplicate.slice(0, 4).map(row => `${row.grade} ${row.section}`).join(', ')}${duplicate.length > 4 ? ` and ${duplicate.length - 4} more` : ''}. Remove a conflicting grade or section, or split the batch.`} /> : null}
      <Button title="Create reviewed classes" disabled={locked || campusChanged || duplicate.length > 0} busy={busy} onPress={() => onSave(review)} />
      <ControlButton title="Edit batch" disabled={retained || busy} onPress={() => { setReview(null); setError(''); }} />
    </Section> : <Section title="Grade and section matrix">
      <Facts items={[{ label: 'Academic calendar', value: calendar?.name ?? 'Institution calendar' }]} />
      {error ? <Notice tone="warning" message={error} /> : null}
      <Field label="Academic year" value={year} onChangeText={setYear} maxLength={9} placeholder="2026-27" editable={!locked} />
      <Field label="Grades" value={grades} onChangeText={setGrades} multiline maxLength={1800} placeholder="1, 2, 3" editable={!locked} />
      <Field label="Sections" value={sections} onChangeText={setSections} multiline maxLength={1800} placeholder="A, B, C" editable={!locked} />
      <Notice message="Separate entries with commas or new lines. Each grade gets every listed section." />
      <Field label="Board (optional)" placeholder="e.g. CBSE or IB" value={board} onChangeText={setBoard} maxLength={100} editable={!locked} />
      {campuses.length ? <ChoiceMenu showLabel label="Campus" disabled={locked} value={selectedCampus?.id ?? ''}
        options={[...(campuses.length > 1 ? [{ label: 'Choose later', value: '' }] : []), ...campuses.map(campus => ({ label: campus.name, value: campus.id }))]}
        onChange={setCampusId} /> : null}
      <Button title="Review class batch" disabled={locked || !year.trim() || !grades.trim() || !sections.trim()} onPress={prepare} />
    </Section>}
  </Page>;
}
