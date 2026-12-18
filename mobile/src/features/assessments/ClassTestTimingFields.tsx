import { useState } from 'react';
import type { ClassTestDayContext } from '../../../../packages/contracts/src/assessments';
import { View } from 'react-native';
import { browserCalendarDay, browserLocalDateTime, browserLocalDateTimeIso, formatCampusDateTime } from '../../lib/browser-temporal';
import { useApi } from '../../lib/query';
import { assessmentAuthoringRoot } from '../../lib/assessment-authoring';
import { workspaceClockLabel } from '../../lib/workspace-labels';
import { ChoiceMenu } from '../../ui/DomainControls';
import { Loading, Notice } from '../../ui/components';
import { TemporalField } from '../../ui/TemporalField';

type Props = {
  schoolId: string; classId: string; subjectId: string; cycleId: string;
  value: string; reviewedZone?: string | undefined; fallbackZone: string; locale?: string | null | undefined; disabled: boolean;
  onChange(value: string, reviewedZone: string | undefined): void;
};

export function ClassTestTimingFields({ schoolId, classId, subjectId, cycleId, value, reviewedZone, fallbackZone, locale, disabled, onChange }: Props) {
  const [day, setDay] = useState(() => value ? browserLocalDateTime(value, reviewedZone ?? fallbackZone).slice(0, 10) : '');
  const ready = !!classId && !!subjectId && !!cycleId && browserCalendarDay(day);
  const query = useApi<ClassTestDayContext>(ready ? `${assessmentAuthoringRoot(schoolId)}/class-test-day/?${new URLSearchParams({ class_section_id: classId, subject_id: subjectId, cycle_id: cycleId, date: day })}` : null);
  const source = query.data;
  const context = ready && !query.isError && source?.school_id === schoolId && source.class_section_id === classId && source.subject_id === subjectId && source.cycle_id === cycleId && source.date === day ? source : undefined;
  const selected = context?.periods.find(period => period.time_zone === reviewedZone && Date.parse(period.starts_at) <= Date.parse(value) && Date.parse(value) < Date.parse(period.ends_at));
  const activeZone = selected?.time_zone ?? (reviewedZone && context?.periods.some(period => period.time_zone === reviewedZone) ? reviewedZone : context?.default_time_zone);
  const valueCurrent = !!value && !!activeZone && reviewedZone === activeZone && browserLocalDateTime(value, activeZone).slice(0, 10) === day;
  const changeDay = (next: string) => { setDay(next); onChange('', undefined); };
  const choosePeriod = (id: string) => {
    const period = context?.periods.find(item => item.id === id);
    if (period) onChange(period.starts_at, period.time_zone);
    else onChange('', undefined);
  };
  return <View style={{ gap: 12 }}>
    <TemporalField label="Class test date" mode="date" value={day} onChange={changeDay} disabled={disabled || !classId || !subjectId || !cycleId} />
    {ready && query.isPending ? <Loading label="Checking teaching periods…" /> : null}
    {ready && !query.isPending && !context ? <Notice tone="warning" message={query.error?.message ?? 'The current class test clock could not be confirmed.'} /> : null}
    {context ? <>
      {context.periods.length ? <ChoiceMenu showLabel wrapSelectedLabel label="Teaching period" value={selected?.id ?? ''} disabled={disabled}
        options={[{ value: '', label: 'Choose a teaching period' }, ...context.periods.map(period => ({ value: period.id,
          label: `${period.title} · ${workspaceClockLabel(period.starts_at, period.time_zone, locale)}–${workspaceClockLabel(period.ends_at, period.time_zone, locale)} · ${period.time_zone}` }))]} onChange={choosePeriod} />
        : <Notice message="There is no published subject period on this date. You can save a draft in the class clock, then review the teaching schedule before publishing." />}
      {activeZone ? <TemporalField label={`Start time · ${activeZone}`} mode="datetime" precision="minute" timeZone={activeZone} resolveRepeatedTimes
        value={valueCurrent ? value : ''} initialDate={selected ? new Date(selected.starts_at) : new Date(browserLocalDateTimeIso(`${day}T12:00:00`, undefined, undefined, activeZone) ?? `${day}T12:00:00Z`)}
        onChange={scheduled => {
          if (!scheduled) { onChange('', undefined); return; }
          const nextDay = browserLocalDateTime(scheduled, activeZone).slice(0, 10);
          if (nextDay !== day) { changeDay(nextDay); return; }
          onChange(scheduled, activeZone);
        }} disabled={disabled} /> : null}
      {value && !valueCurrent ? <Notice tone="warning" message={`Review the saved time (${formatCampusDateTime(value, reviewedZone ?? fallbackZone, locale)}) using the current teaching clock before continuing.`} /> : null}
    </> : null}
  </View>;
}
