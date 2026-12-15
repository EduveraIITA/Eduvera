import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { CAMPUS_SCENE_ASSETS, type CampusSceneAsset } from '../../../../packages/contracts/src/campus-scenes/sceneAssets';
import { geometryType } from '../../../../packages/contracts/src/campus-scenes/sceneEditing';
import type { CampusScenePoint } from '../../../../packages/contracts/src/campus-scenes/types';
import { isSceneIndoorAssetKey } from '../../../../packages/contracts/src/campus-scenes/sceneIndoorAssets';
import { Empty, SearchField } from '../../ui/components';
import { ChoiceMenu } from '../../ui/DomainControls';
import { useTheme } from '../../ui/theme';
import { CampusLayoutAssetIcon } from './CampusLayoutAssetIcon';

type AssetPointer = (preset: CampusSceneAsset, point: CampusScenePoint) => void;

export type CampusLayoutAssetDrag = {
  onDragStart: AssetPointer;
  onDragMove: AssetPointer;
  onDragEnd: AssetPointer;
  onDragCancel(): void;
};

type Props = {
  disabled: boolean;
  canAddRoom: boolean;
  onAdd: (preset: CampusSceneAsset) => void;
  drag?: CampusLayoutAssetDrag;
};

const categories = [
  { value: 'buildings', label: 'Buildings' },
  { value: 'grounds', label: 'Grounds' },
  { value: 'fixtures', label: 'Fixtures' },
  { value: 'interiors', label: 'Interiors' },
] as const;
type Category = typeof categories[number]['value'];

function categoryFor(preset: CampusSceneAsset): Category {
  if (preset.kind === 'building') return 'buildings';
  if (preset.kind === 'room' || isSceneIndoorAssetKey(preset.key)) return 'interiors';
  return preset.kind === 'fixture' ? 'fixtures' : 'grounds';
}

const groups = categories.map(category => ({
  ...category,
  presets: CAMPUS_SCENE_ASSETS.filter(preset => categoryFor(preset) === category.value),
}));
const common = {
  value: 'common',
  label: 'Common',
  presets: [
    ['building', 'academic'],
    ['building', 'library'],
    ['path', 'paving'],
    ['tree', 'tree_broadleaf'],
    ['fixture', 'computer'],
  ].flatMap(([kind, key]) => {
    const preset = CAMPUS_SCENE_ASSETS.find(asset => asset.kind === kind && asset.key === key);
    return preset ? [preset] : [];
  }),
};
const allGroups = [
  common,
  ...groups.map(group => ({ ...group, presets: group.presets.filter(preset => !common.presets.includes(preset)) })),
];
const filters = [{ value: 'all', label: 'All features' }, common, ...categories];
const searchText = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function CampusLayoutAssetPicker({ disabled, canAddRoom, onAdd, drag }: Props) {
  const { colors } = useTheme();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const terms = searchText(query).split(' ').filter(Boolean);
  const searching = terms.length > 0;
  const visibleGroups = searching
    ? groups.map(group => ({
        ...group,
        presets: group.presets.filter(preset => {
          const text = searchText(`${preset.label} ${preset.key} ${group.label}`);
          return terms.every(term => text.includes(term));
        }),
      })).filter(group => group.presets.length)
    : category === 'common' ? [common] : category === 'all' ? allGroups : groups.filter(group => group.value === category);

  return (
    <GestureHandlerRootView style={styles.picker}>
      <View style={styles.filters}>
        <View style={styles.search}><SearchField label="Search features" placeholder="Search" value={query} onChangeText={setQuery} disabled={disabled} /></View>
        {!searching ? <ChoiceMenu label="Feature categories" value={category} options={filters} onChange={setCategory} disabled={disabled} /> : null}
      </View>
      <ScrollView testID="campus-layout-asset-list" style={styles.results} keyboardShouldPersistTaps="handled" directionalLockEnabled>
        {visibleGroups.length ? visibleGroups.map(group => (
          <View key={group.value}>
            {searching || category === 'all' ? (
              <Text accessibilityRole="header" aria-level={3} style={[styles.groupLabel, { color: colors.muted }]}>{group.label}</Text>
            ) : null}
            {group.presets.map((preset, index) =>
              <AssetPickerRow key={`${preset.kind}:${preset.key}`} preset={preset} divider={index > 0} {...{ disabled, canAddRoom, onAdd, drag }} />)}
          </View>
        )) : <Empty title="No matching features" message="Try a different name or category." />}
      </ScrollView>
    </GestureHandlerRootView>
  );
}

