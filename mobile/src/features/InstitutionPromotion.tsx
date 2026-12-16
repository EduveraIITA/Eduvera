import { useRef, useState } from 'react';
import { View } from 'react-native';
import type { Administration } from '../../../packages/contracts/src/institution';
import { academicCalendarChoiceLabel, matchesAcademicCalendar } from '../lib/academic-calendar-choice';
import { apiFetch, captureApiContext } from '../lib/api';
import { Alert } from '../ui/Alert';
import { useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, Facts } from '../ui/DomainControls';
import { Button, Notice } from '../ui/components';
import { SetupToggle } from './GovernanceScreen';
import type { SetupWriter } from './SetupCommand';
import { setupPromotionFingerprint, setupRevision } from './SetupCommandPolicy';

type References = NonNullable<Administration['promotion']>;
type Period = References['terms'][number];
type Cohort = References['classes'][number];
type Selection = { period: string; cohort: string };
type Review = {
  body: { source_term_id: string; target_term_id: string; mappings: Array<{ from_class_id: string; to_class_id: string }> };
  source: string;
  count: number;
  fingerprint?: string;
};

const emptySelection = { period: '', cohort: '' };
const periodChoice = (row: Period) => ({ value: row.id, label: academicCalendarChoiceLabel(row) });
const cohortLabel = (row: Cohort) => [row.cohort_kind === 'coaching_batch' ? '' : 'Class', row.grade, row.section].filter(Boolean).join(' ');
const cohortChoice = (row: Cohort) => ({ value: row.id, label: cohortLabel(row) });

