import { View } from 'react-native';
import type { CampusSpace } from '../../../packages/contracts/src/institution';
import { campusPlaceLabel, campusPlaceTypeLabel } from '../lib/campus-place-label';
import { placeCodeLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { ControlButton, Disclosure } from '../ui/DomainControls';
import { Empty, Row } from '../ui/components';

const containers = new Set(['building', 'hostel', 'wing', 'floor']);

function placeDetails(place: CampusSpace, includeCode = true) {
  return [campusPlaceTypeLabel(place.kind), includeCode ? placeCodeLabel(place.code) : null,
    place.capacity == null ? null : `Capacity ${place.capacity}`,
    place.is_accessible ? 'Accessible' : null, place.is_bookable ? 'Bookable' : null,
  ].filter(Boolean).join(' · ');
}

export function CampusPlaceHierarchy({ places, search, locked, expanded, onExpand, onEdit, onAddChild }: {
  places: CampusSpace[]; search: string; locked: boolean; expanded: ReadonlySet<string>;
  onExpand: (id: string, open: boolean) => void; onEdit: (id: string) => void; onAddChild: (id: string) => void;
}) {
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const canAddChild = (place: CampusSpace) => place.status === 'active' && containers.has(place.kind);
  const row = (place: CampusSpace, title: string, includeCode = true) => <Row title={title} detail={placeDetails(place, includeCode)}
    status={workspaceStatusLabel(place.status)} onPress={locked ? undefined : () => onEdit(place.id)} />;
  if (terms.length) {
    const results = places.flatMap(place => {
      const title = campusPlaceLabel(place, places);
      const text = `${title} ${campusPlaceTypeLabel(place.kind)} ${place.code}`.toLocaleLowerCase();
      return terms.every(term => text.includes(term)) ? [{ place, title }] : [];
    });
    return results.length ? <>{results.map(({ place, title }) => <View key={place.id}>
      {row(place, title, false)}
      {canAddChild(place) ? <ControlButton title={`Add child to ${title}`} disabled={locked} onPress={() => onAddChild(place.id)} /> : null}
    </View>)}</> : <Empty title="No places match this search" />;
  }
  const ids = new Set(places.map(place => place.id)), children = new Map<string | null, CampusSpace[]>();
  for (const place of places) {
    const parent = place.parent_space_id && ids.has(place.parent_space_id) ? place.parent_space_id : null;
    children.set(parent, [...(children.get(parent) ?? []), place]);
  }
  const render = (place: CampusSpace, ancestry: Set<string>) => {
    if (ancestry.has(place.id)) return null;
    const descendants = children.get(place.id) ?? [];
    if (!descendants.length && !containers.has(place.kind)) return <View key={place.id}>{row(place, place.name)}</View>;
    const open = expanded.has(place.id);
    return <Disclosure key={place.id} title={place.name} expanded={open} onExpandedChange={value => onExpand(place.id, value)}>
      {open ? <>
        {row(place, 'Edit place')}
        {canAddChild(place) ? <ControlButton title="Add child place" disabled={locked} onPress={() => onAddChild(place.id)} /> : null}
        {descendants.length ? <View style={{ gap: 8, paddingStart: ancestry.size < 2 ? 12 : 0 }}>
          {descendants.map(child => render(child, new Set([...ancestry, place.id])))}
        </View> : null}
      </> : null}
    </Disclosure>;
  };
  const roots = children.get(null) ?? [];
  return roots.length ? <>{roots.map(place => render(place, new Set()))}</> : <Empty title="No buildings or spaces yet" />;
}
