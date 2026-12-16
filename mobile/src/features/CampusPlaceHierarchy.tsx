import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { CampusSpace } from '../../../packages/contracts/src/institution';
import { campusPlaceAncestors, campusPlaceTypeLabel } from '../lib/campus-place-label';
import { placeCodeLabel } from '../lib/workspace-labels';
import { Empty, ListGroup } from '../ui/components';
import { Icon } from '../ui/Icon';
import type { ProductIconName } from '../ui/icon-semantics';
import { useDisclosureMotion } from '../ui/Motion';
import { useTheme } from '../ui/theme';

const containers = new Set(['building', 'hostel', 'wing', 'floor']);
const placeIcons: Partial<Record<CampusSpace['kind'], ProductIconName>> = {
  building: 'building', hostel: 'accommodation', residential_room: 'accommodation',
  floor: 'areas', wing: 'organization', classroom: 'teaching', library: 'learning',
  laboratory: 'simulation', office: 'work', staff_room: 'staff', dining_hall: 'dining',
  workshop: 'facilities', gate: 'gate', clinic: 'care', server_room: 'connections',
  auditorium: 'events', seminar_hall: 'teaching', virtual: 'connections',
};

function placeDetails(place: CampusSpace, inside: number) {
  return [campusPlaceTypeLabel(place.kind), placeCodeLabel(place.code),
    inside ? `${inside} inside` : null,
    place.capacity == null ? null : `Capacity ${place.capacity}`,
    place.is_accessible ? 'Accessible' : null, place.is_bookable ? 'Bookable' : null,
  ].filter(Boolean).join(' · ');
}

export function CampusPlaceHierarchy({ places, search, locked, expanded, onExpand, onEdit, onAddChild }: {
  places: CampusSpace[]; search: string; locked: boolean; expanded: ReadonlySet<string>;
  onExpand: (id: string, open: boolean) => void; onEdit: (id: string) => void; onAddChild: (id: string) => void;
}) {
  const { colors } = useTheme();
  const animate = useDisclosureMotion();
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const byId = new Map(places.map(place => [place.id, place]));
  const children = new Map<string | null, CampusSpace[]>();
  for (const place of places) {
    const candidate = place.parent_space_id ? byId.get(place.parent_space_id) : undefined;
    const parent = candidate?.campus_id === place.campus_id ? candidate.id : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(place);
    children.set(parent, siblings);
  }
  const results = terms.length ? places.flatMap(place => {
    const path = campusPlaceAncestors(place, places).map(item => item.name).join(' › ');
    const text = [path, place.name, place.code, campusPlaceTypeLabel(place.kind)].join(' ').toLocaleLowerCase();
    return terms.every(term => text.includes(term)) ? [{ place, path }] : [];
  }) : (children.get(null) ?? []).map(place => ({ place, path: '' }));

  function row(place: CampusSpace, path: string, ancestors: ReadonlySet<string>, first: boolean): ReactNode {
    if (ancestors.has(place.id)) return null;
    const inside = children.get(place.id) ?? [];
    const canAdd = place.status === 'active' && containers.has(place.kind);
    const branch = !terms.length && (inside.length > 0 || canAdd);
    const open = branch && expanded.has(place.id);
    const disabled = !branch && locked;
    const detail = placeDetails(place, inside.length);
    const identity = [path, place.name, placeCodeLabel(place.code)].filter(Boolean).join(', ');
    const action = (title: string, onPress: () => void) => (
      <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${identity}`}
        disabled={locked} accessibilityState={{ disabled: locked }} onPress={onPress}
        style={({ pressed }) => [styles.action, { opacity: locked ? .45 : pressed ? .65 : 1 }]}>
        <Text style={[styles.actionText, { color: colors.link }]}>{title}</Text>
      </Pressable>
    );
    return <View key={place.id}>
      <View style={{ marginStart: Math.min(ancestors.size, 2) * 16, borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <Pressable accessibilityRole="button"
          accessibilityLabel={[place.name, path, detail, place.status === 'inactive' ? 'Inactive' : ''].filter(Boolean).join(', ')}
          accessibilityHint={branch ? (open ? 'Collapse this place' : 'Show places and actions') : 'Edit place'}
          accessibilityState={{ disabled, ...(branch ? { expanded: open } : {}) }}
          aria-expanded={branch ? open : undefined} disabled={disabled}
          onPress={() => { if (branch) { animate(); onExpand(place.id, !open); } else onEdit(place.id); }}
          style={({ pressed }) => [styles.row, { opacity: pressed ? .65 : 1 }]}>
          <Icon name={placeIcons[place.kind] ?? 'campus'} area="campus" size={24} />
          <View style={styles.copy}>
            <Text style={[styles.name, { color: colors.ink }]}>{place.name}</Text>
            {path ? <Text style={[styles.detail, { color: colors.muted }]}>{path}</Text> : null}
            <Text style={[styles.detail, { color: colors.muted }]}>{detail}</Text>
            {place.status === 'inactive' ? <Text style={[styles.detail, { color: colors.warning }]}>Inactive</Text> : null}
          </View>
          {!disabled ? <View style={branch ? { transform: [{ rotate: open ? '-90deg' : '90deg' }] } : undefined}>
            <Icon name="chevron" size={16} muted />
          </View> : null}
        </Pressable>
        {open || (terms.length > 0 && canAdd) ? <View style={styles.actions}>
          {open ? action('Edit place', () => onEdit(place.id)) : null}
          {canAdd ? action('Add child place', () => onAddChild(place.id)) : null}
        </View> : null}
      </View>
      {open ? inside.map(child => row(child, '', new Set([...ancestors, place.id]), false)) : null}
    </View>;
  }

  if (!results.length) return terms.length
    ? <Empty title="No places match this search" message="Try a room name, building or code." />
    : <Empty title="No places yet" message="Start with a building or add a room directly to this campus." />;
  return <ListGroup inset borderless>{results.map(({ place, path }, index) => row(place, path, new Set(), index === 0))}</ListGroup>;
}

const styles = StyleSheet.create({
  row: { minHeight: 64, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  copy: { flex: 1, minWidth: 0, gap: 4 },
  name: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  detail: { fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, marginStart: 36, paddingBottom: 4 },
  action: { minHeight: 44, maxWidth: '100%', justifyContent: 'center' },
  actionText: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
});
