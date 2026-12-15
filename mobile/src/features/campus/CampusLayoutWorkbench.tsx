import { useEffect, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { HandPalmIcon } from 'phosphor-react-native/src/icons/HandPalm';
import { ArrowCounterClockwiseIcon } from 'phosphor-react-native/src/icons/ArrowCounterClockwise';
import { ArrowClockwiseIcon } from 'phosphor-react-native/src/icons/ArrowClockwise';
import { CrosshairSimpleIcon } from 'phosphor-react-native/src/icons/CrosshairSimple';
import { ListBulletsIcon } from 'phosphor-react-native/src/icons/ListBullets';
import { MinusIcon } from 'phosphor-react-native/src/icons/Minus';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { SlidersHorizontalIcon } from 'phosphor-react-native/src/icons/SlidersHorizontal';
import { XIcon } from 'phosphor-react-native/src/icons/X';
import { ControlButton, SegmentedControl } from '../../ui/DomainControls';
import { useNativeScreenInsets } from '../../ui/native-screen-insets';
import { useTheme } from '../../ui/theme';
import { CampusControl } from './CampusWorkspace';
import type { CampusLayoutAssetDrag } from './CampusLayoutAssetPicker';
import type { CampusScenePoint } from '../../../../packages/contracts/src/campus-scenes/types';

type Tool = 'add' | 'items' | 'tools';
type Action = { run(): void; disabled?: boolean };
export type CampusLayoutInsets = { top: number; bottom: number; left: number; right: number; allowFitPan: true };
type MapAssetDrag = Omit<CampusLayoutAssetDrag, 'onDragMove' | 'onDragEnd'> & {
  onDragMove(preset: Parameters<CampusLayoutAssetDrag['onDragMove']>[0], point: CampusScenePoint | null): void;
  onDragEnd(preset: Parameters<CampusLayoutAssetDrag['onDragEnd']>[0], point: CampusScenePoint | null): void;
};

function CampusLayoutHeader({ campus, draftState, action, compact, tools }: {
  campus: string;
  draftState: string;
  compact: boolean;
  tools?: ReactNode;
  action?: Action & { label: string; compactLabel?: string; busy?: boolean };
}) {
  const { colors } = useTheme();
  return <View style={[styles.header, compact && styles.compactHeader]}>
    <View style={[styles.headingGroup, compact && styles.compactHeadingGroup]}>
      <Text accessibilityRole="header" aria-level={1} style={[styles.heading, compact && styles.compactHeading, { color: colors.ink }]}>Campus layout</Text>
      {compact ? <>
        <Text numberOfLines={1} style={[styles.subtitle, { color: colors.muted }]}>{campus}</Text>
        <Text accessibilityLiveRegion="polite" style={[styles.compactDraftState, { color: colors.muted }]}>{draftState}</Text>
      </> : <Text numberOfLines={1} accessibilityLiveRegion="polite" style={[styles.subtitle, { color: colors.muted }]}>{campus} · {draftState}</Text>}
    </View>
    {!compact ? tools : null}
    {action ? <ControlButton title={compact ? action.compactLabel ?? action.label : action.label} kind="primary" busy={action.busy} disabled={action.disabled} onPress={action.run} /> : null}
    {compact && tools ? <View style={styles.compactTools}>{tools}</View> : null}
  </View>;
}

export function CampusLayoutCommandGroup({ title, children }: { title: string; children: ReactNode }) {
  const { colors } = useTheme();
  return <View style={styles.commandGroup}>
    <Text accessibilityRole="header" aria-level={3} style={[styles.commandHeading, { color: colors.muted }]}>{title}</Text>
    {children}
  </View>;
}

type Props = {
  wide: boolean;
  compact: boolean;
  map: ReactNode;
  header: Omit<ComponentProps<typeof CampusLayoutHeader>, 'compact' | 'tools'>;
  feedback?: ReactNode;
  banner?: ReactNode;
  onCancelPlacement?: () => void;
  floorControl?: ReactNode;
  task?: ReactNode | ((drag: CampusLayoutAssetDrag | undefined) => ReactNode);
  properties?: { content: ReactNode; close(): void; locked?: boolean; id?: string };

  panel?: { title: string; close(): void; locked?: boolean };
  tool?: Tool;
  toolAccess?: { add: boolean; items: boolean; setup: boolean };
  onTool(tool: Tool): void;
  undo: Action;
  redo: Action;
  view: '2d' | '2.5d';
  viewLocked: boolean;
  onView(view: '2d' | '2.5d'): void;
  zoomIn: Action;
  zoomOut: Action;
  onFit(): void;
  pan?: { active: boolean; toggle(): void };
  assetDrag?: MapAssetDrag;
  onViewportInsets(insets: CampusLayoutInsets): void;
};

const views = [{ value: '2d', label: 'Plan' }, { value: '2.5d', label: '2.5D' }] as const;

export function CampusLayoutWorkbench(props: Props) {
  const { colors } = useTheme();
  const { bottom } = useNativeScreenInsets();
  const [chromeHeight, setChromeHeight] = useState(100);
  const [workspace, setWorkspace] = useState({ width: 0, height: 0 });
  const [panelSize, setPanelSize] = useState({ width: 0, height: 0 });
  const [propertiesHeight, setPropertiesHeight] = useState(0);
  const propertiesScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const properties = props.properties;
  const propertiesVisible = !!properties;
  const propertiesId = properties?.id;
  useEffect(() => {
    if (propertiesVisible) propertiesScroll.current?.scrollTo({ y: 0, animated: false });
  }, [propertiesVisible, propertiesId]);
  const workspaceView = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef<CampusScenePoint | null>(null);
  const onMap = { backgroundColor: colors.surface, borderColor: colors.border };
  const historyAvailable = !props.undo.disabled || !props.redo.disabled;
  const showTask = !!props.task && !(props.compact && propertiesVisible);
  const assetPanel = props.tool === 'add';
  const compactAssetPanel = showTask && assetPanel && props.compact;
  const sideAssetPanel = showTask && assetPanel && !props.compact;
  const bottomControls = bottom + 70;
  const reserveSide = showTask && !props.compact;
  const rightPanel = props.wide && !props.panel && !propertiesVisible;
  const topInset = chromeHeight + 16;
  const sideProperties = propertiesVisible && !props.compact && (props.wide || !showTask);
  const trayProperties = propertiesVisible && !sideProperties;
  const bottomInset = bottomControls + (trayProperties ? Math.min(propertiesHeight, workspace.height * .43) + 8 : compactAssetPanel ? panelSize.height + 8 : 0);
  const leftInset = reserveSide && !rightPanel ? panelSize.width + 16 : 0;
  const propertiesWidth = Math.min(336, Math.max(246, workspace.width - leftInset - 320));
  const rightInset = sideProperties ? propertiesWidth + 16 : reserveSide && rightPanel ? panelSize.width + 16 : 0;
  const onViewportInsets = props.onViewportInsets;
  useEffect(() => {
    onViewportInsets({ top: topInset, bottom: bottomInset, left: leftInset, right: rightInset, allowFitPan: true });
  }, [onViewportInsets, topInset, bottomInset, leftInset, rightInset]);

  const dropPoint = (point: CampusScenePoint): CampusScenePoint | null => {
    const offset = origin.current;
    if (!offset) return null;
    const x = point.x - offset.x, y = point.y - offset.y;
    if (x < leftInset || x > workspace.width - rightInset || y < topInset || y > workspace.height - bottomInset) return null;
    return { x, y };
  };
  const assetDrag = props.assetDrag;
  const task = typeof props.task === 'function' ? props.task(assetDrag ? {
    onDragStart: (preset, point) => {
      workspaceView.current?.measureInWindow((x, y) => { origin.current = { x, y }; });
      assetDrag.onDragStart(preset, point);
    },
    onDragMove: (preset, point) => assetDrag.onDragMove(preset, dropPoint(point)),
    onDragEnd: (preset, point) => assetDrag.onDragEnd(preset, dropPoint(point)),
    onDragCancel: assetDrag.onDragCancel,
  } : undefined) : props.task;

  const tools = props.toolAccess ? <View style={styles.toolBar}>
    <View style={styles.tools}>
      <CampusControl title={props.wide ? 'Add to map' : 'Add'} label="Add to map" icon={PlusIcon} active={props.tool === 'add'}
        expanded={props.tool === 'add'} disabled={!props.toolAccess.add} onPress={() => props.onTool('add')} />
      <CampusControl title={props.wide ? 'Map items' : 'Items'} label="Map items" icon={ListBulletsIcon} active={props.tool === 'items'}
        expanded={props.tool === 'items'} disabled={!props.toolAccess.items} onPress={() => props.onTool('items')} />
      <CampusControl title="Setup" label="Map setup" icon={SlidersHorizontalIcon} active={props.tool === 'tools'}
        expanded={props.tool === 'tools'} disabled={!props.toolAccess.setup} onPress={() => props.onTool('tools')} />
    </View>
    {historyAvailable ? <View style={[styles.history, { borderColor: colors.border }]}>
      <CampusControl label="Undo" icon={ArrowCounterClockwiseIcon} onPress={props.undo.run} disabled={props.undo.disabled} />
      <CampusControl label="Redo" icon={ArrowClockwiseIcon} onPress={props.redo.run} disabled={props.redo.disabled} />
    </View> : null}
  </View> : null;

  const panelHeader = props.panel ? <View style={[styles.panelHeader, { borderColor: colors.border }]}>
    <Text accessibilityRole="header" aria-level={2} style={[styles.panelTitle, { color: colors.ink }]}>{props.panel.title}</Text>
    <CampusControl label={`Close ${props.panel.title.toLowerCase()}`} icon={XIcon} disabled={props.panel.locked} onPress={props.panel.close} />
  </View> : null;

  const closePanel = props.onCancelPlacement ?? properties?.close ?? props.panel?.close;
  const panelLocked = props.onCancelPlacement ? false : properties ? properties.locked : props.panel?.locked;
  useEffect(() => {
    if (Platform.OS !== 'web' || !closePanel || panelLocked) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); closePanel(); }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [closePanel, panelLocked]);

  return <View ref={workspaceView} collapsable={false} style={[styles.workspace, { backgroundColor: colors.canvas }]}
    onLayout={({ nativeEvent: { layout: { width, height } } }) => {
      setWorkspace(previous => previous.width === width && previous.height === height ? previous : { width, height });
      workspaceView.current?.measureInWindow((x,y) => { origin.current = { x, y }; });
    }}>
    <View style={StyleSheet.absoluteFill}>{props.map}</View>
    <View style={[styles.topBar, onMap]} onLayout={event => setChromeHeight(event.nativeEvent.layout.height)}>
      <CampusLayoutHeader {...props.header} compact={props.compact} tools={tools} />
      {props.floorControl || props.banner ? <View style={[styles.contextBar, { borderColor: colors.border }]}>
        {props.floorControl}
        {props.banner}
      </View> : null}
    </View>
    <View pointerEvents="box-none" style={[styles.camera, { bottom: 12 + bottom, left: leftInset || 12, right: rightInset || 12 }]}>
      <View style={[styles.cameraGroup, onMap]}>
        <SegmentedControl label="Map view" value={props.view} disabled={props.viewLocked} options={views}
          minimumOptionWidth={42} selectedBackground={colors.surface} onChange={value => props.onView(value === '2d' ? '2d' : '2.5d')} />
      </View>
      <View style={[styles.cameraGroup, onMap]}>
        {props.pan ? <CampusControl label="Pan map" icon={HandPalmIcon} active={props.pan.active} onPress={props.pan.toggle} /> : null}
        <CampusControl label="Zoom in" icon={PlusIcon} disabled={props.zoomIn.disabled} onPress={props.zoomIn.run} />
        <CampusControl label="Zoom out" icon={MinusIcon} disabled={props.zoomOut.disabled} onPress={props.zoomOut.run} />
        <CampusControl label="Fit map" icon={CrosshairSimpleIcon} onPress={props.onFit} />
      </View>
    </View>
    {showTask && task ? <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.panelSlot, !props.wide && styles.narrowPanel,
        props.wide && !props.panel ? styles.panelRight : styles.panelLeft,
        { bottom: bottomControls }, compactAssetPanel ? styles.compactAssetPanel : { top: chromeHeight + 8 },
        sideAssetPanel && [styles.sideAssetPanel, { top: chromeHeight, bottom, width: Math.min(312, workspace.width * .42) }]]}>
      <View style={[styles.task, onMap, sideAssetPanel && styles.sideAssetBody]} onLayout={({ nativeEvent: { layout: { width, height } } }) => {
        setPanelSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
      }}>
        {panelHeader}
        {assetPanel ? <View style={[styles.taskBody, styles.assetBody]}>{task}</View>
          : <ScrollView keyboardShouldPersistTaps="handled" style={styles.taskScroll} contentContainerStyle={styles.taskBody}>
          {task}
          </ScrollView>}
      </View>
    </KeyboardAvoidingView> : null}
    {properties ? <KeyboardAvoidingView pointerEvents="box-none" behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[styles.propertiesSlot, sideProperties
        ? { width: propertiesWidth, top: chromeHeight, bottom, right: 0 }
        : { left: leftInset || 8, right: 8, bottom: bottomControls, maxHeight: '43%' }]}>
      <View testID="campus-layout-properties" style={[styles.task, onMap, sideProperties && styles.sidePropertiesBody]}
        onLayout={trayProperties ? event => setPropertiesHeight(event.nativeEvent.layout.height) : undefined}>
        <View style={[styles.panelHeader, { borderColor: colors.border }]}>
          <Text accessibilityRole="header" aria-level={2} style={[styles.panelTitle, { color: colors.ink }]}>Properties</Text>
          <CampusControl label="Close properties" icon={XIcon} disabled={properties.locked} onPress={properties.close} />
        </View>
        <ScrollView ref={propertiesScroll} testID="campus-layout-properties-scroll"
          keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          style={styles.taskScroll} contentContainerStyle={styles.taskBody}>
          {properties.content}
        </ScrollView>
      </View>
    </KeyboardAvoidingView> : null}
    {props.feedback ? <View style={[styles.feedback, onMap, { top: topInset, left: leftInset || 12, right: rightInset || 12 }]}>{props.feedback}</View> : null}
  </View>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  compactHeader: { flexWrap: 'wrap', gap: 4 },
  compactTools: { width: '100%' },
  commandGroup: { gap: 2 },
  commandHeading: { fontSize: 14, lineHeight: 20, fontWeight: '700', marginBottom: 2 },
  headingGroup: { flexGrow: 1, flexShrink: 1, minWidth: 132, gap: 2 },
  compactHeadingGroup: { flexBasis: 130, minWidth: 0, gap: 0 },
  heading: { fontSize: 22, lineHeight: 27, fontWeight: '700', letterSpacing: -0.45 },
  compactHeading: { fontSize: 21, lineHeight: 27 },
  subtitle: { fontSize: 14, lineHeight: 20 },
  compactDraftState: { fontSize: 12, lineHeight: 17 },
  workspace: { flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, paddingHorizontal: 14, paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  toolBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, alignItems: 'center' },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, minWidth: 0 },
  history: { flexDirection: 'row', alignSelf: 'flex-start', borderLeftWidth: StyleSheet.hairlineWidth, paddingLeft: 4 },
  contextBar: { marginTop: 4, paddingTop: 5, borderTopWidth: StyleSheet.hairlineWidth, gap: 4 },
  feedback: { position: 'absolute', right: 12, maxWidth: 520, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 8, gap: 4 },
  camera: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  cameraGroup: { flexDirection: 'row', alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: 'hidden' },
  panelSlot: { position: 'absolute', width: '90%', maxWidth: 332, minHeight: 0, justifyContent: 'flex-start' },
  narrowPanel: { maxWidth: 292 },
  compactAssetPanel: { maxWidth: 400, width: 'auto', right: 8, maxHeight: '43%' },
  sideAssetPanel: { left: 0, maxWidth: 312 },
  panelLeft: { left: 8 },
  panelRight: { right: 8 },
  task: { minWidth: 0, minHeight: 0, flexShrink: 1, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, overflow: 'hidden' },
  sideAssetBody: { flex: 1, borderRadius: 0, borderWidth: 0, borderRightWidth: StyleSheet.hairlineWidth },
  propertiesSlot: { position: 'absolute', minHeight: 0, justifyContent: 'flex-start' },
  sidePropertiesBody: { flex: 1, borderRadius: 0, borderWidth: 0, borderLeftWidth: StyleSheet.hairlineWidth },
  taskScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  taskBody: { padding: 16, gap: 12 },
  assetBody: { flexShrink: 1, minHeight: 0, padding: 12, gap: 8 },
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 16, paddingVertical: 4 },
  panelTitle: { fontSize: 18, fontWeight: '700', flexShrink: 1 },
});
