import { formatCampusDateTime } from '../lib/browser-temporal';
import React, { useEffect, useState } from 'react';
import * as Crypto from 'expo-crypto';
import type { AssignmentClassDetail, AssignmentItem, AssignmentList } from '../../../packages/contracts/src/wire/features/learning/assignmentApi';
import { useApi } from '../lib/query';
import { useLearningCommand } from '../lib/learning-write';
import { learningAssignmentPayload, learningReviewerOptions } from '../lib/learning-authoring-policy';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { useCampusNavigation, ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { Button, Empty, Field, Loading, Notice, Page, Row, Section } from '../ui/components';
import { ChoiceMenu, ControlButton, Disclosure } from '../ui/DomainControls';
import { TemporalField } from '../ui/TemporalField';
import { Alert } from '../ui/Alert';

export function LearningAssignmentComposer({ href, parentHref, list, initial, locale }: { href: string; parentHref: string; list: AssignmentList; initial?: AssignmentItem; locale?: string | null }) {
  const navigation = useCampusNavigation(href);
  const [id, setId] = useState(initial?.id ?? Crypto.randomUUID()), [saved, setSaved] = useState(initial), [review, setReview] = useState(false), [error, setError] = useState('');
  const [title, setTitle] = useState(initial?.title ?? ''), [instructions, setInstructions] = useState(initial?.instructions ?? '');
  const terms = list.terms ?? [];
  const [term, setTerm] = useState(initial?.term_id ?? (terms.length === 1 ? terms[0]!.id : ''));
  const [subject, setSubject] = useState(initial?.subject_id ?? (list.can_general ? '' : list.subjects?.[0]?.id ?? ''));
  const termOptions = terms.map(period => ({
    value: period.id,
    label: period.starts_on && period.ends_on
      ? `${period.name} · ${workspaceDateLabel(period.starts_on, { locale })} – ${workspaceDateLabel(period.ends_on, { locale })}`
      : period.name,
  }));
  const selectedTerm = termOptions.find(option => option.value === term);
  const periodReady = list.context !== 'class' || Boolean(selectedTerm);
  const reviewers = learningReviewerOptions(list, subject);
  const [reviewer, setReviewer] = useState(initial?.reviewer_id ?? (reviewers.length === 1 ? reviewers[0]!.value : ''));
  const [due, setDue] = useState(initial?.due_at ?? ''), [cutoff, setCutoff] = useState(initial?.cutoff_at ?? ''), [mode, setMode] = useState<AssignmentItem['submission_mode']>(initial?.submission_mode ?? 'either'), [limit, setLimit] = useState(initial?.max_attempts?.toString() ?? '');
  const [dueValid, setDueValid] = useState(true), [cutoffValid, setCutoffValid] = useState(true);
  const [dueEditor, setDueEditor] = useState(0), [cutoffEditor, setCutoffEditor] = useState(0);
  const deadlinesValid = dueValid && cutoffValid;
  const item = { id, revision: saved?.revision ?? 0, title, instructions, term_id: term || null, subject_id: subject || null, reviewer_id: reviewer, due_at: due || null, cutoff_at: cutoff || null, submission_mode: mode, max_attempts: limit ? Number(limit) : null };
  const dirty = !saved || ['title','instructions','term_id','subject_id','reviewer_id','due_at','cutoff_at','submission_mode','max_attempts'].some(key => item[key as keyof typeof item] !== saved[key as keyof AssignmentItem]);
  const detailPath = `/api/v1/learning/assignments/${encodeURIComponent(id)}/?page=1`;
  const preview = useApi<AssignmentClassDetail>(saved ? detailPath : null);
  const writer = useLearningCommand<AssignmentClassDetail>({ ownerHref: href, refreshPath: detailPath, onAccepted: async (value, assertCurrent) => {
    if (!value || !('progress' in value) || value.item.id !== id) throw new Error('The accepted assignment source did not match.');
    assertCurrent(); setSaved(value.item); setTitle(value.item.title); setInstructions(value.item.instructions); setTerm(value.item.term_id ?? ''); setSubject(value.item.subject_id ?? ''); setReviewer(value.item.reviewer_id); setDue(value.item.due_at ?? ''); setCutoff(value.item.cutoff_at ?? ''); setMode(value.item.submission_mode); setLimit(value.item.max_attempts?.toString() ?? '');
    assertCurrent();
  } });
  useEffect(() => {
    const action = writer.action;
    if (!action || action.ownerHref !== href || action.source?.kind !== 'assignment' || action.payload.kind !== 'json') return;
    setId(action.source.sourceId);
    const body = JSON.parse(action.payload.body) as Record<string, unknown>;
    if (typeof body.assignment_id !== 'string') return;
    setTitle(String(body.title ?? '')); setInstructions(String(body.instructions ?? '')); setTerm(String(body.term_id ?? '')); setSubject(String(body.subject_id ?? '')); setReviewer(String(body.reviewer_id ?? '')); setDue(String(body.due_at ?? '')); setCutoff(String(body.cutoff_at ?? '')); setMode(body.submission_mode as AssignmentItem['submission_mode']); setLimit(body.max_attempts == null ? '' : String(body.max_attempts));
  }, [writer.action, href]);
  const published = saved?.state === 'published';
  useScreenExitGuard({ blocked: writer.busy, dirty: (dirty || !deadlinesValid) && !writer.action, title: 'Leave assignment draft?', message: 'Only the saved draft will be kept.' });
  const save = () => { if (!deadlinesValid) return; setError(''); try { const body = learningAssignmentPayload(list, item); void writer.run({ endpoint: '/api/v1/learning/assignments/', body, source: { kind: 'assignment', sourceId: id, revision: item.revision } }); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Review this assignment before saving.'); } };
  const current = preview.data, audience = current?.item.id === id && current.item.revision === saved?.revision && current.can_edit && current.item.state === 'draft' ? current.publication_preview : null;
  const publish = () => { if (!saved || dirty || !audience || !current?.can_edit || writer.locked || !periodReady || !deadlinesValid) return; Alert.alert('Publish this assignment?', `${audience.count} learners · Reviewed by ${reviewers.find(value => value.value === reviewer)?.label ?? 'the named reviewer'}. Instructions and this audience will be fixed.`, [{ text: 'Keep draft', style: 'cancel' }, { text: 'Publish assignment', onPress: () => void writer.run({ endpoint: `/api/v1/learning/assignments/${encodeURIComponent(id)}/publish/`, body: { expected_revision: saved.revision, audience_hash: audience.audience_hash }, source: { kind: 'assignment', sourceId: id, revision: saved.revision } }) }]); };
  const disabled = writer.locked || published || !list.can_create;
  return <Page title={published ? 'Assignment published' : review ? 'Review assignment' : initial ? 'Edit assignment draft' : 'New assignment'} subtitle={list.offering?.name ?? list.class_section?.label}>
    <ScreenBack fallbackHref={parentHref} title="Assignments" onPress={review && !published ? () => setReview(false) : undefined} />
    {writer.error || error ? <Notice tone="danger" message={writer.error || error} /> : null}
    {writer.resumeHref ? <Button title="Open retained learning action" onPress={() => navigation.onNavigate(writer.resumeHref!)} /> : null}
    {writer.action ? <><Notice message={writer.action.phase === 'accepted' ? 'Saved. Refreshing will read the accepted assignment.' : 'The original command and instructions are securely retained.'} /><Button title={writer.action.phase === 'accepted' ? 'Refresh saved assignment' : 'Retry identical action'} busy={writer.busy} onPress={() => void writer.recover()} /></> : null}
    {writer.obsolete ? <><Notice tone="warning" message="The service proved that the retained command no longer applies. Review the current saved assignment before writing again." /><Button title="Review current assignment" onPress={() => void preview.refetch({ throwOnError: true }).then(result => { if (result.data?.item.id !== id) return; const value = result.data.item; setSaved(value); setTitle(value.title); setInstructions(value.instructions); setTerm(value.term_id ?? ''); setSubject(value.subject_id ?? ''); setReviewer(value.reviewer_id); setDue(value.due_at ?? ''); setCutoff(value.cutoff_at ?? ''); setMode(value.submission_mode); setLimit(value.max_attempts?.toString() ?? ''); setReview(false); writer.reviewed(); }).catch(cause => setError(cause.message))} /></> : null}
    {published ? <>
      <Notice tone="success" message="Published instructions and audience are fixed. Learners can submit their own permitted work." />
      <Button title="Open assignment" onPress={() => {
        const [path, search] = parentHref.split('?');
        const query = new URLSearchParams(search);
        query.set('assignment', id);
        navigation.complete(`${path}?${query}`);
      }} />
    </> : review ? <Section title={title}>
      <Row variant="plain" title="Instructions" detail={instructions} />
      {selectedTerm ? <Row variant="plain" title="Teaching period" detail={selectedTerm.label} /> : null}
      <Row variant="plain" title="Reviewer" detail={reviewers.find(value => value.value === reviewer)?.label ?? 'Choose an eligible reviewer'} />
      <Notice variant="plain" message={`${mode === 'either' ? 'Text or files' : mode === 'text' ? 'Text response' : 'File submission'} · ${due ? `Due ${formatCampusDateTime(due, list.timezone, locale)}` : 'No due date'} · ${cutoff ? `Closes ${formatCampusDateTime(cutoff, list.timezone, locale)}` : 'Late submissions remain open'} · ${limit || 'No'} attempt limit. Another attempt requires a request for changes.`} />
      {!periodReady ? <Notice tone="warning" message="Choose a current teaching period before publishing." />
        : !saved || dirty ? <Button title="Save draft for audience review" disabled={disabled} busy={writer.busy} onPress={save} />
        : preview.isPending ? <Loading />
        : !audience ? <Empty title="The current publication audience could not be confirmed" onRetry={() => void preview.refetch()} />
        : <>
          <Notice message={`${audience.count} learners in the current publication audience. No review deadline or automatic reminder is created.`} />
          <Button title="Publish assignment" disabled={disabled || audience.count < 1} busy={writer.busy} onPress={publish} />
        </>}
    </Section> : <Section title="Assignment instructions">
      <Field label="Title" placeholder="e.g. Compare two approaches" value={title} onChangeText={setTitle} maxLength={180} editable={!disabled} />
      <Field label="Instructions" placeholder="e.g. Use two examples and explain your reasoning." value={instructions} onChangeText={setInstructions} multiline maxLength={8000} editable={!disabled} />
      {list.context === 'class' ? termOptions.length ? <>
        <ChoiceMenu label="Teaching period" placeholder="Choose a teaching period" showLabel wrapSelectedLabel variant="surface"
          value={term} options={termOptions} onChange={setTerm} disabled={disabled} />
        {!selectedTerm && term ? <Notice variant="plain" message="The draft’s teaching period is no longer current. Choose a current period to keep working." /> : null}
      </> : <Notice tone="warning" message="This class has no current teaching period. Review its dates in Academic structure." /> : null}
      <ChoiceMenu label="Reviewer" placeholder="Choose a reviewer" showLabel variant="surface"
        value={reviewer} options={reviewers} onChange={setReviewer} disabled={disabled} />
      <Disclosure title="Dates and submission options">
        {list.subjects?.length ? <ChoiceMenu label="Subject" value={subject} options={[
          ...(list.can_general ? [{ value: '', label: 'General class work' }] : []),
          ...list.subjects.map(value => ({ value: value.id, label: value.name })),
        ]} onChange={value => {
          setSubject(value);
          const eligible = learningReviewerOptions(list, value);
          setReviewer(eligible.length === 1 ? eligible[0]!.value : '');
        }} disabled={disabled} /> : null}
        <ChoiceMenu label="Submission response" value={mode} options={[
          { value: 'either', label: 'Text or files' }, { value: 'text', label: 'Text only' }, { value: 'files', label: 'Files only' },
        ]} onChange={value => setMode(value as typeof mode)} disabled={disabled} />
        <Row variant="plain" title="Deadline time zone" detail={list.timezone} />
        <TemporalField key={`due:${dueEditor}`} locale={locale} timeZone={list.timezone} allowClear resolveRepeatedTimes onValidityChange={setDueValid} label="Due date (optional)" mode="datetime" value={due} onChange={setDue} disabled={disabled} />
        {due || !dueValid ? <ControlButton title="Remove due date" disabled={disabled} onPress={() => { setDue(''); setDueValid(true); setDueEditor(old => old + 1); }} /> : null}
        <TemporalField key={`cutoff:${cutoffEditor}`} locale={locale} timeZone={list.timezone} allowClear resolveRepeatedTimes onValidityChange={setCutoffValid} label="Submission cutoff (optional)" mode="datetime" value={cutoff} onChange={setCutoff} disabled={disabled} />
        {cutoff || !cutoffValid ? <ControlButton title="Keep late submissions open" disabled={disabled} onPress={() => { setCutoff(''); setCutoffValid(true); setCutoffEditor(old => old + 1); }} /> : null}
        <Field label="Attempt limit (optional, 1–100)" value={limit} onChangeText={setLimit} keyboardType="number-pad" maxLength={3} editable={!disabled} />
      </Disclosure>
      {!deadlinesValid ? <Notice tone="warning" message="Choose a valid deadline time or remove the optional deadline before saving." /> : null}
      <Button title="Save draft" disabled={disabled || !deadlinesValid || !periodReady || !title.trim() || !instructions.trim()} busy={writer.busy} onPress={save} />
      <ControlButton title="Review publication" disabled={disabled || !deadlinesValid || !periodReady || !title.trim() || !instructions.trim()} onPress={() => setReview(true)} />
    </Section>}
  </Page>;
}
