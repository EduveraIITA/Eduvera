import { isResourceIconCode, resourceIconCodes, type ResourceIconCode } from '../../../packages/contracts/src/resource-icons';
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
import { ChoiceMenu, ControlButton, Disclosure, LabeledSwitch, SegmentedControl } from '../ui/DomainControls';
import { equipmentDateFields, equipmentDetailsBody, equipmentIcon, equipmentTextFields, resourceIconLabels } from '../lib/equipment-details';
import { TemporalField } from '../ui/TemporalField';
import { Icon } from '../ui/Icon';
import { Button, Empty, Field, Loading, Notice, Row, Section, usePageScroll } from '../ui/components';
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
export type ResourceTypeImportResult = { commandId: string; count: number; ids: ReadonlySet<string> };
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
    <Field label="Item name" placeholder="e.g. Digital projector" value={name} onChangeText={setName} maxLength={160} editable={!locked} />
    <Field label="Quantity · separate copies" placeholder="e.g. 1" value={quantity} onChangeText={setQuantity} keyboardType="number-pad" editable={!locked} />
    <Field label={Number(quantity) > 1 ? 'Tag prefix · optional' : 'Asset tag · optional'} value={tag} onChangeText={setTag} maxLength={Number(quantity) > 1 ? 76 : 80} editable={!locked} placeholder="Generated automatically" />
    <Section title="Campus">{campuses.map(value => <Button key={value.id} title={value.name} kind={campus === value.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => setCampus(value.id)} />)}{!campuses.length ? catalogue.data ? catalogue.data.campuses.length ? <Notice message="No active campus location is available. An administrator must reactivate or add a campus through its owning setup before adding an item." /> : createCampus ? <ResourceTopologyEditor mode="campus" setupRoot={setupRoot} catalogue={catalogue.data} write={legacy} locked={locked} saved={saved} onClose={() => setCreateCampus(false)} /> : <><Notice message="Add the smallest named campus location needed for this catalogue. Buildings and rooms are optional." /><Button title="Add first campus" kind="secondary" disabled={locked} onPress={() => setCreateCampus(true)} /></> : <Notice message="An administrator must add the first campus before a copy can be created." /> : null}</Section>
    <Section title="Resource type"><Button title="Standard individually tracked items" kind={!type ? 'primary' : 'secondary'} disabled={locked} onPress={() => setType('')} />{types.map(value => <Button key={value.id} title={value.name} kind={type === value.id ? 'primary' : 'secondary'} disabled={locked} onPress={() => setType(value.id)} />)}<Copy>Only active types that track individual copies can be used for lending.</Copy></Section>
    <LabeledSwitch label={`I reviewed ${Number(quantity) > 1 ? `${quantity} separate copies` : 'this copy'} and the selected campus.`} value={confirmed} onChange={setConfirmed} disabled={locked} />
    {error ? <Notice tone="danger" message={error} /> : null}<Button title={Number(quantity) > 1 ? `Add ${quantity} copies` : 'Add item'} busy={write.busy} disabled={locked || !confirmed || !campus} onPress={submit} /><Button title="Cancel adding item" kind="secondary" disabled={locked} onPress={onCancel} />
  </Section>;
}

type TopologyEditorProps = {
  mode: 'type' | 'holding' | 'campus';
  id?: string;
  setupRoot: string;
  catalogue: InstitutionSetup;
  write: LegacyWrite;
  locked: boolean;
  saved: number;
  onClose(): void;
  backTitle?: string;
  initialCampusId?: string;
  initialResourceTypeId?: string;
  openTypeImport?: boolean;
  onViewExisting?(ids: ReadonlySet<string>): void;
  onTypeCreated?(code: string): void;
  onReload?: () => Promise<void>;
  resourceTypeImport?: ResourceTypeImportResult;
};

function FormHeading({ children }: { children: string }) {
  const { colors } = useTheme();
  return <Text accessibilityRole="header" aria-level={3} style={{ color: colors.ink, fontSize: 17, fontWeight: '600', marginTop: 12 }}>{children}</Text>;
}

