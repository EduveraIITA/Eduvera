import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import { CaretUpIcon } from 'phosphor-react-native/src/icons/CaretUp';
import { MapTrifoldIcon } from 'phosphor-react-native/src/icons/MapTrifold';
import { ArrowUpRightIcon } from 'phosphor-react-native/src/icons/ArrowUpRight';
import type { CampusScenePublished, SceneCampus } from '../../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusOperationalProjection } from '../../../../packages/contracts/src/campus-operation';
import { sceneEvidenceBadge } from '../../../../packages/contracts/src/campus-scenes/sceneEvidencePlacement';
import { useSession } from '../../auth/SessionProvider';
import { useApi } from '../../lib/query';
import { campusLiveOverview } from '../../lib/campus-member-presentation';
import { nativeCampusLayersMatch, nativeCampusMapContext, nativeCampusPublicationMatches } from '../../lib/native-campus';
import { campusPublishedSnapshot, campusKpiResponse, campusKpiValue } from '../../lib/campus-published-operations';
import { useNativeSceneLighting } from '../../lib/native-scene-lighting';
import { workspaceClockLabel } from '../../lib/workspace-labels';
import { campusSourceHref } from './CampusPublishedDetails';
import { CampusMapCanvas, initialCampusCamera } from './CampusMapCanvas';
import { useTheme } from '../../ui/theme';
import { Icon } from '../../ui/Icon';

export function TodayCampusTrigger({ visible, onPress }: { visible: boolean; onPress(): void }) {
  const { colors } = useTheme(), Caret = visible ? CaretUpIcon : CaretDownIcon;
  return <Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide campus map' : 'Reveal campus map'} accessibilityState={{ expanded: visible }} onPress={onPress}
    style={({ pressed }) => [styles.trigger, { backgroundColor: colors.row, opacity: pressed ? .75 : 1 }]}>
    <MapTrifoldIcon size={21} color={colors.positive} weight="duotone" />
    <Text style={[styles.triggerText, { color: colors.ink }]}>Campus map</Text><Caret size={15} color={colors.muted} />
  </Pressable>;
}

/** The header is scrolled into view before requesting the drawing or live
 * layers, so the ordinary Today briefing remains fast and independent. */
