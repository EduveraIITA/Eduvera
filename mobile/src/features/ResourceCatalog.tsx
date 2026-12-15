import { campusPlaceLabel } from '../lib/campus-place-label';
import { resourceTagLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { campusResourceCategories, type CampusEquipmentDetails, type CampusResourceHolding, type CampusResourceType, type InstitutionSetup } from '../../../packages/contracts/src/institution';
import type { ResourceOptions } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import { useApi } from '../lib/query';
import type { useNativePendingAction } from '../lib/native-pending-action';
import type { useRecordedCommand } from '../lib/recorded-command';
import { resourceItemBody, resourceTypeBody } from '../lib/resources-policy';
import { topologyHoldingCreateBody } from '../lib/campus-topology';
import { useOperationContext } from '../lib/use-operation-context';
import { apiFetch } from '../lib/api';
import { resourceLocationBody } from '../lib/resource-operations';
import { setupCsvPath } from '../lib/setup-csv';
import { CampusSetupCsv } from './CampusSetupCsv';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Disclosure, LabeledSwitch } from '../ui/DomainControls';
import { equipmentCatalogueRows, equipmentDateFields, equipmentDetailsBody, equipmentTextFields } from '../lib/equipment-details';
import { TemporalField } from '../ui/TemporalField';
import { Icon } from '../ui/Icon';
import { Button, Empty, Field, Loading, Notice, Row, SearchField, Section, usePageScroll } from '../ui/components';
import { useTheme } from '../ui/theme';

const equipmentPresets = [
  { code: 'PROJECTOR', name: 'Projector', category: 'display' },
  { code: 'WHITEBOARD', name: 'Whiteboard', category: 'furniture' },
  { code: 'COMPUTER', name: 'Computer', category: 'computer' },
  { code: 'FIRE_EXTINGUISHER', name: 'Fire extinguisher', category: 'safety' },
  { code: 'FIRST_AID_KIT', name: 'First aid kit', category: 'safety' },
] as const;

type LegacyWrite = ReturnType<typeof useNativePendingAction<InstitutionSetup>>;
type ItemWrite = ReturnType<typeof useRecordedCommand>;
export type ResourceTypeImportResult = { commandId: string; count: number };
function Copy({ children }: { children: React.ReactNode }) { const { colors } = useTheme(); return <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 21 }}>{children}</Text>; }