function AssetPickerRow({ preset, divider, disabled, canAddRoom, onAdd, drag }: Props & { preset: CampusSceneAsset; divider: boolean }) {
  const { colors } = useTheme();
  const needsFloor = preset.kind === 'room' && !canAddRoom;
  const unavailable = disabled || needsFloor;
  const enabled = !!drag && !unavailable;
  const isLine = geometryType(preset.kind) === 'polyline';
  const row = useRef<ComponentRef<typeof Pressable>>(null);
  const active = useRef<CampusLayoutAssetDrag | null>(null);
  const suppressPressUntil = useRef(0);
  const [dragging, setDragging] = useState(false);
  const current = useRef({ drag, enabled });
  current.current = { drag, enabled };
  const gestureActions = useMemo(() => ({
    start(point: CampusScenePoint) {
      const callbacks = current.current.drag;
      if (!current.current.enabled || !callbacks) return;
      active.current = callbacks;
      setDragging(true);
      callbacks.onDragStart(preset, point);
    },
    move(point: CampusScenePoint) {
      if (active.current && current.current.enabled) (current.current.drag ?? active.current).onDragMove(preset, point);
    },
    finish(point: CampusScenePoint) {
      if (!active.current || !current.current.enabled) return;
      const callbacks = current.current.drag ?? active.current;
      active.current = null;
      suppressPressUntil.current = Date.now() + 100;
      setDragging(false);
      callbacks.onDragEnd(preset, point);
    },
    cancel() {
      if (!active.current) return;
      const callbacks = current.current.drag ?? active.current;
      active.current = null;
      suppressPressUntil.current = Date.now() + 100;
      setDragging(false);
      callbacks.onDragCancel();
    },
  }), [preset]);
  const pan = useMemo(() => Gesture.Pan().runOnJS(true).enabled(enabled).activeOffsetX([-8, 8]).failOffsetY([-16, 16]).maxPointers(1).shouldCancelWhenOutside(false)
    .onStart(({ absoluteX: x, absoluteY: y }) => gestureActions.start({ x, y }))
    .onUpdate(({ absoluteX: x, absoluteY: y, numberOfPointers }) => {
      if (numberOfPointers > 1) gestureActions.cancel();
      else gestureActions.move({ x, y });
    })
    .onEnd(({ absoluteX: x, absoluteY: y }, success) => {
      if (success) gestureActions.finish({ x, y });
    })
    .onFinalize(gestureActions.cancel), [gestureActions, enabled]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled) return;
    const element = row.current as unknown as HTMLElement | null;
    if (!element) return;
    // Keep the browser gesture attached when the pointer crosses from the list onto the canvas.
    const previousTouchAction = element.style.touchAction;
    const previousCursor = element.style.cursor;
    const previousUserSelect = element.style.userSelect;
    element.style.touchAction = 'pan-y';
    element.style.cursor = 'grab';
    element.style.userSelect = 'none';
    let stopTracking: (() => void) | undefined;
    function begin(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || stopTracking || !element) return;
      const { pointerId, clientX, clientY, pointerType } = event;
      let scrolling = false;
      function cleanup() {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', end, true);
        window.removeEventListener('pointercancel', cancelPointer, true);
        window.removeEventListener('blur', cancel);
        if (element) {
          element.removeEventListener('lostpointercapture', lostCapture);
          if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
          element.style.cursor = 'grab';
        }
        stopTracking = undefined;
      }
      function move(next: PointerEvent) {
        if (next.pointerId !== pointerId) return;
        if (scrolling) return;
        const point = { x: next.clientX, y: next.clientY };
        const dx = Math.abs(point.x - clientX), dy = Math.abs(point.y - clientY);
        if (!active.current) {
          // Vertical touch movement scrolls the list. Pull a row sideways
          // before steering it to a spot on the canvas.
          if (pointerType === 'touch' && dy >= 8 && dy > dx) {
            scrolling = true;
            suppressPressUntil.current = Date.now() + 100;
            return;
          }
          const ready = pointerType === 'touch' ? dx >= 8 : Math.hypot(dx, dy) >= 6;
          if (!ready) return;
          if (element) {
            element.setPointerCapture(pointerId);
            element.style.cursor = 'grabbing';
          }
          gestureActions.start(point);
        }
        if (active.current) {
          next.preventDefault();
          gestureActions.move(point);
        }
      }
      function end(next: PointerEvent) {
        if (next.pointerId !== pointerId) return;
        if (scrolling) suppressPressUntil.current = Date.now() + 100;
        cleanup();
        gestureActions.finish({ x: next.clientX, y: next.clientY });
        gestureActions.cancel();
      }
      function cancel() {
        if (scrolling) suppressPressUntil.current = Date.now() + 100;
        cleanup();
        gestureActions.cancel();
      }
      function cancelPointer(next: PointerEvent) {
        if (next.pointerId === pointerId) cancel();
      }
      function lostCapture(next: PointerEvent) {
        // Touch may first capture an icon or label. Only losing the row's own capture cancels the drag.
        if (next.target === element) cancelPointer(next);
      }
      stopTracking = cancel;
      element.addEventListener('lostpointercapture', lostCapture);
      window.addEventListener('pointermove', move, { capture: true, passive: false });
      window.addEventListener('pointerup', end, true);
      window.addEventListener('pointercancel', cancelPointer, true);
      window.addEventListener('blur', cancel);
    }
    element.addEventListener('pointerdown', begin);
    return () => {
      element.removeEventListener('pointerdown', begin);
      stopTracking?.();
      element.style.touchAction = previousTouchAction;
      element.style.cursor = previousCursor;
      element.style.userSelect = previousUserSelect;
    };
  }, [gestureActions, enabled]);

  const hint = needsFloor ? 'Choose an interior floor to add a room.'
    : isLine ? 'Tap to choose turns' + (drag ? ', or drag onto the map to start drawing.' : '.')
    : 'Tap and then choose a location' + (drag ? ', or drag onto the map.' : '.');
  const control = <Pressable ref={row} accessibilityRole="button"
    accessibilityLabel={`${isLine ? 'Draw' : 'Add'} ${preset.label}`} accessibilityHint={hint}
    accessibilityState={{ disabled: unavailable }} disabled={unavailable}
    onPress={() => { if (!active.current && Date.now() >= suppressPressUntil.current) onAdd(preset); }}
    style={({ pressed }) => [styles.row, {
      borderColor: colors.border,
      borderTopWidth: divider ? StyleSheet.hairlineWidth : 0,
      backgroundColor: pressed || dragging ? colors.row : 'transparent',
    }]}>
    <View style={styles.assetIcon}>
      <CampusLayoutAssetIcon preset={preset} size={20} color={unavailable ? colors.muted : colors.link} />
    </View>
    <View style={styles.rowCopy}>
      <Text style={[styles.name, { color: unavailable ? colors.muted : colors.ink }]}>{preset.label}</Text>
      {needsFloor ? <Text style={[styles.hint, { color: colors.muted }]}>Choose an interior floor first</Text> : null}
    </View>
    <PlusIcon color={unavailable ? colors.muted : colors.link} size={18} />
  </Pressable>;
  return Platform.OS === 'web' ? control : <GestureDetector gesture={pan}>{control}</GestureDetector>;
}

const styles = StyleSheet.create({
  picker: { gap: 8, minHeight: 0, flexGrow: 0, flexShrink: 1 },
  filters: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  search: { flex: 1, minWidth: 0 },
  results: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  groupLabel: { fontSize: 13, lineHeight: 18, fontWeight: '600', paddingHorizontal: 12, marginBottom: 4 },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  assetIcon: { width: 21, alignItems: 'center' },
  rowCopy: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontWeight: '600', lineHeight: 20 },
  hint: { fontSize: 13, lineHeight: 18 },
});
