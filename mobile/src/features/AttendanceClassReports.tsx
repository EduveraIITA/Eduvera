import type { AcademicAttendanceDetail } from '../lib/academic-attendance';
import { useState } from 'react';
import { View } from 'react-native';
import { captureApiContext, downloadCampusFile } from '../lib/api';
import { useApi } from '../lib/query';
import { nativeCalendarShiftDay, nativeCalendarValidDate } from '../lib/native-calendar';
import { ControlButton, Disclosure, Facts } from '../ui/DomainControls';
import { Empty, Loading, Notice, Row, SearchField, Section } from '../ui/components';
import { TemporalField } from '../ui/TemporalField';

type Totals = { total: number; present: number; absent: number; late: number; excused: number; half_day: number; percentage: number | null };
type Learner = Totals & { student_id: string; name: string; admission_number: string };
type ClassReport = { school_id: string; class_section_id: string; class_name: string; scope?: 'daily'|'session'; from: string; to: string; summary: Totals; learners: Learner[] };
const root = (id: string) => `/api/v1/attendance-registers/${encodeURIComponent(id)}`;
const percentage = (value: number | null) => value === null ? 'No recorded attendance' : `${value}%`;

export function PaperRegisterExport({ classId, date, disabled = false }: { classId: string; date: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function download(format: 'pdf' | 'csv') {
    setBusy(true); setError('');
    try {
      const context = captureApiContext();
      await downloadCampusFile(`${root(classId)}/paper/?${new URLSearchParams({ date, format })}`, `attendance-sheet-${date}.${format}`);
      context.assertCurrent();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The paper register could not be downloaded.'); }
    finally { setBusy(false); }
  }
  return <View style={{gap: 8}}>
    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 8}}>
      <ControlButton title="Print sheet PDF" disabled={disabled || busy} onPress={() => void download('pdf')} />
      <ControlButton title="Download sheet CSV" disabled={disabled || busy} onPress={() => void download('csv')} />
    </View>
    {error ? <Notice tone="danger" message={error} /> : null}
  </View>;
}