export function ResourceItemEditor({ root, setupRoot, write, legacy, saved, onCancel }: { root: string; setupRoot: string; write: ItemWrite; legacy: LegacyWrite; saved: number; onCancel(): void }) {
  const options = useApi<ResourceOptions>(`${root}/options`), catalogue = useApi<InstitutionSetup>(setupRoot);
  const [name, setName] = useState(''), [quantity, setQuantity] = useState('1'), [tag, setTag] = useState(''), [campus, setCampus] = useState(''), [type, setType] = useState(''), [confirmed, setConfirmed] = useState(false), [error, setError] = useState(''), [createCampus, setCreateCampus] = useState(false);
  const locked = write.locked || legacy.locked;
  useScreenExitGuard({ blocked: write.busy || legacy.busy, dirty: !createCampus && (!!name.trim() || !!tag.trim() || !!campus || !!type || quantity !== '1'), onLeave: () => { setName(''); setTag(''); setCampus(''); setType(''); setQuantity('1'); setConfirmed(false); } });
  if (options.isPending) return <Loading />;
  if (!options.data?.can_manage) return <Empty title="Adding items is unavailable" message={options.error?.message ?? 'Current Resources management access is required.'} />;
  const campuses = options.data.campuses, types = catalogue.data?.resource_types.filter(value => value.is_active && value.tracking_mode === 'individual') ?? [];
  function submit() { try { setError(''); const body = resourceItemBody(name, quantity, tag, campus, type); if (!confirmed || !campuses.some(value => value.id === body.campus_id) || body.resource_type_id && !types.some(value => value.id === body.resource_type_id)) throw new Error('Review the exact campus, type and independent copies before saving.'); void write.run({ kind: 'item', path: `${root}/items`, body }); } catch (cause) { setError(cause instanceof Error ? cause.message : 'The item could not be reviewed.'); } }
  return <Section title="Add an item">
    <Notice message="Each copy receives its own identity and asset tag. Adding copies does not issue them to anyone." />
    <Field label="Item name" value={name} onChangeText={setName} maxLength={160} editable={!locked} />
    <Field label="Quantity · separate copies" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" editable={!locked} />
    <Field label={Number(quantity) > 1 ? 'Tag prefix · optional' : 'Asset tag · optional'} value={tag} onChangeText={setTag} maxLength={Number(quantity) > 1 ? 76 : 80} editable={!locked} placeholder="Generated automatically" />
    <Section title="Campus">{campuses.map(value => <Button key={value.id} title={value.name} kind={campus === value.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => setCampus(value.id)} />)}{!campuses.length ? catalogue.data ? catalogue.data.campuses.length ? <Notice message="No active campus location is available. An administrator must reactivate or add a campus through its owning setup before adding an item." /> : createCampus ? <ResourceTopologyEditor mode="campus" setupRoot={setupRoot} catalogue={catalogue.data} write={legacy} locked={locked} saved={saved} onClose={() => setCreateCampus(false)} /> : <><Notice message="Add the smallest named campus location needed for this catalogue. Buildings and rooms are optional." /><Button title="Add first campus" kind="secondary" disabled={locked} onPress={() => setCreateCampus(true)} /></> : <Notice message="An administrator must add the first campus before a copy can be created." /> : null}</Section>
    <Section title="Resource type"><Button title="Standard individually tracked items" kind={!type ? 'primary' : 'secondary'} disabled={locked} onPress={() => setType('')} />{types.map(value => <Button key={value.id} title={value.name} kind={type === value.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => setType(value.id)} />)}<Copy>Only active types that track individual copies can be used for lending.</Copy></Section>
    <LabeledSwitch label={`I reviewed ${Number(quantity) > 1 ? `${quantity} separate copies` : 'this copy'} and the selected campus.`} value={confirmed} onChange={setConfirmed} disabled={locked} />
    {error ? <Notice tone="danger" message={error} /> : null}<Button title={Number(quantity) > 1 ? `Add ${quantity} copies` : 'Add item'} busy={write.busy} disabled={locked || !confirmed || !campus} onPress={submit} /><Button title="Cancel adding item" kind="secondary" disabled={locked} onPress={onCancel} />
  </Section>;
}

export function ResourceCatalogue({ setupRoot, write, locked, saved, resourceTypeImport }: { setupRoot: string; write: LegacyWrite; locked: boolean; saved: number; resourceTypeImport?: ResourceTypeImportResult }) {
  const query = useApi<InstitutionSetup>(setupRoot);
  const [editor, setEditor] = useState<{ mode: 'type' | 'holding'; id?: string } | null>(null), [search, setSearch] = useState(''), [page, setPage] = useState(1);
  if (query.isPending) return <Loading />;
  if (!query.data) return <Empty title="Catalogue setup is unavailable" message={query.error?.message ?? 'The owning campus setup service did not grant access.'} onRetry={() => { void query.refetch(); }} />;
  const data = query.data;
  const filtered = equipmentCatalogueRows(data, data.holdings, search);
  const pages = Math.max(1, Math.ceil(filtered.length / 10));
  const currentPage = Math.min(page, pages);
  if (editor) return <ResourceTopologyEditor key={`${editor.mode}:${editor.id ?? 'new'}`} mode={editor.mode} id={editor.id} setupRoot={setupRoot} catalogue={data} write={write} locked={locked} saved={saved} resourceTypeImport={resourceTypeImport} onClose={() => setEditor(null)} />;
  return <>
    {resourceTypeImport && !write.busy && !write.action ? <Notice tone="success" message={`${resourceTypeImport.count} resource ${resourceTypeImport.count === 1 ? 'type' : 'types'} imported.`} /> : null}
    <Notice message="Types and item status belong to the campus catalogue. Changing them does not establish a return or clear a damage record." />
    <Section title="Existing items">
      <SearchField variant="pill" label="Find catalogue item" placeholder="Name, tag, serial number or location" value={search} onChangeText={value => { setSearch(value); setPage(1); }} />
      {filtered.slice((currentPage - 1) * 10, currentPage * 10).map(({ item, detail }) => (
        <Row key={item.id} title={item.name} detail={detail} status={workspaceStatusLabel(item.state)} onPress={locked ? undefined : () => setEditor({ mode: 'holding', id: item.id })} />
      ))}
      {!filtered.length ? <Empty title="No matching catalogue items" /> : null}
      {pages > 1 ? <><Button title="Previous items" kind="secondary" disabled={currentPage <= 1} onPress={() => setPage(currentPage - 1)} /><Copy>Page {currentPage} of {pages}</Copy><Button title="Next items" kind="secondary" disabled={currentPage >= pages} onPress={() => setPage(currentPage + 1)} /></> : null}
    </Section>
    <Disclosure title={`Resource types · ${data.resource_types.length}`}><Button title="Add resource type" disabled={locked} onPress={() => setEditor({ mode: 'type' })} />{data.resource_types.map(type => <Row key={type.id} title={type.name} detail={`${type.code} · ${type.tracking_mode === 'pooled' ? 'Pooled quantity' : 'Individual tags'} · ${type.unit_label}`} status={type.is_active ? 'Active' : 'Inactive'} onPress={locked ? undefined : () => setEditor({ mode: 'type', id: type.id })} />)}</Disclosure>
  </>;
}

