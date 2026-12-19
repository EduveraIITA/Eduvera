import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Dimensions, PanResponder, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { MotionModal as Modal, useDisclosureMotion } from '../../ui/Motion';
import { HeaderShownContext } from 'expo-router/react-navigation';
import { useIsFocused } from 'expo-router';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { MagnifyingGlassIcon } from 'phosphor-react-native/src/icons/MagnifyingGlass';
import { SlidersHorizontalIcon } from 'phosphor-react-native/src/icons/SlidersHorizontal';
import { ArrowsOutIcon } from 'phosphor-react-native/src/icons/ArrowsOut';
import { ArrowsInIcon } from 'phosphor-react-native/src/icons/ArrowsIn';
import { PlusIcon } from 'phosphor-react-native/src/icons/Plus';
import { MinusIcon } from 'phosphor-react-native/src/icons/Minus';
import { CrosshairSimpleIcon } from 'phosphor-react-native/src/icons/CrosshairSimple';
import { CaretUpIcon } from 'phosphor-react-native/src/icons/CaretUp';
import { CaretDownIcon } from 'phosphor-react-native/src/icons/CaretDown';
import { XIcon } from 'phosphor-react-native/src/icons/X';
import { CheckIcon } from 'phosphor-react-native/src/icons/Check';
import { NativePageSafeArea, SearchField } from '../../ui/components';
import { ExecutionBanner } from '../../ui/ExecutionBanner';
import { useTheme } from '../../ui/theme';
import { NativeScreenInsetsProvider, useNativeScreenInsets } from '../../ui/native-screen-insets';
import { campusKeyboardOverlap, campusMapControlLayout, campusPanelHeight } from '../../lib/campus-workspace-layout';
import { usePageNavigationTitle } from '../../ui/BackNavigation';
import { useFocusOnOperatingPane } from '../../ui/OperatingPane';

