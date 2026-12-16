import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { AnalyticsOverview, AnalyticsPeriod } from '../../../../packages/contracts/src/wire/features/analytics/api';
import { campusComparisonHref, campusComparisonOptions, campusComparisonSelection, campusComparisonSharesPeriod, changeCampusComparisonSelection, insightsReportingPeriods, nativeInsightsAnalyticsPath, nativeInsightsResponseMatches, type NativeInsightsAccess } from '../../lib/native-insights';
import { useApi } from '../../lib/query';
import { workspaceDateLabel } from '../../lib/workspace-labels';
import { ChoiceMenu, ControlButton, Disclosure, InfoDisclosure } from '../../ui/DomainControls';
import { Empty, Loading } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import { DomainText } from '../ResourcesScreen';

type CampusOption = ReturnType<typeof campusComparisonOptions>[number];

export function CampusComparison({ campuses, access, selectedCampus, period, teachingPeriodId }: {
  campuses: AnalyticsOverview['campuses']; access: NativeInsightsAccess; selectedCampus?: string; period: AnalyticsPeriod; teachingPeriodId?: string;
}) {
  const [open, setOpen] = useState(false);
  const options = campusComparisonOptions(campuses);
  if (options.length < 2 || access.kind !== 'institution') return null;
  return <Disclosure title="Compare campuses" expanded={open} onExpandedChange={setOpen}>
    {open ? <CampusReports {...{ access, options, selectedCampus, teachingPeriodId }} initialPeriod={period} /> : null}
  </Disclosure>;
}

function useCampusReport(access: NativeInsightsAccess, campus: CampusOption | undefined, period: AnalyticsPeriod, teachingPeriodId?: string) {
  const href = campus ? campusComparisonHref(access, campus.value, period, teachingPeriodId) : null;
  const query = useApi<unknown>(href && nativeInsightsAnalyticsPath(access.schoolId, access, href));
  const report = campus && href && !query.error && nativeInsightsResponseMatches(query.data, access.schoolId, access, href)
    ? { name: campus.label, data: query.data } : undefined;
  return { pending: query.isPending, report, refetch: query.refetch };
}

const campusLabels = ['First campus', 'Second campus', 'Third campus'] as const;

function CampusReports({ access, options, selectedCampus, initialPeriod, teachingPeriodId }: {
  access: NativeInsightsAccess; options: CampusOption[]; selectedCampus?: string; initialPeriod: AnalyticsPeriod; teachingPeriodId?: string;
}) {
  const [choices, setChoices] = useState(selectedCampus ? [selectedCampus] : []);
  const [size, setSize] = useState(2);
  const [period, setPeriod] = useState(initialPeriod);
  const selected = campusComparisonSelection(options, choices, size);
  const [first, second, third] = selected;
  const firstReport = useCampusReport(access, first, period, teachingPeriodId);
  const secondReport = useCampusReport(access, second, period, teachingPeriodId);
  const thirdReport = useCampusReport(access, third, period, teachingPeriodId);
  const current = third ? [firstReport, secondReport, thirdReport] : [firstReport, secondReport];
  const reports = current.flatMap(result => result.report ? [result.report] : []);
  const comparable = reports.length === selected.length && reports.every(report => campusComparisonSharesPeriod(reports[0]!.data, report.data));
  return <View style={styles.content}>
    <View style={styles.choices}>
      {selected.map((campus, index) => <View key={index} style={styles.campusChoice}>
        <ChoiceMenu showLabel label={campusLabels[index]!} value={campus.value} options={options}
          onChange={value => setChoices(changeCampusComparisonSelection(selected.map(item => item.value), index, value))} />
      </View>)}
    </View>
    <View style={styles.choices}>
      <ChoiceMenu showLabel label="Comparison period" value={period} options={insightsReportingPeriods} onChange={value => {
        const next = insightsReportingPeriods.find(option => option.value === value);
        if (next) setPeriod(next.value);
      }} />
      {third ? <ControlButton title="Remove third campus" onPress={() => setSize(2)} />
        : options.length > 2 ? <ControlButton title="Add third campus" onPress={() => setSize(3)} /> : null}
    </View>
    {current.some(result => result.pending) ? <Loading label="Loading campus comparison…" />
      : comparable ? <ComparisonMetrics reports={reports} />
      : <Empty title="Campus comparison could not be confirmed" message={reports.length === selected.length ? 'The reports cover different dates. Refresh the campus reports to compare the same period.' : 'Reports for all selected campuses are needed. Check your selection or try again.'}
        onRetry={() => { for (const result of current) void result.refetch(); }} />}
  </View>;
}

type Report = { name: string; data: AnalyticsOverview };
const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const count = (value?: number) => value === undefined ? 'Unavailable' : format.format(value);
const percentage = (value?: number | null) => value == null ? 'No data' : format.format(value) + '%';
const metrics = [
  { label: 'Enrolled students', value: (report: AnalyticsOverview) => count(report.institution?.students) },
  { label: 'Configured classes', value: (report: AnalyticsOverview) => count(report.institution?.configured_classes) },
  { label: 'Active staff', value: (report: AnalyticsOverview) => count(report.institution ? report.institution.teaching_staff + report.institution.non_teaching_staff : undefined) },
  { label: 'Recorded attendance', value: (report: AnalyticsOverview) => percentage(report.attendance?.percentage) },
  { label: 'Register submission', value: (report: AnalyticsOverview) => percentage(report.registers?.percentage) },
  { label: 'Average result', value: (report: AnalyticsOverview) => percentage(report.assessments?.overall.average) },
];

function ComparisonMetrics({ reports }: { reports: Report[] }) {
  const { colors } = useTheme();
  const { range, institution } = reports[0]!.data;
  return <>
    <DomainText>{workspaceDateLabel(range.from)} – {workspaceDateLabel(range.to)}{range.capped ? ' · Latest 366 days' : ''}</DomainText>
    {institution ? <DomainText>{institution.enrollment_as_of === institution.as_of
      ? `Current records · ${workspaceDateLabel(institution.as_of)}`
      : `Enrolment at ${workspaceDateLabel(institution.enrollment_as_of)} · Staff at ${workspaceDateLabel(institution.as_of)}`}</DomainText> : null}
    <View style={[styles.metrics, { backgroundColor: colors.row }]}>
      {metrics.map((metric, index) => <View key={metric.label} style={[styles.metric, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
        <Text accessibilityRole="header" aria-level={3} style={[styles.metricLabel, { color: colors.ink }]}>{metric.label}</Text>
        <View style={styles.choices}>{reports.map((report, position) => <View key={position} style={[styles.choice, reports.length === 3 && styles.thirdChoice]}>
          <DomainText>{report.name}</DomainText>
          <Text style={[styles.value, { color: colors.ink }]}>{metric.value(report.data)}</Text>
        </View>)}</View>
      </View>)}
    </View>
    <InfoDisclosure title="How these figures are counted"><DomainText>Each campus uses current primary class and staff placements. Register submission follows the current timetable. Average results use scored records, and attendance uses recorded student-days.</DomainText></InfoDisclosure>
  </>;
}

const styles = StyleSheet.create({
  content: { gap: 12 }, choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  campusChoice: { flexBasis: 208, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  choice: { flexBasis: 112, flexGrow: 1, flexShrink: 1, gap: 4 }, thirdChoice: { flexBasis: 84 }, metrics: { borderRadius: 20, paddingHorizontal: 16 },
  metric: { gap: 8, paddingVertical: 12 }, metricLabel: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  value: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
});
