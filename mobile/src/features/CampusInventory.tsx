import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { CampusResourceType, InstitutionCampus, InstitutionSetup } from '../../../packages/contracts/src/institution';
import { equipmentCatalogueRows, equipmentIcon, resourceTypeRows } from '../lib/equipment-details';
import type { useNativePendingAction } from '../lib/native-pending-action';
import { useApi } from '../lib/query';
import { countLabel, resourceQuantityLabel, resourceTagLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { ScreenBack } from '../ui/BackNavigation';
import { ControlButton, Facts, SegmentedControl } from '../ui/DomainControls';
import { Empty, ListGroup, Loading, PageTitle, Row, SearchField, Section, usePageScroll } from '../ui/components';
import { Icon } from '../ui/Icon';
import { useTheme } from '../ui/theme';
import { ResourceTopologyEditor, type ResourceTypeImportResult } from './ResourceCatalog';
import { DomainPages, DomainText } from './DomainScreenSupport';

type Owner = {
  setupRoot: string;
  write: ReturnType<typeof useNativePendingAction<InstitutionSetup>>;
  locked: boolean;
  saved: number;
  resourceTypeImport?: ResourceTypeImportResult;
};
type InventoryProps = Owner & {
  catalogue: InstitutionSetup;
  campus?: InstitutionCampus;
  initialView: 'equipment' | 'types';
  initialHoldingId?:string;
  onReload(): Promise<void>;
  onImportEquipment?(): void;
};
type Editor = { mode: 'type' | 'holding'; id?: string; initialResourceTypeId?: string; openTypeImport?: boolean };
const tracking = (type: CampusResourceType) => type.tracking_mode === 'pooled' ? 'Pooled quantity' : 'Individual tags';

export function ResourceCatalogue(props: Owner) {
  const query = useApi<InstitutionSetup>(props.setupRoot);
  if (query.isPending) return <Loading />;
  if (!query.data || query.error) return <Empty title="Catalogue unavailable" message={query.error?.message} onRetry={() => void query.refetch()} />;
  return <CampusInventory {...props} catalogue={query.data} initialView="equipment"
    onReload={async () => { await query.refetch({ throwOnError: true }); }} />;
}

function EquipmentList({ rows, locked, onEdit, campus }: {
  rows: ReturnType<typeof equipmentCatalogueRows>; locked: boolean; onEdit(id: string): void; campus?: InstitutionCampus;
}) {
  const { colors } = useTheme();
  return <ListGroup inset borderless>{rows.map(({ item, location, shortLocation, campusName, maintenance }, index) => {
    const pooled = item.tracking_mode === 'pooled';
    const trackingLabel = pooled ? resourceQuantityLabel(item.quantity, item.unit_label) : resourceTagLabel(item.asset_tag);
    const needsAttention = item.state === 'unavailable';
    return <Row key={item.id} variant="plain" separator={index > 0} title={item.name}
      icon={equipmentIcon(item.category, item.resource_type_name || item.name, item.icon_code)}
      detail={item.name !== item.resource_type_name ? item.resource_type_name : undefined}
      onPress={locked ? undefined : () => onEdit(item.id)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name="equipmentLocation" size={13} muted />
        <Text numberOfLines={1} accessibilityLabel={location} style={{ flex: 1, color: colors.muted, fontSize: 13, lineHeight: 19 }}>
          {[shortLocation, !campus ? campusName : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        {trackingLabel ? pooled ? <InventoryPill label={trackingLabel} /> : <InventoryMetadata label={trackingLabel} /> : null}
        {item.state !== 'available' ? <InventoryPill label={workspaceStatusLabel(item.state)} warning={needsAttention} /> : null}
      </View>
      {maintenance ? <InventoryMetadata label={maintenance} /> : null}
    </Row>;
  })}</ListGroup>;
}

function InventoryMetadata({ label }: { label: string }) {
  const { colors } = useTheme();
  return <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>{label}</Text>;
}

function InventoryPill({ label, warning = false }: { label: string; warning?: boolean }) {
  const { colors } = useTheme();
  return <Text style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden',
    backgroundColor: warning ? colors.warningSoft : colors.surface, color: warning ? colors.warning : colors.muted,
    fontWeight: '600', fontSize: 12, lineHeight: 18 }}>{label}</Text>;
}

export function CampusInventory({ catalogue, campus, initialView, initialHoldingId, onImportEquipment, ...owner }: InventoryProps) {
  const { locked, resourceTypeImport: receipt, write } = owner;
  const [view, setView] = useState(initialView);
  const [query, setQuery] = useState(''), [page, setPage] = useState(1);
  const [detailId, setDetailId] = useState<string>(), [detailPage, setDetailPage] = useState(1);
  const [editor, setEditor] = useState<Editor|undefined>(()=> initialHoldingId&&catalogue.holdings.some(item=>item.id===initialHoldingId&&(!campus||item.campus_id===campus.id))?{mode:"holding",id:initialHoldingId}:undefined);
  const [batch, setBatch] = useState(false);
  const [existingIds, setExistingIds] = useState<ReadonlySet<string>>();
  const scroll = usePageScroll();
  const { colors } = useTheme();
  useEffect(() => { scroll(); }, [view, page, detailId, detailPage, editor, scroll]);
  useEffect(() => {
    // A verified import selects its own rows, even if the previous list was filtered.
    // Only the current authorized catalogue supplies their contents.
    if (!receipt) return;
    setView('types'); setExistingIds(undefined); setBatch(true); setDetailId(undefined); setQuery(''); setPage(1);
  }, [receipt]);
  const types = view === 'types';
  const detail = catalogue.resource_types.find(t => t.id === detailId);
  const holdings = campus ? catalogue.holdings.filter(item => item.campus_id === campus.id) : catalogue.holdings;
  const canAdd = campus?.status === 'active';
  const hasActive = catalogue.resource_types.some(type => type.is_active);
  function switchList(next: string, search = '') {
    setView(next === 'types' ? 'types' : 'equipment');
    setPage(1); setQuery(search); setBatch(false); setExistingIds(undefined);
  }
  if (editor) return <ResourceTopologyEditor {...owner} {...editor} catalogue={catalogue}
    initialCampusId={campus?.id} backTitle={detail ? 'Resource type' : types ? 'Resource types' : 'Equipment'}
    onTypeCreated={code => {
      // A previous import filter must never hide a type just added manually.
      switchList('types');
      setDetailPage(1); setDetailId(catalogue.resource_types.find(type => type.code === code)?.id);
      setEditor(undefined);
    }}
    onViewExisting={ids => {
      switchList('types'); setExistingIds(ids); setEditor(undefined);
    }}
    onClose={() => setEditor(undefined)} />;

  if (detailId) {
    const rows = equipmentCatalogueRows(catalogue, holdings.filter(item => item.resource_type_id === detailId), '');
    const current = Math.min(detailPage, Math.max(1, Math.ceil(rows.length / 10)));
    return <>
      <ScreenBack priority={5} title="Resource types" onPress={() => setDetailId(undefined)} />
      {!detail ? <Empty title="Resource type unavailable" /> : <>
        <PageTitle title={detail.name} />
        <DomainText>{detail.code} · {detail.is_active ? 'Active' : 'Inactive'} · All campuses</DomainText>
        <Facts items={[{ label: 'Category', value: workspaceStatusLabel(detail.category) }, { label: 'Tracking', value: tracking(detail) }, { label: 'Unit label', value: detail.unit_label }]} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {canAdd && detail.is_active ? <ControlButton title="Add equipment" kind="primary" disabled={locked}
            onPress={() => setEditor({ mode: 'holding', initialResourceTypeId: detail.id })} /> : null}
          <ControlButton title="Edit resource type" disabled={locked} onPress={() => setEditor({ mode: 'type', id: detail.id })} />
        </View>
        <Section title={campus ? 'Equipment at ' + campus.name : 'Equipment across campuses'}>
          {rows.length ? <EquipmentList rows={rows.slice((current - 1) * 10, current * 10)} campus={campus} locked={locked}
            onEdit={id => setEditor({ mode: 'holding', id })} /> : <DomainText>No equipment of this type has been added here.</DomainText>}
          <DomainPages page={current} hasMore={current * 10 < rows.length} onChange={setDetailPage} disabled={locked} />
        </Section>
      </>}
    </>;
  }

  const imported = types && batch && receipt && !write.action && !write.busy ? receipt : undefined;
  const matches = resourceTypeRows(catalogue.resource_types, query, imported?.ids ?? existingIds);
  const equipment = types ? [] : equipmentCatalogueRows(catalogue, holdings, query);
  const count = types ? matches.length : equipment.length;
  const current = Math.min(page, Math.max(1, Math.ceil(count / 10)));
  const offset = (current - 1) * 10;
  const last = Math.min(offset + 10, count);
  const range = offset + 1 === last ? String(last) : (offset + 1) + '–' + last;
  const showImport = types ? catalogue.supports_resource_type_csv : canAdd && hasActive && catalogue.supports_setup_csv && !!onImportEquipment;
  return <>
    <PageTitle title={campus ? 'Inventory' : 'Resource catalogue'} />
    <SegmentedControl label="Inventory lists" value={view} disabled={locked}
      options={[{ value: 'equipment', label: 'Equipment' }, { value: 'types', label: 'Resource types' }]}
      onChange={next => { if (next !== view) switchList(next); }} />
    <DomainText>{types ? 'Shared across all campuses. Select a type to see its equipment.'
      : campus ? 'Physical items at ' + campus.name : 'Equipment across all campuses'}</DomainText>
    {types || !hasActive || canAdd ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {types ? <ControlButton title="Add resource type" kind="primary" disabled={locked} onPress={() => setEditor({ mode: 'type' })} />
        : !hasActive ? <ControlButton title="Set up resource types" kind="primary" disabled={locked} onPress={() => switchList('types')} />
        : canAdd ? <ControlButton title="Add equipment" kind="primary" disabled={locked} onPress={() => setEditor({ mode: 'holding' })} /> : null}
      {showImport ? <ControlButton title="Import CSV" disabled={locked} onPress={() => types
        ? setEditor({ mode: 'type', openTypeImport: true }) : onImportEquipment?.()} /> : null}
    </View> : null}
    {imported || existingIds ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.positive, fontWeight: '600', fontSize: 15 }}>{imported ? countLabel(imported.count, 'type') + ' imported' : 'Existing types from this CSV'}</Text>
      <ControlButton title="Show all types" disabled={locked} onPress={() => switchList('types')} />
    </View> : null}
    {(types ? catalogue.resource_types.length : holdings.length) > 0 ? <SearchField variant="pill"
      label={types ? 'Find resource type' : 'Find catalogue item'} placeholder={types ? 'Name, code or category' : 'Name, tag, serial or location'}
      value={query} onChangeText={text => { setQuery(text); setPage(1); }} disabled={locked} /> : null}
    {count > 0 ? <>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
        {count > 10 ? range + ' of ' : ''}{countLabel(count, types ? 'resource type' : 'equipment record')}
      </Text>
      {types ? <ListGroup inset borderless>{matches.slice(offset, offset + 10).map((type, i) =>
        <Row variant="plain" key={type.id} separator={i > 0} title={type.name} icon={equipmentIcon(type.category, type.name, type.icon_code)}
          onPress={locked ? undefined : () => { setDetailPage(1); setDetailId(type.id); }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <InventoryMetadata label={type.code} />
            <InventoryPill label={tracking(type)} />
            {type.is_active ? null : <InventoryPill label="Inactive" warning />}
          </View>
        </Row>)}</ListGroup>
        : <EquipmentList rows={equipment.slice(offset, offset + 10)} campus={campus} locked={locked} onEdit={id => setEditor({ mode: 'holding', id })} />}
      <DomainPages page={current} hasMore={current * 10 < count} onChange={setPage} disabled={locked} />
    </> : <Empty title={query.trim() ? (types ? 'No matching types' : 'No matching equipment')
      : types ? imported || existingIds ? 'Matching records unavailable' : 'No resource types yet' : 'No equipment here yet'}
      message={query.trim() ? 'Try a shorter search or clear the field.' : types
        ? imported || existingIds ? 'Check the full catalogue before importing again.' : 'Add a type such as Projector, or import your catalogue from a CSV file.'
        : hasActive ? 'Adding a resource type does not create any physical items.' : 'Create or import resource types before adding equipment.'} />}
    {!types && query.trim().length > 0 && matches.length > 0 ? <ControlButton title={'See ' + countLabel(matches.length, 'matching resource type')}
      disabled={locked} onPress={() => switchList('types', query)} /> : null}
  </>;
}