export function AttendanceClassReports({ classId, schoolId, date, disabled = false, scope = 'daily' }: { classId: string; schoolId: string; date: string; disabled?: boolean; scope?: 'daily'|'session' }) {
  const [open, setOpen] = useState(false);
  return <Disclosure title={scope==='session'?'Class session attendance reports':'Attendance reports & export'} expanded={open} onExpandedChange={setOpen}>
    {open ? <ReportContent key={`${classId}:${date}`} classId={classId} schoolId={schoolId} date={date} disabled={disabled} scope={scope} /> : null}
  </Disclosure>;
}
function ReportContent({ classId, schoolId, date, disabled, scope }: { classId: string; schoolId: string; date: string; disabled: boolean; scope: 'daily'|'session' }) {
  const [from, setFrom] = useState(() => nativeCalendarShiftDay(date, -27)), [to, setTo] = useState(date);
  const [search, setSearch] = useState(''), [page, setPage] = useState(1), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const valid = nativeCalendarValidDate(from) && nativeCalendarValidDate(to) && from <= to && (Date.parse(to) - Date.parse(from)) / 86_400_000 <= 366;
  const params = new URLSearchParams({ from, to, ...(scope==='session'?{scope}:{} ) });
  const path = `${root(classId)}/report/?${params}`;
  const query = useApi<ClassReport>(valid && !disabled ? path : null);
  const data = query.data && !query.isError && query.data.class_section_id === classId && query.data.school_id === schoolId &&
    query.data.from === from && query.data.to === to && (query.data.scope ?? 'daily') === scope ? query.data : undefined;
  async function download(format: 'pdf' | 'csv') {
    if (!data || disabled || busy) return;
    setBusy(true); setError('');
    try {
      const context = captureApiContext();
      await downloadCampusFile(`${path}&format=${format}`, `attendance-${from}-${to}.${format}`);
      context.assertCurrent();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The attendance report could not be downloaded.'); }
    finally { setBusy(false); }
  }
  const learners = data?.learners.filter(item => `${item.name} ${item.admission_number}`.toLowerCase().includes(search.trim().toLowerCase())) ?? [];
  const pages = Math.max(1, Math.ceil(learners.length / 10)), current = Math.min(page, pages);
  return <View style={{gap: 12}}>
    <TemporalField mode="date" label="From" value={from} onChange={value => { setFrom(value); setPage(1); }} disabled={disabled || busy} />
    <TemporalField mode="date" label="To" value={to} onChange={value => { setTo(value); setPage(1); }} disabled={disabled || busy} />
    {!valid ? <Notice tone="warning" message="Choose a date range of up to one year." /> : disabled ? <Notice message="Reload the saved register to view its current reports." /> :
      query.isPending ? <Loading /> : !data ? <Empty title="Attendance report unavailable" message={query.error?.message} onRetry={() => void query.refetch()} /> : <>
      <Facts items={[{label:'Attendance',value:percentage(data.summary.percentage)},
        {label:'Recorded decisions',value:String(data.summary.total)},{label:'Present',value:String(data.summary.present)},
        {label:'Absent',value:String(data.summary.absent)}, {label:'Late',value:String(data.summary.late)},
        {label:'Half day',value:String(data.summary.half_day)}, {label:'Excused',value:String(data.summary.excused)}]} />
      <Notice message="Attendance uses saved decisions. Excused and unrecorded days are excluded from the percentage." />
      <View style={{flexDirection:'row', flexWrap:'wrap', gap:8}}>
        <ControlButton title="Download PDF" disabled={busy} onPress={() => void download('pdf')} />
        <ControlButton title="Download CSV" disabled={busy} onPress={() => void download('csv')} />
      </View>
      <Section title="Learner attendance">
        <SearchField label="Find learner" placeholder="Name or admission ID" value={search} onChangeText={value => { setSearch(value); setPage(1); }} />
        {learners.length ? learners.slice((current-1)*10,current*10).map(item =>
          <Row key={item.student_id} title={item.name} detail={`${item.admission_number} · ${item.total} counted · ${item.absent} absent`} status={percentage(item.percentage)} />) :
          <Empty title="No learners match" />}
        {pages > 1 ? <View style={{flexDirection:'row', gap:8}}>
          <ControlButton title="Previous" disabled={current===1} onPress={() => setPage(current-1)} />
          <ControlButton title="Next" disabled={current>=pages} onPress={() => setPage(current+1)} />
        </View> : null}
      </Section>
    </>}
    {error ? <Notice tone="danger" message={error} /> : null}
    {scope==='daily'?<PaperRegisterExport classId={classId} date={date} disabled={disabled} />:null}
  </View>;
}

export function AttendanceSessionExport({ detail, disabled }: { detail: AcademicAttendanceDetail; disabled: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const marks = detail.roster.filter(person => person.status !== null && person.status !== 'excused');
  const attending = marks.reduce((sum, person) => sum + (person.status === 'present' || person.status === 'late' ? 1 : person.status === 'half_day' ? 0.5 : 0), 0);
  async function download(format: 'csv'|'pdf') {
    if (!detail.session || disabled || busy) return;
    setBusy(true); setError('');
    try {
      const context = captureApiContext();
      await downloadCampusFile(`/api/v1/attendance-model/sessions/${encodeURIComponent(detail.session.id)}/export?format=${format}`, `session-attendance-${detail.date}.${format}`);
      context.assertCurrent();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The saved register could not be exported.'); }
    finally { setBusy(false); }
  }
  return <Disclosure title="Saved session summary & export">
    <Facts items={[{ label:'Attendance', value:percentage(marks.length ? Math.round(attending*10000/marks.length)/100 : null) }, {label:'Counted observations',value:String(marks.length)}]} />
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}><ControlButton title="Download PDF" disabled={disabled||busy} onPress={()=>void download('pdf')}/><ControlButton title="Download CSV" disabled={disabled||busy} onPress={()=>void download('csv')}/></View>
    {error?<Notice tone="danger" message={error}/>:null}
  </Disclosure>;
}
