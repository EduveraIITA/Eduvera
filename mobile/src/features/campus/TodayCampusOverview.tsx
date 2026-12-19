import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { CaretUpIcon } from 'phosphor-react-native/src/icons/CaretUp';
import { MapTrifoldIcon } from 'phosphor-react-native/src/icons/MapTrifold';
import { ArrowUpRightIcon } from 'phosphor-react-native/src/icons/ArrowUpRight';
import { ArrowClockwiseIcon } from 'phosphor-react-native/src/icons/ArrowClockwise';
import type { CampusScenePublished, SceneCampus } from '../../../../packages/contracts/src/campus-scenes/contracts';
import type { CampusOperationalProjection } from '../../../../packages/contracts/src/campus-operation';
import { useSession } from '../../auth/SessionProvider';
import { useApi } from '../../lib/query';
import { campusLiveOverview } from '../../lib/campus-member-presentation';
import { nativeCampusLayersMatch, nativeCampusMapContext, nativeCampusPublicationMatches } from '../../lib/native-campus';
import { campusPublishedSnapshot } from '../../lib/campus-published-operations';
import { useNativeSceneLighting } from '../../lib/native-scene-lighting';
import { workspaceClockLabel } from '../../lib/workspace-labels';
import { CampusMapCanvas, initialCampusCamera } from './CampusMapCanvas';
import { useTheme } from '../../ui/theme';

export function TodayCampusTrigger({ visible, onPress }: { visible: boolean; onPress(): void }) {
  const { colors } = useTheme();
  const Icon = visible ? CaretUpIcon : MapTrifoldIcon;
  return <Pressable accessibilityRole="button" accessibilityLabel={visible ? 'Hide campus map' : 'Reveal campus map'} accessibilityState={{ expanded: visible }} onPress={onPress}
    style={({ pressed }) => [styles.iconControl, { backgroundColor: colors.row, opacity: pressed ? .75 : 1 }]}>
    <Icon size={23} color={colors.positive} weight="duotone" />
  </Pressable>;
}

/** A fitted canvas opens only exact current campus records. The briefing and
 * its scroll position do not depend on the map or live source requests. */
