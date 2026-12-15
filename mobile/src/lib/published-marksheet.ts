import type { AcademicReportWorkspace, FamilyReportCards, OwnReportCards, PublishedTranscriptPacket, ReportBatchDetail, ResultPolicySnapshot } from '../../../packages/contracts/src/academic-reports';
import { reportBatchMatches } from "./academic-report-policy";
import type { FamilyResults, OwnAssessmentResults } from '../../../packages/contracts/src/assessments';
import { creditNumber, cumulativeUnavailableReason, policyDescription, reportPrimaryResult, resultNumber } from '../../../packages/contracts/src/result-presentation';

export type PublishedLearnerTarget = { studentId: string; personId?: never } | { personId: string; studentId?: never };
export type PublishedSelection = { kind: 'report'; batchId: string } | { kind: 'assessment'; assessmentId: string; publicationId: string };
export const escapeMarksheetHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
const missing = '-';
const nice = (value: string) => value.replaceAll('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
type Field = readonly [label: string, value: string | number];
type Report = FamilyReportCards['reports'][number];
type Assessment = FamilyResults['results'][number];
type PrintLearner = Pick<FamilyReportCards['student'], 'first_name' | 'last_name'> & { admission_number: string | null };
type Marksheet = { heading: string; session: string; content: string; release: Field; date: string; appendix?: string; footer?: string };
const maxPrintLength = 2_000_000;
export const reportPrintPacketSize = 40;

const facts = (fields: readonly Field[], className: string) => `<dl class="${className}">${fields.map(([label, value]) =>
  `<div><dt>${escapeMarksheetHtml(label)}</dt><dd>${escapeMarksheetHtml(value)}</dd></div>`).join('')}</dl>`;
const table = (columns: string[], rows: (string | number)[][], label: string) => `<table aria-label="${escapeMarksheetHtml(label)}">
  <thead><tr>${columns.map(column => `<th scope="col">${escapeMarksheetHtml(column)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeMarksheetHtml(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
</table>`;
const notes = (fields: readonly Field[]) => fields.length
  ? `<section><h2>Remarks</h2>${fields.map(([label, value]) => `<p><strong>${escapeMarksheetHtml(label)}</strong> ${escapeMarksheetHtml(value)}</p>`).join('')}</section>` : '';
const displayNumber = (value: string | number | null | undefined, policy?: ResultPolicySnapshot | null, suffix = '') => {
  const number = resultNumber(value, policy);
  return number === '—' ? missing : number + suffix;
};
const displayCredits = (value: string | number | null | undefined) => {
  const number = creditNumber(value);
  return number === '—' ? missing : number;
};
const publishedDate = (value: string) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
    : missing;
};

const printStyles = `
@page { size: A4; margin: 12mm 14mm; }
* { box-sizing: border-box; }
body { margin: 0; color: #202329; font: 10pt/1.32 Arial, Helvetica, sans-serif; background: #fff; }
.sheet { max-width: 180mm; margin: 0 auto; padding: 11mm 8mm; }
header { text-align: center; border-top: 4px double #27374d; border-bottom: 1px solid #27374d; padding: 10pt 0 9pt; break-inside: avoid; }
.issuer { margin: 0; color: #27374d; font: bold 22pt/1.16 Georgia, 'Times New Roman', serif; overflow-wrap: anywhere; }
h1 { margin: 10pt 0 3pt; font-size: 12pt; letter-spacing: .13em; text-transform: uppercase; }
.session { margin: 0; font-size: 10pt; color: #343a44; overflow-wrap: anywhere; }
.simulation { margin: 0 0 8pt; padding: 4pt 7pt; border: 1px solid #896213; color: #68480d; font-weight: bold; overflow-wrap: anywhere; }
.simulation-print { display: none; }
dl { margin: 0; }
.identity, .summary { display: grid; grid-template-columns: 1fr 1fr; margin: 9pt 0 0; border: 1px solid #aab0ba; }
.identity > div, .summary > div { min-width: 0; padding: 4pt 7pt; border-bottom: 1px solid #c5c9cf; }
.identity > div:nth-child(odd) { border-right: 1px solid #c5c9cf; }
.identity > div:last-child { border-bottom: 0; }
.identity > div:last-child:nth-child(odd) { grid-column: 1 / -1; border-right: 0; }
.identity > div:nth-last-child(2):nth-child(odd) { border-bottom: 0; }
dt { color: #444a55; font-size: 8pt; letter-spacing: .06em; text-transform: uppercase; }
dd { margin: 2pt 0 0; font-weight: bold; overflow-wrap: anywhere; }
.summary { display: flex; flex-wrap: wrap; border: 0; border-top: 2px solid #27374d; border-left: 1px solid #aab0ba; break-inside: avoid; }
.summary > div { flex: 1 0 25%; border-right: 1px solid #aab0ba; }
.summary dd { color: #27374d; font: bold 13pt/1.2 Georgia, 'Times New Roman', serif; }
section { margin-top: 8pt; }
h2 { margin: 0 0 5pt; font-size: 9pt; letter-spacing: .075em; text-transform: uppercase; color: #27374d; break-after: avoid; }
p { margin: 4pt 0; overflow-wrap: anywhere; white-space: pre-wrap; orphans: 2; widows: 2; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { border: 1px solid #aab0ba; padding: 4pt 6pt; vertical-align: top; overflow-wrap: anywhere; }
th { text-align: left; font-size: 8.5pt; background: #edf0f4; color: #202b3b; }
.results th:first-child, .results td:first-child { width: 5%; text-align: center; white-space: nowrap; }
.results th:nth-child(n+3), .results td:nth-child(n+3) { text-align: center; }
.results.with-code th:nth-child(3), .results.with-code td:nth-child(3) { text-align: left; }
.results th { overflow-wrap: normal; }
.results td:last-child { white-space: nowrap; }
.results tbody tr:nth-child(even) { background: #f8f9fa; }
.detail { color: #444a55; font-size: 8.5pt; }
.detail table { font-size: 8.5pt; }
.detail th, .detail td { padding: 2pt 5pt; }
.appendix { margin-top: 18pt; }
footer { margin-top: 10pt; border-top: 4px double #27374d; padding-top: 6pt; font-size: 8pt; color: #444a55; break-inside: avoid; }
footer p { margin: 0 0 2pt; }
@media print {
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { max-width: none; padding: 0; }
  .sheet + .sheet, .appendix { margin-top: 0; page-break-before: always; break-before: page; }
  .simulation-print { display: block; position: fixed; inset: 43% 0 auto; text-align: center; z-index: 2;
    transform: rotate(-22deg); pointer-events: none; color: rgba(116, 78, 17, .16); font: bold 43pt/1 Georgia, serif; }
}
`;

function documentHtml(institution: string, title: string, worldLabel: string, sheets: readonly Marksheet[]) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escapeMarksheetHtml(title)}</title><style>${printStyles}</style></head><body>
${worldLabel ? '<p class="simulation-print" aria-hidden="true">SIMULATION</p>' : ''}
${sheets.map(({ heading, session, content, release, date, appendix = '', footer = 'Copy of the published academic record · Generated by ThatCampus' }) => `<article class="sheet">
${worldLabel ? `<p class="simulation">${escapeMarksheetHtml(worldLabel)}</p>` : ''}
<header><p class="issuer">${escapeMarksheetHtml(institution)}</p><h1>${escapeMarksheetHtml(heading)}</h1><p class="session">${escapeMarksheetHtml(session)}</p></header>
${content}
<footer><p><strong>Published</strong> ${escapeMarksheetHtml(publishedDate(date))} &nbsp; | &nbsp; <strong>${escapeMarksheetHtml(release[0])}</strong> ${escapeMarksheetHtml(release[1])}</p>
<p>${escapeMarksheetHtml(footer)}</p></footer>${appendix}</article>`).join('')}</body></html>`;
}

function policyHtml(policy?: ResultPolicySnapshot | null) {
  if (!policy) return '';
  const gpa = policy.configuration.result_format === 'gpa';
  const columns = ['Grade', 'Percentage range', ...(gpa ? ['Grade points'] : []), 'Passing grade'];
  const rows = policy.configuration.bands.map(band => [
    `${band.code} · ${band.label}`, `${band.minimum_percentage}-${band.maximum_percentage}%`,
    ...(gpa ? [displayNumber(band.grade_points, policy)] : []), band.passed ? 'Yes' : 'No',
  ]);
  return `<section class="detail"><h2>Grading scale</h2><p>${escapeMarksheetHtml(`${policy.name} · version ${policy.version} · ${policyDescription(policy)}`)}</p>
${table(columns, rows, 'Grading scale')}<p>${policy.configuration.absence_treatment === 'zero' ? 'Absences count as zero under this policy.' : 'Absences keep the aggregate incomplete.'} Exempt results are excluded.</p></section>`;
}

function reportSummary(report: Report, withheld: boolean): Field[] {
  if (withheld) return [['Result status', 'Withheld']];
  const policy = report.result_policy;
  const primary = reportPrimaryResult(report);
  const fields: Field[] = [[primary.label === 'Overall' && report.overall_percentage !== null ? 'Overall percentage' : primary.label,
    primary.value === '—' ? missing : primary.value]];
  if (policy?.configuration.result_format === 'gpa') {
    fields.push(['CGPA', displayNumber(report.cgpa, policy, ` / ${policy.configuration.grade_point_scale}`)]);
    if (report.credit_total != null) fields.push(['Term credits counted', displayCredits(report.credit_total)]);
    if (report.credit_points != null) fields.push(['Term credit points', displayNumber(report.credit_points, policy)]);
    if (report.cumulative_credits != null) fields.push(['Cumulative credits counted', displayCredits(report.cumulative_credits)]);
    if (report.cumulative_credit_points != null) fields.push(['Cumulative credit points', displayNumber(report.cumulative_credit_points, policy)]);
  } else if (primary.secondary && primary.value !== primary.secondary) {
    fields.push(['Overall grade', primary.secondary]);
  }
  fields.push(['Result status', nice(report.outcome)]);
  return fields;
}

function reportSheet(learner: PrintLearner, report: Report): Marksheet {
  const policy = report.result_policy, format = policy?.configuration.result_format, gpa = format === 'gpa';
  const course = report.class_section_id === null || report.class_section_id === undefined && report.subjects.some(subject => Boolean(subject.course_code));
  const showCode = report.subjects.some(subject => Boolean(subject.course_code));
  const showCredits = gpa || policy?.configuration.aggregation === 'credit_weighted';
  const showPercentage = format !== 'grade' && !gpa;
  const withheld = report.outcome === 'withheld';
  const identity: Field[] = [['Student name', `${learner.first_name} ${learner.last_name}`.trim()]];
  if (learner.admission_number) identity.push(['Admission number', learner.admission_number]);
  if (!course && report.class_name) identity.push(['Class', report.class_name]);
  identity.push([report.term_index != null ? 'Semester' : 'Term', report.term_index ?? report.term_name], ['Academic year', report.academic_year]);
  const columns = ['No.', ...(showCode ? ['Code'] : []), course ? 'Course title' : 'Subject',
    ...(showPercentage ? ['Percentage'] : []), ...(showCredits ? ['Credits'] : []), 'Grade', ...(gpa ? ['Grade points'] : []), 'Result'];
  const rows = report.subjects.map((subject, index) => {
    const hidden = withheld || subject.outcome === 'withheld';
    const scored = !hidden && subject.outcome === 'complete';
    const status = hidden ? 'Withheld' : scored && subject.passed === true ? 'Pass' : scored && subject.passed === false ? 'Below pass' : nice(subject.outcome);
    return [index + 1, ...(showCode ? [subject.course_code || missing] : []), subject.subject_name,
      ...(showPercentage ? [scored ? displayNumber(subject.percentage, policy, '%') : missing] : []),
      ...(showCredits ? [displayCredits(subject.credits)] : []), scored ? subject.grade || missing : missing,
      ...(gpa ? [scored ? displayNumber(subject.grade_points, policy) : missing] : []), status];
  });
  const reasons = !withheld && gpa
    ? `${report.gpa == null && report.gpa_unavailable_reason ? `<p>SGPA: ${escapeMarksheetHtml(cumulativeUnavailableReason(report.gpa_unavailable_reason))}</p>` : ''}
       ${report.cgpa == null && report.cgpa_unavailable_reason ? `<p>CGPA: ${escapeMarksheetHtml(cumulativeUnavailableReason(report.cgpa_unavailable_reason))}</p>` : ''}` : '';
  const cumulative = !withheld && gpa && report.cumulative_sources?.length
    ? `<section class="detail appendix"><h2>Cumulative record basis</h2>
        <p>${escapeMarksheetHtml(`${learner.first_name} ${learner.last_name} · Release ${report.sequence} · ${report.batch_id}`)}</p>${table(['Course code', 'Semester', 'Credits', 'Grade points', 'Treatment', 'Release reference'],
        report.cumulative_sources.map(source => [source.course_code, source.term_index, displayCredits(source.credits),
          source.outcome === 'complete' ? displayNumber(source.grade_points, policy) : missing,
          source.included ? 'Counted' : 'Earlier attempt', source.batch_id]), 'Published cumulative sources')}</section>` : '';
  const remarks: Field[] = [];
  if (report.class_teacher_comment) remarks.push([course ? 'Academic remarks' : 'Class teacher', report.class_teacher_comment]);
  if (report.principal_comment) remarks.push([course ? 'Institution remarks' : 'Principal', report.principal_comment]);
  if (report.correction_reason) remarks.push(['Correction note', report.correction_reason]);
  const content = `${facts(identity, 'identity')}
<section class="results${showCode ? ' with-code' : ''}"><h2>${course ? 'Course results' : 'Subject results'}</h2>
${rows.length ? table(columns, rows, 'Published subject results') : '<p>No subject results are recorded.</p>'}</section>
${facts(reportSummary(report, withheld), 'summary')}${reasons ? `<div class="detail">${reasons}</div>` : ''}${notes(remarks)}${policyHtml(policy)}`;
  return {
    heading: course ? gpa || format === 'grade' ? 'Semester Grade Card' : 'Statement of Marks' : 'Report Card',
    session: report.scheme_name, content, release: ['Release reference', `${report.sequence} · ${report.batch_id}`],
    date: report.published_at, appendix: cumulative,
  };
}

export function reportMarksheetHtml(data: FamilyReportCards | OwnReportCards, report: Report, schoolName: string, worldLabel = ''): string {
  const sheet = reportSheet('learner' in data ? data.learner : data.student, report);
  return documentHtml(schoolName, sheet.heading, worldLabel, [sheet]);
}

function transcriptSheet(learner: PrintLearner, releases: readonly Report[]): Marksheet {
  if (!releases.length || new Set(releases.map(report => report.scheme_id)).size !== releases.length ||
    releases.some(report => !report.batch_id || !Number.isFinite(Date.parse(report.published_at)) || !Array.isArray(report.subjects))) {
    throw new Error('The current published transcript could not be verified.');
  }
  const reports = [...releases].sort((a, b) => a.academic_year.localeCompare(b.academic_year, undefined, {numeric:true}) ||
    (a.term_index ?? 0) - (b.term_index ?? 0) || a.term_name.localeCompare(b.term_name, undefined, {numeric:true}) || a.scheme_name.localeCompare(b.scheme_name));
  const identity:Field[]=[['Learner name',`${learner.first_name} ${learner.last_name}`.trim()]];
  if (learner.admission_number) identity.push(['Admission number',learner.admission_number]);
  const sections=reports.map(report=>{
    const policy=report.result_policy, gpa=policy?.configuration.result_format==='gpa';
    const credits=gpa || policy?.configuration.aggregation==='credit_weighted';
    const percentage=policy?.configuration.result_format!=='grade' && !gpa;
    const withheld=report.outcome==='withheld';
    const rows=report.subjects.map(subject=>{
      const hidden=withheld||subject.outcome==='withheld', scored=!hidden&&subject.outcome==='complete';
      return [[subject.course_code,subject.subject_name].filter(Boolean).join(' · '),
        ...(credits?[hidden?missing:displayCredits(subject.credits)]:[]),
        ...(percentage?[scored?displayNumber(subject.percentage,policy,'%'):missing]:[]),
        scored?subject.grade||missing:missing,...(gpa?[scored?displayNumber(subject.grade_points,policy):missing]:[]),
        hidden?'Withheld':nice(subject.outcome)];
    });
    const metadata=[...new Set([report.scheme_name,report.class_name,policy?`${policy.name} · version ${policy.version}`:null].filter(Boolean))].join(' · ');
    const columns=['Subject or course',...(credits?['Credits']:[]),...(percentage?['Percentage']:[]),'Grade',...(gpa?['Grade points']:[]),'Result'];
    return `<section><h2>${escapeMarksheetHtml(`${report.academic_year} · ${report.term_name}`)}</h2>
      <p>${escapeMarksheetHtml(metadata)}</p>${rows.length?table(columns,rows,'Published results'):'<p>No subject results are recorded.</p>'}
      ${facts(reportSummary(report,withheld),'summary')}
      <p class="detail">${escapeMarksheetHtml(`Published ${publishedDate(report.published_at)} · Release ${report.sequence} · ${report.batch_id}`)}</p></section>`;
  }).join('');
  return {heading:'Academic transcript',session:'From published report cards',content:facts(identity,'identity')+sections,
    release:['Report releases included',reports.length],date:releases.map(report=>report.published_at).sort().at(-1)!,
    footer:'Unsigned copy of the published academic record · Generated by ThatCampus'};
}

export async function loadPublishedTranscript(options: PublishedLearnerTarget & {
  schoolId: string; schoolName: string; worldLabel?: string; assertCurrent(): void; read<T>(path: string): Promise<T>;
}): Promise<string> {
  options.assertCurrent();
  const {schoolId,personId,studentId}=options;
  if (Boolean(personId)===Boolean(studentId)) throw new Error('Choose one exact learner account.');
  const suffix=personId?`mine/?${new URLSearchParams({person_id:personId})}`:`family/?${new URLSearchParams({student_id:studentId!})}`;
  const data=await options.read<FamilyReportCards|OwnReportCards>(`/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports/${suffix}`);
  options.assertCurrent();
  if (!data || !Array.isArray(data.reports) || (personId ? !('learner' in data) || data.learner?.person_id!==personId || data.learner.learner_id!==personId
    : !('student' in data) || data.student?.id!==studentId)) throw new Error('The exact learner transcript is unavailable.');
  const issuer=data.school_name?.trim();
  if (!issuer) throw new Error('The transcript issuer could not be verified.');
  const html=documentHtml(issuer,'Academic transcript',options.worldLabel??'',[transcriptSheet('learner' in data?data.learner:data.student,data.reports)]);
  if (html.length>maxPrintLength) throw new Error('This transcript exceeds the device print limit.');
  options.assertCurrent();
  return html;
}

export async function loadTranscriptPacket(options: {schoolId:string;schoolName:string;worldLabel?:string;assertCurrent():void;read<T>(path:string):Promise<T>;
  batchId:string;batchRevision:number;learners:readonly {reportId:string;personId:string}[]}):Promise<string> {
  const {schoolId,batchId,batchRevision,learners}=options;
  if (!learners.length || learners.length>reportPrintPacketSize || new Set(learners.map(row=>row.reportId)).size!==learners.length ||
      new Set(learners.map(row=>row.personId)).size!==learners.length) throw new Error('Choose a valid set of learners.');
  options.assertCurrent();
  const query=new URLSearchParams({revision:String(batchRevision)});
  learners.forEach(row=>query.append('report_id',row.reportId));
  const packet=await options.read<PublishedTranscriptPacket>(`/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports/batches/${encodeURIComponent(batchId)}/transcripts/?${query}`);
  options.assertCurrent();
  if (packet?.school_id!==schoolId || packet.batch_id!==batchId || packet.batch_revision!==batchRevision ||
    !Array.isArray(packet.learners) || packet.learners.length!==learners.length) throw new Error('The exact learner packet is unavailable.');
  const sheets=learners.map((row,index)=>{
    const learner=packet.learners[index];
    if (learner?.report_id!==row.reportId || learner.person_id!==row.personId || !Array.isArray(learner.reports))
      throw new Error('A published transcript belongs to another learner.');
    return transcriptSheet(learner,learner.reports);
  });
  const issuer=packet.school_name?.trim();
  if (!issuer) throw new Error('The transcript issuer could not be verified.');
  const html=documentHtml(issuer,'Academic transcripts',options.worldLabel??'',sheets);
  if (html.length>maxPrintLength) throw new Error('This transcript packet exceeds the device print limit.');
  options.assertCurrent();
  return html;
}

export function assessmentMarksheetHtml(data: FamilyResults | OwnAssessmentResults, result: Assessment, schoolName: string, worldLabel = ''): string {
  const learner = 'learner' in data ? data.learner : data.student;
  const policy = result.result_policy, format = policy?.configuration.result_format;
  const scored = result.outcome === 'scored';
  const hasMaximum = Boolean(result.maximum_marks?.trim()) && Number.isFinite(Number(result.maximum_marks)) && Number(result.maximum_marks) > 0;
  const hasMarks = scored && result.marks != null && Boolean(result.marks.trim()) && Number.isFinite(Number(result.marks));
  const identity: Field[] = [['Student name', `${learner.first_name} ${learner.last_name}`.trim()]];
  if (learner.admission_number) identity.push(['Admission number', learner.admission_number]);
  if (result.class_name && (result.context_kind !== 'learning_offering' || result.class_name !== result.subject_name)) {
    identity.push([result.context_kind === 'learning_offering' ? 'Course' : 'Class', result.class_name]);
  }
  identity.push(['Term', result.term_name], ['Academic year', result.academic_year], ['Assessment type', nice(result.assessment_kind)]);
  const percentage = format === 'percentage', points = format === 'gpa';
  const grade = Boolean(policy || scored && result.grade);
  const columns = ['No.', 'Subject', 'Maximum marks', 'Marks obtained', ...(percentage ? ['Percentage'] : []),
    ...(grade ? ['Grade'] : []), ...(points ? ['Grade points'] : []), 'Result'];
  const values = [1, result.subject_name, hasMaximum ? result.maximum_marks : missing, hasMarks ? result.marks! : missing,
    ...(percentage ? [scored ? displayNumber(result.percentage, policy, '%') : missing] : []),
    ...(grade ? [scored ? result.grade || missing : missing] : []),
    ...(points ? [scored ? displayNumber(result.grade_points, policy) : missing] : []), scored ? 'Recorded' : nice(result.outcome)];
  const content = `${facts(identity, 'identity')}<section class="results"><h2>Examination result</h2>
${table(columns, [values], 'Published assessment result')}</section>${notes(result.feedback ? [['Examiner', result.feedback]] : [])}${policyHtml(policy)}`;
  const heading = 'Statement of Marks';
  return documentHtml(schoolName, heading, worldLabel, [{
    heading, session: result.title, content,
    release: ['Publication reference', `${result.sequence} · ${result.publication_id}`],
    date: result.published_at,
  }]);
}

/** Refetch the exact authenticated publication at the user's explicit print action. */
export async function loadPublishedMarksheet(options: PublishedLearnerTarget & { schoolId: string; selection: PublishedSelection; schoolName: string; worldLabel?: string; assertCurrent(): void; read<T>(path: string): Promise<T> }): Promise<string> {
  options.assertCurrent();
  const root = `/api/v1/schools/${encodeURIComponent(options.schoolId)}`, own = options.personId !== undefined;
  if (own ? !options.personId || options.studentId !== undefined : !options.studentId) throw new Error('Choose one exact published learner account.');
  const suffix = own ? `mine/?${new URLSearchParams({ person_id: options.personId! })}` : `family/?${new URLSearchParams({ student_id: options.studentId! })}`;
  const identityMatches = (data: FamilyReportCards | OwnReportCards | FamilyResults | OwnAssessmentResults) => own ? 'learner' in data && data.learner?.person_id === options.personId && data.learner.learner_id === options.personId : 'student' in data && data.student?.id === options.studentId;
  let html: string;
  if (options.selection.kind === 'report') {
    const data = await options.read<FamilyReportCards | OwnReportCards>(`${root}/academic-reports/${suffix}`); options.assertCurrent();
    const reports = data?.reports?.filter(report => report.batch_id === (options.selection as { batchId: string }).batchId);
    if (!data || !identityMatches(data) || reports?.length !== 1) throw new Error('This exact learner and published report could not be verified. No different release was printed.');
    html = reportMarksheetHtml(data, reports[0]!, options.schoolName, options.worldLabel);
  } else {
    const data = await options.read<FamilyResults | OwnAssessmentResults>(`${root}/assessments/${suffix}`); options.assertCurrent(); const selection = options.selection;
    const results = data?.results?.filter(result => result.id === selection.assessmentId && result.publication_id === selection.publicationId);
    if (!data || !identityMatches(data) || results?.length !== 1) throw new Error('This exact learner and assessment publication could not be verified. No different release was printed.');
    html = assessmentMarksheetHtml(data, results[0]!, options.schoolName, options.worldLabel);
  }
  if (html.length > maxPrintLength) throw new Error('This marksheet exceeds the device print limit. Nothing was printed.'); options.assertCurrent(); return html;
}

export async function loadPublishedReportPacket(options: {
  schoolId: string;
  schoolName: string;
  worldLabel?: string;
  batchId: string;
  batchRevision: number;
  reportIds: readonly string[];
  workspace: AcademicReportWorkspace;
  assertCurrent(): void;
  read<T>(path: string): Promise<T>;
}): Promise<string> {
  const { schoolId, batchId, batchRevision, reportIds, workspace } = options;
  const wantedIds = new Set(reportIds);
  if (!wantedIds.size || wantedIds.size !== reportIds.length || wantedIds.size > reportPrintPacketSize) {
    throw new Error('Choose a valid set of published reports.');
  }
  options.assertCurrent();
  const root = `/api/v1/schools/${encodeURIComponent(schoolId)}/academic-reports`;
  const detail = await options.read<ReportBatchDetail>(`${root}/batches/${encodeURIComponent(batchId)}/`);
  options.assertCurrent();
  if (!reportBatchMatches(detail, batchId, workspace, schoolId) || detail.batch.status !== 'published'
    || detail.batch.revision !== batchRevision || !detail.batch.published_at) {
    throw new Error('This published release changed or is unavailable. Refresh it before printing.');
  }

  const { batch } = detail, publishedAt = detail.batch.published_at;
  const learners = new Map(detail.students.map(learner => [learner.id, learner]));
  const subjects = new Map<string, Report['subjects']>();
  for (const subject of detail.subjects) {
    if (!wantedIds.has(subject.report_student_id)) continue;
    const rows = subjects.get(subject.report_student_id) ?? [];
    rows.push(subject);
    subjects.set(subject.report_student_id, rows);
  }
  const sheets = reportIds.map(id => {
    const learner = learners.get(id);
    if (!learner) throw new Error('A selected learner is no longer in this release. Nothing was printed.');
    return reportSheet(learner, {
      ...learner,
      report_student_id: id, batch_id: batch.id, sequence: batch.sequence, published_at: publishedAt,
      correction_reason: batch.correction_reason, scheme_id: batch.scheme_id, scheme_name: batch.scheme_name,
      term_name: batch.term_name, academic_year: batch.academic_year, class_name: batch.class_name,
      class_section_id: batch.class_section_id, term_index: batch.term_index, result_policy: batch.result_policy,
      subjects: subjects.get(id) ?? [],
    });
  });
  const html = documentHtml(options.schoolName, sheets.length === 1 ? sheets[0]!.heading : 'Published report packet', options.worldLabel ?? '', sheets);
  if (html.length > maxPrintLength) throw new Error('These reports exceed the print limit. Print them individually.');
  options.assertCurrent();
  return html;
}