export function ResourceTopologyEditor({
  mode, id, setupRoot, catalogue, write, locked: ownerLocked, saved, onClose, initialCampusId,
  initialResourceTypeId, openTypeImport, onViewExisting, onTypeCreated, backTitle, onReload, resourceTypeImport,
}: TopologyEditorProps) {
  const { colors } = useTheme();
  const [preparing,setPreparing]=useState(false),pending=useRef(false),capture=useOperationContext(`${setupRoot}:${mode}:${id??'new'}`),locked=ownerLocked||preparing;
  const [importing, setImporting] = useState<{ previousCommandId?: string; direct?: boolean } | null>(() =>
    openTypeImport && mode === 'type' && !id && catalogue.supports_resource_type_csv
      ? { previousCommandId: resourceTypeImport?.commandId, direct: true } : null);
  const scrollToTop = usePageScroll();
  useEffect(() => { scrollToTop(); }, [mode, id, importing, scrollToTop]);
  const [startingType] = useState(() => mode === 'holding' && !id && initialResourceTypeId
    ? catalogue.resource_types.find(type => type.id === initialResourceTypeId && type.is_active)
    : undefined);
  const row = mode === 'type' ? catalogue.resource_types.find(value => value.id === id) : mode === 'holding' ? catalogue.holdings.find(value => value.id === id) : undefined;
  const [reviewed, setReviewed] = useState<CampusResourceType | CampusResourceHolding | undefined>(row);
  const [name, setName] = useState(row?.name ?? startingType?.name ?? ''), [code, setCode] = useState(mode === 'type' ? (row as CampusResourceType | undefined)?.code ?? '' : ''), [category, setCategory] = useState((row as CampusResourceType | undefined)?.category ?? 'other'), [tracking, setTracking] = useState((row as CampusResourceType | undefined)?.tracking_mode ?? 'individual'), [unit, setUnit] = useState((row as CampusResourceType | undefined)?.unit_label ?? 'items'), [active, setActive] = useState((row as CampusResourceType | undefined)?.is_active ?? true);
  const [tag, setTag] = useState((row as CampusResourceHolding | undefined)?.asset_tag ?? ''), [quantity, setQuantity] = useState(String((row as CampusResourceHolding | undefined)?.quantity ?? 1)), [state, setState] = useState((row as CampusResourceHolding | undefined)?.state ?? 'available'), [notes, setNotes] = useState((row as CampusResourceHolding | undefined)?.notes ?? ''), [confirmed, setConfirmed] = useState(false), [error, setError] = useState('');
  const [campus, setCampus] = useState((row as CampusResourceHolding | undefined)?.campus_id ?? initialCampusId ?? ''), [space, setSpace] = useState((row as CampusResourceHolding | undefined)?.space_id ?? ''), [typeId, setTypeId] = useState((row as CampusResourceHolding | undefined)?.resource_type_id ?? startingType?.id ?? '');
  const selectedType = catalogue.resource_types.find(value => value.id === typeId), original = row as CampusResourceHolding | undefined;
  const nameEdited = useRef(false);
  const availablePresets = equipmentPresets.filter(preset => !catalogue.resource_types.some(type =>
    type.code === preset.code || type.name.trim().toLowerCase() === preset.name.toLowerCase()));
  function applyPreset(value: string) {
    const preset = availablePresets.find(item => item.code === value);
    if (!preset) return;
    setName(preset.name); setCode(preset.code); setCategory(preset.category);
    setTracking('individual'); setUnit('items');
  }
  function chooseType(value: string) {
    const type = catalogue.resource_types.find(item => item.id === value);
    setTypeId(value);
    // Never replace a name the person has entered, even if it matches a type.
    if (!id && !nameEdited.current) setName(type?.name ?? '');
    if (type?.tracking_mode === 'individual') setQuantity('1');
  }
  // A review only applies to the values visible when the switch was set.
  function edit<T>(change: (value: T) => void) {
    return (value: T) => { setConfirmed(false); setError(''); change(value); };
  }
  const initialType = row as CampusResourceType | undefined;
  const [iconCode, setIconCode] = useState<ResourceIconCode | null>(() => isResourceIconCode(initialType?.icon_code) ? initialType.icon_code : null);
  const [iconPicker, showIconPicker] = useState(false);
  const [iconQuery, setIconQuery] = useState('');
  const iconSearch = iconQuery.trim().toLowerCase();
  const matchingIcon = equipmentIcon(undefined, iconSearch);
  const visibleIcons = iconPicker ? resourceIconCodes.filter(code =>
    (code + ' ' + resourceIconLabels[code]).toLowerCase().includes(iconSearch) ||
    matchingIcon !== 'resource-equipment' && matchingIcon === `resource-${code}`) : [];

  const [initialDetails] = useState<CampusEquipmentDetails>(() => mode === 'holding' ? original ?? {} : {});
  const [details, setDetails] = useState(initialDetails);
  const detailsDirty = [...equipmentTextFields, ...equipmentDateFields].some(([key]) => (details[key] || null) !== (initialDetails[key] || null));
  function changeDetail(field: keyof CampusEquipmentDetails, value: string) {
    setDetails(current => ({ ...current, [field]: value || null }));
    setConfirmed(false); setError('');
  }
  const needsAssetTag=mode==='holding'&&selectedType?.tracking_mode==='individual'&&!tag.trim();
  const automaticTag = tag === original?.asset_tag && resourceTagLabel(tag) !== tag;
  const dirty = name !== (row?.name ?? startingType?.name ?? '') || code !== (mode === 'type' ? initialType?.code ?? '' : '') || tag !== (original?.asset_tag ?? '') || notes !== (original?.notes ?? '') || quantity !== String(original?.quantity ?? 1) || state !== (original?.state ?? 'available') || campus !== (original?.campus_id ?? initialCampusId ?? '') || space !== (original?.space_id ?? '') || typeId !== (original?.resource_type_id ?? startingType?.id ?? '') || category !== (initialType?.category ?? 'other') || tracking !== (initialType?.tracking_mode ?? 'individual') || unit !== (initialType?.unit_label ?? 'items') || active !== (initialType?.is_active ?? true) || iconCode !== (initialType?.icon_code ?? null) || detailsDirty || confirmed;
  useScreenExitGuard({ blocked: write.busy||preparing, dirty:dirty&&!write.action, onLeave: onClose });
  const close = () => { if (!dirty) onClose(); else Alert.alert('Discard catalogue changes?', write.action ? 'Your unsaved entries will be lost. You can still check your earlier request.' : 'Your unsaved entries will be lost.', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: onClose }]); };
  const lastSaved = useRef(saved);
  useEffect(() => {
    if (lastSaved.current === saved) return;
    lastSaved.current = saved;
    if (mode === 'type' && !id && onTypeCreated) onTypeCreated(code.trim().toUpperCase());
    else onClose();
  }, [saved, mode, id, code, onTypeCreated, onClose]);
  const changed = Boolean(id && row?.revision !== reviewed?.revision);
  function review() { setReviewed(row); setConfirmed(false); setError(''); }
  async function submit() {
    if(locked||pending.current)return;pending.current=true;setPreparing(true);
    try {
      setError('');const assertCurrent=capture(),fresh=await apiFetch<InstitutionSetup>(setupRoot);assertCurrent();if(fresh.school.id!==catalogue.school.id)throw new Error('The current campus catalogue changed.');if(id){const latest=(mode==='type'?fresh.resource_types:fresh.holdings).find(r=>r.id===id);if(latest?.revision!==reviewed?.revision){await onReload?.();assertCurrent();throw new Error('This exact source changed. Review its current version with these entries.');}} if (!confirmed || changed || id && !row) throw new Error('Review the current catalogue record before saving.');
      let body: Record<string, unknown>, endpoint: string;
      if (mode === 'type') {
        const iconChanged = iconCode !== ((reviewed as CampusResourceType | undefined)?.icon_code ?? null);
        if (iconChanged && !fresh.supports_resource_type_icons) throw new Error('Icon choices are unavailable on this server. Your entries are still here.');
        body = resourceTypeBody({ code, name, category, tracking_mode: tracking, unit_label: unit, is_active: active,
          ...(iconChanged ? { icon_code: iconCode } : {}) }, reviewed as CampusResourceType | undefined);
        endpoint = `${setupRoot}resource-types/${id ? `${encodeURIComponent(id)}/` : ''}`;
      }
      else if (mode === 'holding') {
        const currentType = fresh.resource_types.find(type => type.id === typeId);
        if (!selectedType || !currentType || selectedType.revision !== currentType.revision) {
          await onReload?.(); assertCurrent();
          setConfirmed(false);
          throw new Error('The resource type changed. Check its tracking and review your entries again.');
        }
        body = reviewed
          ? resourceLocationBody(reviewed as CampusResourceHolding, { name, asset_tag: tag, quantity, state, notes, campusId: campus, spaceId: space, typeId }, fresh)
          : topologyHoldingCreateBody(fresh, { name, tag, quantity, state, notes, campus, space, type: typeId });
        if (detailsDirty && !fresh.supports_equipment_details) throw new Error('Equipment details are unavailable on this server. Your entries are still here.');
        if (fresh.supports_equipment_details) {
          Object.assign(body, equipmentDetailsBody(initialDetails, details, currentType.tracking_mode));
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
    const returnToTypes = !!importing.direct || (!!completed && !dirty);
    return <CampusSetupCsv kind="resource_types" data={catalogue} capture={capture} returnToTypes={returnToTypes}
      onViewExisting={importing.direct || !dirty ? onViewExisting : undefined}
      locked={locked || !catalogue.supports_resource_type_csv} busy={write.busy} retained={!!write.action}
      count={completed ? resourceTypeImport.count : undefined} onClose={returnToTypes ? onClose : () => setImporting(null)} onSave={value => {
        if (value.kind !== 'resource_types' || locked || !catalogue.supports_resource_type_csv) return;
        void write.run({ endpoint: setupCsvPath(catalogue.school.id), body: value, serverKey: 'command_id',
          source: { kind: 'setup_csv_import', sourceId: catalogue.school.id, revision: 0 } });
      }} />;
  }
  const isType = mode === 'type', isEquipment = mode === 'holding';
  const title = isType ? (id ? 'Edit resource type' : 'Add resource type')
    : isEquipment ? (id ? 'Edit equipment' : 'Add equipment') : 'Add first campus';
  const saveTitle = isType ? 'Save resource type' : isEquipment ? 'Save equipment' : 'Save campus';
  const pooled = selectedType?.tracking_mode === 'pooled';
  const tagConflict = pooled && !!tag.trim();
  const serialConflict = pooled && !!details.serial_number?.trim();
  const availableTypes = isEquipment ? catalogue.resource_types
    .filter(type => type.is_active || type.id === original?.resource_type_id)
    .sort((a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code)) : [];
  const invalidType = isEquipment && !availableTypes.some(type => type.id === typeId);
  const missing = isEquipment && invalidType ? 'Choose a resource type.'
    : name.trim().length < 2 ? 'Enter a name with at least two characters.'
    : !isEquipment && !code.trim() ? 'Enter a code.'
    : isType && !unit.trim() ? 'Enter a unit label.'
    : needsAssetTag ? 'Enter an asset tag.'
    : isEquipment && !campus ? 'Choose a campus.'
    : pooled && (!/^\d+$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > 1000000) ? 'Enter a whole quantity from 1 to 1,000,000.'
    : '';
  const ready = !missing && !tagConflict && !serialConflict;
  const placeholders = { serial_number: 'e.g. SN-28431', manufacturer: 'e.g. Epson', model_name: 'e.g. EB-X49' };
  return <Section title={title} pageTitle={mode !== 'campus'}>
    <ScreenBack title={backTitle ?? (mode === 'campus' ? 'Back to item' : 'Back to catalogue')} priority={mode === 'campus' ? 20 : 10} onPress={onClose} />
    {changed ? <>
      <Notice tone="warning" message="Someone updated this record. Check the latest details before saving your changes." />
      <Row title={row?.name ?? 'Unavailable'} detail={row && ('code' in row ? row.code : resourceTagLabel(row.asset_tag))} />
      <Button title="Review latest record" kind="secondary" disabled={locked} onPress={review} />
    </> : null}
    {isType ? <>
      <Copy>{id ? 'Changes apply across all campuses.' : 'Create a type for all campuses. Add the equipment separately.'}</Copy>
      {!id && (availablePresets.length > 0 || catalogue.supports_resource_type_csv) ? <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
        {availablePresets.length ? <ChoiceMenu label="Equipment presets" variant="surface" value={availablePresets.some(item => item.code === code) ? code : ''}
          options={[{ value: '', label: 'Use a preset' }, ...availablePresets.map(preset => ({ value: preset.code, label: preset.name }))]}
          disabled={locked} onChange={edit(applyPreset)} /> : null}
        {catalogue.supports_resource_type_csv ? <ControlButton title="Upload CSV" disabled={locked}
          onPress={() => setImporting({ previousCommandId: resourceTypeImport?.commandId })} /> : null}
      </View> : null}
    </> : null}
    {isEquipment ? <>
      <ChoiceMenu label="Resource type" showLabel variant="surface" wrapSelectedLabel value={typeId}
        options={[{ value: '', label: 'Choose resource type' }, ...availableTypes.map(type => ({
          value: type.id, label: [type.name, type.code, !type.is_active ? 'Inactive' : ''].filter(Boolean).join(' · '),
        }))]} disabled={locked} onChange={edit(chooseType)} />
      {invalidType && typeId ? <Notice tone="warning" message="This type is no longer available. Choose another resource type." /> : null}
    </> : null}
    <Field label={isEquipment ? 'Equipment name' : 'Name'} value={name} onChangeText={edit(value => { nameEdited.current = !!value.trim(); setName(value); })} maxLength={isType ? 120 : 160}
      placeholder={isType ? 'e.g. Projector' : isEquipment ? 'e.g. Auditorium projector' : 'e.g. North Campus'} editable={!locked} />
    {!isEquipment ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
      <View style={{ flexGrow: 2, flexBasis: 156, minWidth: 0 }}>
        <Field label="Code" value={code} placeholder={isType ? 'e.g. AV-PROJ' : 'e.g. NORTH'} onChangeText={edit(setCode)}
          autoCapitalize="characters" maxLength={isType ? 40 : 32} editable={!locked} />
      </View>
      {isType ? <View style={{ flexGrow: 1, flexBasis: 112, minWidth: 0 }}>
        <Field label="Unit label" value={unit} placeholder="e.g. units" onChangeText={edit(setUnit)} maxLength={32} editable={!locked} />
      </View> : null}
    </View> : null}
    {isType ? <>
      <ChoiceMenu label="Category" showLabel variant="surface" wrapSelectedLabel value={category}
        options={campusResourceCategories.map(value => ({ value, label: workspaceStatusLabel(value) }))}
        disabled={locked} onChange={edit(value => setCategory(value as typeof category))} />
      {catalogue.supports_resource_type_icons ? <>
        <Row variant="plain" title="Icon" detail={iconCode ? resourceIconLabels[iconCode] : 'Automatic'}
          icon={equipmentIcon(category, name, iconCode)} onPress={locked ? undefined : () => { showIconPicker(!iconPicker); setIconQuery(''); }} />
        {iconPicker ? <>
          <Field label="Find an icon" placeholder="e.g. piano, lighting or safety" value={iconQuery} onChangeText={setIconQuery} editable={!locked} />
          <ControlButton title="Use automatic icon" disabled={locked} onPress={() => { edit(setIconCode)(null); showIconPicker(false); }} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {visibleIcons.map(code => <Pressable key={code} accessibilityRole="button" accessibilityLabel={resourceIconLabels[code]}
              accessibilityState={{ selected: iconCode === code, disabled: locked }} disabled={locked}
              onPress={() => { edit(setIconCode)(code); showIconPicker(false); }}
              style={{ flexBasis: 96, flexGrow: 1, minHeight: 65, borderRadius: 12, backgroundColor: iconCode === code ? colors.surface : colors.row,
                padding: 8, gap: 4, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={equipmentIcon(undefined, '', code)} size={23} />
              <Text style={{ color: colors.ink, fontSize: 12, lineHeight: 16, textAlign: 'center' }}>{resourceIconLabels[code]}</Text>
            </Pressable>)}
          </View>
          {!visibleIcons.length ? <Copy>No icons match. Try another name.</Copy> : null}
        </> : null}
      </> : null}
      <FormHeading>Tracking</FormHeading>
      <SegmentedControl label="Tracking" value={tracking} options={[{ value: 'individual', label: 'Individual copies' }, { value: 'pooled', label: 'Pooled quantity' }]}
        disabled={locked} onChange={edit(value => setTracking(value as typeof tracking))} />
      <Copy>{tracking === 'individual' ? 'Track each copy separately with its own asset tag.' : 'Track one total per location. Individual copies cannot be issued.'}</Copy>
      <LabeledSwitch label="Available for new equipment" value={active} onChange={edit(setActive)} disabled={locked} />
    </> : isEquipment ? <>
      {selectedType ? <Copy>{pooled ? 'Enter the total at this location.' : 'Enter a unique asset tag for this item.'}</Copy> : null}
      {pooled ? <Field label="Quantity" value={quantity} placeholder="e.g. 12" onChangeText={edit(setQuantity)} keyboardType="number-pad" editable={!locked} /> : null}
      {pooled && (tagConflict || serialConflict) ? <Notice tone="warning" message="Pooled equipment cannot have an asset tag or serial number. Clear these details or select an individual type." /> : null}
      {(selectedType && !pooled) || tagConflict ? <>
        <Field label="Asset tag" value={automaticTag ? '' : tag} placeholder={automaticTag ? resourceTagLabel(tag) : 'e.g. AV-042'}
          onChangeText={edit(setTag)} maxLength={80} editable={!locked} />
        {tagConflict && automaticTag ? <ControlButton title="Clear existing asset tag" alignStart disabled={locked} onPress={() => edit(setTag)('')} /> : null}
      </> : null}
      <FormHeading>Location</FormHeading>
      <ChoiceMenu label="Campus" showLabel variant="surface" wrapSelectedLabel value={campus}
        options={catalogue.campuses.filter(value => value.status === 'active' || value.id === original?.campus_id).map(value => ({ value: value.id, label: value.name }))}
        disabled={locked} onChange={edit(value => { if (value !== campus) { setCampus(value); setSpace(''); } })} />
      <ChoiceMenu label="Located in" showLabel variant="surface" wrapSelectedLabel value={space} options={[
        { value: '', label: 'Campus inventory' }, ...catalogue.spaces.filter(value => value.campus_id === campus && (value.status === 'active' || value.id === original?.space_id))
          .map(value => ({ value: value.id, label: campusPlaceLabel(value, catalogue.spaces, catalogue.campuses) })),
      ]} disabled={locked || !campus} onChange={edit(setSpace)} />
      <FormHeading>Availability</FormHeading>
      <ChoiceMenu label="State" variant="surface" wrapSelectedLabel value={state} options={['available', 'unavailable', 'retired'].map(value => ({ value, label: workspaceStatusLabel(value) }))}
        disabled={locked} onChange={edit(value => setState(value as typeof state))} />
      {id ? <Copy>Retire unused equipment to remove it from borrowing choices. Existing loan and maintenance records are retained.</Copy> : null}
      <Disclosure title={original?.notes ? 'Equipment notes' : 'Add notes'} defaultOpen={!!original?.notes}>
        <Field label="Notes" value={notes} placeholder="e.g. Stored in the equipment cupboard" onChangeText={edit(setNotes)} maxLength={500} multiline editable={!locked} />
      </Disclosure>
    </> : <Copy>Time zone · {catalogue.school.timezone}</Copy>}
    {isEquipment && (catalogue.supports_equipment_details || detailsDirty) ? <>
      <Disclosure title="Equipment details" key={serialConflict ? 'clear-serial' : 'details'} defaultOpen={serialConflict}>
        {equipmentTextFields.filter(([key]) => key !== 'serial_number' || selectedType?.tracking_mode === 'individual' || !!details.serial_number)
          .map(([key, label]) => <Field key={key} label={label} value={details[key] ?? ''} placeholder={placeholders[key]} maxLength={120} editable={!locked}
            onChangeText={value => changeDetail(key, value)} />)}
      </Disclosure>
      <Disclosure title="Inspection, expiry and coverage">
        {equipmentDateFields.map(([key, label]) => <View key={key} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TemporalField label={label} mode="date" locale={catalogue.campuses.find(value => value.id === campus)?.format_locale ?? catalogue.school.operating_locale} allowClear value={details[key] ?? ''} disabled={locked} onChange={value => changeDetail(key, value)} />
          </View>
          {details[key] ? <Pressable accessibilityRole="button" accessibilityLabel={'Clear ' + label.toLowerCase()}
            disabled={locked} onPress={() => changeDetail(key, '')}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: locked || pressed ? 0.5 : 1 })}>
            <Icon name="close" size={18} muted />
          </Pressable> : null}
        </View>)}
      </Disclosure>
    </> : null}
    {missing ? <Copy>{missing}</Copy> : null}
    <LabeledSwitch label={isType ? 'I reviewed this resource type.' : isEquipment ? 'I reviewed this equipment.' : 'I reviewed this campus.'}
      value={confirmed} onChange={setConfirmed} disabled={locked || !ready || changed} />
    {error ? <Notice tone="danger" message={error} /> : null}
    <Button title={saveTitle} busy={write.busy || preparing} disabled={locked || changed || !confirmed || !ready} onPress={submit} />
    <ControlButton title="Cancel" disabled={locked} onPress={close} />
  </Section>;
}