export type CampusPanel = 'search' | 'layers' | 'place' | 'directions' | 'day' | 'operations' | 'information';
type Glyph = React.ComponentType<{ size?: number; color?: string }>;
export function CampusControl({ title, label, icon: Icon, onPress, active, disabled, expanded }: { title?: string; label: string; icon?: Glyph; onPress: () => void; active?: boolean; disabled?: boolean; expanded?: boolean; }) {
  const { colors } = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: active, disabled, expanded }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.control, title ? styles.textControl : styles.square, expanded !== undefined ? styles.disclosureControl : null, { backgroundColor: active ? colors.row : colors.surface, opacity: disabled ? .45 : pressed ? .65 : 1 }]}>{Icon ? <Icon size={20} color={active ? colors.link : colors.ink} /> : null}{title ? <Text numberOfLines={1} style={[styles.controlText, { color: active ? colors.link : colors.ink }]}>{title}</Text> : null}</Pressable>;
}
export function CampusFrame({ campusName, onChooseCampus, children }: React.PropsWithChildren<{ campusName?: string; onChooseCampus?: () => void; }>) {
  usePageNavigationTitle('Virtual campus');
  const { colors } = useTheme();
  const headerShown = useContext(HeaderShownContext);
  return <NativePageSafeArea headerShown={!!headerShown} backgroundColor={colors.canvas}><ExecutionBanner /><View collapsable={false} style={styles.pageHeading}>
    <View style={styles.pageHeadingCopy}>
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.pageTitle, { color: colors.ink }]}>{campusName ?? 'Virtual campus'}</Text>
      {campusName ? <Text style={[styles.subtitle, { color: colors.muted }]}>Virtual campus</Text> : null}
    </View>{onChooseCampus ? <CampusControl title="Change" label="Choose campus" icon={CaretDownIcon} onPress={onChooseCampus} /> : null}
  </View><NativeScreenInsetsProvider>{children}</NativeScreenInsetsProvider></NativePageSafeArea>;
}
export function CampusWorkspace({ map, panel, title, panelContent, panelSubtitle, panelActions, panelKind = 'standard', onPanel, selectionKey, floorControls, onZoomIn, onZoomOut, onFit, canZoomIn, canZoomOut, expanded: controlledExpanded, onExpandedChange }: {
  expanded?: boolean; onExpandedChange?: (expanded: boolean) => void;
  map: (bottomOverlap: number, viewportInsets?: { top: number; bottom: number }) => React.ReactNode;
  panel: CampusPanel | null; title: string; panelContent: React.ReactNode; panelActions?: React.ReactNode; panelSubtitle?: string; panelKind?: 'selection' | 'standard';
  onPanel: (value: CampusPanel | null) => void; selectionKey?: string; floorControls?: React.ReactNode;
  onZoomIn: () => void; onZoomOut: () => void; onFit: () => void; canZoomIn: boolean; canZoomOut: boolean;
}) {
  const { colors } = useTheme();
  useFocusOnOperatingPane();
  const animateDisclosure = useDisclosureMotion();
  const focused = useIsFocused();
  const [localFullscreen, setLocalFullscreen] = useState(false), [expanded, setExpanded] = useState(false), [size, setSize] = useState({ width: 400, height: 600 });
  const fullscreen = controlledExpanded ?? localFullscreen;
  const showFullscreen = fullscreen && focused, interior = !!floorControls;
  const setFullscreen = (value: boolean) => onExpandedChange ? onExpandedChange(value) : setLocalFullscreen(value);
  const host=useRef<React.ElementRef<typeof View>>(null),[hostFrame,setHostFrame]=useState({y:0,height:0}),[keyboardTop,setKeyboardTop]=useState<number|null>(()=>Platform.OS==='web'?null:Keyboard.metrics()?.screenY??null);
  const measureHost=()=>host.current?.measureInWindow((_x,y,_width,height)=>setHostFrame(old=>old.y===y&&old.height===height?old:{y,height}));
  useEffect(()=>{if(Platform.OS==='web')return;const show=Keyboard.addListener(Platform.OS==='ios'?'keyboardWillChangeFrame':'keyboardDidShow',event=>{Keyboard.scheduleLayoutAnimation(event);setKeyboardTop(event.endCoordinates.screenY<Dimensions.get('screen').height?event.endCoordinates.screenY:null);requestAnimationFrame(measureHost);}),hide=Keyboard.addListener(Platform.OS==='ios'?'keyboardWillHide':'keyboardDidHide',event=>{Keyboard.scheduleLayoutAnimation(event);setKeyboardTop(null);requestAnimationFrame(measureHost);});return()=>{show.remove();hide.remove();};},[]);
  const keyboardVisible=keyboardTop!==null,keyboardOverlap=campusKeyboardOverlap(hostFrame,keyboardTop);
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null);
  // The chosen detent belongs to the currently open workspace. Selecting a
  // different marker/room on the same floor keeps it; entering or leaving a
  // floor gives the new drawing a useful resting viewport.
  const priorPanel = useRef({ panel, interior });
  useEffect(() => {
    const prior = priorPanel.current;
    if (!panel || !prior.panel || prior.interior !== interior) setExpanded(false);
    priorPanel.current = { panel, interior };
  }, [panel, interior]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [panel, title, selectionKey]);
  const open = (next: CampusPanel | null) => { Keyboard.dismiss(); animateDisclosure(); onPanel(next); };
  const resize = (value: boolean) => {
    Keyboard.dismiss();
    if (value !== expanded) { animateDisclosure(); setExpanded(value); }
  };
  const resizeRef = useRef(resize);
  resizeRef.current = resize;
  const grabber = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onMoveShouldSetPanResponderCapture: (_event, gesture) => Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderRelease: (_event, gesture) => {
      const movement = gesture.dy;
      if (Math.abs(movement) >= 24) resizeRef.current(movement < 0);
    },
  }), []);
  const wide = size.width >= 900;
  const body = (nativeBottomOverlap: number) => {
    const bottomOverlap=keyboardVisible?0:nativeBottomOverlap,panelBottomOverlap=Math.min(Math.max(0,size.height),bottomOverlap);
    const panelHeight=campusPanelHeight(size.height,expanded,keyboardVisible,interior,panelBottomOverlap);
    const mapHeight = panel && !wide ? Math.max(0,size.height-panelHeight) : size.height;
    const mapOverlap = panel && !wide ? 0 : bottomOverlap;
    const controls = campusMapControlLayout(mapHeight,interior,keyboardVisible,mapOverlap);
    const layersOpen = panel === 'layers' && panelKind !== 'selection';
    const pinnedActions = !!panelActions && (wide ? size.height-panelBottomOverlap>=190 : panelHeight-panelBottomOverlap>=190);
    const inspectorWidth = Math.min(420, Math.max(360, Math.round(size.width*.34)));
    return <View ref={host} onLayout={()=>requestAnimationFrame(measureHost)} style={{flex:1,paddingBottom:keyboardOverlap}}><View onLayout={event => setSize(event.nativeEvent.layout)} style={[styles.workspace, { flexDirection: wide ? 'row' : 'column', backgroundColor: colors.canvas }]}>
    <View style={styles.map}>
      {map(mapOverlap,controls.viewportInsets)}
      {controls.toolbar ? <View pointerEvents="box-none" style={styles.toolbar}><View style={[styles.controlGroup, { borderColor: colors.border, backgroundColor: colors.surface }]}><CampusControl title={size.width>=320?'Find a place':undefined} label="Find a place" icon={MagnifyingGlassIcon} active={panel === 'search'} onPress={() => open(panel === 'search' ? null : 'search')} /><View style={{ width: StyleSheet.hairlineWidth, backgroundColor: colors.border }} /><CampusControl label="Map tools" icon={SlidersHorizontalIcon} active={layersOpen} onPress={() => open(layersOpen ? null : 'layers')} /></View>{!fullscreen ? <View style={[styles.controlGroup, { borderColor: colors.border }]}><CampusControl label="Full screen map" icon={ArrowsOutIcon} onPress={() => { Keyboard.dismiss(); setFullscreen(true); }} /></View> : null}</View> : null}
      {floorControls && controls.floor ? <View style={[styles.floorControls,!controls.toolbar&&{top:10}]}>{floorControls}</View> : null}
      {controls.zoom ? <View style={[styles.zoom, styles.controlGroup, { bottom: 10 + mapOverlap, backgroundColor: colors.surface, borderColor: colors.border }]}><CampusControl label="Zoom in" icon={PlusIcon} onPress={onZoomIn} disabled={!canZoomIn} /><CampusControl label="Zoom out" icon={MinusIcon} onPress={onZoomOut} disabled={!canZoomOut} /><CampusControl label="Fit map" icon={CrosshairSimpleIcon} onPress={onFit} /></View> : null}
    </View>
    {panel ? <View style={[styles.panel, wide ? { width: inspectorWidth, borderLeftWidth: StyleSheet.hairlineWidth } : [styles.sheet,{ height: panelHeight, borderTopWidth: StyleSheet.hairlineWidth }], { backgroundColor: colors.surface, borderColor: colors.border, paddingBottom: panelBottomOverlap }]}>
      {!wide && panelHeight-panelBottomOverlap>=130 ? <View {...grabber.panHandlers} style={styles.grabberTrack}><Pressable accessible={false} onPress={()=>resize(!expanded)} style={styles.grabberTouch}><View style={[styles.grabber, { backgroundColor: colors.muted }]} /></Pressable></View> : null}
      <View style={[styles.panelHeading, { borderBottomColor: colors.border }]}>
        <View style={styles.panelHeadingCopy}><Text accessibilityRole="header" numberOfLines={2} style={[styles.panelTitle, { color: colors.ink }]}>{title}</Text>{panelSubtitle ? <Text numberOfLines={1} style={[styles.panelSubtitle,{color:colors.muted}]}>{panelSubtitle}</Text> : null}</View>
        {!wide ? <CampusControl label={expanded ? 'Collapse map details' : 'Expand map details'} icon={expanded ? CaretDownIcon : CaretUpIcon} expanded={expanded} onPress={() => resize(!expanded)} /> : null}
        <CampusControl label="Close map panel" icon={XIcon} onPress={() => open(panel === 'directions' ? 'place' : null)} />
      </View>
      {pinnedActions ? <View style={[styles.panelActions,{borderBottomColor:colors.border}]}>{panelActions}</View> : null}
      <ScrollView ref={scroll} style={{ flex: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets={false} automaticallyAdjustContentInsets={false} automaticallyAdjustsScrollIndicatorInsets={false} contentInsetAdjustmentBehavior="never" contentContainerStyle={styles.panelContent}>
        {!pinnedActions && panelActions ? <View>{panelActions}</View> : null}{panelContent}
      </ScrollView>
    </View> : null}
  </View></View>;};
  return <>{!fullscreen ? <CampusInsetContent>{body}</CampusInsetContent> : null}<Modal visible={showFullscreen} animationType="fade" presentationStyle="fullScreen" onRequestClose={() => setFullscreen(false)}><SafeAreaProvider><SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }} edges={['top', 'bottom', 'left', 'right']}><ExecutionBanner /><View style={styles.pageHeading}><Text accessibilityRole="header" style={[styles.pageTitle,{color:colors.ink,flex:1}]}>Virtual campus</Text><CampusControl label="Exit full screen" icon={ArrowsInIcon} onPress={()=>{Keyboard.dismiss();setFullscreen(false);}}/></View>{showFullscreen ? <NativeScreenInsetsProvider disabled><CampusInsetContent>{body}</CampusInsetContent></NativeScreenInsetsProvider> : null}</SafeAreaView></SafeAreaProvider></Modal></>;
}
function CampusInsetContent({ children }: { children: (bottom: number) => React.ReactNode }) {
  const { bottom } = useNativeScreenInsets();
  return children(bottom);
}
export function CampusChoices({ visible, title, options, selected, onSelect, onClose }: { visible: boolean; title: string; options: { id: string; name: string }[]; selected?: string | null; onSelect: (id: string) => void; onClose: () => void }) {
  const { colors, dark } = useTheme();
  const { width } = useWindowDimensions();
  const [search, setSearch] = useState('');
  const compact = options.length <= 8, wide = width >= 700;
  const terms = compact ? '' : search.trim().toLocaleLowerCase();
  const matches = options.filter(option => option.name.toLocaleLowerCase().includes(terms));
  const close = () => { setSearch(''); onClose(); };
  const heading = <View style={[styles.panelHeading, { borderBottomColor: colors.border }]}>
    <View style={styles.panelHeadingCopy}><Text accessibilityRole="header" style={[styles.panelTitle, { color: colors.ink }]}>{title}</Text></View>
    <CampusControl label="Close choices" icon={XIcon} onPress={close} />
  </View>;
  const rows = <>{matches.map(option => <Pressable key={option.id} accessibilityRole="button"
    accessibilityState={{ selected: option.id === selected }} onPress={() => { onSelect(option.id); close(); }}
    style={({ pressed }) => [styles.choiceRow, { backgroundColor: option.id === selected ? colors.row : colors.surface, opacity: pressed ? .6 : 1 }]}>
    <Text style={[styles.choiceLabel, { color: option.id === selected ? colors.link : colors.ink }]}>{option.name}</Text>
    {option.id === selected ? <CheckIcon size={20} color={colors.link} /> : null}
  </Pressable>)}
    {!matches.length ? <Text style={{ color: colors.muted }}>{options.length ? 'No matching campuses' : 'No campuses are available'}</Text> : null}
  </>;
  if (compact) return <Modal visible={visible} transparent animationType="fade" presentationStyle="overFullScreen" onRequestClose={close}>
    <SafeAreaProvider>
      <View style={styles.choiceOverlay}>
        <Pressable accessible={false} onPress={close} style={[styles.choiceScrim, { backgroundColor: dark ? 'rgba(0,0,0,0.56)' : 'rgba(20,23,22,0.36)' }]} />
        <SafeAreaView pointerEvents="box-none" edges={['top', 'bottom', 'left', 'right']} style={[styles.choicePosition, wide && styles.choicePositionWide]}>
          <View accessibilityViewIsModal style={[styles.choiceCard, wide && styles.choiceCardWide, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            {heading}
            <ScrollView style={styles.choiceShortScroll} contentContainerStyle={styles.choiceContent} keyboardShouldPersistTaps="handled">{rows}</ScrollView>
          </View>
        </SafeAreaView>
      </View>
    </SafeAreaProvider>
  </Modal>;
  return <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
    <SafeAreaProvider>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.surface }}>
        {heading}
        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <SearchField label="Search campuses" placeholder="Search campuses" value={search} onChangeText={setSearch} />
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.choiceContent} keyboardShouldPersistTaps="handled">{rows}</ScrollView>
      </SafeAreaView>
    </SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  pageHeading: { paddingHorizontal: 16, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 12 }, pageHeadingCopy: { flex: 1, minWidth: 0 }, pageTitle: { fontSize: 19, lineHeight: 23, fontWeight: '700', letterSpacing: -.35 }, subtitle: { fontSize: 12, lineHeight: 17 },
  workspace: { flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' }, map: { flex: 1, minHeight: 0, minWidth: 0, overflow: 'hidden' }, toolbar: { position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }, controlGroup: { flexDirection: 'row', borderWidth: 1, borderRadius: 14, overflow: 'hidden', boxShadow: '0px 2px 8px rgba(0,0,0,0.08)' }, control: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }, textControl: { paddingHorizontal: 12, flexShrink: 1 }, square: { width: 44 }, disclosureControl: { borderRadius: 16, paddingHorizontal: 8, gap: 6 }, controlText: { fontSize: 14, lineHeight: 20, fontWeight: '600', flexShrink: 1 },
  zoom: { position: 'absolute', bottom: 10, right: 10, flexDirection: 'row' }, floorControls: { position: 'absolute', top: 62, left: 10, right: 10 },
  panel: { minHeight: 0, minWidth: 0, overflow: 'hidden' }, sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20 }, grabberTrack: { height: 18 }, grabberTouch: { flex: 1, alignItems: 'center', justifyContent: 'center' }, grabber: { width: 34, height: 4, borderRadius: 2, opacity: .55 },
  panelHeading: { minHeight: 50, paddingLeft: 16, paddingRight: 6, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: StyleSheet.hairlineWidth }, panelHeadingCopy: { flex: 1, minWidth: 0 }, panelTitle: { fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -.3 }, panelSubtitle: { fontSize: 12, lineHeight: 17, marginTop: 2 }, panelActions: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth }, panelContent: { paddingHorizontal: 16, paddingTop: 12, gap: 12, paddingBottom: 24 },
  choiceOverlay: { flex: 1 }, choiceScrim: { position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }, choicePosition: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: 10, paddingVertical: 10 }, choicePositionWide: { justifyContent: 'center', alignItems: 'center' },
  choiceCard: { width: '100%', maxHeight: '86%', flexShrink: 1, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' }, choiceCardWide: { maxWidth: 440 }, choiceShortScroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 }, choiceContent: { padding: 10, gap: 2 }, choiceRow: { minHeight: 52, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }, choiceLabel: { flex: 1, fontSize: 16, lineHeight: 23 },
});