export function InstitutionPromotion({ schoolId, data, writer }: { schoolId: string; data: Administration; writer: SetupWriter }) {
  const [from, setFrom] = useState<Selection>(emptySelection);
  const [to, setTo] = useState<Selection>(emptySelection);
  const [preview, setPreview] = useState<Review | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const busyRef = useRef(false);

  const { terms, classes }: References = data.promotion ?? data;
  const source = terms.find(term => term.id === from.period);
  const destinations = terms.filter(term => source && term.is_active && term.starts_on > source.ends_on);
  const destination = destinations.find(term => term.id === to.period);
  const sourceClasses = classes.filter(row => matchesAcademicCalendar(row, source));
  const targetClasses = classes.filter(row => row.id !== from.cohort && matchesAcademicCalendar(row, destination));
  const sourceClass = sourceClasses.find(row => row.id === from.cohort);
  const targetClass = targetClasses.find(row => row.id === to.cohort);
  const valid = !!source && !!sourceClass && !!destination && !!targetClass;
  const stamp = JSON.stringify([source, sourceClass, destination, targetClass]);
  const stale = !!preview && (!valid || preview.source !== stamp);
  const locked = busy || writer.locked;
  useScreenExitGuard({
    blocked: busy || writer.busy,
    dirty: !writer.pending && !!from.period,
    message: 'Leave this promotion review? Existing enrollments are unchanged until you confirm.',
  });

  function change(update: () => void) {
    if (busyRef.current || writer.locked) return;
    update();
    setPreview(null);
    setReviewed(false);
    setMessage('');
    setError('');
  }

  async function examine() {
    if (busyRef.current || writer.locked || !valid) return;
    const body = {
      source_term_id: from.period,
      target_term_id: to.period,
      mappings: [{ from_class_id: from.cohort, to_class_id: to.cohort }],
    };
    busyRef.current = true;
    setBusy(true);
    setError('');
    setPreview(null);
    setReviewed(false);
    const context = captureApiContext();
    try {
      const result = await apiFetch<{ count: number; confirmed: boolean; review_fingerprint?: string }>(
        `/api/v1/schools/${encodeURIComponent(schoolId)}/rollover/`,
        { method: 'POST', body: JSON.stringify({ ...body, confirm: false }) },
      );
      context.assertCurrent();
      const fingerprint = result.review_fingerprint;
      if (result.confirmed !== false || !setupRevision(result.count) ||
          ((data.promotion || fingerprint !== undefined) && !setupPromotionFingerprint(fingerprint))) {
        throw new Error('The promotion preview could not be verified.');
      }
      setPreview({ body, source: stamp, count: result.count, fingerprint });
    } catch (cause) {
      try {
        context.assertCurrent();
        setError(cause instanceof Error ? cause.message : 'Promotion could not be checked.');
      } catch { /* The request belongs to a different workspace. */ }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function confirm(pendingReview: Review) {
    const learners = pendingReview.count === 1 ? '1 learner' : `${pendingReview.count} learners`;
    Alert.alert('Apply this class promotion?', `${learners} in the preview. The service checks current enrollments again.`, [
      { text: 'Keep reviewing', style: 'cancel' },
      { text: 'Confirm promotion', onPress: async () => {
        const result = await writer.run({
          operation: 'promotion', resource: schoolId, method: 'POST',
          body: { ...pendingReview.body, confirm: true, ...(pendingReview.fingerprint ? { review_fingerprint: pendingReview.fingerprint } : {}) },
          proof: { previewCount: pendingReview.count },
        });
        if (!result) return;
        const { count } = result as { count: number };
        setMessage(`${count === 1 ? '1 learner' : `${count} learners`} promoted. Earlier enrollments are kept.`);
        setPreview(null);
        setFrom(emptySelection);
        setTo(emptySelection);
        setReviewed(false);
      } },
    ]);
  }

  return <View style={{ gap: 12 }}>
    <Notice message="Move a class roster into a later teaching period. Earlier enrollments stay in history." />
    {error ? <Notice tone="danger" message={error} /> : null}
    {message ? <Notice tone="success" message={message} /> : null}
    <ChoiceMenu label="From teaching period" value={from.period} options={terms.map(periodChoice)} showLabel wrapSelectedLabel placeholder="Choose the source period" disabled={locked}
      onChange={period => change(() => { setFrom({ period, cohort: '' }); setTo(emptySelection); })} />
    <ChoiceMenu label="From class" value={from.cohort} options={sourceClasses.map(cohortChoice)} showLabel wrapSelectedLabel placeholder="Choose the source class" disabled={locked || !source}
      onChange={cohort => change(() => { setFrom({ ...from, cohort }); setTo({ ...to, cohort: '' }); })} />
    <ChoiceMenu label="To teaching period" value={to.period} options={destinations.map(periodChoice)} showLabel wrapSelectedLabel placeholder="Choose a later period" disabled={locked || !source}
      onChange={period => change(() => setTo({ period, cohort: '' }))} />
    <ChoiceMenu label="To class" value={to.cohort} options={targetClasses.map(cohortChoice)} showLabel wrapSelectedLabel placeholder="Choose the destination class" disabled={locked || !destination}
      onChange={cohort => change(() => setTo({ ...to, cohort }))} />
    <Button title="Preview promotion" disabled={!valid || locked} busy={busy} onPress={() => void examine()} />
    {preview && stale ? <Notice tone="warning" message="Academic structure changed. Preview again before confirming." /> : null}
    {preview && !stale && source && sourceClass && destination && targetClass ? <>
      <Facts items={[
        { label: 'Learners to promote', value: String(preview.count) },
        { label: 'From', value: `${cohortLabel(sourceClass)}\n${academicCalendarChoiceLabel(source)}` },
        { label: 'To', value: `${cohortLabel(targetClass)}\n${academicCalendarChoiceLabel(destination)}` },
      ]} />
      {preview.count ? <>
        <SetupToggle title="I reviewed the destination class and teaching period" value={reviewed} onChange={setReviewed} disabled={locked} />
        <Button title="Confirm promotion" disabled={!reviewed || locked} onPress={() => confirm(preview)} />
      </> : <Notice message="There are no eligible learners in this source class and period." />}
    </> : null}
  </View>;
}
