import React, { useRef, useState } from 'react';
import { View } from 'react-native';
import { useSession } from '../../auth/SessionProvider';
import { apiFetch, captureApiContext, downloadCampusFile } from '../../lib/api';
import { prepareMarksheetPrint } from '../../lib/marksheet-print';
import { loadPublishedMarksheet, loadPublishedTranscript, type PublishedSelection, type PublishedLearnerTarget } from '../../lib/published-marksheet';
import { useScreenExitGuard } from '../../ui/BackNavigation';
import { Notice } from '../../ui/components';
import { ControlButton } from '../../ui/DomainControls';

export type PrintRequest = { schoolId: string; schoolName: string; worldLabel: string; assertCurrent(): void; read: typeof apiFetch };

export function PublishedPrintControls({ schoolId, load, disabled = false, labels = ['Print marksheet', 'Save PDF'], pdfPath }: {
  schoolId: string;
  load(request: PrintRequest): Promise<string>;
  disabled?: boolean;
  labels?: readonly [print: string, save: string];
  pdfPath?: string;
}) {
  const { schoolId: selectedSchool, environment, memberships } = useSession();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const printing = useRef(false);
  const unavailable = disabled || environment.unavailable || selectedSchool !== schoolId;
  useScreenExitGuard({ blocked: busy, title: 'Preparing published reports', message: 'Finish or close the print dialog before leaving the report.' });
  async function print(savePdf: boolean) {
    if (printing.current || unavailable) return;
    printing.current = true;
    let target: ReturnType<typeof prepareMarksheetPrint> | undefined;
    try {
      setError('');
      const context = captureApiContext();
      context.assertCurrent();
      setBusy(true);
      if (savePdf && pdfPath) {
        await downloadCampusFile(pdfPath,'thatcampus-academic-record.pdf');
        context.assertCurrent();
        return;
      }
      target = prepareMarksheetPrint(savePdf);
      const html = await load({
        schoolId,
        schoolName: memberships.find(item => item.school_id === schoolId)?.school_name ?? 'Campus',
        worldLabel: environment.mode === 'simulation' ? `Simulation · ${environment.run_id ?? environment.namespace_id ?? 'selected run'}` : '',
        assertCurrent: context.assertCurrent,
        read: apiFetch,
      });
      context.assertCurrent();
      await target.print(html, context.assertCurrent);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The published report could not be printed.');
    } finally {
      target?.cancel();
      printing.current = false;
      setBusy(false);
    }
  }
  return <><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title={labels[0]} kind="secondary" busy={busy} disabled={busy || unavailable} onPress={() => void print(false)} /><ControlButton title={labels[1]} kind="secondary" disabled={busy || unavailable} onPress={() => void print(true)} /></View>{error ? <Notice tone="warning" message={error} /> : null}</>;
}

export function PrintMarksheetControls(props: PublishedLearnerTarget & { schoolId: string; selection: PublishedSelection }) {
  const { schoolId, selection } = props;
  const learner = props.personId !== undefined ? { personId: props.personId } : { studentId: props.studentId };
  const pdfPath = selection.kind === 'report' ? `/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports/learner.pdf?${new URLSearchParams({
    kind:'report',batch_id:selection.batchId,...(learner.personId ? {person_id:learner.personId} : {student_id:learner.studentId!}),
  })}` : undefined;
  return <PublishedPrintControls schoolId={schoolId} pdfPath={pdfPath} load={request => loadPublishedMarksheet({ ...request, ...learner, selection })} />;
}

export function PrintTranscriptControls(props: PublishedLearnerTarget & { schoolId: string }) {
  const learner = props.personId !== undefined ? {personId:props.personId} : {studentId:props.studentId};
  return <PublishedPrintControls schoolId={props.schoolId} labels={['Print transcript', 'Save transcript as PDF']}
    load={request => loadPublishedTranscript({...request,...learner})} />;
}