export function ResourceTopologyEditor({ mode, id, setupRoot, catalogue, write, locked: ownerLocked, saved, onClose, initialCampusId, onReload, resourceTypeImport }: { mode: 'type' | 'holding' | 'campus'; id?: string; setupRoot: string; catalogue: InstitutionSetup; write: LegacyWrite; locked: boolean; saved: number; onClose(): void; initialCampusId?: string; onReload?:()=>Promise<void>; resourceTypeImport?: ResourceTypeImportResult }) {
  const [preparing,setPreparing]=useState(false),pending=useRef(false),capture=useOperationContext(`${setupRoot}:${mode}:${id??'new'}`),locked=ownerLocked||preparing;
  const [importing, setImporting] = useState<{ previousCommandId?: string } | null>(null);
  const scrollToTop = usePageScroll();
  useEffect(() => { if (mode === 'type' && !id) scrollToTop(); }, [mode, id, importing, scrollToTop]);
  const row = mode === 'type' ? catalogue.resource_types.find(value => value.id === id) : mode === 'holding' ? catalogue.holdings.find(value => value.id === id) : undefined;
  const [reviewed, setReviewed] = useState<CampusResourceType | CampusResourceHolding | undefined>(row);
  const [name, setName] = useState(row?.name ?? ''), [code, setCode] = useState(mode === 'type' ? (row as CampusResourceType | undefined)?.code ?? '' : ''), [category, setCategory] = useState((row as CampusResourceType | undefined)?.category ?? 'other'), [tracking, setTracking] = useState((row as CampusResourceType | undefined)?.tracking_mode ?? 'individual'), [unit, setUnit] = useState((row as CampusResourceType | undefined)?.unit_label ?? 'items'), [active, setActive] = useState((row as CampusResourceType | undefined)?.is_active ?? true);
  const [tag, setTag] = useState((row as CampusResourceHolding | undefined)?.asset_tag ?? ''), [quantity, setQuantity] = useState(String((row as CampusResourceHolding | undefined)?.quantity ?? 1)), [state, setState] = useState((row as CampusResourceHolding | undefined)?.state ?? 'available'), [notes, setNotes] = useState((row as CampusResourceHolding | undefined)?.notes ?? ''), [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const [campus, setCampus] = useState((row as CampusResourceHolding | undefined)?.campus_id ?? initialCampusId ?? ''), [space, setSpace] = useState((row as CampusResourceHolding | undefined)?.space_id ?? ''), [typeId, setTypeId] = useState((row as CampusResourceHolding | undefined)?.resource_type_id ?? '');
  const selectedType = catalogue.resource_types.find(value => value.id === typeId), original = row as CampusResourceHolding | undefined;
  const availablePresets = equipmentPresets.flatMap(preset => {
    const existing = catalogue.resource_types.find(type => type.code === preset.code || type.name.trim().toLowerCase() === preset.name.toLowerCase());
    if (mode === 'type') return existing ? [] : [{ value: preset.code, label: preset.name }];
    return existing?.is_active ? [{ value: existing.id, label: existing.name }] : [];
  });
  function applyPreset(value: string) {
    if (!value) return;
    const preset = equipmentPresets.find(item => item.code === value);
    if (mode === 'type' && preset) {
      setName(preset.name); setCode(preset.code); setCategory(preset.category); setTracking('individual'); setUnit('items');
    }
    if (mode === 'holding') {
      const type = catalogue.resource_types.find(item => item.id === value && item.is_active);
      if (!type) return;
      setTypeId(type.id);
      if (!name.trim()) setName(type.name);
      if (type.tracking_mode === 'individual') setQuantity('1');
    }
    setConfirmed(false);
  }
  const initialType = row as CampusResourceType | undefined;
  const [initialDetails] = useState<CampusEquipmentDetails>(() => mode === 'holding' ? original ?? {} : {});
  const [details, setDetails] = useState(initialDetails);
  const detailsDirty = [...equipmentTextFields, ...equipmentDateFields].some(([key]) => (details[key] || null) !== (initialDetails[key] || null));
  function changeDetail(field: keyof CampusEquipmentDetails, value: string) {
    setDetails(current => ({ ...current, [field]: value || null }));
    setConfirmed(false);
  }
  const needsAssetTag=mode==='holding'&&selectedType?.tracking_mode==='individual'&&!tag.trim();
  const automaticTag = tag === original?.asset_tag && resourceTagLabel(tag) !== tag;
  const dirty = name !== (row?.name ?? '') || code !== (mode === 'type' ? initialType?.code ?? '' : '') || tag !== (original?.asset_tag ?? '') || notes !== (original?.notes ?? '') || quantity !== String(original?.quantity ?? 1) || state !== (original?.state ?? 'available') || campus !== (original?.campus_id ?? initialCampusId ?? '') || space !== (original?.space_id ?? '') || typeId !== (original?.resource_type_id ?? '') || category !== (initialType?.category ?? 'other') || tracking !== (initialType?.tracking_mode ?? 'individual') || unit !== (initialType?.unit_label ?? 'items') || active !== (initialType?.is_active ?? true) || detailsDirty || confirmed;
  useScreenExitGuard({ blocked: write.busy||preparing, dirty:dirty&&!write.action, onLeave: onClose });
  const close = () => { if (!dirty) onClose(); else Alert.alert('Discard catalogue changes?', 'Your unsaved entries will be discarded. A retained exact action remains available for recovery.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: onClose }]); };
  const lastSaved = useRef(saved); useEffect(() => { if (lastSaved.current !== saved) { lastSaved.current = saved; onClose(); } }, [saved]);
  const changed = Boolean(id && row?.revision !== reviewed?.revision);
  function review() { setReviewed(row); setConfirmed(false); setError(''); }
  async function submit() {
    if(locked||pending.current)return;pending.current=true;setPreparing(true);
    try {
      setError('');const assertCurrent=capture(),fresh=await apiFetch<InstitutionSetup>(setupRoot);assertCurrent();if(fresh.school.id!==catalogue.school.id)throw new Error('The current campus catalogue changed.');if(id){const latest=(mode==='type'?fresh.resource_types:fresh.holdings).find(r=>r.id===id);if(latest?.revision!==reviewed?.revision){await onReload?.();assertCurrent();throw new Error('This exact source changed. Review its current version with these entries.');}} if (!confirmed || changed || id && !row) throw new Error('Review the current catalogue record before saving.');
      let body: Record<string, unknown>, endpoint: string;
      if (mode === 'type') { body = resourceTypeBody({ code, name, category, tracking_mode: tracking, unit_label: unit, is_active: active }, reviewed as CampusResourceType | undefined); endpoint = `${setupRoot}resource-types/${id ? `${encodeURIComponent(id)}/` : ''}`; }
      else if (mode === 'holding') {
        body = reviewed
          ? resourceLocationBody(reviewed as CampusResourceHolding, { name, asset_tag: tag, quantity, state, notes, campusId: campus, spaceId: space, typeId }, fresh)
          : topologyHoldingCreateBody(fresh, { name, tag, quantity, state, notes, campus, space, type: typeId });
        if (detailsDirty && !fresh.supports_equipment_details) throw new Error('Equipment details are unavailable on this server. Your entries are still here.');
        if (fresh.supports_equipment_details) {
          const tracking = fresh.resource_types.find(value => value.id === typeId)!.tracking_mode;
          Object.assign(body, equipmentDetailsBody(initialDetails, details, tracking));
        }
        endpoint = `${setupRoot}assets/${reviewed ? `${encodeURIComponent(reviewed.id)}/` : ''}`;
      }
      else { if (catalogue.campuses.length || name.trim().length < 2 || name.trim().length > 160 || !/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(code.trim().toUpperCase())) throw new Error('Review the first campus name and code.'); body = { name: name.trim(), code: code.trim().toUpperCase(), campus_type: 'main', status: 'active', is_primary: true, timezone: catalogue.school.timezone }; endpoint = `${setupRoot}campuses/`; }
      assertCurrent();await write.run({ endpoint, method: id ? 'PATCH' : 'POST', body, serverKey: null, replayPolicy: 'inspect_only', source: { kind: mode === 'type' ? id ? 'resource_type' : 'resource_type_creation' : mode === 'holding' ? id?'resource_item':'topology_holding_creation' : 'campus_creation', sourceId: reviewed?.id ?? catalogue.school.id, revision: reviewed?.revision ?? 0 } });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The catalogue change could not be reviewed.'); }finally{pending.current=false;setPreparing(false);}
  }
  if (id && !row) return <Empty title="This exact catalogue record is unavailable" message="Refresh the catalogue before editing another record." />;
  if (importing) {
    const completed = !write.busy && !write.action && resourceTypeImport && resourceTypeImport.commandId !== importing.previousCommandId;
    return <CampusSetupCsv kind="resource_types" data={catalogue} capture={capture}
      locked={locked || !catalogue.supports_resource_type_csv} busy={write.busy} retained={!!write.action}
      count={completed ? resourceTypeImport.count : undefined} onClose={() => setImporting(null)} onSave={value => {
        if (value.kind !== 'resource_types' || locked || !catalogue.supports_resource_type_csv) return;
        void write.run({ endpoint: setupCsvPath(catalogue.school.id), body: value, serverKey: 'command_id',
          source: { kind: 'setup_csv_import', sourceId: catalogue.school.id, revision: 0 } });
      }} />;
  }
  return <Section title={mode === 'campus' ? 'Add first campus' : mode === 'type' ? id ? 'Edit resource type' : 'Add resource type' : id?'Edit equipment item':'Add equipment item'}>
    <ScreenBack title={mode === 'campus' ? 'Back to item' : 'Back to catalogue'} priority={mode === 'campus' ? 20 : 10} onPress={onClose} />
    {changed ? <><Notice tone="warning" message="This record changed. Your entries were kept. Review the current record before saving them." /><Row title={row?.name ?? 'Unavailable'} detail={`Current revision ${row?.revision ?? 'unavailable'}`} /><Button title="Review current record with these entries" kind="secondary" disabled={locked} onPress={review} /></> : null}
    {mode === 'type' && !id && catalogue.supports_resource_type_csv ? <View style={{ flexDirection: 'row' }}>
      <ControlButton title="Upload CSV" disabled={locked} onPress={() => setImporting({ previousCommandId: resourceTypeImport?.commandId })} />
    </View> : null}
    {!id && mode !== 'campus' && availablePresets.length ? <ChoiceMenu label="Equipment presets" showLabel
      value={mode === 'type' ? code : typeId} options={[{ value: '', label: 'Choose a preset' }, ...availablePresets]} disabled={locked} onChange={applyPreset} /> : null}
    <Field label="Name" value={name} onChangeText={setName} maxLength={mode === 'type' ? 120 : 160} editable={!locked} />
    {mode !== 'holding' ? <Field label="Code" value={code} onChangeText={setCode} autoCapitalize="characters" maxLength={mode === 'campus' ? 32 : 40} editable={!locked} /> : null}
    {mode === 'type' ? <><ChoiceMenu label="Category" value={category} options={campusResourceCategories.map(value => ({ value, label: value.replaceAll('_', ' ') }))} disabled={locked} onChange={value => setCategory(value as typeof category)} /><ChoiceMenu label="Tracking" value={tracking} options={[{ value: 'individual', label: 'Individual copies' }, { value: 'pooled', label: 'Pooled quantity' }]} disabled={locked} onChange={value => setTracking(value as typeof tracking)} /><Copy>Pooled holdings remain visible but cannot be issued as exact copies.</Copy><Field label="Unit label" value={unit} onChangeText={setUnit} maxLength={32} editable={!locked} /><LabeledSwitch label="Resource type is active" value={active} onChange={setActive} disabled={locked} /></> : mode === 'holding' ? <><ChoiceMenu label="Campus" value={campus} options={catalogue.campuses.filter(value => value.status === 'active' || value.id === original?.campus_id).map(value => ({ value: value.id, label: value.name }))} disabled={locked} onChange={value => { setCampus(value); setSpace(''); setConfirmed(false); }} /><ChoiceMenu label="Resource type" value={typeId} options={catalogue.resource_types.filter(value => value.is_active || value.id === original?.resource_type_id).map(value => ({ value: value.id, label: `${value.name} · ${value.tracking_mode === 'individual' ? 'Individual' : 'Quantity'}` }))} disabled={locked} onChange={value => { setTypeId(value); if (catalogue.resource_types.find(type => type.id === value)?.tracking_mode === 'individual') setQuantity('1'); setConfirmed(false); }} /><ChoiceMenu label="Located in" value={space} options={[{ value: '', label: 'Campus inventory' }, ...catalogue.spaces.filter(value => value.campus_id === campus && (value.status === 'active' || value.id === original?.space_id)).map(value => ({ value: value.id, label: campusPlaceLabel(value, catalogue.spaces, catalogue.campuses) }))]} disabled={locked} onChange={value => { setSpace(value); setConfirmed(false); }} /><Copy>Saving checks the current item and any active loan.</Copy><Field label={selectedType?.tracking_mode==='individual' ? 'Asset tag · required' : 'Asset tag'} value={automaticTag ? '' : tag} placeholder={automaticTag ? resourceTagLabel(tag) : undefined} onChangeText={setTag} maxLength={80} editable={!locked} />{needsAssetTag?<Copy>Enter a unique tag for this individual copy.</Copy>:null}<Field label="Quantity" value={selectedType?.tracking_mode === 'individual' ? '1' : quantity} onChangeText={setQuantity} keyboardType="number-pad" editable={!locked && selectedType?.tracking_mode !== 'individual'} /><ChoiceMenu label="State" value={state} options={['available', 'unavailable', 'retired'].map(value => ({ value, label: value.replace(/^./, value => value.toUpperCase()) }))} disabled={locked} onChange={value => setState(value as typeof state)} /><Field label="Notes" value={notes} onChangeText={setNotes} maxLength={500} multiline editable={!locked} /></> : <Copy>Creates only a named campus location in {catalogue.school.timezone}; no buildings or rooms are required.</Copy>}
    {mode === 'holding' && (catalogue.supports_equipment_details || detailsDirty) ? <>
      <Disclosure title="Equipment details">
        {equipmentTextFields.filter(([key]) => key !== 'serial_number' || selectedType?.tracking_mode === 'individual' || !!details.serial_number)
          .map(([key, label]) => <Field key={key} label={label} value={details[key] ?? ''} maxLength={120} editable={!locked}
            onChangeText={value => changeDetail(key, value)} />)}
      </Disclosure>
      <Disclosure title="Inspection, expiry and coverage">
        {equipmentDateFields.map(([key, label]) => <View key={key} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TemporalField label={label} mode="date" value={details[key] ?? ''} disabled={locked} onChange={value => changeDetail(key, value)} />
          </View>
          {details[key] ? <Pressable accessibilityRole="button" accessibilityLabel={'Clear ' + label.toLowerCase()}
            disabled={locked} onPress={() => changeDetail(key, '')}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: locked || pressed ? 0.5 : 1 })}>
            <Icon name="close" size={18} muted />
          </Pressable> : null}
        </View>)}
      </Disclosure>
    </> : null}
    <LabeledSwitch label="I reviewed this catalogue change." value={confirmed} onChange={setConfirmed} disabled={locked} />
    {error ? <Notice tone="danger" message={error} /> : null}<Button title="Save catalogue record" busy={write.busy} disabled={locked || changed || !confirmed || needsAssetTag} onPress={submit} /><Button title="Cancel catalogue edit" kind="secondary" disabled={locked} onPress={close} />
  </Section>;
}