export function TodayCampusOverview({ campus, publication, refreshVersion, onCollapse, onNavigate }: {
  campus: SceneCampus; publication?: CampusScenePublished; refreshVersion: number; onCollapse(): void; onNavigate(href: string): void;
}) {
  const { colors } = useTheme();
  const compact = useWindowDimensions().width < 600;
  const { schoolId, scopeKey, environment, memberships } = useSession();
  const isAdmin = memberships.some(row => row.school_id === schoolId && row.role === 'admin' && row.access_scope !== 'assigned_work');
  const root = `/api/v1/schools/${encodeURIComponent(schoolId ?? '')}`;
  const query = useApi<CampusScenePublished>(schoolId ? `${root}/campus-scenes/${encodeURIComponent(campus.id)}/published/` : null, { refetchInterval: 30_000 });
  const valid = !query.isError && nativeCampusPublicationMatches(query.data ?? publication, campus.id) ? query.data ?? publication : undefined;
  const scene = valid?.scene?.document;
  const opsPath = schoolId && scene ? `${root}/campus-view/operations?campus_id=${encodeURIComponent(campus.id)}` : null;
  const ops = useApi<CampusOperationalProjection>(opsPath, { refetchInterval: 30_000 });
  const administrator = useApi<unknown>(isAdmin && schoolId && scene ? `${root}/campus-view/?${new URLSearchParams({campus_id:campus.id})}` : null, { refetchInterval: 60_000 });
  const lastRefresh = useRef(refreshVersion);
  const refresh = () => {
    void query.refetch();
    if (opsPath) void ops.refetch();
    if (scene && isAdmin) void administrator.refetch();
  };
  useEffect(() => {
    if (lastRefresh.current === refreshVersion) return;
    lastRefresh.current = refreshVersion;
    refresh();
  }, [refreshVersion, query.refetch, ops.refetch, administrator.refetch, opsPath, scene, isAdmin]);
  const data = valid && schoolId && !ops.isError && nativeCampusLayersMatch(ops.data, schoolId, campus.id, environment, valid) ? ops.data : undefined;
  const adminData = useMemo(() => schoolId && isAdmin && !administrator.isError && administrator.data ? campusPublishedSnapshot(administrator.data, { schoolId, campusId: campus.id, environment }) ?? undefined : undefined, [schoolId, isAdmin, administrator.isError, administrator.data, campus.id, environment]);
  const overview = useMemo(() => scene && valid && data ? campusLiveOverview(scene, valid.places, campus.id, data, null, adminData) : { markers: [], groups: [], unlocated: [] }, [scene, valid, campus.id, data, adminData]);
  const [camera, setCamera] = useState(initialCampusCamera);
  const lighting = useNativeSceneLighting(campus.timezone);
  const fullMap = (elementId?: string, markerId?: string) => {
    const params = new URLSearchParams({ campus_id: campus.id, projection_only: '1', map_context: nativeCampusMapContext(campus.id, environment), campus_layer: 'live' });
    if (elementId && scene) {
      const element = scene.elements.find(row => row.id === elementId && row.review_state === 'reviewed');
      if (element) {
        params.set('map_place', element.id);
        params.set('map_panel', markerId ? 'layers' : 'place');
        if (element.space_id) params.set('map_space', element.space_id);
        if (markerId) params.set('map_marker', markerId);
      }
    }
    onNavigate(`/more/virtual-campus?${params}`);
  };
  const selectMarker = (id: string) => {
    const marker = overview.markers.find(item => item.id === id);
    if (marker) fullMap(marker.elementId, marker.id);
  };
  const limited = !!data && Object.values(data.layer_status ?? {}).some(status => status.state === 'unavailable');
  const needsRetry = (!scene && !query.isFetching) || query.isError || (!!query.data && !valid) || ops.isError || (!!ops.data && !data) || limited || (isAdmin && (administrator.isError || (!!administrator.data && !adminData)));
  const status = !scene ? query.isFetching ? 'Loading campus layout' : 'Campus layout unavailable' : needsRetry ? 'Some live activity could not be confirmed' : !data ? 'Loading live activity' : `Updated ${workspaceClockLabel(data.as_of, campus.timezone ?? 'UTC') ?? 'just now'}`;
  const mapLabel = `${campus.name}. ${status}. ${overview.markers.length} mapped ${overview.markers.length === 1 ? 'update' : 'updates'}.`;
  return <View style={[styles.map, { backgroundColor: colors.row }]}>
    <View style={styles.map} accessible accessibilityRole="image" accessibilityLabel={mapLabel}
      accessibilityActions={overview.markers.slice(0, 64).map(marker => ({ name: marker.id, label: `${marker.label}. ${marker.summary}` }))}
      onAccessibilityAction={event => selectMarker(event.nativeEvent.actionName)}>
      {scene ? <CampusMapCanvas scrollPreview scene={scene} contextKey={`${scopeKey}:${campus.id}:${valid?.scene?.version}`} markers={overview.markers}
        onSelectMarker={selectMarker} onSelect={id => {
          const marker = overview.markers.find(item => item.elementId === id);
          if (marker) selectMarker(marker.id); else fullMap(id);
        }} includeSurroundings={false} viewportInsets={{ top: 8, bottom: 4, right: compact ? 54 : 0 }} floor={null} mode="2.5d" selected={null} route={null} unavailable={[]} camera={camera}
        onCameraChange={setCamera} lighting={lighting.lighting} sunlight={lighting.sunlight} />
        : query.isFetching ? <View style={styles.placeholder}><ActivityIndicator accessibilityLabel="Loading campus map" color={colors.link} /></View> : null}
    </View>
    <View pointerEvents="box-none" style={[styles.controls, compact && styles.compactControls]}>
      {needsRetry ? <Pressable accessibilityRole="button" accessibilityLabel={`Retry campus updates. ${status}`} onPress={refresh} style={({pressed}) => [styles.iconControl, { backgroundColor: colors.surface, opacity: pressed ? .7 : 1 }]}><ArrowClockwiseIcon size={20} color={colors.warning} /></Pressable> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Open full campus map" accessibilityHint={status} onPress={() => fullMap()} style={({pressed}) => [styles.iconControl, { backgroundColor: colors.surface, opacity: pressed ? .7 : 1 }]}><ArrowUpRightIcon size={20} color={colors.link} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Hide campus map" onPress={onCollapse} style={({pressed}) => [styles.iconControl, { backgroundColor: colors.surface, opacity: pressed ? .7 : 1 }]}><CaretUpIcon size={20} color={colors.ink} /></Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  iconControl: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  map: { flex: 1, minHeight: 0, overflow: 'hidden' },
  controls: { position: 'absolute', top: 8, right: 8, flexDirection: 'row', gap: 5 },
  compactControls: { flexDirection: 'column' },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