export function TodayCampusOverview({ campus, publication, refreshVersion, onCollapse, onNavigate }: {
  campus: SceneCampus; publication?: CampusScenePublished; refreshVersion: number; onCollapse(): void; onNavigate(href: string): void;
}) {
  const { colors } = useTheme();
  const { schoolId, scopeKey, environment, memberships } = useSession();
  const isAdmin = memberships.some(row => row.school_id === schoolId && row.role === 'admin' && row.access_scope !== 'assigned_work');
  const root = `/api/v1/schools/${encodeURIComponent(schoolId ?? '')}`;
  const query = useApi<CampusScenePublished>(schoolId ? `${root}/campus-scenes/${encodeURIComponent(campus.id)}/published/` : null, { refetchInterval: 30_000 });
  const valid = !query.isError && nativeCampusPublicationMatches(query.data ?? publication, campus.id) ? query.data ?? publication : undefined;
  const scene = valid?.scene?.document;
  const opsPath = schoolId && scene ? `${root}/campus-view/operations?campus_id=${encodeURIComponent(campus.id)}` : null;
  const ops = useApi<CampusOperationalProjection>(opsPath, { refetchInterval: 30_000 });
  const administrator = useApi<unknown>(isAdmin && schoolId && scene ? `${root}/campus-view/?${new URLSearchParams({campus_id:campus.id})}` : null, { refetchInterval: 60_000 });
  const kpi = useApi<unknown>(isAdmin && schoolId && scene ? `${root}/campus-view/kpis?${new URLSearchParams({campus_id:campus.id,page:'overview',range:'today'})}` : null, { refetchInterval: 60_000 });
  const lastRefresh = useRef(refreshVersion);
  useEffect(() => {
    if (lastRefresh.current === refreshVersion) return;
    lastRefresh.current = refreshVersion;
    void query.refetch();
    if (opsPath) void ops.refetch();
    if (scene && isAdmin) { void administrator.refetch(); void kpi.refetch(); }
  }, [refreshVersion, query.refetch, ops.refetch, administrator.refetch, kpi.refetch, opsPath, scene, isAdmin]);
  const kpiData = !kpi.isError ? campusKpiResponse(kpi.data, 'overview', 'today', campus.id) : null;
  const metricKeys = ['attendance.recording_coverage','attendance.register_completion_rate','teaching.sessions_planned'];
  const campusMetric = metricKeys.map(key => kpiData?.metrics.find(metric => metric.key === key && metric.scope === 'selected_campus' && metric.value !== null && metric.availability !== 'unavailable')).find(Boolean);
  const data = valid && schoolId && !ops.isError && nativeCampusLayersMatch(ops.data, schoolId, campus.id, environment, valid) ? ops.data : undefined;
  const adminData = useMemo(() => schoolId && isAdmin && !administrator.isError && administrator.data ? campusPublishedSnapshot(administrator.data, { schoolId, campusId: campus.id, environment }) ?? undefined : undefined, [schoolId, isAdmin, administrator.isError, administrator.data, campus.id, environment]);
  const overview = useMemo(() => scene && valid && data ? campusLiveOverview(scene, valid.places, campus.id, data, null, adminData) : { markers: [], groups: [], unlocated: [] }, [scene, valid, campus.id, data, adminData]);
  const [selection, setSelection] = useState<string | null>(null);
  const [camera, setCamera] = useState(initialCampusCamera);
  const mark = overview.markers.find(marker => marker.id === selection), group = overview.groups.find(row => row.id === selection);
  const lighting = useNativeSceneLighting(campus.timezone);
  const mapContext = nativeCampusMapContext(campus.id, environment);
  const fullMap = (elementId?: string, showUpdates = false) => {
    const params = new URLSearchParams({ campus_id: campus.id, projection_only: '1', map_context: mapContext, campus_layer: 'live' });
    if (showUpdates) params.set('map_panel','layers');
    if (elementId && scene) {
      const element = scene.elements.find(row => row.id === elementId && row.review_state === 'reviewed');
      if (element) { params.set('map_place', element.id); params.set('map_panel', showUpdates ? 'layers' : 'place'); if (element.space_id) params.set('map_space', element.space_id); }
    }
    onNavigate(`/more/virtual-campus?${params}`);
  };
  const select = (id: string) => setSelection(id);
  const selectedElement = mark ? scene?.elements.find(row => row.id === mark.elementId) : undefined;
  const urgent = overview.markers.filter(marker => marker.tone && overview.groups.find(row => row.id === marker.id)?.records.some(item => item.dimension === 'accepted'));
  const expected = overview.markers.filter(marker => overview.groups.find(row => row.id === marker.id)?.records.some(item => item.dimension === 'expected'));
  const load = overview.markers.filter(marker => !!marker.plannedLoad || !!marker.plannedCapacityPressure);
  const issueCount = urgent.reduce((total, marker) => total + (overview.groups.find(row => row.id === marker.id)?.records.filter(item => item.dimension === 'accepted').reduce((sum, item) => sum + (item.recordCount ?? 1), 0) ?? 0), 0);
  const record = group?.records[0];
  const sourceHref = record?.targetPath && campusSourceHref(record.targetPath) ? record.targetPath : undefined;
  const limited = data && Object.values(data.layer_status ?? {}).some(status => status.state === 'unavailable');
  const status = ops.isError || (!!ops.data && !data) ? 'Live updates unavailable' : !data ? 'Loading live activity…' : limited ? 'Some updates unavailable' : `Updated ${workspaceClockLabel(data.as_of, campus.timezone ?? 'UTC') ?? 'just now'}`;
  return <View style={[styles.reveal, { backgroundColor: colors.canvas }]} accessibilityLabel="Live campus overview">
    <View style={styles.header}>
      <View style={styles.headerIdentity}><View style={[styles.liveDot, { backgroundColor: data && !limited ? colors.positive : colors.muted }]} />
        <View style={styles.identityText}><Text style={[styles.title, { color: colors.ink }]} numberOfLines={1}>Campus live</Text><Text style={[styles.subtext, { color: colors.muted }]} numberOfLines={1}>{campus.name}</Text><Text style={[styles.subtext, { color: colors.muted }]} numberOfLines={1}>{status}</Text></View></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Open full campus map" onPress={() => fullMap(mark?.elementId, !!mark)} style={({pressed}) => [styles.iconControl, { backgroundColor: colors.row, opacity: pressed ? .7 : 1 }]}><ArrowUpRightIcon size={20} color={colors.link} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Hide campus map" onPress={onCollapse} style={({pressed}) => [styles.iconControl, { backgroundColor: colors.row, opacity: pressed ? .7 : 1 }]}><CaretUpIcon size={20} color={colors.muted} /></Pressable>
    </View>
    <View style={[styles.map, { backgroundColor: colors.row }]}>
      {scene ? <CampusMapCanvas scrollPreview scene={scene} contextKey={`${scopeKey}:${campus.id}:${valid?.scene?.version}`} markers={overview.markers} selectedMarkerId={mark?.id ?? null}
        onSelectMarker={select} onSelect={id => { const matched = overview.markers.find(marker => marker.elementId === id); if (matched) select(matched.id); else fullMap(id); }}
        floor={null} mode="2.5d" selected={null} route={null} unavailable={[]} camera={camera} onCameraChange={setCamera} lighting={lighting.lighting} sunlight={lighting.sunlight} />
        : <View style={styles.placeholder}>{query.isFetching ? <ActivityIndicator color={colors.link} /> : <><Text style={[styles.title, { color: colors.ink }]}>Campus map unavailable</Text><Pressable accessibilityRole="button" onPress={() => void query.refetch()}><Text style={{ color: colors.link, marginTop: 8 }}>Try again</Text></Pressable></>}</View>}
    </View>
    <View style={styles.footer}>
      {mark && group ? <Pressable accessibilityRole="button" accessibilityLabel={`Open ${record?.title ?? selectedElement?.label ?? 'campus records'}`} onPress={() => sourceHref ? onNavigate(sourceHref) : fullMap(mark.elementId, true)} style={[styles.selectedRecord, { backgroundColor: colors.row }]}>
        <Icon name={mark.tone ? 'facilities' : 'calendar'} size={21} color={mark.tone === 'fault' ? colors.danger : mark.tone ? colors.warning : colors.positive} />
        <View style={styles.identityText}><Text numberOfLines={1} style={[styles.markerTitle, { color: colors.ink }]}>{selectedElement?.label ?? mark.label}</Text><Text numberOfLines={2} style={[styles.subtext, { color: colors.muted }]}>{record?.title ?? mark.summary}{mark.plannedLoad ? ` · ${mark.plannedLoad.expectedCount}/${mark.plannedLoad.capacity} scheduled` : ''}</Text></View>
        <Icon name="chevron" size={16} color={colors.muted} />
      </Pressable> : <View style={styles.legend}>
        {expected.length ? <Text style={[styles.legendLabel, { color: colors.link }]}>● {expected.length} planned {expected.length === 1 ? 'place' : 'places'}</Text> : null}
        {issueCount ? <Text style={[styles.legendLabel, { color: urgent.some(marker=>marker.tone==='fault') ? colors.danger : colors.warning }]}>● {issueCount} {issueCount === 1 ? 'issue' : 'issues'} · {urgent.length} {urgent.length === 1 ? 'place' : 'places'}</Text> : null}
        {load.length ? <Text style={[styles.legendLabel, { color: load.some(marker=>marker.plannedCapacityPressure) ? colors.warning : colors.positive }]}>● {load.length} planned load {load.length === 1 ? 'indicator' : 'indicators'}</Text> : null}
        {overview.unlocated.length ? <Pressable accessibilityRole="button" onPress={() => fullMap(undefined,true)}><Text style={[styles.legendLabel, { color: colors.muted }]}>{overview.unlocated.length} unmapped</Text></Pressable> : null}
        {data && !overview.markers.length ? <Text style={[styles.subtext, { color: colors.muted }]}>No mapped updates in this view</Text> : null}
        {campusMetric ? <Pressable accessibilityRole="button" accessibilityLabel={`Open campus metric ${campusMetric.label}`} onPress={() => onNavigate(`/more/virtual-campus?${new URLSearchParams({campus_id:campus.id,projection_only:'1',map_context:mapContext,map_panel:'operations',panel:'kpis'})}`)}><Text style={[styles.legendLabel, { color: colors.link }]}>{campusKpiValue(campusMetric.value, campusMetric.unit)} {campusMetric.label.toLowerCase()}{campusMetric.availability==='partial'?' · partial':''}</Text></Pressable> : null}
        {overview.markers.length > 0 ? <Pressable accessibilityRole="button" onPress={() => fullMap(undefined,true)}><Text style={[styles.legendLabel, { color: colors.link }]}>All markers</Text></Pressable> : null}
        {ops.isError ? <Pressable accessibilityRole="button" onPress={() => void ops.refetch()}><Text style={[styles.legendLabel, { color: colors.link }]}>Retry updates</Text></Pressable> : null}
      </View>}
      {overview.markers.length ? <View style={styles.markerChoices}>{overview.markers.slice(0, 3).map(marker => <Pressable key={marker.id} accessibilityRole="button" accessibilityState={{ selected: marker.id === selection }} accessibilityLabel={`Show ${marker.label}, ${marker.summary}`} onPress={() => select(marker.id)} style={[styles.markerChoice, { backgroundColor: colors.row }]}><Text numberOfLines={1} style={[styles.markerChoiceText, { color: marker.id === selection ? colors.link : colors.ink }]}>{scene?.elements.find(row => row.id === marker.elementId)?.label ?? marker.label}</Text><Text style={[styles.markerChoiceText, { color: marker.tone === 'fault' ? colors.danger : marker.tone ? colors.warning : colors.positive }]}>{sceneEvidenceBadge(marker).text}</Text></Pressable>)}</View> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 12, minHeight: 44, borderRadius: 16 }, triggerText: { fontSize: 14, fontWeight: '600' },
  reveal: { flex: 1, minHeight: 0, paddingBottom: 16 }, header: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingBottom: 8 },
  headerIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }, identityText: { flex: 1, minWidth: 0, gap: 3 },
  liveDot: { width: 8, height: 8, borderRadius: 4 }, title: { fontSize: 18, fontWeight: '700' }, subtext: { fontSize: 12, lineHeight: 16 },
  iconControl: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  map: { flex: 1, minHeight: 0, overflow: 'hidden' }, placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 20, paddingTop: 10, gap: 7, minHeight: 105 }, legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, minHeight: 20 }, legendLabel: { fontSize: 12, fontWeight: '600' },
  selectedRecord: { flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: 8, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 }, markerTitle: { fontSize: 14, fontWeight: '600' },
  markerChoices: { flexDirection: 'row', gap: 6 }, markerChoice: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, paddingHorizontal: 8, borderRadius: 11 }, markerChoiceText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
});
