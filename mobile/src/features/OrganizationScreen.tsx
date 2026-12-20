import { countLabel, workspaceStatusLabel } from '../lib/workspace-labels';
import { useRef, useState } from 'react';
import { canRetainScopedRead } from '../lib/scoped-read-policy';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import type { OrganizationNode, OrganizationWorkspace } from '../../../packages/contracts/src/wire/features/organization/api';
import { useApi } from '../lib/query';
import { Alert } from '../ui/Alert';
import { ScreenBack, useScreenExitGuard } from '../ui/BackNavigation';
import { ChoiceMenu, ControlButton, Facts } from '../ui/DomainControls';
import { MotionModal } from '../ui/Motion';
import { Button, Empty, Field, Loading, Notice, Page, Row, SearchField, Section } from '../ui/components';
import { useTheme } from '../ui/theme';
import { MoreToolBoundary } from './more/MoreToolBoundary';
import { SetupToggle, useSetupSourceWriter } from './GovernanceScreen';
import { SetupCommandStatus, useSetupCommand } from './SetupCommand';
import { organizationOutline, organizationParentOptions, organizationProblems, organizationRemove } from './OrganizationPolicy';
type Props = { href: string; onNavigate(href: string): void };
function newOrganizationNode(parentId: string | null): OrganizationNode {
  return { id: Crypto.randomUUID(), parent_id: parentId, kind: 'team', name: 'New team',
    description: '', tone: 'teal', head_staff_id: null, member_ids: [] };
}
export function OrganizationScreen(props: Props) { return <MoreToolBoundary itemKey="organization" title="Organization">{({ manifest }) => <OrganizationSource {...props} schoolId={manifest.context.institution_id} />}</MoreToolBoundary>; }
function OrganizationSource({ schoolId, ...props }: Props & { schoolId: string }) { const query = useApi<OrganizationWorkspace>(`/api/v1/schools/${encodeURIComponent(schoolId)}/organization/`); return !query.data && query.isPending ? <Page title="Organization"><Loading /></Page> : !canRetainScopedRead(query.data, query.error) || !query.data ? <Page title="Organization"><Empty title="Organization could not load" message={query.error?.message} onRetry={() => void query.refetch()} /></Page> : <OrganizationEditor {...props} schoolId={schoolId} data={query.data} readError={query.isError} refresh={() => query.refetch()} />; }
function OrganizationEditor({ schoolId, href, onNavigate, data, refresh, readError }: Props & { schoolId: string; data: OrganizationWorkspace; readError: boolean; refresh(): Promise<unknown> }) {
  const { colors } = useTheme(), writer = useSetupSourceWriter(useSetupCommand(schoolId, href), readError), [source, setSource] = useState(data), [nodes, setNodes] = useState(data.nodes), [undo, setUndo] = useState<OrganizationNode[][]>([]), [redo, setRedo] = useState<OrganizationNode[][]>([]), [search, setSearch] = useState(''), [department, setDepartment] = useState(''), [collapsed, setCollapsed] = useState(new Set<string>()), [editing, setEditing] = useState<OrganizationNode | null>(null), [memberSearch, setMemberSearch] = useState(''), [memberPage, setMemberPage] = useState(1);
  const savedNode = editing && nodes.find(node => node.id === editing.id);
  const nodeChanged = !!editing && JSON.stringify(editing) !== JSON.stringify(savedNode);
  const structureChanged = JSON.stringify(nodes) !== JSON.stringify(source.nodes);
  const stale = data.revision !== source.revision, locked = writer.locked || stale || readError || !data.can_edit;
  const problem = organizationProblems(nodes, data.staff, source.nodes), outline = organizationOutline(nodes, search, department);
  const selected = editing;
  const proposed = editing ? savedNode ? nodes.map(node => node.id === editing.id ? editing : node) : [...nodes, editing] : nodes;
  const nodeProblem = nodeChanged ? organizationProblems(proposed, data.staff, source.nodes) : '';
  const currentEditor = useRef({ editing, locked });
  currentEditor.current = { editing, locked };
  useScreenExitGuard({ blocked: writer.busy, dirty: (structureChanged || nodeChanged) && !writer.pending,
    message: 'Discard this unsaved organization structure?' });
  const change = (next: OrganizationNode[]) => {
    if (locked) return;
    setUndo(history => [...history.slice(-49), nodes]);
    setRedo([]);
    setNodes(next);
  };
  const startEditing = (node: OrganizationNode) => {
    setEditing(node);
    setMemberSearch('');
    setMemberPage(1);
  };
  const edit = (nodeId: string, values: Partial<OrganizationNode>) => {
    if (locked) return;
    setEditing(current => current?.id === nodeId ? { ...current, ...values } : current);
  };
  const add = (parent: string | null) => {
    if (locked || nodes.length >= 250) return;
    const node = newOrganizationNode(parent);
    const issue = organizationProblems([...nodes, node], data.staff, source.nodes);
    if (issue) { Alert.alert('Cannot add this node', issue); return; }
    startEditing(node);
  };
  const discardNode = () => {
    if (!editing || !nodeChanged) { setEditing(null); return; }
    Alert.alert('Discard node edits?', 'Other draft nodes will stay as they are.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard node edits', style: 'destructive', onPress: () => {
        setEditing(current => current === editing ? null : current);
      } },
    ]);
  };
  const applyNode = (continueToChild = false) => {
    if (!selected || locked || nodeProblem) return;
    const next = selected.name.trim() === selected.name ? proposed :
      proposed.map(node => node.id === selected.id ? { ...node, name: node.name.trim() } : node);
    if (nodeChanged) change(next);
    if (continueToChild) {
      const child = newOrganizationNode(selected.id);
      const issue = organizationProblems([...next, child], data.staff, source.nodes);
      if (!issue) { startEditing(child); return; }
      Alert.alert('Cannot add this node', issue);
    }
    setEditing(null);
  };
  const load = () => { setSource(data); setNodes(data.nodes); setUndo([]); setRedo([]); setEditing(null); };
  const name = (id: string) => { const person = data.staff.find(person => person.id === id); return person ? `${person.first_name} ${person.last_name}${person.status === 'active' ? '' : ` · ${person.status}`}` : 'Unavailable staff record'; };
  const visiblePeople = selected ? data.staff.filter(person => (person.status !== 'inactive' || selected.member_ids.includes(person.id) || selected.head_staff_id === person.id) && `${person.first_name} ${person.last_name} ${person.designation}`.toLocaleLowerCase().includes(memberSearch.toLocaleLowerCase())) : [];
  const page = Math.min(memberPage, Math.max(1, Math.ceil(visiblePeople.length / 15)));
  return <Page title="Organization" onRefresh={() => void refresh()}><ScreenBack fallbackHref="/more/setup" title="Setup" disabled={writer.busy} /><SetupCommandStatus writer={writer} />{readError ? <Notice tone="warning" message="The latest structure could not refresh. Your draft is kept; refresh successfully before saving." /> : null}<Notice message="This is the institution’s descriptive structure. Reporting lines, heads and membership do not grant app permissions or institutional decision authority." />
    <Facts items={[{ label: 'Structure', value: `${countLabel(nodes.length, 'node')} · ${structureChanged ? 'Unsaved changes' : 'Saved'}` }]} />
    {stale ? <Notice tone="warning" message="The saved organization changed elsewhere. Your local draft remains here. Review the current structure before replacing your draft." /> : null}
    <ControlButton title="Discard draft and load current saved structure" disabled={writer.locked || readError || !structureChanged && !stale} onPress={() => Alert.alert('Load current structure?', 'Your unsaved structure changes will be discarded.', [{ text: 'Keep draft', style: 'cancel' }, { text: 'Load current', style: 'destructive', onPress: load }])} />
    <SearchField label="Find organization node" placeholder="Department, team or position" value={search} onChangeText={setSearch} /><ChoiceMenu label="Department filter" value={department} options={[{ value: '', label: 'All departments' }, ...nodes.filter(node => node.kind === 'department').map(node => ({ value: node.id, label: node.name }))]} onChange={setDepartment} />
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><ControlButton title="Undo" disabled={locked || !undo.length} onPress={() => { setRedo(history => [...history, nodes]); setNodes(undo[undo.length - 1]); setUndo(history => history.slice(0, -1)); }} /><ControlButton title="Redo" disabled={locked || !redo.length} onPress={() => { setUndo(history => [...history, nodes]); setNodes(redo[redo.length - 1]); setRedo(history => history.slice(0, -1)); }} /><ControlButton title="Add top-level node" disabled={locked || nodes.length >= 250} onPress={() => add(null)} /></View>
    <Section title="Organization outline">{outline.filter(({ node }) => { if (search || department) return true; let parent = node.parent_id; while (parent) { if (collapsed.has(parent)) return false; parent = nodes.find(item => item.id === parent)?.parent_id ?? null; } return true; }).map(({ node, depth }) => <View key={node.id} style={{ marginLeft: Math.min(depth, 4) * 12 }}><Row title={`${depth ? '↳ ' : ''}${node.name}`} detail={`${node.kind}${node.head_staff_id ? ` · Head: ${name(node.head_staff_id)}` : ''} · ${countLabel(node.member_ids.length, 'member')}`} onPress={() => startEditing(node)} />{nodes.some(item => item.parent_id === node.id) ? <ControlButton title={collapsed.has(node.id) ? `Expand ${node.name}` : `Collapse ${node.name}`} onPress={() => setCollapsed(current => { const next = new Set(current); next.has(node.id) ? next.delete(node.id) : next.add(node.id); return next; })} /> : null}</View>)}{!outline.length ? <Empty title={nodes.length ? 'No matching organization nodes' : 'No structure recorded'} message="Add a department, team, leadership group or position when it helps people understand the institution." /> : null}</Section>
    {problem ? <Notice tone="warning" message={problem} /> : null}<Button title="Review and save organization" disabled={locked || !structureChanged || !!problem} onPress={() => Alert.alert('Save this organization structure?', `${nodes.length} descriptive nodes will replace revision ${source.revision}. This does not grant authority or permissions.`, [{ text: 'Keep editing', style: 'cancel' }, { text: 'Save organization', onPress: () => { void writer.run({ operation: 'organization', resource: schoolId, method: 'PUT', body: { nodes, expected_revision: source.revision } }).then(result => { if (result) { const accepted = result as { nodes: OrganizationNode[]; revision: number }; setSource({ ...data, ...accepted }); setNodes(accepted.nodes); setUndo([]); setRedo([]); } }); } }])} />
    {selected ? <MotionModal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={discardNode}><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}><View style={{ padding: 20, flexDirection: 'row', alignItems: 'center', gap: 12 }}><Text accessibilityRole="header" style={{ flex: 1, fontSize: 22, fontWeight: '600', color: colors.ink }}>{savedNode ? 'Edit node' : 'New node'}</Text><ControlButton title="Cancel" onPress={discardNode} /></View><ScrollView key={selected?.id} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 12 }}>
      <Field key={selected.id} label="Node name" value={selected.name} onChangeText={value => edit(selected.id, { name: value })} maxLength={120} editable={!locked} /><ChoiceMenu label="Node type" showLabel value={selected.kind} options={['leadership', 'department', 'team', 'position'].map(value => ({ value, label: workspaceStatusLabel(value) }))} onChange={value => edit(selected.id, { kind: value as OrganizationNode['kind'] })} disabled={locked} /><Field label="Description" placeholder="e.g. Coordinates facilities and maintenance" value={selected.description} onChangeText={value => edit(selected.id, { description: value })} multiline maxLength={1000} editable={!locked} /><ChoiceMenu label="Node colour" showLabel value={selected.tone} options={['violet', 'blue', 'teal', 'rose', 'slate'].map(value => ({ value, label: workspaceStatusLabel(value) }))} onChange={value => edit(selected.id, { tone: value as OrganizationNode['tone'] })} disabled={locked} />
      <ChoiceMenu label="Reports within" showLabel wrapSelectedLabel value={selected.parent_id ?? ''} options={organizationParentOptions(nodes, selected.id)} onChange={value => edit(selected.id, { parent_id: value || null })} disabled={locked} />
      <ChoiceMenu label="Head (optional)" showLabel value={selected.head_staff_id ?? ''} options={[{ value: '', label: 'No head recorded' }, ...data.staff.filter(person => person.status !== 'inactive' || selected.head_staff_id === person.id).map(person => ({ value: person.id, label: name(person.id) }))]} onChange={value => edit(selected.id, { head_staff_id: value || null })} disabled={locked} />
      <Section title="Members"><SearchField label="Find staff to link" value={memberSearch} placeholder="Name or designation" onChangeText={value => { setMemberSearch(value); setMemberPage(1); }} disabled={locked} />{visiblePeople.slice((page - 1) * 15, page * 15).map(person => <SetupToggle key={person.id} title={`${name(person.id)} · ${person.designation}`} value={selected.member_ids.includes(person.id)} onChange={value => edit(selected.id, { member_ids: value ? [...selected.member_ids, person.id] : selected.member_ids.filter(id => id !== person.id) })} disabled={locked} />)}{visiblePeople.length > 15 ? <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><ControlButton title="Previous people" disabled={page === 1} onPress={() => setMemberPage(page - 1)} /><Text style={{ color: colors.muted }}>Page {page}</Text><ControlButton title="More people" disabled={page * 15 >= visiblePeople.length} onPress={() => setMemberPage(page + 1)} /></View> : null}</Section>
      {nodeProblem ? <Notice tone="warning" message={nodeProblem} /> : null}
      <Button title={savedNode ? "Apply node changes" : "Add node to draft"} disabled={locked || !!nodeProblem || !nodeChanged}
        onPress={() => applyNode()} />
      {savedNode ? <>
        {!nodeChanged && !structureChanged && !stale && !readError ? <Section title="Explore this group">
          <Row icon="groups" title="View people in this group" detail="Open the saved membership directory"
            onPress={() => { setEditing(null); onNavigate(`/areas/people/groups/${encodeURIComponent(selected.id)}?kind=organization`); }} />
          {selected.head_staff_id ? <Row icon="staff" title={name(selected.head_staff_id)} detail="Open the head’s work profile"
            onPress={() => { setEditing(null); onNavigate(`/more/setup/responsibilities/${encodeURIComponent(selected.head_staff_id!)}?context=work`); }} /> : null}
        </Section> : null}
        <Button title={nodeChanged ? "Apply changes and add child" : "Add child node"} kind="secondary"
          disabled={locked || !!nodeProblem || nodes.length >= 250} onPress={() => applyNode(true)} />
        <ControlButton title="Remove this node from draft" kind="danger" disabled={locked || nodeChanged}
          onPress={() => Alert.alert('Remove this organization node?', 'Its children will move to its parent. Linked people records are preserved.', [
            { text: 'Keep node', style: 'cancel' },
            { text: 'Remove node', style: 'destructive', onPress: () => {
              if (currentEditor.current.locked || currentEditor.current.editing !== selected) return;
              change(organizationRemove(nodes, selected.id));
              setEditing(null);
            } },
          ])} />
      </> : null}
    </ScrollView></SafeAreaView></MotionModal> : null}
  </Page>;
}
